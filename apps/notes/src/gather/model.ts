// "Your sources" beside the note (gather/): one list of the words a person kept somewhere else, whoever keeps them: another
// app's `kept.items` rows (a highlight, a bookmark, a PDF excerpt, something the Agent remembers) and the quotes already in
// other notes. Pure: no view, no app calls. What an app answers is shown and never stored; only the row a person presses is
// written, into the open note (gather/edit.ts).
//
// A row's place is read from where the app says it opens (`open.params`), through `parseSource`, so an address loses what can
// carry a session and a path stays a path. A row that names no place is offered only when it is private words its app can give
// in full (Agent memory): a skill or a document's title is nothing to quote.
import { parseSource, sourceKey, sourceView, type SourceRef } from "@mini/sdk";
import type { KeptItem, KeptOpen, KeptProvider } from "@mini/sdk/kept";
import { folded } from "../accents";
import { isTrashed, titleOf, type NoteView } from "../core";
import { digestOf, type Digest } from "../related/model";
import { bookKey, bookName } from "../sources/books";
import { booksOf, citesOf, siteOf, type Cite } from "../sources/parse";

export type GatherKind = "web" | "pdf" | "notes" | "app";

export interface Gathered {
  key: string;
  kind: GatherKind;
  /** The words to quote; empty when the row is only a place (a bookmark, a PDF being read). */
  words: string;
  /** The app gave the start of longer words. */
  cut: boolean;
  /** A page listed by its first highlight: asked about, it is a row for each of them. */
  first?: true;
  /** Where the words searched for stand, when the app found them in what the row does not show. */
  match?: string;
  /** The page's or PDF's title; for private words, what their app calls them ("Memory"). */
  title: string;
  place: SourceRef | null;
  /** What its citation says after "via": "Browser". */
  via: string;
  at: number;
  /** Only the person can see it in the app that keeps it. */
  private: boolean;
  icon?: string;
  /** For a quote of another note: that note's title. */
  note?: string;
  /** For words read in a book, which nothing here opens (sources/books.ts): which book, and where in it. */
  book?: { key: string; at: string };
  /** The app to ask for the words in full, and the row to ask for. */
  ask?: { provider: KeptProvider; source: string; id: string };
  /** Its own view in the app that keeps it. */
  open?: { app: string } & KeptOpen;
}

/** One space between words, for telling whether two texts are the same words. */
export const flat = (s: string): string => s.replace(/\s+/g, " ").trim();
const stem = (s: string): string => flat(s).replace(/\s*…$/, "");
const fileOf = (path: string): string => path.split(/[\\/]/).pop() || path;

/** The place a row opens at, or null when its params name neither a page nor a PDF. */
export function placeOf(params: unknown): SourceRef | null {
  if (!params || typeof params !== "object") return null;
  const p = params as Record<string, unknown>;
  if (typeof p.url === "string") return parseSource({ kind: "page", url: p.url, quote: p.quote });
  if (typeof p.path === "string") return parseSource({ kind: "document", path: p.path, page: p.page, quote: p.quote });
  return null;
}

/** Whether two cuts of a text start with the same words. */
const together = (a: string, b: string): boolean => !!a && !!b && (a.startsWith(b) || b.startsWith(a));
const ENDS = /[.!?…]["'”’)\]]*$/;

/**
 * The words of a row whose place has a quote. An app shows them in its title or its snippet, cut with "…" to fit, and hands
 * the start of them, with nothing to say that it is only the start, to find the passage by. So the shown text wins when it is
 * whole; past that the longest start is used. It counts as cut unless it closes a sentence, and always where the app can be asked
 * for the rest (`more`), since a passage can go on after one.
 */
function wordsOf(item: KeptItem, quote: string, more: boolean): { words: string; cut: boolean; inTitle: boolean } {
  const q = flat(quote), title = stem(item.title), snippet = stem(item.snippet ?? "");
  const inTitle = together(title, q), shown = inTitle ? item.title : together(snippet, q) ? item.snippet ?? "" : "";
  if (shown && !/…$/.test(shown.trim())) return { words: flat(shown), cut: false, inTitle };
  const words = stem(shown).length > q.length ? stem(shown) : q;
  return { words, cut: more || (!!shown && !ENDS.test(words)), inTitle };
}

/** Another app's row as something to add, or null when there is nothing in it to quote or cite. */
export function fromKept(item: KeptItem, provider: KeptProvider, source: { label: string; icon?: string; private?: boolean } | undefined): Gathered | null {
  const place = placeOf(item.open.params), priv = source?.private === true;
  const base = {
    key: `${provider.appId}\n${item.source}\n${item.id}`, via: provider.appName, at: item.updatedAt ?? 0, private: priv,
    ...(source?.icon ? { icon: source.icon } : {}), open: { app: provider.appId, ...item.open },
    ...(item.match ? { match: item.match } : {}),
    ...(provider.item ? { ask: { provider, source: item.source, id: item.id } } : {}),
  };
  if (!place) {
    if (!priv || !provider.item) return null;
    return { ...base, kind: "app", words: stem(item.title), cut: /…$/.test(item.title.trim()), title: source?.label ?? "", place: null };
  }
  const kind = place.kind === "page" ? "web" : "pdf";
  const name = place.kind === "page" ? siteOf(place.url) : "path" in place ? fileOf(place.path) : "";
  if (!place.quote) return { ...base, kind, words: "", cut: false, title: item.title || name, place };
  const { words, cut, inTitle } = wordsOf(item, place.quote, !!provider.item);
  // With the words as its title, the page or PDF is named beside them; a title cut to fit gives way to the file's own name.
  const beside = inTitle ? item.scope ?? item.snippet ?? "" : item.title;
  const title = place.kind === "document" && /…$/.test(beside.trim()) ? name : beside || name;
  return { ...base, kind, words, cut, title, place, ...(kind === "web" && !inTitle ? { first: true as const } : {}) };
}

/** The quotes other notes hold with where they came from, newest note first. The open note's own are in front of the person. */
export function fromNotes(notes: readonly NoteView[], openId: string | null): Gathered[] {
  const out: Gathered[] = [];
  for (const n of notes) {
    if (n.id === openId || isTrashed(n)) continue;
    for (const c of citesOf(n.text)) {
      for (const q of c.quotes) {
        const place = parseSource({ ...c.place, quote: q.text });
        if (!place) continue;
        out.push({
          key: `note\n${n.id}\n${q.from}`, kind: "notes", words: q.text, cut: false, title: place.title || (place.kind === "page" ? siteOf(place.url) : "path" in place ? fileOf(place.path) : ""),
          place, via: c.via ?? "", at: n.updatedAt, private: false, note: n.title || titleOf(n.text),
        });
      }
    }
    // Words from a book open where they are kept: in the note.
    for (const b of booksOf(n.text)) for (const q of b.quotes) out.push({
      key: `note\n${n.id}\n${q.from}`, kind: "notes", words: q.text, cut: false, title: bookName(b), place: null, via: b.via ?? "", at: n.updatedAt, private: false, note: n.title || titleOf(n.text),
      book: { key: bookKey(b), at: b.at ?? "" }, open: { app: "dev.mini.notes", view: "main", params: { noteId: n.id } },
    });
  }
  return out.sort((a, b) => b.at - a.at);
}

const sameWords = (g: Gathered): string => `${g.place ? sourceKey(g.place) : g.book?.key ?? g.kind}\n${flat(g.words).toLowerCase().slice(0, 120)}`;

/** Every row once: words kept in an app and again in a note are the app's, which opens at them. */
export function gatherAll(kept: readonly Gathered[], notes: readonly Gathered[]): Gathered[] {
  const seen = new Set<string>(), keys = new Set<string>(), out: Gathered[] = [];
  for (const g of [...kept, ...notes]) {
    const same = g.words ? sameWords(g) : "";
    if (keys.has(g.key) || (same && seen.has(same))) continue;
    keys.add(g.key);
    if (same) seen.add(same);
    out.push(g);
  }
  return out;
}

/** Where in its book: the page alone when it has one, as the row is narrow and the line in the note says the rest. */
export const bookPlace = (g: Gathered): string => (g.book?.at ?? "").replace(/^(pages? [^,]+), .*$/, "$1");

/** The line under a row's words: "Quay · en.wikipedia.org", "Tides and harbours · page 2", and the note a quote is in. */
export function whereOf(g: Gathered): string {
  const p = g.place, parts: string[] = [];
  if (g.words) parts.push(g.title);
  if (p?.kind === "page") { const site = siteOf(p.url); if (site !== g.title) parts.push(site); }
  if (p?.kind === "document") { const file = fileOf(p.path); if (!g.words || !p.page) { if (file !== g.title) parts.push(file); } if (p.page) parts.push(`page ${p.page}`); }
  if (g.book?.at) parts.push(bookPlace(g));
  if (g.kind === "app") parts.push(g.via);
  if (g.note) parts.push(`in ${g.note}`);
  return parts.filter(Boolean).join(" · ");
}

/** The view a row opens in: the app that keeps it when it shows the page itself (Articles), else the page's or PDF's own app. */
export const ownView = (g: Gathered): ({ app: string } & KeptOpen) | null => (g.open && (!g.place || g.open.app !== sourceView(g.place).app) ? g.open : null);

const KIND_ORDER: readonly GatherKind[] = ["web", "pdf", "notes", "app"];
/** The kinds to choose between, with a name each; none when there is one kind only. */
export function kindsOf(rows: readonly Gathered[]): { kind: GatherKind; label: string }[] {
  const have = KIND_ORDER.filter((k) => rows.some((r) => r.kind === k));
  if (have.length < 2) return [];
  const apps = [...new Set(rows.filter((r) => r.kind === "app").map((r) => r.via))];
  return have.map((kind) => ({ kind, label: kind === "web" ? "Web" : kind === "pdf" ? "PDFs" : kind === "notes" ? "Notes" : apps.length === 1 ? apps[0] ?? "" : "Other" }));
}

/** What a search looks in: the words, the title, where it is, and the note it stands in. */
const hayOf = (g: Gathered): string => folded(`${g.words} ${g.match ?? ""} ${whereOf(g)} ${g.title} ${g.place?.kind === "page" ? g.place.url : g.place?.kind === "document" ? g.place.path : ""}`);

/** The rows of a search: each word somewhere in it, or its own app found it (`found`). Rows whose words hold them all lead. */
export function searchRows(rows: readonly Gathered[], query: string, found: ReadonlySet<string> = new Set()): Gathered[] {
  const words = folded(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [...rows];
  const rank = (g: Gathered): number => {
    const said = folded(`${g.words} ${g.match ?? ""}`);
    if (g.words && words.every((w) => said.includes(w))) return 0;
    const hay = hayOf(g);
    return words.every((w) => hay.includes(w)) ? 1 : found.has(g.key) ? 2 : 9;
  };
  return rows.map((g) => ({ g, r: rank(g) })).filter((x) => x.r < 9).sort((a, b) => a.r - b.r || b.g.at - a.g.at).map((x) => x.g);
}

/** How many rows can lead as being for this note: a start, not a second list. */
export const RELATED_MOST = 12;

/**
 * With nothing searched for: first what goes with the open note, then the rest, newest first. It goes with it when it is from
 * a page or PDF the note cites, or shares unusual words with it by the rule "Notes that belong together" uses
 * (related/model.ts `digestOf`): words few other rows hold, two of them, or one the note is about.
 */
export function forNote(rows: readonly Gathered[], text: string, cites: readonly Cite[] = citesOf(text)): { related: Gathered[]; rest: Gathered[] } {
  const cited = new Set(cites.map((c) => sourceKey(c.place)));
  const note: Digest = digestOf({ title: titleOf(text), text, tags: [], links: [] });
  const digests = rows.map((g) => digestOf({ title: "", text: `\n${g.words} ${g.title}`, tags: [], links: [] }));
  const held = new Map<string, number>();
  for (const d of digests) for (const w of d.words.keys()) if (note.words.has(w)) held.set(w, (held.get(w) ?? 0) + 1);
  const few = Math.max(2, Math.min(12, Math.ceil(rows.length / 4)));
  const scored = rows.map((g, i) => {
    const same = !!g.place && cited.has(sourceKey(g.place));
    let shared = 0, about = false, worth = 0;
    for (const w of digests[i]?.words.keys() ?? []) {
      const mine = note.words.get(w), n = held.get(w) ?? 0;
      if (!mine || n > few) continue;
      shared++;
      about ||= mine.about;
      worth += Math.log(1 + rows.length / n);
    }
    const goes = shared > 1 || (shared === 1 && about);
    return { g, score: (same ? 1000 : 0) + (goes ? worth : 0) };
  });
  const byNew = (a: Gathered, b: Gathered) => b.at - a.at;
  const related = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score || byNew(a.g, b.g)).slice(0, RELATED_MOST).map((s) => s.g);
  const lead = new Set(related);
  return { related, rest: rows.filter((g) => !lead.has(g)).sort(byNew) };
}

/** Whether a row is in the note already: its words in a quote there, or, for a place alone, a source line that names it. */
export function usedIn(text: string): (g: Gathered) => boolean {
  const cites = citesOf(text), cited = new Set(cites.map((c) => sourceKey(c.place)));
  const quoted = flat(text.split("\n").filter((l) => /^\s{0,3}>/.test(l)).map((l) => l.replace(/^\s{0,3}>\s?/, "")).join(" ")).toLowerCase();
  return (g) => (g.words ? quoted.includes(flat(g.words).toLowerCase()) : !!g.place && cited.has(sourceKey(g.place)));
}
