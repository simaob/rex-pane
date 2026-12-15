#!/usr/bin/env node
// Draws the menu bar icon: a 12-ray starburst in Claude's orange, as a PNG.
// Usage: node make-icon.js [size] [out.png]   (default 36 px, swiftbar/claude-icon.png)
// No dependencies: it rasterises with 4x4 supersampling and writes the PNG with zlib.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const size = Number(process.argv[2]) || 36;
const out = process.argv[3] || path.join(__dirname, 'claude-icon.png');
const colour = [0xd9, 0x77, 0x57]; // #D97757

const RAYS = 12;
const lengths = [1, 0.8, 0.94, 0.76, 0.98, 0.86, 0.92, 0.78, 0.97, 0.84, 0.9, 0.8];
const c = size / 2;
const maxLen = size * 0.48;
const baseHalf = size * 0.085; // half-width of a ray at the centre
const tipHalf = size * 0.035;  // and at its tip

function inside(x, y) {
  for (let i = 0; i < RAYS; i++) {
    const a = (i / RAYS) * Math.PI * 2 - Math.PI / 2 + 0.13;
    const L = maxLen * lengths[i];
    const dx = Math.cos(a), dy = Math.sin(a);
    const px = x - c, py = y - c;
    const t = Math.max(0, Math.min(L, px * dx + py * dy));
    const qx = dx * t - px, qy = dy * t - py;
    const r = baseHalf + (tipHalf - baseHalf) * (t / L);
    if (qx * qx + qy * qy <= r * r) return true;
  }
  return false;
}

const SS = 4;
const raw = Buffer.alloc(size * (size * 4 + 1));
for (let y = 0; y < size; y++) {
  raw[y * (size * 4 + 1)] = 0; // filter: none
  for (let x = 0; x < size; x++) {
    let hits = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      if (inside(x + (sx + 0.5) / SS, y + (sy + 0.5) / SS)) hits++;
    }
    const o = y * (size * 4 + 1) + 1 + x * 4;
    raw[o] = colour[0]; raw[o + 1] = colour[1]; raw[o + 2] = colour[2];
    raw[o + 3] = Math.round((hits / (SS * SS)) * 255);
  }
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let k = n;
  for (let i = 0; i < 8; i++) k = k & 1 ? 0xedb88320 ^ (k >>> 1) : k >>> 1;
  return k >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0; // 8-bit RGBA

fs.writeFileSync(out, Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]));
console.log('wrote ' + out + ' (' + size + 'x' + size + ')');
