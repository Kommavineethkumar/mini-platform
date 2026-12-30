// @vitest-environment happy-dom
// Zoom out to the desk on screen (frame/ZoomDesk.tsx): nothing with the lab off; every room a card with the honest legend
// about pictures; a pane with no picture is a labelled card; a click zooms into a room; M and Enter move a pane with the
// keyboard; ⌘Z/Ctrl+Z undoes the move; dragging a pane onto another room moves it; Escape puts a picked-up pane down and
// then goes back in; pictures show for the room on screen and hide while Presenting.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { applyMotion } from "@mini/kit";
import { presenting } from "../state/audience";
import { labZoomOut } from "../state/labs";
import { columns, type ViewItem } from "../state/layout";
import { emptyHistory } from "../state/layoutHistory";
import { SAVE_DELAY, __resetRoomsForTests, currentRoomId, leaveRoom, roomsState, saveAsRoom } from "../state/roomsStore";
import { apps, layout, layoutHistory, toasts, winW } from "../state/store";
import { pictureKey } from "../state/zoomDesk";
import { __resetDeskForTests, deskCarry, deskOpen, deskPictures, moveDeskPane, openDesk } from "../state/zoomDeskStore";
import { DESK_HIDDEN, DESK_PICTURES, ZoomDeskMount } from "./ZoomDesk";

const v = (id: string, appId: string): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const apps0 = (id: string) => (roomsState.value.rooms.find((r) => r.id === id)!.layout.panes ?? []).map((p) => p.appId);
const settle = () => act(() => { vi.advanceTimersByTime(SAVE_DELAY + 100); });

let root: HTMLElement;
let ids: { write: string; run: string; read: string };
const card = (name: string) => [...root.querySelectorAll<HTMLElement>(".zd-card")].find((c) => c.querySelector(".zd-name")?.textContent === name)!;
const key = (el: Element, k: string, o: KeyboardEventInit = {}) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
/** A drag event as the browser sends it. Preact listens under "dragstart" where the element has `ondragstart`, and under
 *  "DragStart" where it does not (happy-dom), so both are sent. */
const drag = (el: Element, type: "DragStart" | "DragOver" | "Drop") => act(() => {
  for (const name of [type.toLowerCase(), type]) el.dispatchEvent(new Event(name, { bubbles: true, cancelable: true }));
});
const mount = () => act(() => { render(h(ZoomDeskMount, {}), root); });

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.useFakeTimers();
  applyMotion("reduced");
  root = document.createElement("div"); document.body.appendChild(root);
  localStorage.clear(); sessionStorage.clear();
  toasts.value = [];
  winW.value = 1400;
  apps.value = [app("agent", "Agent"), app("notes", "Notes"), app("term", "Terminal"), app("browser", "Browser")];
  layout.value = { mode: 1, items: [] };
  __resetRoomsForTests("");
  __resetDeskForTests();
  labZoomOut.value = true;
  layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes")] };
  const write = saveAsRoom({ name: "Write" })!.id;
  leaveRoom();
  layout.value = { mode: 1, items: [v("t", "term")] };
  const run = saveAsRoom({ name: "Run" })!.id;
  leaveRoom();
  layout.value = { mode: 1, items: [v("b", "browser")] };
  const read = saveAsRoom({ name: "Read" })!.id;
  vi.advanceTimersByTime(SAVE_DELAY + 100);
  layoutHistory.value = emptyHistory;
  ids = { write, run, read };
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  presenting.value = false;
  labZoomOut.value = false;
  __resetDeskForTests();
  __resetRoomsForTests("");
  apps.value = [];
  applyMotion("system");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the desk", () => {
  it("draws nothing with the lab off or the desk closed", () => {
    mount();
    expect(root.querySelector(".zd")).toBeNull();
    labZoomOut.value = false;
    act(() => { openDesk(); });
    mount();
    expect(root.querySelector(".zd")).toBeNull();
  });

  it("lays every room out as a card, marks the one on screen and says what its pictures are", () => {
    act(() => { openDesk(); });
    mount();
    const dlg = root.querySelector(".zd")!;
    expect(dlg.getAttribute("role")).toBe("dialog");
    expect([...root.querySelectorAll(".zd-name")].map((n) => n.textContent)).toEqual(["Read", "Run", "Write"]);
    expect(card("Read").hasAttribute("data-on")).toBe(true);
    expect(card("Read").querySelector(".zd-badge")?.textContent).toBe("On screen");
    expect(card("Write").getAttribute("aria-label")).toBe("Write, 2 panes: Agent; Notes");
    expect(root.querySelector(".zd-legend")?.textContent).toBe(DESK_PICTURES);
    // No picture: a labelled card with the app's name.
    expect([...card("Write").querySelectorAll(".zd-app")].map((n) => n.textContent)).toEqual(["Agent", "Notes"]);
    expect(document.activeElement).toBe(card("Read"));
  });

  it.each([true, false])("keeps keyboard focus on the desk with an empty screen (saved rooms: %s)", (saved) => {
    leaveRoom();
    layout.value = { mode: 1, items: [] };
    if (!saved) { localStorage.clear(); sessionStorage.clear(); __resetRoomsForTests(""); }
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    try {
      opener.focus();
      act(() => { openDesk(); });
      mount();
      expect(root.querySelector(".zd-card[data-on]")).toBeNull();
      expect(root.querySelectorAll(".zd-card")).toHaveLength(saved ? 3 : 0);
      const target = saved ? card("Read") : root.querySelector(".zd-btn.primary");
      if (!target) throw new Error("Expected a focus target on the desk");
      expect(document.activeElement === target).toBe(true);
      key(target, "Escape");
      expect(deskOpen.value).toBe(false);
      expect(document.activeElement === opener).toBe(true);
    } finally {
      opener.remove();
    }
  });

  it("zooms into a room on a click and goes back in on Escape", () => {
    act(() => { openDesk(); });
    mount();
    act(() => { card("Write").click(); });
    expect(currentRoomId.value).toBe(ids.write);
    expect(deskOpen.value).toBe(false);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["agent", "notes"]);
    act(() => { openDesk(); });
    mount();
    key(root.querySelector(".zd")!, "Escape");
    expect(deskOpen.value).toBe(false);
  });

  it.each([
    ["ignores the canceled animation", true],
    ["completes a new selection", false],
  ] as const)("pending room zoom after Escape and reopening: %s", (_case, deliverOldFinish) => {
    applyMotion("full");
    const selectAnimatedRoom = (name: string) => {
      const world = root.querySelector<HTMLElement>(".zd-world");
      if (!world) throw new Error("Expected a synthetic desk world");
      let canceled = false;
      const animation = { onfinish: null as (() => void) | null, cancel: () => { canceled = true; } };
      world.animate = () => animation as unknown as Animation;
      act(() => { card(name).click(); });
      expect(animation.onfinish).toBeTypeOf("function");
      expect(deskOpen.value).toBe(true);
      return () => { if (!canceled) animation.onfinish?.(); };
    };

    act(() => { openDesk(); });
    mount();
    const oldDesk = root.querySelector(".zd");
    if (!oldDesk) throw new Error("Expected a synthetic desk");
    const finishOld = selectAnimatedRoom("Write");
    key(oldDesk, "Escape");
    expect(deskOpen.value).toBe(false);
    expect(root.querySelector(".zd")).toBeNull();
    expect(currentRoomId.value).toBe(ids.read);

    act(() => { openDesk(); });
    expect(root.querySelector(".zd")).not.toBe(oldDesk);
    expect(card("Read").hasAttribute("data-on")).toBe(true);
    if (deliverOldFinish) {
      // Model completion arriving after the overlay that requested it went away.
      act(finishOld);
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["browser"]);
      expect(currentRoomId.value).toBe(ids.read);
      expect(deskOpen.value).toBe(true);
    }

    const finishCurrent = selectAnimatedRoom("Run");
    act(finishCurrent);
    expect(currentRoomId.value).toBe(ids.run);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["term"]);
    expect(deskOpen.value).toBe(false);
  });

  it("opens only the latest room chosen with the keyboard before the desk animation finishes", () => {
    applyMotion("full");
    act(() => { openDesk(); });
    mount();
    const world = root.querySelector<HTMLElement>(".zd-world");
    if (!world) throw new Error("Expected a synthetic desk world");
    const animations: Array<{ onfinish: (() => void) | null; cancel: () => void }> = [];
    world.animate = () => {
      const animation = { onfinish: null, cancel: vi.fn() };
      animations.push(animation);
      return animation as unknown as Animation;
    };

    key(card("Read"), "End");
    expect(document.activeElement === card("Write")).toBe(true);
    key(card("Write"), "Enter");
    const finishFirst = animations[0]?.onfinish;
    if (!finishFirst) throw new Error("Expected the first zoom animation");

    key(card("Write"), "ArrowLeft");
    expect(document.activeElement === card("Run")).toBe(true);
    key(card("Run"), "Enter");
    const finishCurrent = animations[1]?.onfinish;
    if (!finishCurrent) throw new Error("Expected the latest zoom animation");
    expect(animations).toHaveLength(2);
    expect(animations[0]?.cancel).toHaveBeenCalledOnce();

    act(finishFirst);
    expect(currentRoomId.value).toBe(ids.read);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["browser"]);
    expect(deskOpen.value).toBe(true);
    expect(document.activeElement === card("Run")).toBe(true);

    act(finishCurrent);
    expect(currentRoomId.value).toBe(ids.run);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["term"]);
    expect(deskOpen.value).toBe(false);
  });

  it("moves a pane with M and Enter, and ⌘Z puts it back", () => {
    act(() => { openDesk(); });
    mount();
    const notes = [...card("Write").querySelectorAll<HTMLElement>(".zd-pane")].find((p) => p.dataset.key === "c1")!;
    key(notes, "m");
    expect(deskCarry.value).toEqual({ from: ids.write, key: "c1" });
    expect(root.querySelector(".zd-help")?.textContent).toMatch(/press Enter to put the pane there/);
    // Escape puts it down first, without closing.
    key(root.querySelector(".zd")!, "Escape");
    expect(deskCarry.value).toBeNull();
    expect(deskOpen.value).toBe(true);
    key(notes, "M");
    key(card("Run"), "Enter");
    expect(apps0(ids.run)).toEqual(["term", "notes"]);
    expect(apps0(ids.write)).toEqual(["agent"]);
    expect(root.querySelector(".zd-bar")?.textContent).toMatch(/Undo move/);
    key(root.querySelector(".zd")!, "z", { ctrlKey: true });
    expect(apps0(ids.write)).toEqual(["agent", "notes"]);
    expect(apps0(ids.run)).toEqual(["term"]);
  });

  it.each(["Enter", " "] as const)("a held %j moves a pane once without entering its destination room", (activation) => {
    act(() => { openDesk(); });
    mount();
    const notes = card("Write").querySelector<HTMLButtonElement>('.zd-pane[data-key="c1"]');
    if (!notes) throw new Error("Missing Notes pane on the desk");
    notes.focus();
    key(notes, "m");
    expect(deskCarry.value).toEqual({ from: ids.write, key: "c1" });
    key(card("Read"), "ArrowRight");
    const run = card("Run");
    expect(document.activeElement).toBe(run);
    key(run, activation);
    expect(deskCarry.value).toBeNull();
    expect(apps0(ids.run)).toEqual(["term", "notes"]);
    expect(apps0(ids.write)).toEqual(["agent"]);

    key(run, activation, { repeat: true });
    expect(deskOpen.value).toBe(true);
    expect(currentRoomId.value).toBe(ids.read);
    expect(document.activeElement).toBe(run);
    expect(root.querySelector(".zd-bar")?.textContent).toMatch(/Undo move/);
    key(run, "z", { ctrlKey: true });
    expect(apps0(ids.run)).toEqual(["term"]);
    expect(apps0(ids.write)).toEqual(["agent", "notes"]);

    key(run, activation);
    expect(deskOpen.value).toBe(false);
    expect(currentRoomId.value).toBe(ids.run);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["term"]);
  });

  it("held Escape safely puts down a pane; a new Escape leaves the desk", () => {
    act(() => { openDesk(); });
    mount();
    const notes = card("Write").querySelector<HTMLButtonElement>('.zd-pane[data-key="c1"]');
    if (!notes) throw new Error("Missing Notes pane on the desk");
    key(notes, "m");
    const read = card("Read");
    expect(document.activeElement).toBe(read);
    key(read, "Escape");
    expect(deskCarry.value).toBeNull();
    key(read, "Escape", { repeat: true });
    expect(deskOpen.value).toBe(true);
    expect(document.activeElement).toBe(read);
    expect(apps0(ids.write)).toEqual(["agent", "notes"]);
    expect(currentRoomId.value).toBe(ids.read);

    key(read, "Escape");
    expect(deskOpen.value).toBe(false);
    expect(currentRoomId.value).toBe(ids.read);
  });

  it("moves a pane dragged onto another room, and the room on screen follows", () => {
    act(() => { openDesk(); });
    mount();
    const agent = [...card("Write").querySelectorAll<HTMLElement>(".zd-pane")].find((p) => p.dataset.key === "c0")!;
    drag(agent, "DragStart");
    const target = card("Read");
    drag(target, "DragOver");
    expect(target.classList.contains("over")).toBe(true);
    drag(target, "Drop");
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["browser", "agent"]);
    expect(apps0(ids.write)).toEqual(["notes"]);
    expect(toasts.value.at(-1)?.text).toBe("Moved Agent to Read.");
    // A drag onto the room it came from does nothing.
    drag(agent, "DragStart");
    const write = card("Write");
    drag(write, "DragOver");
    expect(write.classList.contains("over")).toBe(false);
  });

  it("keeps the keyboard when the button pressed goes with its own press: Escape still leaves after Undo move", () => {
    act(() => { openDesk(); });
    mount();
    act(() => { moveDeskPane(ids.write, "c1", ids.run); });
    const undo = [...root.querySelectorAll<HTMLButtonElement>(".zd-bar .zd-btn")].find((b) => b.textContent === "Undo move");
    undo?.focus();
    act(() => { undo?.click(); });
    expect(root.contains(document.activeElement)).toBe(true);
    key(document.activeElement ?? document.body, "Escape");
    expect(deskOpen.value).toBe(false);
  });

  it("moves between rooms with the arrows", () => {
    act(() => { openDesk(); });
    mount();
    key(card("Read"), "ArrowRight");
    expect(document.activeElement).toBe(card("Run"));
    key(card("Run"), "End");
    expect(document.activeElement).toBe(card("Write"));
    key(card("Write"), "Home");
    expect(document.activeElement).toBe(card("Read"));
  });

  it("shows the room on screen's pictures, another room's with its age, and none while Presenting", async () => {
    deskPictures.value = { [pictureKey(ids.read, "c0")]: { src: "data:image/png;base64,AAAA", at: Date.now(), of: "browser/main" }, [pictureKey(ids.write, "c1")]: { src: "data:image/png;base64,BBBB", at: Date.now() - 5 * 60_000, of: "notes/main" } };
    act(() => { openDesk(); });
    mount();
    expect(card("Read").querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,AAAA");
    expect(card("Read").querySelector(".zd-age")).toBeNull();
    expect(card("Write").querySelector(".zd-age")?.textContent).toBe("a picture from 5 minutes ago");
    act(() => { presenting.value = true; });
    expect(root.querySelector("img")).toBeNull();
    expect(root.querySelector(".zd-legend")?.textContent).toBe(DESK_HIDDEN);
    await settle();
  });
});
