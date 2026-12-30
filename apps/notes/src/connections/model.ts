// "How your notes connect" (labs): what a set of notes links to, the sentence each link sits in, and what is worth tidying.
// A link here is what Notes itself opens (core.ts `extractWikiLinks`, `findNoteByTitle`): a title, whatever its capitals,
// outside code; of two notes with one title, the one edited last. Pure; no view.
import { WIKI_LINK, extractTags, kindOf, plainLine, previewOf, scanLines, titleOf, type Note, type NoteKind } from "../core";

/** One `[[Title]]` in a note. `before`, `words` and `after` are the sentence it sits in, as a person reads it. */
export interface Link {
  title: string; key: string;
  /** The words shown for it, when the link has its own: `[[Title|words]]`. */
  label?: string;
  line: number; start: number; end: number;
  before: string; words: string; after: string;
  /** Nothing but links on its line: there is no sentence, so where it stands is said instead (the heading over it, or ""). */
  alone?: string;
}
/** What is kept of a note once it was read. */
export interface Read { id: string; title: string; key: string; kind: NoteKind; updatedAt: number; links: readonly Link[]; tags: readonly string[]; /** How it goes on after its title. */ opening: string }
/** Every link from one note to another. */
export interface Edge { from: string; to: string; links: Link[] }
/** A title that links name and no note has, and the notes that name it. */
export interface Missing { key: string; title: string; places: { note: Read; links: Link[] }[]; near?: Near }
export interface Near { id: string; title: string; why: string; /** The note had the missing title before. */ renamed?: true }
/** Notes that share one title, newest first, and how many links name it. */
export interface Twins { key: string; title: string; notes: Read[]; links: number }
/** A title a note had before: `title` is what links may still say. */
export interface OldTitle { id: string; title: string }
export interface Library {
  notes: readonly Read[];
  byId: ReadonlyMap<string, Read>; byKey: ReadonlyMap<string, readonly Read[]>;
  into: ReadonlyMap<string, readonly Edge[]>; out: ReadonlyMap<string, readonly Edge[]>;
  missing: readonly Missing[]; twins: readonly Twins[];
  /** How many notes carry each tag. */
  tagged: ReadonlyMap<string, number>;
}

export const keyOf = (title: string): string => title.trim().toLowerCase();
/** The note a link to one of its headings names: "kitchen" for "kitchen#costs". Null for any other link; "c# tips" is a title. */
const noteOfKey = (key: string): string | null => { const cut = key.search(/#(?=\S)/); return cut > 0 ? key.slice(0, cut).trim() : null; };
const NONE = "untitled";
/** Whether `[[title]]` can say this title at all. */
export const canLink = (title: string): boolean => keyOf(title) !== NONE && !!title.trim() && !/[[\]|\n]/.test(title);
/** Whether a note made from this title would have it: a leading "# " or "1. " is a mark, not part of a title. */
export const canMake = (title: string): boolean => keyOf(titleOf(title)) === keyOf(title);

const LINK = new RegExp(WIKI_LINK, "g");
const OPEN = "\uE000", SHUT = "\uE001";
const BEFORE = 90, AFTER = 120;
/** What is looked at on either side of a link for its sentence. A page pasted as one line is not read whole for each of its links. */
const NEAR = 1_500;

/** The part of `text` next to the link that belongs to its sentence, cut at a word when it is long. */
const headOf = (text: string): string => {
  const cuts = [...text.matchAll(/[.!?…]["'”’)]*\s+(?=[\p{Lu}\p{N}"'“‘(]|$)/gu)], last = cuts[cuts.length - 1];
  const s = last ? text.slice(last.index + last[0].length) : text;
  return s.length > BEFORE ? `…${s.slice(-BEFORE).replace(/^\S*\s/, "")}` : s;
};
const tailOf = (text: string): string => {
  const cut = /[.!?…]["'”’)]*(?=\s+["'“‘(]?[\p{Lu}\p{N}])/u.exec(text);
  const s = cut ? text.slice(0, cut.index + cut[0].length) : text;
  return s.length > AFTER ? `${s.slice(0, AFTER).replace(/\s\S*$/, "")}…` : s;
};

/** Every link of a note, in order, with its place in the text. Code blocks and code spans hold none. */
export function linksIn(text: string): Link[] {
  if (!text.includes("[[")) return [];
  const out: Link[] = [];
  const titled = titleOf(text);
  let at = 0, heading = "";
  for (const [line, { text: raw, code }] of scanLines(text).entries()) {
    const start = at, nl = text.indexOf("\n", at);
    at = nl < 0 ? text.length : nl + 1;
    if (code) continue;
    if (/^\s{0,3}#{1,6}\s/.test(raw)) heading = plainLine(raw.replace(LINK, (_m, title: string, label?: string) => label ?? title));
    if (!raw.includes("[[")) continue;
    // Code spans are blanked in place, so every link keeps its own offset.
    const clean = raw.includes("`") ? raw.replace(/(`+)[\s\S]*?\1/g, (m) => " ".repeat(m.length)) : raw;
    const found = [...clean.matchAll(LINK)].filter((m) => m[1]?.trim());
    const alone = !/[\p{L}\p{N}]/u.test(clean.replace(LINK, " ").replace(/^\s*(?:>\s*)*(?:[-*+]|\d+[.)])?\s+(?:\[[ xX]\]\s)?/, " "));
    for (const m of found) {
      const title = (m[1] ?? "").trim(), label = m[2]?.trim(), words = label || title;
      const link = { title, key: keyOf(title), ...(label ? { label } : {}), line, start: start + m.index, end: start + m.index + m[0].length, words };
      if (alone) { out.push({ ...link, before: "", after: "", alone: heading === titled ? "" : heading }); continue; }
      const end = m.index + m[0].length;
      const said = plainLine(`${raw.slice(Math.max(0, m.index - NEAR), m.index)}${OPEN}${words}${SHUT}${raw.slice(end, end + NEAR)}`.replace(LINK, (_m, t: string, l?: string) => (l ?? t).trim()));
      const from = said.indexOf(OPEN), to = said.indexOf(SHUT);
      out.push({ ...link, before: from < 0 ? "" : headOf(said.slice(0, from)), after: to < 0 ? "" : tailOf(said.slice(to + 1)) });
    }
  }
  return out;
}

export const readNote = (n: Pick<Note, "id" | "text" | "updatedAt" | "kind">): Read => {
  const title = titleOf(n.text);
  return { id: n.id, title, key: keyOf(title), kind: kindOf(n), updatedAt: n.updatedAt, links: linksIn(n.text), tags: extractTags(n.text), opening: previewOf(n.text.slice(0, 2_000).replace(LINK, (_m, t: string, label?: string) => (label ?? t).trim()), 140) };
};

const newest = (a: Read, b: Read) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id);
const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => { const l = map.get(key); if (l) l.push(value); else map.set(key, [value]); };

/** The notes and their links, both ways, with what needs tidying. `old`: titles notes had before. */
export function buildLibrary(reads: readonly Read[], old: readonly OldTitle[] = []): Library {
  const notes = [...reads].sort(newest);
  const byId = new Map(notes.map((n) => [n.id, n])), byKey = new Map<string, Read[]>(), tagged = new Map<string, number>();
  const into = new Map<string, Edge[]>(), out = new Map<string, Edge[]>(), lost = new Map<string, Missing>(), named = new Map<string, number>();
  for (const n of notes) {
    push(byKey, n.key, n);
    for (const t of n.tags) tagged.set(t, (tagged.get(t) ?? 0) + 1);
  }
  for (const n of notes) {
    const ties = new Map<string, Link[]>();
    for (const l of n.links) push(ties, l.key, l);
    for (const [key, links] of ties) {
      named.set(key, (named.get(key) ?? 0) + links.length);
      const to = byKey.get(key)?.[0] ?? byKey.get(noteOfKey(key) ?? "")?.[0];
      if (!to) {
        const m = lost.get(key) ?? { key, title: links[0]?.title ?? key, places: [] };
        m.places.push({ note: n, links }); lost.set(key, m);
      } else if (to.id !== n.id) {
        const edge: Edge = { from: n.id, to: to.id, links };
        push(out, n.id, edge); push(into, to.id, edge);
      }
    }
  }
  const near = nearTitles(byKey, byId, old);
  const missing = [...lost.values()].map((m) => { const close = near(m.title); return close ? { ...m, near: close } : m; })
    .sort((a, b) => b.places.length - a.places.length || Number(!!b.near) - Number(!!a.near) || a.title.localeCompare(b.title));
  // Two clips of one page, or two recordings, share a title by nature: they matter only once a link names them.
  const twins = [...byKey].filter(([key, l]) => l.length > 1 && key !== NONE && (named.has(key) || l.every((n) => n.kind === "note")))
    .map(([key, l]) => ({ key, title: l[0]?.title ?? key, notes: l, links: named.get(key) ?? 0 }))
    .sort((a, b) => b.links - a.links || a.title.localeCompare(b.title));
  return { notes, byId, byKey, into, out, missing, twins, tagged };
}

// ---- a title that is clearly the one meant

const letters = (s: string) => s.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
/** Its words only: no tags, marks, accents or doubled spaces. */
const plain = (title: string) => letters(title.replace(/(^|\s)#\p{L}[\p{L}\p{M}\p{N}_/-]*/gu, "$1")).replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const root = (w: string) => (w.length > 4 && w.endsWith("ies") ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith("s") && !/(?:ss|us|is)$/.test(w) ? w.slice(0, -1) : w);
const numbers = (s: string) => (s.match(/\p{N}+/gu) ?? []).join(" ");

/** Letters added, dropped, swapped or changed between two words, or `max + 1` when it is more than `max`. */
export function apart(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [], last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min((last[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (last[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, (before[j - 2] ?? 0) + 1);
      row.push(v); least = Math.min(least, v);
    }
    if (least > max) return max + 1;
    before = last; last = row;
  }
  return last[b.length] ?? max + 1;
}

/**
 * For a title no note has, the note clearly meant, and why. Each step is less certain than the one before; two notes that fit
 * equally well are no answer. "Week 12" and "Week 13" differ by a number, which is never taken for a slip of the pen.
 */
function nearTitles(byKey: ReadonlyMap<string, readonly Read[]>, byId: ReadonlyMap<string, Read>, old: readonly OldTitle[]): (title: string) => Near | undefined {
  type Known = { note: Read; plain: string; tight: string; words: string; roots: string; numbers: string };
  let known: Known[] | undefined;
  const usable = (n: Read | undefined): n is Read => !!n && canLink(n.title) && byKey.get(n.key)?.length === 1;
  const shape = (title: string) => { const p = plain(title), words = p.split(" "); return { plain: p, tight: p.replace(/ /g, ""), words: [...words].sort().join(" "), roots: words.map(root).sort().join(" "), numbers: numbers(p) }; };
  return (title) => {
    const key = keyOf(title);
    for (let i = old.length - 1; i >= 0; i--) {
      const o = old[i], n = o && keyOf(o.title) === key ? byId.get(o.id) : undefined;
      if (usable(n)) return { id: n.id, title: n.title, why: "That note was renamed.", renamed: true };
    }
    known ??= [...byId.values()].filter(usable).map((note) => ({ note, ...shape(note.title) }));
    const want = shape(title);
    if (!want.plain) return undefined;
    const only = (fits: (k: Known) => boolean, why: string): Near | null | undefined => {
      let hit: Known | undefined;
      for (const k of known ?? []) if (fits(k)) { if (hit) return null; hit = k; }
      return hit && { id: hit.note.id, title: hit.note.title, why };
    };
    const size = want.tight.length, max = size >= 9 ? 2 : size >= 5 ? 1 : 0;
    // Undefined goes on to the next step; null (two that fit) stops.
    let hit = only((k) => k.plain === want.plain && /#/.test(k.note.title) !== /#/.test(title), "The same words. That title also has a tag.");
    if (hit === undefined) hit = only((k) => k.tight === want.tight, "Only the spacing or the marks differ.");
    if (hit === undefined && want.plain.includes(" ")) hit = only((k) => k.words === want.words, "The same words, in another order.");
    if (hit === undefined) hit = only((k) => k.roots === want.roots, "Only the ending of a word differs.");
    if (hit === undefined && max) hit = only((k) => k.numbers === want.numbers && apart(k.tight, want.tight, 1) === 1, "One letter differs.");
    if (hit === undefined && max > 1) hit = only((k) => k.numbers === want.numbers && apart(k.tight, want.tight, 2) === 2, "Two letters differ.");
    if (hit === undefined && want.plain.includes(" ")) hit = only((k) => {
      const more = k.plain.startsWith(`${want.plain} `) ? k.plain.slice(want.plain.length + 1) : null;
      return more !== null && !/\p{N}/u.test(more) && more.split(" ").length <= 2;
    }, "That title starts with the same words.");
    return hit ?? undefined;
  };
}

// ---- around one note

/** A note beside the middle one: the links that tie them, and whether they link both ways. */
export interface Neighbour { note: Read; links: readonly Link[]; both: boolean }
export interface Around { note: Read; into: Neighbour[]; out: Neighbour[]; /** Its links that lead nowhere. */ nowhere: number }

/** The notes either side of one: those tied both ways first, then the ones edited last. */
export function aroundOf(lib: Library, id: string): Around | undefined {
  const note = lib.byId.get(id);
  if (!note) return undefined;
  const ins = lib.into.get(id) ?? [], outs = lib.out.get(id) ?? [];
  const from = new Set(ins.map((e) => e.from)), to = new Set(outs.map((e) => e.to));
  const side = (edges: readonly Edge[], end: "from" | "to", other: ReadonlySet<string>): Neighbour[] =>
    edges.flatMap((e) => { const n = lib.byId.get(e[end]); return n ? [{ note: n, links: e.links, both: other.has(n.id) }] : []; })
      .sort((a, b) => Number(b.both) - Number(a.both) || newest(a.note, b.note));
  const keys = new Set(note.links.map((l) => l.key));
  return { note, into: side(ins, "from", to), out: side(outs, "to", from), nowhere: lib.missing.filter((m) => keys.has(m.key)).length };
}

/** Where to begin with no note chosen: the one last open, else the one with most links, else the newest. */
export function startAt(lib: Library, last?: string | null): string | undefined {
  if (last && lib.byId.has(last)) return last;
  let best = lib.notes.find((n) => n.key !== NONE) ?? lib.notes[0], most = 0;
  for (const n of lib.notes) {
    const ties = (lib.into.get(n.id)?.length ?? 0) + (lib.out.get(n.id)?.length ?? 0);
    if (ties > most) { best = n; most = ties; }
  }
  return best?.id;
}

/** Notes by title: the ones that start with what was typed, then the ones that hold every word of it. */
export function findTitles(lib: Library, query: string, limit = 8): Read[] {
  const q = letters(query).trim(), words = q.split(/\s+/);
  if (!q) return [];
  const rank = (n: Read) => { const t = letters(n.title); return t.startsWith(q) ? 0 : words.every((w) => t.includes(w)) ? 1 : 2; };
  return lib.notes.map((n) => ({ n, r: rank(n) })).filter((x) => x.r < 2).sort((a, b) => a.r - b.r).slice(0, limit).map((x) => x.n);
}

/** Written notes with no link in or out and no tag another note has: worth a look only when one clearly belongs with another. */
export const loneNotes = (lib: Library): Read[] => lib.notes.filter((n) =>
  n.kind === "note" && canLink(n.title) && !n.links.length && !lib.into.has(n.id) && !n.tags.some((t) => (lib.tagged.get(t) ?? 0) > 1));

// ---- changing the links of a text

/** `text` with every link to the title `key` saying `to` (its own words kept), or its plain words when `to` is null. Null: none here. */
export function relink(text: string, key: string, to: string | null): string | null {
  const hits = linksIn(text).filter((l) => l.key === key || noteOfKey(l.key) === key);
  if (!hits.length) return null;
  let out = "", at = 0;
  for (const l of hits) {
    out += text.slice(at, l.start) + (to === null ? l.words : `[[${to}${l.key === key ? "" : l.title.slice(l.title.indexOf("#"))}${l.label ? `|${l.label}` : ""}]]`);
    at = l.end;
  }
  return out + text.slice(at);
}

/** The notes that still name a note's old title, when a link can say its new one and no other note has either. */
export function leftBehind(lib: Library, id: string, old: string): Read[] {
  const n = lib.byId.get(id), key = keyOf(old);
  if (!n || n.key === key || !canLink(old) || !canLink(n.title) || lib.byKey.has(key) || lib.byKey.get(n.key)?.length !== 1) return [];
  const notes = lib.missing.filter((m) => m.key === key || noteOfKey(m.key) === key).flatMap((m) => m.places.map((p) => p.note));
  return [...new Map(notes.map((x) => [x.id, x])).values()];
}

// ---- what is kept on this device: titles notes had, and what was left as it is

export const OLD_MOST = 100, LEFT_MOST = 300;
export interface Kept { old: OldTitle[]; left: string[] }
export const NOTHING_KEPT: Kept = { old: [], left: [] };

export function keptOf(v: unknown): Kept {
  const k = v as { old?: unknown; left?: unknown } | null;
  return {
    old: Array.isArray(k?.old) ? k.old.filter((o): o is OldTitle => typeof o?.id === "string" && typeof o?.title === "string").slice(-OLD_MOST) : [],
    left: Array.isArray(k?.left) ? k.left.filter((s): s is string => typeof s === "string").slice(-LEFT_MOST) : [],
  };
}
/** `old` with one more title a note had, the newest last; the same one twice is kept once. */
export function withOld(old: readonly OldTitle[], id: string, title: string): OldTitle[] {
  if (!canLink(title)) return [...old];
  const key = keyOf(title);
  return [...old.filter((o) => keyOf(o.title) !== key), { id, title: title.trim() }].slice(-OLD_MOST);
}
export const withLeft = (left: readonly string[], key: string): string[] => [...left.filter((k) => k !== key), key].slice(-LEFT_MOST);

/** The names a thing to tidy is left under. Two notes made later with the same title are asked about again. */
export const leftKey = {
  missing: (m: Missing) => `gone:${m.key}`,
  twins: (t: Twins) => `twins:${t.notes.map((n) => n.id).sort().join(",")}`,
  lone: (id: string) => `alone:${id}`,
};
