// @vitest-environment happy-dom
// Passing paper with the lab off (state/paperRoomsStore.ts): nothing of it runs. A lend this window shows only because of the
// record leaves the screen and its room when the switch goes off, the record stays as it was, and when the switch comes back the
// lend shows again with its band and lock. A window that learns of the switch through settings sync has no toggle of its own, so
// every test here flips the signal and nothing else.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { columns, type ViewItem } from "./layout";
import { SAVE_DELAY, __resetRoomsForTests, currentRoomId, enterRoom, leaveRoom, roomsState, saveAsRoom } from "./roomsStore";
import { apps, layout, peerWindows, toasts, winW } from "./store";
import { PAPER_KEY, askPending, crossedOpen, paper, passDialogFor, resetPaperForTest } from "./passingPaper";
import {
  LIVE_KEY, PRESENCE_KEY, __resetPaperRoomsForTests, askBackHere, askedHere, borrowed, callOffHere, giveBackHere, keepHere, lendToWindow, lentOut, passProblem, passToRoom, passToWindow, reconcilePaper,
} from "./paperRoomsStore";
import { lockedPanes } from "./paneLocks";
import { labPaper } from "./labSignals";

const v = (id: string, appId = id, extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...extra });
const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
/** The value, or a failed test: in place of a non-null assertion. */
function must<T>(x: T | null | undefined): T { if (x === null || x === undefined) throw new Error("missing"); return x; }
const onScreen = () => columns(layout.value).map((c) => c.appId);
const notesItem = () => must(layout.value.items.find((i) => i.appId === "notes"));
const room = (id: string) => must(roomsState.value.rooms.find((r) => r.id === id));
const savedApps = (id: string) => (room(id).layout.panes ?? []).map((p) => p.appId);
const settle = () => vi.advanceTimersByTime(SAVE_DELAY + 100);
const beWindow = (id: string) => { (window as { __MINI__?: unknown }).__MINI__ = { windowId: id }; };
/** The switch, as settings sync flips it: the signal, then the moment the store takes to notice. */
const turnOff = () => { labPaper.value = false; vi.advanceTimersByTime(1); };
const turnOn = () => { labPaper.value = true; vi.advanceTimersByTime(1); };
const record = () => localStorage.getItem(PAPER_KEY);
/** Writes to the three keys the lab owns, since the spy was made. */
const labWrites = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter(([k]) => k === PAPER_KEY || k === LIVE_KEY || k === PRESENCE_KEY).map(([k]) => k);
const lend = (input: Parameters<typeof passToRoom>[0]) => { const r = passToRoom(input); if (!r.ok) throw new Error(r.message); return r.pass; };

let research = "", birch = "";
beforeEach(() => {
  vi.useFakeTimers();
  labPaper.value = true;
  localStorage.clear(); sessionStorage.clear();
  toasts.value = [];
  winW.value = 1400;
  apps.value = [app("agent", "Agent"), app("notes", "Notes"), app("term", "Terminal")];
  layout.value = { mode: 1, items: [] };
  __resetRoomsForTests("");
  resetPaperForTest();
  __resetPaperRoomsForTests();
  // Two rooms: Research (Agent + Notes) and Client Birch (Terminal); the window is in Research.
  layout.value = { mode: 2, items: [v("a", "agent"), v("n", "notes", { params: { note: "venues" } })] };
  research = must(saveAsRoom({ name: "Research" })).id;
  leaveRoom();
  layout.value = { mode: 1, items: [v("t", "term")] };
  birch = must(saveAsRoom({ name: "Client Birch" })).id;
  settle();
  enterRoom(research);
  settle();
});
afterEach(() => {
  vi.restoreAllMocks();
  delete (window as { __MINI__?: unknown }).__MINI__;
  peerWindows.value = [];
  __resetPaperRoomsForTests();
  resetPaperForTest();
  __resetRoomsForTests("");
  apps.value = [];
  labPaper.value = false;
  vi.useRealTimers();
});

describe("the lab goes off in the owner's window", () => {
  it("takes the strip away, leaves the pane, and writes nothing more even when the pane's view changes", () => {
    const pass = lend({ itemId: notesItem().id, title: "Notes: Venues", mode: "lend", roomId: birch });
    reconcilePaper();
    const owned = notesItem().id;
    expect(lentOut.value.get(owned)).toBe(pass.id);
    expect(JSON.parse(localStorage.getItem(LIVE_KEY) ?? "{}")[pass.id]).toMatchObject({ params: { note: "venues" } });
    const before = record();

    turnOff();
    expect(lentOut.value.size).toBe(0);
    expect(onScreen()).toEqual(["agent", "notes"]); // the owner's own pane was never moved by a lend
    expect(record()).toBe(before);

    const writes = vi.spyOn(Storage.prototype, "setItem");
    layout.value = { ...layout.value, items: layout.value.items.map((i) => (i.appId === "notes" ? { ...i, params: { note: "hotels" } } : i)) };
    vi.advanceTimersByTime(SAVE_DELAY + 100);
    window.dispatchEvent(new StorageEvent("storage", { key: LIVE_KEY }));
    vi.advanceTimersByTime(100);
    expect(labWrites(writes)).toEqual([]);
    expect(lentOut.value.size).toBe(0);
    expect(record()).toBe(before);
  });
});

describe("the lab goes off in the holder's window", () => {
  it("room to room: the borrowed pane leaves the screen and the room, the lock goes, the record is the same bytes, and it comes back with the switch", () => {
    const pass = lend({ itemId: notesItem().id, title: "Notes: Venues", mode: "lend", roomId: birch });
    enterRoom(birch);
    settle();
    reconcilePaper();
    expect(onScreen()).toEqual(["term", "notes"]);
    expect(borrowed.value.get(notesItem().id)).toBe(pass.id);
    expect(lockedPanes.value.has(notesItem().id)).toBe(true);
    const before = record();

    turnOff();
    expect(onScreen()).toEqual(["term"]);
    expect(savedApps(birch)).toEqual(["term"]);
    expect(room(birch).layout.mode).toBe(1);
    expect(borrowed.value.size).toBe(0);
    expect(lockedPanes.value.size).toBe(0);
    expect(record()).toBe(before);
    expect(must(paper.value.passes[0]).place).not.toHaveProperty("cleared");

    // The room stays as the person left it while the lab is off, however long.
    vi.advanceTimersByTime(SAVE_DELAY + 100);
    expect(onScreen()).toEqual(["term"]);
    expect(savedApps(birch)).toEqual(["term"]);

    turnOn();
    settle();
    expect(onScreen()).toEqual(["term", "notes"]);
    expect(savedApps(birch)).toEqual(["term", "notes"]);
    expect(borrowed.value.get(notesItem().id)).toBe(pass.id);
    expect(lockedPanes.value.has(notesItem().id)).toBe(true);
    expect(notesItem().params).toEqual({ note: "venues" });
    expect(record()).toBe(before);
  });

  it("window to window: the borrowed pane leaves, the lock goes, the record is the same bytes, and it comes back", () => {
    peerWindows.value = [{ windowId: "win_2", title: "Notes", views: [], focusedAt: 0 }];
    localStorage.setItem(PRESENCE_KEY, JSON.stringify({ win_2: { room: null, at: Date.now() } }));
    const r = lendToWindow({ itemId: notesItem().id, title: "Notes: Venues", windowId: "win_2" });
    if (!r.ok) throw new Error(r.message);
    // Now this is the other window: in no room, showing Terminal.
    beWindow("win_2");
    leaveRoom();
    layout.value = { mode: 1, items: [v("t", "term")] };
    __resetPaperRoomsForTests();
    reconcilePaper();
    expect(onScreen()).toEqual(["term", "notes"]);
    expect(borrowed.value.get(notesItem().id)).toBe(r.pass.id);
    expect(lockedPanes.value.has(notesItem().id)).toBe(true);
    const before = record();

    turnOff();
    expect(onScreen()).toEqual(["term"]);
    expect(borrowed.value.size).toBe(0);
    expect(lockedPanes.value.size).toBe(0);
    expect(record()).toBe(before);

    turnOn();
    expect(onScreen()).toEqual(["term", "notes"]);
    expect(borrowed.value.get(notesItem().id)).toBe(r.pass.id);
    expect(lockedPanes.value.has(notesItem().id)).toBe(true);
    expect(record()).toBe(before);
  });

  it("a storage event for the owner's view does nothing while the lab is off", () => {
    peerWindows.value = [{ windowId: "win_2", title: "Notes", views: [], focusedAt: 0 }];
    localStorage.setItem(PRESENCE_KEY, JSON.stringify({ win_2: { room: null, at: Date.now() } }));
    const r = lendToWindow({ itemId: notesItem().id, title: "Notes: Venues", windowId: "win_2" });
    if (!r.ok) throw new Error(r.message);
    turnOff();
    // The other window, loaded with the lab off.
    beWindow("win_2");
    leaveRoom();
    layout.value = { mode: 1, items: [v("t", "term")] };
    __resetPaperRoomsForTests();
    const before = record();
    const writes = vi.spyOn(Storage.prototype, "setItem");
    localStorage.setItem(LIVE_KEY, JSON.stringify({ [r.pass.id]: { params: { note: "hotels" }, at: Date.now() + 10_000 } }));
    window.dispatchEvent(new StorageEvent("storage", { key: LIVE_KEY }));
    vi.advanceTimersByTime(100);
    expect(onScreen()).toEqual(["term"]);
    expect(borrowed.value.size).toBe(0);
    expect(labWrites(writes)).toEqual([]);
    expect(record()).toBe(before);
  });
});

describe("a lend with an end time while the lab is off", () => {
  it("is not ended while off, and ends when the switch comes back", () => {
    const pass = lend({ itemId: notesItem().id, title: "Notes", mode: "lend", roomId: birch, until: Date.now() + 60_000 });
    enterRoom(birch);
    settle();
    reconcilePaper();
    expect(onScreen()).toEqual(["term", "notes"]);
    turnOff();
    const before = record();
    const writes = vi.spyOn(Storage.prototype, "setItem");
    vi.advanceTimersByTime(120_000);
    expect(labWrites(writes)).toEqual([]);
    expect(record()).toBe(before);
    expect(paper.value.log[0]?.ended).toBeUndefined();
    expect(must(paper.value.passes[0]).id).toBe(pass.id);

    turnOn();
    settle();
    expect(onScreen()).toEqual(["term"]);
    expect(savedApps(birch)).toEqual(["term"]);
    expect(paper.value.log[0]).toMatchObject({ ended: "expired" });
    expect(borrowed.value.size).toBe(0);
  });
});

describe("a give while the lab goes off", () => {
  it("its Undo, pressed while off, says so and changes nothing", () => {
    lend({ itemId: notesItem().id, title: "Notes: Venues", mode: "give", roomId: birch });
    expect(onScreen()).toEqual(["agent"]);
    const t = must(toasts.value.find((x) => x.text === "Gave Notes: Venues to Client Birch."));
    turnOff();
    const before = record();
    must(t.onAction)();
    expect(must(toasts.value.at(-1)).text).toBe("“Lend or copy a pane” is off.");
    expect(onScreen()).toEqual(["agent"]);
    expect(savedApps(birch)).toEqual(["term", "notes"]);
    expect(record()).toBe(before);
  });

  it("that landed in a room stays there as an ordinary pane through off and on", () => {
    lend({ itemId: notesItem().id, title: "Notes: Venues", mode: "give", roomId: birch });
    enterRoom(birch);
    settle();
    reconcilePaper();
    expect(onScreen()).toEqual(["term", "notes"]);
    const before = record();
    turnOff();
    expect(onScreen()).toEqual(["term", "notes"]);
    expect(savedApps(birch)).toEqual(["term", "notes"]);
    expect(askedHere.value.size).toBe(0);
    turnOn();
    settle();
    expect(onScreen()).toEqual(["term", "notes"]);
    expect(savedApps(birch)).toEqual(["term", "notes"]);
    expect(record()).toBe(before);
  });

  it("to a window that had not opened it stays with the giver, and lands only once the lab is on", () => {
    peerWindows.value = [{ windowId: "win_2", title: "Notes", views: [], focusedAt: 0 }];
    localStorage.setItem(PRESENCE_KEY, JSON.stringify({ win_2: { room: null, at: Date.now() } }));
    const r = passToWindow({ itemId: notesItem().id, title: "Notes: Venues", windowId: "win_2", mode: "give" });
    if (!r.ok) throw new Error(r.message);
    expect(onScreen()).toEqual(["agent", "notes"]); // not left yet
    turnOff();
    const before = record();

    // The other window is loaded with the lab off and would open it.
    beWindow("win_2");
    leaveRoom();
    layout.value = { mode: 1, items: [v("t", "term")] };
    __resetPaperRoomsForTests();
    reconcilePaper();
    window.dispatchEvent(new StorageEvent("storage", { key: PAPER_KEY }));
    vi.advanceTimersByTime(100);
    expect(onScreen()).toEqual(["term"]);
    expect(record()).toBe(before);
    expect(must(paper.value.passes[0]).window?.landedAt).toBeUndefined();

    turnOn();
    expect(onScreen()).toEqual(["term", "notes"]);
    expect(must(paper.value.passes[0]).window?.landedAt).toBeTypeOf("number");
  });
});

describe("off, on, off, on", () => {
  it("shows the lend again once each time and never twice", () => {
    const pass = lend({ itemId: notesItem().id, title: "Notes: Venues", mode: "lend", roomId: birch });
    enterRoom(birch);
    settle();
    reconcilePaper();
    const before = record();
    for (let i = 0; i < 2; i++) {
      turnOff();
      settle();
      expect(onScreen()).toEqual(["term"]);
      expect(savedApps(birch)).toEqual(["term"]);
      expect(borrowed.value.size).toBe(0);
      turnOn();
      settle();
      expect(onScreen()).toEqual(["term", "notes"]);
      expect(savedApps(birch)).toEqual(["term", "notes"]);
      expect(borrowed.value.get(notesItem().id)).toBe(pass.id);
      expect(layout.value.items.filter((x) => x.appId === "notes")).toHaveLength(1);
    }
    expect(record()).toBe(before);
  });

  it("keeps an ask for it back pending, on a lend and on a give", () => {
    const lent = lend({ itemId: notesItem().id, title: "Notes: Venues", mode: "lend", roomId: birch });
    expect(askBackHere(lent.id)).toBe(true);
    enterRoom(birch);
    settle();
    reconcilePaper();
    expect(borrowed.value.get(notesItem().id)).toBe(lent.id);
    turnOff();
    expect(borrowed.value.size).toBe(0);
    turnOn();
    settle();
    expect(borrowed.value.get(notesItem().id)).toBe(lent.id);
    expect(askPending(must(paper.value.passes.find((p) => p.id === lent.id)), Date.now())).toBe(true);
  });

  it("keeps an ask for a given pane back pending", () => {
    const given = lend({ itemId: notesItem().id, title: "Notes: Venues", mode: "give", roomId: birch });
    expect(askBackHere(given.id)).toBe(true);
    enterRoom(birch);
    settle();
    reconcilePaper();
    expect(askedHere.value.get(notesItem().id)).toBe(given.id);
    turnOff();
    expect(askedHere.value.size).toBe(0);
    expect(onScreen()).toEqual(["term", "notes"]);
    turnOn();
    settle();
    expect(askedHere.value.get(notesItem().id)).toBe(given.id);
    expect(onScreen()).toEqual(["term", "notes"]);
    expect(askPending(must(paper.value.passes.find((p) => p.id === given.id)), Date.now())).toBe(true);
  });
});

describe("what is reachable while the lab is off", () => {
  it("says plainly that Passing paper is off and changes nothing", () => {
    const pass = lend({ itemId: notesItem().id, title: "Notes: Venues", mode: "lend", roomId: birch });
    const waiting = lend({ itemId: must(layout.value.items.find((i) => i.appId === "agent")).id, title: "Agent", mode: "give", roomId: birch });
    turnOff();
    const before = record();
    const rooms = JSON.stringify(roomsState.value);
    const screen = JSON.stringify(layout.value);
    const said = () => must(toasts.value.at(-1)).text;

    expect(askBackHere(pass.id)).toBe(false);
    expect(said()).toBe("“Lend or copy a pane” is off.");
    expect(keepHere(pass.id)).toBe(false);
    expect(said()).toBe("“Lend or copy a pane” is off.");
    expect(giveBackHere(pass.id)).toBe(false);
    expect(said()).toBe("“Lend or copy a pane” is off.");
    expect(callOffHere(waiting.id)).toBe(false);
    expect(said()).toBe("“Lend or copy a pane” is off.");
    const item = { itemId: notesItem().id, title: "Notes" };
    expect(passToRoom({ ...item, mode: "copy", roomId: birch })).toEqual({ ok: false, message: "“Lend or copy a pane” is off." });
    expect(passToWindow({ ...item, windowId: "win_2" })).toEqual({ ok: false, message: "“Lend or copy a pane” is off." });
    expect(lendToWindow({ ...item, windowId: "win_2" })).toEqual({ ok: false, message: "“Lend or copy a pane” is off." });
    expect(passProblem({ ...item, mode: "copy", roomId: birch })).toBe("“Lend or copy a pane” is off.");

    expect(record()).toBe(before);
    expect(JSON.stringify(roomsState.value)).toBe(rooms);
    expect(JSON.stringify(layout.value)).toBe(screen);
    expect(currentRoomId.value).toBe(research);
  });

  it("leaves 'Go there' working: it only enters a room", () => {
    lend({ itemId: notesItem().id, title: "Notes: Venues", mode: "lend", roomId: birch });
    const t = must(toasts.value.find((x) => x.text === "Lent Notes: Venues to Client Birch."));
    turnOff();
    must(t.onAction)();
    expect(currentRoomId.value).toBe(birch);
  });
});

describe("the lab goes off with its dialog open", () => {
  it("closes Pass this pane and What crossed for good: neither comes back with the switch", () => {
    passDialogFor.value = { pane: { key: "n1", appId: "notes", viewId: "main", title: "Notes" }, to: { roomId: birch } };
    crossedOpen.value = true;
    labPaper.value = false;
    expect(passDialogFor.value).toBeNull();
    expect(crossedOpen.value).toBe(false);
    turnOn();
    expect(passDialogFor.value).toBeNull();
    expect(crossedOpen.value).toBe(false);
  });
});
