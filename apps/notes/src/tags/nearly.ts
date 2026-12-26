// "Nearly the same" (Tidy your tags, labs): pairs of tags that are most likely one tag written two ways. Pure. It would rather
// miss a pair than offer two words that mean different things (#contact and #contract), and it says why it offers each.
import type { Library, TagRow } from "./model";
import { oddRows } from "../unread";

export interface Pair {
  /** What is remembered when the person keeps both. */
  key: string;
  /** The tag that goes, and the one it becomes: the one on more notes stays. The same tag twice: its spellings. */
  from: TagRow; to: TagRow;
  why: string;
}

/** Words that look like a word and its plural, and are not. */
const NOT_PLURAL = new Set(["new", "good", "custom", "mean", "arm", "saving", "thank", "premise", "content", "sale", "work", "earning", "manner", "minute", "blue", "pant", "short", "need", "bra", "len", "canva"]);
/** Words one letter apart that are both words people use as tags. */
const NOT_SLIPS = new Set([
  "contact|contract", "contest|context", "content|context", "content|contest", "consent|content", "project|protect",
  "desert|dessert", "expanse|expense", "trailing|training", "planning|planting", "planner|planter", "statue|statute",
  "heading|hearing", "heading|heating", "hearing|heating", "meeting|melting", "bending|binding", "stationary|stationery",
  "complement|compliment", "location|locution", "packing|parking", "backing|banking", "backing|barking", "cooking|cooling",
  "ruining|running", "waiting|writing", "wedding|weeding", "experts|exports", "medial|medical", "though|through",
  "casting|costing", "testing|texting", "tasting|testing", "lasting|listing", "lifting|listing", "painting|printing",
  "pointing|printing", "painting|pointing", "filing|filling", "staffing|stuffing", "patent|patient", "patents|patients",
  "country|county", "qualify|quality", "casual|causal", "marital|martial", "united|untied", "sacred|scared",
]);

const pairKey = (a: string, b: string): string => [a, b].sort().join("|");
/** A colour written with a "#" (`#a1b2c3`): never offered. */
const colour = (tag: string): boolean => /^(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(tag) && /\d|^(.)\1+$/.test(tag);
/** The words `word` could be the plural of. */
function singulars(word: string): string[] {
  const out: string[] = [];
  if (!/^[a-z]+$/.test(word) || !word.endsWith("s") || /(?:ss|us|is|ics)$/.test(word)) return out;
  if (word.length >= 4) out.push(word.slice(0, -1));
  if (/(?:x|z|ch|sh|ss|o)es$/.test(word)) out.push(word.slice(0, -2));
  if (word.length >= 5 && word.endsWith("ies")) out.push(`${word.slice(0, -3)}y`);
  return out.filter((w) => w.length >= 3 && !w.endsWith("s") && !NOT_PLURAL.has(w));
}
const PARTS = /([/_-])/;
/** `tag` with one of its parts put as `make` says, once for each part and each answer. */
function* withPart(tag: string, make: (part: string) => readonly string[]): Generator<string> {
  const parts = tag.split(PARTS);
  for (let i = 0; i < parts.length; i += 2) for (const next of make(parts[i] ?? "")) yield [...parts.slice(0, i), next, ...parts.slice(i + 1)].join("");
}

const SLIP_FROM = 6;
/** Each way to leave out one letter that is neither the first nor the last. */
const shorter = (part: string): string[] => (part.length < SLIP_FROM || !/^[a-z]+$/.test(part) ? [] : Array.from({ length: part.length - 2 }, (_, i) => part.slice(0, i + 1) + part.slice(i + 2)));
/** One letter apart in one part of the same length or one more, past the first letter and before the last: a slip of the fingers. */
export function slip(a: string, b: string): boolean {
  const x = a.split(PARTS), y = b.split(PARTS);
  if (x.length !== y.length) return false;
  const at = x.flatMap((p, i) => (p === y[i] ? [] : [i]));
  const p = x[at[0] ?? -1], q = y[at[0] ?? -1];
  if (at.length !== 1 || p === undefined || q === undefined || !/^[a-z]+$/.test(p + q) || Math.min(p.length, q.length) < SLIP_FROM) return false;
  if (p[0] !== q[0] || p[p.length - 1] !== q[q.length - 1] || NOT_SLIPS.has(pairKey(p, q))) return false;
  const [long, short] = p.length >= q.length ? [p, q] : [q, p];
  if (long.length - short.length === 1) return shorter(long).includes(short);
  if (long.length !== short.length) return false;
  const off = [...long].flatMap((c, i) => (c === short[i] ? [] : [i]));
  const [i = 0, j = 0] = off;
  // Two letters that changed places, or one wrong letter in a longer word.
  return off.length === 2 ? j === i + 1 && long[i] === short[j] && long[j] === short[i] : off.length === 1 && long.length > SLIP_FROM;
}
/** A slip is rare next to the word it was meant to be. */
const rare = (few: number, often: number): boolean => few <= 2 && often >= 3 && often >= few * 3;

/** The pairs to offer, the ones on most notes first; tags with two spellings, which Notes already counts as one, come last. */
export function nearlySame(rows: readonly TagRow[], library: Library, kept: ReadonlySet<string> = new Set()): Pair[] {
  const byTag = new Map(rows.map((r) => [r.tag, r]));
  const found = new Map<string, Pair>();
  const offer = (a: TagRow, b: TagRow, why: string) => {
    const key = pairKey(a.tag, b.tag);
    if (a.tag === b.tag || found.has(key) || kept.has(key)) return;
    // On as many notes: the shorter name stays, then the one that comes first.
    const [to, from] = a.count > b.count || (a.count === b.count && (a.tag.length < b.tag.length || (a.tag.length === b.tag.length && a.tag < b.tag))) ? [a, b] : [b, a];
    found.set(key, { key, from, to, why });
  };
  const usable = rows.filter((r) => !colour(r.tag));

  const joined = new Map<string, TagRow>();
  for (const r of usable) {
    const flat = r.tag.replace(/[-_]/g, ""), other = joined.get(flat);
    if (!other) { joined.set(flat, r); continue; }
    const marks = (t: string) => new Set(t.match(/[-_]/g));
    const [x, y] = [marks(r.tag), marks(other.tag)];
    offer(r, other, x.size && y.size ? "Same words, joined another way" : `Same words, with and without ${(x.size ? x : y).has("-") ? "a hyphen" : "an underscore"}`);
  }
  for (const r of usable) {
    for (const one of withPart(r.tag, singulars)) { const other = byTag.get(one); if (other) offer(other, r, "One is the plural of the other"); }
  }
  // One letter: tags that leave the same word when a letter goes are close; `slip` says whether they are close enough.
  const near = new Map<string, TagRow[]>();
  for (const r of usable) {
    for (const k of new Set([r.tag, ...withPart(r.tag, shorter)])) { const l = near.get(k); if (l) l.push(r); else near.set(k, [r]); }
  }
  const met = new Set<string>();
  for (const group of near.values()) {
    for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) {
      const [a, b] = [group[i], group[j]];
      if (!a || !b || met.has(pairKey(a.tag, b.tag))) continue;
      met.add(pairKey(a.tag, b.tag));
      const [often, few] = a.count >= b.count ? [a, b] : [b, a];
      if (!rare(few.count, often.count) || !slip(a.tag, b.tag)) continue;
      // Someone who puts both on one note means two things by them.
      if ([...library.values()].some((e) => e.tags.has(a.tag) && e.tags.has(b.tag))) continue;
      offer(often, few, "One letter apart");
    }
  }
  const pairs = [...found.values()].sort((a, b) => b.from.count + b.to.count - a.from.count - a.to.count || (a.key < b.key ? -1 : 1));
  const ways = usable.filter((r) => r.ways.length > 1 && !kept.has(caseKey(r.tag))).sort((a, b) => b.count - a.count || (a.tag < b.tag ? -1 : 1))
    .map((r): Pair => ({ key: caseKey(r.tag), from: r, to: r, why: "Capital letters differ" }));
  return [...pairs, ...ways];
}
const caseKey = (tag: string): string => `case|${tag}`;

/** The pairs the person keeps apart, as they are stored. */
export const pairsOf = (v: unknown): string[] => {
  const pairs = (v as { pairs?: unknown } | null | undefined)?.pairs;
  return Array.isArray(pairs) ? pairs.filter((p): p is string => typeof p === "string") : [];
};
/** What to store once `change` has changed them. One that cannot be read stays with the others. */
export function pairsOver(stored: unknown, change: (pairs: string[]) => string[]): { pairs: unknown[] } {
  const odd = oddRows((stored ?? undefined) && ((stored as { pairs?: unknown }).pairs ?? "none"), (p) => typeof p === "string", "The tags you keep apart");
  return { pairs: [...new Set(change(pairsOf(stored))), ...odd] };
}
