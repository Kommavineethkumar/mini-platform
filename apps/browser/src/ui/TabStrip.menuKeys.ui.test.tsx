import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { formatShortcut } from "@mini/kit";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

// Only the tab strip is real; the page, tab and host plumbing around it is stubbed with signals the tests drive.
const tabs = signal<unknown>({ tabs: [], groups: [] });
const activeTab = signal<unknown>(undefined);
const audible = signal<ReadonlySet<string>>(new Set());
const muteStatus = signal<Record<string, { muted: boolean; state: "pending" | "failed"; error?: string }>>({});
const owners = signal<Record<string, { instance: string; at: number }>>({});
const handleSidebarCommand = vi.fn(async () => {});
const quietToast = vi.fn();
const context = { account: "fixture-account", workspace: "fixture-workspace", project: "fixture-project" };
vi.mock("../mini", () => ({ standalone: true, mini: { context } }));
vi.mock("../live", () => ({ quietToast }));
const setTabMuted = vi.fn(async () => {});
const retryTabMute = vi.fn(async () => {});
const activate = vi.fn(async () => {});
const closeTabWithUndo = vi.fn(async () => true);
const askingLines = signal<Record<string, string>>({});
vi.mock("../state", () => ({ tabs, activeTab, instanceId: () => "pane-1" }));
vi.mock("../pages", () => ({ pages: signal({}), audible, tabMuteStatus: muteStatus, owners, setTabMuted, retryTabMute, engineOfTab: () => undefined }));
vi.mock("../sidebar", () => ({ handleSidebarCommand }));
vi.mock("../tabDrag", () => ({ allowTabDrop: vi.fn(), dropTab: vi.fn(), endTabDrag: vi.fn(), startTabDrag: vi.fn() }));
vi.mock("../engines/registry", () => ({ engines: signal([]), menuCtx: vi.fn() }));
vi.mock("../tabActions", () => ({ activate, closeTab: vi.fn(), newTab: vi.fn() }));
vi.mock("../askPulse", () => ({ askingLines }));
vi.mock("../closeUndo", () => ({ closeTabWithUndo }));
const { TabStrip } = await import("./TabStrip");

let root: HTMLDivElement;
const tab = (id: string, extra: Record<string, unknown> = {}) => ({ id, url: `https://${id}.example/`, title: id.toUpperCase(), lastActive: 1, ...extra });
const chip = (id: string) => must([...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((el) => el.textContent?.includes(id.toUpperCase())), `tab ${id}`);
const open = async (id: string) => { await act(async () => { chip(id).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); }); };
const keyOf = (name: string) => {
  const item = [...document.querySelectorAll<HTMLElement>('[aria-label="Tab options"] [role="menuitem"]')].find((el) => el.querySelector(".t")?.textContent?.trim().startsWith(name));
  if (!item) throw new Error(`Missing tab option: ${name}`);
  return item.querySelector(".mi-k")?.textContent ?? null;
};
const names = () => [...document.querySelectorAll<HTMLElement>('[aria-label="Tab options"] [role="menuitem"]')].map((el) => el.querySelector(".t")?.textContent?.trim());

beforeEach(async () => {
  root = document.createElement("div"); document.body.append(root);
  const rows = [tab("a"), tab("b")];
  tabs.value = { tabs: rows, groups: [] }; activeTab.value = rows[0];
  audible.value = new Set(); muteStatus.value = {}; askingLines.value = {}; owners.value = {};
  await act(async () => render(h(TabStrip, {}), root));
});
afterEach(() => { render(null, root); root.remove(); });

describe("keys in the tab menu", () => {
  it("the menu on the front tab shows the keys of Pin tab, Copy as Markdown link and Close tab", async () => {
    await open("a");
    expect(keyOf("Pin tab")).toBe(formatShortcut("Mod+Shift+P"));
    expect(keyOf("Close tab")).toBe(formatShortcut("Mod+W"));
    await act(async () => { [...document.querySelectorAll<HTMLElement>('[aria-label="Tab options"] [role="menuitem"]')].find((el) => el.textContent?.includes("More"))?.click(); });
    if (names().some((n) => n?.startsWith("Copy as Markdown link"))) expect(keyOf("Copy as Markdown link")).toBe(formatShortcut("Mod+Alt+Shift+C"));
    else throw new Error(`No Markdown link row in: ${names().join(", ")}`);
  });

  it("the menu on another tab shows none, since the keys act on the tab in front", async () => {
    await open("b");
    expect(names().length).toBeGreaterThan(0);
    expect(document.querySelectorAll('[aria-label="Tab options"] .mi-k')).toHaveLength(0);
  });
});
