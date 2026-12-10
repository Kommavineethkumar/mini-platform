// @vitest-environment happy-dom
// Standing in the Commons on screen (frame/Commons.tsx, drawn by Panes): nothing with the lab off; the panes on screen stand
// on the dial and the focused one is in front, live (its frame slot is there, not a picture); turning with the keys, a click,
// the slider or a drag moves the shell's focus; between cards the focus stays; the arrangement keeps the focused pane in
// front; Escape puts the panes back exactly as they were; reduced motion is a jump; who else is here comes only from what the
// shell knows; the lab going off takes the view down.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { applyMotion } from "@mini/kit";
import { Panes } from "./Panes";
import { COMMONS_COMMANDS, COMMONS_OPEN, COMMONS_PALETTE_COMMANDS } from "./commonsCommands";
import { labCommons, labPaper, labRemoteHand } from "../state/labs";
import { layoutMode } from "../state/layoutModeModel";
import { __resetCommonsForTests, closeCommons, commonsArrangement, commonsOpen, commonsYaw, openCommons, presenceTick } from "../state/commonsStore";
import { PRESENCE_KEY } from "../state/paperRoomsStore";
import { handCursor } from "../state/remoteHandStore";
import { __resetRoomsForTests, leaveRoom, saveAsRoom } from "../state/roomsStore";
import { apps, focusedId, layout, peerWindows, winW } from "../state/store";
import type { ShellLayout } from "../state/layout";
import { must } from "../testSupport";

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
