// Labs: Sessions by what they are doing. A session's screen as a few lines of text, for its small picture. Pure but for the shape of
// xterm's buffer; it reads the rows on screen and nothing above them, so it costs the same after a million lines.
interface Cell { getChars(): string; getWidth(): number; isFgRGB(): boolean; isFgPalette(): boolean; getFgColor(): number }
interface Line { translateToString(trim?: boolean): string; readonly length?: number; getCell?(x: number, cell?: Cell): Cell | undefined }
export interface Screen { readonly rows: number; readonly cols: number; readonly buffer: { readonly active: { readonly type: string; readonly baseY: number; getLine(i: number): Line | undefined } } }

export const PICTURE_ROWS = 24;
/** A picture is never drawn narrower or wider than this many letters, so a word reads at one size in every picture but a wide one. */
const COLS_MIN = 56, COLS_MAX = 110;

/** Letters `from` to `to` of a line in a colour of their own. */
export interface Ink { from: number; to: number; color: string }
/** `inks`: for each line, the letters that are not in the terminal's plain colour. Absent from the host's text, which has none. */
export interface Picture { lines: string[]; cols: number; inks?: Ink[][] }
const endOf = (lines: readonly string[]): number => { let end = lines.length; while (end > 0 && !lines[end - 1]?.trim()) end--; return end; };
const sized = (lines: string[]): Picture => ({ lines: lines.map((l) => l.slice(0, COLS_MAX)), cols: Math.min(COLS_MAX, Math.max(COLS_MIN, ...lines.map((l) => l.length))) });

/** The terminal's own 16 colours, by the names xterm's theme gives them. */
export type Palette = Partial<Record<"black" | "red" | "green" | "yellow" | "blue" | "magenta" | "cyan" | "white" | "brightBlack" | "brightRed" | "brightGreen" | "brightYellow" | "brightBlue" | "brightMagenta" | "brightCyan" | "brightWhite", string | undefined>>;
const NAMES = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white", "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite"] as const;
const lit = (r: number, g: number, b: number): string => `rgb(${r} ${g} ${b})`; // style-ok: a colour a program printed in
/** One of the 256 colours: the theme's 16, a cube of six steps each way, then greys. */
export function colorOf(n: number, p: Palette): string | null {
  const name = NAMES[n];
  if (name) return p[name] ?? null;
  if (n >= 232) { const v = 8 + (n - 232) * 10; return lit(v, v, v); }
  const step = (k: number) => { const x = Math.floor((n - 16) / k) % 6; return x ? 55 + x * 40 : 0; };
  return lit(step(36), step(6), step(1));
}

function inksOf(line: Line | undefined, p: Palette): Ink[] {
  const out: Ink[] = [];
  if (!line?.getCell) return out;
  let cell: Cell | undefined;
  for (let x = 0, at = 0; x < Math.min(line.length ?? 0, COLS_MAX) && at < COLS_MAX; x++) {
    cell = line.getCell(x, cell);
    if (!cell) break;
    if (cell.getWidth() === 0) continue; // the second half of a wide letter
    const chars = cell.getChars(), to = at + (chars.length || 1), n = cell.getFgColor();
    const color = !chars.trim() ? null : cell.isFgRGB() ? lit((n >> 16) & 255, (n >> 8) & 255, n & 255) : cell.isFgPalette() ? colorOf(n, p) : null;
    const last = out.at(-1);
    if (color && last?.to === at && last.color === color) last.to = to; else if (color) out.push({ from: at, to, color });
    at = to;
  }
  return out;
}

/** What is on the screen now: its last rows, or the whole of a full-screen program's from its top. In colour with a `palette`. */
export function pictureOf(t: Screen, palette?: Palette): Picture {
  const b = t.buffer.active, lines: string[] = [];
  for (let i = b.baseY; i < b.baseY + t.rows; i++) lines.push(b.getLine(i)?.translateToString(true) ?? "");
  const end = endOf(lines), from = b.type === "alternate" ? 0 : Math.max(0, end - PICTURE_ROWS), rows = lines.slice(from, Math.min(end, from + PICTURE_ROWS));
  return { ...sized(rows), ...(palette ? { inks: rows.map((_, i) => inksOf(b.getLine(b.baseY + from + i), palette)) } : {}) };
}
/** The same from the text the host keeps. */
export const pictureFrom = (text: string): Picture => { const lines = text.replace(/\r/g, "").split("\n"); return sized(lines.slice(0, endOf(lines)).slice(-PICTURE_ROWS)); };

/** The last lines that say something, to be read: what a failed command ended with. Closing brackets and rules say nothing, and what all of them are set in by is taken off. */
export function lastWords(lines: readonly string[], n: number): string[] {
  const out = lines.map((l) => l.replace(/\t/g, "  ").trimEnd()).filter((l) => /[\p{L}\p{N}]/u.test(l)).slice(-n);
  const by = Math.min(...out.map((l) => l.length - l.trimStart().length));
  return Number.isFinite(by) ? out.map((l) => l.slice(by)) : out;
}
