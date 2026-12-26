// A key that a program broke into pieces, one on each line, as `fold` and narrow tables do. No line shows it whole, so the lines are read
// on from the one it starts in. Pure.
import { knownKeys, type Range } from "../secretCover";

/** The end of a line where a key that tells what it is by its first letters begins. */
const BEGINS = /(?<![A-Za-z0-9_])(?:gh[pousr]_|github_pat_|gl[a-z]{2,5}-|AKIA|ASIA|(?:sk|rk|whsec)[-_]|xox[a-z]-|xapp-|AIza|ya29\.|GOCSPX-|npm_|pypi-|hf_|do[opr]_v1_|shp[a-z]{2}_|SG\.|AGE-SECRET-KEY-1|eyJ)[A-Za-z0-9_.+/=-]{0,2000}$/;
/** A line that is nothing but what keys are made of ... */
const ALONE = /^\s*([A-Za-z0-9_.+/-]{1,2000}={0,2})\s*$/;
/** ... and is taken for a piece of one: with digits in it, or long. */
const PIECE = /^(?:(?=\D*\d).{6,}|[^.]{16,})$/;
const MOST = 12;

export interface Piece { line: number; range: Range }

/**
 * What of the lines after `at` belongs to a value that starts in it, and the value put together; null when none does.
 * `ranges`: what is covered in that line already.
 */
export function goesOn(lines: readonly string[], at: number, ranges: readonly Range[]): { pieces: Piece[]; value: string } | null {
  const first = (lines[at] ?? "").trimEnd(), last = ranges[ranges.length - 1];
  const covered = !!last && last[1] >= first.length;
  const from = covered ? last[0] : BEGINS.exec(first)?.index ?? -1;
  if (from < 0) return null;
  const pieces: Piece[] = [{ line: at, range: [from, first.length] }];
  let value = first.slice(from), folded = false;
  for (let i = at + 1; i < lines.length && i <= at + MOST; i++) {
    const text = lines[i] ?? "", piece = ALONE.exec(text)?.[1];
    // Cut at one width, every line is as long as the first and only the last is shorter. A line drawn again is not a next piece.
    const even = first.length >= 8 && text.trimEnd().length === first.length;
    if (!piece || !(PIECE.test(piece) || even || (folded && text.length < first.length)) || piece.includes(value.slice(0, 6)) || value.startsWith(piece)) break;
    folded = even;
    const start = text.indexOf(piece);
    pieces.push({ line: i, range: [start, start + piece.length] });
    value += piece;
  }
  if (pieces.length < 2) return null;
  return covered || knownKeys(value).some((r) => r[0] === 0) ? { pieces, value } : null;
}

const WORDS = /[A-Za-z0-9_+/=-]{10,}/g;
/** The places in a line that show a part of one of these values: long, or with letters and digits, so no plain word is taken for one. */
export function partsOf(line: string, values: readonly string[]): Range[] {
  const out: Range[] = [];
  // The letter of a line break written as \n is not the piece's own.
  for (const m of line.replace(/\\[nrt]/g, "  ").matchAll(WORDS)) {
    const w = m[0];
    if ((w.length >= 16 || (/\d/.test(w) && /[A-Za-z]/.test(w))) && values.some((v) => v.length > w.length && v.includes(w))) out.push([m.index, m.index + w.length]);
  }
  return out;
}
