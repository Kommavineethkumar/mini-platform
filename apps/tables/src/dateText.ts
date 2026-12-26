// A new day written into a cell the way its column already writes days: the same order, separators, names and noughts, with the time of
// day left as it stands. For every view that moves a row to another day (the calendar, a timeline). It only makes the words; the change
// itself goes through the desk. A workbook keeps a day as a number in the cell's own look, so there the words are the certain ones,
// "2026-04-03 14:30", and the file shows them its own way (ui/tables/src/file/xlsxCells.ts, `store`). Pure.
import type { FileSheet } from "@mini/tables";
import { localDayFirst, readWhen } from "@mini/tables/file";
import { DAY, MONTH_NAMES, once } from "@mini/tables/ask";

type Sheet = Pick<FileSheet, "columns" | "rows" | "text" | "key"> & Partial<Pick<FileSheet, "raw" | "formula">>;

/** A piece of a written day: words that stay, or a part that follows the day. A part that cannot tell how it is written is null there. */
type Bit = string | { is: "year"; short: boolean } | { is: "day" | "month"; padded: boolean | null } | { is: "name"; long: boolean | null; as: Letters } | { is: "nth"; as: Letters } | { is: "weekday"; long: boolean; as: Letters };
type Letters = "Aa" | "AA" | "aa";
interface Way { bits: readonly Bit[]; /** The day of the week in front, the order and the separators, without what only this one day says. */ shape: string; /** Two figures that could change places. */ figures: boolean }

const CLOCK = "((?:T|[ ,]+)\\d{1,2}:\\d{2}.*)?";
const YMD = new RegExp(`^(\\d{4})([-/.])(\\d{1,2})([-/.])(\\d{1,2})${CLOCK}$`, "i");
const FIGURES = new RegExp(`^(\\d{1,2})([-/.])(\\d{1,2})\\2(\\d{4}|\\d{2})${CLOCK}$`, "i");
const DAY_NAME = new RegExp(`^(?:([a-z]{3,9})(,? ))?(\\d{1,2})(st|nd|rd|th)?([- /])([a-z]{3,9})(\\.?,?[- /])(\\d{4}|\\d{2})${CLOCK}$`, "i");
const NAME_DAY = new RegExp(`^(?:([a-z]{3,9})(,? ))?([a-z]{3,9})(\\.? )(\\d{1,2})(st|nd|rd|th)?(,? )(\\d{4})${CLOCK}$`, "i");
const WEEK = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const padded = (figure: string): boolean | null => (figure.length === 1 ? false : figure.startsWith("0") ? true : null);
const letters = (word: string): Letters => (word === word.toLowerCase() ? "aa" : word === word.toUpperCase() ? "AA" : "Aa");
const cased = (word: string, as: Letters): string => (as === "aa" ? word.toLowerCase() : as === "AA" ? word.toUpperCase() : word);
/** "May" is the short name and the long one. */
const long = (name: string): boolean | null => (/^may$/i.test(name) ? null : name.length > 4 || /^(?:june|july)$/i.test(name));
const nth = (d: number): string => (d % 100 > 10 && d % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][d % 10] ?? "th");

/** How a cell writes its day, or null when it is no day. The time of day is its last piece. `turned`: the month is the first figure. */
function wayOf(cell: string, turned: boolean): Way | null {
  const s = cell.trim();
  if (!readWhen(s)) return null;
  const made = (bits: Bit[], clock: string | undefined, figures = false): Way => ({ bits: clock ? [...bits, clock] : bits, figures, shape: bits.map((b) => (typeof b === "string" ? b : b.is === "year" ? `y${b.short ? 2 : 4}` : b.is === "weekday" ? `w${b.long}${b.as}` : b.is === "nth" ? `n${b.as}` : b.is[0])).join("|") });
  const before = (name: string | undefined, gap = ""): Bit[] => (name ? [{ is: "weekday", long: name.length > 4, as: letters(name) }, gap] : []);
  let m = YMD.exec(s);
  if (m) return made([{ is: "year", short: false }, m[2], { is: "month", padded: padded(m[3]) }, m[4], { is: "day", padded: padded(m[5]) }], m[6]);
  m = FIGURES.exec(s);
  if (m) {
    const [first, second] = turned && m[2] !== "." ? (["month", "day"] as const) : (["day", "month"] as const);
    return made([{ is: first, padded: padded(m[1]) }, m[2], { is: second, padded: padded(m[3]) }, m[2], { is: "year", short: m[4].length === 2 }], m[5], m[2] !== ".");
  }
  m = DAY_NAME.exec(s);
  if (m) return made([...before(m[1], m[2]), { is: "day", padded: padded(m[3]) }, ...(m[4] ? [{ is: "nth", as: letters(m[4]) } as const] : []), m[5], { is: "name", long: long(m[6]), as: letters(m[6]) }, m[7], { is: "year", short: m[8].length === 2 }], m[9]);
  m = NAME_DAY.exec(s);
  if (m) return made([...before(m[1], m[2]), { is: "name", long: long(m[3]), as: letters(m[3]) }, m[4], { is: "day", padded: padded(m[5]) }, ...(m[6] ? [{ is: "nth", as: letters(m[6]) } as const] : []), m[7], { is: "year", short: false }], m[9]);
  return null;
}

interface Habit { /** The way most of its cells have, without a time of day. */ way: Way | null; /** 03/04 is the fourth of March. */ turned: boolean | null; zeros: boolean | null; long: boolean | null; /** Most of its cells are days a workbook keeps as numbers. */ stored: boolean }
const LOOKED_AT = 2_000;

/** How a column writes its days, looked up once for a sheet as it reads now. */
const habitOf = (sheet: Sheet, col: number): Habit => once(sheet, `days written:${col}`, () => {
  const step = Math.max(1, Math.floor(sheet.rows / LOOKED_AT));
  let turned: boolean | null = null, stored = 0, filled = 0;
  // Only a cell whose figures could change places tells the order, by what the column took it for. The first such cell settles it.
  for (let r = 0; r < sheet.rows && turned === null; r++) {
    const text = sheet.text(r, col), key = text && FIGURES.test(text.trim()) && !text.includes(".") ? sheet.key(r, col) : null, when = key === null ? null : readWhen(text);
    if (when && when.day !== when.month) turned = key === when.month;
  }
  const ways = new Map<string, { n: number; way: Way }>(), zeros = [0, 0], names = [0, 0];
  for (let r = 0; r < sheet.rows; r += step) {
    const text = sheet.text(r, col);
    if (!text.trim()) continue;
    filled++;
    if (typeof sheet.raw?.(r, col) === "number") stored++;
    const way = wayOf(text, turned ?? false);
    if (!way) continue;
    const had = ways.get(way.shape);
    if (had) had.n++; else ways.set(way.shape, { n: 1, way });
    for (const b of way.bits) if (typeof b !== "string") { if ("padded" in b && b.padded !== null) zeros[+b.padded]++; if (b.is === "name" && b.long !== null) names[+b.long]++; }
  }
  const best = [...ways.values()].sort((a, b) => b.n - a.n)[0]?.way ?? null, most = ([no, yes]: number[]): boolean | null => (no === yes ? null : yes > no);
  return { way: best && { ...best, bits: best.bits.filter((b, i) => typeof b !== "string" || i < best.bits.length - 1) }, turned, zeros: most(zeros), long: most(names), stored: stored * 2 > filled };
});

function written(way: Way, t: number, zeros: boolean, wide: boolean): string {
  const d = new Date(t), month = MONTH_NAMES[d.getUTCMonth()], own = way.bits.find((b): b is Extract<Bit, { is: "day" | "month" }> => typeof b !== "string" && "padded" in b && b.padded !== null);
  return way.bits.map((b) => {
    if (typeof b === "string") return b;
    if (b.is === "year") return b.short ? String(d.getUTCFullYear()).slice(-2) : String(d.getUTCFullYear()).padStart(4, "0");
    if (b.is === "nth") return cased(nth(d.getUTCDate()), b.as);
    if (b.is === "weekday") { const name = WEEK[d.getUTCDay()]; return cased(b.long ? name : name.slice(0, 3), b.as); }
    if (b.is === "name") return cased(b.long ?? wide ? month : month.slice(0, 3), b.as);
    const n = String(b.is === "day" ? d.getUTCDate() : d.getUTCMonth() + 1);
    return b.padded ?? own?.padded ?? zeros ? n.padStart(2, "0") : n;
  }).join("");
}
const two = (n: number): string => String(n).padStart(2, "0");
/** "2026-04-03", which reads the same everywhere. */
export const plainDate = (ms: number): string => { const d = new Date(ms); return `${String(d.getUTCFullYear()).padStart(4, "0")}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`; };

/**
 * The words that put the day of `ms` into a cell of column `col`. `was`: the cell that is changed, as its row or as its text; its own way
 * of writing and its time of day then stay. Without it, or where it holds no day, the way of most of the column is taken, or that of
 * another column of days, or 2026-04-03. What comes out always reads as that very day in that column.
 */
export function writeDate(sheet: Sheet, col: number, ms: number, was?: string | number): string {
  const day = Math.floor(ms / DAY) * DAY, row = typeof was === "number" ? was : -1, text = typeof was === "string" ? was : row >= 0 && row < sheet.rows ? sheet.text(row, col) : "";
  const habit = habitOf(sheet, col), raw = row >= 0 && row < sheet.rows ? sheet.raw?.(row, col) : undefined;
  if (sheet.raw && (typeof raw === "number" || (typeof raw !== "string" && (habit.stored || !habit.way)))) {
    // The cell may keep a time of day that its look does not show.
    const key = typeof raw === "number" ? sheet.key(row, col) : null, at = key === null ? readWhen(text)?.day ?? 0 : key, clock = ((at % DAY) + DAY) % DAY, s = Math.round(clock / 1000) % 86_400;
    return `${plainDate(day)}${s ? ` ${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}${s % 60 ? `:${two(s % 60)}` : ""}` : ""}`;
  }
  const others = habit.way && habit.turned !== null ? [] : sheet.columns.flatMap((c, i) => (i !== col && c.kind === "date" ? [habitOf(sheet, i)] : []));
  const turned = habit.turned ?? others.find((h) => h.turned !== null)?.turned ?? !localDayFirst();
  const mine = wayOf(text, turned), way = mine ?? habit.way ?? (sheet.raw ? null : others.find((h) => h.way)?.way), clock = mine ? text.trim().slice(dayPart(text.trim()).length) : "";
  if (!way) return plainDate(day);
  // A habit found before the order was known has it the usual way round.
  const right = way.figures && !mine ? { ...way, bits: inOrder(way.bits, turned) } : way;
  const reads = (s: string): boolean => { const w = readWhen(s), t = w && (turned ? w.month : w.day); return t !== null && Math.floor(t / DAY) * DAY === day; };
  // Noughts are usual but where the month comes first, and in front of a name they are not.
  const named = right.bits.some((b) => typeof b !== "string" && b.is === "name"), zeros = habit.zeros ?? (named ? false : !(right.figures && turned));
  const full = { ...right, bits: right.bits.map((b): Bit => (typeof b !== "string" && b.is === "year" ? { is: "year", short: false } : b)) };
  for (const w of [right, full]) { const s = written(w, day, zeros, habit.long ?? false); if (reads(s)) return s; }
  return plainDate(day) + clock;
}
/** A written day without its time of day. */
const dayPart = (s: string): string => s.replace(/(?:T|[ ,]+)\d{1,2}:\d{2}.*$/i, "");
function inOrder(bits: readonly Bit[], turned: boolean): Bit[] {
  const [a, sep, b, ...rest] = bits, first = typeof a === "string" ? a : a.is, wanted = turned ? "month" : "day";
  return first === wanted ? [...bits] : [b, sep, a, ...rest];
}
