// @vitest-environment happy-dom
// Pane and room swipes that start over an app's frame (frame/frameSwipes.ts): the shell tells frames to watch only while the
// shell at phone widths (labs.phoneshell) or Rooms on a tablet (labs.tabletrooms) is on at its widths (`shell.swipes`), and a
// frame's `shell.swipe {dir}` does what the same swipe on the shell's own surfaces does, only from a pane on screen. The real
// shell bridge, and a real SDK frame at the end.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMini } from "@mini/sdk";
import type { ViewItem } from "../state/layout";
import { labPhoneShell, labTabletRooms } from "../state/labs";
import { __resetRoomsForTests, currentRoomId, saveAsRoom } from "../state/roomsStore";
import { apps, coarsePointer, dragging, focusedId, layout, phoneMode, tabletMode, winH, winW } from "../state/store";
import { closeRoomsSheet, openRoomsSheet, swipeRooms, wireTabletRooms } from "../state/tabletRoomsStore";
import { fanOpen, phoneHome, wirePhoneShell } from "../state/phoneShellStore";
import { markReady, post, registerFrame } from "./bridge";
import { FRAME_SWIPE_GAP_MS, runFrameSwipe, swipeFromHere, swipesWatched, wireFrameSwipes } from "./frameSwipes";
import { clearStep, stepDir } from "../state/stepMotion";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const HOST = "http://127.0.0.1:7410";
const tick = () => new Promise((r) => setTimeout(r, 0));
const regs: { unregister(): void }[] = [];
const v = (id: string, appId: string, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
const THREE = { mode: 3 as const, items: [v("b", "browser"), v("n", "notes"), v("t", "term")] };
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, actions: [], views: [{ id: "main", title: name, slots: ["pane", "dock"] }] } }) as never;

function sizeWindow(width: number, height = 820) {
  const hd = (window as unknown as { happyDOM?: { setInnerWidth?: (w: number) => void; setInnerHeight?: (h: number) => void } }).happyDOM;
  if (hd?.setInnerWidth) { hd.setInnerWidth(width); hd.setInnerHeight?.(height); }
  else Object.defineProperties(window, { innerWidth: { configurable: true, value: width }, innerHeight: { configurable: true, value: height } });
  winW.value = window.innerWidth;
  winH.value = window.innerHeight;
}

/** A frame of layout item `itemId`, recording what the shell tells it, and saying swipes as its SDK runtime would. */
function frame(itemId: string, appId = "notes") {
  const got: Record<string, unknown>[] = [];
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: () => {} });
  regs.push(r);
  markReady(r.ctx);
  return {
    ctx: r.ctx,
    told: () => got.filter((m) => m.type === "shell.swipes").map((m) => m.watch),
    swipe: (dir: unknown) => { window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "shell.swipe", dir }, source: win as unknown as MessageEventSource, origin: "null" })); },
  };
}

let clock = 1_000_000;
let unwire: (() => void)[] = [];
beforeEach(() => {
  labPhoneShell.value = false;
  labTabletRooms.value = false;
  coarsePointer.value = false;
  apps.value = [app("browser", "Browser"), app("notes", "Notes"), app("term", "Terminal")];
  layout.value = THREE;
  focusedId.value = "b";
  __resetRoomsForTests("");
  sizeWindow(390);
  // A person's swipes, well apart: each message is a new second.
  vi.spyOn(Date, "now").mockImplementation(() => (clock += 1000));
  unwire = [wirePhoneShell(window), wireTabletRooms(window), wireFrameSwipes()];
});
afterEach(() => {
  regs.splice(0).forEach((r) => { r.unregister(); });
  unwire.splice(0).forEach((u) => { u(); });
  labPhoneShell.value = false;
  labTabletRooms.value = false;
  fanOpen.value = false;
  dragging.value = null;
  closeRoomsSheet();
  __resetRoomsForTests("");
  layout.value = { mode: 1, items: [] };
  apps.value = [];
  vi.restoreAllMocks();
});

describe("which frames are told to watch", () => {
  it("none while both labs are off, at any width", () => {
    const b = frame("b");
    for (const w of [390, 800, 1366]) sizeWindow(w);
    expect(swipesWatched.value).toBe(false);
    expect(b.told()).toEqual([]);
  });

  it("every ready frame while the phone shell is on at a phone width, and again when it goes", () => {
    const b = frame("b");
    const n = frame("n");
    labPhoneShell.value = true;
    expect(phoneMode.value).toBe(true);
    expect(b.told()).toEqual([true]);
    expect(n.told()).toEqual([true]);
    sizeWindow(800); // wider than a phone: the mode goes
    expect(b.told()).toEqual([true, false]);
    sizeWindow(390);
    expect(b.told()).toEqual([true, false, true]);
    labPhoneShell.value = false;
    expect(b.told()).toEqual([true, false, true, false]);
  });

  it("every ready frame while Rooms on a tablet is on at a tablet width", () => {
    const b = frame("b");
    sizeWindow(800);
    labTabletRooms.value = true;
    expect(tabletMode.value).toBe(true);
    expect(b.told()).toEqual([true]);
    sizeWindow(1366);
    expect(b.told()).toEqual([true, false]);
  });

  it("a new document hears it right behind its init, only while a mode is on", () => {
    expect(frame("b").told()).toEqual([]);
    labPhoneShell.value = true;
    const late = frame("n");
    expect(late.told()).toEqual([true]);
    markReady(late.ctx); // a reload: the new document hears again
    expect(late.told()).toEqual([true, true]);
  });
});

describe("a swipe from a frame, at a phone width", () => {
  beforeEach(() => { labPhoneShell.value = true; phoneHome.value = false; });

  it("steps from the pane in front, as the same swipe on the shell's own surfaces does", () => {
    const b = frame("b");
    b.swipe("next");
    expect(focusedId.value).toBe("n");
    const n = frame("n");
    n.swipe("prev");
    expect(focusedId.value).toBe("b");
  });

  it("is ignored from a pane not in front, a frame of another kind of place, or with a bad direction", () => {
    frame("t").swipe("next");
    frame("sidebar-panel-1").swipe("next");
    frame("b").swipe("left");
    frame("b").swipe({ dir: "next" });
    expect(focusedId.value).toBe("b");
    expect(swipeFromHere("b")).toBe(true);
    expect(swipeFromHere("t")).toBe(false);
  });

  it("does nothing while the fan or the home screen is up", () => {
    const b = frame("b");
    fanOpen.value = true;
    b.swipe("next");
    expect(focusedId.value).toBe("b");
    fanOpen.value = false;
    phoneHome.value = true;
    b.swipe("next");
    expect(focusedId.value).toBe("b");
  });

  it("takes one swipe at a time: a frame that says more than a person can is not listened to", () => {
    expect(runFrameSwipe("b", "next", 5000)).toBe(true);
    expect(focusedId.value).toBe("n");
    expect(runFrameSwipe("n", "next", 5000 + FRAME_SWIPE_GAP_MS - 1)).toBe(false);
    expect(focusedId.value).toBe("n");
    expect(runFrameSwipe("n", "next", 5000 + FRAME_SWIPE_GAP_MS)).toBe(true);
    expect(focusedId.value).toBe("t");
  });

  it("tells the pane it brings on screen which side to come in from, and nothing when it could not step", () => {
    // One moment for the whole swipe, so the note is read as the next render would.
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    expect(runFrameSwipe("b", "next", clock)).toBe(true);
    expect(stepDir(clock)).toBe("next");
    clearStep();
    expect(runFrameSwipe("n", "prev", clock + FRAME_SWIPE_GAP_MS)).toBe(true);
    expect(stepDir(clock)).toBe("prev");
    // At the first pane there is nowhere to go back to: nothing slides.
    expect(runFrameSwipe("b", "prev", clock + 2 * FRAME_SWIPE_GAP_MS)).toBe(false);
    expect(stepDir(clock)).toBeNull();
  });

  it("is ignored once the mode is off, even from a frame told to watch before", () => {
    const b = frame("b");
    labPhoneShell.value = false;
    b.swipe("next");
    expect(focusedId.value).toBe("b");
  });
});

describe("a swipe from a frame, at a tablet width", () => {
  beforeEach(() => { sizeWindow(800); labTabletRooms.value = true; });

  it("moves to the next or previous room from a pane side by side, not from the slide-over or under the Rooms sheet", () => {
    layout.value = { mode: 2, items: [v("b", "browser"), v("n", "notes")] };
    const a = saveAsRoom({ name: "A" });
    layout.value = THREE;
    const bRoom = saveAsRoom({ name: "B" });
    if (!a || !bRoom) throw new Error("rooms not saved");
    expect(currentRoomId.value).toBe(bRoom.id);
    // The third column waits as the slide-over: it keeps its touches.
    frame("t").swipe("next");
    expect(currentRoomId.value).toBe(bRoom.id);
    openRoomsSheet();
    frame("b").swipe("next");
    expect(currentRoomId.value).toBe(bRoom.id);
    closeRoomsSheet();
    dragging.value = "n";
    frame("b").swipe("next");
    expect(currentRoomId.value).toBe(bRoom.id);
    dragging.value = null;
    frame("n").swipe("next");
    expect(currentRoomId.value).toBe(a.id);
  });
});

describe("a room swipe, at a tablet width", () => {
  beforeEach(() => { sizeWindow(800); labTabletRooms.value = true; });
  it("tells the next room's panes which side to come in from; a switch already under way slides nothing", () => {
    layout.value = { mode: 2, items: [v("b", "browser"), v("n", "notes")] };
    const a = saveAsRoom({ name: "A" });
    layout.value = THREE;
    saveAsRoom({ name: "B" });
    if (!a) throw new Error("rooms not saved");
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    expect(swipeRooms("next")).toBe(true);
    expect(currentRoomId.value).toBe(a.id);
    expect(stepDir(clock)).toBe("next");
    // Rooms takes one switch at a time (roomsStore.ts `enterRoom`): a second swipe right away changes nothing and slides nothing.
    expect(swipeRooms("prev")).toBe(false);
    expect(stepDir(clock)).toBeNull();
  });
});

describe("with a real SDK frame", () => {
  it("a two-finger swipe over the app steps the pane only while the phone shell is on", async () => {
    const appListeners = new Set<(d: unknown, fromParent: boolean) => void>();
    const win = { postMessage: (m: unknown) => { queueMicrotask(() => appListeners.forEach((cb) => { cb(m, true); })); } } as unknown as Window;
    const init = { hostUrl: HOST, token: "tok_0123456789abcdef", app: { id: "notes", version: "1.0.0" }, view: { id: "main", instance: "i1", slot: "pane" }, context: { workspace: "local:ws" }, settings: {}, theme: "light" };
    const r = registerFrame({
      itemId: "b", appId: "browser", win, hostOrigin: HOST,
      handler: (msg) => { if (msg.type === "hello") { post(r.ctx, { type: "init", ...init }); markReady(r.ctx); } },
    });
    regs.push(r);
    const mini = createMini({
      bridge: {
        parent: { postMessage: (m) => { window.dispatchEvent(new MessageEvent("message", { data: m, source: win as unknown as MessageEventSource, origin: "null" })); } },
        isTop: false,
        listen: (cb) => { appListeners.add(cb); return () => { appListeners.delete(cb); }; },
      },
      fetch: async () => new Response("{}"),
      // This test's document, with its window named as an app frame's document names its own.
      document: new Proxy(document, { get: (t, k) => { if (k === "defaultView") return window; const v = Reflect.get(t, k, t); return typeof v === "function" ? v.bind(t) : v; } }),
      root: { classList: { toggle: () => {} }, style: { setProperty: () => {}, removeProperty: () => {} }, setAttribute: () => {}, removeAttribute: () => {} } as never,
    });
    await mini.ready();
    // Fingers on the app's page, as the person moves them (a script's touches are never followed).
    const touch = (type: string, id: number, x: number, y: number) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, "isTrusted", { get: () => true });
      Object.defineProperty(e, "changedTouches", { get: () => [{ identifier: id, clientX: x, clientY: y }] });
      document.body.dispatchEvent(e);
    };
    const swipe = () => { touch("touchstart", 1, 300, 300); touch("touchstart", 2, 330, 360); touch("touchmove", 1, 220, 302); touch("touchend", 1, 150, 305); touch("touchend", 2, 180, 364); };
    swipe(); // both labs off: the touches are the app's, and nothing is said
    await tick(); await tick();
    expect(focusedId.value).toBe("b");
    labPhoneShell.value = true;
    phoneHome.value = false;
    await tick(); await tick();
    swipe();
    await tick(); await tick();
    expect(focusedId.value).toBe("n");
    // The app took this one (its own horizontal carousel): left alone.
    focusedId.value = "b";
    const take = (e: Event) => { e.preventDefault(); };
    document.body.addEventListener("touchmove", take);
    swipe();
    document.body.removeEventListener("touchmove", take);
    await tick(); await tick();
    expect(focusedId.value).toBe("b");
    labPhoneShell.value = false;
    await tick(); await tick();
    swipe();
    await tick(); await tick();
    expect(focusedId.value).toBe("b");
  });
});
