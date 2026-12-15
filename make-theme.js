#!/usr/bin/env node
// Make a drawn theme for the panel's buddies from two pictures.
//
//   node make-theme.js <theme-name> <first.png> <second.png> [--height PX] [--colours N] [--out FILE]
//
// Each picture is resized (macOS sips), its solid background and white sticker border
// removed, trimmed, shrunk to PX pixels tall (default 26, two per text row) and reduced
// to N colours (default 12). The result is pixel art in the same format as the dinosaur:
// a palette and a character map per buddy, which you can then touch up by hand (an
// automatic draft blurs faces; drawing those few pixels yourself makes it).
// It goes to ~/.claude/rex-panel/themes/<theme-name>.json unless --out says otherwise.
// Press t in a panel to switch to it.

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const args = process.argv.slice(2);
function option(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 ? args.splice(i, 2)[1] : fallback;
}
const outArg = option('--out', null);
const HEIGHT = Number(option('--height', 26));
const COLOURS = Number(option('--colours', 12));
const [name, fileA, fileB] = args;
if (!name || !fileA || !fileB || !/^[a-z0-9_-]+$/i.test(name)) {
  console.error('usage: node make-theme.js <theme-name> <first.png> <second.png> [--height PX] [--colours N] [--out FILE]');
  process.exit(2);
}
const outFile = outArg || path.join(os.homedir(), '.claude/rex-panel/themes', name + '.json');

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
// corner colour.
function removeBackground(img) {
  const { w, h, rgba } = img;
  const at = (x, y) => (y * w + x) * 4;
  const corners = [at(0, 0), at(w - 1, 0), at(0, h - 1), at(w - 1, h - 1)];
  const bg = [0, 1, 2].map(c => corners.reduce((s, i) => s + rgba[i + c], 0) / 4);
  const near = i => Math.hypot(rgba[i] - bg[0], rgba[i + 1] - bg[1], rgba[i + 2] - bg[2]) < 40;
  flood(img, (x, y) => x === 0 || y === 0 || x === w - 1 || y === h - 1, near);
}

// Remove a white or light grey sticker border: flood fill from the transparent outside.
function removeBorder(img) {
  const { rgba } = img;
  const light = i => { const mx = Math.max(rgba[i], rgba[i + 1], rgba[i + 2]), mn = Math.min(rgba[i], rgba[i + 1], rgba[i + 2]); return mx > 185 && mx - mn < 40; };
  flood(img, (x, y) => rgba[(y * img.w + x) * 4 + 3] < 128, light);
}

function flood(img, seed, passes) {
  const { w, h, rgba } = img;
  const seen = new Uint8Array(w * h);
  const stack = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (seed(x, y)) stack.push(x, y);
  while (stack.length) {
    const y = stack.pop(), x = stack.pop();
    if (x < 0 || y < 0 || x >= w || y >= h || seen[y * w + x]) continue;
    const i = (y * w + x) * 4;
    if (rgba[i + 3] >= 128 && !passes(i)) continue;
    seen[y * w + x] = 1;
    rgba[i + 3] = 0;
    stack.push(x + 1, y, x - 1, y, x, y + 1, x, y - 1);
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

// Shrink by averaging each block; a pixel is drawn when most of its block is.
function shrink(img, H) {
  const W = Math.max(1, Math.round(img.w * H / img.h));
  const out = [];
  for (let Y = 0; Y < H; Y++) {
    const row = [];
    for (let X = 0; X < W; X++) {
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let y = Math.floor(Y * img.h / H); y < Math.floor((Y + 1) * img.h / H); y++) {
        for (let x = Math.floor(X * img.w / W); x < Math.floor((X + 1) * img.w / W); x++) {
          const i = (y * img.w + x) * 4, al = img.rgba[i + 3] / 255;
          r += img.rgba[i] * al; g += img.rgba[i + 1] * al; b += img.rgba[i + 2] * al; a += al; n++;
        }
      }
      row.push(a / n < 0.45 ? null : [r / a, g / a, b / a]);
    }
    out.push(row);
  }
  return out;
}

// k-means down to k colours.
function quantize(px, k) {
  const pts = px.flat().filter(Boolean);
  const sorted = [...pts].sort((p, q) => (p[0] + p[1] + p[2]) - (q[0] + q[1] + q[2]));
  let cs = Array.from({ length: Math.min(k, pts.length) }, (_, i) => sorted[Math.floor((i + 0.5) * sorted.length / k)].slice());
  const near = p => { let bi = 0, bd = Infinity; cs.forEach((c, i) => { const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2; if (d < bd) { bd = d; bi = i; } }); return bi; };
  for (let it = 0; it < 20; it++) {
    const acc = cs.map(() => [0, 0, 0, 0]);
    for (const p of pts) { const i = near(p); acc[i][0] += p[0]; acc[i][1] += p[1]; acc[i][2] += p[2]; acc[i][3]++; }
    cs = cs.map((c, i) => (acc[i][3] ? acc[i].slice(0, 3).map(v => v / acc[i][3]) : c));
  }
  return px.map(r => r.map(p => (p ? cs[near(p)].map(Math.round) : null)));
}

const hex = c => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');

function draft(file, key) {
  const tmp = path.join(os.tmpdir(), `rex-pane-theme-${process.pid}-${key}.png`);
  execFileSync('sips', ['-s', 'format', 'png', '--resampleHeight', '480', file, '--out', tmp], { stdio: 'ignore' });
  const img = decodePNG(fs.readFileSync(tmp));
  fs.unlinkSync(tmp);
  if (!img.hadAlpha) removeBackground(img);
  removeBorder(img);
  return quantize(shrink(trim(img), HEIGHT), COLOURS);
}

// One palette for both buddies, one character per colour.
const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const palette = {};
const charOf = new Map();
function toRows(px) {
  return px.map(row => row.map(c => {
    if (!c) return '.';
    const h = hex(c);
    if (!charOf.has(h)) { const ch = CHARS[charOf.size]; charOf.set(h, ch); palette[ch] = h; }
    return charOf.get(h);
  }).join(''));
}

const a = toRows(draft(fileA, 'a'));
const b = toRows(draft(fileB, 'b'));
let keep = {};
try { keep = JSON.parse(fs.readFileSync(outFile, 'utf8')); } catch { /* new theme */ }
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify({
  name, kind: 'drawn', palette,
  a: { from: path.basename(fileA), rows: a },
  b: { from: path.basename(fileB), rows: b },
  lines: keep.lines,
}, null, 2) + '\n');
console.log(`Drawn theme "${name}" written to ${outFile}`);
console.log(`  ${path.basename(fileA)}: ${a[0].length}x${a.length} px   ${path.basename(fileB)}: ${b[0].length}x${b.length} px   ${Object.keys(palette).length} colours`);
console.log('Touch up the faces by hand in that file, then press t in a panel to switch to it.');
