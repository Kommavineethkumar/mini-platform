// How code looks: the colour themes, the size and spacing of the text and its font, and what of it is kept. Pure.

export type Part = "word" | "name" | "text" | "value" | "note" | "type" | "sign" | "ink";
export interface Palette extends Record<Part, string> { /** What it is written on. */ ground: string }
export type ThemeId = "mini" | "sea" | "grove" | "dusk" | "ink" | "clear";
/** `null`: Mini's own colours, which follow the look of all of Mini. Every other one is checked to read well on its own ground (test/codelook.test.ts). */
export interface Theme { id: ThemeId; name: string; says: string; light: Palette | null; dark: Palette | null }
export const THEMES: readonly Theme[] = [
  { id: "mini", name: "Mini", says: "Mini's own colours", light: null, dark: null },
  { id: "sea", name: "Sea", says: "Blue and teal, cool and even",
    light: { ground: "#f7fafc", ink: "#16283a", word: "#0b5cad", name: "#0f6e78", text: "#1f6f4a", value: "#8a4b08", note: "#5b6b7b", type: "#5a4fb5", sign: "#4c5f72" },
    dark: { ground: "#0b131b", ink: "#dbe7f1", word: "#6cb6ff", name: "#63d3d6", text: "#8bd8a6", value: "#f0b775", note: "#8094a8", type: "#b0a8ff", sign: "#93a8bc" } },
  { id: "grove", name: "Grove", says: "Greens and earth, warm paper",
    light: { ground: "#fbf9f2", ink: "#2b2a22", word: "#8a3f12", name: "#3a6a1e", text: "#6b5a00", value: "#a02c4a", note: "#6d6a58", type: "#0f6a63", sign: "#605d4c" },
    dark: { ground: "#14140f", ink: "#e9e5d6", word: "#f0a06c", name: "#a9d27a", text: "#e3cd76", value: "#f490a4", note: "#98947e", type: "#7fd0c2", sign: "#b0ab95" } },
  { id: "dusk", name: "Dusk", says: "Violet and rose, soft at night",
    light: { ground: "#fbf8fc", ink: "#2c2335", word: "#9b2c83", name: "#5b43c4", text: "#0f6b5c", value: "#a8431a", note: "#6f6579", type: "#22609f", sign: "#665b71" },
    dark: { ground: "#15111c", ink: "#ece4f5", word: "#f49ad8", name: "#b9a5ff", text: "#8fdcc4", value: "#ffb38a", note: "#988ca8", type: "#8fc5ff", sign: "#b1a4c1" } },
  { id: "ink", name: "Ink", says: "Almost no colour, one accent",
    light: { ground: "#fcfcfc", ink: "#26272b", word: "#101114", name: "#26272b", text: "#1f5fd1", value: "#1f5fd1", note: "#6a6c76", type: "#3f414a", sign: "#6a6c76" },
    dark: { ground: "#0e0e10", ink: "#d9dae0", word: "#ffffff", name: "#d9dae0", text: "#86b0ff", value: "#86b0ff", note: "#8c8e99", type: "#c0c2cc", sign: "#8c8e99" } },
  { id: "clear", name: "Clear", says: "The strongest contrast",
    light: { ground: "#ffffff", ink: "#000000", word: "#8a0f52", name: "#0a3f9e", text: "#0b5223", value: "#5b1fa8", note: "#45474f", type: "#7a3300", sign: "#2e3037" },
    dark: { ground: "#000000", ink: "#ffffff", word: "#ffa3d0", name: "#9cc4ff", text: "#93f0b0", value: "#d9b8ff", note: "#c3c5cf", type: "#ffc48a", sign: "#e0e1e8" } },
];
export const themeOf = (id: ThemeId): Theme => THEMES.find((t) => t.id === id) ?? (THEMES[0] as Theme);

export type FontId = "mini" | "system" | "plain";
export const FONTS: readonly { id: FontId; name: string; stack: string }[] = [
  { id: "mini", name: "Google Sans Code", stack: "var(--mono)" },
  { id: "system", name: "This computer's", stack: 'ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace' },
  { id: "plain", name: "Google Sans", stack: "var(--font)" },
];

export interface CodeLook { theme: ThemeId; /** Pixels at Mini's normal text size. */ size: number; /** Times the size. */ lines: number; font: FontId }
export const LOOK: CodeLook = { theme: "mini", size: 12.5, lines: 1.7, font: "mini" };
export const SIZES = { min: 10, max: 22, step: 0.5 }, LINES = { min: 1.3, max: 2.4, step: 0.1 };
const within = (v: unknown, r: { min: number; max: number; step: number }, or: number): number => (typeof v === "number" && v >= r.min && v <= r.max ? Math.round(v / r.step) * r.step : or);
const tidy = (n: number): number => Math.round(n * 100) / 100;
export function readLook(raw: unknown): CodeLook {
  const l = (raw && typeof raw === "object" ? raw : {}) as Partial<CodeLook>;
  return { theme: THEMES.find((t) => t.id === l.theme)?.id ?? LOOK.theme, size: tidy(within(l.size, SIZES, LOOK.size)), lines: tidy(within(l.lines, LINES, LOOK.lines)), font: FONTS.find((f) => f.id === l.font)?.id ?? LOOK.font };
}
export const isOwn = (a: CodeLook): boolean => a.theme !== LOOK.theme || a.size !== LOOK.size || a.lines !== LOOK.lines || a.font !== LOOK.font;

const PARTS: readonly Part[] = ["word", "name", "text", "value", "note", "type", "sign", "ink"];
/** `null` takes away what is worn around it, for Mini's own. */
export const colours = (p: Palette | null): Record<string, string> => ({ ...Object.fromEntries(PARTS.map((k) => [`--code-${k}`, p?.[k] ?? "initial"])), "--ed-surface": p?.ground ?? "initial" });
/** What the Editor's style is given, for the look and for the light or dark that Mini has now. */
export function varsOf(look: CodeLook, dark: boolean): Record<string, string> {
  const theme = themeOf(look.theme), p = dark ? theme.dark : theme.light;
  return {
    ...(p ? colours(p) : {}),
    ...(look.size === LOOK.size ? {} : { "--code-size": `${look.size}px` }),
    ...(look.lines === LOOK.lines ? {} : { "--code-lines": String(look.lines) }),
    ...(look.font === LOOK.font ? {} : { "--code-font": FONTS.find((f) => f.id === look.font)?.stack ?? "var(--mono)" }),
  };
}

const channel = (v: number): number => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const bright = (hex: string): number => { const n = Number.parseInt(hex.slice(1), 16); return 0.2126 * channel(n >> 16) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255); };
export const contrast = (a: string, b: string): number => { const [hi = 0, lo = 0] = [bright(a), bright(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
