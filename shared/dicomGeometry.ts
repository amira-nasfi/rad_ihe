export type DicomJson = Record<string, { Value?: any[] }>;
export const dicomValue = (item: DicomJson, tag: string) => item[tag]?.Value?.[0];
export function sortSlices(items: DicomJson[]): DicomJson[] {
  if (!items.length) return [];
  const orientation = items[0]['00200037']?.Value;
  if (!orientation || orientation.length !== 6 || !orientation.every(Number.isFinite)) throw new Error('Missing DICOM orientation: cannot sort slices geometrically.');
  const [a, b, c, d, e, f] = orientation as number[];
  const normal = [b * f - c * e, c * d - a * f, a * e - b * d];
  if (Math.hypot(...normal) < 0.99) throw new Error('Invalid orientation cosines.');
  const distance = (item: DicomJson) => {
    const position = item['00200032']?.Value;
    const current = item['00200037']?.Value;
    if (!position || position.length !== 3 || !position.every(Number.isFinite) || !current ||
      current.some((v: number, i: number) => Math.abs(v - orientation[i]) > 1e-4)) throw new Error('Missing/inconsistent DICOM slice geometry.');
    return position.reduce((sum: number, value: number, index: number) => sum + value * normal[index], 0);
  };
  return [...items].sort((x, y) => distance(x) - distance(y));
}
export function windowPixel(value: number, center: number, width: number): number {
  if (width <= 1) return value > center - 0.5 ? 255 : 0;
  return Math.max(0, Math.min(255, ((value - (center - 0.5)) / (width - 1) + 0.5) * 255));
}
export function measurementMm(x: number, y: number, spacing: number[]): number {
  if (spacing.length !== 2 || !spacing.every(v => Number.isFinite(v) && v > 0)) throw new Error('Invalid PixelSpacing');
  return Math.hypot(x * spacing[1], y * spacing[0]);
}
