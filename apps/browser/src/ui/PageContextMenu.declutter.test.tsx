// A calm page right-click (docs/dev/SIMPLE_FIRST.md): a plain page shows its daily rows at rest, and every other row is one
// "More…" away, in the same menu.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";

const pages = signal<Record<string, Record<string, unknown>>>({});
const tabs = signal<{ activeId: string; tabs: Record<string, unknown>[] }>({ activeId: "a", tabs: [] });
const reopenTab = vi.fn(), inspectTab = vi.fn();
vi.mock("../pages", () => ({ pages, evalIn: vi.fn(), control: vi.fn(), inspectTab, reopenTab }));
vi.mock("../state", () => ({ tabs, settings: { value: {} } }));
vi.mock("../mini", () => ({ mini: { context: { workspace: "w" }, intents: { send: vi.fn() } } }));
const setReadPage = vi.fn(async (_tab: unknown, on: boolean) => ({ on }));
vi.mock("../agentReadPages", async (original) => ({ ...await original<typeof import("../agentReadPages")>(), setReadPage }));
vi.mock("../live", () => ({ quietToast: vi.fn() }));
vi.mock("../tabActions", () => ({ copyText: vi.fn(), openTab: vi.fn(), splitTab: vi.fn() }));
vi.mock("../shell", () => ({ postShell: vi.fn() }));
const saveLinkForLater = vi.fn(async (_url: string, _from: unknown) => true);
vi.mock("../readLater", () => ({ saveLinkForLater }));
vi.mock("../siteLayoutLive", () => ({ editSite: vi.fn(), revertSite: vi.fn(), siteEditCount: () => 0 }));
vi.mock("./common", () => ({ Popup: ({ children }: { children: preact.ComponentChildren }) => h("div", { role: "menu" }, children) }));
const { PageContextMenu } = await import("./PageContextMenu");
const { capturePageActionSource } = await import("../integrations");
const { engines } = await import("../engines/registry");
type Engine = (typeof engines.value)[number];

const engine = (id: string, builtIn: boolean, inspect?: boolean): Engine => ({
  id, builtIn, family: builtIn ? "webkit" : "chromium", label: id, installed: true, downloaded: true, available: true,
  ...(inspect === undefined ? {} : { features: { automation: { inspect } } }),
} as Engine);
const tab = { id: "a", url: "https://harbourline.example/news", title: "Harbour", private: false, agent: false };
let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  tabs.value = { activeId: "a", tabs: [tab] };
  pages.value = { a: { adapter: "system", engine: "system", wvId: "wv1", loadCompletion: 1 } };
  engines.value = [engine("system", true), engine("chromium", false)];
  reopenTab.mockClear(); inspectTab.mockClear();
});
afterEach(() => { render(null, root); root.remove(); engines.value = []; });

const rows = () => [...root.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const labels = () => rows().map((b) => b.textContent?.trim() ?? "");
const has = (label: string) => labels().some((l) => l.startsWith(label));
const show = (hit: Record<string, unknown> = {}, extra: { onTranslate?: () => void; onUsePage?: () => void } = {}) => {
  const source = capturePageActionSource("a") as NonNullable<ReturnType<typeof capturePageActionSource>>;
  act(() => render(h(PageContextMenu, { menu: { tabId: "a", source, x: 10, y: 10, pageX: 10, pageY: 10, hit }, onClose: vi.fn(), ...extra }), root));
};
const more = () => act(() => { rows().find((b) => b.textContent?.trim() === "More…")?.click(); });

it("shows a plain page's daily rows at rest, at most seven", () => {
  show();
  expect(labels()).toEqual(["Back", "Forward", "Reload", "Ask the agent about this page", "More…"]);
  expect(labels().length).toBeLessThanOrEqual(7);
});

it("reveals the page actions, the layout rows and the inspector under More…, and focuses the first revealed row", async () => {
  pages.value = { a: { adapter: "offscreen", engine: "chromium", wvId: "wv1", loadCompletion: 1 } };
  show();
  for (const l of ["Save page to Notes", "Run a recipe on this page…", "Where you used this page", "Change this site's layout…", "Developer tools", "Inspect element"]) expect(has(l)).toBe(false);
  more();
  for (const l of ["Save page to Notes", "Run a recipe on this page…", "Where you used this page", "Change this site's layout…", "Developer tools", "Inspect element"]) expect(has(l)).toBe(true);
  expect(has("More…")).toBe(false);
  expect(document.activeElement?.textContent?.trim()).toBe("Save page to Notes");
  await act(async () => { rows().find((b) => b.textContent?.trim().startsWith("Developer tools"))?.click(); });
  expect(inspectTab).toHaveBeenCalledOnce();
});

it("blocks held Enter in the expanded menu without blocking a fresh choice or the next menu", () => {
  const byLabel = (label: string) => {
    const item = rows().find((row) => row.textContent?.trim() === label);
    if (!item) throw new Error(`No menu item: ${label}`);
    return item;
  };
  const enter = (item: HTMLElement, repeat: boolean) => {
    const e = new KeyboardEvent("keydown", { key: "Enter", repeat, cancelable: true, bubbles: true });
    item.dispatchEvent(e);
    return e.defaultPrevented;
  };
  show();
  more();
  const first = byLabel("Save page to Notes");
  const next = byLabel("Where you used this page");
  expect(document.activeElement).toBe(first);
  expect(enter(first, true)).toBe(true);
  next.focus();
  expect(enter(next, true)).toBe(true);
  expect(enter(next, false)).toBe(false);
  show();
  expect(enter(byLabel("More…"), true)).toBe(false);
});

it("offers what is on the page under More…, only where Main hands in a way (Labs, Add from a page)", async () => {
  show(); more(); expect(has("Add from this page…")).toBe(false);
  render(null, root);
  const onUsePage = vi.fn();
  show({}, { onUsePage }); expect(has("Add from this page…")).toBe(false);
  more();
  await act(async () => { rows().find((b) => b.textContent?.trim() === "Add from this page…")?.click(); });
  expect(onUsePage).toHaveBeenCalledOnce();
});

it("hides the inspector rows where the page cannot be inspected", () => {
  engines.value = [engine("system", true), engine("chromium", false, false)];
  pages.value = { a: { adapter: "offscreen", engine: "chromium", wvId: "wv1", loadCompletion: 1 } };
  show();
  more();
  expect(has("Developer tools")).toBe(false);
  expect(has("Inspect element")).toBe(false);
});

it("offers selection rows only with a selection: Copy and Ask at rest, the rest under More…", () => {
  show();
  more();
  for (const l of ["Copy", "Ask the agent about the selection", "Save selection to Notes", "Open selection in Editor", "Read selection aloud"]) expect(labels()).not.toContain(l);
  render(null, root);
  show({ selectionText: "The ferry taught the town to wait." });
  expect(labels()).toContain("Copy");
  expect(labels()).toContain("Ask the agent about the selection");
  expect(labels()).not.toContain("Save selection to Notes");
  more();
  for (const l of ["Save selection to Notes", "Open selection in Editor", "Read selection aloud"]) expect(labels()).toContain(l);
});

it("offers Send to… for the selected words: at rest where there is room, else under More…, and never in a private tab", () => {
  const send = () => labels().find((l) => l.startsWith("Send to…"));
  show();
  expect(send()).toBeUndefined();
  show({ selectionText: "tides" });
  expect(send()).toBe("Send to…, The words you selected");
  expect(labels().length).toBeLessThanOrEqual(10);
  more();
  expect(labels().filter((l) => l.startsWith("Send to…"))).toHaveLength(1);
  render(null, root);
  show({ selectionText: "tides", linkUrl: "https://link.example/" });
  expect(send()).toBeUndefined();
  more();
  expect(send()).toBeDefined();
  render(null, root);
  tabs.value = { activeId: "a", tabs: [{ ...tab, private: true }] };
  show({ selectionText: "tides" }); more();
  expect(send()).toBeUndefined();
});

it("offers Translate page under More… only where the Browser says it may (Labs)", async () => {
  show();
  more();
  expect(has("Translate page")).toBe(false);
  render(null, root);
  const onTranslate = vi.fn();
  show({}, { onTranslate });
  expect(has("Translate page")).toBe(false);
  more();
  await act(async () => { rows().find((b) => b.textContent?.trim() === "Translate page")?.click(); });
  expect(onTranslate).toHaveBeenCalledOnce();
});

it("keeps Open link in split pane under More… on a link", () => {
  show({ linkUrl: "https://link.example/" });
  for (const l of ["Preview link", "Open link in new tab", "Copy link address"]) expect(labels()).toContain(l);
  expect(labels()).not.toContain("Open link in split pane");
  more();
  expect(labels()).toContain("Open link in split pane");
});

it("saves a link for later without opening it, inside the menu's budget, and offers it nowhere in a private tab", async () => {
  const row = () => rows().find((b) => b.textContent?.trim() === "Read link later");
  show({ linkUrl: "https://link.example/" });
  expect(labels().length).toBeLessThanOrEqual(10);
  await act(async () => { row()?.click(); });
  expect(saveLinkForLater).toHaveBeenCalledExactlyOnceWith("https://link.example/", tab);
  // With a selection the menu is long already, so the row waits under More….
  show({ linkUrl: "https://link.example/", selectionText: "tides" });
  expect(row()).toBeUndefined();
  more();
  expect(row()).toBeDefined();
  render(null, root);
  tabs.value = { activeId: "a", tabs: [{ ...tab, private: true }] };
  show({ linkUrl: "https://link.example/" });
  more();
  expect(row()).toBeUndefined();
});

it("offers Reopen in Built-in only for a page in another engine, when more than one engine exists", async () => {
  show();
  more();
  expect(labels()).not.toContain("Reopen in Built-in");
  render(null, root);
  pages.value = { a: { adapter: "offscreen", engine: "chromium", wvId: "wv1", loadCompletion: 1 } };
  show();
  more();
  await act(async () => { rows().find((b) => b.textContent?.trim() === "Reopen in Built-in")?.click(); });
  expect(reopenTab).toHaveBeenCalledExactlyOnceWith("a", { engine: "system" });
  render(null, root);
  engines.value = [engine("chromium", false)];
  show();
  more();
  expect(labels()).not.toContain("Reopen in Built-in");
});

it("starts at rest again on a new right-click", () => {
  show();
  more();
  expect(has("Save page to Notes")).toBe(true);
  show();
  expect(has("Save page to Notes")).toBe(false);
  expect(labels()).toContain("More…");
});

it("marks a page that agents can only read from under More…, and not in a private tab", async () => {
  const label = "Agents can only read this page";
  const row = () => [...root.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((b) => b.textContent?.trim().startsWith(label));
  setReadPage.mockClear();
  show();
  expect(row()).toBeUndefined();
  more();
  await act(async () => { row()?.click(); });
  expect(setReadPage).toHaveBeenCalledExactlyOnceWith(tab, true);
  render(null, root);
  tabs.value = { activeId: "a", tabs: [{ ...tab, private: true }] };
  show(); more();
  expect(row()).toBeUndefined();
});

it("every row has an icon, so the words line up and a row is found at a glance", () => {
  show({ linkUrl: "https://harbourline.example/a", selectionText: "winter train", srcUrl: "https://harbourline.example/a.png", mediaType: "image" }, { onTranslate: vi.fn() });
  more();
  expect(rows().length).toBeGreaterThan(12);
  expect(rows().filter((r) => !r.querySelector("svg")).map((r) => r.textContent)).toEqual([]);
});
