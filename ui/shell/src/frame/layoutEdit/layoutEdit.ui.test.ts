// @vitest-environment happy-dom
// The layout editor in the frame: ⌘⇧E and the top-band button open the scope bar, Enter edits, Esc leaves; the palette lists Edit
// layout and Revert; an area scope takes the regions it touches; a click on chrome selects a region; Save writes the store with
// the chosen workspaces; Revert to original switches My layout off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { LAYOUT_EDIT_KEY, emptyStore, type LayoutEditStore } from "@mini/types/layoutEdit";
import { Frame } from "../Frame";
import { PALETTE_COMMANDS, runCommand } from "../commands";
import { api } from "../../api/client";
import { apps, contexts, paletteOpen, sidebarCollapsed, winW } from "../../state/store";
import { frameSupport, patchRegion, phase, resetLayoutEditForTests, saveOpen, saved, scope, selection, setScope } from "../../state/layoutEdit";
import { politeText } from "../../state/announce";
import { markScope } from "./shellRegions";

vi.mock("../sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null } }));
vi.mock("../layer/FrameLayer", () => ({ FrameLayer: () => null }));
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const key = (k: string, o: KeyboardEventInit = {}) => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...o })); });
const modShiftE = () => key("E", { shiftKey: true, metaKey: isMac, ctrlKey: !isMac });
const settle = async () => { await act(async () => { await vi.dynamicImportSettled(); await new Promise((r) => setTimeout(r, 0)); }); };
const q = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);

let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.mocked(api.saveCoreSettings).mockClear();
  apps.value = [];
  contexts.value = { local: [{ id: "w1", name: "Personal" }, { id: "w2", name: "Work" }, { id: "w3", name: "Side" }], accounts: [], active: { workspace: "w1" } } as never;
  winW.value = 1400; sidebarCollapsed.value = false;
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Frame, {}), root));
});
afterEach(() => { act(() => { resetLayoutEditForTests(); }); act(() => render(null, root)); root.remove(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("entry points", () => {
  it("has a top-band button while editing, with the shortcut in its tooltip, outside every hideable region", async () => {
    expect(q(".topband .tb-edit")).toBeNull(); // at rest the layout menu has it
    modShiftE();
    await settle();
    const b = q<HTMLButtonElement>(".topband .tb-edit")!;
    expect(b.getAttribute("aria-label")).toBe("Stop editing the layout");
    expect(b.title).toMatch(/Stop editing the layout \((⌘⇧E|Ctrl\+Shift\+E)\)/);
    expect(b.hasAttribute("data-mini-edit-keep")).toBe(true);
    expect(b.closest('[data-mini-region="shell.topband.right"]')).not.toBeNull();
  });

  it("opens the scope bar on ⌘⇧E, confirms with Enter, and leaves with Esc", async () => {
    modShiftE();
    await settle();
    expect(phase.value).toBe("scope");
    const bar = q('[role="toolbar"][aria-label="Choose what to edit"]')!;
    expect(bar).not.toBeNull();
    const checked = bar.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')!;
    expect(checked.textContent).toContain("Entire Mini");
    expect(document.activeElement).toBe(checked); // focus leaves the app's frame or the band's button: Enter reaches the scope bar
    expect(document.documentElement.hasAttribute("data-mle-mode")).toBe(false);
    key("Enter");
    await settle();
    expect(phase.value).toBe("editing");
    expect(q('[role="toolbar"][aria-label="Layout editor"]')).not.toBeNull();
    expect(q('aside[aria-label="Inspector"]')!.textContent).toContain("Select a region");
    expect(document.documentElement.getAttribute("data-mle-mode")).toBe("ghost");
    key("Escape");
    await settle();
    expect(phase.value).toBe("off");
    expect(q('[role="toolbar"][aria-label="Layout editor"]')).toBeNull();
    expect(document.documentElement.hasAttribute("data-mle-mode")).toBe(false);
  });

  it("opens from the layout menu, and the scope bar's Pane waits for a pick", async () => {
    act(() => q<HTMLButtonElement>(".topband .lp-btn")!.click());
    const row = (t: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.textContent?.includes(t))!;
    act(() => row("More…").click());
    act(() => row("Edit layout").click());
    await settle();
    expect(phase.value).toBe("scope");
    const pane = [...document.querySelectorAll<HTMLButtonElement>('.ed-scopebar [role="radio"]')].find((b) => b.textContent?.includes("Pane"))!;
    act(() => pane.click());
    const edit = [...document.querySelectorAll<HTMLButtonElement>(".ed-toolbar button")].find((b) => b.textContent === "Edit")!;
    expect(edit.disabled).toBe(true);
    act(() => { setScope({ kind: "pane", itemId: "shell.sidebar" }); });
    expect(edit.disabled).toBe(false);
    act(() => edit.click());
    expect(phase.value).toBe("editing");
    expect(q(".ed-scope")!.textContent).toContain("Sidebar");
  });

  it("lists Edit layout and Revert in the palette and runs them by name", async () => {
    const names = () => PALETTE_COMMANDS.filter((c) => c.available()).map((c) => c.name);
    expect(names()).toContain("layoutEdit.start");
    expect(PALETTE_COMMANDS.find((c) => c.name === "layoutEdit.start")!.shortcut).toBe("Mod+Shift+E");
    expect(names()).not.toContain("layoutEdit.toggleMine");
    act(() => { saved.value = { ...emptyStore(), shell: { "shell.sidebar.footer": { gap: 2 } } }; });
    expect(names()).toContain("layoutEdit.toggleMine");
    const toggle = PALETTE_COMMANDS.find((c) => c.name === "layoutEdit.toggleMine")!;
    expect(toggle.title).toBe("My layout: on (turn off)");
    expect(names()).not.toContain("layoutEdit.revert");
    expect(runCommand("layoutEdit.start")).toBe(true);
    await settle();
    expect(phase.value).toBe("scope");
    act(() => { phase.value = "off"; });
    expect(runCommand("layoutEdit.toggleMine")).toBe(true);
    await settle();
    expect(saved.value.enabled).toBe(false);
    expect(toggle.title).toBe("My layout: off (turn on)");
    expect(names()).not.toContain("layoutEdit.useMine");
    // The toggle turns it back on, and the old names still run (aliases).
    expect(runCommand("layoutEdit.toggleMine")).toBe(true);
    await settle();
    expect(saved.value.enabled).toBe(true);
    expect(runCommand("layoutEdit.revert")).toBe(true);
    await settle();
    expect(saved.value.enabled).toBe(false);
    expect(runCommand("layoutEdit.useMine")).toBe(true);
    await settle();
    expect(saved.value.enabled).toBe(true);
  });
});

describe("editing the shell", () => {
  async function editing() {
    modShiftE(); await settle(); key("Enter"); await settle();
  }

  it("selects a region of the chrome on a press, and Esc goes to its parent", async () => {
    await editing();
    const list = q('[data-mini-region="shell.sidebar.list"]')!;
    act(() => { list.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true })); });
    await settle();
    expect(selection.value).toMatchObject({ owner: "shell", region: { id: "shell.sidebar.list", label: "Sidebar list", owner: "Shell" } });
    expect(q('aside[aria-label="Inspector"]')!.textContent).toContain("Sidebar list");
    key("Escape");
    expect(selection.value).toMatchObject({ region: { id: "shell.sidebar" } });
    // The sidebar holds the way back to the palette: it cannot be hidden.
    await settle();
    const hide = [...document.querySelectorAll<HTMLButtonElement>(".ed-insp .ed-acts button")].find((b) => b.textContent?.includes("Hide"))!;
    expect(hide.disabled).toBe(true);
  });

  it("selects the region of the control the keyboard is on with Enter, says so, and presses nothing", async () => {
    const btn = q<HTMLButtonElement>('.sb-foot button[aria-label="Settings"]')!;
    const onClick = vi.fn();
    btn.addEventListener("click", onClick);
    await editing();
    expect(q('aside[aria-label="Inspector"]')!.textContent).toContain("Select what Tab is on");
    btn.focus();
    const e = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    act(() => { btn.dispatchEvent(e); });
    await settle();
    expect(e.defaultPrevented).toBe(true);
    const region = btn.closest<HTMLElement>("[data-mini-region]")!.dataset.miniRegion!;
    expect(selection.value).toMatchObject({ owner: "shell", region: { id: region } });
    const label = selection.value!.region.label;
    expect(q('aside[aria-label="Inspector"]')!.textContent).toContain(label);
    expect(politeText.value).toBe(`Selected ${label}. Its settings are in the Inspector.`);
    expect(document.activeElement).toBe(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("takes focus off the inspector when a press selects another region, so Delete reaches it", async () => {
    await editing();
    const list = q('[data-mini-region="shell.sidebar.list"]')!;
    act(() => { list.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true })); });
    await settle();
    const parent = q<HTMLButtonElement>('.ed-insp button[aria-label="Select parent"]')!;
    parent.focus();
    expect(document.activeElement).toBe(parent);
    act(() => { list.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true })); });
    await settle();
    expect(document.activeElement?.closest("[data-mle-ui]")).toBeFalsy();
  });

  it("keeps the palette usable while editing: its Esc is its own", async () => {
    await editing();
    act(() => { paletteOpen.value = true; });
    key("Escape");
    expect(phase.value).toBe("editing");
    act(() => { paletteOpen.value = false; });
  });

  it("dims and blocks app frames that did not answer layoutEdit.ready", async () => {
    const f = document.createElement("iframe");
    f.dataset.item = "v9";
    document.body.appendChild(f);
    const spy = vi.spyOn(f, "getBoundingClientRect").mockReturnValue({ left: 300, top: 50, width: 400, height: 300, right: 700, bottom: 350, x: 300, y: 50, toJSON() {} } as DOMRect);
    await editing();
    expect(document.querySelectorAll(".mle-unsup").length).toBe(1);
    act(() => { frameSupport.value = { v9: {} }; });
    expect(document.querySelectorAll(".mle-unsup").length).toBe(0);
    spy.mockRestore(); f.remove();
  });

  it("freezes the chrome: a click on a button does nothing while editing", async () => {
    const onClick = vi.fn();
    const btn = q<HTMLButtonElement>('.sb-foot button[aria-label="Settings"]')!;
    btn.addEventListener("click", onClick);
    await editing();
    act(() => btn.click());
    expect(onClick).not.toHaveBeenCalled();
  });

  it("marks the regions an area touches, dashed when only partly inside", () => {
    document.body.insertAdjacentHTML("beforeend", '<div class="shell-test"><div data-mini-region="shell.a" id="ra"></div><div data-mini-region="shell.b" id="rb"></div><div data-mini-region="shell.c" id="rc"></div></div>');
    const rects: Record<string, [number, number, number, number]> = { ra: [10, 10, 50, 50], rb: [80, 10, 100, 50], rc: [400, 400, 20, 20] };
    const spy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const r = rects[this.id] ?? [0, 0, 0, 0];
      return { left: r[0], top: r[1], width: r[2], height: r[3], right: r[0] + r[2], bottom: r[1] + r[3], x: r[0], y: r[1], toJSON() {} } as DOMRect;
    });
    markScope({ kind: "area", rect: { x: 0, y: 0, w: 120, h: 100 } });
    expect(q("#ra")!.hasAttribute("data-mle-in")).toBe(true);
    expect(q("#ra")!.hasAttribute("data-mle-part")).toBe(false);
    expect(q("#rb")!.hasAttribute("data-mle-in")).toBe(true);
    expect(q("#rb")!.hasAttribute("data-mle-part")).toBe(true);
    expect(q("#rc")!.hasAttribute("data-mle-in")).toBe(false);
    markScope(null);
    expect(document.querySelectorAll("[data-mle-in]").length).toBe(0);
    spy.mockRestore();
    q(".shell-test")!.remove();
  });
});

describe("saving", () => {
  async function withEdit() {
    modShiftE(); await settle(); key("Enter"); await settle();
    act(() => { patchRegion({ owner: "shell" }, "shell.sidebar.footer", { padding: { t: 10 } }); patchRegion({ owner: "shell" }, "shell.topband.title", { bold: true }); });
    act(() => { saveOpen.value = true; });
    await settle();
    return q('[role="dialog"][aria-labelledby="mle-save-t"]')!;
  }

  it("summarizes the edits and saves to the chosen workspaces", async () => {
    const dlg = await withEdit();
    expect(dlg.textContent).toContain("Edited 2 regions: Sidebar, Top bar");
    expect(q(".ed-dirty")!.textContent).toContain("2 unsaved");
    const boxes = [...dlg.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')];
    expect(boxes.map((b) => b.getAttribute("aria-label"))).toEqual(["All workspaces", "Personal", "Work", "Side"]);
    expect(boxes[0]!.getAttribute("aria-checked")).toBe("true"); // a new layout applies everywhere until narrowed
    act(() => boxes[0]!.click()); // none
    const save = () => [...dlg.querySelectorAll<HTMLButtonElement>(".ft button")].at(-1)!;
    expect(save().disabled).toBe(true);
    act(() => boxes[1]!.click());
    act(() => boxes[3]!.click());
    expect(boxes[0]!.getAttribute("aria-checked")).toBe("mixed");
    expect(save().textContent).toBe("Save to 2 workspaces");
    await act(async () => { save().click(); await new Promise((r) => setTimeout(r, 0)); });
    const v = (vi.mocked(api.saveCoreSettings).mock.calls[0]![0] as Record<string, LayoutEditStore>)[LAYOUT_EDIT_KEY]!;
    expect(v.workspaces).toEqual(["w1", "w3"]);
    expect(v.shell["shell.sidebar.footer"]).toEqual({ padding: { t: 10 } });
    expect(phase.value).toBe("off");
  });

  it("saves to all workspaces as 'all'", async () => {
    const dlg = await withEdit();
    await act(async () => { [...dlg.querySelectorAll<HTMLButtonElement>(".ft button")].find((b) => b.textContent === "Save to all")!.click(); await new Promise((r) => setTimeout(r, 0)); });
    expect((vi.mocked(api.saveCoreSettings).mock.calls[0]![0] as Record<string, LayoutEditStore>)[LAYOUT_EDIT_KEY]!.workspaces).toBe("all");
  });

  it("reverts to the original layout from the dialog", async () => {
    saved.value = { ...emptyStore(), shell: { "shell.sidebar.list": { gap: 9 } } };
    const dlg = await withEdit();
    await act(async () => { [...dlg.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Revert to original")!.click(); await new Promise((r) => setTimeout(r, 0)); });
    expect(phase.value).toBe("off");
    expect(saved.value.enabled).toBe(false);
    expect(saved.value.shell).toEqual({ "shell.sidebar.list": { gap: 9 } }); // kept for switching back
  });

  it("Discard throws the session away without saving", async () => {
    const dlg = await withEdit();
    act(() => [...dlg.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Discard")!.click());
    expect(phase.value).toBe("off");
    expect(api.saveCoreSettings).not.toHaveBeenCalled();
    expect(scope.value).toEqual({ kind: "all" });
  });
});
