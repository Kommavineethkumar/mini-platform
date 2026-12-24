// Spaces nobody typed on purpose, and characters nobody can see. Whatever may be meant stays: a line break, the joiners that shape
// Tamil, Persian and emoji, the marks that turn Arabic and Hebrew around, the word breaks of Thai, and spaces that set a line in. Pure.

/** A soft hyphen, zero-width spaces, byte order marks and control characters; tabs and line breaks are none of these. */
const GHOST = /[\u00ad\u2060\ufeff]|[^\P{Cc}\t\n\r]/gu;
const WORD_BREAK = /\u200b/g, USES_BREAKS = /[\u0e00-\u0fff\u1000-\u109f\u1780-\u17ff]/;
const TURN = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
const LEAD = /^[ \t\u00a0]+/;
/** After a full stop two spaces are a habit of typists, not a slip; beside a figure they may line it up. */
const DOUBLED = /([^\s\d.!?:;…])[ \u00a0]{2,}(?=[^\s\d])/gu;
const LETTER = /\p{L}/u;
/** Nearly every cell of a real file: nothing outside plain writing, so nothing to look for but spaces. */
const PLAIN = /^[!-~]+(?: [!-~]+)*$/;

export interface CleanHow {
  /** The spaces at the start set a line in ("  Rent" under "Costs"), so they stay. */
  indented?: boolean;
  /** Codes keep the spaces inside them. */
  code?: boolean;
}

/** The text as it was surely meant to read. The same text when nothing is wrong with it. */
export function clean(text: string, how: CleanHow = {}): string {
  if (!text || PLAIN.test(text)) return text;
  const lead = how.indented ? LEAD.exec(text)?.[0] ?? "" : "";
  let s = text.replace(GHOST, "");
  if (!USES_BREAKS.test(s)) s = s.replace(WORD_BREAK, "");
  if (!RIGHT_TO_LEFT.test(s)) s = s.replace(TURN, "");
  s = s.trim();
  if (!how.code && !/[\n\r]/.test(s) && LETTER.test(s)) s = s.replace(DOUBLED, "$1 ");
  return s && lead + s;
}

/** The same with every space alike, to tell whether two cells say the same: "Food\u00a0hall" is "Food hall". */
export const alike = (text: string, how: CleanHow = {}): string => { const s = clean(text, how); return s.includes("\u00a0") || s.includes("\u202f") ? s.replace(/[\u00a0\u202f]/g, " ") : s; };

/** Whether spaces at the start of a column's cells set lines in, as in a list of costs: several depths, or one that keeps coming back. */
export function indents(texts: Iterable<string>): boolean {
  const depths = new Map<number, number>();
  for (const t of texts) {
    const c = t.charCodeAt(0);
    if (c !== 32 && c !== 9 && c !== 160) continue;
    const n = LEAD.exec(t)?.[0].length ?? 0;
    if (n && n < t.length) depths.set(n, (depths.get(n) ?? 0) + 1);
  }
  return depths.size > 1 || [...depths].some(([deep, times]) => deep > 1 && times > 2);
}

/** Spaces that cannot be seen otherwise, for showing what a cell reads now: a dot for each at the ends and for all but one inside. */
export function marks(text: string): { text: string; space: boolean }[] {
  const out: { text: string; space: boolean }[] = [];
  const put = (t: string, space: boolean): void => { const last = out.at(-1); if (!t) return; if (last?.space === space) last.text += t; else out.push({ text: t, space }); };
  for (const m of text.matchAll(/[\s\u200b-\u200f\u2060\ufeff\u00ad]+|[^\s\u200b-\u200f\u2060\ufeff\u00ad]+/g)) {
    const run = m[0], at = m.index, edge = at === 0 || at + run.length === text.length;
    if (!/^[\s\u200b-\u200f\u2060\ufeff\u00ad]/.test(run)) put(run, false);
    else if (/[\u200c\u200d]/.test(run)) put(run, false);
    else if (edge) put("·".repeat(Math.min(3, run.length)), true);
    else if (run === " " || run === "\n") put(run, false);
    else { put(" ", false); put("·".repeat(Math.min(3, Math.max(1, run.length - 1))), true); }
  }
  return out;
}
