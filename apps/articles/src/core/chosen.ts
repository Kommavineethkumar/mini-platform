// What the person's words do with a post. One place decides it, so New, the widget, Mini's launcher, the short version and the copies kept
// ready offline agree. Pure.
//
// A word the person watches for wins over everything: a post that has one always comes. After that, a word they leave out keeps a post
// out of New, and so does a site they follow for a few words only when it has none of them. Nothing is deleted: such a post waits under
// its site, and New says how many there were.
import { KIND } from "./plays";
import type { Post, Word } from "./types";
import { formOf, mentions, needleOf, type Needle } from "./wordMatch";

const DAY = 86_400_000;
/** Posts older than this, by when Mini first saw them, are not looked at for words. LIMITS.wordDays says the same. */
export const WORD_DAYS = 14;
/** Is it one that words are for? What was there already when the site was followed never came as new, so nothing is left out of it. */
export const inReach = (p: { old?: true; seenAt: number }, now = Date.now()): boolean => !p.old && now - p.seenAt <= WORD_DAYS * DAY;

export interface Chosen {
  words: readonly Word[];
  /** Word id to what is looked for. */
  needles: ReadonlyMap<string, Needle>;
}
export const NOTHING: Chosen = { words: [], needles: new Map() };
export const chosenOf = (words: readonly Word[]): Chosen => ({ words, needles: new Map(words.map((w) => [w.id, needleOf(w.text)])) });

type Said = Pick<Post, "title" | "summary" | "plays"> & { topics?: string[] };
/** What a post says of itself without its text. A video is found by "video", whatever its title says, so all of them can be left out. The parts are kept apart, so no phrase is found across two of them. */
export const formsOf = (p: Said, text = ""): string[] => [p.title, p.summary, ...(p.topics ?? []), p.plays ? KIND[p.plays.kind] : "", text].filter(Boolean).map(formOf);
export const finds = (forms: readonly string[], n: Needle): boolean => forms.some((f) => mentions(f, n));

/** The keys of the needles a post mentions, to keep with it. */
export function hitsOf(forms: readonly string[], needles: Iterable<Needle>): string[] {
  const out = new Set<string>();
  for (const n of needles) if (!out.has(n.key) && finds(forms, n)) out.add(n.key);
  return [...out];
}

const here = (w: Word, siteId: string): boolean => w.siteId === undefined || w.siteId === siteId;
/** The words that a post with these hits has caught. */
export const caughtBy = (c: Chosen, siteId: string, hits: readonly string[] | undefined): Word[] =>
  hits?.length ? c.words.filter((w) => here(w, siteId) && hits.includes(c.needles.get(w.id)?.key ?? "")) : [];

/** What becomes of a post: first (`watched`), kept out of New (`left`), or neither. */
export function fateOf(c: Chosen, p: { siteId: string; old?: true; seenAt: number; hits?: string[] }, now = Date.now()): Pick<Post, "watched" | "left"> {
  if (!c.words.length || !inReach(p, now)) return {};
  const has = caughtBy(c, p.siteId, p.hits), of = (kind: Word["kind"]) => has.filter((w) => w.kind === kind).map((w) => w.text);
  const watched = of("watched");
  if (watched.length) return { watched };
  const left = of("left");
  if (left.length) return { left: [...new Set(left)] };
  return c.words.some((w) => w.kind === "only" && w.siteId === p.siteId) && !of("only").length ? { left: [] } : {};
}

/** The posts with a word the person watches for, newest first, and the rest as they came. */
export function watchedFirst<P extends { at: number; watched?: string[] }>(posts: readonly P[]): { watched: P[]; rest: P[] } {
  const watched: P[] = [], rest: P[] = [];
  for (const p of posts) (p.watched?.length ? watched : rest).push(p);
  return { watched: watched.sort((a, b) => b.at - a.at), rest };
}
