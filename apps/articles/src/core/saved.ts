// Pages kept to read later. A page is put in first, without pictures; they follow one by one, because one call cannot carry them all,
// and `finish` closes it. A page whose saving was cut off keeps its text and says that its pictures are still pending.
import { countWords } from "./cadence";
import { blocksText, cleanBlocks, jsonBytes, pictureNumbers } from "./cleanBlocks";
import { isPictureData } from "./bytes";
import { fetchPicture } from "./fetchPage";
import { hash } from "./hash";
import { fail, type Ctx } from "./net";
import { willChange } from "./search";
import { all, change, del, deletePictures, get, KEPT_DAYS, keptPageKey, postsOf, PREFIX, set, type Kept, type StoredPage, type StoredPost } from "./store";
import { cutAtWord, fold } from "./text";
import { KEYS, LIMITS, type Block, type SavedBody } from "./types";
import { absolute, addressKey, siteOf, withoutTracking } from "./url";

const GONE = "This page is not saved any more.";
const line = (v: unknown, max: number): string => (typeof v === "string" ? cutAtWord(fold(v.slice(0, max * 4)), max) : "");

export const pageList = async (ctx: Ctx): Promise<StoredPage[]> => (await all<StoredPage>(ctx, PREFIX.saved)).map((e) => e.value).filter((p) => typeof p.id === "string" && typeof p.url === "string");

/** Says on the post that there is a saved copy of it, or that there is none any more. */
async function markPost(ctx: Ctx, from: StoredPage["from"], id: string, saved: boolean): Promise<void> {
  if (!from) return;
  await change<StoredPost[]>(ctx, KEYS.posts(from.siteId), (cur) => {
    const p = cur?.find((x) => x.id === from.id);
    if (!cur || !p || (p.savedId === id) === saved) return undefined;
    const { savedId: _savedId, ...rest } = p;
    return cur.map((x) => (x === p ? { ...rest, ...(saved ? { savedId: id } : {}) } : x));
  });
}

export interface PutInput { url: string; title: string; site?: string; byline?: string; blocks: Block[]; picturesFound?: number; fromPost?: { siteId: string; id: string }; auto?: boolean; /** Kept for a note (core/copies.ts). */ cited?: boolean }

export async function putPage(ctx: Ctx, input: PutInput): Promise<{ page: StoredPage; replaced: boolean }> {
  const address = absolute(input.url);
  if (!address) throw fail("invalid_input", "Only pages on the web can be saved.");
  const blocks = cleanBlocks(input.blocks);
  if (!blocks.some((b) => b.t !== "rule")) throw fail("invalid_input", "There is nothing to read on this page, so it was not saved.");
  const url = withoutTracking(address), id = `p${hash(addressKey(url))}`;
  const old = await get<StoredPage>(ctx, KEYS.saved(id));
  if (!old && (await pageList(ctx)).length >= LIMITS.savedPages) throw fail("conflict", `You have ${LIMITS.savedPages} saved pages, which is the most Articles can keep. Remove one first.`);
  const text = blocksText(blocks), want = pictureNumbers(blocks), found = input.picturesFound, body: SavedBody = { blocks };
  const from = typeof input.fromPost?.siteId === "string" && typeof input.fromPost.id === "string" ? { siteId: input.fromPost.siteId, id: input.fromPost.id } : undefined;
  // What plays is for the post to say, not for whoever saves.
  const plays = from ? (await postsOf(ctx, from.siteId)).find((p) => p.id === from.id && addressKey(p.url) === addressKey(url))?.plays : undefined;
  const byline = line(input.byline, 200).replace(/^by\s+(?=\p{Lu})/iu, ""), prose = blocks.flatMap((b) => (b.t === "p" ? [b.spans.map((s) => s.text).join("")] : [])).join(" ");
  const made: StoredPage = {
    id, url, title: line(input.title, LIMITS.title) || siteOf(url), site: line(input.site, 120) || siteOf(url), ...(byline ? { byline } : {}),
    excerpt: line(prose || text, LIMITS.summary), savedAt: Date.now(), words: countWords(text), bytes: jsonBytes(body), pictures: 0,
    picturesFound: Math.max(want.length, typeof found === "number" && Number.isInteger(found) && found >= 0 ? Math.min(found, 10_000) : 0),
    ...(want.length ? { pending: true, want } : {}), ...(from ? { from } : {}), ...(plays ? { plays } : {}), ...(input.auto === true ? { auto: true } : {}), ...(input.cited === true ? { cited: true } : {}),
  };
  await willChange(ctx, `p:${id}`);
  // The new text goes in first: when it cannot be written, the old copy is still whole.
  await set(ctx, KEYS.savedBody(id), body);
  // The old copy goes, and so does one removed earlier: its pictures belong to other blocks. A copy Articles makes by itself does not
  // take the person's way back to the page they had.
  await deletePictures(ctx, id);
  if (made.auto !== true) await del(ctx, keptPageKey(id));
  let replaced = false;
  const page = await change<StoredPage>(ctx, KEYS.saved(id), (cur) => {
    replaced = !!cur;
    // How far a person has read is theirs, whatever the page has become.
    const keep = cur ? { ...(cur.progress !== undefined ? { progress: cur.progress } : {}), ...(cur.openedAt !== undefined ? { openedAt: cur.openedAt } : {}), ...(cur.finishedAt !== undefined ? { finishedAt: cur.finishedAt } : {}), ...(cur.from && !from ? { from: cur.from } : {}), ...(cur.plays && !plays ? { plays: cur.plays } : {}) } : {};
    // A page the person saved stays theirs when Articles gets a newer copy of it by itself.
    const { auto, cited, ...rest } = made;
    // One they put aside to read stays that when a note gets a newer copy of it.
    return { ...rest, ...keep, ...(auto && (!cur || cur.auto) ? { auto } : {}), ...(cited && (!cur || cur.auto || cur.cited) ? { cited } : {}) };
  });
  await markPost(ctx, from, id, true);
  return { page: page ?? made, replaced };
}

/** Keeps one picture of a page that is being saved. A number its blocks do not name, or data that is not a picture, is not kept. */
export async function putPicture(ctx: Ctx, input: { id: string; n: number; src: string }): Promise<{ kept: boolean }> {
  const page = await get<StoredPage>(ctx, KEYS.saved(input.id));
  if (!page) throw fail("not_found", GONE);
  if (!page.pending || !page.want?.includes(input.n) || !isPictureData(input.src, LIMITS.picture)) return { kept: false };
  await set(ctx, KEYS.savedPic(page.id, input.n), input.src);
  const now = await change<StoredPage>(ctx, KEYS.saved(page.id), (cur) => {
    if (!cur?.pending) return undefined;
    const sizes = { ...cur.sizes, [input.n]: input.src.length };
    return { ...cur, sizes, pictures: Object.keys(sizes).length };
  });
  return { kept: now?.sizes?.[input.n] !== undefined };
}

const FETCH_AT_ONCE = 4;
/** Left for writing what was fetched, before the worker's time is up. */
const FETCH_LAST_START = 28_000;

/**
 * Gets the pictures a page still waits for from their own addresses. The Browser can only hand over a picture its site lets it draw, and
 * most come from another address than the page. One that is too large to keep as it is waits for the view, which can make it smaller.
 */
export async function fetchMissing(ctx: Ctx, id: string): Promise<void> {
  const page = await get<StoredPage>(ctx, KEYS.saved(id));
  if (!page?.pending) return;
  const body = await get<SavedBody>(ctx, KEYS.savedBody(id));
  const missing = new Map((body?.blocks ?? []).flatMap((b) => (b.t === "img" && b.pic !== undefined && page.want?.includes(b.pic) && page.sizes?.[b.pic] === undefined && absolute(b.src) !== page.url ? [[b.pic, b.src] as const] : [])));
  const queue = [...missing];
  const work = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      if (ctx.deadlineAt !== undefined && ctx.deadlineAt - Date.now() < FETCH_LAST_START) return;
      const [n, src] = next;
      const got = await fetchPicture(ctx, src).catch(() => null);
      if (got) await putPicture(ctx, { id, n, src: got.src });
    }
  };
  await Promise.all(Array.from({ length: Math.min(FETCH_AT_ONCE, queue.length) }, work));
}

/** Does it still wait for a picture that has an address to get it from? */
export const waits = (page: StoredPage): boolean => !!page.pending && (page.want ?? []).some((n) => page.sizes?.[n] === undefined);

/** All pictures that will come have come: the ones that did not are taken out of the blocks, and the page's size is counted. */
export async function finishPage(ctx: Ctx, id: string): Promise<StoredPage> {
  const page = await get<StoredPage>(ctx, KEYS.saved(id));
  if (!page) throw fail("not_found", GONE);
  if (!page.pending) return page;
  const sizes = page.sizes ?? {};
  const body = (await get<SavedBody>(ctx, KEYS.savedBody(id))) ?? { blocks: [] };
  const blocks = body.blocks.map((b): Block => {
    if (b.t !== "img" || b.pic === undefined || sizes[b.pic] !== undefined) return b;
    const { pic: _pic, ...rest } = b;
    return rest;
  });
  await set(ctx, KEYS.savedBody(id), { blocks } satisfies SavedBody);
  // The first picture of a page is the one it is known by, unless it is a small one: a logo or a face.
  const pics = blocks.flatMap((b) => (b.t === "img" && b.pic !== undefined ? [b] : []));
  const cover = (pics.find((b) => (b.w ?? 400) >= 200 && (b.h ?? 200) >= 100) ?? pics[0])?.pic;
  const bytes = jsonBytes({ blocks }) + Object.values(sizes).reduce((a, b) => a + b, 0);
  const done = await change<StoredPage>(ctx, KEYS.saved(id), (cur) => {
    if (!cur) return undefined;
    const { pending: _pending, want: _want, cover: _cover, ...rest } = cur;
    return { ...rest, bytes, pictures: Object.keys(sizes).length, ...(cover !== undefined ? { cover } : {}) };
  });
  if (!done) throw fail("not_found", GONE);
  return done;
}

/** Saved pages, newest first, and the bytes that all of them take. */
export async function listPages(ctx: Ctx): Promise<{ pages: StoredPage[]; bytes: number }> {
  const pages = (await pageList(ctx)).sort((a, b) => b.savedAt - a.savedAt);
  return { pages, bytes: pages.reduce((sum, p) => sum + (p.bytes || 0), 0) };
}

export async function getPage(ctx: Ctx, id: string): Promise<{ page: StoredPage; body: SavedBody }> {
  const page = await get<StoredPage>(ctx, KEYS.saved(id));
  if (!page) throw fail("not_found", GONE);
  return { page, body: (await get<SavedBody>(ctx, KEYS.savedBody(id))) ?? { blocks: [] } };
}

export async function readTo(ctx: Ctx, input: { id: string; progress: number; finished?: boolean; keep?: boolean }): Promise<StoredPage> {
  if (typeof input.progress !== "number" || !Number.isFinite(input.progress)) throw fail("invalid_input", "progress is a number from 0 to 1.");
  const now = Date.now(), progress = Math.round(Math.min(1, Math.max(0, input.progress)) * 1000) / 1000;
  const page = await change<StoredPage>(ctx, KEYS.saved(input.id), (cur) => {
    if (!cur) return undefined;
    const { finishedAt, auto, ...rest } = cur;
    const end = input.finished === true ? (finishedAt ?? now) : input.finished === false ? undefined : finishedAt;
    return { ...rest, progress, openedAt: now, ...(end !== undefined ? { finishedAt: end } : {}), ...(auto && input.keep !== true ? { auto } : {}) };
  });
  if (!page) throw fail("not_found", GONE);
  return page;
}

export async function removePage(ctx: Ctx, id: string): Promise<StoredPage | null> {
  const page = await get<StoredPage>(ctx, KEYS.saved(id));
  if (!page) return null;
  await set(ctx, keptPageKey(id), { it: page, keptAt: Date.now() } satisfies Kept<StoredPage>);
  await del(ctx, KEYS.saved(id));
  await markPost(ctx, page.from, id, false);
  return page;
}

export async function restorePage(ctx: Ctx, id: string): Promise<StoredPage> {
  const there = await get<StoredPage>(ctx, KEYS.saved(id));
  const kept = await get<Kept<StoredPage>>(ctx, keptPageKey(id));
  if (there?.auto && kept) {
    // Articles has made a copy by itself since. It becomes the person's page again, with the place they were at.
    const { savedAt, progress, openedAt, finishedAt } = kept.it;
    const back = await change<StoredPage>(ctx, KEYS.saved(id), (cur) => {
      if (!cur) return undefined;
      const { auto: _auto, ...rest } = cur;
      return { ...rest, savedAt, ...(progress !== undefined ? { progress } : {}), ...(openedAt !== undefined ? { openedAt } : {}), ...(finishedAt !== undefined ? { finishedAt } : {}) };
    });
    if (back) { await del(ctx, keptPageKey(id)); return back; }
  }
  if (there) return there; // put back already, or saved again since
  if (!kept || Date.now() - kept.keptAt > KEPT_DAYS * 86_400_000) throw fail("not_found", `This page was removed more than ${KEPT_DAYS} days ago, so it cannot be put back.`);
  if ((await pageList(ctx)).length >= LIMITS.savedPages) throw fail("conflict", `You have ${LIMITS.savedPages} saved pages, which is the most Articles can keep. Remove one first.`);
  await willChange(ctx, `p:${id}`);
  await set(ctx, KEYS.saved(id), kept.it);
  await del(ctx, keptPageKey(id));
  await markPost(ctx, kept.it.from, id, true);
  return kept.it;
}

/** Lets go of copies that Articles made by itself: the ones of a site, or the ones past their days. Nobody saved them, so nothing is kept to put back. */
export async function dropAuto(ctx: Ctx, siteId?: string, now = Date.now()): Promise<number> {
  const gone = (await pageList(ctx)).filter((p) => p.auto && (siteId !== undefined ? p.from?.siteId === siteId : now - p.savedAt > LIMITS.autoDays * 86_400_000));
  for (const p of gone) {
    await deletePictures(ctx, p.id);
    await del(ctx, KEYS.savedBody(p.id));
    await del(ctx, KEYS.saved(p.id));
    // A page the person removed before it was made has no text to come back to any more.
    await del(ctx, keptPageKey(p.id));
    await markPost(ctx, p.from, p.id, false);
  }
  return gone.length;
}
