// "Move words to another note" (labs): which notes and places are offered, and in what order. With nothing typed: the places
// used last, the notes changed last, then those that share words with what goes. Typing looks through every title, heading and
// text. No view and no host.
import { extractTags, extractWikiLinks, isTrashed, kindOf, searchNotes, titleOf, words, type NoteView } from "../core";
import { headingsOf, type Heading } from "../outline/headings";
import { levelsOf } from "../parts/model";
import { digestOf, rootOf, type Digest } from "../related/model";
import { atWords, lf, sameAt, spotIndex, spotsOf, type At } from "./model";

export interface Place { id: string; at: At }
export interface Row { key: string; id: string; title: string; at: At; /** Beside the title: where in it, what it shares, or the words found. */ sub: string; place?: true }
export interface Shares { id: string; why: string }

const LAST_KEPT = 8, LAST_SHOWN = 4, RECENT = 4, SHARES = 3, FOUND = 30, HEADS = 12;
const name = (n: NoteView) => n.title || titleOf(n.text);

// ---------------------------------------------------------------- what is kept on this device

export interface Kept { places: readonly Place[]; link: boolean }
export const NOTHING_KEPT: Kept = { places: [], link: false };

/** What was kept, or nothing where it cannot be read. */
export function keptOf(v: unknown): Kept {
  const o = (v ?? {}) as { places?: unknown; link?: unknown };
  const places = (Array.isArray(o.places) ? o.places : []).flatMap((p: { id?: unknown; at?: unknown } | null): Place[] => {
    if (typeof p?.id !== "string") return [];
    const at = p.at as { title?: unknown; line?: unknown } | string | null;
    if (at === "start" || at === "end") return [{ id: p.id, at }];
    return at && typeof at === "object" && typeof at.title === "string" && typeof at.line === "number" ? [{ id: p.id, at: { title: at.title, line: at.line } }] : [];
  });
  return { places: places.slice(0, LAST_KEPT), link: o.link === true };
}
export const withPlace = (places: readonly Place[], p: Place): Place[] => [p, ...places.filter((x) => x.id !== p.id || !sameAt(x.at, p.at))].slice(0, LAST_KEPT);

// ---------------------------------------------------------------- nothing typed

/** The places used last, as they are now: one whose heading is gone is the note's end. */
export function lastRows(notes: ReadonlyMap<string, NoteView>, places: readonly Place[], source: string): Row[] {
  const out: Row[] = [];
  for (const p of places) {
    const n = notes.get(p.id);
    if (!n || n.id === source || isTrashed(n)) continue;
    const spots = spotsOf(n.text), at = spots[spotIndex(spots, p.at)]?.at ?? "end";
    if (out.some((r) => r.id === n.id && sameAt(r.at, at))) continue;
    out.push({ key: `last:${out.length}`, id: n.id, title: name(n), at, sub: atWords(at), place: true });
    if (out.length === LAST_SHOWN) break;
  }
  return out;
}

/** The written notes changed last, without those in `not`. */
export function recentRows(notes: Iterable<NoteView>, not: ReadonlySet<string>, when: (at: number) => string): Row[] {
  return [...notes].filter((n) => !not.has(n.id) && !isTrashed(n) && kindOf(n) === "note" && n.text.trim()).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, RECENT)
    .map((n) => ({ key: `note:${n.id}`, id: n.id, title: name(n), at: "end" as const, sub: when(n.updatedAt) }));
}

export const digest = (text: string): Digest => { const title = titleOf(text); return digestOf({ title, text, tags: extractTags(text), links: extractWikiLinks(text) }); };

/**
 * The notes that share unusual words with what goes, best first. The words are few, so one of them in a note's title is
 * enough; anywhere else it takes several.
 */
export function sharing(lines: readonly string[], notes: readonly { id: string; updatedAt: number; digest: Digest }[]): Shares[] {
  // After a line that is no title, so that its first words weigh no more than the rest.
  const mine = digest(`.\n\n${lines.join("\n")}`), held = new Map<string, number>(), few = Math.max(3, Math.ceil(notes.length / 5));
  for (const n of notes) for (const w of mine.words.keys()) if (n.digest.words.has(w)) held.set(w, (held.get(w) ?? 0) + 1);
  const found = notes.flatMap((n) => {
    const titled = new Set(n.digest.title.split(/[^\p{L}\p{M}\p{N}'’-]+/u).map(rootOf));
    const linked = mine.links.has(n.digest.title.trim().toLowerCase()), tags = mine.tags.filter((t) => n.digest.tags.includes(t)).length;
    let score = tags * 3 + (linked ? 9 : 0), inTitle = false;
    const said: { shown: string; worth: number }[] = [];
    for (const [w, { shown }] of mine.words) {
      const n_ = held.get(w) ?? 0;
      if (!n.digest.words.has(w)) continue;
      const hit = titled.has(w);
      if (!hit && n_ > few) continue;
      const worth = Math.log(1 + notes.length / Math.max(1, n_)) * (hit ? 3 : 1);
      inTitle ||= hit; score += worth; said.push({ shown, worth });
    }
    if (!linked && !inTitle && !(tags && said.length) && said.length < 3) return [];
    said.sort((a, b) => b.worth - a.worth);
    return [{ id: n.id, updatedAt: n.updatedAt, score, why: linked ? "Linked in these words" : said.length ? `Shares: ${said.slice(0, 3).map((s) => s.shown).join(", ")}` : "Same tag" }];
  });
  return found.sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt).slice(0, SHARES).map(({ id, why }) => ({ id, why }));
}

// ---------------------------------------------------------------- typed

const heads = new WeakMap<NoteView, readonly Heading[]>();
function headsOf(n: NoteView): readonly Heading[] {
  let h = heads.get(n);
  if (!h) { const text = lf(n.text); h = levelsOf(text).alone ? headingsOf(text).slice(1) : headingsOf(text); heads.set(n, h); }
  return h;
}

/** Notes with all the words in their title, then headings that have them (with their note's title), then notes that say them. */
export function foundRows(notes: readonly NoteView[], query: string, source: string): { rows: Row[]; more: boolean } {
  const ws = words(query);
  if (!ws.length) return { rows: [], more: false };
  const live = notes.filter((n) => n.id !== source && !isTrashed(n));
  const hits = searchNotes(live, query, 200), by = new Map(live.map((n) => [n.id, n]));
  const full = (n: NoteView) => { const t = name(n).toLowerCase(); return ws.every((w) => t.includes(w)); };
  const titled: Row[] = [], under: Row[] = [], saying: Row[] = [];
  for (const h of hits) {
    const n = by.get(h.id);
    if (!n) continue;
    const row = { key: `note:${n.id}`, id: n.id, title: name(n), at: "end" as const, sub: h.snippet };
    if (full(n)) { titled.push(row); continue; }
    const t = row.title.toLowerCase();
    const mine = headsOf(n).filter((x) => { const low = x.title.toLowerCase(); return ws.some((w) => low.includes(w)) && ws.every((w) => low.includes(w) || t.includes(w)); });
    for (const x of mine.slice(0, HEADS)) under.push({ key: `head:${n.id}:${x.line}`, id: n.id, title: row.title, at: { title: x.title, line: x.line }, sub: atWords({ title: x.title, line: x.line }), place: true });
    if (!mine.length) saying.push(row);
  }
  const q = query.trim().toLowerCase(), rank = (r: Row) => { const t = r.title.toLowerCase(); return t === q ? 0 : t.startsWith(q) ? 1 : 2; };
  titled.sort((a, b) => rank(a) - rank(b));
  const rows = [...titled, ...under, ...saying];
  return { rows: rows.slice(0, FOUND), more: rows.length > FOUND };
}
