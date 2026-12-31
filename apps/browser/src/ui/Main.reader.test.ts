import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Main } from "./Main";
import { mini, ready as init } from "../mini";
import { activeTab, boot, dispatch, settings } from "../state";
import { fetchArticle, findIn, onFrameLoad, pages } from "../pages";
import { KV } from "../core/types";
import { readerLeave } from "../readerLeave";
import { miniIsDark } from "../darkPagesLab";
import type { ReaderPrefs } from "./Reader";

// Draw the in-pane More menu's share item while keeping the fixture's storage-only Mini bridge.
vi.mock("../mini", async (orig) => ({ ...await orig<typeof import("../mini")>(), standalone: false }));
vi.mock("../pages", async (orig) => ({ ...await orig<typeof import("../pages")>(), fetchArticle: vi.fn(), findIn: vi.fn() }));

const originalUi = mini.ui;
const A = "https://reader-fixture.invalid/a";
const B = "https://reader-fixture.invalid/b";
const result = (text: string, url = A) => ({
  url, title: text, text, byline: "", siteName: "", words: 500, minutes: 2,
  blocks: [{ t: "p" as const, text }, { t: "p" as const, text }],
});
const pending = () => {
  let finish!: (v: ReturnType<typeof result>) => void;
  let reject!: (e: Error) => void;
  vi.mocked(fetchArticle).mockReturnValueOnce(new Promise((resolve, fail) => { finish = resolve; reject = fail; }));
  return { finish, reject };
};

let root: HTMLElement;
let tabId: string;
let sequence = 0;
let toolbarItem: ((input: { id: string }) => unknown) | undefined;
const button = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const click = (label: string) => act(async () => {
  const target = button(label);
  expect(target, label).not.toBeNull();
  expect(target?.disabled, label).toBe(false);
  target?.click();
});
// Reader mode waits under More… at rest; the bar only shows "Leave reader mode" while Reader is on.
const moreRow = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('[aria-label="More"] [role="menuitem"]')].find((el) => el.textContent?.includes(text));
const startReader = async () => {
  await act(async () => { root.querySelector<HTMLButtonElement>('.br-bar button[aria-label="More"]')?.click(); });
  await act(async () => { moreRow("More…")?.click(); });
  const row = moreRow("Reader mode");
  expect(row, "Reader mode row").toBeTruthy();
  expect(row?.disabled, "Reader mode row").toBe(false);
  await act(async () => { row?.click(); });
};
// Reader and its settings are lazily loaded. Wait for the actual view before exercising its lifecycle.
const articleVisible = (text: string) => vi.waitFor(() => expect(root.textContent).toContain(text));
const askAboutArticle = () => [...document.querySelectorAll("button")]
  .find(b => b.textContent?.trim() === "Ask the agent about this article");
const go = (url: string) => act(async () => { await dispatch({ type: "update", id: tabId, patch: { url } }); });
const setLoading = (loading: boolean, loadStart: number) => act(async () => {
  pages.value = { ...pages.value, [tabId]: { ...pages.peek()[tabId], loading, loadStart } };
});

// Main loads these views on first use, and the first transform of a big module can outlast the wait below on a busy machine.
// Loading them up front leaves the tests waiting only for the render itself.
beforeAll(async () => { await Promise.all([import("./Reader"), import("./Typeset")]); }, 30_000);

beforeEach(async () => {
  vi.mocked(fetchArticle).mockReset();
  await init(); await boot({ wipePrivate: false });
  toolbarItem = undefined;
  const handle = mini.handle.bind(mini);
  vi.spyOn(mini, "handle").mockImplementation((name, fn) => {
    if (name === "toolbar.item") toolbarItem = (input) => fn(input, {} as Parameters<typeof fn>[1]);
    return handle(name, fn);
  });
  root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(Main, {}), root); });
  tabId = `reader-test-${++sequence}`;
  await act(async () => { await dispatch({ type: "open", id: tabId, url: A, private: false, agent: false, activate: true, now: Date.now() }); });
  expect(activeTab.value?.id).toBe(tabId);
  await setLoading(false, 10);
});
afterEach(() => { render(null, root); root.remove(); Object.assign(mini, { ui: originalUi }); vi.restoreAllMocks(); });

it("does not carry a pending web Find result into the same tab's Typeset article", async () => {
  const prior = settings.peek();
  const input = () => root.querySelector<HTMLInputElement>('input[aria-label="Find in page"]');
  const openFind = () => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, cancelable: true })); });
  const search = (value: string) => act(async () => {
    const field = input();
    if (!field) throw new Error("Missing the rendered Find field");
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  let finish!: (response: { found: boolean; count: number }) => void;
  const late = new Promise<{ found: boolean; count: number }>(resolve => { finish = resolve; });
  vi.mocked(findIn).mockReset();
  vi.mocked(findIn).mockReturnValueOnce(late);
  try {
    await act(() => { settings.value = { ...prior, labsTypeset: true }; });
    await openFind();
    await search("fixture");
    expect(findIn).toHaveBeenCalledExactlyOnceWith(tabId, "fixture", false);

    vi.mocked(fetchArticle).mockResolvedValueOnce(result("Rendered Typeset fixture"));
    await startReader();
    await articleVisible("Rendered Typeset fixture");
    await act(async () => { finish({ found: true, count: 9 }); await late; });
    expect(root.querySelector(".find-count")?.textContent).not.toBe("1 of 9");
    expect(input()).toBeNull();

    await openFind();
    await search("Rendered");
    expect(root.querySelector(".find-count")?.textContent).toBe("1 of 2");
    expect(vi.mocked(findIn).mock.calls.filter(([, text]) => text)).toHaveLength(1);

    await click("Leave reader mode");
    expect(input()).toBeNull();
    vi.mocked(findIn).mockResolvedValueOnce({ found: true, count: 4 });
    await openFind();
    await search("fixture");
    expect(root.querySelector(".find-count")?.textContent).toBe("1 of 4");
  } finally {
    settings.value = prior;
    vi.mocked(findIn).mockReset();
  }
});

it("retires the web Find when classic Reader opens and only searches the original after leaving", async () => {
  const prior = settings.peek();
  const input = () => root.querySelector<HTMLInputElement>('input[aria-label="Find in page"]');
  const openFind = () => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, cancelable: true })); });
  const search = (text: string) => act(async () => {
    const field = input();
    if (!field) throw new Error("Missing Find");
    field.value = text;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  let finish!: (value: { found: boolean; count: number }) => void;
  const late = new Promise<{ found: boolean; count: number }>(resolve => { finish = resolve; });
  const read = pending();
  try {
    settings.value = { ...prior, labsTypeset: false };
    vi.mocked(findIn).mockReset().mockReturnValueOnce(late);
    await openFind(); await search("original page");
    expect(findIn).toHaveBeenCalledExactlyOnceWith(tabId, "original page", false);
    await startReader();
    expect(input()).toBeNull();
    await openFind();
    expect(root.textContent).toContain("Reader is still opening.");
    expect(input()).toBeNull();
    await act(async () => { read.finish(result("Classic visible article")); });
    await articleVisible("Classic visible article");
    await act(async () => { finish({ found: true, count: 9 }); await late; });
    await openFind();
    // Find looks through the article on screen, never the web page behind it.
    await search("visible");
    expect(root.querySelector(".find-count")?.textContent).toBe("1 of 2");
    await search("original page");
    expect(root.querySelector(".find-count")?.textContent).toBe("No matches");
    expect(findIn).toHaveBeenCalledTimes(1);
    await click("Leave reader mode");
    vi.mocked(findIn).mockResolvedValueOnce({ found: true, count: 4 });
    await openFind(); await search("visible original");
    expect(root.querySelector(".find-count")?.textContent).toBe("1 of 4");
    expect(findIn).toHaveBeenLastCalledWith(tabId, "visible original", false);
  } finally {
    finish({ found: false, count: 0 });
    settings.value = prior;
    vi.mocked(findIn).mockReset();
  }
});

it.each(["finished", "cancelled"] as const)("keeps Reader preparation in a stable live status until the read is %s", async outcome => {
  const request = pending();
  const live = () => root.querySelector('.br-page [role="status"].reader-loading-status');
  const status = live();
  // Starting Reader from the keyboard leaves focus where the person had it.
  const opener = button("More");
  opener?.focus();
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "R", code: "KeyR", ctrlKey: true, shiftKey: true, cancelable: true })); });
  expect(live()?.textContent).toBe("Simplifying the page");
  expect(status).not.toBeNull();
  expect(live()).toBe(status);
  expect(document.activeElement).toBe(opener);
  expect(fetchArticle).toHaveBeenCalledExactlyOnceWith(tabId);
  expect([...root.querySelectorAll("[aria-hidden=true]")].some(node => node.textContent?.trim() === "Simplifying the page")).toBe(true);

  if (outcome === "cancelled") await click("Leave reader mode");
  await act(async () => { request.finish(result("Readable fixture article")); });
  if (outcome === "finished") await articleVisible("Readable fixture article");
  else expect(root.textContent).not.toContain("Readable fixture article");
  expect(live()).toBe(status);
  expect(live()?.textContent).toBe("");
});

it.each([true, false])("settles the Browser Reader's startup appearance without undoing a newer edit (%s)", async edit => {
  // Mount again with the ordinary preference lookup held while the reading controls are already available.
  await act(() => { render(null, root); });
  let deliver!: (prefs: ReaderPrefs) => void;
  const late = new Promise<ReaderPrefs>(resolve => { deliver = resolve; });
  const get = mini.kv.get.bind(mini.kv);
  const reads = vi.spyOn(mini.kv, "get").mockImplementation((key, ...rest) => key === KV.readerPrefs ? late : get(key, ...rest));
  const write = vi.spyOn(mini.kv, "set");
  try {
    await act(() => { render(h(Main, {}), root); });
    expect(reads.mock.calls.filter(([key]) => key === KV.readerPrefs)).toHaveLength(1);
    await setLoading(false, 10);
    vi.mocked(fetchArticle).mockResolvedValueOnce(result("Appearance fixture article"));
    await startReader();
    await articleVisible("Appearance fixture article");
    const article = root.querySelector<HTMLElement>("article.reader");
    if (!article) throw new Error("Expected the Browser Reader");

    const darkButton = () => document.querySelector<HTMLButtonElement>('button[aria-label="Dark"]');
    if (edit) {
      await click("Reader appearance");
      await vi.waitFor(() => expect(darkButton()).not.toBeNull());
      await act(() => { darkButton()?.click(); });
      expect(article.classList.contains("dark")).toBe(true);
      expect(darkButton()?.getAttribute("aria-pressed")).toBe("true");
    }
    await act(async () => { deliver({ theme: "sepia", size: 23, font: "sans" }); await late; });
    expect(article.classList.contains(edit ? "dark" : "sepia"), "the late saved appearance must not undo the visible choice").toBe(true);
    if (edit) expect(darkButton()?.getAttribute("aria-pressed")).toBe("true");
    else expect(article.querySelector<HTMLElement>(".reader-in")?.style.fontSize).toBe("23px");
    const prefsWrites = write.mock.calls.filter(([key]) => key === KV.readerPrefs);
    expect(prefsWrites).toHaveLength(edit ? 1 : 0);
    if (edit) expect(prefsWrites[0]?.[1]).toMatchObject({ theme: "dark" });
  } finally {
    await act(async () => { deliver({ theme: "sepia", size: 23, font: "sans" }); await late; });
    reads.mockRestore();
    write.mockRestore();
  }
});

it.each([
  ["Ctrl+Shift+R", { key: "R", ctrlKey: true, shiftKey: true }],
  ["Cmd+Shift+R", { key: "R", metaKey: true, shiftKey: true }],
  ["Cmd+Option+R", { key: "®", metaKey: true, altKey: true }],
] as const)("toggles Reader once per %s press, not on held repeats", async (_label, keys) => {
  const request = pending();
  const press = (repeat: boolean) => act(async () => {
    const event = new KeyboardEvent("keydown", { ...keys, code: "KeyR", repeat, cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
  await press(false);
  expect(fetchArticle).toHaveBeenCalledWith(tabId);
  expect(button("Leave reader mode")).not.toBeNull();
  await press(true);
  expect(button("Leave reader mode"), "holding the shortcut must not cancel the pending Reader").not.toBeNull();
  await act(async () => { request.finish(result("Reader stays open")); });
  await articleVisible("Reader stays open");
  await press(true);
  expect(root.textContent).toContain("Reader stays open");
  expect(fetchArticle).toHaveBeenCalledTimes(1);
  await press(false);
  expect(button("Leave reader mode")).toBeNull();
  expect(root.textContent).not.toContain("Reader stays open");
});

it("does not bring Reader back after the person closes it, even while extraction is pending", async () => {
  const old = pending();
  await startReader();
  expect(fetchArticle).toHaveBeenCalledWith(tabId);
  await click("Leave reader mode");
  await act(async () => { old.finish(result("Old article")); });
  expect(root.textContent).not.toContain("Old article");
  expect(button("Leave reader mode")).toBeNull();
});

it("does not replace the current Reader result with a late response from the first visit to the exact same URL", async () => {
  const old = pending();
  await startReader();
  await go(B);
  await go(A);
  expect(button("Leave reader mode")).toBeNull();
  vi.mocked(fetchArticle).mockResolvedValueOnce(result("Second visit article"));
  await startReader();
  await articleVisible("Second visit article");
  await act(async () => { old.finish(result("First visit article")); });
  expect(root.textContent).not.toContain("First visit article");
  expect(root.textContent).toContain("Second visit article");
});

it("clears an already extracted article on a same-address reload, but keeps it for a fragment change", async () => {
  vi.mocked(fetchArticle).mockResolvedValueOnce(result("Current article"));
  await startReader();
  await articleVisible("Current article");
  await go(`${A}#note`);
  expect(root.textContent).toContain("Current article");
  await setLoading(true, 20);
  await setLoading(false, 20);
  expect(root.textContent).not.toContain("Current article");
});

it("ignores a cancelled read's late error instead of clearing the replacement reader", async () => {
  const old = pending();
  await startReader();
  await click("Leave reader mode");
  vi.mocked(fetchArticle).mockResolvedValueOnce(result("Replacement article"));
  await startReader();
  await act(async () => { old.reject(new Error("Late extraction error")); });
  await articleVisible("Replacement article");
  expect(root.textContent).not.toContain("Late extraction error");
});


it("what Reader said of the page goes when Reader opens it after all", async () => {
  const read = pending();
  await startReader();
  await act(async () => { read.finish({ ...result("Short fixture"), words: 2, blocks: [] }); });
  expect(root.textContent).toContain("This page doesn't look like an article");
  vi.mocked(fetchArticle).mockResolvedValueOnce(result("The article after all"));
  await startReader();
  await articleVisible("The article after all");
  expect(root.textContent).not.toContain("doesn't look like an article");
});

it.each([
  ["background", "rejected"],
  ["background", "not an article"],
  ["foreground", "rejected"],
  ["foreground", "not an article"],
] as const)("Reader failure notice belongs to the current tab (%s, %s)", async (where, outcome) => {
  const read = pending();
  await startReader();
  const other = `${tabId}-notice-other`;
  if (where === "background") {
    await act(async () => { await dispatch({ type: "open", id: other, url: B, private: false, agent: false, activate: true, now: Date.now() }); });
  }
  const message = outcome === "rejected" ? "Synthetic extraction error for tab A" : "This page doesn't look like an article";
  await act(async () => {
    if (outcome === "rejected") read.reject(new Error(message));
    else read.finish({ ...result("Short fixture"), words: 2, blocks: [] });
  });
  expect(fetchArticle).toHaveBeenCalledExactlyOnceWith(tabId);
  expect(activeTab.value?.id).toBe(where === "background" ? other : tabId);
  if (where === "background") {
    expect(root.textContent).not.toContain(message);
    await act(async () => { await dispatch({ type: "activate", id: tabId, now: Date.now() }); });
    expect(root.textContent).not.toContain(message);
  } else {
    expect(root.textContent).toContain(message);
  }
  expect(button("Leave reader mode")).toBeNull();
  expect(root.querySelector(".reader-loading-status")?.textContent).toBe("");
});

it("keeps successful Reader extraction available when returning to its background tab", async () => {
  const read = pending();
  await startReader();
  await act(async () => { await dispatch({ type: "open", id: `${tabId}-ready-other`, url: B, private: false, agent: false, activate: true, now: Date.now() }); });
  await act(async () => { read.finish(result("Ready background article")); });
  expect(root.textContent).not.toContain("Ready background article");
  await act(async () => { await dispatch({ type: "activate", id: tabId, now: Date.now() }); });
  await articleVisible("Ready background article");
  expect(fetchArticle).toHaveBeenCalledExactlyOnceWith(tabId);
});

it("retains the Reader position when switching tabs, but not across a same-address reload", async () => {
  const scroller = () => {
    const reader = root.querySelector<HTMLElement>("article.reader");
    if (!reader) throw new Error("Expected the Reader scroller");
    return reader;
  };
  vi.mocked(fetchArticle).mockResolvedValueOnce(result("Reader visit with a saved position"));
  await startReader();
  await articleVisible("Reader visit with a saved position");
  const previous = scroller();
  await act(() => { previous.scrollTop = 420; previous.dispatchEvent(new Event("scroll")); });
  await act(async () => {
    await dispatch({ type: "open", id: `${tabId}-second-reader`, url: B, private: false, agent: false, activate: true, now: Date.now() });
  });
  expect(previous.isConnected).toBe(false);
  await act(async () => { await dispatch({ type: "activate", id: tabId, now: Date.now() }); });
  await articleVisible("Reader visit with a saved position");
  expect(scroller()).not.toBe(previous);
  expect(scroller().scrollTop).toBe(420);
  expect(fetchArticle).toHaveBeenCalledExactlyOnceWith(tabId);

  await setLoading(true, 20);
  await setLoading(false, 20);
  vi.mocked(fetchArticle).mockResolvedValueOnce(result("Same address, new Reader visit"));
  await startReader();
  await articleVisible("Same address, new Reader visit");
  expect(scroller().scrollTop).toBe(0);
  expect(fetchArticle).toHaveBeenCalledTimes(2);
});

it("shares current text but not an excerpt from a background tab's previous visit", async () => {
  const send = vi.spyOn(mini.intents, "send").mockResolvedValue({ ok: true, status: "handled", results: [] } as never);
  const share = async () => {
    expect(toolbarItem).toBeTypeOf("function");
    await act(async () => { await toolbarItem?.({ id: "menu:share" }); });
  };
  vi.mocked(fetchArticle).mockResolvedValueOnce(result("Verified current excerpt"));
  await startReader();
  await share();
  expect(send).toHaveBeenLastCalledWith({ intent: "share.url", choose: true, data: expect.objectContaining({ url: A, excerpt: "Verified current excerpt" }) });

  await act(async () => {
    await dispatch({ type: "open", id: `${tabId}-other`, url: B, private: false, agent: false, activate: true, now: Date.now() });
  });
  await go(B);
  await go(A);
  await act(async () => { await dispatch({ type: "activate", id: tabId, now: Date.now() }); });
  await share();
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.lastCall?.[0]).toMatchObject({ intent: "share.url", data: { url: A } });
  expect(send.mock.lastCall?.[0].data).not.toHaveProperty("excerpt");
});

it("asks for one Send to… handoff while the same page request is unresolved", async () => {
  type Reply = Awaited<ReturnType<typeof mini.intents.send>>;
  let reply!: (value: Reply) => void;
  const pending = new Promise<Reply>(resolve => { reply = resolve; });
  const opened = { ok: true, status: "opened", handler: "fixture.handler" } as const;
  const send = vi.spyOn(mini.intents, "send").mockReturnValueOnce(pending).mockResolvedValue(opened);
  await click("More");
  const share = [...document.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]')].find(b => b.textContent?.startsWith("Send to…"));
  expect(share?.disabled).toBe(false);
  expect(toolbarItem).toBeTypeOf("function");
  try {
    await act(() => { share?.click(); void toolbarItem?.({ id: "menu:share" }); });
    expect(send).toHaveBeenCalledExactlyOnceWith({ intent: "share.url", choose: true, data: expect.objectContaining({ url: A }) });
  } finally {
    await act(async () => { reply({ ok: false, status: "cancelled", handler: null }); await pending; });
  }
  await act(async () => { await toolbarItem?.({ id: "menu:share" }); });
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.lastCall?.[0].data).toMatchObject({ url: A });
});

it.each(["different active tab", "same tab navigation"] as const)("never shares a replacement page from the open More menu (%s)", async (change) => {
  const send = vi.spyOn(mini.intents, "send").mockResolvedValue({ ok: true, status: "opened", handler: "fixture.handler" });
  const share = () => {
    const item = [...document.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]')].find(b => b.textContent?.startsWith("Send to…"));
    if (!item) throw new Error("Missing Send to… item");
    return item;
  };
  await click("More");
  expect(share().disabled).toBe(false);
  if (change === "same tab navigation") await go(B);
  else await act(async () => { await dispatch({ type: "open", id: `${tabId}-new`, url: B, private: false, activate: true, now: Date.now() }); });
  expect(activeTab.value?.url).toBe(B);
  await act(async () => { share().click(); });
  expect(send).not.toHaveBeenCalled();
  expect(root.textContent).toContain("The page or workspace changed");

  await click("More");
  await act(async () => { moreRow("More…")?.click(); });
  await act(async () => { share().click(); });
  expect(send).toHaveBeenCalledExactlyOnceWith({ intent: "share.url", choose: true, data: expect.objectContaining({ url: B }) });
});

it("drops an extraction whose returned document differs from the requested one", async () => {
  vi.mocked(fetchArticle).mockResolvedValueOnce(result("Wrong document text", B));
  await startReader();
  expect(root.textContent).not.toContain("Wrong document text");
  expect(button("Leave reader mode")).toBeNull();
});

it("keeps Tab in Reader appearance controls before returning to its original opener", async () => {
  vi.mocked(fetchArticle).mockResolvedValueOnce(result("Reader fixture settings"));
  await startReader();
  await articleVisible("Reader fixture settings");
  const opener = button("Reader appearance");
  expect(opener).toBeTruthy();
  opener?.focus();
  await click("Reader appearance");
  const popup = () => document.querySelector<HTMLElement>('.mini-menu[aria-label="Reader appearance"]');
  await vi.waitFor(() => expect(popup()?.querySelector('[aria-label="Text size"]')).toBeTruthy());
  const font = [...(popup()?.querySelectorAll<HTMLButtonElement>('[role="radiogroup"][aria-label="Font"] [role="radio"]') ?? [])].find((b) => b.textContent === "Serif");
  expect(font).toBeTruthy();
  font?.focus();
  await act(async () => { font?.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })); });
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Text size");
  expect(popup()?.getAttribute("role")).toBe("dialog");
  const close = [...(popup()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Done");
  expect(close).toBeTruthy();
  await act(async () => { close?.focus(); close?.click(); });
  expect(popup()).toBeNull();
  expect(document.activeElement).toBe(opener);
});

it.each(["Reader chip", "hosted Reader appearance"] as const)("retires %s and its Ask action when the visible article closes", async from => {
  const openAgent = vi.fn();
  Object.assign(mini, { ui: { ...originalUi, openView: openAgent } });
  const menu = () => document.querySelector('[role="dialog"][aria-label="Reader appearance"]');
  const openSettings = async () => {
    if (from === "Reader chip") await click("Reader appearance");
    else {
      expect(toolbarItem).toBeTypeOf("function");
      await act(async () => { await toolbarItem?.({ id: "readerSettings" }); });
    }
    await vi.waitFor(() => expect(askAboutArticle()).toBeDefined());
  };

  vi.mocked(fetchArticle).mockResolvedValueOnce(result("Reader original"));
  await startReader();
  await articleVisible("Reader original");
  await openSettings();
  expect(menu()).not.toBeNull();
  const former = askAboutArticle();
  expect(former).toBeDefined();
  former?.focus();
  await act(async () => {
    former?.dispatchEvent(new KeyboardEvent("keydown", { key: "R", code: "KeyR", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
  });
  expect(menu()).toBeNull();
  expect(former?.isConnected).toBe(false);
  expect(openAgent).not.toHaveBeenCalled();

  if (from === "hosted Reader appearance") {
    await act(async () => { await toolbarItem?.({ id: "readerSettings" }); });
    expect(menu()).toBeNull();
  }
  vi.mocked(fetchArticle).mockResolvedValueOnce(result("Reader replacement at the same address"));
  await startReader();
  await articleVisible("Reader replacement at the same address");
  expect(menu()).toBeNull();
  expect(openAgent).not.toHaveBeenCalled();
  await openSettings();
  await act(() => askAboutArticle()?.click());
  expect(openAgent).toHaveBeenCalledExactlyOnceWith({
    app: "dev.mini.agent", view: "panel", slot: "pane", params: {
      prompt: 'Summarise "Reader replacement at the same address"',
      page: { url: A, title: "Reader replacement at the same address", text: "Reader replacement at the same address" },
    },
  });
});

it("drops previous article text when a frame completes without a start callback at the same address", async () => {
  const send = vi.spyOn(mini.intents, "send").mockResolvedValue({ ok: true, status: "handled", results: [] } as never);
  const ask = vi.fn(async () => ({}));
  Object.assign(mini, { ui: { ...originalUi, openView: ask } });
  vi.mocked(fetchArticle).mockResolvedValueOnce(result("Old same-address excerpt"));
  await startReader();
  await articleVisible("Old same-address excerpt");
  await click("Reader appearance");
  await vi.waitFor(() => expect(askAboutArticle()).toBeDefined());
  await act(async () => { onFrameLoad(tabId); });
  expect(root.textContent).not.toContain("Old same-address excerpt");
  const agentButton = askAboutArticle();
  if (agentButton) await act(async () => { agentButton.click(); });
  expect(ask).not.toHaveBeenCalled();
  await act(async () => { await toolbarItem?.({ id: "menu:share" }); });
  expect(send.mock.lastCall?.[0].data).toMatchObject({ url: A });
  expect(send.mock.lastCall?.[0].data).not.toHaveProperty("excerpt");

  const old = pending();
  await startReader();
  await act(async () => { onFrameLoad(tabId); });
  vi.mocked(fetchArticle).mockResolvedValueOnce(result("Fresh same-address excerpt"));
  await startReader();
  await act(async () => { old.finish(result("Late second-visit excerpt")); });
  await articleVisible("Fresh same-address excerpt");
  expect(root.textContent).not.toContain("Late second-visit excerpt");
  await click("Reader appearance");
  await vi.waitFor(() => expect(askAboutArticle()).toBeDefined());
  const current = askAboutArticle();
  if (!current) throw new Error("no ask button");
  await act(async () => { current.click(); });
  expect(ask).toHaveBeenCalledTimes(1);
  expect(ask).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.agent", params: expect.objectContaining({
    page: { url: A, title: "Fresh same-address excerpt", text: "Fresh same-address excerpt" },
  }) }));
});

it("steps aside when the page behind it is opened at a passage, and only for that tab", async () => {
  await go(A);
  vi.mocked(fetchArticle).mockResolvedValueOnce(result("Article to step aside"));
  await startReader();
  await articleVisible("Article to step aside");
  await act(async () => { readerLeave.value = { tabId: "another-tab" }; });
  expect(root.textContent).toContain("Article to step aside");
  await act(async () => { readerLeave.value = { tabId }; });
  expect(root.textContent).not.toContain("Article to step aside");
});

it("the reader opens dark in a dark Mini until a look is picked, and then keeps that look", async () => {
  // An earlier test's saved look would be the person's own choice here.
  await act(async () => { render(null, root); });
  await mini.kv.delete(KV.readerPrefs);
  await act(async () => { render(h(Main, {}), root); });
  miniIsDark.value = true;
  try {
    vi.mocked(fetchArticle).mockResolvedValueOnce(result("An article at night"));
    await startReader();
    await articleVisible("An article at night");
    const has = (theme: string) => root.querySelector("article.reader")?.classList.contains(theme);
    expect(has("dark")).toBe(true);
    await act(async () => { miniIsDark.value = false; });
    expect(has("light")).toBe(true);
    await act(async () => { miniIsDark.value = true; });
    await click("Reader appearance");
    const light = () => document.querySelector<HTMLButtonElement>('button[aria-label="Light"]');
    await vi.waitFor(() => expect(light()).not.toBeNull());
    await act(async () => { light()?.click(); });
    expect(has("light")).toBe(true);
    await act(async () => { miniIsDark.value = false; });
    await act(async () => { miniIsDark.value = true; });
    expect(has("light")).toBe(true);
  } finally { miniIsDark.value = false; await mini.kv.delete(KV.readerPrefs); }
});

it("takes down what it said over the page once the page has loaded, or another tab is in front", async () => {
  const note = () => root.textContent;
  const reader = () => act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "R", ctrlKey: true, shiftKey: true, cancelable: true })); });
  await setLoading(true, 20);
  await reader();
  expect(note()).toContain("Wait for the page to load");
  await setLoading(false, 20);
  expect(note()).not.toContain("Wait for the page to load");

  vi.mocked(fetchArticle).mockRejectedValueOnce(new Error("The page did not answer."));
  await reader();
  await vi.waitFor(() => expect(note()).toContain("The page did not answer."));
  await act(async () => { await dispatch({ type: "open", id: `${tabId}-next`, url: B, private: false, agent: false, activate: true, now: Date.now() }); });
  expect(note()).not.toContain("The page did not answer.");
});
