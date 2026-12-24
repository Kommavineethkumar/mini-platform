// @vitest-environment happy-dom
// First-run hints (flow ONB-22): the first slow use of the sidebar, a split or search shows its faster key once, beside the
// control, without taking focus; the key, the close button or time ends it; it never shows again on this device; nothing
// shows while locked or presenting; turning off Settings › General › Show tips turns them all off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { FirstHintMount } from "./FirstHint";
import {
  AFTER_HOLD_MS, SHOW_MS, anchorOf, dismissHint, fastUse, hintMemory, hintPlaced, holdHint, keyRan, resetFirstHintsForTest, setTipsOff,
  shownHint, slowUse, tipsOff, wireFirstHints,
} from "../state/firstHints";
import { HINTS_KEY, hintLine, type HintId } from "../state/firstHintsModel";
import { keyFor, keyRunTaps, resetShortcutsForTest, shortcutOs, shortcutPrefs } from "../state/shortcuts";
import { presenting } from "../state/audience";
import { protection } from "../state/lock";
import { politeText } from "../state/announce";
import { occlusionReasons } from "../state/occlusion";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

/** A value the test needs to be there (fails the test when it is not). */
const need = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("expected a value"); return v; };
let root: HTMLDivElement;
let control: HTMLButtonElement;
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const chip = () => root.querySelector<HTMLElement>(".first-hint");
const mount = () => act(() => { render(h(FirstHintMount, {}), root); });
const lineFor = (id: HintId) => hintLine(id, need(keyFor({ sidebar: "toggleSidebar", split: "layoutColumns.2", palette: "togglePalette" }[id])), shortcutOs);

beforeEach(() => {
  localStorage.clear();
  resetShortcutsForTest();
  resetFirstHintsForTest();
  protection.value = null;
  presenting.value = false;
  root = document.createElement("div"); document.body.appendChild(root);
  control = document.createElement("button"); control.textContent = "Show sidebar"; document.body.appendChild(control);
  wireFirstHints();
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove(); control.remove();
  resetFirstHintsForTest(); resetShortcutsForTest();
  vi.useRealTimers();
  protection.value = null; presenting.value = false;
});

describe("the first slow use", () => {
  it("shows one line with the key from the shortcuts model, beside the control, and takes no focus", async () => {
    mount();
    control.focus();
    act(() => { slowUse("sidebar", anchorOf(control)); });
    await flush();
    const el = need(chip());
    expect(el).toBeTruthy();
    expect(el.getAttribute("role")).toBe("note");
    expect(el.hasAttribute("data-placed")).toBe(true);
    expect(el.textContent).toContain("Show or hide the sidebar with");
    const keys = [...el.querySelectorAll(".first-hint-keys .kbd")].map((k) => k.textContent);
    expect(keys).toEqual(lineFor("sidebar").keys);
    expect(document.activeElement).toBe(control);
    // Said once, politely, through the shell's announcer; the chip is no live region of its own.
    expect(politeText.value).toBe(lineFor("sidebar").spoken);
    expect(el.closest("[aria-live]")).toBeNull();
    expect(hintMemory.value.seen).toEqual(["sidebar"]);
    expect(JSON.parse(need(localStorage.getItem(HINTS_KEY)))).toEqual({ seen: ["sidebar"], off: false });
  });

  it("never shows again on this device once it has shown", async () => {
    mount();
    act(() => { slowUse("palette", anchorOf(control)); });
    await flush();
    act(() => { dismissHint(); });
    expect(chip()).toBeNull();
    act(() => { slowUse("palette", anchorOf(control)); });
    await flush();
    expect(chip()).toBeNull();
    // Another window of this device remembers it too: it reads the same store.
    resetFirstHintsForTest();
    expect(hintMemory.value.seen).toEqual(["palette"]);
  });

  it("follows a key the person moved, and has nothing to show for a command with no key", async () => {
    shortcutPrefs.value = { overrides: { togglePalette: { key: "Mod+Shift+P" }, toggleSidebar: { key: null } }, capsHyper: false };
    mount();
    act(() => { slowUse("sidebar", anchorOf(control)); });
    await flush();
    expect(chip()).toBeNull();
    expect(hintMemory.value.seen).toEqual([]); // not shown, so it can still show once a key is back
    act(() => { slowUse("palette", anchorOf(control)); });
    await flush();
    expect(need(chip()).textContent).toContain(hintLine("palette", "Mod+Shift+P", shortcutOs).keys.join(""));
  });

  it("does not count as shown when its control left the screen before it could stand by it", async () => {
    mount();
    act(() => { slowUse("split", anchorOf(control)); control.remove(); });
    await flush();
    expect(chip()).toBeNull();
    expect(shownHint.value).toBeNull();
    expect(hintMemory.value.seen).toEqual([]);
  });
});

describe("it goes away", () => {
  it("when the person uses the key, and that key's hint never shows", async () => {
    mount();
    act(() => { slowUse("split", anchorOf(control)); });
    await flush();
    expect(chip()).toBeTruthy();
    act(() => { fastUse("split"); });
    expect(chip()).toBeNull();
    // A key used before any slow use: that hint is done without ever showing.
    act(() => { fastUse("palette"); });
    act(() => { slowUse("palette", anchorOf(control)); });
    await flush();
    expect(chip()).toBeNull();
    expect(hintMemory.value.seen).toEqual(["split", "palette"]);
  });

  it("when a moved key or a Hyper shortcut runs its command (the shortcuts tap)", async () => {
    expect(keyRunTaps.has(keyRan)).toBe(true);
    mount();
    act(() => { slowUse("sidebar", anchorOf(control)); });
    await flush();
    act(() => { for (const t of keyRunTaps) t("toggleSidebar"); });
    expect(chip()).toBeNull();
  });

  it("with its close button, and focus is not moved", async () => {
    mount();
    control.focus();
    act(() => { slowUse("sidebar", anchorOf(control)); });
    await flush();
    const close = need(need(chip()).querySelector<HTMLButtonElement>("button"));
    expect(close.getAttribute("aria-label")).toBe("Close tip");
    act(() => { close.click(); });
    expect(chip()).toBeNull();
    expect(document.activeElement).toBe(control);
  });

  it("on its own after a while, held while the pointer or focus is on it", async () => {
    vi.useFakeTimers();
    mount();
    act(() => { slowUse("sidebar", anchorOf(control)); });
    act(() => { holdHint(true); });
    act(() => { vi.advanceTimersByTime(SHOW_MS + 1000); });
    expect(shownHint.value).not.toBeNull();
    act(() => { holdHint(false); });
    act(() => { vi.advanceTimersByTime(AFTER_HOLD_MS); });
    expect(shownHint.value).toBeNull();
    act(() => { slowUse("split", anchorOf(control)); });
    act(() => { vi.advanceTimersByTime(SHOW_MS); });
    expect(shownHint.value).toBeNull();
  });
});

describe("one at a time", () => {
  it("a second waits its turn and shows when the first goes", async () => {
    mount();
    act(() => { slowUse("sidebar", anchorOf(control)); });
    await flush();
    act(() => { slowUse("palette", anchorOf(control)); slowUse("palette", anchorOf(control)); });
    expect(need(chip()).getAttribute("data-hint")).toBe("sidebar");
    act(() => { dismissHint(); });
    await flush();
    expect(need(chip()).getAttribute("data-hint")).toBe("palette");
    act(() => { dismissHint(); });
    expect(chip()).toBeNull();
  });
  it("one waiting whose key gets used drops out of the line", async () => {
    mount();
    act(() => { slowUse("sidebar", anchorOf(control)); slowUse("split", anchorOf(control)); });
    await flush();
    act(() => { fastUse("split"); dismissHint(); });
    expect(chip()).toBeNull();
  });
});

describe("when nothing shows", () => {
  it("not while Mini is locked or presenting (Glance-safe shields as presenting)", async () => {
    mount();
    protection.value = { state: "locked" } as never;
    act(() => { slowUse("sidebar", anchorOf(control)); });
    expect(shownHint.value).toBeNull();
    protection.value = null;
    presenting.value = true;
    act(() => { slowUse("sidebar", anchorOf(control)); });
    expect(shownHint.value).toBeNull();
    expect(hintMemory.value.seen).toEqual([]); // still waiting for a first use it can show on
    presenting.value = false;
    act(() => { slowUse("sidebar", anchorOf(control)); });
    expect(shownHint.value).not.toBeNull();
  });

  it("one on screen goes when Mini locks or presenting starts", async () => {
    mount();
    act(() => { slowUse("sidebar", anchorOf(control)); slowUse("palette", anchorOf(control)); });
    await flush();
    act(() => { presenting.value = true; });
    expect(chip()).toBeNull();
    act(() => { presenting.value = false; });
    await flush();
    expect(chip()).toBeNull(); // the one waiting does not pop up later
  });

  it("Show tips off turns them all off and is kept on this device", async () => {
    mount();
    act(() => { slowUse("sidebar", anchorOf(control)); });
    await flush();
    act(() => { setTipsOff(true); });
    expect(chip()).toBeNull();
    expect(tipsOff.value).toBe(true);
    act(() => { slowUse("palette", anchorOf(control)); });
    expect(shownHint.value).toBeNull();
    expect(JSON.parse(need(localStorage.getItem(HINTS_KEY))).off).toBe(true);
    act(() => { setTipsOff(false); });
    act(() => { slowUse("palette", anchorOf(control)); });
    expect(shownHint.value).not.toBeNull();
  });

  it("another window turning tips off takes the one here away", async () => {
    mount();
    act(() => { slowUse("sidebar", anchorOf(control)); });
    await flush();
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: HINTS_KEY, newValue: JSON.stringify({ seen: ["sidebar"], off: true }) })); });
    expect(chip()).toBeNull();
    expect(tipsOff.value).toBe(true);
  });
});

describe("placement", () => {
  it("stands off a pane body", async () => {
    const pane = document.createElement("div");
    pane.className = "pbody";
    document.body.appendChild(pane);
    const box = (el: Element, r: { left: number; top: number; width: number; height: number }) =>
      vi.spyOn(el, "getBoundingClientRect").mockReturnValue({ ...r, right: r.left + r.width, bottom: r.top + r.height, x: r.left, y: r.top, toJSON: () => r } as DOMRect);
    box(control, { left: 500, top: 8, width: 28, height: 28 });
    box(pane, { left: 0, top: 44, width: window.innerWidth, height: window.innerHeight - 44 });
    // The chip's own size (happy-dom lays nothing out).
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(240);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(30);
    mount();
    act(() => { slowUse("sidebar", anchorOf(control)); });
    await flush();
    expect(need(chip()).getAttribute("data-side")).toBe("right");
    const left = Number.parseFloat(need(chip()).style.left), top = Number.parseFloat(need(chip()).style.top);
    expect(left).toBeGreaterThanOrEqual(528);
    expect(top + 30).toBeLessThanOrEqual(44);
    pane.remove();
    vi.restoreAllMocks();
  });
  it("holds occlusion only when no free side is left and it covers a page", async () => {
    const pane = document.createElement("div");
    pane.className = "pbody";
    document.body.appendChild(pane);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(240);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(30);
    const whole = { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    vi.spyOn(pane, "getBoundingClientRect").mockReturnValue({ ...whole, right: whole.width, bottom: whole.height, x: 0, y: 0, toJSON: () => whole } as DOMRect);
    mount();
    act(() => { slowUse("palette", anchorOf(control)); });
    await flush();
    expect(occlusionReasons.value).toContain("first-hint");
    act(() => { dismissHint(); });
    await flush();
    expect(occlusionReasons.value).not.toContain("first-hint");
    pane.remove();
    vi.restoreAllMocks();
  });
  it("holds no occlusion when it stands clear of every page", async () => {
    mount();
    act(() => { slowUse("palette", anchorOf(control)); });
    await flush();
    expect(need(chip())).toBeTruthy();
    expect(occlusionReasons.value).not.toContain("first-hint");
  });
  it("is announced once only, however often it is placed again (a resize)", async () => {
    mount();
    act(() => { slowUse("sidebar", anchorOf(control)); });
    await flush();
    politeText.value = "";
    act(() => { window.dispatchEvent(new Event("resize")); hintPlaced("sidebar"); });
    await flush();
    expect(politeText.value).toBe("");
  });
});
