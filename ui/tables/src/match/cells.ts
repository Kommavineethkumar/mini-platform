// When two cells of two tables say the same: capital letters, spaces at the ends, and how a number or a date is written do not
// count. Everything else does: "00731" is not 731, and "Lin B" is not "Lin". Nothing here guesses at what comes near. Pure.
import { hasDigit, readNumber, readWhen } from "../file/values";
import type { Column, Sheet } from "../types";

/** What a cell says: a number, a piece of text, or "" for nothing. Two cells that say the same have the same one. */
export type Said = string | number;
export type Reader = (row: number) => Said;

/** "00731" names something; read as a number it would be another name. */
const isCode = (s: string): boolean => s.charCodeAt(0) === 48 && s.length > 1 && /^\d+$/.test(s);
const DAY = "\u0001d", YES = "\u0001y";

/**
 * Reads one column the way that goes with the column it is held against: text is read as a number only beside numbers, or section
 * "1.10" of one contract would be "1.1" of another.
 */
export function readerOf(sheet: Sheet, col: number, beside?: Pick<Column, "kind">): Reader {
  const c = sheet.columns[col], kind = c?.kind ?? "text", scale = 10 ** Math.min(9, c?.look.decimals ?? 0), other = beside?.kind ?? kind;
  const written = (s: string): Said => {
    if (other === "number" && hasDigit(s)) { const n = readNumber(s); if (n && !n.unit) return n.n; }
    if (other === "date" && hasDigit(s)) { const w = readWhen(s); if (w && w.day !== null && w.day === w.month) return `${DAY}${w.day}`; }
    return s.toLowerCase();
  };
  return (row) => {
    const s = sheet.text(row, col).trim();
    if (!s || isCode(s)) return s;
    if (kind === "text") return written(s);
    const k = sheet.key(row, col);
    if (k === null) return written(s);
    // As exact as the column is written: a workbook keeps 10.3333 behind a cell that says 10.33.
    if (kind === "number") { const n = k * scale; return Math.abs(n) < Number.MAX_SAFE_INTEGER ? Math.round(n) / scale : k; }
    if (kind === "date") return `${DAY}${k}`;
    return other === "yesno" ? `${YES}${k}` : s.toLowerCase();
  };
}

/** The ways two cells that say the same may still be written differently. */
export interface Eased {
  spaces: number; capitals: number; numbers: number; dates: number;
  /** One of them, as it stands in each table. */
  example?: readonly [mine: string, theirs: string];
}
export const noneEased = (): Eased => ({ spaces: 0, capitals: 0, numbers: 0, dates: 0 });
export const easedAll = (e: Eased): number => e.spaces + e.capitals + e.numbers + e.dates;
/** Counts one pair of cells that say the same. */
export function countEased(e: Eased, mine: string, theirs: string, said: Said): void {
  if (mine === theirs) return;
  const a = mine.trim(), b = theirs.trim();
  if (a === b) e.spaces++; else if (a.toLowerCase() === b.toLowerCase()) e.capitals++; else if (typeof said === "number") e.numbers++; else e.dates++;
  e.example ??= [mine, theirs];
}

/** "$12" and "€12" hold the same number and are not the same; "$12" and "12" are, as one program writes the sign and another does not. */
function otherSign(a: string, b: string): boolean {
  const x = readNumber(a), y = readNumber(b);
  if (!x || !y || x.sign === y.sign) return false;
  return (x.sign !== "" && y.sign !== "") || x.sign === "%" || y.sign === "%";
}
export type Likeness = "same" | "eased" | "different";
/** Whether a cell of one table says what a cell of the other does. */
export function likeness(mine: Sheet, theirs: Sheet, a: number, b: number): (row: number, other: number) => Likeness {
  const readA = readerOf(mine, a, theirs.columns[b]), readB = readerOf(theirs, b, mine.columns[a]);
  return (row, other) => {
    const s = mine.text(row, a), t = theirs.text(other, b);
    if (s === t) return "same";
    const x = readA(row);
    if (x !== readB(other)) return "different";
    if (x === "") return "same";
    return typeof x === "number" && otherSign(s, t) ? "different" : "eased";
  };
}
