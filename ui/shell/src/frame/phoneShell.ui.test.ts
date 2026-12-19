// @vitest-environment happy-dom
// The shell at phone widths (labs.phoneshell): one pane at a time with the strip, stepping by the arrows, the keys and a
// swipe, Rooms (the home screen, more in phoneHome.ui.test.ts) and the sidebar sheet, and the commands fan, which runs the
// focused pane's commands through the
// palette's own path (a form first, a second press for what sends data out or deletes, the host's refusal said). And that
// nothing changes with the lab off or in a window 520 px or wider.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ActionInfo, InvokeRequest } from "@mini/types";
import type { ViewItem } from "../state/layout";
import { labPhoneShell } from "../state/labs";
import { __resetRoomsForTests, saveAsRoom } from "../state/roomsStore";
import { folded, sidebarEntries } from "../state/sidebar";
import { apps, focusedId, layout, paletteOpen, phoneMode, sidebarMode, sidebarSheet, toasts, winH, winW } from "../state/store";
import { closeRoomsSheet, roomsSheetOpen } from "../state/tabletRoomsStore";
import { fanOpen, phoneHand, phoneHome, stepPane, wirePhoneShell } from "../state/phoneShellStore";
import { PHONE_HAND_KEY } from "../state/phoneShell";
import { tapActionsSeen } from "../state/recdoStore";
import { applyMotion } from "@mini/kit";
import { Panes } from "./Panes";
import { SWIPE_SHIFT, setPaneMotionTouched } from "./paneSettle";
import { RoomsSheetMount } from "./TabletRooms";
import { PaneFanMount } from "./PhoneShell";

const host = vi.hoisted(() => ({ invokes: [] as InvokeRequest[], next: null as unknown, list: [] as unknown[] }));
vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null, syncFrameLayerNow: () => {} }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), iconUrl: () => "",
      actions: vi.fn(async () => host.list),
      requests: vi.fn(async () => []),
      usage: vi.fn(async () => ({ enabled: true, apps: [] })), usageRecord: vi.fn(async () => ({})),
      invoke: vi.fn(async (r: InvokeRequest) => { host.invokes.push(r); return host.next; }),
    },
  };
});

const TEXT = { type: "object", properties: { text: { type: "string", description: "What to remember" } }, required: ["text"] };
const NOTES_ACTIONS = [
  { id: "notes.find.v1", title: "Find notes", sideEffect: "none" },
  { id: "notes.create.v1", title: "Remember something", sideEffect: "local", input: TEXT },
  { id: "notes.share.v1", title: "Share the note", sideEffect: "external" },
  { id: "notes.delete.v1", title: "Delete the note", sideEffect: "destructive" },
];
const app = (id: string, name: string, actions: unknown[] = []) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, actions, views: [{ id: "main", title: name, slots: ["pane", "dock"] }] } }) as never;
const v = (id: string, appId: string, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
const THREE = { mode: 3 as const, items: [v("b", "browser"), v("n", "notes"), v("t", "term")] };

function sizeWindow(width: number, height = 820) {
  const hd = (window as unknown as { happyDOM?: { setInnerWidth?: (w: number) => void; setInnerHeight?: (h: number) => void } }).happyDOM;
  if (hd?.setInnerWidth) { hd.setInnerWidth(width); hd.setInnerHeight?.(height); }
  else Object.defineProperties(window, { innerWidth: { configurable: true, value: width }, innerHeight: { configurable: true, value: height } });
  window.dispatchEvent(new Event("resize"));
  winW.value = window.innerWidth;
  winH.value = window.innerHeight;
}

let root: HTMLElement;
let unwire: (() => void) | null = null;
const draw = () => act(() => render(h("div", null, h(Panes, {}), h(RoomsSheetMount, {}), h(PaneFanMount, {})), root));
function q<T extends Element = HTMLElement>(sel: string, from: ParentNode = document): T {
  const el = from.querySelector<T>(sel);
  if (!el) throw new Error(`nothing matches ${sel}`);
  return el;
}
const shownPanes = () => [...root.querySelectorAll<HTMLElement>(".pane[data-pane]")].map((p) => p.dataset.pane);
const selectedTab = () => q<HTMLElement>('.phone-strip [role="tab"][aria-selected="true"]');
const click = (el: HTMLElement) => act(() => { el.click(); });
const key = (el: HTMLElement, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
/** Let the fan's own awaits (the full list, the run) settle. */
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const stops = () => [...document.querySelectorAll<HTMLElement>(".pf-stop")];
/** Stop `i` of the open fan, or the test fails here. */
function stop(i: number): HTMLElement {
  const s = stops()[i];
  if (!s) throw new Error(`no stop ${i}`);
  return s;
}
const stopNamed = (name: string) => {
  const s = stops().find((b) => b.querySelector(".pf-name")?.textContent === name);
  if (!s) throw new Error(`no stop ${name}`);
  return s;
};
const lastToast = () => toasts.value[toasts.value.length - 1];

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  labPhoneShell.value = false;
  apps.value = [app("browser", "Browser"), app("notes", "Notes", NOTES_ACTIONS), app("term", "Terminal")];
  host.list = NOTES_ACTIONS.map((a) => ({ ...a, appId: "notes", appName: "Notes" }) as ActionInfo);
  host.invokes = [];
  host.next = { status: "ok", invocation: "i", output: {} };
  sidebarEntries.value = [];
  folded.value = new Set();
  layout.value = THREE;
  focusedId.value = "b";
  sidebarSheet.value = false;
  toasts.value = [];
  __resetRoomsForTests("");
  root = document.createElement("div");
  document.body.appendChild(root);
  unwire = wirePhoneShell(window);
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  unwire?.();
  unwire = null;
  labPhoneShell.value = false;
  fanOpen.value = false;
  phoneHand.value = "right";
  paletteOpen.value = false;
  closeRoomsSheet();
  __resetRoomsForTests("");
  layout.value = { mode: 1, items: [] };
  apps.value = [];
  toasts.value = [];
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("with the lab off, or 520 px and wider, nothing changes", () => {
  it("a phone-sized window keeps today's switcher, sidebar rule and no fan", () => {
    sizeWindow(390);
    draw();
    expect(phoneMode.value).toBe(false);
    expect(document.documentElement.hasAttribute("data-phone-shell")).toBe(false);
    expect(root.querySelector(".phone-strip")).toBeNull();
    expect(document.querySelector(".pf-button")).toBeNull();
    expect(q(".panes", root).hasAttribute("data-phone")).toBe(false);
    expect(stepPane(1)).toBe(false);
    expect(focusedId.value).toBe("b");
  });
  it("with the lab on, a window at the breakpoint or wider is not in the mode", () => {
    labPhoneShell.value = true;
    for (const w of [520, 800, 1366]) {
      sizeWindow(w);
      draw();
      expect(phoneMode.value).toBe(false);
      expect(root.querySelector(".phone-strip")).toBeNull();
      expect(document.querySelector(".pf-button")).toBeNull();
    }
  });
});

/** The mode opens on the home screen (phoneHome.ui.test.ts); these tests are about the panes past it. */
const pastHome = () => act(() => { phoneHome.value = false; });

describe("one pane at a time", () => {
  beforeEach(() => { labPhoneShell.value = true; sizeWindow(390); pastHome(); });

  it("shows only the focused pane, full width, with a strip that says where it is", () => {
    draw();
    expect(document.documentElement.hasAttribute("data-phone-shell")).toBe(true);
    expect(sidebarMode.value).toBe("hidden");
    expect(shownPanes()).toEqual(["b"]);
    const panes = q(".panes", root);
    expect(panes.hasAttribute("data-phone")).toBe(true);
    expect(panes.style.gridTemplateColumns).toBe("minmax(0, 1fr)");
    expect(selectedTab().textContent).toBe("Browser · 1 of 3");
    expect(selectedTab().getAttribute("aria-label")).toBe("Browser, pane 1 of 3");
    expect(q<HTMLButtonElement>('[aria-label="Previous pane"]', root).disabled).toBe(true);
  });

  it("the arrows step through the room's panes and stop at the ends", () => {
    draw();
    click(q('[aria-label="Next pane"]', root));
    expect(focusedId.value).toBe("n");
    draw();
    expect(shownPanes()).toEqual(["n"]);
    click(q('[aria-label="Next pane"]', root));
    draw();
    expect(shownPanes()).toEqual(["t"]);
    expect(q<HTMLButtonElement>('[aria-label="Next pane"]', root).disabled).toBe(true);
    expect(stepPane(1)).toBe(false);
    expect(focusedId.value).toBe("t");
    click(q('[aria-label="Previous pane"]', root));
    expect(focusedId.value).toBe("n");
  });

  it("← → on the strip step too, and Escape there goes back to the home screen", () => {
    act(() => { saveAsRoom(); });
    draw();
    key(selectedTab(), "ArrowRight");
    expect(focusedId.value).toBe("n");
    draw();
    key(selectedTab(), "ArrowLeft");
    expect(focusedId.value).toBe("b");
    draw();
    key(selectedTab(), "Escape");
    draw();
    expect(phoneHome.value).toBe(true);
    expect(roomsSheetOpen.value).toBe(false);
  });

  it("keeps intentional Sidebar focus when a pane-key focus frame arrives", () => {
    draw();
    const originalLayout = layout.peek();
    const sidebar = q<HTMLButtonElement>('.phone-strip [aria-label="Sidebar"]', root);
    const frames = new Map<number, FrameRequestCallback>();
    let seq = 0;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.set(++seq, cb); return seq; });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
    const flushFrame = () => act(() => {
      const pending = [...frames.values()];
      frames.clear();
      for (const cb of pending) cb(16);
    });

    const browser = selectedTab();
    act(() => { browser.focus(); });
    key(browser, "ArrowRight");
    expect(focusedId.peek()).toBe("n");
    expect(shownPanes()).toEqual(["n"]);
    expect(frames.size).toBeGreaterThan(0);
    flushFrame();
    const notes = selectedTab();
    expect(notes.getAttribute("aria-label")).toBe("Notes, pane 2 of 3");
    expect(document.activeElement).toBe(notes);

    key(notes, "ArrowLeft");
    expect(focusedId.peek()).toBe("b");
    expect(frames.size).toBeGreaterThan(0);
    act(() => { sidebar.focus(); });
    expect(document.activeElement).toBe(sidebar);
    flushFrame();

    expect(selectedTab()).toBe(browser);
    expect(shownPanes()).toEqual(["b"]);
    expect(layout.peek()).toBe(originalLayout);
    expect(sidebarSheet.peek()).toBe(false);
    expect(root.querySelector("iframe")).toBeNull();
    expect(host.invokes).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Sidebar");
  });

  it("the dock is the room's last pane, shown alone when it is the one in front", () => {
    layout.value = { mode: 1, items: [v("b", "browser"), v("d", "term", "dock")] };
    draw();
    expect(shownPanes()).toEqual(["b"]);
    expect([...root.querySelectorAll(".phone-strip [role=tab]")].map((t) => t.getAttribute("aria-label"))).toEqual(["Browser, pane 1 of 2", "Terminal, pane 2 of 2"]);
    click(q('[aria-label="Next pane"]', root));
    draw();
    expect(shownPanes()).toEqual(["d"]);
    expect(q(".pane[data-pane='d']", root).style.gridRow).toBe("1 / -1");
    expect(q(".panes", root).style.gridTemplateRows).toBe("minmax(0, 1fr)");
  });

  it("Rooms goes back to the home screen and the sidebar opens as a sheet from the strip", () => {
    draw();
    expect(q(".phone-strip .ph-rooms", root).getAttribute("aria-expanded")).toBe("false");
    click(q(".phone-strip .ph-rooms", root));
    draw();
    expect(phoneHome.value).toBe(true);
    expect(roomsSheetOpen.value).toBe(false);
    expect(q(".phone-strip .ph-rooms", root).getAttribute("aria-expanded")).toBe("true");
    pastHome();
    click(q('.phone-strip [aria-label="Sidebar"]', root));
    expect(sidebarSheet.value).toBe(true);
  });

  it("a two-finger swipe, or one along the bottom edge, steps panes; not while the fan is open", () => {
    draw();
    const touch = (type: string, id: number, x: number, y: number) =>
      document.body.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true }));
    touch("pointerdown", 1, 300, 300); touch("pointerdown", 2, 320, 360);
    touch("pointerup", 1, 160, 305); touch("pointerup", 2, 180, 365);
    expect(focusedId.value).toBe("n");
    touch("pointerdown", 3, 100, 812); touch("pointerup", 3, 300, 810);
    expect(focusedId.value).toBe("b");
    fanOpen.value = true;
    touch("pointerdown", 4, 300, 812); touch("pointerup", 4, 100, 810);
    expect(focusedId.value).toBe("b");
  });

  it("the pane a swipe or an arrow brings on screen eases in from that side; under reduced motion it is simply there", () => {
    applyMotion("full");
    setPaneMotionTouched(true);
    try {
      draw();
      // Every inline style a pane is given on its way in, in order (the start is overwritten in the same task).
      const styles = (id: string, fn: () => void) => {
        const seen = new MutationObserver(() => {});
        seen.observe(root, { subtree: true, attributes: true, attributeFilter: ["style"], attributeOldValue: true });
        fn();
        const out = seen.takeRecords().filter((r) => (r.target as HTMLElement).dataset.pane === id).map((r) => r.oldValue ?? "");
        seen.disconnect();
        const el = root.querySelector<HTMLElement>(`.pane[data-pane='${id}']`);
        return [...out, el?.getAttribute("style") ?? ""];
      };
      const touch = (type: string, id: number, x: number, y: number) =>
        document.body.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true }));
      // Fingers to the left: the next pane, coming in from the right.
      const next = styles("n", () => { touch("pointerdown", 1, 300, 300); touch("pointerdown", 2, 320, 360); touch("pointerup", 1, 160, 305); touch("pointerup", 2, 180, 365); draw(); });
      expect(shownPanes()).toEqual(["n"]);
      expect(next.some((st) => st.includes(`translate(${SWIPE_SHIFT}px, 0px)`))).toBe(true);
      expect(next[next.length - 1]).toContain("--dur-slow");
      // The Previous arrow: back from the left.
      const prev = styles("b", () => { click(q('[aria-label="Previous pane"]', root)); draw(); });
      expect(shownPanes()).toEqual(["b"]);
      expect(prev.some((st) => st.includes(`translate(-${SWIPE_SHIFT}px, 0px)`))).toBe(true);
      // Reduced motion: the switch is instant, nothing is left on the pane.
      applyMotion("reduced");
      const still = styles("n", () => { click(q('[aria-label="Next pane"]', root)); draw(); });
      expect(shownPanes()).toEqual(["n"]);
      expect(still.join(" ")).not.toContain("translate(");
    } finally {
      applyMotion("system");
      setPaneMotionTouched(false);
    }
  });

  it("turning the lab off puts everything back", () => {
    draw();
    act(() => { labPhoneShell.value = false; });
    draw();
    expect(document.documentElement.hasAttribute("data-phone-shell")).toBe(false);
    expect(root.querySelector(".phone-strip")).toBeNull();
    expect(document.querySelector(".pf-button")).toBeNull();
  });
});

describe("the commands fan", () => {
  beforeEach(() => { labPhoneShell.value = true; sizeWindow(390); pastHome(); focusedId.value = "n"; });
  const button = () => q<HTMLButtonElement>(".pf-button");
  const openFan = async () => { click(button()); await settle(); };

  it("sits bottom right, names the pane's app, and takes no focus until opened", async () => {
    // Stands in for an app's frame holding the keyboard (happy-dom loads no iframe pages).
    const frame = document.createElement("textarea");
    document.body.appendChild(frame);
    frame.focus();
    const before = document.activeElement;
    draw();
    await settle();
    expect(button().getAttribute("aria-label")).toBe("Commands for Notes");
    expect(button().getAttribute("aria-expanded")).toBe("false");
    expect(q(".phone-fan").dataset.hand).toBe("right");
    expect(document.activeElement).toBe(before);
    expect(document.querySelector(".pf-stop")).toBeNull();
    frame.remove();
  });

  it("opens on the pane's own commands, then the bar; arrows go round; Escape closes and gives the button the focus", async () => {
    draw();
    await openFan();
    expect(stops().map((s) => s.querySelector(".pf-name")?.textContent)).toEqual(["Find notes", "Remember something", "Share the note", "All commands for Notes"]);
    expect(q("fieldset.pf-stops").getAttribute("aria-label")).toBe("Commands for Notes");
    expect(document.activeElement).toBe(stops()[0]);
    expect(stop(1).textContent).toMatch(/Asks for details first/);
    expect(stop(2).textContent).toMatch(/Asks once before it runs/);
    key(stop(0), "ArrowUp");
    expect(document.activeElement).toBe(stops()[1]);
    key(stop(1), "ArrowLeft");
    expect(document.activeElement).toBe(stops()[0]);
    key(stop(0), "ArrowLeft");
    expect(document.activeElement).toBe(stops()[3]);
    key(stop(3), "Escape");
    await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });
    expect(fanOpen.value).toBe(false);
    expect(document.activeElement).toBe(button());
    expect(host.invokes).toEqual([]);
  });

  it("a command that needs nothing runs at once, as the person, and the toast says so", async () => {
    draw();
    await openFan();
    click(stopNamed("Find notes"));
    await settle();
    expect(host.invokes).toEqual([{ action: "notes.find.v1", input: {} }]);
    expect(fanOpen.value).toBe(false);
    expect(lastToast()?.text).toBe("Find notes done.");
  });

  it("one that sends data out waits for a second press on its Run button; Back runs nothing", async () => {
    draw();
    await openFan();
    click(stopNamed("Share the note"));
    await settle();
    expect(host.invokes).toEqual([]);
    const step = q("fieldset.pf-confirm");
    expect(step.getAttribute("aria-label")).toBe("Confirm Share the note");
    expect(q("#pf-confirm-why").textContent).toBe("Share the note sends data out of Mini through Notes. Run it?");
    const run = q<HTMLButtonElement>("button", step);
    expect(document.activeElement).toBe(run);
    expect(run.textContent).toBe("Run Share the note");
    const back = [...step.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Back");
    if (!back) throw new Error("no Back");
    click(back);
    expect(document.querySelector(".pf-confirm")).toBeNull();
    expect(stops()).toHaveLength(4);
    click(stopNamed("Share the note"));
    await settle();
    const heard: unknown[] = [];
    const off = tapActionsSeen((_a, _i, _s, _at, how) => { heard.push(how); });
    click(q<HTMLButtonElement>("fieldset.pf-confirm button"));
    await settle();
    off();
    expect(host.invokes).toEqual([{ action: "notes.share.v1", input: {} }]);
    // Recipes by doing keeps a run from this confirm step as one that asks again.
    expect(heard).toEqual([{ from: "bar", asked: true }]);
  });

  it("one that needs details opens its form first; an empty required field is marked and nothing runs", async () => {
    draw();
    await openFan();
    click(stopNamed("Remember something"));
    await settle();
    const form = q<HTMLFormElement>("form.pf-form");
    expect(form.getAttribute("aria-label")).toBe("Details for Remember something");
    const field = q<HTMLInputElement>("#pfan_text", form);
    expect(document.activeElement).toBe(field);
    act(() => { form.requestSubmit(); });
    await settle();
    expect(host.invokes).toEqual([]);
    expect(q("form.pf-form [role=alert]").textContent).toBeTruthy();
    act(() => { field.value = "Ring buffers"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => { q<HTMLFormElement>("form.pf-form").requestSubmit(); });
    await settle();
    expect(host.invokes).toEqual([{ action: "notes.create.v1", input: { text: "Ring buffers" } }]);
  });

  it("the host's refusal is said, and a run that waits for approval says so", async () => {
    host.next = { status: "denied", error: { message: "A rule blocks this here." } };
    draw();
    await openFan();
    click(stopNamed("Find notes"));
    await settle();
    expect(lastToast()?.text).toBe("A rule blocks this here.");
    host.next = { status: "pending", request: "r1" };
    await openFan();
    click(stopNamed("Find notes"));
    await settle();
    expect(lastToast()?.text).toBe("Find notes is waiting for approval.");
  });

  it("the bar stop opens the palette and puts the fan away", async () => {
    draw();
    await openFan();
    click(stopNamed("All commands for Notes"));
    expect(paletteOpen.value).toBe(true);
    expect(fanOpen.value).toBe(false);
    expect(host.invokes).toEqual([]);
  });

  it("on Mini's own page it offers only the bar", async () => {
    layout.value = { mode: 1, items: [{ id: "s", appId: "core", viewId: "settings", slot: "pane" }] };
    focusedId.value = "s";
    draw();
    await openFan();
    expect(stops().map((s) => s.dataset.kind)).toEqual(["bar"]);
  });

  it("moves to the left for a left hand, kept on this device, and the arc mirrors", async () => {
    draw();
    await openFan();
    const firstRight = stop(0).style.getPropertyValue("--pf-dx");
    click(q(".pf-hand"));
    draw();
    expect(q(".phone-fan").dataset.hand).toBe("left");
    expect(localStorage.getItem(PHONE_HAND_KEY)).toBe("left");
    expect(stop(0).style.getPropertyValue("--pf-dx")).toBe(firstRight.startsWith("-") ? firstRight.slice(1) : `-${firstRight}`);
    key(stop(0), "ArrowLeft");
    expect(document.activeElement).toBe(stops()[1]);
  });

  it("closes, rather than change under the thumb, when the pane changes", async () => {
    draw();
    await openFan();
    act(() => { focusedId.value = "b"; });
    draw();
    expect(fanOpen.value).toBe(false);
  });
});
