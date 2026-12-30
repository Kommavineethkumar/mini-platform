// Contradiction handling (D16: "supersession of contradicted facts"). Lexical and conservative: it never silently picks
// between two statements it cannot tell apart; it flags both.
import { contentSet, isNegated, jaccard, overlap, stem } from "./text";
import type { MemoryItem } from "./types";

/** Words that say "this replaces what I told you before". */
const CHANGE_CUE = /\b(?:now|no longer|not anymore|anymore|moved|moving|switched|switching|changed|changing|instead|used to|stopped|started|new|today|currently|recently|these days|updated?)\b/i;
export const hasChangeCue = (text: string) => CHANGE_CUE.test(text);

/** Verbs that hold one value at a time ("lives in", "works at", "reports to"). Liking, preferring and using can have many values ("prefers tea", "prefers dark mode"), so they are not here: those only conflict when they are about the same thing. Matched on the stem. */
const PREDICATES: Record<string, string> = {
  live: "live", lives: "live", living: "live", reside: "live", resid: "live", based: "live",
  work: "work", employ: "work",
  drive: "drive", name: "name", call: "name", wake: "wake",
  manage: "manage", report: "report", lead: "lead",
};

/** The one-value-at-a-time verb of a statement, if it has one. */
export function predicateOf(text: string): string | undefined {
  for (const raw of String(text ?? "").toLowerCase().split(/[^\p{L}\p{M}]+/u)) {
    if (!raw) continue;
    const p = PREDICATES[raw] ?? PREDICATES[stem(raw)];
    if (p) return p;
  }
  return undefined;
}

/** Attitudes toward things hold many values at once ("likes tea", "likes coffee"): they say nothing about what the note is about. */
const ATTITUDE = /^(?:prefer|favor|favour|favorit|favourit|like|love|enjoy|dislike|hate|use|want|need)$/;

/** Content words without the predicate and the change cues: what the statement is *about*. */
function objectSet(text: string): Set<string> {
  const out = contentSet(text);
  for (const w of [...out]) if (PREDICATES[w] || ATTITUDE.test(w) || /^(?:now|moved|move|switch|chang|instead|stopp|stop|start|new|today|current|recent|updat|longer|anymor|used)$/.test(w)) out.delete(w);
  return out;
}

export type Relation = "same" | "update" | "conflict" | "none";

/** The numbers and single letters of a statement ("spot 7", "team B", "10:30"): often the whole of what it says, and no words of it. */
const values = (text: string): string => [...new Set(String(text ?? "").toLowerCase().normalize("NFKC").match(/\p{N}[\p{L}\p{N}.,:/-]*|(?<![\p{L}\p{M}\p{N}'’.])[b-hj-z](?![\p{L}\p{M}\p{N}'’]|\.\p{L})/gu) ?? [])].map((v) => v.replace(/[.,:/-]+$/, "").replace(/,(?=\d{3})/g, "")).sort().join(" ");

/** How a new statement relates to an existing one. `cue` is whether the new text says it replaces something. */
export function relate(fresh: string, old: string): { relation: Relation; strength: number } {
  const a = contentSet(fresh);
  const b = contentSet(old);
  const polarity = isNegated(fresh) === isNegated(old);
  const same = polarity && jaccard(a, b) >= 0.8 && values(fresh) === values(old);
  if (same) return { relation: "same", strength: 1 };
  const pa = predicateOf(fresh);
  const sharedPredicate = !!pa && pa === predicateOf(old);
  const oa = objectSet(fresh);
  const ob = objectSet(old);
  const objectOverlap = overlap(oa, ob);
  // Topic overlap ignores the attitude verbs, so "likes tea" and "likes coffee" are two notes, not one disagreement.
  const attitude = (x: Set<string>) => new Set([...x].filter((w) => !ATTITUDE.test(w)));
  const ov = overlap(attitude(a), attitude(b));
  // Same subject matter said again with a different value: "deploy window is Friday" / "deploy window is now Thursday".
  const sameTopic = ov >= 0.5;
  if (sameTopic || (sharedPredicate && objectOverlap < 0.5) || (!polarity && ov >= 0.6)) {
    return { relation: hasChangeCue(fresh) ? "update" : "conflict", strength: Math.max(ov, sharedPredicate ? 0.5 : 0) };
  }
  return { relation: "none", strength: ov };
}

/** Does the person's reference ("the Pune one") identify exactly this item? Used for `replaces`. */
export function findReplaced(ref: string, items: MemoryItem[]): MemoryItem[] {
  const r = String(ref ?? "").trim();
  if (!r) return [];
  const byId = items.find((i) => i.id === r);
  if (byId) return [byId];
  const q = r.toLowerCase().replace(/\s+/g, " ");
  const exact = items.filter((i) => i.text.toLowerCase().replace(/\s+/g, " ") === q);
  if (exact.length) return exact;
  const part = items.filter((i) => i.text.toLowerCase().includes(q));
  return part;
}
