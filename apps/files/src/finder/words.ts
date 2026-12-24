// Find a file (Labs): the words a person typed, found in names and in text. Capitals and accents do not matter, and a name written
// with its accents apart (as a Mac keeps them) is the same name.

const MARKS = /[\u0300-\u036f]/g;
const ascii = (text: string): boolean => {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 127) return false;
  return true;
};
/** Text to compare: small letters, no accents. Line ends stay where they are. */
export const fold = (text: string): string => ascii(text) ? text.toLowerCase() : text.normalize("NFD").toLowerCase().normalize("NFD").replace(MARKS, "").replace(/ς/g, "σ");

/** Where the folded words stand in `text` itself, first to last, joined where they touch. */
export function spansOf(text: string, words: readonly string[]): [number, number][] {
  const folded = fold(text), found: [number, number][] = [];
  let origin: number[] | undefined;
  if (!ascii(text)) {
    origin = [];
    let at = 0;
    for (const letter of text) {
      for (let i = fold(letter).length; i > 0; i--) origin.push(at);
      at += letter.length;
    }
    origin.push(at);
    // Written in a way that cannot be counted back letter by letter: nothing is marked rather than the wrong letters.
    if (origin.length !== folded.length + 1) return [];
  }
  for (const word of words) {
    if (!word) continue;
    for (let at = folded.indexOf(word); at >= 0; at = folded.indexOf(word, at + word.length)) {
      const end = at + word.length;
      if (!origin) { found.push([at, end]); continue; }
      const from = origin[at] ?? 0;
      let to = end;
      while (to < origin.length - 1 && origin[to] === origin[to - 1]) to++;
      let stop = origin[to] ?? text.length;
      // The accents of the last letter belong to it.
      while (stop < text.length && /[\u0300-\u036f]/.test(text.charAt(stop))) stop++;
      found.push([from, stop]);
    }
  }
  found.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const out: [number, number][] = [];
  for (const [from, to] of found) {
    const last = out[out.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to); else out.push([from, to]);
  }
  return out;
}

export interface Bit { text: string; hit?: true }
/** A text in pieces, the found words apart. */
export function bitsOf(text: string, words: readonly string[]): Bit[] {
  const out: Bit[] = [];
  let at = 0;
  for (const [from, to] of words.length ? spansOf(text, words) : []) {
    if (from > at) out.push({ text: text.slice(at, from) });
    out.push({ text: text.slice(from, to), hit: true });
    at = to;
  }
  if (at < text.length || !out.length) out.push({ text: text.slice(at) });
  return out;
}

/** The ways a word may be written that count as the same: itself, and without its plural s ("invoices" finds "Invoice 2041"). */
export const formsOf = (word: string): string[] => /^[a-z]{4,}[^s\W\d]s$/.test(word) ? [word, word.slice(0, -1)] : [word];
export const holds = (folded: string, word: string): boolean => formsOf(word).some((form) => folded.includes(form));
/** What of the words to mark in this text: the word as typed where it is there, else its shorter form. */
export const marksFor = (text: string, words: readonly string[]): string[] => { const folded = fold(text); return words.flatMap((w) => formsOf(w).find((form) => folded.includes(form)) ?? []); };

/** A long name whose found word would be cut off at the end of a row: its beginning, then the part around the word. */
export function nameBits(name: string, words: readonly string[], room = 40): Bit[] {
  const bits = bitsOf(name, words), at = bits.findIndex((b) => b.hit), before = bits.slice(0, at).reduce((n, b) => n + b.text.length, 0);
  if (at < 1 || before + (bits[at]?.text.length ?? 0) <= room) return bits;
  // Letters, not halves of them, and a word or two before the one that was found.
  const letters = [...bits.slice(0, at).map((b) => b.text).join("")];
  return [{ text: `${letters.slice(0, 16).join("").trimEnd()}…${letters.slice(-8).join("").replace(/^\S* /, "")}` }, ...bits.slice(at)];
}

const CLIP = 160, LEAD = 28;
/** The line of `text` that says most of what was asked, cut to a length that fits a row. */
export function lineWith(text: string, words: readonly string[]): string {
  const folded = fold(text);
  let best = "", most = 0;
  for (const word of words) for (const form of formsOf(word)) {
    let at = folded.indexOf(form);
    for (let tries = 0; at >= 0 && tries < 40; tries++) {
      const from = folded.lastIndexOf("\n", at - 1) + 1, next = folded.indexOf("\n", at), end = next < 0 ? folded.length : next;
      const line = folded.slice(from, Math.min(end, from + 20_000)), held = words.filter((w) => holds(line, w)).length;
      if (held > most) { most = held; best = originalLine(text, folded, from, at, at + form.length); }
      if (held === words.length) return best;
      at = folded.indexOf(form, end);
    }
  }
  return best;
}
/** The words around [at, end) of the folded text, as they are written in the file. */
function originalLine(text: string, folded: string, from: number, at: number, end: number): string {
  let line: string;
  if (text.length === folded.length) {
    const next = text.indexOf("\n", at);
    line = text.slice(from, Math.min(next < 0 ? text.length : next, from + 20_000));
  } else {
    let row = 0;
    for (let i = folded.indexOf("\n"); i >= 0 && i < from; i = folded.indexOf("\n", i + 1)) row++;
    let start = 0;
    for (; row > 0; row--) start = text.indexOf("\n", start) + 1;
    const next = text.indexOf("\n", start);
    line = text.slice(start, Math.min(next < 0 ? text.length : next, start + 20_000));
  }
  const [hit] = spansOf(line, [folded.slice(at, end)]);
  let cut = hit && hit[0] > LEAD ? hit[0] - LEAD : 0;
  // Cut between words, and never through a letter made of two halves.
  if (cut) { const space = line.indexOf(" ", cut); cut = space >= 0 && space < (hit?.[0] ?? 0) ? space + 1 : /[\udc00-\udfff]/.test(line.charAt(cut)) ? cut + 1 : cut; }
  const rest = line.slice(cut, cut + CLIP);
  return `${cut ? "…" : ""}${rest.replace(/[\ud800-\udbff]$/, "").replace(/\s+/g, " ").trim()}`;
}
