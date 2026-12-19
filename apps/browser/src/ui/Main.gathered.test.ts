// Gathered highlights (Labs): a passage kept on another page, opened from the Reader rail, opens that page in a tab beside
// this one, waits for it to load, opens Reader there and scrolls to the passage. Moving to another tab first calls it off.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Main } from "./Main";
import { mini, ready as init } from "../mini";
import * as clipboard from "../clipboard";
import { activeTab, boot, dispatch, settings, tabs } from "../state";
import { ensurePage, fetchArticle, pages } from "../pages";
import { KV } from "../core/types";
import { readerJump, resetHighlightsForTests } from "../highlights";

vi.mock("../pages", async (orig) => ({ ...await orig<typeof import("../pages")>(), fetchArticle: vi.fn() }));

const A = "https://gathered-fixture.invalid/reading";
const B = "https://gathered-fixture.invalid/kept";
const article = (url: string, title: string, blocks: string[]) => ({
  url, title, text: blocks.join("\n\n"), byline: "", siteName: "", words: 500, minutes: 2, blocks: blocks.map((text) => ({ t: "p" as const, text })),
});
const C = "https://gathered-fixture.invalid/followed";
const kept = "Back pressure tells the writer to slow down.";

let root: HTMLElement;
let tabId: string;
let m: Map<string, unknown>;
let sequence = 0;
const loaded = (id: string) => act(async () => {
  await ensurePage(must(tabs.peek().tabs.find(t => t.id === id), "Tab to load"));
  pages.value = { ...pages.peek(), [id]: { ...pages.peek()[id], loading: false, loadStart: 10 } };
});
const button = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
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
const must = <T>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`${what} is not there`); return v; };
const press = (el: HTMLButtonElement | null | undefined, what: string) => act(async () => { must(el, what).click(); });
const tabButton = (name: string) => [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === name);

beforeEach(async () => {
  vi.mocked(fetchArticle).mockReset();
  await init(); await boot({ wipePrivate: false });
  settings.value = { ...settings.peek(), labsGathered: true };
  m = new Map<string, unknown>([[KV.highlights, {
    [B]: { url: B, title: "Durable queues", updatedAt: 5, items: [{ id: "k1", color: "green", parts: [{ block: 1, start: 0, end: kept.length, text: kept }], at: 5 }] },
  }]]);
  resetHighlightsForTests({ async get<T>(k: string) { return m.get(k) as T | undefined; }, async set(k: string, v: unknown) { m.set(k, v); } });
  root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(Main, {}), root); });
  tabId = `gathered-test-${++sequence}`;
  await act(async () => { await dispatch({ type: "open", id: tabId, url: A, private: false, agent: false, activate: true, now: Date.now() }); });
  await loaded(tabId);
  vi.mocked(fetchArticle).mockResolvedValueOnce(article(A, "Reading now", ["Something to read today.", "More of it."]));
  await startReader();
  await vi.waitFor(() => expect(root.querySelector(".hl-rail")).not.toBeNull());
  await vi.waitFor(() => expect(tabButton("All reading")).toBeDefined());
  await press(tabButton("All reading"), "All reading");
});
afterEach(async () => {
  // The tab store outlives a test: close what this one opened so the next starts with no tab on the kept page.
  for (const t of tabs.peek().tabs) if (t.url === B || t.url === C) await act(async () => { await dispatch({ type: "close", id: t.id }); });
  render(null, root); root.remove(); resetHighlightsForTests(); settings.value = { ...settings.peek(), labsGathered: false }; vi.restoreAllMocks(); });

it("opens a passage kept on another page in a new tab, in Reader, at the passage", async () => {
  await press(button(`Open “${kept}” in Durable queues`), "The kept passage");
  await vi.waitFor(() => expect(activeTab.value?.url).toBe(B));
  const opened = must(activeTab.value, "The new tab").id;
  expect(opened).not.toBe(tabId);
  expect(fetchArticle).toHaveBeenCalledTimes(1);
  vi.mocked(fetchArticle).mockResolvedValueOnce(article(B, "Durable queues", ["Queues hold work.", `${kept} Then it speeds up.`]));
  await loaded(opened);
  await vi.waitFor(() => expect(fetchArticle).toHaveBeenLastCalledWith(opened));
  await vi.waitFor(() => expect(root.querySelector('mark[data-hl="k1"]')?.classList.contains("hl-flash")).toBe(true));
  expect(root.querySelector('mark[data-hl="k1"]')?.textContent).toBe(kept);
});

it("uses the tab that already shows that page", async () => {
  const existing = `${tabId}-b`;
  await act(async () => { await dispatch({ type: "open", id: existing, url: B, private: false, agent: false, activate: false, now: Date.now() }); });
  await loaded(existing);
  vi.mocked(fetchArticle).mockResolvedValueOnce(article(B, "Durable queues", ["Queues hold work.", kept]));
  await press(button(`Open “${kept}” in Durable queues`), "The kept passage");
  await vi.waitFor(() => expect(activeTab.value?.id).toBe(existing));
  await vi.waitFor(() => expect(fetchArticle).toHaveBeenLastCalledWith(existing));
  await vi.waitFor(() => expect(root.querySelector('mark[data-hl="k1"]')?.classList.contains("hl-flash")).toBe(true));
});

it("opens a gathered passage in the source profile rather than a same-address tab in another profile", async () => {
  expect(activeTab.value?.profile).toBeUndefined();
  const decoy = `${tabId}-other-profile`;
  await act(async () => {
    await dispatch({ type: "open", id: decoy, url: B, profile: "fixture-other-project",
      private: false, agent: false, activate: false, now: Date.now() });
  });
  vi.mocked(fetchArticle).mockResolvedValueOnce(article(B, "Durable queues", ["Queues hold work.", kept]));
  await press(button(`Open “${kept}” in Durable queues`), "The kept passage");
  await vi.waitFor(() => expect(activeTab.value?.url).toBe(B));
  const opened = must(activeTab.value, "The opened reading tab");
  expect(opened.id).not.toBe(decoy);
  expect(opened.profile).toBeUndefined();
  expect(tabs.value.tabs.find(t => t.id === decoy)?.profile).toBe("fixture-other-project");

  await loaded(opened.id);
  await vi.waitFor(() => expect(fetchArticle).toHaveBeenLastCalledWith(opened.id));
  await vi.waitFor(() => expect(root.querySelector('mark[data-hl="k1"]')?.classList.contains("hl-flash")).toBe(true));
  expect(vi.mocked(fetchArticle).mock.calls.some(([id]) => id === decoy)).toBe(false);
});

it("takes an explicit link to a highlight over the restored Reader position", async () => {
  const scroller = () => must(root.querySelector<HTMLElement>("article.reader"), "Reader scroller");
  const move = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement) {
    if (this.dataset.hl === "k1") must(this.closest<HTMLElement>("article.reader"), "The highlighted article").scrollTop = 222;
  });
  await press(button(`Open “${kept}” in Durable queues`), "The first jump");
  await vi.waitFor(() => expect(activeTab.value?.url).toBe(B));
  const keptTab = must(activeTab.value, "The kept tab").id;
  vi.mocked(fetchArticle).mockResolvedValueOnce(article(B, "Durable queues", ["Queues hold work.", kept]));
  await loaded(keptTab);
  await vi.waitFor(() => expect(scroller().scrollTop).toBe(222));
  const first = scroller();
  await act(() => { first.scrollTop = 420; first.dispatchEvent(new Event("scroll")); });
  await act(async () => { await dispatch({ type: "activate", id: tabId, now: Date.now() }); });
  expect(first.isConnected).toBe(false);
  await vi.waitFor(() => expect(tabButton("All reading")).toBeDefined());
  await press(tabButton("All reading"), "All reading");
  move.mockClear();

  await press(button(`Open “${kept}” in Durable queues`), "The deliberate new jump");
  await vi.waitFor(() => expect(activeTab.value?.id).toBe(keptTab));
  await vi.waitFor(() => expect(scroller().scrollTop).toBe(222));
  expect(root.querySelector('mark[data-hl="k1"]')?.classList.contains("hl-flash")).toBe(true);
  expect(vi.mocked(fetchArticle).mock.calls.filter(([id]) => id === keptTab)).toHaveLength(1);
});

it("does not open Reader on a page the person left before it loaded", async () => {
  await press(button(`Open “${kept}” in Durable queues`), "The kept passage");
  await vi.waitFor(() => expect(activeTab.value?.url).toBe(B));
  const opened = must(activeTab.value, "The new tab").id;
  await act(async () => { await dispatch({ type: "activate", id: tabId, now: Date.now() }); });
  await act(async () => { await dispatch({ type: "activate", id: opened, now: Date.now() }); });
  await loaded(opened);
  await new Promise((r) => setTimeout(r, 20));
  expect(fetchArticle).toHaveBeenCalledTimes(1);
});

it("does not replay a gathered passage after the Lab is turned off and back on while its tab loads", async () => {
  const write = vi.spyOn(m, "set").mockImplementation(() => { throw new Error("No highlight writes in this fixture"); });
  const send = vi.spyOn(mini.intents, "send").mockRejectedValue(new Error("No outbound intents in this fixture"));
  const ui = mini.ui;
  const standaloneOpenView = Object.getOwnPropertyDescriptor(ui, "openView");
  const openView = vi.fn(() => { throw new Error("No cross-app opens in this fixture"); });
  Object.defineProperty(ui, "openView", { configurable: true, value: openView });
  const copy = vi.spyOn(clipboard, "copyText").mockResolvedValue(false);
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  try {
    const destination = `${tabId}-held-b`;
    await act(async () => { await dispatch({ type: "open", id: destination, url: B, private: false, agent: false, activate: false, now: Date.now() }); });
    await press(button(`Open “${kept}” in Durable queues`), "The kept passage");
    await vi.waitFor(() => expect(activeTab.peek()?.url).toBe(B));
    expect(activeTab.peek()?.id).toBe(destination);
    // The tab selection is optimistic; wait until its real rail click also finishes arming the held follow-up.
    await vi.waitFor(() => expect(readerJump.peek()).toMatchObject({ tabId: destination, url: B, started: false }));
    await vi.waitFor(() => expect(pages.peek()[destination]?.loading).toBe(true));
    expect(fetchArticle).toHaveBeenCalledTimes(1);
    expect(root.querySelector(".reader")).toBeNull();

    await act(() => { settings.value = { ...settings.peek(), labsGathered: false }; });
    expect(settings.peek().labsGathered).toBe(false);
    vi.mocked(fetchArticle).mockResolvedValueOnce(article(B, "Durable queues", ["Queues hold work.", kept]));
    await act(async () => {
      pages.value = { ...pages.peek(), [destination]: { ...pages.peek()[destination], loading: false, loadStart: 10 } };
    });
    expect(pages.peek()[destination]?.loading).toBe(false);
    expect(activeTab.peek()?.id).toBe(destination);
    expect(fetchArticle).toHaveBeenCalledTimes(1);
    expect(root.querySelector(".reader")).toBeNull();

    await act(() => { settings.value = { ...settings.peek(), labsGathered: true }; });
    expect(settings.peek().labsGathered).toBe(true);
    expect(fetchArticle).toHaveBeenCalledTimes(1);
    expect(root.querySelector(".reader")).toBeNull();

    await startReader();
    const mark = await vi.waitFor(() => must(root.querySelector<HTMLElement>('mark[data-hl="k1"]'), "The kept mark in Reader"));
    expect(mark.textContent).toBe(kept);
    expect(mark.classList.contains("hl-flash")).toBe(false);
    expect(scroll.mock.contexts).not.toContain(mark);
    expect(fetchArticle).toHaveBeenCalledTimes(2);
    expect(fetchArticle).toHaveBeenLastCalledWith(destination);
  } finally {
    if (standaloneOpenView) Object.defineProperty(ui, "openView", standaloneOpenView);
    else Reflect.deleteProperty(ui, "openView");
    expect(write).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(openView).not.toHaveBeenCalled();
    expect(copy).not.toHaveBeenCalled();
  }
});

// Where a gathered page came from: the tab's Kin opener is kept with the page's highlights and shown in the rail.
async function markInChild(opts: { privateOpener?: boolean } = {}) {
  let opener = tabId;
  if (opts.privateOpener) {
    opener = `${tabId}-private`;
    await act(async () => { await dispatch({ type: "open", id: opener, url: A, private: true, agent: false, activate: false, now: Date.now() }); });
  }
  const child = `${tabId}-child`;
  await act(async () => { await dispatch({ type: "open", id: child, url: C, private: false, agent: false, activate: true, now: Date.now(), parentId: opener }); });
  await loaded(child);
  vi.mocked(fetchArticle).mockResolvedValueOnce(article(C, "Followed a link", ["Ring buffers keep latency flat.", "Then more."]));
  await startReader();
  const p = await vi.waitFor(() => must(root.querySelector<HTMLElement>('.reader [data-b="0"]'), "The first block"));
  const r = document.createRange();
  r.setStart(must(p.firstChild, "Its text"), 0); r.setEnd(must(p.firstChild, "Its text"), 12);
  document.getSelection()?.removeAllRanges(); document.getSelection()?.addRange(r);
  await act(async () => { p.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); });
  await press(await vi.waitFor(() => must(button("Highlight yellow"), "The colour bar")), "Highlight yellow");
  await vi.waitFor(() => expect((m.get(KV.highlights) as Record<string, unknown>)[C]).toBeDefined());
  return { child, opener };
}

it("keeps the tab it was opened from with a gathered page, and a press opens that tab again", async () => {
  const { child } = await markInChild();
  expect((m.get(KV.highlights) as Record<string, { from?: unknown }>)[C]?.from).toEqual({ url: A, title: expect.any(String) });
  const link = await vi.waitFor(() => must(root.querySelector<HTMLButtonElement>("button.hl-from-link"), "Where it came from"));
  expect(root.querySelector(".hl-from")?.textContent).toMatch(/^Opened from /);
  await act(async () => { link.click(); });
  // The tab that shows that page comes to the front (no new tab), and the tab you were reading stays open.
  await vi.waitFor(() => expect(activeTab.value?.url).toBe(A));
  expect(activeTab.value?.id).not.toBe(child);
  expect(tabs.peek().tabs.filter((t) => t.url === C).length).toBe(1);
  expect(tabs.peek().tabs.some((t) => t.id === child)).toBe(true);
  for (const t of tabs.peek().tabs) if (t.id === child) await act(async () => { await dispatch({ type: "close", id: t.id }); });
});

it("keeps nothing about a private tab it was opened from", async () => {
  const { child, opener } = await markInChild({ privateOpener: true });
  expect((m.get(KV.highlights) as Record<string, { from?: unknown }>)[C]?.from).toBeUndefined();
  expect(root.querySelector(".hl-from")).toBeNull();
  for (const id of [child, opener]) await act(async () => { await dispatch({ type: "close", id }); });
});
