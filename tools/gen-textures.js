// Generates the procedural 16x16 block textures in public/img (original art, no external assets).
// Run: node tools/gen-textures.js
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT = path.join(__dirname, '..', 'public', 'img');
fs.mkdirSync(OUT, { recursive: true });

function png(w, h, pixels) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) raw.set([...pixels[y * w + x], 255], y * (w * 4 + 1) + 1 + x * 4);
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

function noise(seed, palette, weights) {
  const r = rng(seed), total = weights.reduce((a, b) => a + b, 0), px = [];
  for (let i = 0; i < 256; i++) {
    let n = r() * total, k = 0;
    while (n > weights[k]) n -= weights[k++];
    px.push(hex(palette[k]));
  }
  return px;
}

const W = [5, 4, 3, 2, 1];
const DIRT = ['#6b4a32', '#7a5538', '#5c3f2a', '#8a6343', '#4b3322'];
const GRASS = ['#5a9e34', '#68b03c', '#4d8a2c', '#79c24a', '#427a26'];
const tiles = {
  dirt: noise(11, DIRT, W),
  'grass-top': noise(23, GRASS, W),
  stone: noise(37, ['#7c7c7c', '#858585', '#6e6e6e', '#939393', '#5f5f5f'], W),
  deepslate: noise(41, ['#2c2d33', '#33343b', '#26272c', '#3b3c44', '#1f2024'], W),
  bedrock: noise(59, ['#3a3a3a', '#555555', '#222222', '#6a6a6a', '#141414'], [4, 3, 3, 2, 2]),
};
{ // grass side: dirt with a ragged band of grass on top
  const r = rng(71), side = noise(72, DIRT, W), grass = noise(73, GRASS, W);
  for (let x = 0; x < 16; x++) {
    const depth = 3 + Math.floor(r() * 3) + (r() < 0.2 ? 2 : 0);
    for (let y = 0; y < depth; y++) side[y * 16 + x] = grass[y * 16 + x];
  }
  tiles['grass-side'] = side;
}

for (const [name, px] of Object.entries(tiles)) fs.writeFileSync(path.join(OUT, name + '.png'), png(16, 16, px));
console.log('Textures written to', OUT);
