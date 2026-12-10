#!/usr/bin/env node
/**
 * v40r — Deterministic 2:1 equirectangular sample panoramas (original, CC0-equivalent).
 * Rendered from SVG with sharp → WebP (≤450 KB) into public/samples/panoramas/.
 *
 *   node scripts/generate-sample-panoramas.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'samples', 'panoramas');
const W = 3072;
const H = 1536;

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Periodic ridge line so the 360° seam (x=0 / x=W) matches. */
function ridgePath(rand, baseY, amp, color, opacity = 1) {
  const harmonics = [1, 2, 3, 5, 8].map((k) => ({ k, a: rand() * amp / k, p: rand() * Math.PI * 2 }));
  let d = `M 0 ${H}`;
  for (let x = 0; x <= W; x += 24) {
    const t = (x / W) * Math.PI * 2;
    const y = baseY - harmonics.reduce((acc, h) => acc + h.a * Math.sin(h.k * t + h.p), 0);
    d += ` L ${x} ${y.toFixed(1)}`;
  }
  d += ` L ${W} ${H} Z`;
  return `<path d="${d}" fill="${color}" fill-opacity="${opacity}"/>`;
}

function outdoor({ seed, sky = ['#7cb6e8', '#d9ecf7'], ground = '#5f8f3e', extras = '' }) {
  const rand = rng(seed);
  let clouds = '';
  for (let i = 0; i < 14; i += 1) {
    const x = rand() * W;
    const y = 120 + rand() * 380;
    const rx = 80 + rand() * 160;
    clouds += `<ellipse cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" rx="${rx.toFixed(0)}" ry="${(rx / 3.2).toFixed(0)}" fill="#fff" fill-opacity="0.72"/>`;
  }
  let trees = '';
  for (let i = 0; i < 40; i += 1) {
    const x = rand() * W;
    const y = H / 2 + 30 + rand() * 60;
    const r = 18 + rand() * 30;
    trees += `<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${r.toFixed(0)}" fill="#2f5d2a" fill-opacity="0.9"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sky[0]}"/><stop offset="1" stop-color="${sky[1]}"/></linearGradient>
<linearGradient id="gr" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${ground}"/><stop offset="1" stop-color="#3b4a26"/></linearGradient></defs>
<rect width="${W}" height="${H}" fill="url(#sky)"/>${clouds}
${ridgePath(rand, H / 2 - 60, 140, '#8aa6b8', 0.85)}
${ridgePath(rand, H / 2 - 10, 90, '#5d7f5a')}
<rect y="${H / 2 + 40}" width="${W}" height="${H / 2 - 40}" fill="url(#gr)"/>${trees}${extras}</svg>`;
}

function indoor({ seed, wall = '#efe6d8', floor = '#a07850', accent = '#4b6e8f', windows = 2 }) {
  const rand = rng(seed);
  const wallTop = H * 0.18;
  const floorY = H * 0.62;
  let items = '';
  // 4 walls → corner lines every W/4
  for (let i = 0; i < 4; i += 1) {
    const x = (i * W) / 4;
    items += `<line x1="${x}" y1="${wallTop}" x2="${x}" y2="${floorY}" stroke="#00000022" stroke-width="6"/>`;
  }
  for (let i = 0; i < windows; i += 1) {
    const x = ((i + 0.5) * W) / windows - 180 + rand() * 60;
    items += `<rect x="${x.toFixed(0)}" y="${(H * 0.28).toFixed(0)}" width="300" height="220" rx="8" fill="#bfe3ff" stroke="#ffffff" stroke-width="14"/>`;
    items += `<line x1="${(x + 150).toFixed(0)}" y1="${(H * 0.28).toFixed(0)}" x2="${(x + 150).toFixed(0)}" y2="${(H * 0.28 + 220).toFixed(0)}" stroke="#fff" stroke-width="10"/>`;
  }
  // door
  const dx = W * 0.62 + rand() * 120;
  items += `<rect x="${dx.toFixed(0)}" y="${(floorY - 380).toFixed(0)}" width="190" height="380" fill="#7a5233" stroke="#5a3a20" stroke-width="8"/>`;
  // furniture blocks
  for (let i = 0; i < 4; i += 1) {
    const x = rand() * (W - 400);
    const w = 180 + rand() * 260;
    const h = 60 + rand() * 120;
    items += `<rect x="${x.toFixed(0)}" y="${(floorY - h + 30).toFixed(0)}" width="${w.toFixed(0)}" height="${h.toFixed(0)}" rx="12" fill="${accent}" fill-opacity="${(0.6 + rand() * 0.35).toFixed(2)}"/>`;
  }
  let planks = '';
  for (let y = floorY; y < H; y += 46) planks += `<line x1="0" y1="${y.toFixed(0)}" x2="${W}" y2="${y.toFixed(0)}" stroke="#00000018" stroke-width="3"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
<rect width="${W}" height="${wallTop}" fill="#f8f6f2"/>
<rect y="${wallTop}" width="${W}" height="${floorY - wallTop}" fill="${wall}"/>
<rect y="${floorY}" width="${W}" height="${H - floorY}" fill="${floor}"/>${planks}${items}</svg>`;
}

const SCENES = [
  { file: 'lamka-hill-plot.webp', svg: outdoor({ seed: 11 }) },
  {
    file: 'lamka-colony-site.webp',
    svg: outdoor({
      seed: 23,
      ground: '#8a7a4c',
      extras: Array.from({ length: 6 }, (_, i) => `<rect x="${200 + i * 480}" y="${H / 2 + 120}" width="380" height="16" fill="#e9e2c8"/>`).join(''),
    }),
  },
  {
    file: 'lamka-front-yard.webp',
    svg: outdoor({
      seed: 37,
      ground: '#6e9a45',
      extras: `<rect x="${W * 0.4}" y="${H / 2 - 160}" width="620" height="260" fill="#d8cbb3"/><polygon points="${W * 0.4 - 40},${H / 2 - 160} ${W * 0.4 + 310},${H / 2 - 330} ${W * 0.4 + 660},${H / 2 - 160}" fill="#8b3a2e"/>`,
    }),
  },
  { file: 'lamka-living-room.webp', svg: indoor({ seed: 41, wall: '#efe6d8', accent: '#4b6e8f', windows: 2 }) },
  { file: 'lamka-kitchen.webp', svg: indoor({ seed: 53, wall: '#e7efe9', floor: '#b9b2a6', accent: '#7a8f4b', windows: 1 }) },
  { file: 'lamka-bedroom.webp', svg: indoor({ seed: 67, wall: '#ece4f2', floor: '#a88565', accent: '#8b5e9b', windows: 2 }) },
];

fs.mkdirSync(OUT, { recursive: true });
for (const s of SCENES) {
  const out = path.join(OUT, s.file);
  let quality = 72;
  let buf;
  do {
    buf = await sharp(Buffer.from(s.svg)).webp({ quality, effort: 5 }).toBuffer();
    quality -= 8;
  } while (buf.length > 450 * 1024 && quality > 20);
  fs.writeFileSync(out, buf);
  console.log(`${s.file}  ${W}x${H}  ${(buf.length / 1024).toFixed(0)} KB`);
}
