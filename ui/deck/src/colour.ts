// A CSS colour as slides need it: six hex digits and how solid it is.
export interface Solid { hex: string; alpha: number }

const two = (n: number): string => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0").toUpperCase();

/** Reads `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()` and `rgba()`; undefined for anything else and for a colour that paints nothing. */
export function solid(css: string | undefined): Solid | undefined {
  const s = css?.trim() ?? "";
  const hex = /^#([0-9a-f]{3,8})$/i.exec(s)?.[1];
  if (hex && [3, 4, 6, 8].includes(hex.length)) {
    const full = hex.length < 6 ? [...hex].map((c) => c + c).join("") : hex;
    const alpha = full.length === 8 ? Number.parseInt(full.slice(6), 16) / 255 : 1;
    return alpha > 0 ? { hex: full.slice(0, 6).toUpperCase(), alpha } : undefined;
  }
  const n = /^rgba?\(([^)]*)\)$/i.exec(s)?.[1]?.split(/[\s,/]+/).filter(Boolean);
  if (!n || n.length < 3 || n.length > 4) return undefined;
  const v = n.map((t, i) => (t.endsWith("%") ? (Number.parseFloat(t) / 100) * (i < 3 ? 255 : 1) : Number.parseFloat(t)));
  if (!v.every(Number.isFinite)) return undefined;
  const alpha = Math.min(1, v[3] ?? 1);
  return alpha > 0 ? { hex: v.slice(0, 3).map(two).join(""), alpha } : undefined;
}

/** `top` as it looks laid over a solid `under`: no transparency left. */
export function over(top: Solid, under: Solid): Solid {
  const at = (c: Solid, i: number) => Number.parseInt(c.hex.slice(i * 2, i * 2 + 2), 16);
  return { hex: [0, 1, 2].map((i) => two(at(top, i) * top.alpha + at(under, i) * (1 - top.alpha))).join(""), alpha: 1 };
}

/** Black or white, whichever reads better on `c`: always at least 4.5:1. */
export function inkOn(c: Solid): "000000" | "FFFFFF" {
  const [r, g, b] = [0, 2, 4].map((i) => { const v = Number.parseInt(c.hex.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "000000" : "FFFFFF";
}
