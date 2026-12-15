#!/usr/bin/env node
// Draw the README's pictures of the buddies: runs the real scene from buddies.js,
// stops on a chosen moment and saves that frame as an SVG, one square per pixel,
// with the speech bubbles as text. Run it again after changing the buddies:
//
//   node docs/make-art.js
//
// The random numbers are seeded, so the same code draws the same pictures.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CELL = 8;                 // pixels per character cell, across; a cell is two art pixels tall
const BG = '#1d1f24';

// Seeded random numbers (mulberry32), so a rerun draws the same frames.
function seed(n) {
  Math.random = () => {
    n |= 0; n = (n + 0x6d2b79f5) | 0;
    let t = Math.imul(n ^ (n >>> 15), 1 | n);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function loadTheme(name) {
  if (name === 'pixel') return { kind: 'pixel' };
  const t = JSON.parse(fs.readFileSync(path.join(ROOT, 'themes', name + '.json'), 'utf8'));
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const map = o => o && Object.fromEntries(Object.entries(o).map(([k, v]) => [k, rgb(v)]));
  return { ...t, kind: 'drawn', palette: map(t.palette), bubbles: map(t.bubbles) };
}

// Run a scene until `until(state)` holds, then return the frame's lines.
function frame({ theme, season = 'none', status = 'idle', kind, width = 56, seedValue = 1, until, maxSeconds = 900 }) {
  process.env.REX_PANEL_SEASON = season;
  seed(seedValue);
  delete require.cache[require.resolve(path.join(ROOT, 'buddies.js'))];
  const { createScene } = require(path.join(ROOT, 'buddies.js'));
  const scene = createScene(loadTheme(theme));
  scene.setStatus(status, kind);
  for (let i = 0; i < maxSeconds * 10; i++) {
    scene.update(0.1);
    if (until(scene.state)) return scene.render(width);
  }
  throw new Error(`no matching frame for ${theme}`);
}

// ---------- ANSI lines to SVG ----------

// Which quarters of the cell each block character fills: top-left, top-right, bottom-left, bottom-right.
const QUADS = {
  '▀': [1, 1, 0, 0], '▄': [0, 0, 1, 1], '█': [1, 1, 1, 1], '▌': [1, 0, 1, 0], '▐': [0, 1, 0, 1],
  '▘': [1, 0, 0, 0], '▝': [0, 1, 0, 0], '▖': [0, 0, 1, 0], '▗': [0, 0, 0, 1],
  '▛': [1, 1, 1, 0], '▜': [1, 1, 0, 1], '▙': [1, 0, 1, 1], '▟': [0, 1, 1, 1],
};
const hex = c => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function toSVG(lines, file) {
  const rects = [], texts = [];
  let cols = 0;
  lines.forEach((line, row) => {
    let fg = null, bg = null, bold = false, col = 0;
    const re = /\x1b\[([0-9;]*)m|([^\x1b])/gu;
    let m;
    while ((m = re.exec(line))) {
      if (m[1] !== undefined) {
        const p = m[1] === '' ? [0] : m[1].split(';').map(Number);
        for (let i = 0; i < p.length; i++) {
          if (p[i] === 0) { fg = null; bg = null; bold = false; }
          else if (p[i] === 1) bold = true;
          else if (p[i] === 22) bold = false;
          else if (p[i] === 38 && p[i + 1] === 2) { fg = p.slice(i + 2, i + 5); i += 4; }
          else if (p[i] === 48 && p[i + 1] === 2) { bg = p.slice(i + 2, i + 5); i += 4; }
          else if (p[i] === 39) fg = null;
          else if (p[i] === 49) bg = null;
          else if (p[i] === 90) fg = [110, 114, 122];
        }
        continue;
      }
      const ch = m[2], x = col * CELL, y = row * CELL * 2, h = CELL / 2;
      if (bg) rects.push([x, y, CELL, CELL * 2, hex(bg)]);
      if (QUADS[ch]) {
        const q = QUADS[ch], c = hex(fg || [200, 200, 200]);
        // Half blocks are two square pixels; quadrants are four smaller ones.
        if (ch === '▀' || ch === '▄' || ch === '█') {
          if (q[0]) rects.push([x, y, CELL, CELL, c]);
          if (q[2]) rects.push([x, y + CELL, CELL, CELL, c]);
        } else {
          [[0, 0], [1, 0], [0, 1], [1, 1]].forEach(([qx, qy], k) => { if (q[k]) rects.push([x + qx * h, y + qy * CELL, h, CELL, c]); });
        }
      } else if (ch === '▔') {
        rects.push([x, y, CELL, 2, hex(fg || [110, 114, 122])]);
      } else if (ch !== ' ') {
        texts.push(`<text x="${x + CELL / 2}" y="${y + CELL * 1.45}" fill="${hex(fg || [220, 220, 220])}"${bold ? ' font-weight="bold"' : ''}>${esc(ch)}</text>`);
      }
      col++;
    }
    cols = Math.max(cols, col);
  });
  // Trim the empty rows above the art, keeping one cell of margin.
  const top = Math.max(0, Math.min(...rects.map(r => r[1])) - CELL * 2);
  const W = cols * CELL, H = lines.length * CELL * 2 - top;
  const pad = CELL * 2;
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W + pad * 2}" height="${H + pad * 2}" viewBox="0 0 ${W + pad * 2} ${H + pad * 2}" shape-rendering="crispEdges">`,
    `<rect width="100%" height="100%" rx="12" fill="${BG}"/>`,
    `<g transform="translate(${pad} ${pad - top})">`,
    ...rects.map(([x, y, w, h, c]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}"/>`),
    `<g font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="${CELL * 1.6}" text-anchor="middle">`,
    ...texts,
    '</g></g></svg>',
  ].join('\n');
  fs.writeFileSync(file, svg + '\n');
  console.log('wrote', path.relative(ROOT, file));
}

// ---------- the pictures ----------

const out = name => path.join(__dirname, name);
const talking = st => st.dino.bubble || st.bug.bubble;

// The dinosaur and the ladybug, Claude at work.
toSVG(frame({ theme: 'pixel', status: 'working', seedValue: 3, until: st => st.t > 4 && st.dino.bubble && st.bug.y > 1 }), out('buddies.svg'));

// The kids, bickering.
toSVG(frame({ theme: 'kids', seedValue: 7, until: st => st.act && st.act.name === 'bicker' && st.act.i === 3 && talking(st) }), out('kids.svg'));

// Christmas, a squabble about Santa.
toSVG(frame({
  theme: 'kids', season: 'christmas', seedValue: 11, width: 62,
  until: st => st.act && st.act.name === 'bicker' && st.act.i === 2 && /Santa/.test(st.act.convo[0]) && talking(st),
}), out('christmas.svg'));
