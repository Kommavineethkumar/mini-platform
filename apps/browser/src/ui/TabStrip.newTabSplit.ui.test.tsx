// The tab strip's + button: a plain click is a new tab in this pane; Option-click (Alt) opens a new tab in a split instead.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";

const tabs = signal<{ tabs: unknown[]; groups: unknown[]; activeId?: string }>({ tabs: [], groups: [] });
const activeTab = signal<unknown>(undefined);
const context = { account: "fixture-account", workspace: "fixture-workspace", project: "fixture-project" };
vi.mock("../mini", () => ({ standalone: true, mini: { context } }));
vi.mock("../live", () => ({ quietToast: vi.fn() }));
const newTab = vi.fn(async () => {});
const newTabInSplit = vi.fn();
vi.mock("../state", () => ({ tabs, activeTab, instanceId: () => "pane-1" }));
vi.mock("../pages", () => ({ pages: signal({}), audible: signal(new Set()), tabMuteStatus: signal({}), owners: signal({}), setTabMuted: vi.fn(), retryTabMute: vi.fn(), engineOfTab: () => undefined }));
vi.mock("../sidebar", () => ({ handleSidebarCommand: vi.fn() }));
vi.mock("../tabDrag", () => ({ allowTabDrop: vi.fn(), dropTab: vi.fn(), endTabDrag: vi.fn(), startTabDrag: vi.fn() }));
vi.mock("../engines/registry", () => ({ engines: signal([]), menuCtx: vi.fn() }));
vi.mock("../tabActions", () => ({ activate: vi.fn(async () => {}), closeTab: vi.fn(), newTab, newTabInSplit }));
vi.mock("../askPulse", () => ({ askingLines: signal({}) }));
vi.mock("../closeUndo", () => ({ closeTabWithUndo: vi.fn(async () => true) }));
const { TabStrip } = await import("./TabStrip");

let root: HTMLDivElement;
const plus = () => { const b = root.querySelector<HTMLButtonElement>('button[aria-label="New tab"]'); if (!b) throw new Error("no New tab button"); return b; };
const click = (init: MouseEventInit = {}) => act(() => { plus().dispatchEvent(new MouseEvent("click", { bubbles: true, ...init })); });

beforeEach(async () => {
  root = document.createElement("div"); document.body.appendChild(root);
  tabs.value = { tabs: [{ id: "a", url: "https://a.example/", title: "A", lastActive: 1 }], groups: [], activeId: "a" };
  await act(async () => render(h(TabStrip, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.clearAllMocks(); });

it("a plain click opens a new tab here", () => {
  click();
  expect(newTab).toHaveBeenCalledTimes(1);
  expect(newTabInSplit).not.toHaveBeenCalled();
});
it("an Alt-click opens a new tab in a split, not here", () => {
  click({ altKey: true });
  expect(newTabInSplit).toHaveBeenCalledTimes(1);
  expect(newTab).not.toHaveBeenCalled();
});
it("a Shift-click is a plain click", () => {
  click({ shiftKey: true });
  expect(newTab).toHaveBeenCalledTimes(1);
  expect(newTabInSplit).not.toHaveBeenCalled();
});
it("the tooltip says what the modifier does and keeps the button's name", () => {
  expect(plus().title).toMatch(/^New tab \((⌥|Alt)-click: in a split\)$/);
  expect(plus().getAttribute("aria-label")).toBe("New tab");
});
