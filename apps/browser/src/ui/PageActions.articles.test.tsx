// Where the Articles rows sit: with Save page to Notes in the page's menus, behind More… in the right-click menu, and in the band's menu.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { toolbarMenu, type ToolbarInput } from "../core/toolbar";

const pages = signal<Record<string, unknown>>({ a: { wvId: "wv1", loadCompletion: 1 } });
const tabs = signal<{ activeId: string; tabs: Record<string, unknown>[] }>({ activeId: "a", tabs: [] });
const list = vi.fn<() => Promise<unknown>>(), openView = vi.fn(), quietToast = vi.fn(), evalIn = vi.fn();
vi.mock("../pages", () => ({ pages, evalIn, control: vi.fn(), inspectTab: vi.fn(), reopenTab: vi.fn() }));
vi.mock("../state", () => ({ tabs }));
vi.mock("../mini", () => ({ mini: { context: { workspace: "w" }, actions: { list }, ui: { openView }, on: vi.fn() }, isVisible: () => true }));
vi.mock("../live", () => ({ quietToast }));
vi.mock("../tabActions", () => ({ copyText: vi.fn(), openTab: vi.fn(), splitTab: vi.fn() }));
vi.mock("../shell", () => ({ postShell: vi.fn() }));
vi.mock("../siteLayoutLive", () => ({ editSite: vi.fn(), revertSite: vi.fn(), siteEditCount: () => 0 }));
vi.mock("./common", () => ({ Popup: ({ children }: { children: preact.ComponentChildren }) => h("div", { role: "menu" }, children) }));
const { PageActions } = await import("./PageActions");
const { PageContextMenu } = await import("./PageContextMenu");
const { capturePageActionSource } = await import("../integrations");
const { lookForArticles } = await import("../articles");

const ALL = ["articles.site.find.v1", "articles.saved.put.v1", "articles.saved.picture.v1", "articles.saved.done.v1"].map((id) => ({ id, appId: "dev.mini.articles" }));
const SAVE = "Save page to read later", FOLLOW = "Follow this site";
let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  tabs.value = { activeId: "a", tabs: [{ id: "a", url: "https://harbourline.example/ferries", title: "Ferries", private: false, agent: false }] };
  list.mockReset().mockResolvedValue(ALL); openView.mockReset(); quietToast.mockReset();
  evalIn.mockReset().mockResolvedValue({ feeds: [{ url: "https://harbourline.example/feed" }] });
});
afterEach(() => { render(null, root); root.remove(); });
const labels = () => [...root.querySelectorAll("button")].map((b) => b.textContent?.trim() ?? "");
const press = (label: string) => act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)?.click(); });

it("no Articles, no rows", async () => {
  list.mockResolvedValue([]);
  await lookForArticles(0);
  await act(async () => { render(h(PageActions, { tabId: "a", onDone: () => true }), root); });
  expect(labels()).toContain("Save page to Notes");
  expect(labels()).not.toContain(SAVE);
  expect(labels()).not.toContain(FOLLOW);
});

it("the right-click menu keeps its rows at rest, and shows both right after Save page to Notes under More…", async () => {
  await lookForArticles(0);
  const source = capturePageActionSource("a") as NonNullable<ReturnType<typeof capturePageActionSource>>;
  await act(async () => { render(h(PageContextMenu, { menu: { tabId: "a", source, x: 1, y: 1, pageX: 1, pageY: 1, hit: {} }, onClose: vi.fn() }), root); });
  expect(labels()).toEqual(["Back", "Forward", "Reload", "Ask the agent about this page", "More…"]);
  await press("More…");
  // The page's own word on its feed arrives a moment after the menu opens, and the row follows it.
  await vi.waitFor(() => { expect(labels()).toContain(FOLLOW); });
  const at = labels().indexOf("Save page to Notes");
  expect(labels().slice(at, at + 3)).toEqual(["Save page to Notes", SAVE, FOLLOW]);
  await press(FOLLOW);
  expect(openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.articles", view: "main", slot: "pane", params: { add: "https://harbourline.example/feed" } });
});

it("a private tab has neither", async () => {
  await lookForArticles(0);
  tabs.value = { activeId: "a", tabs: [{ id: "a", url: "https://blog.a.example/", title: "Diary", private: true, agent: false }] };
  await act(async () => { render(h(PageActions, { tabId: "a", onDone: () => true }), root); });
  expect(labels()).not.toContain(SAVE);
  expect(labels()).not.toContain(FOLLOW);
  expect(evalIn).not.toHaveBeenCalled();
});

it("the band's menu lists what it is told, after Save page to Notes, with the same words", () => {
  const input: ToolbarInput = {
    url: "https://a.example/", title: "A", isPrivate: false, agentHeld: false, agentDriving: false, web: true, loading: false, engineName: "Built-in", tabCount: 1,
    bookmarked: false, reader: "off", zoom: 1, downloadsBusy: 0, downloadsUnseen: 0, closedCount: 0, inspectable: false, standalone: false, canShare: true, walkthroughOn: false,
    canSnooze: true, snoozed: [], hasPrivateTabs: false, hosted: true, hostedTabs: false,
  };
  const after = (i: ToolbarInput) => { const l = toolbarMenu(i).map((m) => m.label); const at = l.indexOf("Save page to Notes"); return l.slice(at + 1, at + 3); };
  expect(after({ ...input, articles: { save: true, follow: true } })).toEqual([SAVE, FOLLOW]);
  expect(after({ ...input, articles: { save: true, follow: false } })).toEqual([SAVE, "Run a recipe on this page…"]);
  expect(after(input)).toEqual(["Run a recipe on this page…", "Notes about this page"]);
  expect(toolbarMenu({ ...input, web: false, articles: { save: true, follow: true } }).some((m) => m.label === SAVE)).toBe(false);
});
