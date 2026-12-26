// @vitest-environment happy-dom
// Standing in the Commons on screen (frame/Commons.tsx, drawn by Panes): nothing with the lab off; the panes on screen stand
// on the dial and the focused one is in front, live (its frame slot is there, not a picture); turning with the keys, a click,
// the slider or a drag moves the shell's focus; between cards the focus stays; the arrangement keeps the focused pane in
// front; Escape puts the panes back exactly as they were; reduced motion is a jump; who else is here comes only from what the
// shell knows; the lab going off takes the view down.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { applyMotion, formatShortcut } from "@mini/kit";
import { Panes } from "./Panes";
import { COMMONS_COMMANDS, COMMONS_OPEN, COMMONS_PALETTE_COMMANDS, COMMONS_RESET, COMMONS_SHORTCUT, COMMONS_TOGGLE, isCommonsKey } from "./commonsCommands";
import { labCommons, labPaper, labRemoteHand, labZoomOut } from "../state/labs";
import { layoutMode } from "../state/layoutModeModel";
import { COMMONS_LEGEND_PICTURES } from "./Commons";
import {
  __resetCommonsForTests, closeCommons, COMMONS_KEY, commonsArrangement, commonsKept, commonsOpen, commonsYaw, openCommons, presenceTick,
} from "../state/commonsStore";
import { presenting } from "../state/audience";
import { pair, resetPairForTest } from "../state/pair";
import { PRESENCE_KEY } from "../state/paperRoomsStore";
import { handCursor } from "../state/remoteHandStore";
import { __resetRoomsForTests, currentRoomId, enterRoom, leaveRoom, saveAsRoom } from "../state/roomsStore";
import { apps, focusedId, layout, peerWindows, winW } from "../state/store";
import { SCREEN_ID } from "../state/zoomDesk";
import { __resetDeskForTests, deskPictures } from "../state/zoomDeskStore";
import type { ShellLayout } from "../state/layout";
import { must } from "../testSupport";

// Keep the real dial and UI, without probing an app icon image.
vi.mock("@mini/kit", async (load) => ({ ...(await load<typeof import("@mini/kit")>()), AppIcon: () => null }));
vi.mock("./layer/FrameLayer", () => ({
  FrameSlot: ({ item }: { item: { id: string } }) => h("div", { class: "fl-slot", "data-frame-slot": item.id }),
  FrameLayer: () => null,
  syncFrameLayerNow: () => {},
}));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), iconUrl: () => "" } };
});

const app = (id: string, name: string, slots = ["pane"]) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots }] } }) as never;
const NOTES = { id: "i-notes", appId: "dev.mini.notes", viewId: "main", slot: "pane" } as const;
const BROWSER = { id: "i-browser", appId: "dev.mini.browser", viewId: "main", slot: "pane" } as const;
const TERM = { id: "i-term", appId: "dev.mini.terminal", viewId: "main", slot: "dock", size: 240 } as const;
const START: ShellLayout = { mode: 2, items: [NOTES, BROWSER, TERM] } as never;

let root: HTMLElement;
const q = <T extends Element = HTMLElement>(s: string) => root.querySelector<T>(s);
const cards = () => [...root.querySelectorAll<HTMLElement>(".cm-card")];
const card = (i: number) => must(cards()[i], `card ${i}`);
const checked = () => cards().find((c) => c.getAttribute("aria-pressed") === "true")?.querySelector(".cm-card-app")?.textContent ?? null;
const front = () => q(".cm-stage .pane")?.dataset.pane ?? null;
const say = () => q(".cm-say")?.textContent ?? "";
const key = (el: EventTarget, k: string, o: KeyboardEventInit = {}) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
const pointer = (el: Element, type: string, x: number) => act(() => {
  el.dispatchEvent(new PointerEvent(type, { clientX: x, pointerId: 1, button: 0, bubbles: true, cancelable: true }));
});
const open = () => act(() => { openCommons(); });

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => { f(0); return 0; });
  applyMotion("full");
  localStorage.clear();
  winW.value = 1400; layoutMode.value = "shell";
  apps.value = [app("dev.mini.notes", "Notes"), app("dev.mini.browser", "Browser"), app("dev.mini.terminal", "Terminal", ["pane", "dock"])];
  __resetRoomsForTests("");
  layout.value = START;
  focusedId.value = NOTES.id;
  __resetCommonsForTests();
  labCommons.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Panes, {}), root));
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  __resetCommonsForTests();
  labCommons.value = false; labPaper.value = false; labRemoteHand.value = false; handCursor.value = null; peerWindows.value = [];
  labZoomOut.value = false; presenting.value = false; __resetDeskForTests(); resetPairForTest();
  __resetRoomsForTests("");
  layout.value = { mode: 1, items: [] }; apps.value = [];
  applyMotion("system");
  vi.unstubAllGlobals(); vi.clearAllMocks(); vi.useRealTimers();
});

describe("Standing in the Commons", () => {
  it("does nothing with the lab off: no view, the columns as they were, and the palette lists nothing", () => {
    labCommons.value = false;
    open();
    expect(commonsOpen.value).toBe(false);
    expect(q(".cm")).toBeNull();
    expect(root.querySelectorAll(".panes > .pane")).toHaveLength(3);
    expect(COMMONS_PALETTE_COMMANDS.filter((c) => c.available())).toEqual([]);
    act(() => { must(COMMONS_COMMANDS[COMMONS_OPEN])(); });
    expect(commonsOpen.value).toBe(false);
  });

  it("stands the panes on screen on the dial and puts the focused one in front, live", () => {
    expect(must(COMMONS_PALETTE_COMMANDS.find((c) => c.name === COMMONS_OPEN)).available()).toBe(true);
    act(() => { must(COMMONS_COMMANDS[COMMONS_OPEN])(); });
    expect(q(".cm")).not.toBeNull();
    expect(root.querySelectorAll(".cm-card")).toHaveLength(3);
    expect(cards().map((c) => c.querySelector(".cm-card-app")?.textContent)).toEqual(["Notes", "Browser", "Terminal"]);
    // Opening changes nothing: the focused pane is the one you face, and it is the real pane with its live frame slot.
    expect(focusedId.value).toBe(NOTES.id);
    expect(checked()).toBe("Notes");
    expect(front()).toBe(NOTES.id);
    expect(q(`.cm-stage .pane [data-frame-slot="${NOTES.id}"]`)).not.toBeNull();
    expect(root.querySelectorAll("[data-frame-slot]")).toHaveLength(1);
    expect(say()).toContain("Facing Notes. It is the focused pane");
    expect(must(q(".cm-legend")).textContent).toContain("not pictures");
    // The card in front is in the middle of the dial; the others to either side.
    expect(card(0).style.getPropertyValue("--cm-x")).toBe("0.5");
    expect(card(1).getAttribute("aria-label")).toBe("Browser, 40° to your right");
  });

  it("turns card to card with the arrow keys, and the card you face becomes the focused pane", () => {
    open();
    key(card(0), "ArrowRight");
    expect(focusedId.value).toBe(BROWSER.id);
    expect(checked()).toBe("Browser");
    expect(front()).toBe(BROWSER.id);
    expect(q(`[data-frame-slot="${BROWSER.id}"]`)).not.toBeNull();
    expect(document.activeElement?.textContent).toContain("Browser");
    key(card(1), "End");
    expect(focusedId.value).toBe(TERM.id);
    key(card(2), "ArrowRight");
    expect(focusedId.value).toBe(TERM.id); // the end of the arc
    key(card(2), "Home");
    expect(focusedId.value).toBe(NOTES.id);
    key(card(0), "ArrowLeft");
    expect(focusedId.value).toBe(NOTES.id);
  });

  it("keeps intentional Turn slider focus when a previous dial key's focus frame arrives", () => {
    open();
    const originalLayout = layout.peek();
    const range = must(q<HTMLInputElement>(".cm-turn input"));
    const frames = new Map<number, FrameRequestCallback>();
    let seq = 0;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.set(++seq, cb); return seq; });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
    const flushFrame = () => act(() => {
      const pending = [...frames.values()];
      frames.clear();
      for (const cb of pending) cb(16);
    });
    const persist = vi.spyOn(localStorage, "setItem").mockImplementation(() => {});
    try {
      const notes = card(0);
      act(() => { notes.focus(); });
      expect(document.activeElement).toBe(notes);
      key(notes, "ArrowRight");
      expect(focusedId.peek()).toBe(BROWSER.id);
      expect(checked()).toBe("Browser");
      expect(frames.size).toBeGreaterThan(0);
      flushFrame();
      const browser = card(1);
      // A timely frame still carries normal keyboard focus into the facing card.
      expect(document.activeElement).toBe(browser);

      key(browser, "ArrowLeft");
      expect(focusedId.peek()).toBe(NOTES.id);
      expect(checked()).toBe("Notes");
      expect(frames.size).toBeGreaterThan(0);
      act(() => { range.focus(); });
      expect(document.activeElement).toBe(range);
      flushFrame();

      expect(q(".cm-turn input")).toBe(range);
      expect(front()).toBe(NOTES.id);
      expect(layout.peek()).toBe(originalLayout);
      expect(q("iframe, img[src]")).toBeNull();
      expect(fetch).not.toHaveBeenCalled();
      expect(persist.mock.calls.every(([k]) => k === COMMONS_KEY)).toBe(true);
      expect(document.activeElement).toBe(range);
    } finally {
      persist.mockRestore();
    }
  });

  it("a click on a card turns to it", () => {
    open();
    act(() => { card(2).click(); });
    expect(focusedId.value).toBe(TERM.id);
    expect(front()).toBe(TERM.id);
  });

  it("between cards the focus stays where it was, and says so", () => {
    open();
    const range = must(q<HTMLInputElement>(".cm-turn input"));
    // The arc stands Notes at -40°, Browser at 0° and Terminal at 40°; past Terminal's reach you face nothing.
    act(() => { range.value = "70"; range.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(commonsYaw.value).toBe(70);
    expect(checked()).toBeNull();
    expect(focusedId.value).toBe(NOTES.id);
    expect(front()).toBe(NOTES.id);
    expect(say()).toBe("Between cards. The focus stays on Notes until you face another card.");
    expect(range.getAttribute("aria-valuetext")).toBe("70°, between cards");
    act(() => { range.value = "3"; range.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(focusedId.value).toBe(BROWSER.id);
    expect(range.getAttribute("aria-valuetext")).toBe("3°, facing Browser");
    // Shift+Arrow turns a few degrees, still facing the same card.
    key(card(1), "ArrowRight", { shiftKey: true });
    expect(commonsYaw.value).toBe(8);
    expect(focusedId.value).toBe(BROWSER.id);
  });

  it("fine keyboard turns between cards keep DOM focus and Enter on the current pane's tab stop", () => {
    open();
    key(card(0), "End");
    const terminal = card(2);
    expect(document.activeElement).toBe(terminal);
    for (let step = 0; step < 5; step++) key(terminal, "ArrowRight", { shiftKey: true });
    expect(commonsYaw.value).toBe(65);
    expect(checked()).toBeNull();
    expect(front()).toBe(TERM.id);
    expect(cards().filter((candidate) => candidate.tabIndex === 0)).toEqual([terminal]);
    expect(document.activeElement).toBe(terminal);
    key(must(document.activeElement), "Enter");
    expect(checked()).toBe("Terminal");
    expect(front()).toBe(TERM.id);
  });

  it("a drag across the dial pulls the world round and settles on the nearest card", () => {
    open();
    const dial = must(q(".cm-dial"));
    vi.spyOn(dial, "getBoundingClientRect").mockReturnValue({ width: 1200, height: 84, left: 0, top: 0, right: 1200, bottom: 84, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    expect(commonsYaw.value).toBe(-40); // facing Notes
    pointer(dial, "pointerdown", 600);
    pointer(dial, "pointermove", 602); // a press that has not moved is not a drag
    expect(dial.hasAttribute("data-dragging")).toBe(false);
    pointer(dial, "pointermove", 500); // pulled left by 100 px of the arc's 240°: turned 20° right
    expect(commonsYaw.value).toBe(-20);
    expect(dial.hasAttribute("data-dragging")).toBe(true);
    pointer(dial, "pointermove", 420); // -4°: nearest is Browser at 0°
    pointer(dial, "pointerup", 420);
    expect(dial.hasAttribute("data-dragging")).toBe(false);
    expect(commonsYaw.value).toBe(0);
    expect(focusedId.value).toBe(BROWSER.id);
  });

  it("another arrangement keeps the focused pane in front, and the dial says who is behind you on a ring", () => {
    open();
    key(card(0), "ArrowRight");
    const ring = [...root.querySelectorAll<HTMLButtonElement>(".cm-seg-btn")].find((b) => b.textContent === "Ring");
    if (!ring) throw new Error("no Ring button");
    act(() => { ring.click(); });
    expect(commonsArrangement.value).toBe("ring");
    expect(ring.getAttribute("aria-pressed")).toBe("true");
    expect(checked()).toBe("Browser");
    expect(focusedId.value).toBe(BROWSER.id);
    expect(must(q(".cm")).getAttribute("data-arr")).toBe("ring");
    // Three cards round you: the other two stand 120° away, behind your shoulders.
    expect(cards().filter((c) => c.hasAttribute("data-behind")).map((c) => c.querySelector(".cm-card-app")?.textContent)).toEqual(["Notes", "Terminal"]);
    expect(card(0).textContent).toContain("behind you");
    // Ring goes round: Right from the last card is the first.
    key(card(1), "ArrowRight"); key(card(2), "ArrowRight");
    expect(focusedId.value).toBe(NOTES.id);
  });

  it("focus moved from elsewhere turns you to face that pane", () => {
    open();
    act(() => { focusedId.value = TERM.id; });
    expect(checked()).toBe("Terminal");
    expect(commonsYaw.value).toBe(40);
  });

  it("Escape goes back to the panes exactly as they were, with the pane you faced still focused", () => {
    const before = layout.value;
    open();
    key(card(0), "ArrowRight");
    key(window, "Escape");
    expect(commonsOpen.value).toBe(false);
    expect(q(".cm")).toBeNull();
    expect(layout.value).toBe(before);
    expect([...root.querySelectorAll<HTMLElement>(".panes > .pane")].map((p) => p.dataset.pane).sort()).toEqual([BROWSER.id, NOTES.id, TERM.id]);
    expect(root.querySelectorAll("[data-frame-slot]")).toHaveLength(3); // every pane has its frame's place back

    expect(focusedId.value).toBe(BROWSER.id);
    // "Back to the panes" does the same.
    open();
    act(() => { must(q<HTMLButtonElement>(".cm-btn.primary")).click(); });
    expect(q(".cm")).toBeNull();
    expect(layout.value).toBe(before);
  });

  it("with motion reduced the cards do not swing", () => {
    open();
    expect(must(q(".cm")).hasAttribute("data-still")).toBe(false);
    act(() => { closeCommons(); applyMotion("reduced"); });
    open();
    expect(must(q(".cm")).hasAttribute("data-still")).toBe(true);
  });

  it("shows who else is here only from what the shell knows: windows in this room, and the phone's cursor", () => {
    leaveRoom();
    const room = must(saveAsRoom({ name: "Offsite" }));
    layout.value = START; focusedId.value = NOTES.id;
    open();
    expect(must(q(".cm-place")).textContent).toBe("Offsite");
    expect(q(".cm-who")).toBeNull();
    peerWindows.value = [{ windowId: "w-main", title: "Mini", views: [], focusedAt: 1, main: true }, { windowId: "w-else", title: "Ferry", views: [], focusedAt: 2 }];
    localStorage.setItem(PRESENCE_KEY, JSON.stringify({ "w-main": { room: room.id, at: 1 }, "w-else": { room: "other", at: 2 } }));
    // Without Passing paper's record on, no window counts.
    act(() => { presenceTick.value++; });
    expect(q(".cm-who")).toBeNull();
    act(() => { labPaper.value = true; });
    expect(must(q(".cm-who")).getAttribute("title")).toBe("Also here: Main window.");
    expect(must(q(".cm-who")).textContent).toBe("Also here:Main window");
    act(() => { labRemoteHand.value = true; handCursor.value = { pad: "p", seq: 1, x: 0.5, y: 0.5, label: "Your phone · Pixel", at: Date.now() }; });
    expect(must(q(".cm-who")).getAttribute("title")).toBe("Also here: Main window and Your phone · Pixel.");
    expect([...root.querySelectorAll(".cm-chip")].map((c) => c.getAttribute("data-kind"))).toEqual(["window", "phone"]);
  });

  it("the lab going off takes the view down and leaves the panes alone", () => {
    open();
    act(() => { labCommons.value = false; });
    expect(commonsOpen.value).toBe(false);
    expect(q(".cm")).toBeNull();
    expect(root.querySelectorAll(".panes > .pane")).toHaveLength(3);
  });

  it("comes up with the keyboard on the card you face, so the arrow keys turn at once", () => {
    open();
    expect(document.activeElement).toBe(card(0));
    key(document.activeElement as HTMLElement, "ArrowRight");
    expect(focusedId.value).toBe(BROWSER.id);
  });

  it("Escape goes back from the Turn slider too, and a real field keeps its Escape", () => {
    open();
    const slider = must(q<HTMLInputElement>(".cm-turn input"));
    slider.focus();
    key(slider, "Escape");
    expect(commonsOpen.value).toBe(false);
    open();
    const field = document.createElement("input");
    must(q(".cm")).appendChild(field);
    key(field, "Escape");
    expect(commonsOpen.value).toBe(true);
    field.remove();
  });

  it("leaving the shell's own layout mode takes the view down for good: it does not come back by itself", () => {
    open();
    act(() => { layoutMode.value = "browser"; });
    expect(commonsOpen.value).toBe(false);
    act(() => { layoutMode.value = "shell"; });
    expect(commonsOpen.value).toBe(false);
    expect(q(".cm")).toBeNull();
  });

  it("when the focused pane has no card, coming in faces the nearest card and focuses it, so the line under the dial is true", () => {
    // Three panes, room for two columns: the third is not on screen, and it has the focus.
    const THIRD = { id: "i-third", appId: "dev.mini.notes", viewId: "main", slot: "pane" } as const;
    act(() => { layout.value = { mode: 2, items: [NOTES, BROWSER, THIRD] } as never; focusedId.value = THIRD.id; });
    open();
    expect(cards()).toHaveLength(2);
    expect(front()).not.toBeNull();
    expect(front()).not.toBe(THIRD.id);
    expect(focusedId.value).toBe(front());
    expect(say()).toContain("It is the focused pane");
  });

  it("does not open in a focused layout mode, and says nothing on screen while there are no panes", () => {
    layoutMode.value = "browser";
    open();
    expect(commonsOpen.value).toBe(false);
    layoutMode.value = "shell";
    act(() => { layout.value = { mode: 1, items: [] }; });
    open();
    expect(cards()).toHaveLength(0);
    expect(say()).toContain("Nothing is on screen yet");
  });
});

describe("Standing in the Commons: a split pair, kept per Room, its own key, pictures", () => {
  const arrange = (name: string) => act(() => { must([...root.querySelectorAll<HTMLButtonElement>(".cm-seg-btn")].find((b) => b.textContent === name), name).click(); });
  const reset = () => must([...root.querySelectorAll<HTMLButtonElement>(".cm-btn")].find((b) => b.textContent === "Reset"), "Reset");
  const stagePanes = () => [...root.querySelectorAll<HTMLElement>(".cm-stage .pane")].map((p) => p.dataset.pane);
  // The Room you are in is kept for the tab (sessionStorage): each test starts in none.
  beforeEach(() => { sessionStorage.clear(); act(() => { __resetRoomsForTests(""); }); });

  it("a split pair turns together as one card, and both its halves come in front of you, live", () => {
    act(() => { pair.value = { left: NOTES.id, right: BROWSER.id }; });
    open();
    expect(cards()).toHaveLength(2);
    expect(card(0).classList.contains("pair")).toBe(true);
    expect(card(0).querySelectorAll(".cm-half")).toHaveLength(2);
    expect(card(0).getAttribute("aria-label")).toBe("Notes and Browser, a split pair, in front of you");
    expect(card(1).getAttribute("aria-label")).toBe("Terminal, 40° to your right");
    expect(stagePanes()).toEqual([NOTES.id, BROWSER.id]);
    expect(root.querySelectorAll("[data-frame-slot]")).toHaveLength(2);
    expect(must(q(".cm-stage .cm-panes")).hasAttribute("data-pair")).toBe(true);
    expect(say()).toBe(`Facing Notes and Browser, a split pair that turns together. Notes is the focused pane: ${formatShortcut("Mod+K")} and anything that acts on the focused pane act on it.`);
    // A click in the other half moves the focus there; you still face the pair.
    const yaw = commonsYaw.value;
    act(() => { focusedId.value = BROWSER.id; });
    expect(commonsYaw.value).toBe(yaw);
    expect(card(0).getAttribute("aria-pressed")).toBe("true");
    expect(say()).toContain("Browser is the focused pane");
    expect(must(q(`.cm-stage .pane[data-pane="${BROWSER.id}"]`)).getAttribute("data-focus")).toBe("1");
    // Turning away and back: the pair turns as one, and the half that last had the focus has it again.
    key(card(0), "ArrowRight");
    expect(focusedId.value).toBe(TERM.id);
    expect(stagePanes()).toEqual([TERM.id]);
    key(card(1), "ArrowLeft");
    expect(focusedId.value).toBe(BROWSER.id);
    expect(stagePanes()).toEqual([NOTES.id, BROWSER.id]);
    // Going back puts the split exactly as it was.
    const before = layout.value;
    key(window, "Escape");
    expect(layout.value).toBe(before);
  });

  it("a pair shown as one pane is no diptych: only what is on screen stands", () => {
    // The pair with Notes filling the window and Browser right behind it (Pair's other shape).
    act(() => { layout.value = { mode: 1, items: [NOTES, BROWSER, TERM] } as never; focusedId.value = NOTES.id; pair.value = { left: NOTES.id, right: BROWSER.id }; });
    expect(pair.value).not.toBeNull();
    open();
    expect(cards().map((c) => c.getAttribute("aria-label"))).toEqual(["Notes, in front of you", "Terminal, 40° to your right"]);
    expect(root.querySelectorAll(".cm-card.pair")).toHaveLength(0);
  });

  it("keeps how the cards stand and where you face per Room on this device, and Reset forgets it", () => {
    leaveRoom();
    const offsite = must(saveAsRoom({ name: "Offsite" }));
    act(() => { layout.value = START; focusedId.value = NOTES.id; });
    expect(currentRoomId.value).toBe(offsite.id);
    open();
    expect(commonsArrangement.value).toBe("arc");
    arrange("Ring");
    key(card(0), "ArrowRight"); // Browser, straight ahead on the ring
    key(window, "Escape");
    expect(JSON.parse(localStorage.getItem(COMMONS_KEY) ?? "{}")[offsite.id]).toMatchObject({ arr: "ring", yaw: 0 });
    // Back in the same Room: it stands the same way, facing the same card, and nothing else moved.
    open();
    expect(commonsArrangement.value).toBe("ring");
    expect(commonsYaw.value).toBe(0);
    expect(focusedId.value).toBe(BROWSER.id);
    key(window, "Escape");
    // Out of any Room: nothing is kept for the screen, so an Arc facing the focused pane; a turn here is kept for the screen.
    act(() => { leaveRoom(); });
    open();
    expect(commonsArrangement.value).toBe("arc");
    expect(commonsYaw.value).toBe(0);
    key(card(1), "ArrowRight");
    expect(commonsKept.value.screen).toMatchObject({ arr: "arc", yaw: 40 });
    // Entering the Room while standing here: it stands as that Room was left.
    act(() => { enterRoom(offsite.id); });
    expect(currentRoomId.value).toBe(offsite.id);
    expect(commonsArrangement.value).toBe("ring");
    expect(must(q(".cm-place")).textContent).toBe("Offsite");
    // Reset: forgotten for this Room only, and standing as at first, still facing the focused pane.
    const screen = commonsKept.value.screen;
    expect(screen).toBeDefined();
    expect(must(COMMONS_PALETTE_COMMANDS.find((c) => c.name === COMMONS_RESET)).available()).toBe(true);
    act(() => { reset().click(); });
    expect(commonsArrangement.value).toBe("arc");
    expect(commonsKept.value[offsite.id]).toBeUndefined();
    expect(commonsKept.value.screen).toEqual(screen);
    expect(JSON.parse(localStorage.getItem(COMMONS_KEY) ?? "{}")[offsite.id]).toBeUndefined();
    expect(checked()).toBe(cards().find((c) => c.getAttribute("aria-pressed") === "true")?.querySelector(".cm-card-app")?.textContent ?? null);
    expect(must(COMMONS_PALETTE_COMMANDS.find((c) => c.name === COMMONS_RESET)).available()).toBe(false);
  });

  it("a kept turn never moves the focus as the view comes up, and another window's keeping is followed", () => {
    // Kept facing Terminal (another window wrote it), but Notes has the focus: you face Notes.
    localStorage.setItem(COMMONS_KEY, JSON.stringify({ screen: { arr: "wall", yaw: 14, at: 1 } }));
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: COMMONS_KEY })); });
    expect(commonsKept.value.screen).toEqual({ arr: "wall", yaw: 14, at: 1 });
    open();
    expect(commonsArrangement.value).toBe("wall");
    expect(commonsYaw.value).toBe(-14);
    expect(focusedId.value).toBe(NOTES.id);
    key(window, "Escape");
    // Kept between cards: the turn comes back and the focus stays where it is.
    localStorage.setItem(COMMONS_KEY, JSON.stringify({ screen: { arr: "arc", yaw: 70, at: 2 } }));
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: COMMONS_KEY })); });
    open();
    expect(commonsYaw.value).toBe(70);
    expect(focusedId.value).toBe(NOTES.id);
    expect(say()).toBe("Between cards. The focus stays on Notes until you face another card.");
  });

  it("reopens a remembered between-card angle with DOM focus on the current pane's tab stop", () => {
    open();
    key(card(0), "End");
    key(window, "Escape");
    localStorage.setItem(COMMONS_KEY, JSON.stringify({ screen: { arr: "arc", yaw: 70, at: 2 } }));
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: COMMONS_KEY })); });
    open();
    const terminal = card(2);
    expect(commonsYaw.value).toBe(70);
    expect(checked()).toBeNull();
    expect(front()).toBe(TERM.id);
    expect(cards().filter((candidate) => candidate.tabIndex === 0)).toEqual([terminal]);
    expect(document.activeElement).toBe(terminal);
  });

  it("has a key of its own, ⌘⇧H (Ctrl+Shift+H), shown in the palette; it goes in and out, and does nothing with the lab off", () => {
    const press = (o: Partial<KeyboardEvent>) => ({ code: "KeyH", metaKey: false, ctrlKey: false, altKey: false, shiftKey: true, repeat: false, isComposing: false, defaultPrevented: false, ...o });
    expect(isCommonsKey(press({ metaKey: true }), true)).toBe(true);
    expect(isCommonsKey(press({ ctrlKey: true }), false)).toBe(true);
    expect(isCommonsKey(press({ ctrlKey: true }), true)).toBe(false); // ⌃⇧H on a Mac is not it
    expect(isCommonsKey(press({ metaKey: true }), false)).toBe(false); // nor Super+Shift+H elsewhere
    expect(isCommonsKey(press({ metaKey: true, shiftKey: false }), true)).toBe(false); // ⌘H hides the app on a Mac
    expect(isCommonsKey(press({ metaKey: true, altKey: true }), true)).toBe(false);
    expect(isCommonsKey(press({ metaKey: true, repeat: true }), true)).toBe(false);
    expect(isCommonsKey(press({ metaKey: true, code: "KeyJ" }), true)).toBe(false);
    expect(must(COMMONS_PALETTE_COMMANDS.find((c) => c.name === COMMONS_OPEN)).shortcut).toBe(COMMONS_SHORTCUT);
    expect(COMMONS_SHORTCUT).toBe("Mod+Shift+H");
    const toggle = must(COMMONS_COMMANDS[COMMONS_TOGGLE]);
    act(() => { toggle(); });
    expect(commonsOpen.value).toBe(true);
    expect(q(".cm")).not.toBeNull();
    act(() => { toggle(); });
    expect(commonsOpen.value).toBe(false);
    labCommons.value = false;
    act(() => { toggle(); });
    expect(commonsOpen.value).toBe(false);
  });

  it("a card shows the picture Zoom out to the desk already took of its page; otherwise it is the named card", () => {
    labZoomOut.value = true;
    const SRC = "data:image/png;base64,iVBORw0KGgo=";
    // Browser stands in the second column and has a picture; the first column's picture is of an app that stood there before.
    deskPictures.value = {
      [`${SCREEN_ID}|c1`]: { src: SRC, at: 1, of: "dev.mini.browser/main" },
      [`${SCREEN_ID}|c0`]: { src: "data:image/png;base64,AAAA", at: 1, of: "dev.mini.reader/main" },
    };
    open();
    expect(card(1).querySelector<HTMLImageElement>("img.cm-card-pic")?.getAttribute("src")).toBe(SRC);
    expect(card(1).querySelector("img")?.getAttribute("alt")).toBe("");
    expect(card(0).querySelector("img")).toBeNull();
    expect(card(2).querySelector("img")).toBeNull();
    expect(card(1).getAttribute("aria-label")).toBe("Browser, 40° to your right");
    expect(must(q(".cm-legend")).textContent).toBe(COMMONS_LEGEND_PICTURES);
    // Presenting: no pictures, and the legend says the cards are names.
    act(() => { presenting.value = true; });
    expect(root.querySelectorAll(".cm-card img")).toHaveLength(0);
    expect(must(q(".cm-legend")).textContent).toContain("not pictures");
  });

  it("with no picture taken, nothing new is captured: the cards stay named cards", () => {
    labZoomOut.value = true;
    open();
    expect(root.querySelectorAll(".cm-card img")).toHaveLength(0);
    expect(deskPictures.value).toEqual({});
  });
});
