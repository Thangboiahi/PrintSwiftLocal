/**
 * v27b — Never print naked GPS pairs such as "(24.31748, 93.68727)" or
 * "24.3175° N, 93.6873° E" as an address / locality line.
 */
export function stripRawCoordinates(value: string | null | undefined): string {
  return String(value || '')
    .replace(
      /\(?\s*-?\d{1,3}\.\d{3,}\s*°?\s*[NS]?\s*,\s*-?\d{1,3}\.\d{3,}\s*°?\s*[EW]?\s*\)?/gi,
      ''
    )
    .replace(/\s*[•·,|-]\s*$/, '')
    .replace(/^\s*[•·,|-]\s*/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
