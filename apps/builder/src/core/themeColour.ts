// The colour sums a made theme rests on: hex in, hex out. Pure: no DOM.
const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;
export type Rgb = [number, number, number];

export function hexOf(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = HEX.exec(v.trim());
  if (!m) return null;
  let h = m[1]!.toLowerCase();
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  return `#${h}`;
}
export const channels = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
export const toHex = (c: Rgb): string => "#" + c.map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0")).join("");
export function mix(a: string, b: string, t: number): string {
  const x = channels(a);
  const y = channels(b);
  return toHex([0, 1, 2].map((i) => x[i]! + (y[i]! - x[i]!) * t) as Rgb);
}
export function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((n) => {
    const s = n / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
export const bestOf = (on: string[]): string => {
  const worst = (c: string) => Math.min(...on.map((o) => contrast(c, o)));
  // style-ok: the two inks a made theme can put on its accent, written into the pack as data
  return worst("#000000") >= worst("#ffffff") ? "#000000" : "#ffffff";
};
