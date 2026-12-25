// A copy for Read later, and "Follow this site": the Browser's way into the Articles app (docs/design/articles.md), which is
// optional. Copies are made only while Articles is installed and turned on here, learned from the same list of actions every app
// can read (`mini.actions.list`), and only on an ordinary web page. Without it "Follow this site" is the Browser's own: a watch for new
// posts (docs/design/new-posts.md), whose form opens filled in. Nothing leaves the Browser then.
//
// This is a place the Browser sends tab data out (docs/design/cross-app-flow.md), so it follows the rule of every other exit: a
// private tab is refused before anything of it is read, and a page that changed while it was being read is not handed over. The page
// is read as the person sees it, on this device, with the Browser's own reader; nothing of it is fetched again. Following only opens
// Articles with the address filled in: the person decides there.
import { computed, effect, signal } from "@preact/signals";
import { isVisible, mini } from "./mini";
import { evalIn, pages } from "./pages";
import { tabs } from "./state";
import { quietToast } from "./live";
import { capturePageActionSource, isCurrentPageActionSource, pageActionChanged, type PageActionSource } from "./integrations";
import { type Article, TYPESET_FETCH_SCRIPT, extractFromHtml, figuresScript, figuresWanted, readFigures, withFigures } from "./core/reader";
import { articleBlocks } from "./core/articleBlocks";
import { FEED_LINKS_SCRIPT, likelyHasFeed, siteFeed } from "./core/articleFeed";
import { urlLooksSecret } from "./core/share";
import { hostOf, isWebUrl } from "./core/url";
import { NEW_POSTS } from "./watch/posts/words";
import { askWatch, canWatch, watchesOf } from "./watchPages";

export const ARTICLES_APP = "dev.mini.articles";
export const FOLLOW_SITE_LABEL = "Follow this site";
const PUT = "articles.saved.put.v1", PICTURE = "articles.saved.picture.v1", DONE = "articles.saved.done.v1", FIND = "articles.site.find.v1";

const PRIVATE = "Private pages are not shared with other apps.";

// ---------------------------------------------------------------- is Articles here?

interface ArticlesHere { workspace?: string; save: boolean; follow: boolean }
const NOT_HERE: ArticlesHere = { save: false, follow: false };
const here = signal<ArticlesHere>(NOT_HERE);
/** How long an answer is reused when a menu opens, and when the Browser comes back into view (the person may have been in the Library). */
const FRESH_MS = 30_000, RETURN_MS = 5_000;
let asked: { at: number; workspace?: string } | undefined;

const workspaceNow = (): string | undefined => mini.context?.workspace;

/** What the list of actions says about Articles. Its apps are the enabled ones that apply in this workspace, so absent and off look the same. */
export function articlesIn(actions: unknown): { save: boolean; follow: boolean } {
  const ids = new Set<unknown>();
  if (Array.isArray(actions)) for (const a of actions) if (a && typeof a === "object" && (a as { appId?: unknown }).appId === ARTICLES_APP) ids.add((a as { id?: unknown }).id);
  return { save: ids.has(PUT) && ids.has(PICTURE) && ids.has(DONE), follow: ids.has(FIND) };
}

/** Look for Articles, unless the last look is younger than `maxAge`. Never throws. */
export async function lookForArticles(maxAge = FRESH_MS): Promise<void> {
  const workspace = workspaceNow();
  if (asked && asked.workspace === workspace && Date.now() - asked.at < maxAge) return;
  const mine = { at: Date.now(), workspace };
  asked = mine;
  try {
    const found = articlesIn(await mini.actions.list({ apps: [ARTICLES_APP] }));
    if (mine === asked) here.value = { workspace, ...found };
  } catch { if (mine === asked) asked = undefined; /* no list: the rows stay as they were, and the next menu asks again */ }
}

/** Know about Articles before a menu opens: a moment after start, on a workspace change, and when the Browser comes back into view. */
export function startArticles(): void {
  mini.on("context", () => { void lookForArticles(); });
  mini.on("visibility", (visible: boolean) => { if (visible) void lookForArticles(RETURN_MS); });
  setTimeout(() => { if (isVisible()) void lookForArticles(); }, 3000);
  watchFront();
}

/** How long the page in front must have been there, loaded, before its feed is looked for: not while the person is passing through. */
const REST_MS = 1200;
/**
 * The top bar's menu is drawn by the shell from what it was last told, so "Follow this site" has to be known before it opens. With
 * Articles on, and only then, the page the person stays on is asked once for the feed its head names.
 */
export function watchFront(): () => void {
  const front = computed(() => {
    const id = tabs.value.activeId, tab = tabs.value.tabs.find((t) => t.id === id), page = id ? pages.value[id] : undefined;
    return id && here.value.follow && tab && !tab.private && !tab.agent && page?.wvId && !page.loading ? `${id} ${page.loadCompletion ?? 0} ${tab.url}` : null;
  });
  return effect(() => {
    const at = front.value;
    if (!at) return;
    const t = setTimeout(() => { if (front.peek() === at && isVisible()) void articleMenuOpened(at.slice(0, at.indexOf(" "))); }, REST_MS);
    return () => clearTimeout(t);
  });
}

// ---------------------------------------------------------------- the row

type RowTab = { id: string; url: string; title?: string; private?: boolean };

/** The feed the page in front named, kept for the page it was read from. */
const named = signal<{ source: PageActionSource; feed: string | null } | null>(null);
const namedBy = (tabId: string) => {
  const n = named.value;
  return n && n.source.tabId === tabId && isCurrentPageActionSource(n.source) ? n : null;
};

/** Is it known what this workspace has, and may this tab's page be followed? Never a private tab, or a page that is not on the web. */
const mayGo = (tab: RowTab | null | undefined): tab is RowTab => !!tab && !tab.private && isWebUrl(tab.url) && here.value.workspace === workspaceNow();

/** Does a tab's menu offer to follow its site? */
export function canFollow(tab: RowTab | null | undefined): boolean {
  if (!mayGo(tab)) return false;
  // Without Articles no page is asked for its feed, so the address alone says whether there may be posts.
  if (!here.value.follow) return likelyHasFeed(tab.url) && canWatch({ ...tab, title: tab.title ?? "" });
  // Compared by address only: a menu is drawn from this, and must not be drawn again on every page event. `followSite` checks fully.
  const n = named.value;
  return likelyHasFeed(tab.url) || (!!n?.feed && n.source.tabId === tab.id && n.source.url === tab.url);
}

async function readFeed(source: PageActionSource): Promise<string | null> {
  const feed = siteFeed(await evalIn<unknown>(source.tabId, FEED_LINKS_SCRIPT).catch(() => null));
  if (isCurrentPageActionSource(source)) named.value = { source, feed };
  return feed;
}

/** A page's menu opened: look for Articles, and for the feed this page names. Without Articles no page is asked. */
export async function articleMenuOpened(tabId: string): Promise<void> {
  const tab = tabs.peek().tabs.find((t) => t.id === tabId);
  if (!tab || tab.private || !isWebUrl(tab.url)) return;
  await lookForArticles();
  const source = capturePageActionSource(tabId);
  if (!here.peek().follow || !source || source.private || source.loading || namedBy(tabId)) return;
  await readFeed(source);
}

// ---------------------------------------------------------------- the two actions

const openArticles = (params: { page: string } | { add: string }) => mini.ui.openView({ app: ARTICLES_APP, view: "main", slot: "pane", params });

/** The checks following starts with. Undefined: refused, and the person was told why. */
function start(tabId: string, captured: PageActionSource | undefined): { tab: { url: string; title: string }; source: PageActionSource } | undefined {
  const tab = tabs.value.tabs.find((t) => t.id === tabId);
  if (!tab) return undefined;
  if (tab.private) { quietToast(PRIVATE); return undefined; }
  if (!isWebUrl(tab.url)) { quietToast("Only pages on the web can be sent to Articles."); return undefined; }
  const source = captured ?? capturePageActionSource(tabId);
  if (!source || source.tabId !== tabId || !isCurrentPageActionSource(source)) { quietToast(pageActionChanged); return undefined; }
  if (source.loading) { quietToast("Wait for this page to finish loading, then try again."); return undefined; }
  return { tab: { url: tab.url, title: tab.title }, source };
}

const samePage = (a: string, b: string) => a.split("#")[0] === b.split("#")[0];
/** Fewer words than this is a sign-in form or a menu, not something to read. */
const WORDS_MIN = 40;

/** The article of the page in front, as Reader has it: no menus, no footers. A string says why there is none. */
export async function readArticle(tabId: string, source: PageActionSource): Promise<{ article: Article; url: string } | "changed" | "unread" | "empty"> {
  const read = await evalIn<{ url?: unknown; html?: unknown } | null>(tabId, TYPESET_FETCH_SCRIPT).catch(() => null);
  if (!isCurrentPageActionSource(source)) return "changed";
  if (typeof read?.html !== "string" || !read.html || typeof read.url !== "string") return "unread";
  if (!samePage(read.url, source.url)) return "changed";
  const article = extractFromHtml(read.html, { typeset: true, tables: true, links: read.url });
  return article.words < WORDS_MIN ? "empty" : { article, url: read.url };
}

/** The same, with its pictures, ready to be kept. A string says why it could not be read. */
async function readPage(tabId: string, source: PageActionSource) {
  const read = await readArticle(tabId, source);
  if (read === "changed") return pageActionChanged;
  if (read === "unread") return "Browser couldn’t read this page, so it wasn’t saved. Try again after it loads.";
  if (read === "empty") return "There is nothing to read on this page, so it wasn’t saved.";
  const { article } = read;
  const want = figuresWanted(article);
  // As in Reader: the pictures are drawn from the ones the page already shows. One it will not give up keeps its address and caption.
  const drawn = want.length ? readFigures(await evalIn<unknown>(tabId, figuresScript(want)).catch(() => null), new Set(want.map((w) => w.i))) : new Map<number, string>();
  // The page may have changed while its pictures were drawn: then nothing of it is handed over.
  if (!isCurrentPageActionSource(source)) return pageActionChanged;
  return { article, saved: articleBlocks(withFigures(article, drawn), read.url) };
}

/**
 * Read later (readLater.ts) keeps a page's address. With Articles on, the same press also keeps the page itself, as the person sees it:
 * its text and pictures open without a connection. Resolves once the page is read and its text is kept, when its tab may close; the
 * pictures follow by themselves. Null: there is no copy, and the address alone is on the list, as without Articles.
 */
export async function keepCopy(tabId: string): Promise<{ cut: boolean; pictures: Promise<void> } | null> {
  await lookForArticles();
  const tab = tabs.peek().tabs.find((t) => t.id === tabId);
  if (!mayGo(tab) || !here.peek().save) return null;
  const source = capturePageActionSource(tabId);
  if (!source || source.private || source.loading) return null;
  try {
    const read = await readPage(tabId, source);
    if (typeof read === "string") return null;
    const { article, saved } = read;
    const { page } = await mini.call<{ page: { id: string } }>(PUT, {
      url: tab.url, title: (article.title || tab.title || tab.url).slice(0, 300), site: (article.siteName || hostOf(tab.url)).slice(0, 200),
      ...(article.byline ? { byline: article.byline.slice(0, 200) } : {}), blocks: saved.blocks, picturesFound: saved.picturesFound,
    });
    const rest = async () => {
      // A picture that does not go through is fetched by Articles, or leaves its place and its caption; the others still go.
      for (const { n, src } of saved.pictures) await mini.call(PICTURE, { id: page.id, n, src }).catch(() => undefined);
      await mini.call(DONE, { id: page.id, fetch: true }).catch(() => undefined);
    };
    return { cut: saved.cut, pictures: rest() };
  } catch { return null; }
}

/** The page's address for Articles to look for a feed at: without its fragment, and without a query that looks like it holds a key. */
function siteAddress(url: string): string {
  try {
    const u = new URL(url);
    return urlLooksSecret(url) ? `${u.protocol}//${u.host}${u.pathname}` : url.replace(/#.*$/, "");
  } catch { return url; }
}

/** Open Articles' Add with this site filled in, or without Articles the watch form with new posts. Nothing is followed here. */
export async function followSite(tabId: string, captured?: PageActionSource): Promise<void> {
  const begun = start(tabId, captured);
  if (!begun) return;
  await lookForArticles();
  if (!here.peek().follow) {
    const { url, title } = begun.tab, have = watchesOf(url).find((w) => w.rule.kind === "posts");
    askWatch({ url, title, tabId, ...(have ? { watch: have } : { ask: NEW_POSTS }) });
    return;
  }
  try {
    const known = namedBy(tabId);
    const feed = known ? known.feed : await readFeed(begun.source);
    if (!isCurrentPageActionSource(begun.source)) { quietToast(pageActionChanged); return; }
    openArticles({ add: feed ?? siteAddress(begun.tab.url) });
  } catch (e) { quietToast((e as Error).message); }
}
