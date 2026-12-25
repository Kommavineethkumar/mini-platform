// @vitest-environment happy-dom
// The Browser's bar in the top band (docs/design/browser-chrome-in-topbar.md): it takes the title's place with a domain pill, carries the
// app's page items and one More menu, opens an address field with suggestions, hands the band to the right view among several panes,
// steps aside in narrow windows, and sends every press back to the app as a `toolbar.*` command.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Frame } from "./Frame";
import { BandLeft, STOP_DELAY_MS } from "./BrowserBand";
import { bindShellHooks, handleNativePageFocus } from "../state/menusCore";
import { apps, focusedId, layout, sidebarCollapsed, toasts, winW } from "../state/store";
import { entries, lensFor, sidebarEntries, sidebarLayoutEntries } from "../state/sidebar";
import { emptyLayout, type ShellLayout, type ViewItem } from "../state/layout";
import { PASTE_MAX_SHELL, addressPalette, addressRequest, multipane, storedItems, toolbarStates } from "../state/toolbar";
import { PILL_ICON_ONLY, parseSuggestions, parseToolbarState } from "@mini/types/toolbar";
import { backdropHeld, occlusionReasons } from "../state/occlusion";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const sent: { item: string; name: string; args: Record<string, unknown> }[] = [];
let suggestRows: unknown[] = [];
vi.mock("./bridge", async (orig) => {
  const m = await orig<typeof import("./bridge")>();
  return {
    ...m,
    frameById: (id: string) => ({ itemId: id, appId: "dev.mini.browser", win: {}, ready: true }),
    callFrame: vi.fn(async (ctx: { itemId: string }, name: string, args: Record<string, unknown>) => {
      sent.push({ item: ctx.itemId, name, args });
      return { output: name === "toolbar.suggest" ? { rows: suggestRows } : { ok: true } };
    }),
  };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null, FrameSlot: () => null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "tool", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }], actions: [] } });
const web: ViewItem = { id: "b1", appId: "dev.mini.browser", viewId: "main", slot: "pane" };
const web2: ViewItem = { id: "b2", appId: "dev.mini.browser", viewId: "main", slot: "pane" };
const notes: ViewItem = { id: "n1", appId: "dev.mini.notes", viewId: "main", slot: "pane" };

const state = (over: Record<string, unknown> = {}) => must(parseToolbarState({
  v: 1, url: "https://github.com/mini/pull/18", text: "github.com", security: "secure", web: true, private: false, agent: false, canBack: true, canForward: false, loading: false, tabs: 3,
  items: [{ id: "bookmark", title: "Bookmark this page", icon: "star", default: "band" }, { id: "reader", title: "Reader mode", icon: "reader", default: "menu" }, { id: "zoom", title: "Reset zoom", icon: "search", default: "band", text: "125%", live: false }],
  menu: [{ id: "menu:newTab", label: "New tab", icon: "plus" }, { id: "s", kind: "sep" }, { id: "zoom", kind: "zoom", label: "Zoom", sub: "100%" }],
  ...over,
}));

let root: HTMLElement;
const show = (l: ShellLayout) => act(() => { layout.value = l; });
const publish = (id: string, s = state()) => act(() => { toolbarStates.value = { ...toolbarStates.value, [id]: s }; });
const q = <T extends Element = HTMLElement>(sel: string) => root.querySelector<T>(sel);
const calls = (name: string) => sent.filter((c) => c.name === name);
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 90)); });
// Stop replaces Reload only after a load has run STOP_DELAY_MS (a quick load never flashes it): wait for that.
const stopDelay = () => act(async () => { await new Promise((r) => setTimeout(r, STOP_DELAY_MS + 40)); });

beforeEach(() => {
  sent.length = 0; suggestRows = []; addressPalette.value = true;
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [app("dev.mini.browser", "Browser"), app("dev.mini.notes", "Notes")] as never;
  winW.value = 1400; sidebarCollapsed.value = false; multipane.value = true; storedItems.value = {};
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Frame, {}), root));
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  layout.value = emptyLayout(); toolbarStates.value = {}; apps.value = []; focusedId.value = null;
  document.querySelectorAll("#mini-overlay-root").forEach((n) => n.remove());
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

it("takes the title's place with a domain pill, and keeps the page items beside the island", () => {
  show({ mode: 1, items: [web] });
  expect(q(".bb-left")).toBeNull(); // nothing published yet: the pane keeps its own bar
  publish("b1");
  expect(q(".bb-left")).not.toBeNull();
  expect(q(".topband .tb-title.solo")).toBeNull();
  expect(must(q(".bb-pill .bb-t")).textContent).toBe("github.com");
  expect(must(q('[aria-label="Back"]')).hasAttribute("disabled")).toBe(false);
  // Forward shows only when there is somewhere to go.
  expect(q('[aria-label="Forward"]')).toBeNull();
  publish("b1", state({ canForward: true }));
  expect(must(q('[aria-label="Forward"]')).hasAttribute("disabled")).toBe(false);
  // Items placed in the band show; the menu's items and the ones with nothing to say do not.
  expect([...root.querySelectorAll<HTMLElement>(".bb-right [data-item]")].map((b) => b.dataset.item)).toEqual(["bookmark"]);
  expect(q(".tb-center")).not.toBeNull(); // Mini | Voice stays in the middle
});

it("tells the app to step its own bar aside, and to take it back when the band lets go", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  await tick();
  expect(calls("toolbar.hosted").at(-1)).toMatchObject({ item: "b1", args: { on: true } });
  act(() => { toolbarStates.value = {}; });
  expect(q(".bb-left")).toBeNull();
});

it("moves only this app's tabs between the sidebar and strip without discarding them", () => {
  try {
    sidebarEntries.value = [
      { appId: web.appId, id: "doc", kind: "tab", order: 0, title: "Docs" },
      { appId: notes.appId, id: "other", kind: "tab", order: 1, title: "Other" },
    ];
    show({ mode: 1, items: [web] });
    const ids = () => sidebarLayoutEntries.value.map(e => e.id);
    const live = entries.value;
    publish("b1", state({ tabStrip: "auto" }));
    expect(ids()).toContain("doc");
    act(() => { sidebarCollapsed.value = true; });
    expect(ids()).toEqual(["other"]);
    expect(entries.value).toBe(live);
    expect(q('[data-testid="band-tabs"]')).toBeNull();
    publish("b1", state({ tabStrip: "never" }));
    expect(ids()).toContain("doc");
    expect(q('[data-testid="band-tabs"]')).not.toBeNull();
    act(() => { sidebarCollapsed.value = false; });
    publish("b1", state({ tabStrip: "always" }));
    expect(ids()).toEqual(["other"]);
    expect(entries.value).toBe(live);
    expect(q(".th-workspace")).toBeNull();
    expect(lensFor(web.appId)).toBe("day");
    show({ mode: 2, items: [web, notes] });
    expect(ids()).toEqual(["other"]);
    expect(entries.value).toBe(live);
    publish("b1", state({ tabStrip: "auto" }));
    expect(ids()).toContain("doc");
  } finally { sidebarEntries.value = []; sidebarCollapsed.value = false; }
});

it("hosts a solo pane's tabs only while the focused sidebar shows them", async () => {
  try {
    sidebarEntries.value = [{ appId: web.appId, id: "doc", kind: "tab", order: 0, title: "Docs" }];
    show({ mode: 1, items: [web] });
    publish("b1");
    await tick();
    const toggle = () => must(q<HTMLButtonElement>(".th-workspace button"));
    expect(toggle().textContent).toBe("Show everything");
    expect(calls("toolbar.hosted").at(-1)?.args.tabs).toBe(true);
    publish("b1", state({ hosted: true, hostedTabs: true }));
    act(() => toggle().click());
    await tick();
    expect(toggle().textContent).toBe("Show only tabs");
    expect(calls("toolbar.hosted").at(-1)?.args.tabs).toBe(false);
    act(() => toggle().click());
    publish("b1", state({ hosted: true, hostedTabs: true }));
    show({ mode: 2, items: [web, notes] });
    await tick();
    expect(calls("toolbar.hosted").at(-1)?.args.tabs).toBe(false);
  } finally { sidebarEntries.value = []; }
});

it("does not repeat itself once the app reports that it heard", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  await tick();
  expect(calls("toolbar.hosted")).toHaveLength(1);
  publish("b1", state({ hosted: true }));
  await act(async () => { await new Promise((r) => setTimeout(r, 1400)); });
  expect(calls("toolbar.hosted")).toHaveLength(1);
});

it("says it again when the app's state disagrees, as a reloaded or restored view's does", async () => {
  show({ mode: 1, items: [web] });
  publish("b1", state({ hosted: true }));
  await tick();
  expect(calls("toolbar.hosted")).toHaveLength(0); // already as wanted
  publish("b1", state()); // the document came back fresh and shows its own bar again
  await tick();
  expect(calls("toolbar.hosted").at(-1)).toMatchObject({ item: "b1", args: { on: true } });
});

it("a Browser that is parked while another app is shown comes back hosted, without its own bar flashing", async () => {
  show({ mode: 1, items: [web] });
  publish("b1", state({ hosted: true }));
  show({ mode: 1, items: [notes] }); // the Browser leaves the layout; its frame is parked, not closed
  await tick();
  expect(q(".bb-left")).toBeNull();
  expect(calls("toolbar.hosted")).toHaveLength(0); // nobody told the parked view to bring its bar back
  expect(toolbarStates.value.b1).toBeDefined(); // and its state was kept: it will not publish again
  show({ mode: 1, items: [web] });
  expect(q(".bb-left")).not.toBeNull();
  await tick();
  expect(calls("toolbar.hosted")).toHaveLength(0); // it still hides its bar: nothing to say
});

it("presses go back to the app as commands", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  act(() => must(q<HTMLButtonElement>('[aria-label="Back"]')).click());
  act(() => must(q<HTMLButtonElement>('[aria-label="Reload"]')).click());
  act(() => must(q<HTMLButtonElement>('[data-item="bookmark"]')).click());
  expect(calls("toolbar.item").map((c) => c.args.id)).toEqual(["back", "reload", "bookmark"]);
  publish("b1", state({ loading: true }));
  await stopDelay(); // Stop shows once the load has run a moment
  act(() => must(q<HTMLButtonElement>('[aria-label="Stop loading"]')).click());
  expect(must(calls("toolbar.item").at(-1)).args.id).toBe("stop");
});

it("hides the pane-count buttons where only one pane can exist, and keeps them where several can", () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  expect(q('.tb-layouts [aria-label="2 panes"]')).not.toBeNull();
  expect(q('.tb-layouts [aria-label="3 panes"]')).toBeNull();
  expect(q('.tb-layouts [aria-label="Arrange and saved layouts"]')).not.toBeNull();
  act(() => { winW.value = 1050; });
  expect(q(".bb-left")).not.toBeNull();
  expect(q(".tb-layouts")).toBeNull();
});

it("narrows in steps: Forward leaves first, then the band lets go below 720 px", () => {
  show({ mode: 1, items: [web] });
  publish("b1", state({ canForward: true }));
  expect(q('[aria-label="Forward"]')).not.toBeNull();
  act(() => { winW.value = 900; });
  expect(q('[aria-label="Forward"]')).toBeNull(); // compact: Forward is in More
  expect(q(".bb-left")).not.toBeNull();
  act(() => { winW.value = 700; });
  expect(q(".bb-left")).toBeNull(); // the app keeps its own bar
});

it("More lists what did not fit or was placed in the menu, the app's own menu, and Customise", () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  act(() => must(q<HTMLButtonElement>('[data-testid="band-more"]')).click());
  const menu = must(document.querySelector('[role="menu"][aria-label="More"]'));
  expect(menu.textContent).toContain("Reader mode");
  expect(menu.textContent).toContain("New tab");
  expect(menu.textContent).toContain("Customise toolbar…");
  act(() => must([...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => must(b.textContent).includes("Reader mode"))).click());
  expect(must(calls("toolbar.item").at(-1)).args.id).toBe("reader");
});

it("a lone Browser's own pane controls (pop out, view options) live in More, so the band has one menu button less", () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  expect(q(".topband .tb-view")).toBeNull();
  act(() => must(q<HTMLButtonElement>('[data-testid="band-more"]')).click());
  const menu = must(document.querySelector('[role="menu"][aria-label="More"]'));
  // Its rows are in the View options menu, so More does not list two of them a second time.
  for (const own of ["Open in new window", "Open beside"]) expect(menu.textContent).not.toContain(own);
  act(() => must([...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => must(b.textContent).includes("View options"))).click());
  expect(must(document.querySelector('[role="menu"][aria-label="View options"]')).textContent).toContain("Close view");
  for (const own of ["Open in new window", "Open beside"]) expect(must(document.querySelector('[role="menu"][aria-label="View options"]')).textContent).toContain(own);
});

it("with several panes each pane keeps its own header, so More does not repeat the view controls", () => {
  show({ mode: 2, items: [web, notes] });
  publish("b1");
  act(() => { focusedId.value = "b1"; });
  act(() => must(q<HTMLButtonElement>('[data-testid="band-more"]')).click());
  expect(must(document.querySelector('[role="menu"][aria-label="More"]')).textContent).not.toContain("Open in new window");
});

it("the person's placement moves an item between the band and the menu", () => {
  show({ mode: 1, items: [web] });
  storedItems.value = { "toolbar.items.dev.mini.browser": { place: { reader: "band", bookmark: "menu" } } };
  publish("b1");
  expect([...root.querySelectorAll<HTMLElement>(".bb-right [data-item]")].map((b) => b.dataset.item)).toEqual(["reader"]);
});

it("the pill opens an address field; typing asks the app for suggestions; Return commits what was typed", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  const text = must(q<HTMLButtonElement>(".bb-text"));
  // It opens a field in place, not a dialog: no popup claim, only whether the field is open.
  expect(text.hasAttribute("aria-haspopup")).toBe(false);
  expect(text.getAttribute("aria-expanded")).toBe("false");
  act(() => text.click());
  const input = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  expect(input.value).toBe("https://github.com/mini/pull/18");
  // One polite status is there before any result, so the first count is announced; the list is only named once it exists.
  const status = must(q<HTMLElement>(".bb-addr [role=status]"));
  expect(status.textContent).toBe("");
  expect(input.hasAttribute("aria-controls")).toBe(false);
  suggestRows = [{ kind: "history", title: "GitHub", url: "https://github.com/", label: "History", top: true }, { kind: "search", title: "Search for gi", url: "https://s.test/?q=gi", label: "Search the web" }];
  act(() => { input.value = "gi"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await tick();
  expect(must(calls("toolbar.suggest").at(-1)).args).toEqual({ text: "gi" });
  expect(root.querySelectorAll('[role="option"]')).toHaveLength(2);
  expect(q(".bb-addr [role=status]")).toBe(status);
  expect(status.textContent).toBe("2 suggestions");
  expect(input.getAttribute("aria-controls")).toBe("bb-list");
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(must(calls("toolbar.commit").at(-1)).args).toEqual({ text: "gi", row: null, alt: false, meta: false });
  expect(q('[data-testid="band-address"]')).toBeNull(); // closed
});

it("a page the app offers by its bare address says why it is offered", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const input = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  suggestRows = [{ kind: "url", title: "pier.test/times", url: "https://pier.test/times", label: "Go", sub: "Linked in Harbor walk · Note" }];
  act(() => { input.value = "harbor"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await tick();
  expect(must(q('[role="option"]')).textContent).toContain("Linked in Harbor walk · Note");
});

describe("searching one site from the address field", () => {
  const site = (over: Record<string, unknown> = {}) => ({ kind: "site", title: "Search Wikipedia", url: "https://en.wikipedia.org/", label: "Press Tab", scope: { id: "wikipedia", name: "Wikipedia", tab: true, ...over } });
  const web1 = { kind: "search", title: "wiki", url: "https://s.test/?q=wiki", label: "Search the web", complete: "wikitravel.test/" };
  const open = () => {
    show({ mode: 1, items: [web] });
    publish("b1");
    act(() => must(q<HTMLButtonElement>(".bb-text")).click());
    return must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  };
  const input = () => must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  const put = (value: string) => act(() => { input().value = value; input().dispatchEvent(new Event("input", { bubbles: true })); });
  const key = (k: string, over: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...over });
    act(() => { input().dispatchEvent(e); });
    return e.defaultPrevented;
  };
  const chip = () => q<HTMLButtonElement>(".bb-scope");

  it("Tab on the site's word starts it, the words go with its id, and Backspace at the start ends it", async () => {
    open();
    suggestRows = [web1, site()];
    put("wiki"); await tick();
    // Offered, not started: the text is still the person's own.
    expect(chip()).toBeNull();
    expect(must(q(".bb-foot")).textContent).toContain("search Wikipedia");
    suggestRows = [{ kind: "history", title: "red pandas", url: "https://en.wikipedia.org/?s=red%20pandas", label: "Searched before" }];
    expect(key("Tab")).toBe(true);
    expect(must(chip()).textContent).toBe("Wikipedia");
    expect([input().value, input().getAttribute("aria-label"), input().placeholder]).toEqual(["", "Search Wikipedia", "Search Wikipedia"]);
    await tick();
    expect(must(calls("toolbar.suggest").at(-1)).args).toEqual({ text: "", scope: "wikipedia" });
    expect(root.querySelectorAll('[role="option"]')).toHaveLength(1);
    expect(key("Backspace")).toBe(true);
    expect([chip(), input().value]).toEqual([null, "wiki"]);
    suggestRows = [site()]; await tick();
    key("Tab"); suggestRows = []; put("red pandas");
    act(() => input().setSelectionRange(3, 3));
    expect(key("Backspace")).toBe(false);
    key("Enter");
    expect(must(calls("toolbar.commit").at(-1)).args).toEqual({ text: "red pandas", row: null, scope: "wikipedia", alt: false, meta: false });
  });

  it("Tab pressed before the rows came back waits for them, and only an exact word takes it", async () => {
    open();
    suggestRows = [web1, site()];
    put("wiki");
    expect(key("Tab")).toBe(true);
    expect(chip()).toBeNull();
    await tick();
    expect(chip()?.textContent).toBe("Wikipedia");
    act(() => must(chip()).click());
    expect(chip()).toBeNull();
    // A site the text only begins: Tab finishes the address, as before.
    suggestRows = [web1, site({ tab: false })];
    put("wik"); await tick();
    key("Tab");
    expect([chip(), input().value]).toEqual([null, "wikitravel.test/"]);
  });

  it("picking the row starts it with the words already typed, and an ordinary commit says nothing of a site", async () => {
    open();
    suggestRows = [web1, site({ tab: false, text: "red pandas" })];
    put("wiki red pandas"); await tick();
    act(() => must([...root.querySelectorAll<HTMLElement>('[role="option"]')].at(-1)).click());
    expect(calls("toolbar.commit")).toHaveLength(0);
    expect([chip()?.textContent, input().value]).toEqual(["Wikipedia", "red pandas"]);
    act(() => must(chip()).click());
    expect(input().value).toBe("red pandas");
    key("Enter");
    expect(must(calls("toolbar.commit").at(-1)).args).toEqual({ text: "red pandas", row: null, alt: false, meta: false });
  });

  it("takes a site only in the shape it knows", () => {
    const parse = (scope: unknown) => parseSuggestions({ rows: [{ ...web1, scope }] })[0]?.scope;
    expect(parse({ id: "h:shop.test:8080", name: "Shop", text: "ink", tab: true, more: 1 })).toEqual({ id: "h:shop.test:8080", name: "Shop", text: "ink", tab: true });
    for (const bad of [null, "wikipedia", { id: "wikipedia" }, { id: "a b", name: "x" }, { id: 4, name: "x" }, { id: "x", name: " " }]) expect(parse(bad)).toBeUndefined();
  });
});

it("a row the app gave a note wears it, and the footer says what Return does there", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const input = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  const type = async (value: string) => { act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); }); await tick(); };
  suggestRows = [{ kind: "history", title: "Tide ledger", url: "https://tide.test/ledger", label: "History", top: true, enter: true, note: { text: "2 changes since Tue", title: "Changed since Tue: 2 paragraphs added. Enter opens the page at the change." } }, { kind: "search", title: "ledger", url: "https://s.test/?q=ledger", label: "Search the web" }];
  await type("led");
  const notes = [...root.querySelectorAll<HTMLElement>(".bb-sug .bb-note")];
  expect(notes.map((n) => n.textContent)).toEqual(["2 changes since Tue"]);
  expect(must(notes[0]).closest('[role="option"]')?.textContent).toContain("Tide ledger");
  expect(must(q(".bb-foot")).textContent).toContain("open at the change");
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  expect(must(q(".bb-foot")).textContent).not.toContain("open at the change");
  // A noted row that a plain Return would not open (the typed words win): the footer says "go" until the highlight is moved onto it.
  suggestRows = [{ kind: "history", title: "Tide ledger", url: "https://tide.test/ledger", label: "History", top: true, note: { text: "2 changes since Tue", title: "Changed since Tue." } }, { kind: "search", title: "ledger", url: "https://s.test/?q=ledger", label: "Search the web", enter: true }];
  await type("ledge");
  expect(root.querySelectorAll(".bb-sug .bb-note")).toHaveLength(1);
  expect(must(q(".bb-foot")).textContent).toMatch(/(↵|Enter) go/);
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  expect(must(q(".bb-foot")).textContent).toContain("open at the change");
  // Without a note (the lab off, or nothing unseen) the rows are as they were.
  suggestRows = [{ kind: "history", title: "Tide ledger", url: "https://tide.test/ledger", label: "History", top: true }];
  await type("ledg");
  expect(root.querySelectorAll(".bb-sug .bb-note")).toHaveLength(0);
  expect(must(q(".bb-foot")).textContent).toMatch(/(↵|Enter) go/);
  // The footer names this computer's keys: words on key caps on Windows, plain glyphs on a Mac.
  vi.stubGlobal("navigator", { platform: "Win32", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", maxTouchPoints: 0 });
  await type("led");
  expect([...must(q(".bb-foot")).querySelectorAll(".kbd")].map((k) => k.textContent)).toEqual(expect.arrayContaining(["Enter", "Alt+Enter", "Ctrl+Enter"]));
  vi.stubGlobal("navigator", { platform: "MacIntel", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 0 });
  await type("ledg");
  expect(must(q(".bb-foot")).textContent).toContain("↵ go⌥↵ open beside⌘↵ ask the agent");
  vi.unstubAllGlobals();
});

it("BRW-02: a question's \"Ask Mini\" row leads with the agent's mark, the footer says Return asks, and Return hands the row back", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const input = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  const words = "why do ferries run on the half hour?";
  suggestRows = [{ kind: "ask", title: `Ask Mini: ${words}`, url: "", label: "Ask Mini", enter: true }, { kind: "search", title: words, url: "https://s.test/?q=ferries", label: "Search the web" }];
  act(() => { input.value = words; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await tick();
  const options = [...root.querySelectorAll<HTMLElement>('[role="option"]')];
  expect(options.map((o) => o.textContent)).toEqual([expect.stringContaining(`Ask Mini: ${words}`), expect.stringContaining("Search the web")]);
  expect(must(q(".bb-foot")).textContent).toMatch(/(↵|Enter) ask Mini/);
  // Moving onto the search row: Return goes there instead.
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  expect(must(q(".bb-foot")).textContent).toMatch(/(↵|Enter) go/);
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true })); });
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(must(calls("toolbar.commit").at(-1)).args).toEqual({ text: words, row: { kind: "ask", title: `Ask Mini: ${words}`, url: "", label: "Ask Mini", enter: true }, alt: false, meta: false });
});

it("a job row says Return starts it and that it runs in the background, and Return hands the row back", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const input = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  const words = "find the ferry times for Sunday";
  const job = { kind: "job", title: `Let Mini do it: ${words}`, url: "", label: "In the background" };
  suggestRows = [{ kind: "search", title: words, url: "https://s.test/?q=ferries", label: "Search the web", enter: true }, job];
  act(() => { input.value = words; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await tick();
  expect(must(q(".bb-foot")).textContent).toMatch(/(↵|Enter) go/);
  // Return keeps its meaning until the person moves to the job.
  for (let i = 0; i < 2 && !/start it/.test(must(q(".bb-foot")).textContent ?? ""); i++) act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  expect(must(q(".bb-foot")).textContent).toMatch(/(↵|Enter) start it/);
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(must(calls("toolbar.commit").at(-1)).args).toMatchObject({ text: words, row: job, meta: false });
});

it("leaves modified arrows to text editing in the hosted address instead of selecting history", async () => {
  show({ mode: 1, items: [web] });
  publish("b1", state({ tabId: "current" }));
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const input = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  suggestRows = [
    { kind: "history", title: "Visible match", url: "https://match.example/", label: "History", enter: true },
    { kind: "history", title: "Different page", url: "https://other.example/", label: "History" },
  ];
  await act(async () => {
    input.value = "research notes";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await tick();
  expect(input.getAttribute("aria-activedescendant")).toBe("bb-sug-0");
  for (const key of ["ArrowUp", "ArrowDown"]) {
    for (const mods of [{ shiftKey: true }, { altKey: true }, { ctrlKey: true }, { metaKey: true }]) {
      const e = new KeyboardEvent("keydown", { key, ...mods, bubbles: true, cancelable: true });
      await act(() => { input.dispatchEvent(e); });
      expect(e.defaultPrevented).toBe(false);
      expect(input.getAttribute("aria-activedescendant")).toBe("bb-sug-0");
    }
  }
  await act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(calls("toolbar.commit")).toEqual([
    { item: "b1", name: "toolbar.commit", args: { text: "research notes", row: null, alt: false, meta: false, tabId: "current" } },
  ]);
});

it("commits the latest top-band address once instead of opening a stale suggestion", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const input = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  const type = (value: string) => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); };
  const enter = () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  suggestRows = [{ kind: "history", title: "Old", url: "https://old.test/", label: "History", top: true }];
  act(() => type("old"));
  await tick();
  const stale = must(q<HTMLElement>('[role="option"]'));
  act(() => { type("https://new.test/path"); stale.click(); enter(); enter(); });
  expect(calls("toolbar.commit").map(c => c.args)).toEqual([{ text: "https://new.test/path", row: null, alt: false, meta: false }]);
  expect(q('[data-testid="band-address"]')).toBeNull();
});

it("completes a suggestion only with plain Tab and leaves tab switching to the shell", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const input = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  suggestRows = [{ kind: "history", title: "A", url: "https://a.test/", label: "History", complete: "a.test" }];
  act(() => { input.value = "a"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await tick();
  const tab = (mods: KeyboardEventInit) => act(() => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true, ...mods }));
  });
  for (const mods of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) {
    tab(mods);
    expect(input.value).toBe("a");
  }
  tab({});
  expect(input.value).toBe("a.test");
});

it("a page the team collected has the team's sign, not the globe of a plain address", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const input = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  suggestRows = [{ kind: "url", title: "a.test", url: "https://a.test/", label: "Open" }, { kind: "team", title: "Tide tables", url: "https://b.test/", label: "From the team" }];
  act(() => { input.value = "x"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await tick();
  const signs = [...document.querySelectorAll('[data-testid="band-address"] [role="option"] svg')].map((e) => e.innerHTML);
  expect(signs).toHaveLength(2);
  expect(signs[1]).not.toBe(signs[0]);
});

it("moving the highlight commits that row; Escape closes, and gives the page the keyboard back", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const input = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  suggestRows = [{ kind: "history", title: "A", url: "https://a.test/", label: "History", top: true }, { kind: "tab", title: "B", url: "https://b.test/", label: "Open tab", tabId: "t7" }];
  act(() => { input.value = "x"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await tick();
  act(() => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, altKey: true }));
  });
  expect(must(calls("toolbar.commit").at(-1)).args).toMatchObject({ row: { kind: "tab", tabId: "t7" }, alt: true });

  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const again = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  act(() => { again.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(q('[data-testid="band-address"]')).toBeNull();
  await tick();
  expect(must(calls("toolbar.item").at(-1)).args.id).toBe("focusPage");
});

it("centers a new tab address request inside the browser pane", async () => {
  addressPalette.value = true;
  show({ mode: 1, items: [web] });
  publish("b1", state({ tabId: "blank", url: "mini://newtab", tabStrip: "auto" }));
  const pane = must(q<HTMLElement>("#pane-b1"));
  vi.spyOn(pane, "getBoundingClientRect").mockReturnValue(new DOMRect(240, 48, 640, 720));
  act(() => { addressRequest.value = { itemId: "b1", n: addressRequest.peek().n + 1 }; });
  await tick();
  const palette = must(q<HTMLElement>(".bb-addr"));
  expect(palette.style.left).toBe("560px");
  expect(palette.style.width).toBe("608px");
  expect(q<HTMLElement>(".bb-start-cover")?.style.left).toBe("240px");
  expect(q(".bb-start-cover[data-strip]")).toBeNull();
  publish("b1", state({ tabId: "blank", url: "mini://newtab", tabStrip: "always" }));
  expect(q(".bb-start-cover[data-strip]")).not.toBeNull();
  act(() => must(q<HTMLButtonElement>(".bb-tab-scope")).click());
  await tick();
  expect(calls("toolbar.suggest").at(-1)?.args.text).toBe("@tabs ");
  expect(q(".bb-addr [role=status]")?.textContent).toBe("No matching tabs");
  const input = must(q<HTMLInputElement>(".bb-field input"));
  const repeat = new KeyboardEvent("keydown", { key: "t", metaKey: true, bubbles: true, cancelable: true });
  act(() => { input.dispatchEvent(repeat); });
  expect(repeat.defaultPrevented).toBe(true);
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(calls("toolbar.commit")).toHaveLength(0);
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(q(".bb-start-cover")).toBeNull();
});

describe.each([true, false])("tab search Enter with centered mode %s", centered => {
  it.each(["pending", "empty", "edited", "dismissed", "switched", "composing", "ready", "hovered"])("uses only the current match (%s)", async kind => {
    addressPalette.value = centered;
    show({ mode: 1, items: [web] });
    publish("b1", state({ tabStrip: "auto", tabId: "source" }));
    act(() => must(q<HTMLButtonElement>(".bb-text")).click());
    const input = must(q<HTMLInputElement>(".bb-field input"));
    const type = (value: string) => act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
    const key = (key: string) => act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
    suggestRows = kind === "empty" ? [] : ["first", "second"].map(tabId => ({
      kind: "tab", title: tabId, tabId, url: `https://${tabId}.test/`, label: "Open tab",
    }));
    type("@tabs review");
    if (kind === "ready" || kind === "hovered") await tick();
    if (kind === "hovered") act(() => { must(q<HTMLElement>("#bb-sug-1")).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
    key("Enter");
    if (kind === "edited") type("@tabs revised");
    if (kind === "dismissed") key("Escape");
    if (kind === "switched") publish("b1", state({ tabStrip: "auto", tabId: "other" }));
    if (kind === "composing") act(() => { input.dispatchEvent(new Event("compositionstart", { bubbles: true })); });
    await tick();
    const commits = calls("toolbar.commit");
    if (!["pending", "ready", "hovered"].includes(kind)) {
      expect(commits).toHaveLength(0);
      expect(q(".bb-field input")).toBe(kind === "dismissed" || kind === "switched" ? null : input);
      if (kind === "empty") expect(q(".bb-addr [role=status]")?.textContent).toBe("No matching tabs");
    } else {
      expect(commits).toHaveLength(1);
      expect(must(commits[0]).args).toMatchObject({ tabId: "source", row: { tabId: kind === "hovered" ? "second" : "first" } });
    }
  });
});

it("toggles local tab search without losing the typed query", async () => {
  show({ mode: 1, items: [web] });
  publish("b1", state({ tabStrip: "auto" }));
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  await tick();
  const input = must(q<HTMLInputElement>(".bb-field input"));
  const toggle = must(q<HTMLButtonElement>(".bb-tab-scope"));
  act(() => { input.value = "review"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  act(() => toggle.click());
  expect(input.value).toBe("@tabs review");
  expect(toggle.getAttribute("aria-pressed")).toBe("true");
  act(() => toggle.click());
  expect(input.value).toBe("review");
  expect(document.activeElement).toBe(input);
});

it.each([true, false])("shows recent pages before editing, with centered mode %s", async (centered) => {
  addressPalette.value = centered;
  show({ mode: 1, items: [web] });
  publish("b1", state({ tabId: "tab1" }));
  suggestRows = [{ kind: "history", title: "Recent", url: "https://recent.test/", label: "History" }];
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  await tick();
  const address = must(q<HTMLInputElement>(".bb-field input"));
  expect(address.value).toBe(state().url);
  expect(q(".bb-addr")?.classList.contains("centered")).toBe(centered);
  expect(calls("toolbar.suggest").map(c => c.args)).toEqual([{ text: "", tabId: "tab1" }]);
  expect(q('[role="option"]')?.textContent).toContain("Recent");
  expect(address.hasAttribute("aria-activedescendant")).toBe(false);
  act(() => {
    for (const key of ["ArrowDown", "Enter"]) address.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
  expect(calls("toolbar.commit").at(-1)?.args.row).toMatchObject({ url: "https://recent.test/" });
});

it("keeps the address in place and exposes Stop until loading finishes", async () => {
  show({ mode: 1, items: [web] });
  publish("b1", state({ loading: true }));
  const pill = must(q(".bb-pill"));
  expect(pill.getAttribute("aria-busy")).toBe("true");
  expect(pill.querySelector(".mini-spin")).toBeNull();
  expect(pill.querySelector(".bb-lock")).toBeNull();
  await stopDelay(); // Stop waits a moment so a quick load never flashes it
  expect(q('[aria-label="Stop loading"]')).not.toBeNull();
  publish("b1");
  expect(q(".bb-pill")).toBe(pill);
  expect(pill.getAttribute("aria-busy")).toBe("false");
  expect(q('[aria-label="Reload"]')).not.toBeNull();
});

it("draws the lock only as a not-secure warning, and the title after the host with a rule", () => {
  show({ mode: 1, items: [web] });
  publish("b1", state({ title: "Pull request 18" }));
  // D83: a secure page shows no lock; the lock is only the not-secure warning.
  expect(q(".bb-lock")).toBeNull();
  expect(must(q(".bb-pill .bb-t")).textContent).toBe("github.com");
  expect(must(q(".bb-pill .bb-title")).textContent).toBe("Pull request 18");
  expect(q(".bb-pill .bb-rule")).not.toBeNull();
  publish("b1", state({ security: "insecure" }));
  expect(q(".bb-pill .bb-lock.sec-insecure svg")).not.toBeNull();
  expect(q(".bb-pill .bb-title")).toBeNull();
  // Hover says what the warning means, the same words a screen reader hears; the address names it too.
  const lock = must(q<HTMLElement>(".bb-lock"));
  expect(lock.title).toBe(lock.getAttribute("aria-label"));
  expect(lock.title).toMatch(/not secure/);
  expect(must(q(".bb-text")).getAttribute("aria-label")).toMatch(/^Address: github\.com, not secure\./);
});

it("warns a private tab that its connection is not secure too", () => {
  show({ mode: 1, items: [web] });
  publish("b1", state({ private: true, security: "insecure" }));
  expect(q(".bb-pill.private .bb-lock.sec-insecure svg")).not.toBeNull();
  expect(must(q(".bb-text")).getAttribute("aria-label")).toMatch(/, not secure/);
  publish("b1", state({ private: true, security: "secure" }));
  expect(q(".bb-lock")).toBeNull();
  expect(must(q(".bb-text")).getAttribute("aria-label")).not.toMatch(/not secure/);
});

it("the page items toolbar moves focus with the arrow keys, Home and End", () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  const bar = must(q<HTMLElement>('.bb-right[role="toolbar"]'));
  const buttons = [...bar.querySelectorAll<HTMLButtonElement>("button")].filter((b) => !b.disabled);
  expect(buttons.length).toBeGreaterThan(1);
  const key = (k: string, opts: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...opts });
    act(() => { (document.activeElement as HTMLElement).dispatchEvent(e); });
    return e;
  };
  must(buttons[0]).focus();
  expect(key("ArrowRight").defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(buttons[1]);
  key("ArrowLeft");
  expect(document.activeElement).toBe(buttons[0]);
  key("End");
  expect(document.activeElement).toBe(buttons.at(-1));
  key("Home");
  expect(document.activeElement).toBe(buttons[0]);
  // A modified arrow is someone else's shortcut: the toolbar leaves it alone.
  expect(key("ArrowRight", { metaKey: true }).defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(buttons[0]);
});

it("control budget: at rest the band keeps at most six controls around the address, the rest wait in More", () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  const controls = [...root.querySelectorAll<HTMLElement>(".bb-left button, .bb-right button")].filter((b) => !b.closest(".bb-pill"));
  const names = controls.map((b) => b.getAttribute("aria-label") ?? b.textContent ?? "");
  // Forward only when it can go; the bookmark is in the DOM and the tab order but waits at rest until hover, focus or a bookmark.
  expect(names).toEqual(["Back", "Reload", "Bookmark this page", "More"]);
  expect(must(q('[data-item="bookmark"]')).getAttribute("data-rest")).toBe("hover");
  expect(must(q(".bb-right")).hasAttribute("data-rest-scope")).toBe(true);
  expect(controls.length).toBeLessThanOrEqual(6);
  expect(q(".bb-pill")).not.toBeNull();
  expect(controls.some((b) => /^More/.test(b.getAttribute("aria-label") ?? ""))).toBe(true);
  // A bookmarked page keeps its lit star in view.
  publish("b1", state({ items: [{ id: "bookmark", title: "Edit bookmark", icon: "star", default: "band", active: true }] }));
  expect(must(q('[data-item="bookmark"]')).hasAttribute("data-rest")).toBe(false);
});

it("⌘L from the app opens the address field", () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  act(() => { addressRequest.value = { itemId: null, n: addressRequest.value.n + 1 }; });
  expect(q('[data-testid="band-address"]')).not.toBeNull();
});

it("several panes: the band follows the focused Browser and keeps it while focus is on another pane", () => {
  show({ mode: 2, items: [web, web2, notes].slice(0, 2) });
  publish("b1", state({ text: "one.test" }));
  publish("b2", state({ text: "two.test" }));
  act(() => { focusedId.value = "b2"; });
  expect(must(q(".bb-pill .bb-t")).textContent).toBe("two.test");
  act(() => { focusedId.value = "b1"; });
  expect(must(q(".bb-pill .bb-t")).textContent).toBe("one.test");
  // With the setting off, several panes keep their own bars.
  act(() => { multipane.value = false; });
  expect(q(".bb-left")).toBeNull();
});

it("a Browser beside another app keeps the band when focus moves to the other app", () => {
  show({ mode: 2, items: [web, notes] });
  publish("b1");
  act(() => { focusedId.value = "b1"; });
  expect(q(".bb-left")).not.toBeNull();
  act(() => { focusedId.value = "n1"; });
  expect(q(".bb-left")).not.toBeNull();
  expect(must(q(".bb-pill .bb-t")).textContent).toBe("github.com");
});

it("drops the app's own top-bar action strip while the band carries its bar (no New tab or Reader twice)", () => {
  show({ mode: 1, items: [web] });
  expect(q('[data-testid="topbar-actions"]')).toBeNull();
  publish("b1");
  expect(q('[data-testid="topbar-actions"]')).toBeNull();
});

it.each(["element", "window"] as const)("closes address suggestions when the Browser address loses %s focus without a shell pointer event", async (kind) => {
  show({ mode: 1, items: [web] });
  publish("b1");
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const input = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  expect(document.activeElement).toBe(input);
  suggestRows = [{ kind: "history", title: "Fixture", url: "https://fixture.test/", label: "History" }];
  act(() => { input.value = "fixture"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await tick();
  expect(q('[role="listbox"]')).not.toBeNull();
  if (kind === "element") {
    const outside = must(q<HTMLButtonElement>('[aria-label="Reload"]'));
    act(() => { outside.focus(); });
    expect(document.activeElement).toBe(outside);
  } else {
    act(() => { window.dispatchEvent(new Event("blur")); });
  }
  expect(q('[data-testid="band-address"]')).toBeNull();
  expect(calls("toolbar.commit")).toHaveLength(0);
  expect(calls("toolbar.item")).toHaveLength(0);
});

// Look again (Browser Labs) in place of Reload: the app says what Reload is on this page; the band draws it and sends the app's own id.
const LOOK = { id: "lookAgain", label: "Look again: reload and show what changed since you last looked", title: "Look again (⌘R): reload and show what changed. Option-click to only reload.", dot: true };

it("draws Reload as Look again with its label and dot when the app says so, and a press sends the app's own command", () => {
  show({ mode: 1, items: [web] });
  publish("b1", state({ reload: LOOK }));
  expect(q('[aria-label="Reload"]')).toBeNull();
  const b = must(q<HTMLButtonElement>(`[aria-label="${LOOK.label}"]`));
  expect(b).not.toBeNull();
  expect(must(b.parentElement).classList.contains("bb-left")).toBe(true); // straight in the group, so each frame's button rules apply
  expect(b.title).toBe(LOOK.title);
  expect(b.querySelector(".bb-dot.reload")).not.toBeNull();
  act(() => { b.click(); });
  expect(calls("toolbar.item").at(-1)).toMatchObject({ item: "b1", args: { id: "lookAgain" } });
});

it("Option-click on Look again only reloads, as the Browser's own button does", () => {
  show({ mode: 1, items: [web] });
  publish("b1", state({ reload: LOOK }));
  act(() => { must(q<HTMLButtonElement>(`[aria-label="${LOOK.label}"]`)).dispatchEvent(new MouseEvent("click", { bubbles: true, altKey: true })); });
  expect(calls("toolbar.item").at(-1)).toMatchObject({ args: { id: "reload" } });
});

it("an app that says nothing keeps plain Reload; while loading it is Stop; a built-in page gets no Look again", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  act(() => { must(q<HTMLButtonElement>('[aria-label="Reload"]')).click(); });
  expect(calls("toolbar.item").at(-1)).toMatchObject({ args: { id: "reload" } });
  expect(q('[data-testid="band-reload-as"]')).toBeNull();
  publish("b1", state({ reload: LOOK, loading: true }));
  await stopDelay(); // Stop shows once the load has run a moment
  expect(q('[aria-label="Stop loading"]')).not.toBeNull();
  expect(q('[data-testid="band-reload-as"]')).toBeNull();
  publish("b1", state({ reload: LOOK, web: false, url: "mini://history" }));
  expect(must(q('[aria-label="Reload"]')).hasAttribute("disabled")).toBe(true);
  expect(q('[data-testid="band-reload-as"]')).toBeNull();
});

// Look again's change chip: the Browser's own chip sits in the bar that stepped aside for the band, so the band draws it by the pill.
const CHANGES = { id: "lookAgainChanges", label: "Changed since Tue: 2 paragraphs added, 1 removed", count: 3 };

it("draws the change chip by the pill with the count, the app's sentence as its name, and a press sends the app's own id", () => {
  show({ mode: 1, items: [web] });
  publish("b1", state({ changes: CHANGES }));
  const b = must(q<HTMLButtonElement>('[data-testid="band-changes"]'));
  expect(b).not.toBeNull();
  expect(b.closest(".bb-left")).not.toBeNull();
  expect(must(b.parentElement).classList.contains("bb-left")).toBe(false); // wrapped, so frames' nav button rules leave it alone
  expect(b.getAttribute("aria-label")).toBe(CHANGES.label);
  expect(b.title).toBe(CHANGES.label);
  expect(b.textContent).toBe("3");
  expect(b.getAttribute("aria-expanded")).toBe("false");
  act(() => { b.click(); });
  expect(calls("toolbar.item").at(-1)).toMatchObject({ item: "b1", args: { id: "lookAgainChanges" } });
  // The app opened its panel: the chip says so.
  publish("b1", state({ changes: { ...CHANGES, open: true } }));
  expect(must(q('[data-testid="band-changes"]')).getAttribute("aria-expanded")).toBe("true");
  expect(must(q('[data-testid="band-changes"]')).classList.contains("on")).toBe(true);
});

it("no change chip when the app says nothing, while loading, or on a built-in page", () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  expect(q('[data-testid="band-changes"]')).toBeNull();
  publish("b1", state({ changes: CHANGES, loading: true }));
  expect(q('[data-testid="band-changes"]')).toBeNull();
  publish("b1", state({ changes: CHANGES, web: false, url: "mini://history" }));
  expect(q('[data-testid="band-changes"]')).toBeNull();
  publish("b1", state({ changes: CHANGES }));
  expect(q('[data-testid="band-changes"]')).not.toBeNull();
});

it("the pill makes room for the change chip", () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  // The address is content-wide now (L1), so the room it is allowed is its max-width, not a fixed width.
  const before = parseFloat(must(q<HTMLElement>('[data-testid="band-pill"]')).style.maxWidth);
  publish("b1", state({ changes: CHANGES }));
  const after = parseFloat(must(q<HTMLElement>('[data-testid="band-pill"]')).style.maxWidth);
  expect(Number.isFinite(before) && Number.isFinite(after)).toBe(true);
  expect(after).toBeLessThan(before);
});

// Engine as a lens was a Labs switch, now gone. An older Browser with it saved on may still send the field.
it("never rings or marks the pill for an engine, even when an older Browser still sends its lens", () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  const plain = must(q<HTMLElement>('[data-testid="band-pill"]')).outerHTML;
  const lens = { id: "engine", kind: "chromium", name: "Chromium", label: "Engine lens: Chromium." };
  publish("b1", must(parseToolbarState({ ...state(), lens })));
  expect(must(q<HTMLElement>('[data-testid="band-pill"]')).outerHTML).toBe(plain);
});

// An app can say an item is an empty place (the Browser's extension-shaped hole, Labs): the band draws that one dashed, and only that one.
it("draws a hollow item with the hollow class, keeps its name and press, and leaves every other item as it was", () => {
  show({ mode: 1, items: [web] });
  const hole = { id: "exthole", title: "An extension would fill this place. Show what in Mini does the same job", icon: "puzzle", default: "band", text: "Extension" };
  publish("b1", state({ items: [{ id: "bookmark", title: "Bookmark this page", icon: "star", default: "band" }, { ...hole, hollow: true }] }));
  const piece = must(q<HTMLButtonElement>('[data-item="exthole"]'));
  expect(piece.classList.contains("hollow")).toBe(true);
  expect(piece.getAttribute("aria-label")).toBe(hole.title);
  expect(must(q<HTMLButtonElement>('[data-item="bookmark"]')).classList.contains("hollow")).toBe(false);
  act(() => piece.click());
  expect(calls("toolbar.item").length).toBe(1);
  publish("b1", state({ items: [hole] }));
  expect(must(q<HTMLButtonElement>('[data-item="exthole"]')).classList.contains("hollow")).toBe(false);
});

it("retires the old address draft when a themed band follows another Browser pane", () => {
  const el = document.createElement("div");
  document.body.append(el);
  const draw = (itemId: string, url: string) => render(h(BandLeft, {
    view: { itemId, appId: "dev.mini.browser", state: state({ url, text: url }), tier: "full", solo: false, tabChip: false },
    fit: null, hidden: false, part: "address",
  }), el);
  try {
    act(() => draw("b1", "https://fixture-a.example/"));
    act(() => must(el.querySelector<HTMLButtonElement>(".bb-text")).click());
    const old = must(el.querySelector<HTMLInputElement>('[aria-label="Address and search"]'));
    act(() => {
      old.value = "https://unfinished.example/";
      old.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => draw("b2", "https://fixture-b.example/"));
    expect(el.querySelector('[aria-label="Address and search"]')).toBeNull();
    act(() => void old.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(calls("toolbar.commit")).toEqual([]);
    act(() => must(el.querySelector<HTMLButtonElement>(".bb-text")).click());
    const fresh = must(el.querySelector<HTMLInputElement>('[aria-label="Address and search"]'));
    expect(fresh.value).toBe("https://fixture-b.example/");
    act(() => void fresh.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(calls("toolbar.commit")).toEqual([expect.objectContaining({ item: "b2", args: expect.objectContaining({ text: "https://fixture-b.example/" }) })]);
  } finally {
    act(() => render(null, el));
    el.remove();
  }
});

it("a blank tab keeps its width floor only while the address shows text: an icon-only pill has no blank class and no max", () => {
  const el = document.createElement("div");
  document.body.append(el);
  const draw = (pill: number) => render(h(BandLeft, {
    view: { itemId: "b1", appId: "dev.mini.browser", state: state({ tabId: "blank", url: "mini://newtab" }), tier: "full", solo: false, tabChip: false },
    fit: { forward: true, pill, shown: [], overflow: [] }, hidden: false, part: "all", snug: true,
  }), el);
  try {
    act(() => draw(260));
    const wide = must(el.querySelector<HTMLElement>('[data-testid="band-pill"]'));
    expect(wide.classList.contains("snug")).toBe(true);
    expect(wide.classList.contains("blank")).toBe(true);
    act(() => draw(PILL_ICON_ONLY));
    const narrow = must(el.querySelector<HTMLElement>('[data-testid="band-pill"]'));
    expect(narrow.classList.contains("snug")).toBe(true);
    expect(narrow.classList.contains("blank")).toBe(false);
    expect(narrow.style.getPropertyValue("--bb-pill-max")).toBe("");
    expect(css).toMatch(/\.bb-pill\.snug\.blank \{ min-width: min\(var\(--bb-pill-max, 0px\), 220px\); \}/);
  } finally {
    act(() => render(null, el));
    el.remove();
  }
});

it.each(["nativeClick", "windowBlur"] as const)("closes the hosted address panel on the desktop %s signal without moving page focus", async (signal) => {
  show({ mode: 1, items: [web] });
  publish("b1");
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const input = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  expect(document.activeElement).toBe(input);
  suggestRows = [{ kind: "history", title: "Fixture", url: "https://fixture.test/", label: "History" }];
  act(() => { input.value = "unfinished"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await tick();
  expect(q('[role="listbox"]')).not.toBeNull();
  const hooks = bindShellHooks({}, () => {});
  act(() => { must(hooks[signal])(); });
  expect(q('[data-testid="band-address"]')).toBeNull();
  expect(document.activeElement).not.toBe(input);
  expect(calls("toolbar.commit")).toHaveLength(0);
  expect(calls("toolbar.item")).toHaveLength(0);
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  expect(must(q<HTMLInputElement>('[data-testid="band-address"] input')).value).toBe(state().url);
});

it("marks a blank as edited once without sending the address draft", async () => {
  show({ mode: 1, items: [web] });
  publish("b1", state({ tabId: "blank", url: "mini://newtab" }));
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const input = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  for (const value of ["x", "xy"]) {
    act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
  }
  await tick();
  expect(calls("toolbar.item").map(c => c.args)).toEqual([{ id: "addressEdited", tabId: "blank" }]);
});

it("discards a hosted address draft when another tab with the same URL becomes active", async () => {
  show({ mode: 1, items: [web] });
  publish("b1", state({ tabId: "tab-one" }));
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const oldField = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  act(() => { oldField.value = "old draft"; oldField.dispatchEvent(new Event("input", { bubbles: true })); });
  await tick();
  publish("b1", state({ tabId: "tab-two" }));
  expect(q('[data-testid="band-address"]')).toBeNull();
  publish("b1", state({ tabId: "tab-one" }));
  expect(q('[data-testid="band-address"]')).toBeNull();
  publish("b1", state({ tabId: "tab-two" }));
  act(() => { oldField.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(calls("toolbar.commit")).toHaveLength(0);
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const input = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  expect(input.value).toBe(state().url);
  act(() => {
    input.value = "new draft";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  expect(calls("toolbar.commit")).toEqual([{ item: "b1", name: "toolbar.commit", args: {
    text: "new draft", row: null, alt: false, meta: false, tabId: "tab-two",
  } }]);
});


it("closes the hosted address panel on a native page press even when the menu hook is debounced", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const input = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  expect(document.activeElement).toBe(input);
  await tick();
  const focus = vi.fn();
  // Desktop still sends page focus when it omits the rate-limited nativeClick hook.
  act(() => handleNativePageFocus(focus, "b1"));
  expect(focus).toHaveBeenCalledExactlyOnceWith("b1");
  expect(q('[data-testid="band-address"]')).toBeNull();
  expect(calls("toolbar.commit")).toHaveLength(0);
  expect(calls("toolbar.item")).toHaveLength(0);
});

it("does not close the hosted address field when one held Escape only dismissed suggestions", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const input = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  suggestRows = [{ kind: "history", title: "Fixture", url: "https://fixture.test/", label: "History" }];
  act(() => { input.value = "unfinished"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await tick();
  expect(q('[role="listbox"]')).not.toBeNull();
  const pressEscape = (repeat = false) => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", repeat, bubbles: true, cancelable: true }));
  act(() => { pressEscape(); });
  expect(q('[role="listbox"]')).toBeNull();
  act(() => { pressEscape(true); });
  expect(q('[data-testid="band-address"] input')).toBe(input);
  expect(document.activeElement).toBe(input);
  expect(calls("toolbar.item")).toHaveLength(0);
  act(() => { pressEscape(); });
  expect(q('[data-testid="band-address"]')).toBeNull();
  expect(calls("toolbar.commit")).toHaveLength(0);
  expect(calls("toolbar.item")).toHaveLength(1);
});

it("returns from a focused hosted suggestion to the unfinished address on Escape", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const input = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  suggestRows = [{ kind: "history", title: "Fixture", url: "https://fixture.test/", label: "History" }];
  act(() => { input.value = "unfinished"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await tick();
  const row = must(q<HTMLElement>('[role="option"]'));
  act(() => { row.focus(); });
  expect(document.activeElement).toBe(row);
  const escapeOn = (el: HTMLElement, repeat = false) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", repeat, bubbles: true, cancelable: true }));
  act(() => { escapeOn(row); });
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe("unfinished");
  expect(q('[role="listbox"]')).toBeNull();
  act(() => { escapeOn(input, true); });
  expect(document.activeElement).toBe(input);
  expect(calls("toolbar.item")).toHaveLength(0);
  act(() => { escapeOn(input); });
  expect(q('[data-testid="band-address"]')).toBeNull();
  expect(calls("toolbar.item")).toEqual([expect.objectContaining({ args: { id: "focusPage" } })]);
  expect(calls("toolbar.commit")).toHaveLength(0);
});

it.each([false, true])("handles Escape from the hosted Search tabs button (suggestions: %s)", async (hasSuggestions) => {
  show({ mode: 1, items: [web] });
  publish("b1", state({ tabId: "tab-one", tabStrip: "auto" }));
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const input = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  if (hasSuggestions) {
    suggestRows = [{ kind: "history", title: "Fixture", url: "https://fixture.test/", label: "History" }];
    act(() => { input.value = "unfinished"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await tick();
    expect(q('[role="listbox"]')).not.toBeNull();
  }
  const scope = must(q<HTMLButtonElement>(".bb-tab-scope"));
  act(() => scope.focus());
  expect(document.activeElement).toBe(scope);
  const escapeOn = (el: HTMLElement, more: KeyboardEventInit = {}) => {
    const key = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...more });
    act(() => { el.dispatchEvent(key); });
    return key.defaultPrevented;
  };
  expect(escapeOn(scope, { isComposing: true })).toBe(false);
  expect(document.activeElement).toBe(scope);
  expect(escapeOn(scope)).toBe(true);
  if (hasSuggestions) {
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("unfinished");
    expect(q('[role="listbox"]')).toBeNull();
    expect(escapeOn(input, { repeat: true })).toBe(true);
    expect(calls("toolbar.item")).toHaveLength(0);
    expect(escapeOn(input)).toBe(true);
  }
  expect(q('[data-testid="band-address"]')).toBeNull();
  expect(calls("toolbar.item")).toEqual([{ item: "b1", name: "toolbar.item", args: { id: "focusPage" } }]);
  expect(calls("toolbar.commit")).toHaveLength(0);
});

it("does not navigate from the hosted address field while text is composing", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const input = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  suggestRows = [{ kind: "history", title: "Fixture", url: "https://fixture.test/", label: "History" }];
  act(() => { input.value = "unfinished"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await tick();
  const enter = () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  const staleOption = must(q<HTMLElement>('[role="option"]'));
  act(() => {
    input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    staleOption.click();
    enter();
  });
  expect(calls("toolbar.commit")).toHaveLength(0);
  expect(q('[data-testid="band-address"] input')).toBe(input);
  act(() => {
    input.dispatchEvent(new Event("compositionend", { bubbles: true }));
    input.value = "completed";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    enter();
  });
  expect(calls("toolbar.commit")).toEqual([expect.objectContaining({ args: expect.objectContaining({ text: "completed", row: null }) })]);
});

it("honors a native page press as soon as the hosted address field takes focus", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  const focus = vi.fn();
  const clickAtFocus = (e: FocusEvent) => {
    if (e.target instanceof HTMLInputElement && e.target.closest('[data-testid="band-address"]')) {
      handleNativePageFocus(focus, "b1");
    }
  };
  document.addEventListener("focusin", clickAtFocus);
  try {
    act(() => must(q<HTMLButtonElement>(".bb-text")).click());
    await tick();
    expect(focus).toHaveBeenCalledExactlyOnceWith("b1");
    expect(q('[data-testid="band-address"]')).toBeNull();
    expect(calls("toolbar.commit")).toHaveLength(0);
    expect(calls("toolbar.item")).toHaveLength(0);
  } finally {
    document.removeEventListener("focusin", clickAtFocus);
  }
});

it("uses the finished composition when Return beats the final input event", () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const input = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  act(() => {
    input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    input.value = "intermediate";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => {
    input.value = "completed search";
    input.dispatchEvent(new Event("compositionend", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  expect(calls("toolbar.commit")).toEqual([expect.objectContaining({ args: expect.objectContaining({ text: "completed search", row: null }) })]);
});

it("reselects the current hosted address draft on a deliberate address shortcut", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const input = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  const shortcut = (itemId: string) => { addressRequest.value = { itemId, n: addressRequest.value.n + 1 }; };
  await act(() => {
    input.value = "unfinished";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.setSelectionRange(3, 3);
    shortcut("other-view");
  });
  expect(input.selectionStart).toBe(3);
  await act(() => {
    input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    shortcut("b1");
  });
  expect(input.selectionStart).toBe(3);
  await act(() => {
    input.dispatchEvent(new Event("compositionend", { bubbles: true }));
    shortcut("b1");
  });
  expect(q('[data-testid="band-address"] input')).toBe(input);
  expect(input.value).toBe("unfinished");
  expect(input.selectionStart).toBe(0);
  expect(input.selectionEnd).toBe(input.value.length);
  expect(calls("toolbar.commit")).toHaveLength(0);
});

it("only requests hosted address suggestions after text composition finishes", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const address = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  suggestRows = [{ kind: "history", title: "Fixture", url: "https://fixture.test/", label: "History" }];
  act(() => {
    address.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    address.value = "unfinished";
    address.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await tick();
  expect(calls("toolbar.suggest")).toHaveLength(0);
  expect(q('[role="listbox"]')).toBeNull();
  act(() => {
    address.value = "finished address";
    address.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await tick();
  expect(calls("toolbar.suggest")).toHaveLength(0);
  act(() => { address.dispatchEvent(new Event("compositionend", { bubbles: true })); });
  await tick();
  expect(calls("toolbar.suggest").map(call => call.args)).toEqual([{ text: "finished address" }]);
  expect(q('[role="listbox"]')).not.toBeNull();
  expect(calls("toolbar.commit")).toHaveLength(0);
});

// ---------------------------------------------------------------- the page loading line, the one Reload/Stop button, the address shield

const css = readFileSync(join(process.cwd(), "src/frame/browserBand.css"), "utf8");
const settle = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
/** The band's element tree with the loading line itself left out: what a load must never change. */
const outline = (n: Element): string => `${n.tagName}[${[...n.children].filter((c) => !c.classList.contains("bb-load-line")).map(outline).join(",")}]`;

it("draws the loading line in the band while a page loads: a progressbar named Page loading, none for a built-in page", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  const box = must(q(".bb-load"));
  expect(box.getAttribute("aria-hidden")).toBe("true"); // at rest it is hidden from assistive tech, and holds no line
  expect(box.hasAttribute("role")).toBe(false);
  expect(q(".bb-load-line")).toBeNull();
  publish("b1", state({ loading: true }));
  expect(q(".bb-load")).toBe(box);
  expect(box.getAttribute("role")).toBe("progressbar");
  expect(box.getAttribute("aria-label")).toBe("Page loading");
  expect(box.hasAttribute("aria-hidden")).toBe(false);
  expect(box.hasAttribute("aria-valuenow")).toBe(false); // the state carries no percent: indeterminate
  expect(must(q(".bb-load-line")).getAttribute("data-phase")).toBe("go");
  publish("b1", state({ loading: false }));
  expect(must(q(".bb-load-line")).getAttribute("data-phase")).toBe("done"); // runs to the end and fades, never back to the start
  expect(box.getAttribute("aria-hidden")).toBe("true");
  expect(box.hasAttribute("role")).toBe(false);
  await settle(450);
  expect(q(".bb-load-line")).toBeNull();
  publish("b1", state({ web: false, url: "mini://history", loading: true }));
  expect(q(".bb-load-line")).toBeNull(); // not for a non-web view
  expect(must(q(".bb-load")).getAttribute("aria-hidden")).toBe("true");
});

it("switching between loading tabs resets the line and Stop delay without moving the address field", async () => {
  show({ mode: 1, items: [web] });
  publish("b1", state({ tabId: "one", loading: true }));
  const pill = must(q(".bb-text"));
  const line = must(q(".bb-load-line"));
  await stopDelay();
  expect(must(q(".bb-reload")).getAttribute("aria-label")).toBe("Stop loading");
  publish("b1", state({ tabId: "two", loading: true }));
  expect(q(".bb-text")).toBe(pill);
  expect(must(q(".bb-load-line"))).not.toBe(line);
  expect(must(q(".bb-reload")).getAttribute("aria-label")).toBe("Reload");
  publish("b1", state({ tabId: "three" }));
  expect(q(".bb-load-line")).toBeNull();
});

it("a load that starts while the last one is fading starts a clean line of its own", async () => {
  show({ mode: 1, items: [web] });
  publish("b1", state({ loading: true }));
  const first = must(q(".bb-load-line"));
  publish("b1");
  expect(q(".bb-load-line")).toBe(first);
  expect(first.getAttribute("data-phase")).toBe("done");
  publish("b1", state({ loading: true }));
  const second = must(q(".bb-load-line"));
  expect(second).not.toBe(first);
  expect(root.querySelectorAll(".bb-load-line")).toHaveLength(1);
  expect(second.getAttribute("data-phase")).toBe("go");
  await settle(450);
  expect(q(".bb-load-line")).toBe(second); // the stale fade does not take the new line away
});

it("nothing in the band moves or resizes when a load starts or ends: same tree, and the line is absolute, out of flow", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  const band = must(q(".topband"));
  const before = outline(band);
  const left = must(q(".bb-left"));
  const order = [...left.children];
  publish("b1", state({ loading: true }));
  expect(outline(band)).toBe(before);
  await stopDelay();
  expect(outline(band)).toBe(before); // Stop is shown: still the same elements
  expect([...left.children]).toEqual(order);
  expect(must(q(".bb-load")).parentElement).toBe(must(q(".bb-left")).parentElement); // beside the group, not inside the flow of its controls
  publish("b1");
  expect(outline(band)).toBe(before);
  await settle(450);
  expect(outline(band)).toBe(before);
  expect([...left.children]).toEqual(order);
  // happy-dom lays nothing out, so the stylesheet is what says the line takes no room, has no track, and cannot be pressed.
  expect(css).toMatch(/\.bb-load \{[^}]*position: absolute;[^}]*bottom: 0;[^}]*height: 2px;[^}]*pointer-events: none;/);
  expect(css).toMatch(/\.bb-load-line \{[^}]*background: var\(--progress\)/);
  expect(css).not.toMatch(/\.bb-load \{[^}]*background/); // no track, no wash
  expect(css).toMatch(/:root\[data-motion="reduced"\] \.bb-load-line \{ transform: none; transition: none; \}/);
  expect(css).toMatch(/:root:not\(\[data-motion="full"\]\) \.bb-load-line \{ transform: none; transition: none; \}/);
});

it("a page with a change chip keeps the chip's room through a reload: same tree, same pill width, the chip unseen", async () => {
  show({ mode: 1, items: [web] });
  publish("b1", state({ changes: CHANGES }));
  const band = must(q(".topband"));
  const pill = () => must(q<HTMLElement>('[data-testid="band-pill"]')).style.width;
  const before = outline(band), width = pill();
  const chip = must(q(".bb-changes"));
  expect(chip.classList.contains("held")).toBe(false);
  publish("b1", state({ loading: true })); // the app stops sending `changes` while the page loads
  expect(outline(band)).toBe(before);
  expect(pill()).toBe(width);
  expect(q(".bb-changes")).toBe(chip);
  expect(chip.classList.contains("held")).toBe(true);
  expect(css).toMatch(/\.bb-changes\.held \{ visibility: hidden; \}/);
  await stopDelay();
  expect(outline(band)).toBe(before);
  publish("b1", state({ changes: CHANGES }));
  expect(outline(band)).toBe(before);
  expect(pill()).toBe(width);
  expect(q(".bb-changes")).toBe(chip);
  expect(chip.classList.contains("held")).toBe(false);
  // A load that ends with nothing changed, another tab, or a built-in page lets the room go.
  publish("b1", state({ loading: true }));
  publish("b1");
  expect(q(".bb-changes")).toBeNull();
  publish("b1", state({ changes: CHANGES }));
  publish("b1", state({ loading: true, tabId: "t2" }));
  expect(q(".bb-changes")).toBeNull();
  publish("b1", state({ changes: CHANGES }));
  publish("b1", state({ loading: true, web: false, url: "mini://history" }));
  expect(q(".bb-changes")).toBeNull();
});

it("a loading page that turns into a built-in one drops its line at once, with no finish sweep", () => {
  show({ mode: 1, items: [web] });
  publish("b1", state({ loading: true }));
  expect(must(q(".bb-load-line")).getAttribute("data-phase")).toBe("go");
  publish("b1", state({ web: false, url: "mini://newtab", loading: true }));
  expect(q(".bb-load-line")).toBeNull();
  expect(must(q(".bb-load")).getAttribute("aria-hidden")).toBe("true");
});

it("Reload and Stop are one button: the same node before, during and after a load, focus stays, and its name follows the state", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  const btn = must(q<HTMLButtonElement>(".bb-reload"));
  expect(btn.getAttribute("aria-label")).toBe("Reload");
  expect(btn.querySelectorAll(".bb-rg")).toHaveLength(2); // both glyphs are always there; CSS cross-fades them
  act(() => { btn.focus(); });
  publish("b1", state({ loading: true }));
  expect(q(".bb-reload")).toBe(btn);
  expect(btn.getAttribute("aria-label")).toBe("Reload"); // not yet: a quick load must not flash Stop
  await stopDelay();
  expect(q(".bb-reload")).toBe(btn);
  expect(btn.getAttribute("aria-label")).toBe("Stop loading");
  expect(btn.classList.contains("stopping")).toBe(true);
  expect(document.activeElement).toBe(btn);
  publish("b1");
  expect(q(".bb-reload")).toBe(btn);
  expect(btn.getAttribute("aria-label")).toBe("Reload");
  expect(btn.classList.contains("stopping")).toBe(false);
  expect(document.activeElement).toBe(btn);
  expect(root.querySelectorAll(".bb-reload")).toHaveLength(1);
  // Glyphs change by opacity only, over the fast duration, and not at all under reduced motion.
  expect(css).toMatch(/\.bb-reload > \.bb-rg \{[^}]*transition: opacity var\(--dur-fast\)/);
  expect(css).toMatch(/:root\[data-motion="reduced"\] \.bb-reload > \.bb-rg \{ transition: none; \}/);
});

it("a load shorter than the delay never shows Stop", async () => {
  show({ mode: 1, items: [web] });
  publish("b1");
  const btn = must(q<HTMLButtonElement>(".bb-reload"));
  const names: string[] = [];
  const watch = new MutationObserver(() => names.push(btn.getAttribute("aria-label") ?? ""));
  watch.observe(btn, { attributes: true, attributeFilter: ["aria-label", "class"] });
  publish("b1", state({ loading: true }));
  await settle(STOP_DELAY_MS / 3);
  publish("b1");
  await stopDelay();
  watch.disconnect();
  expect(btn.getAttribute("aria-label")).toBe("Reload");
  expect(names).not.toContain("Stop loading");
  expect(btn.classList.contains("stopping")).toBe(false);
});

it("Look again keeps its one button across a load too, and gets its name and dot back after it", async () => {
  show({ mode: 1, items: [web] });
  publish("b1", state({ reload: LOOK }));
  const btn = must(q<HTMLButtonElement>('[data-testid="band-reload-as"]'));
  publish("b1", state({ reload: LOOK, loading: true }));
  await stopDelay();
  expect(q(".bb-reload")).toBe(btn);
  expect(btn.getAttribute("aria-label")).toBe("Stop loading");
  expect(btn.querySelector(".bb-dot")).toBeNull();
  publish("b1", state({ reload: LOOK }));
  expect(q('[data-testid="band-reload-as"]')).toBe(btn);
  expect(btn.getAttribute("aria-label")).toBe(LOOK.label);
  expect(btn.querySelector(".bb-dot.reload")).not.toBeNull();
});

describe("the address dropdown keeps the page live: a backdrop hold and a click shield", () => {
  const open = () => { act(() => must(q<HTMLButtonElement>(".bb-text")).click()); return must(q<HTMLInputElement>('[data-testid="band-address"] input')); };
  const held = () => occlusionReasons.value.filter((r) => r.startsWith("address"));
  beforeEach(() => { show({ mode: 1, items: [web] }); publish("b1"); });

  it("holds the backdrop kind, not the plain one, only while open, with a shield that exists only then", () => {
    expect(held()).toEqual([]);
    expect(q(".bb-shield")).toBeNull();
    const input = open();
    expect(held()).toEqual(["address-backdrop"]);
    expect(backdropHeld.value).toBe(true);
    expect(root.ownerDocument.querySelectorAll(".bb-shield")).toHaveLength(1);
    expect(document.activeElement).toBe(input); // typing keeps its focus when the hold starts
    act(() => { input.value = "mini"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(document.activeElement).toBe(input);
    expect(held()).toEqual(["address-backdrop"]);
  });

  it("the shield is drawn before the panel, so the panel is above it", () => {
    open();
    const shield = must(document.querySelector(".bb-shield"));
    const panel = must(document.querySelector('[data-testid="band-address"]'));
    expect(shield.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(shield.getAttribute("aria-hidden")).toBe("true");
    expect(css).toMatch(/\.bb-shield \{[^}]*position: fixed;[^}]*z-index: 60;[^}]*background: transparent;/);
    expect(css).toMatch(/\.bb-addr \{[^}]*z-index: 61;/);
  });

  it("the shield's box starts at the bottom edge of the band and never covers it", () => {
    const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom, x: left, y: top, width: right - left, height: bottom - top, toJSON: () => ({}) }) as DOMRect;
    const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("topband")) return rect(240, 0, 1400, 48);
      if (this.classList.contains("panes")) return rect(240, 0, 1400, 800); // the stage reaches up under the band
      return rect(0, 0, 0, 0);
    });
    try {
      open();
      const shield = must(document.querySelector<HTMLElement>(".bb-shield"));
      expect(shield.style.top).toBe("48px");
      expect(shield.style.left).toBe("240px");
      expect(shield.style.width).toBe("1160px");
      expect(shield.style.height).toBe("752px");
      expect(Number.parseFloat(shield.style.top)).toBeGreaterThanOrEqual(48); // the band's bottom edge
    } finally { spy.mockRestore(); }
  });

  it("a pointer press on the page area closes it and drops the hold", () => {
    open();
    act(() => { must(document.querySelector(".bb-shield")).dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); });
    expect(q('[data-testid="band-address"]')).toBeNull();
    expect(q(".bb-shield")).toBeNull();
    expect(held()).toEqual([]);
  });

  it("a wheel over the page area closes it and drops the hold", () => {
    open();
    act(() => { must(document.querySelector(".bb-shield")).dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 40 })); });
    expect(q('[data-testid="band-address"]')).toBeNull();
    expect(document.querySelector(".bb-shield")).toBeNull();
    expect(held()).toEqual([]);
  });

  it("Escape, choosing a row and losing the window each close it and drop the hold", async () => {
    let input = open();
    act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(q('[data-testid="band-address"]')).toBeNull();
    expect(held()).toEqual([]);
    expect(document.querySelector(".bb-shield")).toBeNull();

    input = open();
    suggestRows = [{ kind: "history", title: "Fixture", url: "https://fixture.test/", label: "History" }];
    act(() => { input.value = "fixture"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await tick();
    act(() => { must(q<HTMLElement>('[role="option"]')).click(); });
    expect(calls("toolbar.commit")).toHaveLength(1);
    expect(q('[data-testid="band-address"]')).toBeNull();
    expect(held()).toEqual([]);
    expect(document.querySelector(".bb-shield")).toBeNull();

    open();
    act(() => { window.dispatchEvent(new Event("blur")); });
    expect(q('[data-testid="band-address"]')).toBeNull();
    expect(held()).toEqual([]);
    expect(document.querySelector(".bb-shield")).toBeNull();
  });

  it("a click on another band control closes it too, and that control is not under the shield", () => {
    open();
    act(() => { must(q<HTMLButtonElement>('[aria-label="Back"]')).dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); });
    expect(q('[data-testid="band-address"]')).toBeNull();
    expect(held()).toEqual([]);
    expect(must(q(".topband")).contains(must(q('[aria-label="Back"]')))).toBe(true);
    expect(must(q(".topband")).contains(document.querySelector(".bb-shield"))).toBe(false);
  });

  it("focus leaving the panel closes it and drops the hold", () => {
    const input = open();
    act(() => { input.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: must(q<HTMLButtonElement>('[aria-label="Back"]')) })); });
    expect(q('[data-testid="band-address"]')).toBeNull();
    expect(held()).toEqual([]);
    expect(document.querySelector(".bb-shield")).toBeNull();
  });

  it("another tab taking the band, or the band going away, drops the hold and the shield while open", () => {
    open();
    publish("b1", state({ tabId: "t2" }));
    expect(q('[data-testid="band-address"]')).toBeNull();
    expect(held()).toEqual([]);
    expect(document.querySelector(".bb-shield")).toBeNull();
    open();
    expect(held()).toEqual(["address-backdrop"]);
    show({ mode: 1, items: [] });
    expect(held()).toEqual([]);
    expect(document.querySelector(".bb-shield")).toBeNull();
  });

  it("under a band docked in the lower half, the shield covers the stage above it and stops at the band's top", () => {
    const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom, x: left, y: top, width: right - left, height: bottom - top, toJSON: () => ({}) }) as DOMRect;
    const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("topband")) return rect(240, 752, 1400, 800);
      if (this.classList.contains("panes")) return rect(240, 0, 1400, 800);
      return rect(0, 0, 0, 0);
    });
    try {
      open();
      const shield = must(document.querySelector<HTMLElement>(".bb-shield"));
      expect(shield.style.top).toBe("0px");
      expect(shield.style.height).toBe("752px"); // its bottom is the band's top
    } finally { spy.mockRestore(); }
  });
});

it("writes the page's colour as three variables on the shell, never the root, while a Browser is hosted, and removes them after", () => {
  const vars = ["--card-strip", "--card-ink", "--card-ink-muted"];
  const on = (el: HTMLElement) => vars.map((v) => el.style.getPropertyValue(v));
  const read = () => on(must(must(q(".topband")).closest<HTMLElement>(".shell")));
  show({ mode: 1, items: [web] });
  publish("b1", state({ color: "#f1f3f4" }));
  expect(read().every((v) => v !== "")).toBe(true);
  expect(on(document.documentElement)).toEqual(["", "", ""]);
  show({ mode: 1, items: [notes] });
  expect(read()).toEqual(["", "", ""]);
});

// Drag space on the address strip (L1): the address is as wide as what it shows, and the bare strip after it drags the window.
describe("the address strip drags the window", () => {
  const post = vi.fn();
  const press = (el: Element, init: MouseEventInit = {}) => act(() => { el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, ...init })); });
  const sentTypes = () => post.mock.calls.map((c) => (JSON.parse(c[0] as string) as { op: string }).op);
  beforeEach(() => {
    post.mockClear();
    vi.stubGlobal("__MINI__", { desktop: true, platform: "macos" });
    vi.stubGlobal("ipc", { postMessage: post });
    show({ mode: 1, items: [web] });
    publish("b1");
  });

  it("a press on bare strip posts startDrag, and a double press posts titleDoubleClick", () => {
    // The bare strip a person hits is the header itself (the drag space span is a zero-height flex filler), so press both.
    for (const bare of [must(q(".topband")), must(q(".topband .window-drag-space"))]) {
      post.mockClear();
      press(bare);
      expect(sentTypes()).toEqual(["startDrag"]);
      post.mockClear();
      press(bare, { detail: 2 });
      expect(sentTypes()).toEqual(["titleDoubleClick"]);
    }
  });

  it("the drag space sits between the address and the right-hand group", () => {
    const left = must(q(".bb-left"));
    const space = must(q(".topband .window-drag-space"));
    const right = must(q(".bb-right"));
    expect(left.compareDocumentPosition(space) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(space.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("a press on the address text, a button or a chip posts neither", () => {
    for (const el of [must(q(".bb-text")), must(q(".bb-left .ib")), must(q(".bb-right button")), must(q(".bb-pill"))]) press(el);
    publish("b1", state({ private: true }));
    for (const el of root.querySelectorAll(".bb-tag")) press(el);
    expect(sentTypes()).toEqual([]);
  });

  it("a press while the address is open posts neither", () => {
    act(() => must(q<HTMLButtonElement>(".bb-text")).click());
    expect(q(".bb-pill.open")).not.toBeNull();
    press(must(q(".bb-pill")));
    press(must(q(".bb-text")));
    expect(sentTypes()).toEqual([]);
  });

  it("the address at rest is content-wide: a max width from the band's fit, no fixed width, and the stylesheet lets it shrink", () => {
    const pill = must(q<HTMLElement>('[data-testid="band-pill"]'));
    expect(pill.classList.contains("snug")).toBe(true);
    expect(pill.style.width).toBe("");
    expect(Number.isFinite(parseFloat(pill.style.maxWidth))).toBe(true);
    expect(css).toMatch(/\.bb-pill\.snug \{ width: auto; \}/);
  });

  it("the press area above and below the address is marked no-drag itself, since it sticks out of the button's no-drag box", () => {
    expect(css).toMatch(/\.bb-pill\.snug \.bb-text::after \{[^}]*inset: -8px 0;[^}]*-webkit-app-region: no-drag;/);
  });
});

function showNarrowClassic(first = "b1", measure = true) {
  const observers = new Map<Element, ResizeObserverCallback>();
  vi.stubGlobal("ResizeObserver", class {
    constructor(private cb: ResizeObserverCallback) {}
    observe(el: Element) { observers.set(el, this.cb); }
    unobserve(el: Element) { observers.delete(el); }
    disconnect() { for (const [el, cb] of observers) if (cb === this.cb) observers.delete(el); }
  });
  // Install the observer before mounting the actual stage.
  act(() => { render(null, root); render(h(Frame, {}), root); });
  show({ mode: 3, items: [web, web2, notes] });
  publish("b1", state({ text: "browser-a.invalid", tabId: "tab-a", tabStrip: "auto" }));
  publish("b2", state({ text: "browser-b.invalid", tabId: "tab-b", tabStrip: "auto" }));
  act(() => { focusedId.value = first; winW.value = 820; });
  const stage = must(q(".panes"));
  const resizeStage = must(observers.get(stage));
  const measureStage = () => act(() => resizeStage([{ target: stage, contentRect: { width: 760, height: 620 } } as ResizeObserverEntry], {} as ResizeObserver));
  if (measure) measureStage();
  return { stage, resizeStage, measureStage };
}

it("hosts the Browser toolbar only for the visible view when the Classic stage narrows", async () => {
  const { stage, resizeStage } = showNarrowClassic();
  expect(stage.hasAttribute("data-narrow")).toBe(true);
  let active = must(q<HTMLButtonElement>('.pane-switch [aria-selected="true"]'));
  expect(active.getAttribute("aria-controls")).toBe("pane-b1");
  act(() => { active.focus(); active.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); });
  expect(must(q<HTMLElement>('.pane-switch [aria-selected="true"]')).getAttribute("aria-controls")).toBe("pane-b2");
  expect(must(q('[data-testid="band-pill"] .bb-t')).textContent).toBe("browser-b.invalid");
  act(() => { must(q<HTMLButtonElement>(".bb-text")).click(); });
  const input = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  act(() => {
    input.value = "fixture target";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(calls("toolbar.commit")).toEqual([
    { item: "b2", name: "toolbar.commit", args: { text: "fixture target", row: null, alt: false, meta: false, tabId: "tab-b" } },
  ]);
  active = must(q<HTMLButtonElement>('.pane-switch [aria-selected="true"]'));
  act(() => { active.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); });
  expect(must(q<HTMLElement>('.pane-switch [aria-selected="true"]')).getAttribute("aria-controls")).toBe("pane-n1");
  expect(q('[data-testid="band-pill"]')).toBeNull();
  expect(calls("toolbar.commit")).toHaveLength(1);
  act(() => {
    winW.value = 1400;
    resizeStage([{ target: stage, contentRect: { width: 1080, height: 620 } } as ResizeObserverEntry], {} as ResizeObserver);
  });
  expect(stage.hasAttribute("data-narrow")).toBe(false);
  expect(layout.peek().items.map(x => x.id)).toEqual(["b1", "b2", "n1"]);
});

it("does not dispatch a stale narrow address after a different pane takes ownership", async () => {
  showNarrowClassic();

  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const old = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  act(() => { old.value = "abandoned address"; old.dispatchEvent(new Event("input", { bubbles: true })); });
  act(() => {
    focusedId.value = "b2";
    expect(old.isConnected).toBe(true);
    old.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  expect(calls("toolbar.commit")).toEqual([]);
  expect(must(q('[data-testid="band-pill"] .bb-t')).textContent).toBe("browser-b.invalid");
  act(() => must(q<HTMLButtonElement>(".bb-text")).click());
  const fresh = must(q<HTMLInputElement>('[data-testid="band-address"] input'));
  await act(() => {
    fresh.value = "new address"; fresh.dispatchEvent(new Event("input", { bubbles: true }));
    fresh.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  expect(calls("toolbar.commit")).toEqual([
    { item: "b2", name: "toolbar.commit", args: { text: "new address", row: null, alt: false, meta: false, tabId: "tab-b" } },
  ]);
});

it("does not present an unrelated cold toolbar while the narrow stage is still unmeasured", async () => {
  const { stage, measureStage } = showNarrowClassic("b2", false);
  expect(stage.clientWidth).toBe(0);
  expect(q('[data-testid="band-pill"]')).toBeNull();
  expect(calls("toolbar.commit")).toEqual([]);
  measureStage();
  expect(must(q('[data-testid="band-pill"] .bb-t')).textContent).toBe("browser-b.invalid");
});
// ------------------------------------------------------------------ address gestures: Shift+Return, Paste and go, Copy link
describe("address gestures", () => {
  const PASTE_FAIL = "Mini could not read the clipboard. Paste into the address field yourself.";
  const clip = (readText: () => Promise<string>) => { Object.defineProperty(navigator, "clipboard", { value: { readText }, configurable: true }); };
  const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const labels = () => menuItems().map((i) => i.textContent?.trim());
  const item = (label: string) => must(menuItems().find((i) => i.textContent?.trim() === label));
  const said = (text: string) => toasts.value.some((t) => t.text === text);
  const rightClick = (el: Element) => { const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 20 }); act(() => { el.dispatchEvent(e); }); return e; };
  const press = async (label: string) => { await act(async () => { item(label).click(); await Promise.resolve(); await Promise.resolve(); }); };
  const openField = () => { act(() => must(q<HTMLButtonElement>(".bb-text")).click()); return must(q<HTMLInputElement>('[data-testid="band-address"] input')); };
  const key = (el: Element, init: KeyboardEventInit) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); });
  const type = (input: HTMLInputElement, value: string) => act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
  beforeEach(() => { toasts.value = []; show({ mode: 1, items: [web] }); });
  afterEach(() => { Reflect.deleteProperty(navigator, "clipboard"); toasts.value = []; });

  describe("Shift+Return", () => {
    it("sends shift, and no row, even after arrowing to a suggestion", async () => {
      publish("b1");
      const input = openField();
      suggestRows = [{ kind: "history", title: "GitHub", url: "https://github.com/", label: "History", top: true }];
      await type(input, "github.com");
      await tick();
      await key(input, { key: "ArrowDown" });
      await key(input, { key: "Enter", shiftKey: true });
      expect(must(calls("toolbar.commit").at(-1)).args).toEqual({ text: "github.com", row: null, alt: false, meta: false, shift: true });
      expect(q('[data-testid="band-address"]')).toBeNull();
    });

    it("keeps Alt with it for a new tab beside, and Command for Ask Mini", async () => {
      publish("b1");
      let input = openField();
      await type(input, "github.com");
      await key(input, { key: "Enter", shiftKey: true, altKey: true });
      expect(must(calls("toolbar.commit").at(-1)).args).toMatchObject({ alt: true, shift: true });
      input = openField();
      await type(input, "what is this");
      await key(input, { key: "Enter", shiftKey: true, metaKey: true });
      expect(must(calls("toolbar.commit").at(-1)).args).toMatchObject({ meta: true });
    });

    it("sends no shift field on plain Return", async () => {
      publish("b1");
      const input = openField();
      await type(input, "github.com");
      await key(input, { key: "Enter" });
      expect(must(calls("toolbar.commit").at(-1)).args).not.toHaveProperty("shift");
    });
  });

  describe("the pill's menu", () => {
    it("opens on right-click with Paste and go and Copy link, and cancels the native menu", () => {
      publish("b1");
      const e = rightClick(must(q(".bb-text")));
      expect(e.defaultPrevented).toBe(true);
      expect(labels()).toEqual(["Paste and go", "Copy link"]);
    });

    it("opens with Shift+F10, which a Mac turns into no right-click", async () => {
      publish("b1");
      await key(must(q(".bb-text")), { key: "F10", shiftKey: true });
      expect(labels()).toEqual(["Paste and go", "Copy link"]);
      await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      await key(openField(), { key: "F10", shiftKey: true });
      expect(labels()).toEqual(["Paste and go", "Copy link"]);
      expect(q('[data-testid="band-address"]')).not.toBeNull();
    });

    it("has only Paste and go on a page that is not on the web", () => {
      publish("b1", state({ url: "mini://newtab", text: "", web: false }));
      rightClick(must(q(".bb-text")));
      expect(labels()).toEqual(["Paste and go"]);
    });

    it("reads the clipboard only on the press and sends the text, with the tab it was pressed on", async () => {
      publish("b1", state({ tabId: "t4" }));
      const read = vi.fn(async () => "  github.com/mini \n");
      clip(read);
      rightClick(must(q(".bb-text")));
      expect(read).not.toHaveBeenCalled();
      await press("Paste and go");
      expect(read).toHaveBeenCalledTimes(1);
      expect(must(calls("toolbar.paste").at(-1)).args).toEqual({ text: "  github.com/mini \n", tabId: "t4" });
      expect(menuItems()).toEqual([]);
    });

    it.each([
      ["cannot be read", async () => { throw new Error("denied"); }, PASTE_FAIL],
      ["is not offered at all", undefined, PASTE_FAIL],
      ["is empty", async () => "  \n ", "The clipboard has no text to open."],
      ["holds too much text", async () => "x".repeat(PASTE_MAX_SHELL + 1), "The clipboard has too much text to open or search."],
    ])("says so and sends nothing when the clipboard %s", async (_what, read, words) => {
      publish("b1");
      if (read) clip(read); else Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
      rightClick(must(q(".bb-text")));
      await press("Paste and go");
      expect(calls("toolbar.paste")).toHaveLength(0);
      expect(said(words)).toBe(true);
    });

    it("sends the most the shell allows", async () => {
      publish("b1");
      clip(async () => "y".repeat(PASTE_MAX_SHELL));
      rightClick(must(q(".bb-text")));
      await press("Paste and go");
      expect(calls("toolbar.paste")).toHaveLength(1);
    });

    it("copies the link through the app's own Copy link item", async () => {
      publish("b1");
      rightClick(must(q(".bb-text")));
      await press("Copy link");
      expect(must(calls("toolbar.item").at(-1)).args).toMatchObject({ id: "menu:copyLink" });
      expect(menuItems()).toEqual([]);
    });
  });

  describe("the open field's menu", () => {
    it("replaces the native menu, and offers Copy link only while the address is untouched", async () => {
      publish("b1");
      const input = openField();
      expect(rightClick(input).defaultPrevented).toBe(true);
      expect(labels()).toEqual(["Paste and go", "Copy link"]);
      await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      await type(input, "git");
      rightClick(input);
      expect(labels()).toEqual(["Paste and go"]);
    });

    it("keeps the field open while the menu is used, and goes with the pasted text", async () => {
      publish("b1", state({ tabId: "t4" }));
      clip(async () => "mini roadmap");
      const input = openField();
      await type(input, "git");
      rightClick(input);
      act(() => { item("Paste and go").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); item("Paste and go").focus(); });
      expect(q('[data-testid="band-address"]')).not.toBeNull();
      await press("Paste and go");
      expect(must(calls("toolbar.paste").at(-1)).args).toEqual({ text: "mini roadmap", tabId: "t4" });
      expect(calls("toolbar.commit")).toHaveLength(0);
      expect(q('[data-testid="band-address"]')).toBeNull();
    });

    it("leaves the right-click alone while composing text", () => {
      publish("b1");
      const input = openField();
      act(() => { input.dispatchEvent(new Event("compositionstart", { bubbles: true })); });
      expect(rightClick(input).defaultPrevented).toBe(false);
      expect(menuItems()).toEqual([]);
    });

    it("copies the link from the field's menu", async () => {
      publish("b1");
      const input = openField();
      rightClick(input);
      await press("Copy link");
      expect(must(calls("toolbar.item").at(-1)).args).toMatchObject({ id: "menu:copyLink" });
    });

    it("leaves the field open and the draft as it was when the menu is dismissed", async () => {
      publish("b1");
      const input = openField();
      await type(input, "git");
      rightClick(input);
      act(() => { document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); window.dispatchEvent(new PointerEvent("pointerup")); });
      await act(async () => { await new Promise((r) => setTimeout(r, 220)); }); // the menu's backdrop lets go of the press a moment after the release
      expect(menuItems()).toEqual([]);
      expect(q('[data-testid="band-address"]')).not.toBeNull();
      expect(input.value).toBe("git");
    });
  });
});
