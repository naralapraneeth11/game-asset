/** Accepts 178, 1.78, 5'10, 5 10, 5ft 10in. Returns metres, or null outside 0.9 to 2.4 m. */
export function parseHeight(s: string): number | null {
  const n = (s.match(/\d+(\.\d+)?/g) ?? []).map(Number);
  if (!n.length) return null;
  const m = n[0] >= 3 && n[0] < 9 && (n.length > 1 || /['′’f]/.test(s)) ? (n[0] * 12 + (n[1] ?? 0)) * 0.0254 : n[0] > 3 ? n[0] / 100 : n[0];
  return m > 0.9 && m < 2.4 ? m : null;
}
