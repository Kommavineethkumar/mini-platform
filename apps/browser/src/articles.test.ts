// The Browser's way into Articles: when its row shows, what is handed over and in what order, and what is refused.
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
const askWatch = vi.fn();
let watches: { id: string; rule: { kind: string } }[] = [];
vi.mock("./watchPages", () => ({ askWatch, canWatch: (t: { private?: boolean; agent?: boolean }) => !t.private && !t.agent, watchesOf: () => watches }));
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
  html = ARTICLE; pageUrl = URL_A; feeds = []; watches = []; context.workspace = "w1";
  drawn = [{ i: 0, data: DATA }, { i: 1, data: DATA }];
  tabs.value = { activeId: "a", tabs: [tab()] };
  pages.value = { a: { wvId: "wv1", loadCompletion: 1 } };
  list.mockImplementation(async () => ALL);
  evalIn.mockImplementation(async (_t, script) => (script === TYPESET_FETCH_SCRIPT ? { url: pageUrl, html } : script === FEED_LINKS_SCRIPT ? { url: pageUrl, feeds } : drawn));
  call.mockImplementation(async (action) => (action === "articles.saved.put.v1" ? { page: { id: "p1" }, replaced: false } : action === "articles.saved.picture.v1" ? { kept: true } : { page: { id: "p1" } }));
});

describe("the row", () => {
  const BLOG = "https://blog.a.example/";
  it("shows once it is known what the workspace has: with Articles, and without it where the address says that there are posts", async () => {
    expect(mod.canFollow(tab({ url: BLOG }))).toBe(false);
    await mod.lookForArticles();
    expect(mod.canFollow(tab({ url: BLOG }))).toBe(true);
    expect(mod.articlesIn(actions(["articles.saved.put.v1", "articles.site.find.v1"]))).toEqual({ save: false, follow: true });
    expect(mod.articlesIn(ALL.map((a) => ({ ...a, appId: "com.other.app" })))).toEqual({ save: false, follow: false });
    list.mockResolvedValue([]);
    await mod.lookForArticles(0);
    expect(mod.canFollow(tab({ url: BLOG }))).toBe(true);
    expect(mod.canFollow(tab())).toBe(false);
    expect(mod.canFollow(tab({ url: BLOG, agent: true }))).toBe(false);
    expect(mod.canFollow(tab({ url: BLOG, private: true }))).toBe(false);
  });
  it("never on a private tab, a built-in page, or in a workspace that was not asked about", async () => {
    await mod.lookForArticles();
    expect(mod.canFollow(tab({ private: true, url: BLOG }))).toBe(false);
    expect(mod.canFollow(tab({ url: "mini://newtab" }))).toBe(false);
    expect(mod.canFollow(null)).toBe(false);
    context.workspace = "w2";
    expect(mod.canFollow(tab({ url: BLOG }))).toBe(false);
  });
  it("shows once the page names a feed, which is read when a menu opens and only once for a page", async () => {
    feeds = [{ url: "https://harbourline.example/feed" }];
    await mod.lookForArticles();
    expect(mod.canFollow(tab())).toBe(false);
    expect(evalIn).not.toHaveBeenCalled();
    await mod.articleMenuOpened("a");
    await mod.articleMenuOpened("a");
    expect(evalIn).toHaveBeenCalledExactlyOnceWith("a", FEED_LINKS_SCRIPT);
    expect(list).toHaveBeenCalledOnce();
    expect(mod.canFollow(tab())).toBe(true);
    expect(mod.canFollow(tab({ url: "https://harbourline.example/other" }))).toBe(false);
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
    expect(mod.canFollow(tab({ url: BLOG }))).toBe(false);
    await mod.lookForArticles();
    expect(mod.canFollow(tab({ url: BLOG }))).toBe(true);
  });
});

describe("the page in front", () => {
  it("is asked once for its feed after a rest, only with Articles on, so the top bar's menu can offer to follow", async () => {
    vi.useFakeTimers();
    try {
      const stop = mod.watchFront();
      feeds = [{ url: "https://harbourline.example/feed" }];
      await vi.advanceTimersByTimeAsync(3000);
      expect(evalIn, "Articles is not known to be on").not.toHaveBeenCalled();
      await mod.lookForArticles();
      await vi.advanceTimersByTimeAsync(600);
      pages.value = { a: { wvId: "wv1", loadCompletion: 1, title: "still the same page" } };
      await vi.advanceTimersByTimeAsync(3000);
      expect(evalIn).toHaveBeenCalledExactlyOnceWith("a", FEED_LINKS_SCRIPT);
      expect(mod.canFollow(tab())).toBe(true);
      tabs.value = { activeId: "p", tabs: [tab({ id: "p", private: true })] };
      pages.value = { p: { wvId: "wv2", loadCompletion: 1 } };
      await vi.advanceTimersByTimeAsync(3000);
      expect(evalIn).toHaveBeenCalledOnce();
      stop();
    } finally { vi.useRealTimers(); }
  });
});

describe("the copy Read later keeps in Articles", () => {
  it("hands over the text, then each picture, then done, and says nothing itself", async () => {
    const copy = await mod.keepCopy("a");
    expect(copy?.cut).toBe(false);
    await copy?.pictures;
    expect(call.mock.calls.map((c) => c[0])).toEqual(["articles.saved.put.v1", "articles.saved.picture.v1", "articles.saved.picture.v1", "articles.saved.done.v1"]);
    const put = call.mock.calls[0]?.[1] as { blocks: { t: string; pic?: number }[] };
    expect(Object.keys(put).sort()).toEqual(["blocks", "byline", "picturesFound", "site", "title", "url"]);
    expect(put).toMatchObject({ url: URL_A, title: "Ferries", site: "harbourline.example", byline: "A. Writer", picturesFound: 2 });
    expect(put.blocks.map((b) => [b.t, b.pic])).toEqual([["p", undefined], ["img", 1], ["p", undefined], ["img", 2], ["p", undefined]]);
    expect(call.mock.calls.slice(1).map((c) => c[1])).toEqual([{ id: "p1", n: 1, src: DATA }, { id: "p1", n: 2, src: DATA }, { id: "p1", fetch: true }]);
    expect(quietToast).not.toHaveBeenCalled();
    expect(openView).not.toHaveBeenCalled();
  });
  it("a picture that does not go through does not stop the rest", async () => {
    call.mockImplementation(async (action, input) => {
      if (action === "articles.saved.picture.v1" && (input as { n: number }).n === 1) throw new Error("too big");
      return { page: { id: "p1" } };
    });
    await (await mod.keepCopy("a"))?.pictures;
    expect(call).toHaveBeenCalledTimes(4);
  });
  it("is not made without Articles, or of a private, loading or built-in page, whose text is not asked for", async () => {
    list.mockResolvedValue([]);
    expect(await mod.keepCopy("a")).toBeNull();
    list.mockResolvedValue(ALL);
    await mod.lookForArticles(0);
    for (const t of [tab({ private: true }), tab({ url: "mini://newtab" })]) { tabs.value = { activeId: "a", tabs: [t] }; expect(await mod.keepCopy("a")).toBeNull(); }
    tabs.value = { activeId: "a", tabs: [tab()] };
    pages.value = { a: { wvId: "wv1", loading: true } };
    expect(await mod.keepCopy("a")).toBeNull();
    for (const f of [evalIn, call]) expect(f).not.toHaveBeenCalled();
  });
  it("is not made of a page with nothing to read, one that cannot be read, or one Articles does not take", async () => {
    html = "<!doctype html><html><head><title>Sign in</title></head><body><p>Sign in to go on.</p></body></html>";
    expect(await mod.keepCopy("a")).toBeNull();
    evalIn.mockRejectedValueOnce(new Error("gone"));
    expect(await mod.keepCopy("a")).toBeNull();
    expect(call).not.toHaveBeenCalled();
    html = ARTICLE;
    call.mockRejectedValueOnce(new Error("There is no room for more saved pages."));
    expect(await mod.keepCopy("a")).toBeNull();
  });
  it.each(["the text is read", "the pictures are drawn"])("a page that changes while %s is not handed over", async (when) => {
    evalIn.mockImplementation(async (_t, script) => {
      const text = script === TYPESET_FETCH_SCRIPT;
      if (text === (when === "the text is read")) pages.value = { a: { wvId: "wv1", loadCompletion: 2 } };
      return text ? { url: pageUrl, html } : drawn;
    });
    expect(await mod.keepCopy("a")).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });
  it("carries no link to the tab", async () => {
    await mod.keepCopy("a");
    expect(JSON.stringify(call.mock.calls)).not.toMatch(/kinFrom|wv1/);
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
  it("without Articles opens the watch form with new posts, or the watch that is there, and asks the page nothing", async () => {
    list.mockResolvedValue([]);
    await mod.lookForArticles();
    await mod.followSite("a");
    expect(askWatch).toHaveBeenLastCalledWith({ url: URL_A, title: "Ferries", tabId: "a", ask: "When there are new posts" });
    watches = [{ id: "w1", rule: { kind: "change" } }, { id: "w2", rule: { kind: "posts" } }];
    await mod.followSite("a");
    expect(askWatch).toHaveBeenLastCalledWith({ url: URL_A, title: "Ferries", tabId: "a", watch: watches[1] });
    for (const f of [evalIn, call, openView]) expect(f).not.toHaveBeenCalled();
  });
  it("a page that changes while its feed is read opens nothing", async () => {
    evalIn.mockImplementation(async () => { pages.value = { a: { wvId: "wv1", loadCompletion: 2 } }; return { feeds: [{ url: "https://harbourline.example/feed" }] }; });
    await mod.followSite("a");
    expect(openView).not.toHaveBeenCalled();
    expect(quietToast).toHaveBeenCalledExactlyOnceWith(CHANGED);
  });
});

it("a private tab is refused in words, and nothing of it is read or handed over", async () => {
  tabs.value = { activeId: "a", tabs: [tab({ private: true })] };
  await mod.followSite("a");
  expect(quietToast.mock.calls).toEqual([[PRIVATE_REFUSED]]);
  for (const f of [evalIn, call, openView, list]) expect(f).not.toHaveBeenCalled();
});

it("a stale menu and a loading page are refused", async () => {
  const { capturePageActionSource } = await import("./integrations");
  const stale = capturePageActionSource("a");
  tabs.value = { activeId: "a", tabs: [tab({ url: "https://harbourline.example/next" })] };
  await mod.followSite("a", stale);
  expect(quietToast).toHaveBeenLastCalledWith(CHANGED);
  pages.value = { a: { wvId: "wv1", loading: true } };
  await mod.followSite("a");
  expect(quietToast).toHaveBeenLastCalledWith("Wait for this page to finish loading, then try again.");
  expect(openView).not.toHaveBeenCalled();
});
