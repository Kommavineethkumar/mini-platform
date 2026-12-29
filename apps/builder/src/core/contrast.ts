// How well two plain colors stand apart, for the changes a person makes by hand (ui/HandPanel.tsx, core/sayHand.ts). Pure.

/** The red, green and blue of a color as a page says it back; null when it is not a plain, solid one. */
export const rgbOf = (c: string): number[] | null => { const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?/.exec(c); return m && (m[4] === undefined || Number.parseFloat(m[4]) >= 1) ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; };
const light = (c: readonly number[]) => c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * ([0.2126, 0.7152, 0.0722][i] as number), 0);
/** How far apart two plain colors are, 1 to 21; undefined when either is not plain. */
export function contrast(one: string, two: string): number | undefined {
  const a = rgbOf(one), b = rgbOf(two);
  if (!a || !b) return undefined;
  const [x, y] = [light(a), light(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
/** Whether the words can be read on that background, when both are plain colors. */
export const readsOn = (ink: string, ground: string) => (contrast(ink, ground) ?? 21) >= 4.5;
export const hexRgb = (h: string) => `rgb(${[1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16)).join(", ")})`; // style-ok: the person's own color, as the page says it back
