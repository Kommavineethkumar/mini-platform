// What Articles keeps, over the host's storage.kv: one record per site, per site's list of posts, per post's text, per saved page and
// per picture (KEYS in types.ts).
//
// Two writers can meet: the hourly check adds posts while a person marks one as read. So a record that more than one action changes is
// only ever changed through `change`, a compare-and-swap that reads again when someone else was first. Nobody's read mark is lost.
import { isNew } from "./cadence";
import { chosenOf, fateOf, watchedFirst, type Chosen } from "./chosen";
import type { Ctx } from "./net";
import { KEYS, type Plays, type Post, type SavedPage, type Site, type Word } from "./types";
import { addressKey } from "./url";

// ------------------------------------------------------------------ records, with what only the worker needs

export interface StoredSite extends Site {
  /** Not asked again before this, unless a person asks. */
  nextAt?: number;
  /** The last answer, to pass over one that did not change on a site that cannot say so itself. */
  body?: string;
  /** Another address it keeps sending us to, and on how many checks in a row. */
  moved?: { to: string; times: number };
  /** With `via` "page": where on the page the posts were, the checks in a row that found none, and when one last brought a post. */
  place?: string;
  lost?: number;
  newAt?: number;
}
export interface StoredPost extends Post { stamp?: string; /** The keys of the words it mentions (core/chosenStore.ts), also of words taken away since. */ hits?: string[] }
export interface StoredPage extends SavedPage {
  /** The pictures its blocks wait for, by number. */
  want?: number[];
  /** Characters of each picture that is kept. */
  sizes?: Record<string, number>;
  /** The post it is a copy of. */
  from?: { siteId: string; id: string };
}
/** Something a person let go of, kept for a while so it can come back. */
export interface Kept<T> { it: T; keptAt: number }

/** The new posts of one site in short: all the widget needs, so it never reads whole lists (it has 50 ms). */
export interface FreshSite { title: string; perWeek?: number; count: number; items: { id: string; title: string; at: number; seenAt: number; watched?: string[]; plays?: Pick<Plays, "kind" | "seconds"> }[] }

export const KEPT_DAYS = 30;
export const PREFIX = { site: "site:", saved: "saved:", keptSite: "keptsite:", keptPage: "keptpage:" } as const;
export const FRESH = "fresh";
export const keptSiteKey = (id: string) => `${PREFIX.keptSite}${id}`;
export const keptPageKey = (id: string) => `${PREFIX.keptPage}${id}`;
const bodiesOf = (siteId: string) => KEYS.body(siteId, "");
const linesOf = (siteId: string) => KEYS.line(siteId, "");
const picturesOf = (id: string) => `savedpic:${id}:`;
/** Posts of each site the widget may show. */
const FRESH_ITEMS = 5;

export function publicSite(s: StoredSite): Site {
  const { nextAt: _nextAt, body: _body, moved: _moved, place: _place, lost: _lost, newAt: _newAt, ...site } = s;
  return site;
}
export function publicPost(p: StoredPost): Post {
  const { stamp: _stamp, hits: _hits, ...post } = p;
  return post;
}
export function publicPage(p: StoredPage): SavedPage {
  const { want: _want, sizes: _sizes, from: _from, ...page } = p;
  return page;
}

// ------------------------------------------------------------------ storage.kv

export async function get<T>(ctx: Ctx, key: string): Promise<T | null> {
  return (await ctx.cap<{ value?: T | null }>("storage.kv", "get", { key }))?.value ?? null;
}
export const set = (ctx: Ctx, key: string, value: unknown) => ctx.cap("storage.kv", "set", { key, value });
export const del = (ctx: Ctx, key: string) => ctx.cap("storage.kv", "delete", { key });
const keysUnder = async (ctx: Ctx, prefix: string): Promise<string[]> => (await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix }))?.keys ?? [];

/** The values under a prefix. For small records only: a page of the host's answer is at most 2000 rows, more than we keep of any. */
export async function all<T>(ctx: Ctx, prefix: string): Promise<{ key: string; value: T }[]> {
  const r = await ctx.cap<{ entries?: { key: string; value?: T | null }[] }>("storage.kv", "getPrefix", { prefix, limit: 2000 });
  return (r?.entries ?? []).flatMap((e) => (e.value === undefined || e.value === null ? [] : [{ key: e.key, value: e.value }]));
}

async function deleteAll(ctx: Ctx, keys: string[]): Promise<void> {
  for (let i = 0; i < keys.length; i += 500) await ctx.cap("storage.kv", "deleteMany", { keys: keys.slice(i, i + 500) });
}

/**
 * Changes one record so that no other change to it is lost. `next` gets what is stored (null when nothing is) and answers what to store,
 * null to delete it, or undefined to leave it. It may be called more than once, so it must not change anything itself. Answers what is
 * stored afterwards.
 */
export async function change<T>(ctx: Ctx, key: string, next: (cur: T | null) => T | null | undefined | Promise<T | null | undefined>): Promise<T | null> {
  const wrap = (v: T | null) => (v === null ? { present: false } : { present: true, value: v });
  for (let i = 0; i < 12; i++) {
    const cur = await get<T>(ctx, key);
    const to = await next(cur);
    if (to === undefined || (to === null && cur === null)) return cur;
    const r = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchange", { key, expected: wrap(cur), replacement: wrap(to) });
    if (r?.swapped) return to;
  }
  throw Object.assign(new Error("Articles was changing this in two places at once. Try again."), { code: "conflict" });
}

/** What is about to be written over must have been read: a list that was not is left as it is, and the person is told. */
export function rowsToChange<T>(v: unknown, what: string): T[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw Object.assign(new Error(`${what} could not be read. Nothing was changed, and what was kept is still there. An update of Articles, or a backup, may bring them back.`), { code: "conflict" });
  return v as T[];
}

// ------------------------------------------------------------------ sites

export const siteList = async (ctx: Ctx): Promise<StoredSite[]> => (await all<StoredSite>(ctx, PREFIX.site)).map((e) => e.value).filter((s) => typeof s.id === "string" && typeof s.feed === "string");

/** Address key to site id, by the address of the posts. */
export const followedBy = (sites: readonly StoredSite[]): Map<string, string> => new Map(sites.map((s) => [addressKey(s.feed), s.id]));

// ------------------------------------------------------------------ the person's words

const isWord = (w: Word | null): w is Word => typeof w?.id === "string" && typeof w.text === "string" && typeof w.kind === "string";
export async function wordsKept(ctx: Ctx): Promise<Word[]> { const v = await get<Word[]>(ctx, KEYS.chosen); return Array.isArray(v) ? v.filter(isWord) : []; }
/** The words for a change: those that can be read, and the rows that cannot, which stay with them. */
export function wordsToChange(cur: unknown): { words: Word[]; rest: Word[] } {
  const rows = rowsToChange<Word>(cur, "Your words");
  return { words: rows.filter(isWord), rest: rows.filter((w) => !isWord(w)) };
}
export const chosenNow = async (ctx: Ctx): Promise<Chosen> => chosenOf(await wordsKept(ctx));

// ------------------------------------------------------------------ posts

export const postsOf = async (ctx: Ctx, siteId: string): Promise<StoredPost[]> => { const v = await get<StoredPost[]>(ctx, KEYS.posts(siteId)); return Array.isArray(v) ? v : []; };

/** The posts of many sites, a few lists at a time so the worker never holds all of them. */
export async function eachPosts(ctx: Ctx, siteIds: readonly string[], see: (siteId: string, posts: StoredPost[]) => void): Promise<void> {
  for (let i = 0; i < siteIds.length; i += 10) {
    const ids = siteIds.slice(i, i + 10);
    const values = (await ctx.cap<{ values?: Record<string, StoredPost[]> }>("storage.kv", "getMany", { keys: ids.map(KEYS.posts) }))?.values ?? {};
    for (const id of ids) { const v = values[KEYS.posts(id)]; if (Array.isArray(v)) see(id, v); }
  }
}

/** Brings the short list for the widget up to date for some sites. Reads the posts inside the change, so the last writer is right. */
export async function syncFresh(ctx: Ctx, siteIds: readonly string[], now = Date.now()): Promise<Record<string, FreshSite>> {
  return (await change<Record<string, FreshSite>>(ctx, FRESH, async (cur) => {
    const next = { ...(cur ?? {}) }, chosen = await chosenNow(ctx);
    const sites = new Map<string, StoredSite>();
    for (const id of siteIds) { const s = await get<StoredSite>(ctx, KEYS.site(id)); if (s) sites.set(id, s); else delete next[id]; }
    await eachPosts(ctx, [...sites.keys()], (id, posts) => {
      const site = sites.get(id);
      const by = watchedFirst(posts.filter((p) => isNew(p, now)).map((p) => ({ ...p, ...fateOf(chosen, p, now) })).filter((p) => !p.left)), fresh = [...by.watched, ...by.rest];
      if (!site || !fresh.length) { delete next[id]; return; }
      next[id] = { title: site.title, ...(site.perWeek !== undefined ? { perWeek: site.perWeek } : {}), count: fresh.length, items: fresh.slice(0, FRESH_ITEMS).map((p) => ({ id: p.id, title: p.title.slice(0, 160), at: p.at, seenAt: p.seenAt, ...(p.watched ? { watched: p.watched.slice(0, 3) } : {}), ...(p.plays ? { plays: { kind: p.plays.kind, ...(p.plays.seconds !== undefined ? { seconds: p.plays.seconds } : {}) } } : {}) })) };
    });
    return next;
  })) ?? {};
}

// ------------------------------------------------------------------ letting go

/** Deletes for good what a person let go of more than KEPT_DAYS ago, with everything under it. */
export async function sweep(ctx: Ctx, now = Date.now()): Promise<void> {
  // Only when it is known to be that long: a record whose day cannot be read is not deleted for it.
  const over = (k: Kept<unknown>) => typeof k.keptAt === "number" && now - k.keptAt > KEPT_DAYS * 86_400_000;
  for (const { key, value } of await all<Kept<StoredSite>>(ctx, PREFIX.keptSite)) {
    if (!over(value)) continue;
    const id = key.slice(PREFIX.keptSite.length);
    // Followed again since: its posts are in use, and only the old record goes.
    if (!(await get(ctx, KEYS.site(id)))) {
      await deleteAll(ctx, [KEYS.posts(id), ...(await keysUnder(ctx, bodiesOf(id))), ...(await keysUnder(ctx, linesOf(id))), KEYS.words(`s:${id}`), KEYS.reword(`s:${id}`)]);
      await change<Word[]>(ctx, KEYS.chosen, (cur) => (Array.isArray(cur) && cur.some((w) => w?.siteId === id) ? cur.filter((w) => w?.siteId !== id) : undefined));
    }
    await del(ctx, key);
  }
  for (const { key, value } of await all<Kept<StoredPage>>(ctx, PREFIX.keptPage)) {
    if (!over(value)) continue;
    const id = key.slice(PREFIX.keptPage.length);
    if (!(await get(ctx, KEYS.saved(id)))) await deleteAll(ctx, [KEYS.savedBody(id), KEYS.reword(`p:${id}`), ...(await keysUnder(ctx, picturesOf(id)))]);
    await del(ctx, key);
  }
}

export const deletePictures = async (ctx: Ctx, id: string): Promise<void> => deleteAll(ctx, await keysUnder(ctx, picturesOf(id)));
export const deletePosts = async (ctx: Ctx, siteId: string, postIds: readonly string[]): Promise<void> => deleteAll(ctx, postIds.flatMap((id) => [KEYS.body(siteId, id), KEYS.line(siteId, id)]));
