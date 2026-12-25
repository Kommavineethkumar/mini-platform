// "Find support for this" beside a note (support/): what the person already has that says something close to a sentence of theirs.
// Every kind of place comes down to the same row: the words, where they are from, and how much of what was looked for they say. The
// rows are those of "Your sources" (gather/model.ts), so they are quoted, cited and opened by the same rules; the words are matched
// and ranked by @mini/sdk/passages, as the Reader does in its PDFs. Pure: no view, no app calls.
import { parseSource, sourceKey } from "@mini/sdk/source";
import { marksIn, mayHold, passagesIn, type Passage, type Term } from "@mini/sdk/passages";
import { isTrashed, plainLine, titleOf, type NoteView } from "../core";
import { flat, fromNotes, type Gathered } from "../gather/model";
import { citesOf } from "../sources/parse";
import type { PdfPassage } from "./askReader";

export interface Support {
  /** What is added to the note, and where it opens. */
  g: Gathered;
  /** The words as they are shown, with the ones that match. */
  text: string; marks: [number, number][];
  before: boolean; after: boolean;
  score: number;
  /** A paragraph of another note: the note, and the words to go to in it. */
  note?: { id: string; words: string };
}

const fileOf = (path: string): string => path.split(/[\\/]/).pop() || path;
/** The most of a passage a source looks for. */
const QUOTE = 600;

/** A page of a PDF, as the Reader answered it. Null when it names no PDF of the workspace. */
export function fromPdf(p: PdfPassage): Gathered | null {
  const place = parseSource({ kind: "document", path: p.path, page: p.page, title: p.title, quote: p.text.slice(0, QUOTE) });
  if (place?.kind !== "document") return null;
  return { key: `pdf\n${p.path}\n${p.page}\n${p.text.slice(0, 40)}`, kind: "pdf", words: p.text, cut: p.after === true, title: p.title || fileOf(p.path), place, via: "Reader", at: p.at, private: false };
}

/** What a person wrote beside a highlight is not what the page says. */
const OWN_REMARK = /^(?:Your note|Note): /;

/**
 * A row that says enough of what is looked for, or null. A highlight or an excerpt stays whole: the person chose where it starts and
 * ends. Of a saved page an app gives the one line where the words stand, and the passage is cut from that.
 */
export function supportOf(g: Gathered, terms: readonly Term[]): Support | null {
  if (!g.place) return null; // what an app keeps for the person alone is no source
  const line = g.match && !OWN_REMARK.test(g.match) ? g.match : "", said = line.replace(/^…|…$/g, "").trim();
  const own = g.words ? passagesIn(g.words, terms)[0] : undefined, inside = said ? passagesIn(said, terms)[0] : undefined;
  if (g.words) {
    const best = inside && inside.score > (own?.score ?? 0) ? inside : own;
    if (!best) return null;
    if (best === inside) return { g, ...shown(inside, line) };
    return { g, text: g.words, marks: marksIn(g.words, terms), before: false, after: g.cut, score: best.score };
  }
  if (!inside) return null;
  const at = shown(inside, line), quote = inside.text.slice(0, QUOTE);
  return { g: { ...g, words: inside.text, cut: at.after, place: { ...g.place, quote } as Gathered["place"] }, ...at };
}
function shown(p: Passage, line: string): Omit<Support, "g"> {
  const said = line.replace(/^…|…$/g, "").trim();
  return { text: p.text, marks: p.marks, score: p.score, before: p.before || (p.from === 0 && line.startsWith("…")), after: p.after || (p.to >= said.length && line.endsWith("…")) };
}

/** The paragraphs of a note in its own words, each on one line, without its title, its headings, code, and quotes that name their source. */
export function paragraphsOf(text: string): string[] {
  const lines = text.split("\n"), title = lines.findIndex((l) => l.trim()), taken = new Set<number>(), out: string[] = [];
  for (const c of citesOf(text)) { taken.add(c.line); for (const q of c.quotes) for (let i = q.from; i <= q.to; i++) taken.add(i); }
  let fence = "", open = false;
  lines.forEach((l, i) => {
    const mark = /^\s*(`{3,}|~{3,})/.exec(l)?.[1] ?? "";
    if (fence) { if (mark.startsWith(fence)) fence = ""; open = false; return; }
    if (mark) { fence = mark; open = false; return; }
    if (i === title || taken.has(i) || !l.trim() || /^\s{0,3}#{1,6}\s/.test(l)) { open = false; return; }
    const item = /^\s*(?:[-*+]|\d+[.)]|>|\|)/.test(l), words = plainLine(l);
    if (open && !item) out[out.length - 1] += ` ${words}`; else out.push(words);
    open = !/^\s*\|/.test(l);
  });
  return out.filter(Boolean);
}

/** Passages of one note, at most. */
const PER_NOTE = 2;
/** What the other notes say: the quotes in them, which are from their page or PDF, and the person's own paragraphs. The sentence itself, copied, is left out. */
export function supportInNotes(notes: readonly NoteView[], openId: string | null, terms: readonly Term[], sentence: string): Support[] {
  const same = flat(sentence).toLowerCase(), out: Support[] = [];
  for (const n of notes) {
    if (n.id === openId || isTrashed(n) || !mayHold(n.text, terms)) continue;
    const title = n.title || titleOf(n.text);
    for (const g of fromNotes([n], openId)) { const s = supportOf(g, terms); if (s) out.push(s); }
    for (const p of passagesIn(paragraphsOf(n.text).join("\n"), terms, PER_NOTE)) {
      if (same && flat(p.text).toLowerCase() === same) continue;
      const g: Gathered = { key: `own\n${n.id}\n${p.from}`, kind: "notes", words: p.text, cut: p.after, title, place: null, via: "", at: n.updatedAt, private: false };
      out.push({ g, text: p.text, marks: p.marks, before: p.before, after: p.after, score: p.score, note: { id: n.id, words: p.text } });
    }
  }
  return out;
}

const placeKey = (s: Support): string => (s.g.place ? sourceKey(s.g.place) : `own ${s.g.key}`);
/** The closest first, and of two alike the newer. Words that stand twice (a highlight, and the same words in its PDF or in another note) are one row, the better one. */
export function ranked(rows: readonly Support[]): Support[] {
  const seen = new Map<string, string[]>(), out: Support[] = [];
  // What the person kept is worth a little more than a line found in passing: they chose it once already.
  const worth = (s: Support) => s.score + (s.g.ask ? 0.03 : 0);
  for (const s of [...rows].sort((a, b) => worth(b) - worth(a) || b.g.at - a.g.at)) {
    const key = placeKey(s), words = flat(s.text).toLowerCase(), had = seen.get(key) ?? [];
    if (had.some((w) => w.includes(words) || words.includes(w))) continue;
    seen.set(key, [...had, words]);
    out.push(s);
  }
  return out;
}
