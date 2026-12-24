// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

// Double-click and F2 on a tab in the strip open "Rename tab", as the menu's item does. The plumbing around the strip is stubbed.
type FixtureTab = Record<string, unknown>;
const tabs = signal<{ tabs: FixtureTab[]; groups: unknown[] }>({ tabs: [], groups: [] });
const activeTab = signal<FixtureTab | undefined>(undefined);
const context = { account: "a", org: "o", workspace: "w", project: "p" };
vi.mock("../mini", () => ({ standalone: true, mini: { context } }));
vi.mock("../live", () => ({ quietToast: vi.fn() }));
vi.mock("../state", () => ({ tabs, activeTab, instanceId: () => "pane-1" }));
vi.mock("../pages", () => ({ pages: signal({}), audible: signal<ReadonlySet<string>>(new Set()), tabMuteStatus: signal({}), owners: signal({}), setTabMuted: vi.fn(async () => {}), retryTabMute: vi.fn(async () => {}), engineOfTab: () => undefined }));
vi.mock("../sidebar", () => ({ handleSidebarCommand: vi.fn(async () => {}) }));
vi.mock("../tabDrag", () => ({ allowTabDrop: vi.fn(), dropTab: vi.fn(), endTabDrag: vi.fn(), startTabDrag: vi.fn() }));
vi.mock("../engines/registry", () => ({ engines: signal([]), menuCtx: vi.fn() }));
vi.mock("../tabActions", () => ({ activate: vi.fn(async () => {}), closeTab: vi.fn(), newTab: vi.fn(), useOcclusion: vi.fn() }));
vi.mock("../askPulse", () => ({ askingLines: signal<Record<string, string>>({}) }));
vi.mock("../closeUndo", () => ({ closeTabWithUndo: vi.fn(async () => true) }));
const { TabStrip } = await import("./TabStrip");

let root: HTMLDivElement;
const tab = (id: string, extra: Record<string, unknown> = {}) => ({ id, url: `https://${id}.example/`, title: id.toUpperCase(), lastActive: 1, ...extra });
const chip = (id: string) => must(root.querySelector<HTMLElement>(`[role="tab"][data-tab-id="${id}"]`), `tab ${id}`);
const dialog = () => document.querySelector<HTMLElement>('[aria-label="Rename tab"]');
const dbl = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true })); });
const key = (el: Element, k: string, init: KeyboardEventInit = {}) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })); });

beforeEach(async () => {
  root = document.createElement("div"); document.body.append(root);
  tabs.value = { tabs: [tab("a"), tab("b"), tab("p", { private: true }), tab("g", { agent: true })], groups: [] };
  activeTab.value = tabs.value.tabs[0];
  await act(async () => render(h(TabStrip, {}), root));
});
afterEach(() => { render(null, root); root.remove(); });

it("a double-click on a tab opens its rename dialog", async () => {
  await dbl(chip("b"));
  expect(dialog()).not.toBeNull();
});
it("a double-click on the close button does not rename", async () => {
  await dbl(must(chip("b").parentElement?.querySelector("button.x")));
  expect(dialog()).toBeNull();
});
it("a double-click with a modifier held does not rename", async () => {
  await act(() => { chip("b").dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, metaKey: true })); });
  expect(dialog()).toBeNull();
});
it("a private or agent tab does not rename on double-click or F2", async () => {
  for (const id of ["p", "g"]) { await dbl(chip(id)); await key(chip(id), "F2"); }
  expect(dialog()).toBeNull();
});
it("F2 on a focused tab opens its rename dialog; F2 with a modifier does not", async () => {
  await key(chip("a"), "F2", { shiftKey: true });
  expect(dialog()).toBeNull();
  await key(chip("a"), "F2");
  expect(dialog()).not.toBeNull();
});
