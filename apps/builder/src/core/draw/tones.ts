// The colours of a drawing, worked out from one hue so that nobody (a person or a model) picks them by eye. They are the tones of
// Mini's own Jelly icons (ui/shell/src/iconPacks/jelly): one hue in a light, a middle, a strong and a deep tone, and a soft white.
// Pure: no DOM.

export const TONES = ["light", "mid", "strong", "deep", "shade", "white"] as const;
export type Tone = (typeof TONES)[number];
export type Tones = Readonly<Record<Tone, string>>;

/** Saturation and lightness of each tone, read off Mini's own icons. */
const STEPS: Readonly<Record<Exclude<Tone, "white">, readonly [s: number, l: number]>> = {
  light: [100, 80], mid: [95, 73], strong: [84, 53], deep: [68, 36], shade: [66, 24],
};
/** Orange is Mini's own mark and the Agent's (developer/app-icons.md): a hue inside this band moves to its nearer edge. */
const RESERVED = [22, 44] as const;

/** A hue as a whole number from 0 to 359 that a made drawing may use. */
export function usableHue(hue: number): number {
  const h = ((Math.round(hue) % 360) + 360) % 360;
  const [lo, hi] = RESERVED;
  return h > lo && h < hi ? (h - lo <= hi - h ? lo : hi) : h;
}

function hexFrom(h: number, s: number, l: number): string {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`.toUpperCase();
}

export function tonesOf(hue: number): Tones {
  const h = usableHue(hue);
  const at = (t: Exclude<Tone, "white">) => hexFrom(h, ...STEPS[t]);
  return { light: at("light"), mid: at("mid"), strong: at("strong"), deep: at("deep"), shade: at("shade"), white: "#FFFDF6" }; // style-ok: a drawing's own colours are data, not Builder's look
}

/** The hue of a `#rrggbb` colour, or null for one that is as good as grey. */
export function hueOf(hex: string): number | null {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return null;
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  if (d < 0.08) return null;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (Math.round(h * 60) + 360) % 360;
}

const luminance = ([r, g, b]: readonly number[]) => {
  const c = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c(r / 255) + 0.7152 * c(g / 255) + 0.0722 * c(b / 255);
};
/** WCAG contrast of two colours given as 0-255 channels. */
export function contrastOf(a: readonly number[], b: readonly number[]): number {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
export const rgbOf = (hex: string): [number, number, number] => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
