// Topics: names with a colour that a person puts sites and saved pages into, to read one at a time. The rules, with no storage and no
// screen. (`Post.topics` in core/types.ts is another thing: what a site itself says a post is about.)
import type { Post, SavedPage, Site } from "../../core/types";
import { formOf, mentions, type Needle, needleOf, wordProblem } from "../../core/wordMatch";
import { hostOf } from "../words";

export const HUES = ["blue", "green", "amber", "rose", "violet"] as const;
export type Hue = (typeof HUES)[number];
export interface Topic { id: string; name: string; hue: Hue; /** A post or a saved page with one of these in its title is in the topic too, whatever its site. */ words?: readonly string[] }
export interface Topics {
  topics: readonly Topic[];
  /** The topics of each site, by its id. */
  sites: Readonly<Record<string, readonly string[]>>;
  /** The topics chosen for a saved page itself. Without an entry it goes with its site and its title; an empty list keeps it out of them all. */
  pages: Readonly<Record<string, readonly string[]>>;
}
export type Kind = "sites" | "pages";
export const NONE: Topics = { topics: [], sites: {}, pages: {} };
export const MOST = 40, NAME = 40, WORDS = 20;
/** Pages with topics of their own that are remembered: more than can be kept in Saved. */
const PAGES = 2000;

const isTopic = (t: unknown): t is Topic => { const x = t as Topic | null; return typeof x?.id === "string" && !!x.id && typeof x.name === "string" && !!x.name.trim(); };
/** The words that can be looked for, each once, however it is written. */
export function cleanWords(raw: readonly unknown[]): string[] {
  const out = new Map<string, string>();
  for (const w of raw) if (typeof w === "string" && !wordProblem(w.trim())) { const key = needleOf(w).key; if (!out.has(key)) out.set(key, w.replace(/\s+/g, " ").trim()); }
  return [...out.values()].slice(0, WORDS);
}
function members(raw: unknown, known: ReadonlySet<string>): Record<string, string[]> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).flatMap(([id, v]) => {
    if (!Array.isArray(v)) return [];
    const ids = [...new Set(v.filter((t): t is string => typeof t === "string" && known.has(t)))];
    // A list that had only topics that are gone says nothing; one that was empty says "none".
    return ids.length || !v.length ? [[id, ids]] : [];
  }));
}
export function readTopics(raw: unknown): Topics {
  const r = (raw && typeof raw === "object" ? raw : {}) as { v?: unknown; topics?: unknown; sites?: unknown; pages?: unknown }, seen = new Set<string>();
  if (r.v !== 1 || !Array.isArray(r.topics)) return NONE;
  const topics = r.topics.filter(isTopic).filter((t) => !seen.has(t.id) && !!seen.add(t.id)).map((t): Topic => {
    const words = Array.isArray(t.words) ? cleanWords(t.words) : [];
    return { id: t.id, name: t.name, hue: HUES.includes(t.hue) ? t.hue : "blue", ...(words.length ? { words } : {}) };
  });
  return { topics, sites: members(r.sites, seen), pages: members(r.pages, seen) };
}

// ---------------------------------------------------------------- what is in a topic

export const topicsOfSite = (t: Topics, id: string): readonly string[] => t.sites[id] ?? [];

/** What the lists ask again and again, worked out once for the topics and sites that are here now. */
interface Known { t: Topics; sites: readonly Site[]; hosts: Map<string, string[]>; needles: [string, Needle[]][] }
let known: Known | null = null;
function knownOf(t: Topics, sites: readonly Site[]): Known {
  if (known?.t === t && known.sites === sites) return known;
  const hosts = new Map<string, string[]>();
  for (const s of sites) if (t.sites[s.id]?.length) { const h = hostOf(s.home); hosts.set(h, [...new Set([...(hosts.get(h) ?? []), ...topicsOfSite(t, s.id)])]); }
  known = { t, sites, hosts, needles: t.topics.flatMap((x): [string, Needle[]][] => (x.words?.length ? [[x.id, x.words.map(needleOf)]] : [])) };
  return known;
}
const forms = new Map<string, string>();
/** The topics whose words stand in a title. */
function byTitle(k: Known, title: string): string[] {
  if (!k.needles.length) return [];
  let form = forms.get(title);
  if (form === undefined) { if (forms.size > 5000) forms.clear(); form = formOf(title); forms.set(title, form); }
  return k.needles.filter(([, all]) => all.some((n) => mentions(form, n))).map(([id]) => id);
}
const both = (a: readonly string[], b: readonly string[]): readonly string[] => (!a.length ? b : !b.length ? a : [...new Set([...a, ...b])]);
export const topicsOfPost = (t: Topics, p: { siteId?: string; title: string }, sites: readonly Site[]): readonly string[] => (t.topics.length ? both(topicsOfSite(t, p.siteId ?? ""), byTitle(knownOf(t, sites), p.title)) : []);
/** A saved page goes with its site, by the address, and with the words in its title, until the person chooses for the page itself. */
export function topicsOfPage(t: Topics, page: Pick<SavedPage, "id" | "url" | "title">, sites: readonly Site[]): readonly string[] {
  const own = t.pages[page.id];
  if (own) return own;
  if (!t.topics.length) return [];
  const k = knownOf(t, sites);
  return both(k.hosts.size ? k.hosts.get(hostOf(page.url)) ?? [] : [], byTitle(k, page.title));
}
export interface Lists { sites: Site[]; news: Post[]; saved: SavedPage[] }
/** What the lists show while one topic is read. `from`: also the sites of the posts that are here for their title. */
export function only(t: Topics, id: string, l: Lists): Lists & { from: Site[] } {
  const news = l.news.filter((p) => topicsOfPost(t, p, l.sites).includes(id)), ids = new Set(news.map((p) => p.siteId)), its = (s: Site) => topicsOfSite(t, s.id).includes(id);
  return { sites: l.sites.filter(its), from: l.sites.filter((s) => its(s) || ids.has(s.id)), news, saved: l.saved.filter((p) => topicsOfPage(t, p, l.sites).includes(id)) };
}
/** How many of a list are in each topic. */
export function tally(all: readonly (readonly string[])[]): Map<string, number> {
  const out = new Map<string, number>([["", all.length]]);
  for (const ids of all) for (const id of ids) out.set(id, (out.get(id) ?? 0) + 1);
  return out;
}

// ---------------------------------------------------------------- changes: each answers a new record, or the same one when nothing changes

export const cleanName = (s: string): string => s.replace(/\s+/g, " ").trim().slice(0, NAME);
const folded = (s: string) => cleanName(s).toLocaleLowerCase();
export const nameTaken = (t: Topics, name: string, but?: string): boolean => t.topics.some((x) => x.id !== but && folded(x.name) === folded(name));
/** The colour used least, so that two topics made one after the other differ. */
export const nextHue = (all: readonly Topic[]): Hue => { const n = (h: Hue) => all.filter((t) => t.hue === h).length; return [...HUES].sort((a, b) => n(a) - n(b))[0] ?? "blue"; };
export const newId = (): string => `t${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

export function added(t: Topics, topic: Topic): Topics {
  const name = cleanName(topic.name);
  if (!name) throw new Error("A topic needs a name.");
  if (nameTaken(t, name)) throw new Error("You have a topic with this name.");
  if (t.topics.length >= MOST) throw new Error(`There is room for ${MOST} topics. Remove one first, or join two.`);
  return { ...t, topics: [...t.topics, { ...topic, name }] };
}
export function edited(t: Topics, id: string, change: { name: string; hue: Hue }): Topics {
  const name = cleanName(change.name), was = t.topics.find((x) => x.id === id);
  if (!was) throw new Error("This topic is not here any more.");
  if (!name) throw new Error("A topic needs a name.");
  if (nameTaken(t, name, id)) throw new Error("You have a topic with this name.");
  return was.name === name && was.hue === change.hue ? t : { ...t, topics: t.topics.map((x) => (x.id === id ? { ...x, name, hue: change.hue } : x)) };
}
/** Changes the words of a topic. */
export function worded(t: Topics, id: string, words: readonly string[]): Topics {
  const was = t.topics.find((x) => x.id === id), next = cleanWords(words);
  if (!was || JSON.stringify(was.words ?? []) === JSON.stringify(next)) return t;
  const { words: _words, ...rest } = was;
  return { ...t, topics: t.topics.map((x) => (x.id === id ? { ...rest, ...(next.length ? { words: next } : {}) } : x)) };
}
/** Takes a topic out everywhere, or puts another in its place. */
function without(m: Topics["sites"], id: string, into?: string): Record<string, readonly string[]> {
  return Object.fromEntries(Object.entries(m).flatMap(([k, v]): [string, readonly string[]][] => {
    if (!v.includes(id)) return [[k, v]];
    const next = [...new Set(v.flatMap((x) => (x === id ? (into ? [into] : []) : [x])))];
    return next.length ? [[k, next]] : [];
  }));
}
export const removed = (t: Topics, id: string): Topics => (t.topics.some((x) => x.id === id) ? { topics: t.topics.filter((x) => x.id !== id), sites: without(t.sites, id), pages: without(t.pages, id) } : t);
/** Everything in `id` goes into `into`, and `id` is gone. */
export function joined(t: Topics, id: string, into: string): Topics {
  if (id === into || !t.topics.some((x) => x.id === id) || !t.topics.some((x) => x.id === into)) return t;
  const words = (x: string) => t.topics.find((y) => y.id === x)?.words ?? [];
  return worded({ topics: t.topics.filter((x) => x.id !== id), sites: without(t.sites, id, into), pages: without(t.pages, id, into) }, into, [...words(into), ...words(id)]);
}
const alike = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));
/** Says which topics one site or page is in. */
export function filed(t: Topics, kind: Kind, id: string, topics: readonly string[]): Topics {
  const known = t.topics.filter((x) => topics.includes(x.id)).map((x) => x.id), was = t[kind][id];
  if (was ? alike(was, known) : kind === "sites" && !known.length) return t;
  const next: Record<string, readonly string[]> = { ...t[kind] };
  delete next[id];
  // A page says "none" too, so that it stays out of the topics of its site.
  if (known.length || kind === "pages") next[id] = known;
  const all = Object.keys(next);
  if (kind === "pages") for (const old of all.slice(0, Math.max(0, all.length - PAGES))) delete next[old];
  return { ...t, [kind]: next };
}

/** Sites that came in folders of another reader's list go into topics of the same names, made when there are none. `full`: there was no room for some. */
export function fromFolders(t: Topics, sites: readonly { id: string; folders: readonly string[] }[]): { topics: Topics; full: boolean } {
  let topics = t, full = false;
  for (const { id, folders } of sites) for (const folder of folders) {
    const name = cleanName(folder);
    if (!name) continue;
    let to = topics.topics.find((x) => folded(x.name) === folded(name));
    if (!to) {
      if (topics.topics.length >= MOST) { full = true; continue; }
      to = { id: newId(), name, hue: nextHue(topics.topics) };
      topics = added(topics, to);
    }
    topics = filed(topics, "sites", id, [...topicsOfSite(topics, id), to.id]);
  }
  return { topics, full };
}

/** Takes back one change, and leaves what another window did since. */
export function undone(now: Topics, before: Topics, after: Topics): Topics {
  const say = (x: unknown) => JSON.stringify(x), of = (t: Topics, id: string) => t.topics.find((x) => x.id === id);
  let topics = [...now.topics];
  for (const id of new Set([...before.topics, ...after.topics].map((x) => x.id))) {
    const was = of(before, id);
    if (say(was) === say(of(after, id))) continue;
    if (!was) topics = topics.filter((x) => x.id !== id);
    else if (topics.some((x) => x.id === id)) topics = topics.map((x) => (x.id === id ? was : x));
    else topics.splice(before.topics.indexOf(was), 0, was);
  }
  const back = (kind: Kind) => {
    const next: Record<string, readonly string[]> = { ...now[kind] };
    for (const id of new Set([...Object.keys(before[kind]), ...Object.keys(after[kind])])) {
      const was = before[kind][id];
      if (say(was) === say(after[kind][id])) continue;
      if (was) next[id] = was; else delete next[id];
    }
    return next;
  };
  return readTopics({ v: 1, topics, sites: back("sites"), pages: back("pages") });
}
