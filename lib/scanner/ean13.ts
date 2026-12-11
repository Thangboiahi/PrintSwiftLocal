/**
 * Zero-dependency EAN-13 encoder → SVG (v40-S1). Used for printable SKU shelf
 * labels and for generating scanner test fixtures. Pure module.
 */

import { gs1CheckDigit } from '@/lib/scanner/parse-scan-payload';

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

/** Completes a 12-digit body with its check digit, or validates a 13-digit code. */
export function normalizeEan13(input: string): string | null {
  const digits = (input || '').replace(/\D/g, '');
  if (digits.length === 12) return digits + gs1CheckDigit(digits);
  if (digits.length === 13 && gs1CheckDigit(digits.slice(0, 12)) === Number(digits[12])) return digits;
  return null;
}

/** 95-module bit pattern for a valid EAN-13. */
export function ean13Modules(code: string): string | null {
  const ean = normalizeEan13(code);
  if (!ean) return null;
  const first = Number(ean[0]);
  let bits = '101';
  for (let i = 1; i <= 6; i++) {
    const d = Number(ean[i]);
    bits += PARITY[first][i - 1] === 'L' ? L[d] : G[d];
  }
  bits += '01010';
  for (let i = 7; i <= 12; i++) bits += R[Number(ean[i])];
  bits += '101';
  return bits;
}

export interface Ean13SvgOptions {
  moduleWidth?: number;
  height?: number;
  quietZone?: number;
  showText?: boolean;
  label?: string;
}

export function ean13Svg(code: string, opts: Ean13SvgOptions = {}): string | null {
  const ean = normalizeEan13(code);
  const bits = ean ? ean13Modules(ean) : null;
  if (!ean || !bits) return null;
  const mw = opts.moduleWidth ?? 3;
  const h = opts.height ?? 90;
  const q = opts.quietZone ?? 11;
  const textH = opts.showText === false ? 0 : 18;
  const labelH = opts.label ? 18 : 0;
  const width = (bits.length + q * 2) * mw;
  const height = h + textH + labelH + 8;
  let rects = '';
  let i = 0;
  while (i < bits.length) {
    if (bits[i] === '1') {
      let j = i;
      while (j < bits.length && bits[j] === '1') j++;
      const guard = i < 3 || (i >= 45 && i < 50) || i >= 92;
      rects += `<rect x="${(q + i) * mw}" y="${labelH + 4}" width="${(j - i) * mw}" height="${guard ? h + 8 : h}"/>`;
      i = j;
    } else i++;
  }
  const font = 'font-family="ui-monospace,Menlo,monospace" font-size="16" text-anchor="middle"';
  const text =
    textH > 0
      ? `<text x="${(q - 4) * mw}" y="${labelH + h + 22}" ${font}>${ean[0]}</text>` +
        `<text x="${(q + 24) * mw}" y="${labelH + h + 22}" ${font}>${ean.slice(1, 7)}</text>` +
        `<text x="${(q + 71) * mw}" y="${labelH + h + 22}" ${font}>${ean.slice(7)}</text>`
      : '';
  const label = opts.label
    ? `<text x="${width / 2}" y="15" font-family="system-ui,sans-serif" font-size="13" font-weight="700" text-anchor="middle">${escapeXml(opts.label.slice(0, 40))}</text>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/>${label}<g fill="#000">${rects}${text}</g></svg>`;
}

function escapeXml(s: string): string {
  return s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c] as string);
}
