// @vitest-environment happy-dom
// Chrome on demand (labs.chromeond), drawn: a pane set to a pace lets the band settle into a seam after that much typing or
// reading there (heard from the shell's own pages and, kinds only, from app frames); every pane starts at Never; the band stays
// in the document and the accessibility tree; and each way back works with no hover: the grip, a swipe down on it, F6 (which
// puts focus in the band), a tap of Alt, the pointer at the top edge, focus reaching the band. Focus carries the rule, the band
// comes back by itself when something there needs you, and the pace is kept on this device.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const br = vi.hoisted(() => ({ sent: [] as unknown[], handlers: new Map<string, (ctx: unknown, msg: unknown) => void>() }));
vi.mock("./bridge", async (importOriginal) => {
  const real = await importOriginal<typeof import("./bridge")>();
  return {
    ...real,
    broadcast: (m: unknown) => { br.sent.push(m); },
    handleCentrally: (t: string, f: (ctx: unknown, msg: unknown) => void) => { br.handlers.set(t, f); },
  };
});

import { labChromeOnDemand, labRecdo } from "../state/labSignals";
import { apps, focusedId, islandOpen, layout, toasts } from "../state/store";
import { bandBackBy, bandSettled, bringBandBack, chromeHold, chromePrefs, chromeRun, noteBusy, resetChromeOnDemandForTest, setPaneSettle, wireChromeOnDemand } from "../state/chromeOnDemand";
import { PREFS_KEY, runMs } from "../state/chromeOnDemandModel";
import { ChromeSeam } from "./ChromeSeam";
import { RECIPES_APP } from "../state/recdo";
import { cancelRecording, recdoDraft, recdoRecording, resetRecdoForTests, setRecdoDeps, startRecording, stopRecording, wireRecdo } from "../state/recdoStore";
import { RecdoPill } from "./Recdo";
import { ChromeMenuItems } from "./ChromeMenu";
import { CHROME_BACK, CHROME_COMMANDS, CHROME_PALETTE_COMMANDS } from "./chromeCommands";
import type { ViewItem } from "../state/layout";

const PANES = { mode: 2, items: [
  { id: "notes", appId: "dev.mini.notes", viewId: "main", slot: "pane" },
  { id: "browser", appId: "dev.mini.browser", viewId: "main", slot: "pane" },
] };
const NOTES = PANES.items[0] as unknown as ViewItem;
let root: HTMLElement;
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const grip = () => $(".cod-grip");
const draw = (node: ComponentChild) => act(() => { render(node, root); });
const shell = (band = true) => h("div", { class: "shell" },
  h("header", { class: "topband", "aria-label": "Window" }, h("button", { type: "button", class: "first" }, "Hide sidebar"), h("button", { type: "button" }, "Open agent panel")),
  h("nav", { class: "sidebar" }, h("input", { class: "sb-search" })),
  h("section", { class: "pane", "data-pane": "notes" }, h("textarea", { class: "notes-ta" })),
  h("section", { class: "pane", "data-pane": "browser" }, h("div", { class: "art", tabIndex: 0 })),
  h(ChromeSeam, { band, traffic: false }));
/** `secs` seconds of activity in `pane` as an app frame says it (`shell.busy`), one a second. */
const frameSays = (secs: number, pane = "notes", act$: "type" | "read" = "type") => {
  const hear = br.handlers.get("shell.busy");
  if (!hear) throw new Error("the shell is not listening for shell.busy");
  for (let i = 0; i < secs; i++) {
    act(() => { hear({ itemId: pane, appId: "dev.mini.notes" }, { type: "shell.busy", act: act$ }); });
    act(() => { vi.advanceTimersByTime(1000); });
  }
};
const key = (type: "keydown" | "keyup", k: string, target: EventTarget = window, init: KeyboardEventInit = {}) => {
  act(() => { target.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true, ...init })); });
};
const settleNotes = () => { act(() => { setPaneSettle("notes", 8); }); frameSays(8); expect(bandSettled.value).toBe(true); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(new Date(2026, 11, 9, 9, 0, 0));
  localStorage.clear();
  layout.value = PANES as never;
  focusedId.value = "notes";
  islandOpen.value = false;
  toasts.value = [];
  resetChromeOnDemandForTest();
  br.sent = [];
  labChromeOnDemand.value = true;
  wireChromeOnDemand();
  root = document.createElement("div");
  document.body.appendChild(root);
  draw(shell());
});
afterEach(() => {
  draw(null);
  root.remove();
  labChromeOnDemand.value = false;
  vi.useRealTimers();
});

describe("Chrome on demand: when the band steps aside", () => {
  it("never steps aside for a pane nobody set, however long the work", () => {
    frameSays(90);
    expect(bandSettled.value).toBe(false);
    expect(grip()).toBeNull();
  });

  it("steps aside after the pane's pace of typing, and draws the seam with its grip", () => {
    act(() => { setPaneSettle("notes", 8); });
    frameSays(7);
    expect(bandSettled.value).toBe(false);
    frameSays(1);
    expect(bandSettled.value).toBe(true);
    expect(grip()?.getAttribute("aria-label")).toBe("Show the top bar");
    expect(grip()?.getAttribute("aria-keyshortcuts")).toContain("F6");
  });

  it("keeps the whole band in the document and the accessibility tree: only the paint compresses", () => {
    settleNotes();
    const band = $(".topband");
    expect(band).not.toBeNull();
    expect(band?.getAttribute("aria-hidden")).toBeNull();
    expect(band?.hasAttribute("inert")).toBe(false);
    expect(band?.querySelectorAll("button")).toHaveLength(2);
  });

  it("counts reading too, with room for the pauses a reader makes", () => {
    act(() => { focusedId.value = "browser"; setPaneSettle("browser", 20); });
    const hear = br.handlers.get("shell.busy");
    for (let t = 0; t <= 21; t += 3) {
      act(() => { hear?.({ itemId: "browser", appId: "dev.mini.browser" }, { type: "shell.busy", act: "read" }); });
      act(() => { vi.advanceTimersByTime(3000); });
    }
    expect(bandSettled.value).toBe(true);
  });

  it("hears the shell's own pages: typing in a pane's field and the wheel over a pane, never the sidebar", () => {
    act(() => { setPaneSettle("notes", 8); });
    const ta = $(".notes-ta");
    if (!ta) throw new Error("no field");
    for (let i = 0; i < 4; i++) { key("keydown", "a", ta); act(() => { vi.advanceTimersByTime(1000); }); }
    expect(runMs(chromeRun.value)).toBe(4000);
    // Typing in the sidebar's search is not work in the pane: it adds nothing.
    for (let i = 0; i < 2; i++) { key("keydown", "b", $(".sb-search") ?? window); act(() => { vi.advanceTimersByTime(1000); }); }
    expect(runMs(chromeRun.value)).toBe(4000);
    expect(bandSettled.value).toBe(false);
    // Scrolling the page goes on with the same stretch of work (one second each).
    act(() => { ta.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 40 })); });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(bandSettled.value).toBe(false);
    act(() => { ta.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 40 })); });
    expect(bandSettled.value).toBe(true);
  });

  it("counts only the focused pane: focus carries the rule", () => {
    act(() => { setPaneSettle("notes", 8); setPaneSettle("browser", 8); });
    frameSays(10, "browser");
    expect(bandSettled.value).toBe(false);
    frameSays(5);
    act(() => { focusedId.value = "browser"; });
    expect(chromeRun.value).toBeNull();
    frameSays(5, "browser");
    expect(bandSettled.value).toBe(false);
    frameSays(3, "browser");
    expect(bandSettled.value).toBe(true);
  });

  it("keeps the pace on this device only, per pane", () => {
    act(() => { setPaneSettle("notes", 20); });
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}").panes.notes.after).toBe(20);
    act(() => { setPaneSettle("notes", 0); });
    expect(localStorage.getItem(PREFS_KEY)).toBeNull();
    expect(chromePrefs.value.panes).toEqual({});
  });
});

describe("Chrome on demand: the ways back, none needing hover", () => {
  it("the grip, pressed", () => {
    settleNotes();
    act(() => { grip()?.click(); });
    expect(bandSettled.value).toBe(false);
    expect(bandBackBy.value).toBe("grip");
    expect(grip()).toBeNull();
  });

  it.each(["keyboard", "pointer", "inactive document", "other control"] as const)("keeps focus with the person after a %s grip press", (kind) => {
    settleNotes();
    const handle = grip();
    const draft = $(".notes-ta");
    if (!handle || !draft) throw new Error("missing grip or draft");
    (kind === "other control" ? draft : handle).focus();
    const ownDocument = vi.spyOn(document, "hasFocus").mockReturnValue(kind !== "inactive document");
    try {
      act(() => {
        handle.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: kind === "pointer" ? 1 : 0 }));
      });
      expect(bandBackBy.value).toBe("grip");
      expect(grip()).toBeNull();
      expect(document.activeElement).toBe(kind === "keyboard" ? $(".topband .first") : kind === "other control" ? draft : document.body);
    } finally {
      ownDocument.mockRestore();
    }
  });

  it("a swipe down on the grip", () => {
    settleNotes();
    const g = grip();
    act(() => { g?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 3, clientY: 4 })); });
    act(() => { g?.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 3, clientY: 10 })); });
    expect(bandSettled.value).toBe(true);
    act(() => { g?.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 3, clientY: 30 })); });
    expect(bandBackBy.value).toBe("swipe");
  });

  it("F6, in the shell or forwarded by an app frame, and focus goes into the band", () => {
    settleNotes();
    key("keydown", "F6");
    expect(bandBackBy.value).toBe("f6");
    expect(document.activeElement?.classList.contains("first")).toBe(true);
    // From an app frame, the same.
    (document.activeElement as HTMLElement).blur();
    settleNotes();
    act(() => { br.handlers.get("shell.busy")?.({ itemId: "notes", appId: "dev.mini.notes" }, { type: "shell.busy", act: "f6" }); });
    expect(bandBackBy.value).toBe("f6");
    // With the band showing, F6 is left alone.
    const ev = new KeyboardEvent("keydown", { key: "F6", bubbles: true, cancelable: true });
    act(() => { window.dispatchEvent(ev); });
    expect(ev.defaultPrevented).toBe(false);
  });

  it("a tap of Alt, but not Alt held or used with another key", () => {
    settleNotes();
    key("keydown", "Alt", window, { altKey: true });
    act(() => { vi.advanceTimersByTime(900); });
    key("keyup", "Alt");
    expect(bandSettled.value).toBe(true);
    key("keydown", "Alt", window, { altKey: true });
    key("keydown", "f", window, { altKey: true });
    key("keyup", "Alt");
    expect(bandSettled.value).toBe(true);
    key("keydown", "Alt", window, { altKey: true });
    act(() => { vi.advanceTimersByTime(150); });
    key("keyup", "Alt");
    expect(bandBackBy.value).toBe("alt");
  });

  it("the pointer at the top edge", () => {
    settleNotes();
    act(() => { document.body.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientY: 40 })); });
    expect(bandSettled.value).toBe(true);
    act(() => { document.body.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientY: 2 })); });
    expect(bandBackBy.value).toBe("top");
  });

  it("keyboard focus reaching the band (Tab, or a screen reader moving focus)", () => {
    settleNotes();
    act(() => { $(".topband button")?.focus(); });
    expect(bandBackBy.value).toBe("focus");
  });

  it("the command bar's Show the top bar", () => {
    settleNotes();
    const show = CHROME_PALETTE_COMMANDS.find((c) => c.name === CHROME_BACK);
    expect(show?.available()).toBe(true);
    act(() => { CHROME_COMMANDS[CHROME_BACK]?.(); });
    expect(bandBackBy.value).toBe("command");
    expect(show?.available()).toBe(false);
  });
});

describe("Chrome on demand: by itself", () => {
  it("comes back when something in the band needs you, and stays while it does", () => {
    settleNotes();
    act(() => { islandOpen.value = true; });
    expect(chromeHold.value).toBe("needs");
    expect(bandBackBy.value).toBe("needs");
    frameSays(20);
    expect(bandSettled.value).toBe(false);
    act(() => { islandOpen.value = false; });
    frameSays(8);
    expect(bandSettled.value).toBe(true);
  });

  it("comes back when focus moves to a pane set to Never, and stays aside for a pane with a pace", () => {
    act(() => { setPaneSettle("browser", 20); });
    settleNotes();
    act(() => { focusedId.value = "browser"; });
    expect(bandSettled.value).toBe(true);
    act(() => { setPaneSettle("browser", 0); });
    expect(bandBackBy.value).toBe("never");
    act(() => { focusedId.value = "notes"; });
    frameSays(8);
    act(() => { focusedId.value = "browser"; });
    expect(bandBackBy.value).toBe("never");
  });

  it("never leaves Recipe recording active with its only Stop and Cancel controls behind the seam", () => {
    const pane = "fictitious-paced-pane";
    const blocked = () => { throw new Error("empty recording and local chrome must not use actions, opening, storage or fetch"); };
    const attempts = vi.fn(blocked);
    const transport = vi.spyOn(globalThis, "fetch").mockImplementation(blocked);
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    const remove = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(blocked);
    const clear = vi.spyOn(Storage.prototype, "clear").mockImplementation(blocked);
    resetRecdoForTests();
    setRecdoDeps({ invoke: attempts, actions: attempts, openRecipe: attempts, announce: () => {}, toast: () => 1, now: Date.now });
    const previousApps = apps.peek();
    apps.value = [{
      id: RECIPES_APP, version: "0.0.0", scope: { kind: "user" }, enabled: true, required: false,
      source: "fixture", sha256: "", installedAt: 0, dir: "",
      manifest: { id: RECIPES_APP, name: "Recipes", version: "0.0.0", publisher: { id: "dev.fixture", name: "Fixture" },
        entry: {}, views: [], actions: [], capabilities: [] },
    }];
    act(() => {
      layout.value = { mode: 1, items: [{ id: pane, appId: "dev.fixture.typing", viewId: "main", slot: "pane" }] };
      focusedId.value = pane;
      chromePrefs.value = { panes: { [pane]: { after: 8, at: Date.now() } } };
      labRecdo.value = true;
      wireRecdo();
    });
    function RecordingShell() {
      // Model only the real Frame seam attribute and TopBand's path to the real pill. No full shell/app boot.
      return h("div", { class: "shell", "data-chrome": bandSettled.value ? "seam" : undefined },
        h("header", { class: "topband" }, h("div", { class: "tb-right" }, h(RecdoPill, {}))),
        h(ChromeSeam, { band: true, traffic: false }));
    }
    const pill = () => $('[data-testid="recdo-pill"]');
    const hiddenWhileActive = () => recdoRecording.peek() !== null &&
      !!$('.shell[data-chrome="seam"] > .topband > .tb-right [data-testid="recdo-pill"]');
    const settleWhileIdle = () => {
      // The unfixed case can have left a stale seam, so begin a fresh pace in either version.
      act(() => { bringBandBack("grip"); });
      frameSays(7, pane);
      expect(bandSettled.value).toBe(false);
      frameSays(1, pane);
      expect(bandSettled.value).toBe(true);
      expect(grip()).not.toBeNull();
    };
    try {
      const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "chromeOnDemand.css"), "utf8");
      expect(css).toContain('.shell[data-chrome="seam"]:not([data-bar-peek]) > .topband > * { opacity: 0;');
      expect(css).toContain('.shell[data-chrome="seam"]:not([data-bar-peek]) > .topband * { pointer-events: none;');
      draw(h(RecordingShell, {}));
      act(() => { expect(startRecording()).toBe(true); });
      expect(pill()?.textContent).toContain("Recording a recipe · nothing yet");
      expect(pill()?.querySelector(".rd-stop")?.textContent).toContain("Stop");
      expect(pill()?.querySelector('[aria-label="Cancel recording"]')).not.toBeNull();
      expect(hiddenWhileActive()).toBe(false);

      frameSays(8, pane);
      expect.soft(hiddenWhileActive(), "an ongoing recording must not lose its only controls as the band settles").toBe(false);
      expect(recdoRecording.value?.events).toEqual([]);
      expect.soft(chromeHold.value).toBe("needs");
      act(() => { stopRecording(); });
      expect(recdoDraft.value?.steps).toEqual([]);
      expect(pill()).toBeNull();
      expect(chromeHold.value).toBeNull();
      settleWhileIdle();

      act(() => { expect(startRecording()).toBe(true); });
      expect.soft(hiddenWhileActive(), "starting from an existing seam must show the recording").toBe(false);
      expect(recdoRecording.value?.events).toEqual([]);
      expect.soft(grip()).toBeNull();

      // Cancel releases only the recorder's hold, not an unrelated island hold.
      act(() => { islandOpen.value = true; cancelRecording(); });
      expect(chromeHold.value).toBe("needs");
      expect(recdoDraft.value).toBeNull();
      act(() => { islandOpen.value = false; });
      expect(chromeHold.value).toBeNull();
      settleWhileIdle();

      act(() => { expect(startRecording()).toBe(true); });
      expect.soft(chromeHold.value).toBe("needs");
      draw(null);
      expect(chromeHold.value).toBeNull();
      expect(recdoRecording.value?.events).toEqual([]);
      for (const attempted of [attempts, transport, write, remove, clear]) expect(attempted).not.toHaveBeenCalled();
    } finally {
      act(() => {
        resetRecdoForTests();
        labRecdo.value = false;
        apps.value = previousApps;
      });
      vi.restoreAllMocks();
    }
  });

  it("comes back when the lab goes off, and tells the frames to stop listening", () => {
    expect(br.sent).toContainEqual({ type: "shell.chrome", watch: true });
    settleNotes();
    act(() => { labChromeOnDemand.value = false; });
    expect(bandSettled.value).toBe(false);
    expect(br.sent.at(-1)).toEqual({ type: "shell.chrome", watch: false });
    // Off: nothing counts, nothing is drawn.
    act(() => { noteBusy("notes", "type"); });
    expect(chromeRun.value).toBeNull();
  });

  it("does nothing where a theme's frame draws its own chrome", () => {
    draw(shell(false));
    expect(chromeHold.value).toBe("frame");
    act(() => { setPaneSettle("notes", 8); });
    frameSays(12);
    expect(bandSettled.value).toBe(false);
  });
});

describe("Chrome on demand: setting a pane's pace", () => {
  it("in the pane's View options: one row with the pace, the four choices in place, then one plain line", () => {
    const menu = document.createElement("div");
    document.body.appendChild(menu);
    const close = vi.fn();
    act(() => { render(h(ChromeMenuItems, { item: NOTES, onClose: close }), menu); });
    const row = [...menu.querySelectorAll("button")];
    expect(row).toHaveLength(1);
    expect(row[0]?.textContent).toContain("Hide the top bar");
    expect(row[0]?.textContent).toContain("Never");
    act(() => { row[0]?.click(); });
    const choices = [...menu.querySelectorAll("button")];
    expect(choices.map((b) => b.querySelector(".t")?.firstChild?.textContent)).toEqual(["Never", "After 8 s", "After 20 s", "After 1 min"]);
    expect(choices[0]?.getAttribute("aria-current")).toBe("true");
    act(() => { choices[1]?.click(); });
    expect(close).toHaveBeenCalled();
    expect(chromePrefs.value.panes.notes?.after).toBe(8);
    expect(toasts.value.at(-1)?.text).toMatch(/the top bar hides after 8 s of typing or reading\. The window's buttons stay\./);
    act(() => { render(null, menu); });
    menu.remove();
  });

  it("shows nothing in the menu with the lab off", () => {
    act(() => { labChromeOnDemand.value = false; });
    const menu = document.createElement("div");
    act(() => { render(h(ChromeMenuItems, { item: NOTES, onClose: () => {} }), menu); });
    expect(menu.querySelectorAll("button")).toHaveLength(0);
  });

  it("in the command bar, for the focused pane, offering every pace but the one it has", () => {
    const names = () => CHROME_PALETTE_COMMANDS.filter((c) => c.available()).map((c) => c.name);
    expect(names()).toEqual(["chromeond.after8", "chromeond.after20", "chromeond.after60"]);
    act(() => { CHROME_COMMANDS["chromeond.after20"]?.(); });
    expect(chromePrefs.value.panes.notes?.after).toBe(20);
    expect(names()).toEqual(["chromeond.after0", "chromeond.after8", "chromeond.after60"]);
    act(() => { labChromeOnDemand.value = false; });
    expect(names()).toEqual([]);
    act(() => { CHROME_COMMANDS["chromeond.after8"]?.(); });
    expect(chromePrefs.value.panes.notes?.after).toBe(20); // run by name with the lab off: nothing
  });
});

describe("Chrome on demand: the paint (chromeOnDemand.css)", () => {
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "chromeOnDemand.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const seamRules = css.split("}").filter((r) => r.includes('[data-chrome="seam"] > .topband'));
  it("never takes the band out of the accessibility tree: no display none or visibility hidden on it", () => {
    expect(seamRules.length).toBeGreaterThan(0);
    for (const r of seamRules) expect(r).not.toMatch(/display:\s*none|visibility:\s*hidden|content-visibility/);
  });
  it("keeps the window's caption buttons painted and pressable, at full size, in the corner tab", () => {
    // They are drawn outside the band (WindowCaption.tsx), so what the seam hides never reaches them.
    const win = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "windowCaption.css"), "utf8");
    expect(win).toMatch(/:root:has\(\.shell\[data-chrome="seam"\]\) \.win-caption \{ height: 32px; background: var\(--side\);/);
  });
  it("does not slide or fade with reduced motion", () => {
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.cod-grip \{ animation: none; \}/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
  });
});
