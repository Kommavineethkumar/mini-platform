// Articles without its window: following sites, looking for their new posts, and pages saved to read later. The view, Mini's launcher,
// the widget, the hourly check and the Browser's "Save to read later" all go through these actions; storage is `storage.kv` (core/store.ts).
//
// Who may call (`allowed`): the person, Articles' own code, and for finding, following and saving also the Browser, which offers them on
// the page in front of you. Notes may read what they saved and highlighted (`allowedKept`, core/kept.ts), and Recipes a little of it once
// the person turned that on (`allowedRecipes`, core/recipes.ts). Links between items may ask what a saved page is called, for the person.
// No agent, inside Mini or outside it, may use or read any of this yet: what a person reads is theirs, and whether an agent may see it is a question for them.
import { isNotesActor, keptLimit, parseKeptItemInput, parseKeptSubject, type KeptActions, type KeptItemActions } from "@mini/sdk/kept";
import { linkedItems, type LinkedItem, mineKey } from "@mini/sdk/linked";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import type { LauncherAnswer, WidgetData } from "@mini/types";
import { LINKS_APP } from "@mini/types/linkedItem";
import { isNew } from "./core/cadence";
import { addWord, removeWord, shownPost, wordsSeen } from "./core/chosenStore";
import { fetchPage, fetchPicture } from "./core/fetchPage";
import { findFeeds } from "./core/find";
import { addHighlight, changeHighlight, markedArticles, removeHighlight, restoreHighlight, sweepHighlights } from "./core/keptHighlights";
import { checkQuotes, keepCopy, listCopies, quotedPage, quotedPages } from "./core/copies";
import { askedOf, keptAbout, keptItem, keptList } from "./core/kept";
import { fail } from "./core/net";
import { askerOf, markedLately, mayAsk, recipesReadSaved, unread, type MarkedList, type UnreadList } from "./core/recipes";
import { refresh } from "./core/refresh";
import { dropAuto, fetchMissing, waits, finishPage, getPage, putPage, putPicture, listPages, readTo, removePage, restorePage } from "./core/saved";
import { catchUp, getReady, search } from "./core/search";
import { keptLines, writeLine } from "./core/short";
import { follow, restoreSite, syncSchedule, unfollow, updateSite } from "./core/sites";
import { change, chosenNow, eachPosts, followedBy, FRESH, get, postsOf, publicPage, publicSite, siteList, sweep, syncFresh, type FreshSite, type StoredPage, type StoredPost } from "./core/store";
import { ARTICLES_APP, BROWSER_APP, KEYS, LIMITS, type Actions, type Post, type PostBody, type SavedPage } from "./core/types";
import { newWidget } from "./core/widgets";
import { findScreen, foundPages, LAUNCHER_ROWS, newScreen, savedScreen } from "./launcherScreen";
import { undoFollow, undoHighlight, undoRemove, undoUnfollow, undoWord, undoWordGone } from "./undo";

type All = { [K in keyof Actions]: Actions[K] } & KeptActions<"articles"> & KeptItemActions<"articles"> & {
  "articles.widget.new.v1": { input: { limit?: number }; output: WidgetData };
  "articles.launcher.new.v1": { input: Record<string, never>; output: LauncherAnswer };
  "articles.launcher.saved.v1": { input: { query?: string }; output: LauncherAnswer };
  "articles.launcher.find.v1": { input: { query?: string }; output: LauncherAnswer };
  "articles.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number }; output: { items: LinkedItem[] } };
  "articles.recipes.allowed.v1": { input: Record<string, never>; output: { on: boolean } };
  "articles.recipes.unread.v1": { input: { limit?: number; startedBy?: string }; output: UnreadList };
  "articles.recipes.highlights.v1": { input: { days?: number; startedBy?: string }; output: MarkedList };
};

export const NO_AGENTS = "Only you can use Articles. Agents cannot read or change it yet.";
export const NOT_THIS_APP = "Only you can use Articles. Other apps cannot read or change it.";

/** Refuses every caller but the person and Articles itself, and with `browser` the Browser. */
function allowed(ctx: WorkerCtx, browser = false): void {
  const a = ctx.actor;
  if (a.kind === "user" || a.kind === "system") return;
  if (a.kind !== "app") throw fail("forbidden", NO_AGENTS);
  if (a.appId !== ARTICLES_APP && !(browser && a.appId === BROWSER_APP)) throw fail("forbidden", NOT_THIS_APP);
}
/** The same callers, and Notes acting for the person with no agent run behind it. */
function allowedKept(ctx: WorkerCtx): void {
  if (!isNotesActor(ctx.actor as { kind?: string; appId?: string }, ctx.task)) allowed(ctx);
}
/** The same callers, and Mini's own links between items, which ask for the person with no agent run behind them. */
function allowedLinks(ctx: WorkerCtx): void {
  if (ctx.task || ctx.actor.kind !== "app" || ctx.actor.appId !== LINKS_APP) allowed(ctx);
}
/** The person, and Recipes for a run the person started, once they turned that on (core/recipes.ts). Before anything is read. */
function allowedRecipes(ctx: WorkerCtx, input: unknown): void {
  const no = mayAsk(ctx, input);
  if (no === "other") throw fail("forbidden", ctx.actor.kind === "app" && !ctx.task ? NOT_THIS_APP : NO_AGENTS);
  if (no) throw Object.assign(fail(no.code, no.message), { detail: { reason: no.reason } });
}
const isBrowser = (ctx: WorkerCtx): boolean => ctx.actor.kind === "app" && ctx.actor.appId === BROWSER_APP;

/** An id as Articles makes them. Anything else is no id of ours, and must not reach a storage key. */
function idOf(v: unknown, what = "id"): string {
  if (typeof v !== "string" || !/^[a-z0-9]{1,40}$/.test(v)) throw fail("invalid_input", `${what} is missing or is not one Articles made.`);
  return v;
}

/** Housekeeping that must never spoil what the person asked for. */
async function quietly(ctx: WorkerCtx, what: string, run: () => Promise<unknown>): Promise<void> {
  try { await run(); } catch (e) { ctx.log(what, String((e as Error)?.message ?? e)); }
}

/** What was just kept or changed can be searched at once. What does not get done in time is marked, and done later. */
const searchable = (ctx: WorkerCtx, ms: number): Promise<void> => quietly(ctx, "words", () => catchUp(ctx, Date.now() + ms));
/** One call looks for so long; the next one goes on. Short, so that opening an article never waits for a search. */
const SEARCH_MS = 180, READY_MS = 250;
/** Mini's launcher waits for a screen for 10 seconds. This much is only needed before the words of all pages are kept. */
const LAUNCHER_MS = 2500;
/** Notes gives an app 2.5 seconds, and shows this many of what it finds. */
const NOTES_MS = 1200, NOTES_ROWS = 50;

const following = async (ctx: WorkerCtx): Promise<boolean> => (await siteList(ctx)).length > 0;
/** The widget as it is now, where it is on screen. */
const pushWidget = (ctx: WorkerCtx): Promise<void> => quietly(ctx, "widget not updated", async () => {
  if (ctx.widgets) await ctx.widgets.update("new", newWidget((await get<Record<string, FreshSite>>(ctx, FRESH)) ?? {}, await following(ctx)));
});

/** The saved pages a search finds, best first, with the line where the words stand. Mini's launcher asks once and waits. */
async function searchSaved(ctx: WorkerCtx, query: string, ms = LAUNCHER_MS, shown = LAUNCHER_ROWS): Promise<{ page: SavedPage; line?: string }[]> {
  const { found } = await search(ctx, { query }, { until: Date.now() + ms, pages: true, shown });
  const values = found.length ? (await ctx.cap<{ values?: Record<string, StoredPage> }>("storage.kv", "getMany", { keys: found.map((f) => KEYS.saved(f.id)) }))?.values ?? {} : {};
  return found.flatMap((f) => { const page = values[KEYS.saved(f.id)]; return page ? [{ page: publicPage(page), ...(f.line ? { line: f.line } : {}) }] : []; });
}

/** Everything under New now, newest first, with the posts in `keep` though they were read; and what the person's words kept out of it. */
async function newPosts(ctx: WorkerCtx, siteIds: string[], keep: ReadonlySet<string> = new Set()): Promise<{ posts: Post[]; left: Post[] }> {
  const now = Date.now(), posts: Post[] = [], left: Post[] = [], chosen = await chosenNow(ctx);
  await eachPosts(ctx, siteIds, (_id, list) => {
    for (const p of list) {
      const post = shownPost(p, chosen, now);
      if (post.left) left.push(post);
      else if (isNew(p, now) || (keep.has(p.id) && p.readAt !== undefined)) posts.push(post);
    }
  });
  const newest = (a: Post, b: Post) => b.at - a.at;
  return { posts: posts.sort(newest), left: left.sort(newest).slice(0, LIMITS.left) };
}

export default defineWorker<All>({
  async "articles.site.find.v1"(input, ctx) {
    allowed(ctx, true);
    const { feeds, note, closed } = await findFeeds(ctx, String(input?.url ?? ""), followedBy(await siteList(ctx)));
    return { feeds, ...(note ? { note } : {}), ...(closed ? { closed } : {}) };
  },

  async "articles.site.follow.v1"(input, ctx) {
    allowed(ctx, true);
    const { site, made } = await follow(ctx, input);
    if (made) { await pushWidget(ctx); await searchable(ctx, 500); }
    return { site: publicSite(site), ...(made ? { undo: undoFollow(site) } : {}) };
  },

  async "articles.site.unfollow.v1"(input, ctx) {
    allowed(ctx);
    const site = await unfollow(ctx, idOf(input?.id));
    if (!site) return { removed: false };
    await quietly(ctx, "copies", () => dropAuto(ctx, site.id));
    await quietly(ctx, "sweep", () => sweep(ctx));
    await pushWidget(ctx);
    return { removed: true, undo: undoUnfollow(site) };
  },

  async "articles.site.restore.v1"(input, ctx) {
    allowed(ctx);
    const site = await restoreSite(ctx, idOf(input?.id));
    await pushWidget(ctx);
    await searchable(ctx, 500);
    return { site: publicSite(site) };
  },

  async "articles.site.update.v1"(input, ctx) {
    allowed(ctx);
    const site = await updateSite(ctx, { ...input, id: idOf(input?.id) });
    if (input.offline === false) await quietly(ctx, "copies", () => dropAuto(ctx, site.id));
    return { site: publicSite(site) };
  },

  async "articles.refresh.v1"(input, ctx) {
    allowed(ctx);
    const out = await refresh(ctx, { ...(input?.id !== undefined ? { id: idOf(input.id) } : {}), force: input?.force === true });
    if (out.added) await pushWidget(ctx);
    await searchable(ctx, 3000);
    if (input?.id === undefined) {
      // A check with nobody waiting for it is the time to tidy up, and to put back an hourly check that is not there.
      await quietly(ctx, "sweep", () => sweep(ctx));
      await quietly(ctx, "highlights", () => sweepHighlights(ctx));
      await quietly(ctx, "copies", () => dropAuto(ctx));
      if (input?.force !== true) await quietly(ctx, "words", () => getReady(ctx, Date.now() + 800));
      await quietly(ctx, "schedule", async () => syncSchedule(ctx, await following(ctx)));
    }
    return out;
  },

  async "articles.sites.list.v1"(_input, ctx) {
    allowed(ctx);
    const by = (s: { title: string }) => s.title.toLowerCase();
    return { sites: (await siteList(ctx)).sort((a, b) => (by(a) < by(b) ? -1 : by(a) > by(b) ? 1 : 0)).map(publicSite) };
  },

  async "articles.posts.list.v1"(input, ctx) {
    allowed(ctx);
    if (input?.scope === "site") {
      const chosen = await chosenNow(ctx);
      return { posts: (await postsOf(ctx, idOf(input.siteId, "siteId"))).map((p) => shownPost(p, chosen)) };
    }
    if (input?.scope !== "new") throw fail("invalid_input", "scope is new or site.");
    const keep = new Set(Array.isArray(input.keep) ? input.keep.filter((k): k is string => typeof k === "string").slice(0, 5000) : []);
    return newPosts(ctx, (await siteList(ctx)).map((s) => s.id), keep);
  },

  async "articles.words.list.v1"(_input, ctx) {
    allowed(ctx);
    return { words: await wordsSeen(ctx) };
  },

  async "articles.words.add.v1"(input, ctx) {
    allowed(ctx);
    const { word, had, sites } = await addWord(ctx, { kind: input?.kind, text: input?.text, ...(input?.siteId !== undefined ? { siteId: idOf(input.siteId, "siteId") } : {}) });
    if (had) return { word, had };
    await syncFresh(ctx, sites);
    await pushWidget(ctx);
    return { word, undo: undoWord(word) };
  },

  async "articles.words.remove.v1"(input, ctx) {
    allowed(ctx);
    const gone = await removeWord(ctx, idOf(input?.id));
    if (!gone) return { removed: false };
    await syncFresh(ctx, gone.sites);
    await pushWidget(ctx);
    return { removed: true, undo: undoWordGone(gone.word) };
  },

  async "articles.post.get.v1"(input, ctx) {
    allowed(ctx);
    const siteId = idOf(input?.siteId, "siteId"), id = idOf(input?.id);
    const post = (await postsOf(ctx, siteId)).find((p) => p.id === id);
    if (!post) throw fail("not_found", "This post is no longer kept. You can still find it on its site.");
    return { post: shownPost(post, await chosenNow(ctx)), body: await get<PostBody>(ctx, KEYS.body(siteId, id)) };
  },

  async "articles.posts.mark.v1"(input, ctx) {
    allowed(ctx);
    if (!Array.isArray(input?.items) || typeof input.read !== "boolean") throw fail("invalid_input", "items is a list of posts, and read is true or false.");
    const bySite = new Map<string, Set<string>>();
    for (const it of input.items.slice(0, 30_000)) {
      const siteId = idOf(it?.siteId, "siteId"), id = idOf(it?.id);
      const ids = bySite.get(siteId);
      if (ids) ids.add(id); else bySite.set(siteId, new Set([id]));
    }
    const now = Date.now();
    let changed = 0;
    for (const [siteId, ids] of bySite) {
      let here = 0;
      await change<StoredPost[]>(ctx, KEYS.posts(siteId), (cur) => {
        here = 0;
        const next = (cur ?? []).map((p) => {
          if (!ids.has(p.id) || (p.readAt !== undefined) === input.read) return p;
          here++;
          const { readAt: _readAt, ...rest } = p;
          return input.read ? { ...rest, readAt: now } : rest;
        });
        return here ? next : undefined;
      });
      changed += here;
    }
    if (changed) {
      await syncFresh(ctx, [...bySite.keys()]);
      await pushWidget(ctx);
    }
    return { changed };
  },

  async "articles.lines.list.v1"(input, ctx) {
    allowed(ctx);
    if (!Array.isArray(input?.items)) throw fail("invalid_input", "items is a list of posts.");
    return { lines: await keptLines(ctx, input.items.slice(0, 1000).map((it) => ({ siteId: idOf(it?.siteId, "siteId"), id: idOf(it?.id) }))) };
  },

  async "articles.line.write.v1"(input, ctx) {
    allowed(ctx);
    return writeLine(ctx, idOf(input?.siteId, "siteId"), idOf(input?.id));
  },

  async "articles.page.fetch.v1"(input, ctx) {
    allowed(ctx);
    return fetchPage(ctx, String(input?.url ?? ""));
  },

  async "articles.picture.fetch.v1"(input, ctx) {
    allowed(ctx);
    return fetchPicture(ctx, String(input?.url ?? ""));
  },

  async "articles.saved.put.v1"(input, ctx) {
    allowed(ctx, true);
    // The Browser saves the page in front of the person; which post that is a copy of is for Articles to say.
    const { fromPost, auto, ...page } = input;
    const put = await putPage(ctx, { ...page, ...(isBrowser(ctx) ? {} : { ...(fromPost ? { fromPost } : {}), ...(auto ? { auto } : {}) }) });
    await searchable(ctx, 500);
    return { page: publicPage(put.page), replaced: put.replaced };
  },

  async "articles.saved.picture.v1"(input, ctx) {
    allowed(ctx, true);
    return putPicture(ctx, { id: idOf(input?.id), n: input.n, src: input.src });
  },

  async "articles.saved.done.v1"(input, ctx) {
    allowed(ctx, true);
    const id = idOf(input?.id);
    if (input.fetch === true) {
      await fetchMissing(ctx, id);
      const { page } = await getPage(ctx, id);
      if (waits(page)) return { page: publicPage(page) };
    }
    return { page: publicPage(await finishPage(ctx, id)) };
  },

  async "articles.copies.list.v1"(input, ctx) {
    allowedKept(ctx);
    return { copies: await listCopies(ctx, quotedPages(input?.pages)) };
  },

  async "articles.copies.keep.v1"(input, ctx) {
    allowedKept(ctx);
    const kept = await keepCopy(ctx, quotedPage(input), input.newer === true);
    if (kept.copy) await searchable(ctx, 500);
    return kept;
  },

  async "articles.copies.check.v1"(input, ctx) {
    allowedKept(ctx);
    return checkQuotes(ctx, quotedPage(input));
  },

  async "articles.saved.list.v1"(_input, ctx) {
    allowed(ctx);
    const { pages, bytes } = await listPages(ctx);
    return { pages: pages.map(publicPage), bytes };
  },

  async "articles.saved.get.v1"(input, ctx) {
    allowed(ctx);
    const { page, body } = await getPage(ctx, idOf(input?.id));
    return { page: publicPage(page), body };
  },

  async "articles.saved.progress.v1"(input, ctx) {
    allowed(ctx);
    return { page: publicPage(await readTo(ctx, { ...input, id: idOf(input?.id) })) };
  },

  async "articles.saved.remove.v1"(input, ctx) {
    allowed(ctx);
    const page = await removePage(ctx, idOf(input?.id));
    if (!page) return { removed: false };
    await quietly(ctx, "sweep", () => sweep(ctx));
    return { removed: true, undo: undoRemove(page) };
  },

  async "articles.saved.restore.v1"(input, ctx) {
    allowed(ctx);
    const page = await restorePage(ctx, idOf(input?.id));
    await searchable(ctx, 500);
    return { page: publicPage(page) };
  },

  async "articles.search.v1"(input, ctx) {
    allowed(ctx);
    return search(ctx, input ?? { query: "" }, { until: Date.now() + SEARCH_MS });
  },

  async "articles.search.ready.v1"(_input, ctx) {
    allowed(ctx);
    return { left: !(await getReady(ctx, Date.now() + READY_MS)) };
  },

  async "articles.highlights.list.v1"(_input, ctx) {
    allowed(ctx);
    return { articles: await markedArticles(ctx) };
  },

  async "articles.highlight.add.v1"(input, ctx) {
    allowed(ctx);
    const { fromPost, ...rest } = input ?? {};
    return addHighlight(ctx, { ...rest, ...(fromPost ? { fromPost: { siteId: idOf(fromPost.siteId, "siteId"), id: idOf(fromPost.id) } } : {}) });
  },

  async "articles.highlight.update.v1"(input, ctx) {
    allowed(ctx);
    return { article: await changeHighlight(ctx, { ...input, article: idOf(input?.article, "article"), id: idOf(input?.id) }) };
  },

  async "articles.highlight.remove.v1"(input, ctx) {
    allowed(ctx);
    const article = idOf(input?.article, "article"), id = idOf(input?.id);
    const gone = await removeHighlight(ctx, article, id);
    return gone ? { removed: true, article: gone.article, undo: undoHighlight(article, id, gone.text) } : { removed: false };
  },

  async "articles.highlight.restore.v1"(input, ctx) {
    allowed(ctx);
    return { article: await restoreHighlight(ctx, idOf(input?.article, "article"), idOf(input?.id)) };
  },

  async "articles.kept.list.v1"(input, ctx) {
    allowedKept(ctx);
    const asked = askedOf(input), [{ pages }, marked] = await Promise.all([listPages(ctx), markedArticles(ctx)]);
    const found = asked.words.length && (!asked.source || asked.source === "articles") ? await searchSaved(ctx, asked.query, NOTES_MS, NOTES_ROWS) : [];
    return keptList(asked, pages.map(publicPage), marked, new Map(found.map((f) => [f.page.id, f.line])));
  },

  async "articles.kept.about.v1"(input, ctx) {
    allowedKept(ctx);
    const subject = parseKeptSubject(input?.subject), limit = keptLimit(input?.limit, 50, 10);
    if (subject?.kind !== "page") return { sections: [] };
    const [{ pages }, marked] = await Promise.all([listPages(ctx), markedArticles(ctx)]);
    return keptAbout(subject, limit, pages.map(publicPage), marked);
  },

  async "articles.kept.item.v1"(input, ctx) {
    allowedKept(ctx);
    const asked = parseKeptItemInput(input);
    if (!asked) return { item: null };
    const [pages, marked] = await Promise.all([asked.source === "articles" ? listPages(ctx).then((l) => l.pages.map(publicPage)) : [], asked.source === "highlights" ? markedArticles(ctx) : []]);
    return keptItem(asked, pages, marked);
  },

  // What a saved page is called, for the person's links from other apps (developer/linked-items.md). An agent is refused, as everywhere here.
  async "articles.linked.items.v1"(input, ctx) {
    allowedLinks(ctx);
    return linkedItems(input, (await listPages(ctx)).pages.filter((p) => !p.auto).map((p) => ({ key: mineKey(p.id), title: p.title, kind: "Article", detail: p.site })));
  },

  async "articles.recipes.allowed.v1"(_input, ctx) {
    if (askerOf(ctx) !== "recipes") allowedRecipes(ctx, undefined);
    return { on: recipesReadSaved(ctx.settings) };
  },

  async "articles.recipes.unread.v1"(input, ctx) {
    allowedRecipes(ctx, input);
    return unread((await listPages(ctx)).pages, input);
  },

  async "articles.recipes.highlights.v1"(input, ctx) {
    allowedRecipes(ctx, input);
    return markedLately(await markedArticles(ctx), input, Date.now());
  },

  async "articles.widget.new.v1"(input, ctx) {
    allowed(ctx);
    const fresh = (await get<Record<string, FreshSite>>(ctx, FRESH)) ?? {};
    const any = Object.keys(fresh).length > 0 || ((await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix: "site:" }))?.keys ?? []).length > 0;
    return newWidget(fresh, any, input?.limit);
  },

  async "articles.launcher.new.v1"(_input, ctx) {
    allowed(ctx);
    const sites = await siteList(ctx);
    return newScreen(sites, (await newPosts(ctx, sites.map((s) => s.id))).posts);
  },

  async "articles.launcher.saved.v1"(input, ctx) {
    allowed(ctx);
    const query = typeof input?.query === "string" ? input.query : "";
    return query.trim() ? foundPages(await searchSaved(ctx, query), query) : savedScreen((await listPages(ctx)).pages.filter((p) => !p.auto));
  },

  // For the launcher's search, asked as the person types: by name alone. The words inside a page are for "Search saved pages".
  async "articles.launcher.find.v1"(input, ctx) {
    allowed(ctx);
    const [sites, { pages }] = await Promise.all([siteList(ctx), listPages(ctx)]);
    return findScreen(sites, pages.filter((p) => !p.auto), typeof input?.query === "string" ? input.query : "");
  },
});
