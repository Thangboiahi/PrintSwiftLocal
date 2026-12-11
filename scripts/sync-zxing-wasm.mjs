// Copies the zxing-wasm reader binary into public/wasm so the QR scanner never
// fetches it from a CDN. Runs before `next build` (see package.json "prebuild").
import fs from 'node:fs';
import path from 'node:path';

// zxing-wasm's exports map hides package.json, so resolve from node_modules directly.
const pkgDir = path.join(process.cwd(), 'node_modules', 'zxing-wasm');
const src = path.join(pkgDir, 'dist', 'reader', 'zxing_reader.wasm');
const dest = path.join(process.cwd(), 'public', 'wasm', 'zxing_reader.wasm');

fs.mkdirSync(path.dirname(dest), { recursive: true });
const same =
  fs.existsSync(dest) && fs.statSync(dest).size === fs.statSync(src).size &&
  fs.readFileSync(dest).equals(fs.readFileSync(src));
if (!same) fs.copyFileSync(src, dest);
console.log(`[sync-zxing-wasm] ${same ? 'up to date' : 'copied'} → public/wasm/zxing_reader.wasm`);
