#!/usr/bin/env node
// Build a sticker theme for the panel's buddies from two images.
//
//   node make-stickers.js <theme-name> <first.png> <second.png> [--out DIR]
//
// Each image is resized (macOS sips), its solid background removed when it has no
// transparency (flood fill from the edges, with a soft edge), trimmed, and saved
// twice: facing as drawn and mirrored. The theme goes to
// ~/.claude/rex-panel/stickers/<theme-name>/ unless --out says otherwise, outside the
// repository, since the images may be personal. Press t in a panel to switch to it.

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const outArg = outIdx >= 0 ? args.splice(outIdx, 2)[1] : null;
const [name, fileA, fileB] = args;
if (!name || !fileA || !fileB || !/^[a-z0-9_-]+$/i.test(name)) {
  console.error('usage: node make-stickers.js <theme-name> <first.png> <second.png> [--out DIR]');
  process.exit(2);
}
const outDir = outArg || path.join(os.homedir(), '.claude/rex-panel/stickers', name);
const HEIGHT = 480;

// ---------- PNG ----------

function decodePNG(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let pos = 8, w, h, depth, type, interlace;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const kind = buf.toString('latin1', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; type = data[9]; interlace = data[12]; }
    else if (kind === 'IDAT') idat.push(data);
    else if (kind === 'IEND') break;
    pos += 12 + len;
  }
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[type];
  if (depth !== 8 || !channels || interlace) throw new Error('unsupported PNG (need 8-bit, non-interlaced, no palette)');
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * channels;
  const pix = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? pix[y * stride + x - channels] : 0;
      const b = y > 0 ? pix[(y - 1) * stride + x] : 0;
      const c = x >= channels && y > 0 ? pix[(y - 1) * stride + x - channels] : 0;
      let v = line[x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      pix[y * stride + x] = v & 255;
    }
  }
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const s = i * channels;
    if (channels >= 3) { rgba[i * 4] = pix[s]; rgba[i * 4 + 1] = pix[s + 1]; rgba[i * 4 + 2] = pix[s + 2]; }
    else { rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = pix[s]; }
    rgba[i * 4 + 3] = channels === 4 ? pix[s + 3] : channels === 2 ? pix[s + 1] : 255;
  }
  return { w, h, rgba, hadAlpha: channels === 4 || channels === 2 };
}

const crcTable = Array.from({ length: 256 }, (_, n) => { let k = n; for (let i = 0; i < 8; i++) k = k & 1 ? 0xedb88320 ^ (k >>> 1) : k >>> 1; return k >>> 0; });
function crc32(b) { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(t, d) { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]); }
function encodePNG({ w, h, rgba }) {
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---------- processing ----------

// Remove a solid background: flood fill from the edges over pixels close to the
// corner colour; pixels a little further away become partly transparent.
function removeBackground(img) {
  const { w, h, rgba } = img;
  const at = (x, y) => (y * w + x) * 4;
  const corners = [at(0, 0), at(w - 1, 0), at(0, h - 1), at(w - 1, h - 1)];
  const bg = [0, 1, 2].map(c => corners.reduce((s, i) => s + rgba[i + c], 0) / 4);
  const dist = i => Math.hypot(rgba[i] - bg[0], rgba[i + 1] - bg[1], rgba[i + 2] - bg[2]);
  const HARD = 28, SOFT = 70;
  const seen = new Uint8Array(w * h);
  const stack = [];
  for (let x = 0; x < w; x++) { stack.push(x, 0, x, h - 1); }
  for (let y = 0; y < h; y++) { stack.push(0, y, w - 1, y); }
  while (stack.length) {
    const y = stack.pop(), x = stack.pop();
    if (x < 0 || y < 0 || x >= w || y >= h || seen[y * w + x]) continue;
    const i = at(x, y), d = dist(i);
    if (d > SOFT) continue;
    seen[y * w + x] = 1;
    if (d <= HARD) { rgba[i + 3] = 0; stack.push(x + 1, y, x - 1, y, x, y + 1, x, y - 1); }
    else rgba[i + 3] = Math.round(255 * (d - HARD) / (SOFT - HARD)); // soft edge, not spread further
  }
}

function trim(img) {
  const { w, h, rgba } = img;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (rgba[(y * w + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const nw = x1 - x0 + 1, nh = y1 - y0 + 1;
  const out = Buffer.alloc(nw * nh * 4);
  for (let y = 0; y < nh; y++) rgba.copy(out, y * nw * 4, ((y + y0) * w + x0) * 4, ((y + y0) * w + x1 + 1) * 4);
  return { w: nw, h: nh, rgba: out };
}

function mirror(img) {
  const { w, h, rgba } = img;
  const out = Buffer.alloc(rgba.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgba.copy(out, (y * w + (w - 1 - x)) * 4, (y * w + x) * 4, (y * w + x) * 4 + 4);
  return { w, h, rgba: out };
}

function build(file, key) {
  const tmp = path.join(os.tmpdir(), `rex-pane-sticker-${process.pid}-${key}.png`);
  execFileSync('sips', ['-s', 'format', 'png', '--resampleHeight', String(HEIGHT), file, '--out', tmp], { stdio: 'ignore' });
  const img = decodePNG(fs.readFileSync(tmp));
  fs.unlinkSync(tmp);
  if (!img.hadAlpha) removeBackground(img);
  const t = trim(img);
  fs.writeFileSync(path.join(outDir, key + '.png'), encodePNG(t));
  fs.writeFileSync(path.join(outDir, key + '-flip.png'), encodePNG(mirror(t)));
  return { file: key + '.png', flipped: key + '-flip.png', aspect: +(t.w / t.h).toFixed(4), source: path.basename(file) };
}

fs.mkdirSync(outDir, { recursive: true });
const theme = { name, kind: 'stickers', a: build(fileA, 'a'), b: build(fileB, 'b') };
const themeFile = path.join(outDir, 'theme.json');
let keep = {};
try { keep = JSON.parse(fs.readFileSync(themeFile, 'utf8')); } catch { /* new theme */ }
fs.writeFileSync(themeFile, JSON.stringify({ ...theme, lines: keep.lines }, null, 2) + '\n');
console.log(`Sticker theme "${name}" written to ${outDir}`);
console.log(`  ${theme.a.source}: aspect ${theme.a.aspect}   ${theme.b.source}: aspect ${theme.b.aspect}`);
console.log('Press t in a panel to switch to it. Add a "lines" object to theme.json to give them their own words.');
