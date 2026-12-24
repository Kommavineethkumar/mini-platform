// "Suggest a change" (labs, `labsNoteComments`): other words in place of the ones a comment is about. What may be sent, what of
// it differs from the words that stand there, and whether and how it can go into the note as it reads now. Text in, an answer
// out: no view, no room (useTextComments.ts has those). docs/design/note-text-comments.md.
import { diffHunks, wordsOf } from "@mini/types/textMerge";
import type { Edit } from "../insert/rules";
import { around, exactly, type Anchor, type Place, type Unsure } from "./anchor";
import { MAX_SUGGEST, drawn, shortQuote } from "./model";

/** Letters that do not show, or turn the text round, other than those already in the words it is for. */
const hides = (suggest: string, quote: string): boolean => drawn(suggest) !== suggest && drawn(quote) === quote;
/** The new wording as it is sent: one kind of line break, nothing hidden, and no space left behind it. */
export function cleaned(text: string, quote: string): string {
  const t = text.replace(/\r\n?/g, "\n").trimEnd();
  return hides(t, quote) ? drawn(t) : t;
}

/** What to say under the new wording while it is written, and whether it stops it from being sent. */
export function noteOn(wording: string, quote: string): { words: string; stops: boolean } | null {
  const now = cleaned(wording, quote);
  if (now === quote) return { words: "Nothing is changed yet.", stops: true };
  if (now.length > MAX_SUGGEST) return { words: `This is too long. A suggestion can have ${MAX_SUGGEST.toLocaleString("en-US")} letters.`, stops: true };
  return now ? null : { words: "Accepting this removes the words.", stops: false };
}

// ---------------------------------------------------------------- what differs

export interface Part { kind: "same" | "old" | "new"; text: string }
/** `was` and `now` as one text, word by word: what stays, what goes and what comes. */
export function partsOf(was: string, now: string): Part[] {
  const a = wordsOf(was), hunks = diffHunks(a, wordsOf(now)), out: Part[] = [];
  const add = (kind: Part["kind"], text: string) => { if (text) out.push({ kind, text }); };
  let at = 0, old = "", next = "";
  const flush = () => { add("old", old); add("new", next); old = next = ""; };
  for (const h of hunks) {
    const between = a.slice(at, h.start).join("");
    // A lone space between two changed words is part of the change: "red balloon" reads better struck through as one.
    if (at && between && !between.trim() && !between.includes("\n") && (old || next)) { old += between; next += between; }
    else { flush(); add("same", between); }
    old += a.slice(h.start, h.end).join(""); next += h.lines.join(""); at = h.end;
  }
  flush();
  add("same", a.slice(at).join(""));
  return out;
}

const NEAR = 24;
/** The same on a line or two: of what stays, only what is beside a change. */
export function shortParts(parts: readonly Part[]): Part[] {
  return parts.map(({ kind, text }, i): Part => {
    const all = [...text.replace(/\s+/g, " ")];
    if (kind !== "same") return { kind, text: all.length > 90 ? `${all.slice(0, 89).join("").trimEnd()}…` : all.join("") };
    const first = i === 0, last = i === parts.length - 1;
    if (all.length <= NEAR * (first || last ? 1 : 2) + 4) return { kind, text: all.join("") };
    return { kind, text: `${first ? "" : all.slice(0, NEAR).join("").trimEnd()}…${last ? "" : all.slice(-NEAR).join("").trimStart()}` };
  });
}

/** The change in a sentence, for who hears it and does not see which words are struck through. */
export const inWords = (quote: string, suggest: string, most = 300): string => (suggest ? `Replace “${shortQuote(quote, most)}” with “${shortQuote(suggest, most)}”.` : `Remove “${shortQuote(quote, most)}”.`);

// ---------------------------------------------------------------- into the note

export type Why = Unsure | "there" | "hidden";
export type Fit = { can: true; at: Place } | { can: false; why: Why };
/** Said in place of "Accept", and when it is pressed and the words turn out to have changed. */
export const WHY: Record<Why, string> = {
  changed: "These words have changed in the note, so this can't be accepted as it is.",
  gone: "These words are no longer in the note, so this can't be accepted.",
  twice: "It isn't clear which of several equal words this is about, so it can't be accepted.",
  there: "The note already says this.",
  hidden: "This holds letters that don't show, so it can't be accepted.",
};

/** The new wording stands where the words were: accepted before, or written by hand. */
function stands(text: string, a: Anchor, suggest: string, than: number): boolean {
  if (!suggest.trim() || suggest === a.quote) return false;
  for (let i = text.indexOf(suggest), n = 0; i >= 0 && n < 100; i = text.indexOf(suggest, i + 1), n++) {
    const near = around(text, i, i + suggest.length, a);
    if (Math.min(near.before, near.after) >= 4 && near.before + near.after > than) return true;
  }
  return false;
}

/** Whether `suggest` can take the place of the words of `a` in `text`, which must be the note as it reads this moment. */
export function fitOf(text: string, a: Anchor, suggest: string): Fit {
  const at = exactly(text, a);
  // Words that the new wording holds too ("cheese" in "bread and cheese") are still found once it is in: what is around tells.
  const near = typeof at === "string" ? { before: 0, after: 0 } : around(text, at.from, at.to, a);
  if (stands(text, a, suggest, near.before + near.after)) return { can: false, why: "there" };
  if (typeof at === "string") return { can: false, why: at };
  return hides(suggest, a.quote) ? { can: false, why: "hidden" } : { can: true, at };
}

const LEAD = /^\s*(?:(?:>|[-*+]|\d+[.)])\s+)+(?:\[[ xX]\]\s+)?$/;
/** The edit that puts `suggest` in place of the words at `at`. The person's own caret (`sel`) stays with its words. */
export function editFor(text: string, at: Pick<Place, "from" | "to">, suggest: string, sel: { from: number; to: number }): Edit {
  let { from, to } = at;
  if (!suggest) {
    // As when a person cuts words by hand: no empty line, empty item or second space is left behind.
    const start = text.lastIndexOf("\n", from - 1) + 1, ends = to === text.length || text[to] === "\n", lead = text.slice(start, from);
    if (ends && (!lead || LEAD.test(lead))) { from = start; if (to < text.length) to++; else if (from > 0) from--; }
    else if (lead && /[ \t]/.test(text.charAt(from - 1)) && (ends || /[\s.,;:!?)]/.test(text.charAt(to)))) from--;
    else if (!lead && /[ \t]/.test(text.charAt(to))) to++;
  }
  const grown = suggest.length - (to - from), move = (p: number) => (p <= from ? p : p >= to ? p + grown : from + suggest.length);
  return { from, to, insert: suggest, selFrom: move(sel.from), selTo: move(sel.to) };
}
