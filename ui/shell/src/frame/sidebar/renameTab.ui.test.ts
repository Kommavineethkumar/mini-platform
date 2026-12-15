// @vitest-environment happy-dom
// "Rename tab…": the Browser tab menu opens a dialog (prefilled with the title), Save sends the cleaned name, Reset name sends the
// reset action, and a tab that is private, redacted, agent-owned or gone never gets a command.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Fragment, h, render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { EntryMenu, EntryRow, type MenuAt } from "./rows";
import { RenameTabMount } from "./RenameTab";
import { apps, toasts } from "../../state/store";
import { politeText } from "../../state/announce";
import { entries, sidebarEntries } from "../../state/sidebar";
import { GROUP_NAME_MAX, TAB_NAME_MAX, canRenameGroup, canRenameTab, cleanTabName, hasCustomName, renameTabAsk } from "../../state/renameTab";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { sidebarCommand } from "./commands";
import { runRowAction } from "./placeUndo";
vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./placeUndo", () => ({ runRowAction: vi.fn() }));

/** The sidebar's part of the flow: its rows, the row menu and the dialog. */
function Host() {
  const [menu, setMenu] = useState<MenuAt | null>(null);
  return h(Fragment, null,
    ...entries.value.map((e) => h(EntryRow, { key: keyOf(e), node: { entry: e, children: [] }, onMenu: setMenu })),
    menu ? h(EntryMenu, { m: menu, onClose: () => setMenu(null), onSnooze: () => {} }) : null,
    h(RenameTabMount, {}));
}

const B = "dev.mini.browser";
const RENAME = { id: "rename", label: "Rename tab…" };
const RESET = { id: "renameReset", label: "Reset tab name" };
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: B, id, kind: "tab", title: `Tab ${id}`, url: `https://${id}.example/`, actions: [RENAME], ...extra });
const cmd = vi.mocked(sidebarCommand);
const runAct = vi.mocked(runRowAction);
let root: HTMLElement;
const mountRows = (list: SbEntry[]) => { act(() => { sidebarEntries.value = list; }); };
beforeEach(() => {
  apps.value = [{ id: B, enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [], views: [{ id: "main" }] } } as never];
  toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
  sidebarEntries.value = [tab("a")];
  act(() => render(h(Host, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); renameTabAsk.value = null; sidebarEntries.value = []; apps.value = []; vi.clearAllMocks(); });

function must<T>(v: T | null | undefined, what: string): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const row = (title: string) => must([...root.querySelectorAll<HTMLButtonElement>("button.sb-r")].find((b) => b.querySelector(".t")?.textContent === title), title);
const itemOf = (title: string) => must(row(title).closest(".sb-item"), `${title} item`);
const menuItem = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.includes(text));
const rightClick = (title: string) => act(() => { itemOf(title).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 10, clientY: 10 })); });
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const input = () => must(dialog()?.querySelector<HTMLInputElement>("input"), "name field");
const button = (text: string) => [...(dialog()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent === text);
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };
const type = (v: string) => act(() => { const i = input(); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); });
const press = async (text: string) => { act(() => { must(button(text), `${text} button`).click(); }); await flush(); };
const openFor = (title: string) => { rightClick(title); act(() => { must(menuItem("Rename tab"), "Rename tab item").click(); }); };
const pressEscape = () => act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });

it("cleanTabName folds runs of spaces, tabs and newlines into one space and trims the ends", () => {
  expect(cleanTabName("  Trip \t plan\n\n now  ")).toBe("Trip plan now");
});

it("cleanTabName cuts a long name to the limit and returns nothing for whitespace only", () => {
  expect(TAB_NAME_MAX).toBe(60);
  expect(cleanTabName("x".repeat(100))).toBe("x".repeat(60));
  expect(cleanTabName(`${"x".repeat(59)} yyyy`)).toBe("x".repeat(59));
  expect(cleanTabName(" \n\t ")).toBe("");
});

it("cleanTabName cuts by whole characters, so an emoji at the limit is kept or dropped, never split", () => {
  const kept = `${"x".repeat(59)}😀`;
  expect(cleanTabName(kept)).toBe(kept);
  expect(cleanTabName(`${kept}yy`)).toBe(kept);
  expect(cleanTabName(`${"x".repeat(60)}😀`)).toBe("x".repeat(60));
  expect(cleanTabName("😀".repeat(70))).toBe("😀".repeat(TAB_NAME_MAX));
  expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(cleanTabName("😀".repeat(70)))).toBe(false);
});

it("canRenameTab holds for an open Browser tab that offers rename, and for nothing else", () => {
  expect(canRenameTab(tab("a"))).toBe(true);
  expect(canRenameTab(tab("a", { private: true }))).toBe(false);
  expect(canRenameTab(tab("a", { redacted: true }))).toBe(false);
  expect(canRenameTab(tab("a", { state: { agent: true } }))).toBe(false);
  expect(canRenameTab(tab("a", { actions: [] }))).toBe(false);
  expect(canRenameTab(tab("a", { actions: undefined }))).toBe(false);
  expect(canRenameTab(tab("a", { appId: "dev.mini.files" }))).toBe(false);
  expect(canRenameTab(tab("a", { kind: "session" }))).toBe(false);
  expect(canRenameTab(null)).toBe(false);
});

it("hasCustomName is true only when the entry offers the reset action", () => {
  expect(hasCustomName(tab("a"))).toBe(false);
  expect(hasCustomName(tab("a", { actions: [RENAME, RESET] }))).toBe(true);
});

it("Rename tab… opens a dialog titled Rename tab, prefilled with the title, and sends nothing", () => {
  openFor("Tab a");
  expect(dialog()?.textContent).toContain("Rename tab");
  expect(input().value).toBe("Tab a");
  expect(cmd).not.toHaveBeenCalled();
  expect(runAct).not.toHaveBeenCalled();
  expect(button("Reset name")).toBeUndefined();
});

it.each([
  ["private", { private: true }],
  ["redacted", { redacted: true }],
  ["agent-owned", { state: { agent: true } }],
] as const)("a %s Browser tab shows no Rename item, opens no dialog and sends nothing", (_n, extra) => {
  mountRows([tab("p", extra)]);
  rightClick("Tab p");
  expect(menuItem("Open")).toBeDefined();
  expect(menuItem("Rename")).toBeUndefined();
  expect(dialog()).toBeNull();
  expect(cmd).not.toHaveBeenCalled();
  expect(runAct).not.toHaveBeenCalled();
});

it("a Browser tab's menu never lists the reset action, even on a renamed tab", () => {
  mountRows([tab("a", { actions: [RENAME, RESET] })]);
  rightClick("Tab a");
  expect(menuItem("Rename tab")).toBeDefined();
  expect(menuItem("Reset tab name")).toBeUndefined();
});

it("another app's rename action, and a Browser tab's other actions, still go to runRowAction", () => {
  const pin = { id: "pin", label: "Pin tab" };
  apps.value = [...apps.value, { id: "dev.mini.files", enabled: true, scope: { kind: "local" }, manifest: { name: "Files", capabilities: [], views: [{ id: "main" }] } } as never];
  mountRows([tab("a", { actions: [RENAME, pin] }), { appId: "dev.mini.files", id: "f", kind: "tab", title: "File f", actions: [RENAME] }]);
  rightClick("Tab a");
  act(() => { must(menuItem("Pin tab"), "Pin tab").click(); });
  expect(runAct).toHaveBeenLastCalledWith(expect.objectContaining({ id: "a" }), "pin");
  rightClick("File f");
  act(() => { must(menuItem("Rename tab"), "Rename tab").click(); });
  expect(runAct).toHaveBeenLastCalledWith(expect.objectContaining({ id: "f" }), "rename");
  expect(dialog()).toBeNull();
});

it("Save sends the cleaned name, closes the dialog and announces it", async () => {
  cmd.mockResolvedValueOnce({} as never);
  openFor("Tab a");
  type("  Trip   plan ");
  await press("Save");
  expect(cmd).toHaveBeenCalledTimes(1);
  expect(cmd).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), "action", { action: "rename", name: "Trip plan" });
  expect(dialog()).toBeNull();
  expect(renameTabAsk.value).toBeNull();
  expect(politeText.value).toContain("Trip plan");
});

it("Save without editing closes the dialog and sends nothing", async () => {
  openFor("Tab a");
  await press("Save");
  expect(cmd).not.toHaveBeenCalled();
  expect(dialog()).toBeNull();
});

it("Save without editing a long or oddly spaced title sends nothing, so it is never frozen as a name", async () => {
  mountRows([tab("l", { title: "L".repeat(100) }), tab("s", { title: "Two  spaces   here " })]);
  openFor("L".repeat(100));
  await press("Save");
  expect(dialog()).toBeNull();
  openFor("Two  spaces   here ");
  await press("Save");
  expect(dialog()).toBeNull();
  expect(cmd).not.toHaveBeenCalled();
});

it("editing the field back to the same cleaned title and pressing Save sends nothing", async () => {
  openFor("Tab a");
  type("Something else");
  type("  Tab   a ");
  await press("Save");
  expect(cmd).not.toHaveBeenCalled();
  expect(dialog()).toBeNull();
});

it("Save with a blank name keeps the dialog open, sends nothing and says why", async () => {
  openFor("Tab a");
  type("   ");
  await press("Save");
  expect(cmd).not.toHaveBeenCalled();
  expect(dialog()?.textContent).toContain("Give the tab a name.");
});

it("Reset name is shown only for a tab that offers the reset action", () => {
  mountRows([tab("a", { actions: [RENAME, RESET] })]);
  openFor("Tab a");
  expect(button("Reset name")).toBeDefined();
  act(() => { renameTabAsk.value = null; });
  mountRows([tab("a")]);
  openFor("Tab a");
  expect(button("Reset name")).toBeUndefined();
});

it("Reset name sends the reset action with no name, closes the dialog and announces it", async () => {
  mountRows([tab("a", { actions: [RENAME, RESET] })]);
  cmd.mockResolvedValueOnce({} as never);
  openFor("Tab a");
  await press("Reset name");
  expect(cmd).toHaveBeenCalledTimes(1);
  expect(cmd).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), "action", { action: "renameReset" });
  expect(dialog()).toBeNull();
  expect(politeText.value).toContain("Tab name reset.");
});

it("Cancel and Escape close the dialog and send nothing", async () => {
  openFor("Tab a");
  await press("Cancel");
  expect(dialog()).toBeNull();
  expect(renameTabAsk.value).toBeNull();
  openFor("Tab a");
  pressEscape();
  expect(dialog()).toBeNull();
  expect(renameTabAsk.value).toBeNull();
  expect(cmd).not.toHaveBeenCalled();
});

it.each([
  ["private", { private: true }],
  ["redacted", { redacted: true }],
  ["agent-owned", { state: { agent: true } }],
] as const)("a tab that turns %s while the dialog is open closes it, shows no title and Save sends nothing", async (_n, extra) => {
  openFor("Tab a");
  mountRows([tab("a", extra)]);
  await flush();
  expect(dialog()).toBeNull();
  expect(renameTabAsk.value).toBeNull();
  expect(document.body.textContent).not.toContain("Rename tab");
  expect(cmd).not.toHaveBeenCalled();
});

it("a tab that leaves the list while the dialog is open closes it and sends nothing", async () => {
  openFor("Tab a");
  mountRows([]);
  await flush();
  expect(dialog()).toBeNull();
  expect(renameTabAsk.value).toBeNull();
  expect(cmd).not.toHaveBeenCalled();
});

it("when the Browser does not answer the dialog stays open and Save works again", async () => {
  cmd.mockResolvedValueOnce(null as never);
  openFor("Tab a");
  type("Plan");
  await press("Save");
  expect(dialog()).not.toBeNull();
  cmd.mockResolvedValueOnce({} as never);
  await press("Save");
  expect(cmd).toHaveBeenCalledTimes(2);
  expect(dialog()).toBeNull();
});

it("a double press of Save sends one command", async () => {
  let release: (v: unknown) => void = () => {};
  cmd.mockReturnValueOnce(new Promise((r) => { release = r; }) as never);
  openFor("Tab a");
  type("Plan");
  act(() => { must(button("Save"), "Save").click(); must(button("Save"), "Save").click(); });
  await flush();
  expect(cmd).toHaveBeenCalledTimes(1);
  release({});
  await flush();
  expect(dialog()).toBeNull();
});

it.each([["Tab b"], ["Tab a"]])("a late answer for a cancelled dialog does not close the %s dialog opened after it", async (next) => {
  let release: (v: unknown) => void = () => {};
  cmd.mockReturnValueOnce(new Promise((r) => { release = r; }) as never);
  mountRows([tab("a"), tab("b")]);
  openFor("Tab a");
  type("Plan");
  act(() => { must(button("Save"), "Save").click(); });
  await flush();
  pressEscape();
  expect(dialog()).toBeNull();
  openFor(next);
  const asked = renameTabAsk.value;
  expect(asked?.current).toBe(next);
  release({});
  await flush();
  expect(cmd).toHaveBeenCalledTimes(1);
  expect(dialog()).not.toBeNull();
  expect(renameTabAsk.value).toBe(asked);
  expect(input().value).toBe(next);
  expect(cmd).toHaveBeenCalledTimes(1);
});

it("the dialog says the name is private to the person and makes no claim about how long it lasts", () => {
  openFor("Tab a");
  expect(dialog()?.textContent).toContain("Only you see this name.");
  expect(dialog()?.textContent).not.toMatch(/stays|until|always|forever/i);
});

it("a title that looks like markup is only the input's value", () => {
  mountRows([tab("x", { title: "<img src=x onerror=alert(1)>" })]);
  openFor("<img src=x onerror=alert(1)>");
  expect(dialog()?.querySelector("img")).toBeNull();
  expect(input().value).toBe("<img src=x onerror=alert(1)>");
});

describe("Rename group…", () => {
  const RENAME_GROUP = { id: "renameGroup", label: "Rename group…" };
  const inGroup = (id: string, extra: Partial<SbEntry> = {}) =>
    tab(id, { group: { id: "g1", title: "Trip" }, actions: [RENAME, RENAME_GROUP], ...extra });
  const openGroupFor = (title: string) => { rightClick(title); act(() => { must(menuItem("Rename group"), "Rename group item").click(); }); };

  it("canRenameGroup holds for a grouped Browser tab that offers it, and for nothing else", () => {
    expect(canRenameGroup(inGroup("a"))).toBe(true);
    expect(canRenameGroup(inGroup("a", { group: undefined }))).toBe(false);
    expect(canRenameGroup(inGroup("a", { private: true }))).toBe(false);
    expect(canRenameGroup(inGroup("a", { state: { agent: true } }))).toBe(false);
    expect(canRenameGroup(inGroup("a", { actions: [RENAME] }))).toBe(false);
    expect(canRenameGroup(inGroup("a", { appId: "dev.mini.files" }))).toBe(false);
    expect(canRenameGroup(null)).toBe(false);
  });

  it("opens the dialog prefilled with the group's name, with no Reset, and saves the cleaned name for that tab", async () => {
    mountRows([inGroup("a")]);
    openGroupFor("Tab a");
    expect(dialog()?.textContent).toContain("Rename group");
    expect(input().value).toBe("Trip");
    expect(button("Reset name")).toBeUndefined();
    cmd.mockResolvedValueOnce({} as never);
    type("  Summer \n trip ");
    await press("Save");
    expect(cmd).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), "action", { action: "renameGroup", name: "Summer trip", expectedGroupId: "g1" });
    expect(runAct).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
    expect(politeText.value).toContain("Group renamed to");
  });

  it("refuses an empty name in plain words and sends nothing; an untouched Save sends nothing", async () => {
    mountRows([inGroup("a")]);
    openGroupFor("Tab a");
    type("   ");
    await press("Save");
    expect(dialog()?.textContent).toContain("Give the group a name.");
    type("Trip");
    await press("Save");
    expect(cmd).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it("cuts the name at the group limit", async () => {
    mountRows([inGroup("a")]);
    openGroupFor("Tab a");
    cmd.mockResolvedValueOnce({} as never);
    type("y".repeat(GROUP_NAME_MAX + 10));
    await press("Save");
    expect(cmd).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), "action", { action: "renameGroup", name: "y".repeat(GROUP_NAME_MAX), expectedGroupId: "g1" });
  });

  it("does not save under another group with the same name and leaves the draft available", async () => {
    const moved = inGroup("a", { group: { id: "g2", title: "Trip" } });
    mountRows([inGroup("a"), inGroup("b")]);
    openGroupFor("Tab a");
    type("Reviewed name");
    mountRows([moved, inGroup("b")]);
    await press("Save");
    expect(cmd).not.toHaveBeenCalled();
    expect(input().value).toBe("Reviewed name");
    expect(button("Save")?.disabled).toBe(true);
    expect(dialog()?.textContent).toContain("Open Rename group again");
    await press("Cancel");
    expect(dialog()).toBeNull();
    openGroupFor("Tab a");
    cmd.mockResolvedValueOnce({} as never);
    type("Second group");
    await press("Save");
    expect(cmd).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "a", group: moved.group }), "action", { action: "renameGroup", name: "Second group", expectedGroupId: "g2" });
  });

  it("rechecks the exact group even when Save lands before the moved row redraws", async () => {
    mountRows([inGroup("a"), inGroup("b")]);
    openGroupFor("Tab a");
    type("Reviewed name");
    const save = must(button("Save"), "Save button");
    act(() => {
      sidebarEntries.value = [inGroup("a", { group: { id: "g2", title: "Trip" } }), inGroup("b")];
      expect(save.disabled).toBe(false);
      save.click();
    });
    await flush();
    expect(cmd).not.toHaveBeenCalled();
    expect(input().value).toBe("Reviewed name");
  });

  it("closes when the tab leaves its group, and the row is hidden when the group may not be renamed", () => {
    mountRows([inGroup("a")]);
    openGroupFor("Tab a");
    mountRows([inGroup("a", { group: undefined })]);
    expect(dialog()).toBeNull();
    expect(renameTabAsk.value).toBeNull();
    mountRows([inGroup("b", { private: true })]);
    rightClick("Tab b");
    expect(menuItem("Rename group")).toBeUndefined();
  });
});

