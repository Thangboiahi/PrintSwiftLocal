import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { OUT_DIR } from './env';

const FIX_DIR = path.join(OUT_DIR, 'fixtures');
fs.mkdirSync(FIX_DIR, { recursive: true });

/** Minimal valid multi-page PDF (text "DD oodle e2e page N"). */
export function pdfFixture(pages = 4): string {
  const file = path.join(FIX_DIR, `fixture-${pages}p.pdf`);
  if (fs.existsSync(file)) return file;
  const objs: string[] = [];
  const kids: number[] = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  const fontId = 3;
  objs[fontId] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  let next = 4;
  for (let i = 1; i <= pages; i++) {
    const contentId = next++;
    const pageId = next++;
    const stream = `BT /F1 36 Tf 72 700 Td (DD oodle e2e page ${i}) Tj ET`;
    objs[contentId] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
    objs[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`;
    kids.push(pageId);
  }
  objs[2] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${pages} >>`;
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = Buffer.byteLength(out);
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  fs.writeFileSync(file, out);
  return file;
}

function crc32(buf: Buffer) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}
function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** Solid-colour gradient PNG of the given size (real decodable image for crop/compress tests). */
export function pngFixture(name: string, w = 1200, h = 900, rgb: [number, number, number] = [40, 120, 200]): string {
  const file = path.join(FIX_DIR, `${name}.png`);
  if (fs.existsSync(file)) return file;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = (rgb[0] + (x * 100) / w) & 255;
      raw[o + 1] = (rgb[1] + (y * 80) / h) & 255;
      raw[o + 2] = rgb[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(file, png);
  return file;
}

/** "Phone photo" fixture used where the UI expects JPG/PNG camera images. */
export const photoFixture = (n = 1) => pngFixture(`photo-${n}`, 1600, 1200, [30 + n * 20, 90, 160]);
export const kycFixture = (doc: string) => pngFixture(`kyc-${doc}`, 1000, 640, [200, 180, 120]);

/** Fake UPI UTR (12 digits, unique per call) — only ever entered on localhost. */
let utrSeq = 0;
export const fakeUtr = () => `${Date.now().toString().slice(-9)}${String(++utrSeq).padStart(3, '0')}`;
