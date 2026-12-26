// @vitest-environment happy-dom
// The Browser's More menu and Tabs menu stay inside the menu budget (docs/dev/SIMPLE_FIRST.md): about ten rows, then one More…
// row that shows the rest in place. Nothing is removed: every row of the app's menu is one press away. The band keeps one page
// item at rest (the rest wait in More under "This page"), and the pill names an engine only when the app says it differs.
import { afterEach, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { BandLeft, BandRight, capPageItems, menuPieces, tidyMenu } from "./BrowserBand";
import { parseToolbarState, type ToolbarItem, type ToolbarMenuEntry } from "@mini/types/toolbar";
import type { SbEntry } from "../state/sidebarModel";
import { MENU_BUDGET, MORE_LABEL } from "./menuFold";
import { must } from "../testSupport";

const sb = vi.hoisted(() => ({ entries: null as unknown as { value: SbEntry[] } }));
vi.mock("../state/sidebar", async (orig) => {
  const { signal } = await import("@preact/signals");
  sb.entries = signal<SbEntry[]>([]);
  return { ...(await orig<Record<string, unknown>>()), entries: sb.entries };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./bridge", async (orig) => {
  const m = await orig<typeof import("./bridge")>();
  return { ...m, frameById: (id: string) => ({ itemId: id, appId: "dev.mini.browser", win: {}, ready: true }), callFrame: vi.fn(async () => ({ output: { ok: true } })) };
});

const APP_MENU: ToolbarMenuEntry[] = [
  { id: "menu:newPrivate", label: "New private tab" },
  { id: "menu:reopen", label: "Reopen closed tab", disabled: true },
  { id: "s1", kind: "sep" },
  { id: "menu:history", label: "History" },
  { id: "menu:bookmarks", label: "Bookmarks" },
  { id: "s2", kind: "sep" },
  { id: "zoom", kind: "zoom", label: "Zoom", sub: "100%" },
  { id: "menu:copyLink", label: "Copy link" },
  { id: "menu:openSystem", label: "Open in system browser" },
  { id: "menu:find", label: "Find in page" },
  { id: "page:askPage", label: "Ask Agent about Page" },
  { id: "page:notePage", label: "Save Page to Notes" },
  { id: "menu:inspect", label: "Developer Tools" },
  { id: "s3", kind: "sep" },
  { id: "t1", kind: "title", label: "Snooze this tab" },
  { id: "snooze:tonight", label: "Tonight" },
  { id: "snooze:tomorrow", label: "Tomorrow" },
  { id: "s6", kind: "sep" },
  { id: "menu:closeUnpinned", label: "Close unpinned tabs", danger: true },
  { id: "menu:newTab", label: "New tab (said twice)" },
];
const ITEMS: ToolbarItem[] = [
  { id: "menu:newTab", title: "New tab", icon: "plus", default: "menu" },
  { id: "menu:share", title: "Send to…", icon: "send", default: "menu" },
  { id: "bookmark", title: "Bookmark this page", icon: "star", default: "band" },
  { id: "downloads", title: "Downloads, 1 in progress", icon: "download", default: "band", dot: "busy" },
  { id: "readerSettings", title: "Reader settings", icon: "reader", default: "band", text: "Reader", live: true },
  { id: "zoomItem", title: "Zoom 125 percent. Reset zoom", icon: "search", default: "band", text: "125%", live: true },
];
const stateOf = (over: Record<string, unknown> = {}) => must(parseToolbarState({
  v: 1, url: "https://example.com/", text: "example.com", security: "secure", web: true, private: false, agent: false, canBack: true, canForward: true,
  loading: false, tabs: 3, items: ITEMS, menu: APP_MENU, ...over,
}));
const viewOf = (over: Record<string, unknown> = {}, tabChip = false) => ({ itemId: "b1", appId: "dev.mini.browser", state: stateOf(over), tier: "full" as const, solo: false, tabChip });

let root: HTMLElement | null = null;
afterEach(() => {
  if (root) { render(null, root); root.remove(); root = null; }
  document.querySelectorAll("#mini-overlay-root").forEach((n) => { n.remove(); });
  sb.entries.value = [];
});
const mount = (node: ComponentChild) => {
  root = document.createElement("div");
  document.body.append(root);
  act(() => render(node, must(root)));
};
const rowsOf = (label: string) => [...document.querySelectorAll<HTMLElement>(`[role="menu"][aria-label="${label}"] [role="menuitem"]`)];
const words = (label: string) => rowsOf(label).map((r) => must(r.textContent).trim());
const pressRow = (label: string, text: string) => act(() => { must(rowsOf(label).find((r) => must(r.textContent).includes(text))).click(); });

it("More keeps at most ten rows at rest, and More… shows every row of the app's menu in place", () => {
  mount(h(BandRight, { view: viewOf(), fit: null, hidden: false, pane: null }));
  act(() => { must(document.querySelector<HTMLElement>('[data-testid="band-more"]')).click(); });
  const rest = words("More");
  expect(rest.length).toBeLessThanOrEqual(MENU_BUDGET);
  expect(rest.at(-1)).toBe(MORE_LABEL);
  expect(rest).toContain("Send to…"); // the page to any app is one press away
  pressRow("More", MORE_LABEL);
  const all = words("More");
  expect(all).not.toContain(MORE_LABEL);
  // Every pressable row of the app's menu is there (the zoom row is its own group), each once; disabled rows are left out.
  for (const e of APP_MENU.filter((x) => !x.kind && !x.disabled && x.id !== "menu:newTab")) expect(all).toContain(e.label);
  expect(all).not.toContain("Reopen closed tab");
  expect(all.filter((w) => w.startsWith("New tab"))).toEqual(["New tab"]);
  expect(all).toContain("Customise toolbar…");
  expect(document.querySelector('[role="menu"][aria-label="More"] [aria-label="Zoom"]')).not.toBeNull();
  // The keyboard lands on the first row More… showed.
  expect(document.activeElement?.getAttribute("role")).toBe("menuitem");
  expect(rest).not.toContain(must(document.activeElement?.textContent).trim());
});

it("More folds again when it closes", () => {
  mount(h(BandRight, { view: viewOf(), fit: null, hidden: false, pane: null }));
  const more = must(document.querySelector<HTMLElement>('[data-testid="band-more"]'));
  act(() => { more.click(); });
  pressRow("More", MORE_LABEL);
  act(() => { more.click(); });
  act(() => { more.click(); });
  expect(words("More")).toContain(MORE_LABEL);
});

it("a short menu shows whole, with no More… row", () => {
  mount(h(BandRight, { view: viewOf({ items: [], menu: APP_MENU.slice(0, 5) }), fit: null, hidden: false, pane: null }));
  act(() => { must(document.querySelector<HTMLElement>('[data-testid="band-more"]')).click(); });
  expect(words("More")).toEqual(["New private tab", "History", "Bookmarks", "Customise toolbar…"]);
});

it("the band keeps one page item at rest, the one that applies most, and More lists the rest under This page", () => {
  mount(h(BandRight, { view: viewOf(), fit: null, hidden: false, pane: null }));
  const band = [...document.querySelectorAll<HTMLElement>(".bb-right [data-item]")].map((b) => b.dataset.item);
  expect(band).toEqual(["bookmark", "downloads"]);
  act(() => { must(document.querySelector<HTMLElement>('[data-testid="band-more"]')).click(); });
  const menu = must(document.querySelector('[role="menu"][aria-label="More"]'));
  expect(must(menu.querySelector(".sec-title")).textContent).toBe("This page");
  const [first, second] = words("More");
  expect(first?.startsWith("Reader settings")).toBe(true);
  expect(second?.startsWith("Zoom 125 percent")).toBe(true);
});

it("an item the person put in the top bar stays there, beside the one the band picks", () => {
  const band = ITEMS.filter((it) => it.default === "band");
  const { shown, moved } = capPageItems(band, new Set(["zoomItem"]));
  expect(shown.map((it) => it.id)).toEqual(["bookmark", "downloads", "zoomItem"]);
  expect(moved.map((it) => it.id)).toEqual(["readerSettings"]);
  // With nothing in progress, the passing word (Reader ready) comes before the rest, in the person's order.
  const quiet = capPageItems(band.filter((it) => it.id !== "downloads"), new Set());
  expect(quiet.shown.map((it) => it.id)).toEqual(["bookmark", "readerSettings"]);
  expect(quiet.moved.map((it) => it.id)).toEqual(["zoomItem"]);
});

it("tidies the app's menu: no separator at an end or twice, no heading without rows", () => {
  const ids = tidyMenu([{ id: "a", kind: "sep" }, { id: "x", label: "X" }, { id: "b", kind: "sep" }, { id: "c", kind: "sep" }, { id: "t", kind: "title", label: "T" }, { id: "d", kind: "sep" }, { id: "y", label: "Y" }, { id: "e", kind: "sep" }, { id: "t2", kind: "title", label: "T2" }]).map((e) => e.id);
  expect(ids).toEqual(["x", "d", "y"]);
});

it("the Tabs menu lists the first ten tabs, and More… shows the rest in place", () => {
  sb.entries.value = Array.from({ length: 14 }, (_, i) => ({ id: `t${i}`, appId: "dev.mini.browser", kind: "tab", title: `Tab ${i}` }) as unknown as SbEntry);
  mount(h(BandRight, { view: viewOf({}, true), fit: null, hidden: false, pane: null }));
  act(() => { must(document.querySelector<HTMLElement>('[data-testid="band-tabs"]')).click(); });
  const rest = words("Tabs");
  expect(rest.filter((w) => w.startsWith("Tab "))).toHaveLength(10);
  expect(rest).toContain(MORE_LABEL);
  expect(rest.some((w) => w.startsWith("New tab"))).toBe(true);
  pressRow("Tabs", MORE_LABEL);
  expect(words("Tabs").filter((w) => w.startsWith("Tab "))).toHaveLength(14);
  expect(document.activeElement?.textContent).toContain("Tab 10");
});

it("never draws the engine in the pill: its tooltip says it, and only when the app says it differs from the default", () => {
  const pill = (over: Record<string, unknown>) => {
    if (root) { render(null, root); root.remove(); }
    mount(h(BandLeft, { view: viewOf(over), fit: { forward: true, pill: 320, shown: [], overflow: [] }, hidden: false }));
    return must(document.querySelector('[data-testid="band-pill"]'));
  };
  const tip = (p: Element) => must(p.querySelector(".bb-text")).getAttribute("title");
  // The Browser leaves `engine` out when the tab is in the person's default engine (badgeFor).
  expect(tip(pill({}))).toBe("https://example.com/");
  const p = pill({ engine: "Chromium" });
  expect(p.textContent).not.toContain("Chromium");
  expect(tip(p)).toBe("https://example.com/ · Opened in Chromium");
  const both = pill({ engine: "Chromium", private: true });
  expect([...both.querySelectorAll(".bb-tag")].map((t) => t.textContent)).toEqual(["Private"]);
  expect(tip(both)).toBe("https://example.com/ · Opened in Chromium");
});

const GROUPED: ToolbarMenuEntry[] = [
  { id: "menu:newPrivate", label: "New private tab" }, { id: "menu:history", label: "History" }, { id: "menu:bookmarks", label: "Bookmarks" },
  { id: "zoom", kind: "zoom", label: "Zoom", sub: "100%" }, { id: "menu:find", label: "Find in page" }, { id: "menu:readLater", label: "Read later" }, { id: "menu:copyLink", label: "Copy link" },
  { id: "s5", kind: "sep" },
  { id: "g:share", kind: "title", fold: true, label: "Share with others", icon: "users" },
  ...Array.from({ length: 8 }, (_, i) => ({ id: `share:${i}`, label: `Share way ${i}` })),
  { id: "g:dev", kind: "title", fold: true, label: "For developers", icon: "code" },
  { id: "menu:inspect", label: "Developer tools" }, { id: "menu:inspectPick", label: "Inspect element…" },
  { id: "g:one", kind: "title", fold: true, label: "A group of one", icon: "code" },
  { id: "menu:only", label: "The only row" },
  { id: "s6", kind: "sep" },
  { id: "menu:closePrivate", label: "Close all private tabs", danger: true },
];
const GROUP_ITEMS: ToolbarItem[] = [
  { id: "menu:newTab", title: "New tab", icon: "plus", default: "menu" },
  { id: "closeTab", title: "Close tab", icon: "x", default: "menu", rare: true },
  { id: "menu:share", title: "Send to…", icon: "send", default: "menu" },
  { id: "engine", title: "How Mini browses", icon: "cpu", default: "menu", rare: true },
];
const openMore = () => act(() => { must(document.querySelector<HTMLElement>('[data-testid="band-more"]')).click(); });

it("everyday rows stand first; what the app calls rare, and its groups by name, wait behind More…", () => {
  localStorage.clear();
  mount(h(BandRight, { view: { ...viewOf({ items: GROUP_ITEMS, menu: GROUPED }), appId: "dev.mini.first" }, fit: null, hidden: false, pane: null }));
  openMore();
  const rest = words("More");
  for (const w of ["New tab", "Send to…", "New private tab", "History", "Bookmarks", "Find in page"]) expect(rest).toContain(w);
  expect(rest).not.toContain("Close tab");
  expect(rest).not.toContain("How Mini browses");
  pressRow("More", MORE_LABEL);
  const all = words("More");
  for (const w of ["Close tab", "How Mini browses", "Copy link", "Share with others", "For developers", "Close all private tabs"]) expect(all).toContain(w);
  // The keyboard lands on the first row More… showed, and a group shows its name only.
  expect(document.activeElement?.textContent).toContain("Close tab");
  expect(all).not.toContain("Share way 0");
  expect(all).not.toContain("Developer tools");
  // A group of one row is that row.
  expect(all).toContain("The only row");
  expect(all).not.toContain("A group of one");
});

it("a group opens in place, one at a time, every row in it is there, and the last one is open again next time", () => {
  localStorage.clear();
  const view = { ...viewOf({ items: GROUP_ITEMS, menu: GROUPED }), appId: "dev.mini.second" };
  mount(h(BandRight, { view, fit: null, hidden: false, pane: null }));
  openMore();
  pressRow("More", MORE_LABEL);
  pressRow("More", "Share with others");
  expect(words("More").filter((w) => w.startsWith("Share way"))).toHaveLength(8);
  pressRow("More", "For developers");
  expect(words("More")).toContain("Inspect element…");
  expect(words("More").some((w) => w.startsWith("Share way"))).toBe(false);
  openMore(); // closes
  openMore();
  expect(words("More")).not.toContain("Inspect element…");
  pressRow("More", MORE_LABEL);
  expect(words("More")).toContain("Inspect element…");
});

it("cuts the menu at its groups: a group ends at the next heading or separator, and a plain heading stays a heading", () => {
  const pieces = menuPieces([{ id: "a", label: "A" }, { id: "g", kind: "title", fold: true, label: "G" }, { id: "b", label: "B" }, { id: "c", label: "C" }, { id: "t", kind: "title", label: "T" }, { id: "d", label: "D" }]);
  expect(pieces.map((p) => ("row" in p ? p.row.id : [p.group.id, ...p.rows.map((r) => r.id)]))).toEqual(["a", ["g", "b", "c"], "t", "d"]);
});

it("keeps what the app says about groups and rare items through the shell's check, and nothing else in their place", () => {
  const s = must(parseToolbarState({ v: 1, menu: [{ id: "g", kind: "title", label: "G", fold: true }, { id: "h", kind: "title", label: "H", fold: "yes" }, { id: "x", label: "X", fold: true }], items: [{ id: "a", title: "A", icon: "x", default: "menu", rare: true }, { id: "b", title: "B", icon: "x", default: "menu", rare: 1 }] }));
  expect(s.menu.map((e) => e.fold)).toEqual([true, undefined, undefined]);
  expect(s.items.map((e) => e.rare)).toEqual([true, undefined]);
});

it("a row that asks something next hands the keyboard to the app's frame; a row that is done leaves it on More", async () => {
  const menu: ToolbarMenuEntry[] = [{ id: "menu:addToCollection", label: "Add to collection…" }, { id: "menu:copyLink", label: "Copy link" }];
  mount(h("div", null, h(BandRight, { view: viewOf({ items: [], menu }), fit: null, hidden: false, pane: null }), h("iframe", { title: "Browser", "data-item": "b1" })));
  const more = must(document.querySelector<HTMLElement>('[data-testid="band-more"]')), frame = must(document.querySelector("iframe"));
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 60)); });
  more.focus();
  act(() => { more.click(); });
  pressRow("More", "Copy link");
  await settle();
  expect(document.activeElement).toBe(more);
  act(() => { more.click(); });
  pressRow("More", "Add to collection…");
  await settle();
  expect(document.activeElement).toBe(frame);
});

it("the star pops when the page it was pressed for is saved, and never for a page that was saved before", () => {
  const played: Element[] = [];
  HTMLElement.prototype.animate = function (this: HTMLElement) { played.push(this); return {} as Animation; } as never;
  try {
    const draw = (url: string, saved: boolean) => h(BandRight, { view: viewOf({ url, items: [{ id: "bookmark", title: "Bookmark", icon: "star", default: "band", active: saved }] }), fit: null, hidden: false, pane: null });
    const star = () => must(document.querySelector<HTMLElement>('[data-item="bookmark"]'));
    const to = (url: string, saved: boolean) => act(() => render(draw(url, saved), must(root)));
    mount(draw("https://a.example/", false));
    act(() => star().click()); // the Browser asks for a name first, and it is given up
    to("https://b.example/", true);
    expect(played).toEqual([]);
    to("https://c.example/", false);
    act(() => star().click());
    to("https://c.example/", true);
    expect(played).toEqual([star().querySelector(".bb-ii")]);
  } finally { delete (HTMLElement.prototype as { animate?: unknown }).animate; }
});
