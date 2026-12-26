import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { MiniApiError } from "@mini/sdk";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

// Rename tab… in the strip's own menu. Only the strip and the rename dialog are real; the tab plumbing around them is stubbed.
type FixtureTab = Record<string, unknown>;
const tabs = signal<{ tabs: FixtureTab[]; groups: unknown[] }>({ tabs: [], groups: [] });
const activeTab = signal<FixtureTab | undefined>(undefined);
const owners = signal<Record<string, { instance: string; at: number }>>({});
const handleSidebarCommand = vi.fn(async (_name: string, _args: unknown) => {});
const quietToast = vi.fn();
const context = { account: "fixture-account", org: "fixture-org", workspace: "fixture-workspace", project: "fixture-project" };
vi.mock("../mini", () => ({ standalone: true, mini: { context } }));
vi.mock("../live", () => ({ quietToast }));
vi.mock("../state", () => ({ tabs, activeTab, instanceId: () => "pane-1" }));
vi.mock("../pages", () => ({ pages: signal({}), audible: signal<ReadonlySet<string>>(new Set()), tabMuteStatus: signal({}), owners, setTabMuted: vi.fn(async () => {}), retryTabMute: vi.fn(async () => {}), engineOfTab: () => undefined }));
vi.mock("../sidebar", () => ({ handleSidebarCommand }));
vi.mock("../tabDrag", () => ({ allowTabDrop: vi.fn(), dropTab: vi.fn(), endTabDrag: vi.fn(), startTabDrag: vi.fn() }));
vi.mock("../engines/registry", () => ({ engines: signal([]), menuCtx: vi.fn() }));
vi.mock("../tabActions", () => ({ activate: vi.fn(async () => {}), closeTab: vi.fn(), newTab: vi.fn(), useOcclusion: vi.fn() }));
vi.mock("../askPulse", () => ({ askingLines: signal<Record<string, string>>({}) }));
vi.mock("../closeUndo", () => ({ closeTabWithUndo: vi.fn(async () => true) }));
const { TabStrip } = await import("./TabStrip");

const FAILED = "Browser couldn’t rename that tab. Check the tab before trying again.";
const CONTEXT_CHANGED = "The account, workspace or project changed. Check the tab before trying again.";

let root: HTMLDivElement;
const tab = (id: string, extra: Record<string, unknown> = {}) => ({ id, url: `https://${id}.example/`, title: id.toUpperCase(), lastActive: 1, ...extra });
const chip = (id: string) => must(root.querySelector<HTMLElement>(`[role="tab"][data-tab-id="${id}"]`), `tab ${id}`);
const show = async () => { await act(async () => render(h(TabStrip, {}), root)); };
const options = () => [...document.querySelectorAll<HTMLElement>('[aria-label="Tab options"] [role="menuitem"]')].map((el) => el.textContent?.trim());
/** Opens the menu on tab `id` and reveals the rows behind More…, where Rename tab… waits. */
const openOptions = async (id: string) => {
  await act(() => { chip(id).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
  const more = [...document.querySelectorAll<HTMLElement>('[aria-label="Tab options"] [role="menuitem"]')].find((el) => el.textContent?.trim() === "More…");
  if (more) await act(() => more.click());
};
const option = (name: string) => must([...document.querySelectorAll<HTMLElement>('[aria-label="Tab options"] [role="menuitem"]')].find((el) => el.textContent?.trim() === name), `option ${name}`);
const dialog = () => document.querySelector<HTMLElement>('[aria-label="Rename tab"]');
const field = () => must(dialog()?.querySelector("input"), "name field");
const button = (label: string) => must([...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === label), `button ${label}`);
const type = async (value: string) => { await act(async () => { field().value = value; field().dispatchEvent(new Event("input", { bubbles: true })); }); };
/** The press sends through a few awaits (dialog, strip, sidebar command) before the prompt closes or shows its sentence. */
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
/** Opens the menu on tab `id` and chooses Rename tab…. */
const askToRename = async (id = "b") => { await openOptions(id); await act(() => option("Rename tab…").click()); };

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  tabs.value = { tabs: [tab("a"), tab("b")], groups: [] };
  activeTab.value = tabs.value.tabs[0];
  owners.value = {};
  context.account = "fixture-account"; context.org = "fixture-org"; context.workspace = "fixture-workspace"; context.project = "fixture-project"; quietToast.mockClear(); handleSidebarCommand.mockReset(); handleSidebarCommand.mockResolvedValue(undefined);
});
afterEach(() => { render(null, root); root.remove(); });

it("offers Rename tab… on an ordinary tab, and keeps Reset name out of the menu as the shell does", async () => {
  await show();
  await openOptions("b");
  expect(options()).toContain("Rename tab…");
  expect(options()).not.toContain("Reset name");
  render(null, root);
  tabs.value = { tabs: [tab("a"), tab("b", { name: "Budget" })], groups: [] };
  await show();
  await openOptions("b");
  expect(options().filter((o) => o === "Rename tab…")).toHaveLength(1);
  expect(options()).not.toContain("Reset name");
});

it.each([
  ["a private tab", { private: true }],
  ["an agent's tab", { agent: true, control: "agent" }],
])("offers no rename rows on %s", async (_label, extra) => {
  tabs.value = { tabs: [tab("a"), tab("b", extra)], groups: [] };
  await show();
  await openOptions("b");
  expect(options().length).toBeGreaterThan(0);
  expect(options()).not.toContain("Rename tab…");
  expect(options()).not.toContain("Reset name");
});

it("opens the prompt with the tab's title filled in, and sends nothing until Save", async () => {
  await show();
  await askToRename("b");
  expect(document.querySelector('[aria-label="Tab options"]')).toBeNull();
  expect(dialog()).not.toBeNull();
  expect(field().value).toBe("B");
  expect(handleSidebarCommand).not.toHaveBeenCalled();
});

it("opens with the custom name when the tab has one", async () => {
  tabs.value = { tabs: [tab("a"), tab("b", { name: "Budget" })], groups: [] };
  await show();
  await askToRename("b");
  expect(field().value).toBe("Budget");
});

it("Save sends the typed name for that tab and closes the prompt", async () => {
  await show();
  await askToRename("b");
  await type("  Trip   plans ");
  await act(async () => { button("Save").click(); }); await settle();
  expect(handleSidebarCommand).toHaveBeenCalledExactlyOnceWith("sidebar.action", { id: "b", action: "rename", name: "Trip plans" });
  expect(dialog()).toBeNull();
  expect(quietToast).not.toHaveBeenCalled();
});

it("Enter in the name field saves once", async () => {
  await show();
  await askToRename("b");
  await type("Trip plans");
  await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await settle();
  expect(handleSidebarCommand).toHaveBeenCalledExactlyOnceWith("sidebar.action", { id: "b", action: "rename", name: "Trip plans" });
  expect(dialog()).toBeNull();
});

it("offers Reset name in the prompt only for a tab that has a name", async () => {
  await show();
  await askToRename("b");
  expect([...(dialog()?.querySelectorAll("button") ?? [])].some((b) => b.textContent?.trim() === "Reset name")).toBe(false);
});

it("Reset name inside the prompt sends renameReset and closes it", async () => {
  tabs.value = { tabs: [tab("a"), tab("b", { name: "Budget" })], groups: [] };
  await show();
  await askToRename("b");
  await act(async () => { button("Reset name").click(); }); await settle();
  expect(handleSidebarCommand).toHaveBeenCalledExactlyOnceWith("sidebar.action", { id: "b", action: "renameReset" });
  expect(dialog()).toBeNull();
});

it("Cancel closes the prompt and sends nothing", async () => {
  await show();
  await askToRename("b");
  await type("Trip plans");
  await act(async () => { button("Cancel").click(); });
  expect(dialog()).toBeNull();
  expect(handleSidebarCommand).not.toHaveBeenCalled();
});

it("keeps the prompt open and shows the Browser's own refusal", async () => {
  handleSidebarCommand.mockRejectedValueOnce(new MiniApiError("conflict", "Private tabs can't be renamed."));
  await show();
  await askToRename("b");
  await type("Trip plans");
  await act(async () => { button("Save").click(); }); await settle();
  expect(dialog()).not.toBeNull();
  expect(dialog()?.textContent).toContain("Private tabs can't be renamed.");
  expect(button("Save").disabled).toBe(false);
});

it.each([
  ["a plain error", new Error("EIO /var/folders/secret/tabs.json")],
  ["a host error that happens to share a planner code", new MiniApiError("conflict", "EIO /var/folders/secret/tabs.json", 409)],
  ["a host failure", new MiniApiError("internal", "EIO /var/folders/secret/tabs.json", 500)],
  ["a failure without a status that has another code", new MiniApiError("network_error", "EIO /var/folders/secret/tabs.json")],
])("says one fixed sentence for %s and never shows its text", async (_label, failure) => {
  handleSidebarCommand.mockRejectedValueOnce(failure);
  await show();
  await askToRename("b");
  await type("Trip plans");
  await act(async () => { button("Save").click(); }); await settle();
  expect(dialog()?.textContent).toContain(FAILED);
  expect(document.body.textContent).not.toContain("EIO");
  expect(document.body.textContent).not.toContain("/var/folders");
});

it("says the same fixed sentence when a reset fails", async () => {
  tabs.value = { tabs: [tab("a"), tab("b", { name: "Budget" })], groups: [] };
  handleSidebarCommand.mockRejectedValueOnce(new Error("EIO /var/folders/secret/tabs.json"));
  await show();
  await askToRename("b");
  await act(async () => { button("Reset name").click(); }); await settle();
  expect(dialog()?.textContent).toContain(FAILED);
  expect(document.body.textContent).not.toContain("EIO");
});

it("closes the prompt when the tab closes while it is open", async () => {
  await show();
  await askToRename("b");
  await act(async () => { tabs.value = { tabs: [tab("a")], groups: [] }; });
  expect(dialog()).toBeNull();
  expect(handleSidebarCommand).not.toHaveBeenCalled();
});

it("closes the prompt when the tab turns private while it is open", async () => {
  await show();
  await askToRename("b");
  await act(async () => { tabs.value = { tabs: [tab("a"), tab("b", { private: true })], groups: [] }; });
  expect(dialog()).toBeNull();
  expect(handleSidebarCommand).not.toHaveBeenCalled();
});

it("closes the prompt when the tab turns into an agent's tab while it is open", async () => {
  await show();
  await askToRename("b");
  await act(async () => { tabs.value = { tabs: [tab("a"), tab("b", { agent: true, control: "agent" })], groups: [] }; });
  expect(dialog()).toBeNull();
});

it("says the context changed, and does not close, when the account changes during the save", async () => {
  let reject!: (reason: Error) => void;
  handleSidebarCommand.mockReturnValueOnce(new Promise<void>((_, no) => { reject = no; }));
  await show();
  await askToRename("b");
  await type("Trip plans");
  await act(async () => { button("Save").click(); }); await settle();
  context.account = "another-fixture-account";
  await act(async () => { reject(new MiniApiError("conflict", "Private tabs can't be renamed.")); }); await settle();
  expect(dialog()).not.toBeNull();
  expect(dialog()?.textContent).toContain(CONTEXT_CHANGED);
  expect(dialog()?.textContent).not.toContain("Private tabs");
});

// The dialog replaces the menu, so it has to retain the keyboard opener itself rather than the removed menu item.
async function askFromKeyboard() {
  const from = chip("b");
  from.focus();
  await act(() => { from.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true })); });
  await act(() => option("More…").click());
  await act(() => option("Rename tab…").click());
  expect(document.activeElement).toBe(field());
  return from;
}

function dismissByEscape() {
  (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
}

it.each(["Escape", "Cancel"] as const)("returns keyboard %s to the exact tab without selecting or changing it", async exit => {
  await show();
  const from = await askFromKeyboard();
  await type("Unsent tab name");
  await act(() => { if (exit === "Escape") dismissByEscape(); else button("Cancel").click(); });
  expect(dialog()).toBeNull();
  expect(document.activeElement).toBe(from);
  expect(activeTab.value?.id).toBe("a");
  expect(handleSidebarCommand).not.toHaveBeenCalled();
});

it.each(["account", "org", "workspace", "project"] as const)("does not return keyboard focus when %s changed", async key => {
  await show();
  const from = await askFromKeyboard();
  context[key] += "-changed";
  await act(dismissByEscape);
  expect(dialog()).toBeNull();
  expect(document.activeElement).not.toBe(from);
  expect(handleSidebarCommand).not.toHaveBeenCalled();
});

it("does not refocus the keyboard opener when a newer control has focus at dismissal", async () => {
  const newer = document.createElement("button");
  document.body.append(newer);
  try {
    await show();
    const from = await askFromKeyboard();
    await settle();
    await act(() => { newer.focus(); });
    expect(document.activeElement).toBe(newer);
    const refocus = vi.spyOn(from, "focus");
    await act(dismissByEscape);
    expect(dialog()).toBeNull();
    expect(refocus).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(from);
    expect(handleSidebarCommand).not.toHaveBeenCalled();
  } finally { newer.remove(); }
});
