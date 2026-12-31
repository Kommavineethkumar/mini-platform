// Laying two edits of one text together, by lines and then by the words of a line, with no model: what each side changed in
// the text both started from. Shared by Notes (Baton's held edits and two people's edits of a shared note) and the shell (One
// surface: a note, its sticky and its card changed at once). Pure.

/** Past this many line pairs a diff stops looking for the smallest change and calls the whole middle one change. */
const DIFF_CELLS = 4_000_000;

/** A change between two texts, by lines: base lines `[start, end)` became `lines`. */
export interface Hunk { start: number; end: number; lines: string[] }

export const linesOf = (text: string): string[] => text.split("\n");
export const sameLines = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((l, i) => l === b[i]);

/**
 * The changes that turn the items `a` into `b` (lines, or the words of a line), smallest first found by a
 * longest-common-subsequence walk over the items both do not share at their start and end. Hunks never touch: at least
 * one unchanged item sits between two.
 */
export function diffHunks(a: readonly string[], b: readonly string[]): Hunk[] {
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let q = 0;
  while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
  const am = a.slice(p, a.length - q), bm = b.slice(p, b.length - q);
  if (!am.length && !bm.length) return [];
  if (!am.length || !bm.length || am.length * bm.length > DIFF_CELLS) return [{ start: p, end: p + am.length, lines: bm }];
  // lcs[i][j]: the longest common run of am[i..] and bm[j..], in one flat array.
  const w = bm.length + 1;
  const lcs = new Uint32Array((am.length + 1) * w);
  for (let i = am.length - 1; i >= 0; i--) {
    for (let j = bm.length - 1; j >= 0; j--) {
      lcs[i * w + j] = am[i] === bm[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
    }
  }
  const out: Hunk[] = [];
  let i = 0, j = 0;
  let open: Hunk | null = null;
  const close = () => { if (open) { out.push(open); open = null; } };
  while (i < am.length || j < bm.length) {
    if (i < am.length && j < bm.length && am[i] === bm[j]) { close(); i++; j++; continue; }
    open ??= { start: p + i, end: p + i, lines: [] };
    if (j < bm.length && (i >= am.length || lcs[i * w + j + 1] >= lcs[(i + 1) * w + j])) { open.lines.push(bm[j]); j++; }
    else { i++; open.end = p + i; }
  }
  close();
  return out;
}

/** The line changes that turn `before` into `after`. */
export function lineHunks(before: string, after: string): Hunk[] {
  return before === after ? [] : diffHunks(linesOf(before), linesOf(after));
}

/**
 * Whether two line changes of the same base meet: they share a line, or one inserts lines inside the other or at either
 * edge of it (which of the two would come first is the person's call, so that is a clash too).
 */
export function meets(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
  if (a.start === a.end) return b.start <= a.start && a.start <= b.end;
  if (b.start === b.end) return a.start <= b.start && b.start <= a.end;
  return a.start < b.end && b.start < a.end;
}

const sameHunk = (a: Hunk, b: Hunk): boolean => a.start === b.start && a.end === b.end && sameLines(a.lines, b.lines);

/** The words of a run, without its spaces. */
const solid = (words: readonly string[]): string => words.filter((w) => /\S/.test(w)).join(" ");

/**
 * Each insertion or deletion moved as far right as it can go without changing what it does (and not past the next
 * change), so the same change found from two texts sits in the same place: "and" + " mint" + " tea" and "and " + "mint "
 * + "tea" are one insertion.
 */
function slid(base: readonly string[], hunks: readonly Hunk[]): Hunk[] {
  return hunks.map((h, k) => {
    const limit = hunks[k + 1]?.start ?? base.length;
    let { start, end } = h;
    let lines = h.lines;
    if (start === end && lines.length) {
      while (start < limit && base[start] === lines[0]) { lines = [...lines.slice(1), base[start] ?? ""]; start++; }
      return { start, end: start, lines };
    }
    if (!lines.length) while (end < limit && base[start] === base[end]) { start++; end++; }
    return { start, end, lines };
  });
}

/** How many words of the line neither change touches sit between the two. */
const wordsBetween = (base: readonly string[], a: Hunk, b: Hunk): number =>
  base.slice(Math.min(a.end, b.end), Math.max(a.start, b.start)).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

/**
 * A line's words, the spaces between them and each other mark, in order: joined, they are the line again. Vowels that a script writes as
 * marks (Hindi, Tamil, Arabic) and the joiners between letters belong to their word, and an emoji made of several is one mark.
 */
const WORD = /\s+|[\p{L}\p{M}\p{N}_\u200c\u200d]+(?:['’-][\p{L}\p{M}\p{N}_\u200c\u200d]+)*|\p{RI}{2}|[^\s\p{L}\p{M}\p{N}_\u200c\u200d](?:[\p{M}\p{Emoji_Modifier}]|\u200d[^\s\p{L}\p{M}\p{N}_\u200c\u200d])*/gu;
export const wordsOf = (line: string): string[] => line.match(WORD) ?? [];

/**
 * One line changed by both: both sides' words laid together, word by word, or null when both changed
 * the same words (or one added words right beside the other's change, where which comes first is the person's call).
 * The same change made by both counts once. With `apart`, also null when fewer than that many words neither side touched
 * sit between a change of one side and a change of the other.
 */
export function mergeLine(was: string, mine: string, theirs: string, apart = 0): string | null {
  if (mine === theirs || was === theirs) return mine;
  if (was === mine) return theirs;
  const base = wordsOf(was);
  const m = slid(base, diffHunks(base, wordsOf(mine)));
  const all = [...m];
  for (const t of slid(base, diffHunks(base, wordsOf(theirs)))) {
    if (m.some((x) => sameHunk(x, t))) continue;
    if (m.some((x) => meets(x, t) || (apart > 0 && wordsBetween(base, x, t) < apart))) return null;
    // The same words added or taken out by both, in two places: likely one change seen two ways, so the person's call.
    const said = solid(t.lines) || solid(base.slice(t.start, t.end));
    if (said && m.some((x) => solid(x.lines) === solid(t.lines) && solid(base.slice(x.start, x.end)) === solid(base.slice(t.start, t.end)))) return null;
    all.push(t);
  }
  all.sort((x, y) => x.start - y.start || x.end - y.end);
  let out = "", i = 0;
  for (const h of all) { out += base.slice(i, h.start).join("") + h.lines.join(""); i = h.end; }
  return out + base.slice(i).join("");
}

/**
 * A stretch both changed, laid together line by line with `mergeLine`: only when neither added or removed a line there,
 * so each line of one side stands for the same line of the other. Null when they cannot be laid together.
 */
export function mergeLines(was: readonly string[], mine: readonly string[], theirs: readonly string[]): string[] | null {
  if (!was.length || mine.length !== was.length || theirs.length !== was.length) return null;
  const out: string[] = [];
  for (let k = 0; k < was.length; k++) {
    const line = mergeLine(was[k] ?? "", mine[k] ?? "", theirs[k] ?? "");
    if (line === null) return null;
    out.push(line);
  }
  return out;
}

/** How many untouched words must sit between two edits of one line for `joinTexts` to join them. */
export const JOIN_WORDS_APART = 3;

/** Whether two line changes share a line or sit right beside each other, with no untouched line between them. */
const touches = (a: Hunk, b: Hunk): boolean => a.start <= b.end && b.start <= a.end;

/**
 * Two whole texts written from `base`, joined without asking anyone, or null when a person has to choose. Stricter than
 * laying edits together for someone who then looks at them: joined only when at least one untouched line sits between every
 * change of one side and every change of the other, or when both changed the one line and at least JOIN_WORDS_APART untouched
 * words sit between their changes there. The same change made by both counts once; the same lines added or taken out by both
 * in two places are likely one change seen two ways, so they are not joined. Everything either side added is in the answer.
 */
export function joinTexts(base: string, mine: string, theirs: string): string | null {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  // Two texts written into an empty one: which comes first is the person's call.
  if (!base.trim()) return null;
  const was = linesOf(base), m = lineHunks(base, mine);
  const all = [...m];
  for (const t of lineHunks(base, theirs)) {
    if (m.some((x) => sameHunk(x, t))) continue;
    const near = m.filter((x) => touches(x, t));
    const x = near[0];
    if (x) {
      // Both changed one and the same line, and only that one: by its words, when they are clearly apart.
      if (near.length > 1 || x.start !== t.start || x.end !== t.end || x.end - x.start !== 1 || x.lines.length !== 1 || t.lines.length !== 1) return null;
      const line = mergeLine(was[x.start] ?? "", x.lines[0] ?? "", t.lines[0] ?? "", JOIN_WORDS_APART);
      if (line === null) return null;
      all[all.indexOf(x)] = { ...x, lines: [line] };
      continue;
    }
    const added = solid(t.lines), taken = solid(was.slice(t.start, t.end));
    if ((added || taken) && m.some((y) => solid(y.lines) === added && solid(was.slice(y.start, y.end)) === taken)) return null;
    all.push(t);
  }
  all.sort((x, y) => x.start - y.start);
  const out: string[] = [];
  let at = 0;
  for (const h of all) { out.push(...was.slice(at, h.start), ...h.lines); at = h.end; }
  return [...out, ...was.slice(at)].join("\n");
}
