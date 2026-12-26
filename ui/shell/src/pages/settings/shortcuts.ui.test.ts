// @vitest-environment happy-dom
// Settings › Shortcuts: the list by app, Find an action, recording with live conflict resolution, reset, and the Hyper key.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

vi.mock("../../frame/commandsLoader", () => ({
  runCommandSoon: () => true,
  loadCommands: async () => ({
    PALETTE_COMMANDS: [{ name: "openInbox", title: "Open inbox", sub: "Mentions", keywords: ["dock"] }, { name: "pane.dock", title: "Dock pane", keywords: ["dock"] }],
    COMMANDS: Object.fromEntries(["togglePalette", "openLauncher", "openSettings", "openShortcuts", "toggleSidebar", "toggleAgent", "closeView", "openInbox", "pane.dock", "pane.focus.1", "pane.focus.2"].map((n) => [n, () => {}])),
  }),
}));
vi.mock("../../state/shortcuts", async (orig) => {
  const m = await orig<typeof import("../../state/shortcuts")>();
  return { ...m, saveShortcutPrefs: vi.fn(async (p: import("../../state/shortcutsModel").ShortcutPrefs) => { m.shortcutPrefs.value = p; return true; }) };
});

vi.mock("../../state/gestures", async (orig) => {
  const m = await orig<typeof import("../../state/gestures")>();
  return { ...m, saveGestures: vi.fn(async (p: import("../../state/gesturesModel").GesturePrefs) => { m.gesturePrefs.value = p; return true; }) };
});

import { labHyper } from "../../state/labs";
import { gesturePrefs, saveGestures } from "../../state/gestures";
import { EMPTY_GESTURES } from "../../state/gesturesModel";
import { activeBindings, mapButtonHeld, mapKeepLit, recordingChord, saveShortcutPrefs, shortcutOs, shortcutPrefs } from "../../state/shortcuts";
import { EMPTY_PREFS, formatChord } from "../../state/shortcutsModel";
import { focusSettingSoon } from "./SettingsUi";
import { Shortcuts } from "./Shortcuts";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };

const nav = vi.fn();
const toast = vi.fn();
const mod = shortcutOs === "mac" ? { metaKey: true } : { ctrlKey: true };
let root: HTMLElement;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { act(() => render(h(Shortcuts, { navigate: nav, toast, openApp: () => {} } as never), root)); await flush(); };
const btn = (label: string) => [...root.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent === label) as HTMLButtonElement | undefined;
const click = (label: string) => act(() => { const b = btn(label); if (!b) throw new Error(`no button ${label}`); b.click(); });
const recBox = () => root.querySelector<HTMLElement>(".sc-rec-box");
const press = (code: string, key: string, m: KeyboardEventInit = {}) => act(() => { recBox()!.dispatchEvent(new KeyboardEvent("keydown", { code, key, bubbles: true, cancelable: true, ...m })); });
const rowOf = (cmd: string) => root.querySelector<HTMLElement>(`[data-cmd="${cmd}"]`)!;

beforeEach(async () => {
  vi.mocked(saveShortcutPrefs).mockClear(); toast.mockClear(); nav.mockClear();
  shortcutPrefs.value = EMPTY_PREFS; labHyper.value = false; mapKeepLit.value = false; mapButtonHeld.value = false;
  root = document.createElement("div"); document.body.appendChild(root);
  await mount();
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });

describe("gestures", () => {
  const select = (label: string) => must(root.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`));
  const choose = async (label: string, value: string) => { await act(async () => { const s = select(label); s.value = value; s.dispatchEvent(new Event("change", { bubbles: true })); }); await flush(); };
  afterEach(() => { gesturePrefs.value = EMPTY_GESTURES; });

  it("shows the sidebar swipe on workspaces and everything else doing nothing", () => {
    expect(select("Swipe sideways on the sidebar").value).toBe("workspace");
    expect(select("Swipe sideways on the top bar").value).toBe("none");
    expect(select("Double-click a pane's name").value).toBe("none");
    expect(root.querySelector<HTMLDetailsElement>('details[data-more="gestures"]')?.open).toBe(false);
  });

  it("saves a choice, and only what differs from the default", async () => {
    await choose("Swipe sideways on the sidebar", "room");
    expect(vi.mocked(saveGestures).mock.lastCall?.[0]).toEqual({ swipes: { "sidebar.swipe": "room" }, presses: {} });
    await choose("Swipe sideways on the sidebar", "workspace");
    expect(vi.mocked(saveGestures).mock.lastCall?.[0]).toEqual({ swipes: {}, presses: {} });
  });

  it("offers every action the page lists, and resets them all at once", async () => {
    expect([...select("Double-click a pane's name").options].map((o) => o.value)).toEqual(expect.arrayContaining(["none", "closeView", "pane.dock", "openInbox"]));
    await choose("Double-click a pane's name", "pane.dock");
    expect(gesturePrefs.value.presses).toEqual({ "pane.double": "pane.dock" });
    expect(root.querySelector<HTMLDetailsElement>('details[data-more="gestures"]')?.open).toBe(true);
    click("Reset");
    await flush();
    expect(gesturePrefs.value).toEqual(EMPTY_GESTURES);
  });
});

describe("the list", () => {
  it("lists every action from the catalog by app, with its key", () => {
    const heads = [...root.querySelectorAll(".sc-gt")].map((x) => x.textContent);
    expect(heads).toContain("The bar and Mini");
    expect(heads).toContain("Panes");
    expect(rowOf("togglePalette").textContent).toContain("Open the bar");
    expect(rowOf("togglePalette").querySelector(".sc-keys")?.getAttribute("aria-label")).toMatch(/K$/);
    expect(rowOf("pane.dock").textContent).toContain("No key");
  });

  it("finds an action by what it does or by its key", async () => {
    const input = root.querySelector<HTMLInputElement>('input[aria-label="Find an action"]')!;
    act(() => { input.value = "inbox"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect([...root.querySelectorAll("[data-cmd]")].map((r) => r.getAttribute("data-cmd"))).toEqual(["openInbox"]);
    act(() => { input.value = "qqq"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.textContent).toContain("No action matches");
  });
});

describe("recording", () => {
  it("records a free chord and saves it; no key runs anything while recording", async () => {
    click("Record a key for Close view");
    expect(recordingChord.value).toBe(true);
    expect(document.activeElement).toBe(recBox());
    press("KeyJ", "J", { ...mod, shiftKey: true });
    await flush();
    expect(shortcutPrefs.value.overrides).toEqual({ closeView: { key: "Mod+Shift+J" } });
    expect(toast.mock.calls.at(-1)?.[0]).toBe(`Close view is now ${formatChord("Mod+Shift+J", shortcutOs)}.`);
    expect(recordingChord.value).toBe(false);
  });

  it("says who holds a taken chord and moves it here, with Undo", async () => {
    click("Record a key for Close view");
    press("KeyK", "k", mod);
    expect(rowOf("closeView").textContent).toContain("is set for Open the bar");
    expect(saveShortcutPrefs).not.toHaveBeenCalled();
    click("Move it here");
    await flush();
    expect(shortcutPrefs.value.overrides).toEqual({ togglePalette: { key: null }, closeView: { key: "Mod+K" } });
    expect(toast.mock.calls.at(-1)?.[0]).toContain("Open the bar has no key now.");
    act(() => { toast.mock.calls.at(-1)?.[1]?.run(); });
    await flush();
    expect(shortcutPrefs.value.overrides).toEqual({});
  });

  it("lets you pick another instead", () => {
    click("Record a key for Close view");
    press("KeyK", "k", mod);
    click("Pick another");
    expect(recBox()).not.toBeNull();
    expect(rowOf("closeView").textContent).not.toContain("is set for");
  });

  it("explains a chord the system or typing keeps, stays recording, and Esc cancels", () => {
    click("Record a key for Close view");
    press("KeyC", "c", mod);
    expect(rowOf("closeView").textContent).toContain("belongs to Copy, paste and undo");
    press("KeyJ", "j", { altKey: true });
    expect(rowOf("closeView").textContent).toContain(shortcutOs === "linux" ? "Alt on its own opens menus" : "shows the command behind an action");
    press("Escape", "Escape");
    expect(recBox()).toBeNull();
    expect(saveShortcutPrefs).not.toHaveBeenCalled();
  });

  it("lists a conflict and resets every key", async () => {
    shortcutPrefs.value = { overrides: { openInbox: { key: "Mod+W" } }, capsHyper: false };
    await flush();
    const group = root.querySelector('[data-setting="shortcut-conflicts"]')!;
    expect(group.textContent).toContain("Open inbox wins over Close view");
    expect(rowOf("closeView").textContent).toContain("which wins");
    click("Reset all");
    expect(shortcutPrefs.value.overrides).toEqual({});
  });
});

describe("the Hyper key", () => {
  it("is in Labs while the lab is off: the page says nothing of it until a search asks", async () => {
    expect(root.querySelector('[data-setting="hyper-caps"]')).toBeNull();
    expect(root.querySelector('[data-setting="hyper-lab"]')).toBeNull();
    let stop = () => {};
    await act(() => { stop = focusSettingSoon("hyper-lab", root, { every: 1 }); });
    await flush();
    stop();
    click("Open Labs");
    expect(nav).toHaveBeenCalledWith("settings", { section: "labs", row: "lab-hyper" });
  });

  it("with the lab on: a Hyper column, Caps Lock is Hyper with notes for each OS, the hold button and Keep the map lit", async () => {
    labHyper.value = true;
    await flush();
    expect(rowOf("pane.focus.2").textContent).toContain("2");
    expect(activeBindings.value.some((b) => b.chord === "Hyper+2")).toBe(true);
    click("Caps Lock is Hyper");
    expect(shortcutPrefs.value.capsHyper).toBe(true);
    click("Windows");
    expect(root.textContent).toContain("keyboard hook");
    click("Linux");
    expect(root.textContent).toContain("GlobalShortcuts portal");
    const hold = btn("Press and hold")!;
    act(() => { hold.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true })); });
    expect(mapButtonHeld.value).toBe(true);
    act(() => { hold.dispatchEvent(new KeyboardEvent("keyup", { key: " ", bubbles: true })); });
    expect(mapButtonHeld.value).toBe(false);
    click("Keep the map lit");
    expect(mapKeepLit.value).toBe(true);
  });

  it("keeps one Record button per row and does not repeat it in More", async () => {
    const rows = [...root.querySelectorAll<HTMLElement>(".sc-row")];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect([...row.querySelectorAll("button")].filter((b) => b.textContent === "Record" || b.textContent === "Hyper").map((b) => b.textContent)).toEqual(["Record"]);
    const more = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label")?.startsWith("More for "));
    if (!more) throw new Error("no row menu");
    act(() => more.click());
    expect([...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent?.trim())).not.toContain("Record a key");
  });

  it("records a Hyper shortcut from a single key", async () => {
    labHyper.value = true;
    await flush();
    // The Hyper chord is recorded from the row's More menu; the row's one button stays Record.
    expect(btn("Record a Hyper shortcut for Open inbox")).toBeUndefined();
    click("More for Open inbox");
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.trim() === "Record a Hyper shortcut");
    if (!item) throw new Error("no Record a Hyper shortcut row");
    act(() => item.click());
    press("KeyJ", "j");
    expect(shortcutPrefs.value.overrides).toEqual({ openInbox: { hyper: "Hyper+J" } });
  });

  it("says where the workspace, stack and full screen keys work", () => {
    expect(root.textContent).toContain("work inside an app or a page too");
    expect(root.textContent).toContain("A workspace, group or sidebar key you change works inside an app and on a web page too");
    expect(root.textContent).toContain("Other keys you change work while the sidebar or Mini's own window has the keyboard");
    expect(root.textContent).not.toContain("not yet");
  });
});

it("a new key lands in its row once the recording box has gone, and the rows under the box move for it", async () => {
  const proto = HTMLElement.prototype as unknown as { animate?: unknown };
  const played: HTMLElement[] = [];
  let y = 0;
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => { y = (y + 4) % 600; return { left: 0, top: y, right: 100, bottom: y + 40, width: 100, height: 40, x: 0, y, toJSON: () => ({}) } as DOMRect; });
  proto.animate = function (this: HTMLElement) { played.push(this); return { cancel() {}, finish() {} }; };
  try {
    act(() => { rowOf("pane.dock").querySelector<HTMLElement>(".sc-ctl button")?.click(); });
    expect(played.some((el) => el.matches(".sc-row"))).toBe(true);
    played.length = 0;
    press("KeyD", "d", { ...mod, shiftKey: true, altKey: true });
    await flush();
    expect(rowOf("pane.dock").querySelector(".sc-keys")).not.toBeNull();
    expect(played.filter((el) => el.matches(".sc-keys, .sc-none")).map((el) => el.closest<HTMLElement>(".sc-row")?.dataset.cmd)).toEqual(["pane.dock"]);
  } finally { delete proto.animate; rect.mockRestore(); }
});
