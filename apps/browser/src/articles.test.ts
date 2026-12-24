// The Browser's way into Articles: when its rows show, what is handed over and in what order, and what is refused.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { TYPESET_FETCH_SCRIPT } from "./core/reader";
import { FEED_LINKS_SCRIPT } from "./core/articleFeed";

const PRIVATE_REFUSED = "Private pages are not shared with other apps.";
const CHANGED = "The page or workspace changed. Select the content again.";
const URL_A = "https://harbourline.example/ferries";
const DATA = "data:image/jpeg;base64,AAAA";
const tabs = signal<{ activeId: string; tabs: Record<string, unknown>[] }>({ activeId: "a", tabs: [] });
const pages = signal<Record<string, Record<string, unknown>>>({});
const evalIn = vi.fn<(tabId: string, script: string) => Promise<unknown>>();
const call = vi.fn<(action: string, input: unknown) => Promise<unknown>>();
const list = vi.fn<() => Promise<unknown>>(), openView = vi.fn(), quietToast = vi.fn();
const context = { workspace: "w1" };
vi.mock("./mini", () => ({ mini: { context, actions: { list }, call, ui: { openView }, on: vi.fn() }, isVisible: () => true }));
vi.mock("./pages", () => ({ evalIn, pages }));
vi.mock("./state", () => ({ tabs }));
vi.mock("./live", () => ({ quietToast }));

const actions = (ids: string[], appId = "dev.mini.articles") => ids.map((id) => ({ id, appId }));
const ALL = actions(["articles.site.find.v1", "articles.saved.put.v1", "articles.saved.picture.v1", "articles.saved.done.v1"]);
const P = "The ferry taught the town to wait, and the town, over a hundred winters, taught the ferry to be worth the waiting.";
const figure = (i: number) => `<figure><img data-mini-img="${i}" data-mini-w="800" data-mini-h="500" src="/${i}.jpg" alt="Boat"></figure>`;
const ARTICLE = `<!doctype html><html><head><title>Ferries</title><meta name="author" content="A. Writer"></head><body><article><p>${P}</p>${figure(0)}<p>${P} Again.</p>${figure(1)}<p>${P} Still.</p></article></body></html>`;
const tab = (over: Record<string, unknown> = {}) => ({ id: "a", url: URL_A, title: "Ferries", private: false, agent: false, ...over });

let html = ARTICLE, drawn: unknown, feeds: { url: string }[] = [], pageUrl = URL_A;
let mod: typeof import("./articles");
beforeEach(async () => {
  vi.resetAllMocks();
  vi.resetModules();
  mod = await import("./articles");
  html = ARTICLE; pageUrl = URL_A; feeds = []; context.workspace = "w1";
  drawn = [{ i: 0, data: DATA }, { i: 1, data: DATA }];
  tabs.value = { activeId: "a", tabs: [tab()] };
  pages.value = { a: { wvId: "wv1", loadCompletion: 1 } };
  list.mockImplementation(async () => ALL);
  evalIn.mockImplementation(async (_t, script) => (script === TYPESET_FETCH_SCRIPT ? { url: pageUrl, html } : script === FEED_LINKS_SCRIPT ? { url: pageUrl, feeds } : drawn));
  call.mockImplementation(async (action) => (action === "articles.saved.put.v1" ? { page: { id: "p1" }, replaced: false } : action === "articles.saved.picture.v1" ? { kept: true } : { page: { id: "p1" } }));
});

describe("the rows", () => {
  it("show only while Articles is installed and on, each only when Articles can do it", async () => {
    expect(mod.articleRows(tab())).toEqual({ save: false, follow: false });
    await mod.lookForArticles();
    expect(mod.articleRows(tab({ url: "https://blog.a.example/" }))).toEqual({ save: true, follow: true });
    expect(mod.articlesIn(actions(["articles.saved.put.v1", "articles.site.find.v1"]))).toEqual({ save: false, follow: true });
    expect(mod.articlesIn(ALL.map((a) => ({ ...a, appId: "com.other.app" })))).toEqual({ save: false, follow: false });
    list.mockResolvedValue([]);
    await mod.lookForArticles(0);
    expect(mod.articleRows(tab({ url: "https://blog.a.example/" }))).toEqual({ save: false, follow: false });
  });
  it("never on a private tab, a built-in page, or in a workspace that was not asked about", async () => {
    await mod.lookForArticles();
    expect(mod.articleRows(tab({ private: true, url: "https://blog.a.example/" }))).toEqual({ save: false, follow: false });
    expect(mod.articleRows(tab({ url: "mini://newtab" }))).toEqual({ save: false, follow: false });
    expect(mod.articleRows(null)).toEqual({ save: false, follow: false });
    context.workspace = "w2";
    expect(mod.articleRows(tab())).toEqual({ save: false, follow: false });
  });
  it("Follow this site shows once the page names a feed, which is read when a menu opens and only once for a page", async () => {
    feeds = [{ url: "https://harbourline.example/feed" }];
    await mod.lookForArticles();
    expect(mod.articleRows(tab())).toEqual({ save: true, follow: false });
    expect(evalIn).not.toHaveBeenCalled();
    await mod.articleMenuOpened("a");
    await mod.articleMenuOpened("a");
    expect(evalIn).toHaveBeenCalledExactlyOnceWith("a", FEED_LINKS_SCRIPT);
    expect(list).toHaveBeenCalledOnce();
    expect(mod.articleRows(tab())).toEqual({ save: true, follow: true });
    expect(mod.articleRows(tab({ url: "https://harbourline.example/other" }))).toEqual({ save: true, follow: false });
  });
  it("a menu asks nothing of a private page, a loading one, or any page without Articles", async () => {
    tabs.value = { activeId: "a", tabs: [tab({ private: true })] };
    await mod.articleMenuOpened("a");
    expect(list).not.toHaveBeenCalled();
    tabs.value = { activeId: "a", tabs: [tab()] };
    pages.value = { a: { wvId: "wv1", loading: true } };
    await mod.articleMenuOpened("a");
    pages.value = { a: { wvId: "wv1" } };
    list.mockResolvedValue([]);
    await mod.lookForArticles(0);
    await mod.articleMenuOpened("a");
    expect(evalIn).not.toHaveBeenCalled();
  });
  it("a list that cannot be read shows nothing, and is asked for again", async () => {
    list.mockRejectedValueOnce(new Error("offline"));
    await mod.lookForArticles();
    expect(mod.articleRows(tab()).save).toBe(false);
    await mod.lookForArticles();
    expect(mod.articleRows(tab()).save).toBe(true);
  });
});

describe("Save page to read later", () => {
  it("hands over the text, then each picture, then done, and offers to open it", async () => {
    await mod.savePageToRead("a");
    expect(call.mock.calls.map((c) => c[0])).toEqual(["articles.saved.put.v1", "articles.saved.picture.v1", "articles.saved.picture.v1", "articles.saved.done.v1"]);
    const put = call.mock.calls[0]?.[1] as { blocks: { t: string; pic?: number }[] };
    expect(Object.keys(put).sort()).toEqual(["blocks", "byline", "picturesFound", "site", "title", "url"]);
    expect(put).toMatchObject({ url: URL_A, title: "Ferries", site: "harbourline.example", byline: "A. Writer", picturesFound: 2 });
    expect(put.blocks.map((b) => [b.t, b.pic])).toEqual([["p", undefined], ["img", 1], ["p", undefined], ["img", 2], ["p", undefined]]);
    expect(call.mock.calls.slice(1).map((c) => c[1])).toEqual([{ id: "p1", n: 1, src: DATA }, { id: "p1", n: 2, src: DATA }, { id: "p1", fetch: true }]);
    expect(quietToast).toHaveBeenCalledExactlyOnceWith("Saved to read later", { label: "Open", run: expect.any(Function) });
    expect(openView).not.toHaveBeenCalled();
    const open = quietToast.mock.calls[0]?.[1] as { run(): void } | undefined;
    open?.run();
    expect(openView).toHaveBeenCalledWith({ app: "dev.mini.articles", view: "main", slot: "pane", params: { page: "p1" } });
  });
  it("a picture that does not go through does not stop the rest", async () => {
    call.mockImplementation(async (action, input) => {
      if (action === "articles.saved.picture.v1" && (input as { n: number }).n === 1) throw new Error("too big");
      return { page: { id: "p1" } };
    });
    await mod.savePageToRead("a");
    expect(call).toHaveBeenCalledTimes(4);
    expect(quietToast).toHaveBeenCalledWith("Saved to read later", expect.anything());
  });
  it("saves once when asked twice", async () => {
    await Promise.all([mod.savePageToRead("a"), mod.savePageToRead("a")]);
    expect(call.mock.calls.filter((c) => c[0] === "articles.saved.put.v1")).toHaveLength(1);
    expect(quietToast).toHaveBeenCalledWith("This page is already being saved.");
  });
  it("a page with nothing to read, or one that cannot be read, is not saved and says so", async () => {
    html = "<!doctype html><html><head><title>Sign in</title></head><body><p>Sign in to go on.</p></body></html>";
    await mod.savePageToRead("a");
    expect(quietToast).toHaveBeenLastCalledWith("There is nothing to read on this page, so it wasn’t saved.");
    evalIn.mockRejectedValue(new Error("gone"));
    await mod.savePageToRead("a");
    expect(quietToast).toHaveBeenLastCalledWith("Browser couldn’t read this page, so it wasn’t saved. Try again after it loads.");
    expect(call).not.toHaveBeenCalled();
  });
  it.each(["the text is read", "the pictures are drawn"])("a page that changes while %s is not handed over", async (when) => {
    evalIn.mockImplementation(async (_t, script) => {
      const text = script === TYPESET_FETCH_SCRIPT;
      if (text === (when === "the text is read")) pages.value = { a: { wvId: "wv1", loadCompletion: 2 } };
      return text ? { url: pageUrl, html } : drawn;
    });
    await mod.savePageToRead("a");
    expect(call).not.toHaveBeenCalled();
    expect(quietToast).toHaveBeenCalledExactlyOnceWith(CHANGED);
  });
  it("a page that answers from another address, a stale menu and a loading page are refused", async () => {
    pageUrl = "https://harbourline.example/other";
    await mod.savePageToRead("a");
    expect(quietToast).toHaveBeenLastCalledWith(CHANGED);
    const { capturePageActionSource } = await import("./integrations");
    const stale = capturePageActionSource("a");
    tabs.value = { activeId: "a", tabs: [tab({ url: "https://harbourline.example/next" })] };
    await mod.savePageToRead("a", stale);
    await mod.followSite("a", stale);
    expect(quietToast).toHaveBeenLastCalledWith(CHANGED);
    pages.value = { a: { wvId: "wv1", loading: true } };
    await mod.savePageToRead("a");
    expect(quietToast).toHaveBeenLastCalledWith("Wait for this page to finish loading, then try again.");
    expect(call).not.toHaveBeenCalled();
    expect(openView).not.toHaveBeenCalled();
  });
  it("says why Articles did not take it", async () => {
    call.mockRejectedValueOnce(new Error("There is no room for more saved pages."));
    await mod.savePageToRead("a");
    expect(call).toHaveBeenCalledOnce();
    expect(quietToast).toHaveBeenCalledExactlyOnceWith("This page wasn’t saved. There is no room for more saved pages.");
  });
});

describe("Follow this site", () => {
  it("opens Articles' Add with the feed the page names, and follows nothing", async () => {
    feeds = [{ url: "https://harbourline.example/feed" }];
    await mod.followSite("a");
    expect(openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.articles", view: "main", slot: "pane", params: { add: "https://harbourline.example/feed" } });
    expect(call).not.toHaveBeenCalled();
  });
  it("without one, uses the page's address, leaving out its fragment and a query that holds a key", async () => {
    tabs.value = { activeId: "a", tabs: [tab({ url: "https://blog.a.example/post?id=2#top" })] };
    await mod.followSite("a");
    expect(openView).toHaveBeenLastCalledWith(expect.objectContaining({ params: { add: "https://blog.a.example/post?id=2" } }));
    tabs.value = { activeId: "a", tabs: [tab({ url: "https://blog.a.example/post?token=SECRET-MARKER" })] };
    await mod.followSite("a");
    expect(openView).toHaveBeenLastCalledWith(expect.objectContaining({ params: { add: "https://blog.a.example/post" } }));
  });
  it("a page that changes while its feed is read opens nothing", async () => {
    evalIn.mockImplementation(async () => { pages.value = { a: { wvId: "wv1", loadCompletion: 2 } }; return { feeds: [{ url: "https://harbourline.example/feed" }] }; });
    await mod.followSite("a");
    expect(openView).not.toHaveBeenCalled();
    expect(quietToast).toHaveBeenCalledExactlyOnceWith(CHANGED);
  });
});

it("a private tab: both refuse, read nothing and hand over nothing", async () => {
  tabs.value = { activeId: "a", tabs: [tab({ private: true })] };
  await mod.savePageToRead("a");
  await mod.followSite("a");
  expect(quietToast.mock.calls).toEqual([[PRIVATE_REFUSED], [PRIVATE_REFUSED]]);
  for (const f of [evalIn, call, openView, list]) expect(f).not.toHaveBeenCalled();
});

it("an agent's tab the person saves carries no link to the tab", async () => {
  tabs.value = { activeId: "a", tabs: [tab({ agent: true })] };
  await mod.savePageToRead("a");
  expect(Object.keys(call.mock.calls[0]?.[1] as object)).not.toContain("kinFrom");
  expect(JSON.stringify(call.mock.calls)).not.toContain("wv1");
});
