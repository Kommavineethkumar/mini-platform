// Search over everything Articles keeps. The words of all of it are kept beside the texts (core/pack.ts), so a search reads a few long
// strings and then only the texts it will show. Measured numbers are in docs/design/articles.md.
//
// How it stays right. The texts are the truth, and the kept words only a quicker way to them:
//  - Before a text changes, a mark is put on its site or page (`reword`). It goes when the words have been made anew, and only when
//    nobody marked it again meanwhile. So whatever is cut off halfway leaves a mark behind.
//  - A search reads the texts themselves of what is marked and of what has no words yet (the first time after an update), after the rest.
//  - What the words say is there is read before it is shown, so words that are too old never show an article that does not have them.
//  - A page removed or a site unfollowed is passed over, because only what is kept now is looked at; put back, its words are still there.
import { blocksText } from "./cleanBlocks";
import { hash } from "./hash";
import { guess, judge, type Doc } from "./judge";
import { versionOf } from "./lines";
import { askedFor, fold, placesOf, type Asked } from "./match";
import { fail, type Ctx } from "./net";
import { entriesOf, has, idsOf, makePack, type Entry, type Has, type Pack, type Text } from "./pack";
import { get, postsOf, PREFIX, set, siteList, type StoredPage, type StoredPost } from "./store";
import { plainText } from "./text";
import { KEYS, LIMITS, type Block, type Found, type PostBody, type SavedBody, type SearchMore } from "./types";
import { addressKey } from "./url";

/** Records the words of the saved pages are shared out over: small enough to write again for one page. */
const SHARES = 32;
/** How many shares have been made since this way of keeping words exists. */
const SHARED = "words1shares";
const AT_ONCE = 8;
/** Found and shown in one go; more when the person asks for it. */
const SHOWN = 30;
/** Nobody goes through more. When every text has to be read to be sure (a quotation), all of them are. */
const MOST = 400, MOST_UNSURE = 5000;

const values = async <T>(ctx: Ctx, keys: string[]): Promise<Record<string, T>> => (await ctx.cap<{ values?: Record<string, T> }>("storage.kv", "getMany", { keys }))?.values ?? {};
const idsUnder = async (ctx: Ctx, prefix: string): Promise<string[]> => ((await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix }))?.keys ?? []).map((k) => k.slice(prefix.length));
const swap = async (ctx: Ctx, key: string, was: unknown, to: unknown): Promise<boolean> => {
  const wrap = (v: unknown) => (v === null ? { present: false } : { present: true, value: v });
  return (await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchange", { key, expected: wrap(was), replacement: wrap(to) }))?.swapped === true;
};

/** The share a page's words are in. */
export function shareOf(id: string): number { let n = 0; for (let i = 0; i < id.length; i++) n = (n * 31 + id.charCodeAt(i)) >>> 0; return n % SHARES; }

// ------------------------------------------------------------------ the texts

const captions = (blocks: readonly Block[]): string => blocks.flatMap((b) => (b.t === "img" && b.caption ? [b.caption] : [])).join("\n");
const pageText = (body: SavedBody | undefined): string => { const blocks = body?.blocks ?? [], under = captions(blocks); return under ? `${blocksText(blocks)}\n${under}` : blocksText(blocks); };
const postText = (post: StoredPost, body: PostBody | undefined): string => plainText(body?.html ?? "") || post.summary;
/** Past these the text of a post is let go of, and only its first lines stay. */
const textKept = (i: number): boolean => i < LIMITS.bodiesPerSite;


// ------------------------------------------------------------------ keeping the words

/** `once` is another one each time. `posts`: whose texts were about to be written, so that they are read again whatever the list says of them. */
interface Mark { once: string; posts?: string[] }
/** To be called before the texts of a site ("s:<site>", and of which posts) or of a page ("p:<page>") are changed. */
export async function willChange(ctx: Ctx, name: `s:${string}` | `p:${string}`, posts: readonly string[] = []): Promise<void> {
  const all = new Set([...((await get<Mark>(ctx, KEYS.reword(name)))?.posts ?? []), ...posts]);
  await set(ctx, KEYS.reword(name), { once: hash(`${Date.now()} ${Math.random()}`), ...(all.size ? { posts: [...all] } : {}) } satisfies Mark);
}
const changed = async (ctx: Ctx, name: string, mark: Mark | null | undefined): Promise<void> => { if (mark) await swap(ctx, KEYS.reword(name), mark, null); };

/** Makes the words of a site's posts anew, only of those that are new or edited. False: there is more to do. */
async function siteWords(ctx: Ctx, siteId: string, until: number): Promise<boolean> {
  const name = `s:${siteId}` as const;
  if (!(await get(ctx, KEYS.site(siteId)))) return true; // when it is followed again
  const mark = await get<Mark>(ctx, KEYS.reword(name)), again = new Set(mark?.posts), old = await get<Pack>(ctx, KEYS.words(name));
  const posts = await postsOf(ctx, siteId), was = new Map(old ? entriesOf(old).map((e) => [e.id, e.version]) : []);
  const entry = (p: StoredPost, i: number): Entry => ({ id: p.id, version: `${versionOf(p)}${textKept(i) ? "" : "-"}`, at: p.at, title: p.title, ...(p.partial || p.bare ? { short: true } : {}) });
  const entries = posts.map(entry), keep = new Set(entries.filter((e) => was.get(e.id) === e.version && !again.has(e.id)).map((e) => e.id));
  const todo = posts.flatMap((post, i) => (keep.has(post.id) ? [] : [{ post, i }])), texts: Text[] = [];
  let at = 0;
  while (at < todo.length && (at === 0 || Date.now() < until)) {
    const some = todo.slice(at, at + AT_ONCE), bodies = await values<PostBody>(ctx, some.filter(({ i }) => textKept(i)).map(({ post }) => KEYS.body(siteId, post.id)));
    for (const { post, i } of some) texts.push({ entry: entry(post, i), text: `${post.title}\n${post.author ?? ""}\n${postText(post, bodies[KEYS.body(siteId, post.id)])}` });
    at += some.length;
  }
  const whole = at >= todo.length;
  if (todo.length || !old || keep.size !== was.size) {
    if (!whole && !mark) await willChange(ctx, name); // what is here now is not taken for all of them
    if (!(await swap(ctx, KEYS.words(name), old, makePack(texts, old, keep)))) return false;
  }
  if (whole) await changed(ctx, name, mark);
  else if (mark?.posts) { for (const { post } of todo.slice(0, at)) again.delete(post.id); await swap(ctx, KEYS.reword(name), mark, { once: mark.once, posts: [...again] } satisfies Mark); }
  return whole;
}

/** The same for one share of the saved pages. */
async function shareWords(ctx: Ctx, share: number, until: number): Promise<boolean> {
  const ids = (await idsUnder(ctx, PREFIX.saved)).filter((id) => shareOf(id) === share);
  const marks = ids.length ? await values<Mark>(ctx, ids.map((id) => KEYS.reword(`p:${id}`))) : {}, markOf = (id: string) => marks[KEYS.reword(`p:${id}`)];
  const key = KEYS.words(`p:${share}`), old = await get<Pack>(ctx, key);
  const was = new Set(old ? idsOf(old) : []), over = new Set(old?.over);
  const keep = new Set(ids.filter((id) => was.has(id) && !markOf(id)));
  const todo = ids.filter((id) => !keep.has(id) && !(over.has(id) && !markOf(id))), texts: Text[] = [];
  if (!todo.length && keep.size === was.size) return true;
  let at = 0;
  while (at < todo.length && (at === 0 || Date.now() < until)) {
    const some = todo.slice(at, at + AT_ONCE), got = await values<StoredPage & SavedBody>(ctx, some.flatMap((id) => [KEYS.saved(id), KEYS.savedBody(id)]));
    for (const id of some) {
      const page = got[KEYS.saved(id)];
      if (page) texts.push({ entry: { id, version: "", at: page.savedAt, title: page.title }, text: `${page.title}\n${page.site}\n${page.byline ?? ""}\n${pageText(got[KEYS.savedBody(id)])}` });
    }
    at += some.length;
  }
  const next = makePack(texts, old, keep);
  if (!(await swap(ctx, key, old, next))) return false;
  for (const id of todo.slice(0, at)) await changed(ctx, `p:${id}`, markOf(id));
  return at >= todo.length;
}

const quietly = async (ctx: Ctx, run: () => Promise<boolean>): Promise<boolean> => { try { return await run(); } catch (e) { ctx.log?.("words not kept", String((e as Error)?.message ?? e)); return true; } };

/** Makes the words of everything that is marked, until time is up. A site or page that cannot be read does not hold up the rest. */
export async function catchUp(ctx: Ctx, until: number): Promise<boolean> {
  const names = await idsUnder(ctx, KEYS.reword(""));
  const sites = names.flatMap((n) => (n.startsWith("s:") ? [n.slice(2)] : [])), shares = new Set(names.flatMap((n) => (n.startsWith("p:") ? [shareOf(n.slice(2))] : [])));
  const runs = [...[...shares].map((n) => () => shareWords(ctx, n, until)), ...sites.map((id) => () => siteWords(ctx, id, until))];
  for (const [i, run] of runs.entries()) if ((i > 0 && Date.now() >= until) || !(await quietly(ctx, run))) return false;
  return true;
}

/** The first time after an update nothing has words yet: makes them a little at a time. True when all is done. */
export async function getReady(ctx: Ctx, until: number): Promise<boolean> {
  if (!(await catchUp(ctx, until))) return false;
  let steps = 0;
  const goOn = () => steps++ === 0 || Date.now() < until;
  for (let n = (await get<number>(ctx, SHARED)) ?? 0; n < SHARES; n++) {
    if (!goOn() || !(await quietly(ctx, () => shareWords(ctx, n, until)))) return false;
    await set(ctx, SHARED, n + 1);
  }
  const made = new Set(await idsUnder(ctx, KEYS.words("s:")));
  for (const id of await idsUnder(ctx, PREFIX.site)) if (!made.has(id) && (!goOn() || !(await quietly(ctx, () => siteWords(ctx, id, until))))) return false;
  return true;
}

// ------------------------------------------------------------------ looking

/** "p:<page>", "s:<site>:<post>", or all posts of a site from the n-th on: "s:<site>@<n>". */
const TEXT_NAME = /^(?:p:[a-z0-9]{1,40}|s:[a-z0-9]{1,40}(?::[a-z0-9]{1,40}|@\d{1,3}))$/, PACK_NAME = /^(?:p:\d{1,2}|s:[a-z0-9]{1,40})$/;
/** Nothing of what comes back from outside reaches a storage key without looking like a name of ours. */
function checked(more: SearchMore | undefined): SearchMore | null {
  if (more === undefined || more === null) return null;
  const names = (v: unknown, as: RegExp): string[] => {
    if (!Array.isArray(v) || v.length > 20_000 || v.some((n) => typeof n !== "string" || !as.test(n))) throw fail("invalid_input", "more is what the last answer said.");
    return v;
  };
  const read = Array.isArray(more.read) ? more.read.map((r): [string, number] => [String(r?.[0]), Number(r?.[1]) || 0]) : [];
  names(read.map(([n]) => n), TEXT_NAME);
  return { packs: names(more.packs, PACK_NAME), texts: names(more.texts, TEXT_NAME), read, shown: Math.max(0, Number(more.shown) || 0) };
}

/** Is it enough to know which words an article has? Not when their order counts, or for more than two characters written without spaces. */
const unsure = (asked: Asked): boolean => asked.all.some((w) => w.pieces.length > 1 || w.pieces.some((p) => p.dense && [...p.text].length > 2));

/** The articles of a record that may have all that was asked for. `by`: which of it the site's own name has. */
function inPack(p: Pack, asked: Asked, by: readonly boolean[]): { entry: Entry; whole: number }[] {
  const all: (Has | null)[] = [];
  for (const [i, want] of asked.all.entries()) {
    let one: Has | null = null;
    for (const [k, piece] of want.pieces.entries()) {
      const got = has(p, piece, k < want.pieces.length - 1);
      one = !got || (k > 0 && !one) ? null : one ? one.map((n, x) => Math.min(n, got[x] ?? 0)) : got;
      if (!one) break;
    }
    if (!one?.some((n) => n > 0) && !by[i]) return [];
    all.push(one);
  }
  return entriesOf(p).flatMap((entry, x) => {
    let whole = 0;
    for (const [i, one] of all.entries()) { const is = one?.[x] ?? 0; if (!is && !by[i]) return []; if (is === 2) whole++; }
    return [{ entry, whole }];
  });
}

export interface Answer { found: Found[]; more?: SearchMore; looking?: true; over?: true; short?: true }

/**
 * Looks until `until`, and at least a step further than before. `pages`: only among the saved pages, for Mini's launcher.
 *
 * In this order: the kept words of everything; then the texts of the best ones, to be sure and to show the line; then the texts of what has
 * no words yet.
 */
export async function search(ctx: Ctx, input: { query: string; more?: SearchMore }, o: { until: number; pages?: boolean; shown?: number }): Promise<Answer> {
  const asked = askedFor(typeof input.query === "string" ? input.query : ""), now = Date.now(), enough = o.shown ?? SHOWN;
  if (!asked.all.length) return { found: [] };
  const from = checked(input.more);
  const sites = new Map((o.pages ? [] : await siteList(ctx)).map((s) => [s.id, s]));
  const more: SearchMore = from ?? { packs: [...Array.from({ length: SHARES }, (_, n) => `p:${n}`), ...[...sites.keys()].map((id) => `s:${id}`)], texts: [], read: [], shown: 0 };
  // Asked again after all was looked through: the person wants to see more of it.
  if (!more.packs.length && !more.texts.length && more.shown >= enough) more.shown = 0;
  const out: Answer = { found: [] };
  let steps = 0;
  const goOn = () => steps++ === 0 || Date.now() < o.until;

  if (more.packs.length) {
    const marks = new Set(await idsUnder(ctx, KEYS.reword(""))), shares = new Map<number, string[]>();
    for (const id of await idsUnder(ctx, PREFIX.saved)) { const n = shareOf(id), ids = shares.get(n); if (ids) ids.push(id); else shares.set(n, [id]); }
    while (more.packs.length && goOn()) {
      const names = more.packs.splice(0, AT_ONCE).filter((n) => (n.startsWith("p:") ? shares.has(Number(n.slice(2))) : sites.has(n.slice(2))));
      const packs = names.length ? await values<Pack>(ctx, names.map(KEYS.words)) : {};
      for (const name of names) {
        const pack = packs[KEYS.words(name)], site = sites.get(name.slice(2));
        if (site) {
          if (!pack || marks.has(name)) { more.texts.push(`${name}@0`); continue; }
          const by = fold(site.title);
          for (const { entry, whole } of inPack(pack, asked, asked.all.map((w, i) => placesOf(by, w, i, 1).length > 0))) more.read.push([`${name}:${entry.id}`, guess(entry.title, entry.at, whole, asked, now)]);
          for (const id of pack.over ?? []) more.texts.push(`${name}:${id}`);
          if (!out.short && entriesShort(pack)) out.short = true;
          continue;
        }
        const here = new Set((pack ? idsOf(pack) : []).filter((id) => !marks.has(`p:${id}`))), ids = shares.get(Number(name.slice(2))) ?? [], saved = new Set(ids);
        for (const id of ids) if (!here.has(id)) more.texts.push(`p:${id}`);
        if (pack) for (const { entry, whole } of inPack(pack, asked, [])) if (here.has(entry.id) && saved.has(entry.id)) more.read.push([`p:${entry.id}`, guess(entry.title, entry.at, whole, asked, now)]);
      }
    }
    if (!more.packs.length) {
      more.read.sort((a, b) => b[1] - a[1]);
      const most = unsure(asked) ? MOST_UNSURE : MOST;
      if (more.read.length > most) { more.read.length = most; out.over = true; }
    }
  }

  const posts = new Map<string, StoredPost[]>();
  const listOf = async (siteId: string) => { const l = posts.get(siteId) ?? (await postsOf(ctx, siteId)); posts.set(siteId, l); return l; };
  const see = (doc: Doc, it: Pick<Found, "kind" | "id" | "siteId" | "title" | "at" | "short" | "plays">, url: string): void => {
    const r = judge(doc, asked, now);
    if (!r) return;
    more.shown++;
    out.found.push({ ...it, score: Math.round(r.score * 100) / 100, same: hash(addressKey(url)), ...(r.line ? { line: r.line } : {}), ...(r.byAuthor && doc.author ? { by: doc.author } : {}) });
  };
  /** Reads some texts and keeps those that have it all. */
  const readTexts = async (names: string[]): Promise<void> => {
    const wanted: { siteId: string; post: StoredPost; key?: string }[] = [], pages: string[] = [];
    for (const name of names) {
      if (name.startsWith("p:")) { pages.push(name.slice(2)); continue; }
      const [, siteId = "", id, n] = /^s:([a-z0-9]+)(?::([a-z0-9]+)|@(\d+))$/.exec(name) ?? [];
      if (!sites.has(siteId)) continue;
      const list = await listOf(siteId), take = (post: StoredPost | undefined, i: number) => { if (post) wanted.push({ siteId, post, ...(textKept(i) ? { key: KEYS.body(siteId, post.id) } : {}) }); };
      if (id !== undefined) { const i = list.findIndex((p) => p.id === id); take(list[i], i); continue; }
      const start = Number(n);
      for (let i = start; i < Math.min(list.length, start + AT_ONCE); i++) take(list[i], i);
      if (start + AT_ONCE < list.length) more.texts.unshift(`s:${siteId}@${start + AT_ONCE}`);
      if (list.some((p) => p.partial || p.bare)) out.short = true;
    }
    const keys = [...wanted.flatMap((w) => (w.key ? [w.key] : [])), ...pages.flatMap((id) => [KEYS.saved(id), KEYS.savedBody(id)])];
    const got = keys.length ? await values<unknown>(ctx, keys) : {};
    for (const { siteId, post, key } of wanted) {
      const short = post.partial || post.bare;
      see({ title: post.title, site: sites.get(siteId)?.title ?? "", author: post.author, text: postText(post, key ? (got[key] as PostBody | undefined) : undefined), at: post.at }, { kind: "post", id: post.id, siteId, title: post.title, at: post.at, ...(short ? { short: true } : {}), ...(post.plays ? { plays: post.plays.kind } : {}) }, post.url);
    }
    for (const id of pages) {
      const page = got[KEYS.saved(id)] as StoredPage | undefined;
      if (!page) continue;
      const doc = { title: page.title, site: page.site, author: page.byline, text: pageText(got[KEYS.savedBody(id)] as SavedBody | undefined), at: page.savedAt };
      if (!page.auto) { see(doc, { kind: "page", id, title: page.title, at: page.savedAt, ...(page.plays ? { plays: page.plays.kind } : {}) }, page.url); continue; }
      // A copy that Articles made by itself is not among the pages a person saved: it is the text of its post.
      const post = page.from && sites.has(page.from.siteId) ? (await listOf(page.from.siteId)).find((p) => p.id === page.from?.id) : undefined;
      if (post) see({ ...doc, at: post.at }, { kind: "post", id: post.id, siteId: post.siteId, title: post.title, at: post.at, ...(post.plays ? { plays: post.plays.kind } : {}) }, page.url);
    }
  };
  const readBest = async () => { while (more.read.length && more.shown < enough && goOn()) await readTexts(more.read.splice(0, AT_ONCE).map(([n]) => n)); };
  if (!more.packs.length) await readBest();
  if (!more.packs.length && (!more.read.length || more.shown >= enough)) while (more.texts.length && goOn()) await readTexts(more.texts.splice(0, more.texts[0]?.includes("@") ? 1 : AT_ONCE));

  out.found.sort((a, b) => b.score - a.score);
  if (more.packs.length || more.texts.length || (more.read.length && more.shown < enough)) out.looking = true;
  if (more.packs.length || more.texts.length || more.read.length) out.more = more;
  return out;
}
/** Any with only first lines? Without taking the list apart. */
const entriesShort = (p: Pack): boolean => p.list.includes("\ts\t");
