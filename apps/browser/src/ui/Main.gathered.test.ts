// Gathered highlights (Labs): a passage kept on another page, opened from the Reader rail, opens that page in a tab beside
// this one, waits for it to load, opens Reader there and scrolls to the passage. Moving to another tab first calls it off.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Main } from "./Main";
import { ready as init } from "../mini";
import { activeTab, boot, dispatch, settings, tabs } from "../state";
import { fetchArticle, pages } from "../pages";
import { KV } from "../core/types";
import { resetHighlightsForTests } from "../highlights";

vi.mock("../pages", async (orig) => ({ ...await orig<typeof import("../pages")>(), fetchArticle: vi.fn() }));

const A = "https://gathered-fixture.invalid/reading";
const B = "https://gathered-fixture.invalid/kept";
const article = (url: string, title: string, blocks: string[]) => ({
  url, title, text: blocks.join("\n\n"), byline: "", siteName: "", words: 500, minutes: 2, blocks: blocks.map((text) => ({ t: "p" as const, text })),
});
const kept = "Back pressure tells the writer to slow down.";

let root: HTMLElement;
let tabId: string;
let sequence = 0;
const loaded = (id: string) => act(async () => { pages.value = { ...pages.peek(), [id]: { ...pages.peek()[id], loading: false, elsewhere: false, loadStart: 10 } }; });
const button = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const must = <T>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`${what} is not there`); return v; };
const press = (el: HTMLButtonElement | null | undefined, what: string) => act(async () => { must(el, what).click(); });
const tabButton = (name: string) => [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === name);

beforeEach(async () => {
  vi.mocked(fetchArticle).mockReset();
  await init(); await boot({ wipePrivate: false });
  settings.value = { ...settings.peek(), labsGathered: true };
  const m = new Map<string, unknown>([[KV.highlights, {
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
  await press(button("Reader mode"), "Reader mode");
  await vi.waitFor(() => expect(root.querySelector(".hl-rail")).not.toBeNull());
  await vi.waitFor(() => expect(tabButton("All reading")).toBeDefined());
  await press(tabButton("All reading"), "All reading");
});
afterEach(async () => {
  // The tab store outlives a test: close what this one opened so the next starts with no tab on the kept page.
  for (const t of tabs.peek().tabs) if (t.url === B) await act(async () => { await dispatch({ type: "close", id: t.id }); });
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
