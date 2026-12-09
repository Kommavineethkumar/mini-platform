// @vitest-environment happy-dom
// Passing paper on this device (state/paperRoomsStore.ts): a pane passed from one Room to another really moves. A lend shows in
// the other room as a view-only live view with a band and leaves at once when it ends (here, or from another window); a give
// moves it with an Undo; a copy is a new pane nothing links to yours.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { columns, type ViewItem } from "./layout";
import { SAVE_DELAY, __resetRoomsForTests, currentRoomId, enterRoom, leaveRoom, roomsState, saveAsRoom, updateRoom } from "./roomsStore";
import { apps, layout, peerWindows, toasts, winW } from "./store";
import { PAPER_KEY, askPending, canAskBack, endLend, landPass, paper, rebindPass, recordPass, resetPaperForTest, revoke, roomHolder, serialisePaper, undoGiven } from "./passingPaper";
import { browserSelf } from "./runtimeBus";
import { placeInRoom } from "./paperRooms";
import {
  LIVE_KEY, PRESENCE_KEY, TAB_KEY, __resetPaperRoomsForTests, askBackHere, askedHere, borrowed, callOffHere, dropPresence, giveBackHere, keepHere, lendToWindow, lentOut, looseWindows,
  passProblem, passToRoom, passToWindow, reconcilePaper, sayPresence, selfTab, windowName,
} from "./paperRoomsStore";
import { lockedPanes } from "./paneLocks";
import { labPaper } from "./labSignals";

const v = (id: string, appId = id, extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...extra });
const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
/** The value, or a failed test: in place of a non-null assertion. */
function must<T>(v: T | null | undefined): T { if (v === null || v === undefined) throw new Error("missing"); return v; }
const onScreen = () => columns(layout.value).map((c) => c.appId);
const notesItem = () => must(layout.value.items.find((i) => i.appId === "notes"));
const room = (id: string) => must(roomsState.value.rooms.find((r) => r.id === id));
const savedApps = (id: string) => (room(id).layout.panes ?? []).map((p) => p.appId);
const settle = () => vi.advanceTimersByTime(SAVE_DELAY + 100);

let research = "", birch = "";
beforeEach(() => {
  vi.useFakeTimers();
  labPaper.value = true; // the store does nothing with the lab off (paperRoomsStore.labOff.test.ts)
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
  delete (window as { __MINI__?: unknown }).__MINI__;
  peerWindows.value = [];
  __resetPaperRoomsForTests();
  resetPaperForTest();
  __resetRoomsForTests("");
  apps.value = [];
  labPaper.value = false;
  vi.useRealTimers();
});

describe("passing a pane to another room on this device", () => {
  it("lends it as a view-only live view with a band, and End lend takes it out at once", () => {
    expect(currentRoomId.value).toBe(research);
    const r = passToRoom({ itemId: notesItem().id, title: "Notes: Venues", mode: "lend", roomId: birch });
    if (!r.ok) throw new Error(r.message);
    // the owner keeps it; the other room gains a column for it; the record says where it went and came from
    expect(onScreen()).toEqual(["agent", "notes"]);
    expect(savedApps(birch)).toEqual(["term", "notes"]);
    expect(room(birch).layout.mode).toBe(2);
    expect(r.pass).toMatchObject({ mode: "lend", canEdit: false, holder: { userId: `room:${birch}`, name: "Client Birch" }, place: { roomId: birch, key: "c1", grew: true }, from: { name: "Research", roomId: research, key: "c1" } });
    expect(must(toasts.value.at(-1)).text).toBe("Lent Notes: Venues to Client Birch.");

    // In Client Birch it shows, named and view only.
    enterRoom(birch);
    settle();
    expect(onScreen()).toEqual(["term", "notes"]);
    reconcilePaper();
    const lent = notesItem().id;
    expect(borrowed.value.get(lent)).toBe(r.pass.id);
    expect(lockedPanes.value.has(lent)).toBe(true);

    // The owner ends the lend (What crossed): it leaves the screen and the room, which is back to one pane.
    endLend(r.pass.id);
    reconcilePaper();
    expect(onScreen()).toEqual(["term"]);
    expect(savedApps(birch)).toEqual(["term"]);
    expect(room(birch).layout.mode).toBe(1);
    expect(borrowed.value.size).toBe(0);
    expect(lockedPanes.value.size).toBe(0);
    expect(must(paper.value.passes[0]).place).toMatchObject({ cleared: true });
    expect(paper.value.log[0]).toMatchObject({ ended: "ended" });
  });

  it("a lend that may be edited takes input, follows its owner's pane, and can be given back from the band", () => {
    const r = passToRoom({ itemId: notesItem().id, title: "Notes: Venues", mode: "lend", roomId: birch, canEdit: true });
    if (!r.ok) throw new Error(r.message);
    enterRoom(birch);
    settle();
    reconcilePaper();
    const lent = notesItem().id;
    expect(borrowed.value.get(lent)).toBe(r.pass.id);
    expect(lockedPanes.value.has(lent)).toBe(false);

    // Research saves a new view of the pane (as another window showing it would): the lent pane follows.
    updateRoom(research, (rm) => ({ ...rm, layout: { ...rm.layout, panes: (rm.layout.panes ?? []).map((p) => (p.appId === "notes" ? { ...p, params: { note: "hotels" } } : p)) }, updatedAt: Date.now() + 1 }));
    reconcilePaper();
    expect(notesItem().params).toEqual({ note: "hotels" });

    expect(giveBackHere(r.pass.id)).toBe(true);
    expect(onScreen()).toEqual(["term"]);
    expect(savedApps(birch)).toEqual(["term"]);
    expect(paper.value.log[0]).toMatchObject({ ended: "returned" });
    expect(must(toasts.value.at(-1)).text).toBe("Gave Notes: Venues back to Research.");
  });

  it("an end time takes the lend out by itself", () => {
    const r = passToRoom({ itemId: notesItem().id, title: "Notes", mode: "lend", roomId: birch, until: Date.now() + 60_000 });
    if (!r.ok) throw new Error(r.message);
    expect(savedApps(birch)).toEqual(["term", "notes"]);
    vi.advanceTimersByTime(61_000);
    expect(savedApps(birch)).toEqual(["term"]);
    expect(paper.value.log[0]).toMatchObject({ ended: "expired" });
  });

  it("gives it away, with an Undo that puts it back", () => {
    const r = passToRoom({ itemId: notesItem().id, title: "Notes: Venues", mode: "give", roomId: birch });
    if (!r.ok) throw new Error(r.message);
    expect(onScreen()).toEqual(["agent"]);
    expect(savedApps(birch)).toEqual(["term", "notes"]);
    const t = must(toasts.value.find((x) => x.text === "Gave Notes: Venues to Client Birch."));
    expect(t.action).toBe("Undo");
    must(t.onAction)();
    expect(onScreen()).toEqual(["agent", "notes"]);
    expect(notesItem().params).toEqual({ note: "venues" });
    expect(savedApps(birch)).toEqual(["term"]);
    expect(must(paper.value.passes[0]).undoneAt).toBeTypeOf("number");
    expect(paper.value.log[0]).toMatchObject({ ended: "undone" });
  });

  it("copies it as a new pane that nothing links to yours", () => {
    const r = passToRoom({ itemId: notesItem().id, title: "Notes: Venues", mode: "copy", roomId: birch });
    if (!r.ok) throw new Error(r.message);
    expect(onScreen()).toEqual(["agent", "notes"]);
    const copy = must(room(birch).layout.panes?.find((p) => p.appId === "notes"));
    expect(copy.params).toEqual({ note: "venues" });
    // your pane moves on; the copy does not, and it carries no band in its room
    updateRoom(research, (rm) => ({ ...rm, layout: { ...rm.layout, panes: (rm.layout.panes ?? []).map((p) => (p.appId === "notes" ? { ...p, params: { note: "hotels" } } : p)) }, updatedAt: Date.now() + 1 }));
    enterRoom(birch);
    settle();
    reconcilePaper();
    expect(notesItem().params).toEqual({ note: "venues" });
    expect(borrowed.value.size).toBe(0);
    expect(endLend(r.pass.id).changed).toBe(false);
  });

  it("refuses the room it is already in, a full room, and a second lend", () => {
    expect(passToRoom({ itemId: notesItem().id, title: "Notes", mode: "copy", roomId: research })).toEqual({ ok: false, message: "The pane is already in Research." });
    expect(passToRoom({ itemId: "nope", title: "Notes", mode: "copy", roomId: birch })).toEqual({ ok: false, message: "That pane is no longer open." });
    expect(passToRoom({ itemId: notesItem().id, title: "Notes", mode: "lend", roomId: birch }).ok).toBe(true);
    const again = passToRoom({ itemId: notesItem().id, title: "Notes", mode: "lend", roomId: birch });
    expect(again).toEqual({ ok: false, message: "Already lent to Client Birch. End the lend first." });
    // the refused pass changed nothing in the room
    expect(savedApps(birch)).toEqual(["term", "notes"]);
    updateRoom(birch, (rm) => ({ ...rm, layout: { ...rm.layout, mode: 3, weights: [1, 1, 1], panes: [0, 1, 2].map((col) => ({ col, appId: "term", viewId: "main" })), dock: { size: 200, span: "first", appId: "term", viewId: "main" } }, updatedAt: Date.now() + 1 }));
    expect(passToRoom({ itemId: notesItem().id, title: "Notes", mode: "copy", roomId: birch })).toEqual({ ok: false, message: "Client Birch is full: three panes and a dock. Close one there first." });
  });
});

describe("across windows on this device", () => {
  /** This window shows Client Birch; "another window" (Research) lends Notes into it. */
  function lendFromElsewhere() {
    enterRoom(birch);
    settle();
    const placed = placeInRoom(room(birch), { appId: "notes", viewId: "main", params: { note: "venues" } }, Date.now());
    if (!placed.ok) throw new Error(placed.message);
    updateRoom(birch, () => placed.room);
    const r = recordPass({ pane: { key: "elsewhere", appId: "notes", viewId: "main", title: "Notes: Venues" }, mode: "lend", holder: roomHolder({ id: birch, name: "Client Birch" }), place: placed.place, from: { name: "Research", roomId: research, key: "c1" } });
    if (!r.ok) throw new Error(r.message);
    return r.pass;
  }

  it("shows a pane lent into the room this window shows", () => {
    const p = lendFromElsewhere();
    expect(onScreen()).toEqual(["term"]);
    reconcilePaper();
    expect(onScreen()).toEqual(["term", "notes"]);
    expect(notesItem().params).toEqual({ note: "venues" });
    expect(borrowed.value.get(notesItem().id)).toBe(p.id);
    // closed here by the person: not put back
    layout.value = { ...layout.value, items: layout.value.items.filter((i) => i.appId !== "notes") };
    reconcilePaper();
    expect(onScreen()).toEqual(["term"]);
  });

  it("an End lend pressed in another window takes it off this screen at once", () => {
    const p = lendFromElsewhere();
    reconcilePaper();
    expect(onScreen()).toEqual(["term", "notes"]);
    // The other window writes the ended lend; this one hears it through the storage event.
    localStorage.setItem(PAPER_KEY, serialisePaper(revoke(paper.peek(), p.id, Date.now()).state));
    window.dispatchEvent(new StorageEvent("storage", { key: PAPER_KEY }));
    expect(must(paper.value.passes[0]).revokedAt).toBeTypeOf("number");
    vi.advanceTimersByTime(1);
    expect(onScreen()).toEqual(["term"]);
    expect(borrowed.value.size).toBe(0);
  });
});

describe("what a borrowed pane is not", () => {
  it("is not passed on from the room it was lent to, and the lent pane cannot be lent twice from its room", () => {
    const r = passToRoom({ itemId: notesItem().id, title: "Notes", mode: "lend", roomId: birch });
    if (!r.ok) throw new Error(r.message);
    // Research again, in a new visit: its Notes view has a new id, and it is still lent.
    enterRoom(birch); settle(); reconcilePaper();
    const lent = notesItem().id;
    expect(passToRoom({ itemId: lent, title: "Notes", mode: "copy", roomId: research })).toEqual({ ok: false, message: "This pane is lent to this room. Only the room it came from can pass it on." });
    enterRoom(research); settle(); reconcilePaper();
    expect(borrowed.value.size).toBe(0);
    expect(lockedPanes.value.size).toBe(0);
    leaveRoom();
    layout.value = { mode: 1, items: [v("x", "agent")] };
    const third = must(saveAsRoom({ name: "Third" })).id;
    settle();
    enterRoom(research); settle();
    expect(passToRoom({ itemId: notesItem().id, title: "Notes", mode: "give", roomId: third })).toEqual({ ok: false, message: "Already lent to Client Birch. End the lend first." });
    expect(passToRoom({ itemId: notesItem().id, title: "Notes", mode: "copy", roomId: third }).ok).toBe(true);
  });
});

describe("the owner's dashed Lent to strip", () => {
  it("marks the owner's pane while it is lent, through a new visit to the room, and not after End lend", () => {
    const r = passToRoom({ itemId: notesItem().id, title: "Notes: Venues", mode: "lend", roomId: birch });
    if (!r.ok) throw new Error(r.message);
    expect(lentOut.value.get(notesItem().id)).toBe(r.pass.id);
    expect(lentOut.value.size).toBe(1);
    // In Client Birch the lent pane is a borrowed one, not the owner's: no strip there.
    enterRoom(birch); settle(); reconcilePaper();
    expect(lentOut.value.size).toBe(0);
    expect(borrowed.value.size).toBe(1);
    // Back in Research the pane has a new view id; the strip follows the room's pane.
    enterRoom(research); settle(); reconcilePaper();
    expect(lentOut.value.get(notesItem().id)).toBe(r.pass.id);
    endLend(r.pass.id);
    reconcilePaper();
    expect(lentOut.value.size).toBe(0);
  });

  it("marks a pane lent to a person (a preview) too, on its own view", () => {
    const r = recordPass({ pane: { key: notesItem().id, appId: "notes", viewId: "main", title: "Notes" }, mode: "lend", holder: { userId: "usr_p", name: "Priya Nair" } });
    if (!r.ok) throw new Error(r.message);
    reconcilePaper();
    expect(lentOut.value.get(notesItem().id)).toBe(r.pass.id);
    expect(canAskBack(r.pass, Date.now())).toBe(false);
  });
});

describe("asking for it back", () => {
  it("a lend: the ask waits for the holder, who may keep it for now; nothing moves without their press", () => {
    const r = passToRoom({ itemId: notesItem().id, title: "Notes: Venues", mode: "lend", roomId: birch });
    if (!r.ok) throw new Error(r.message);
    expect(askBackHere(r.pass.id)).toBe(true);
    expect(must(toasts.value.at(-1)).text).toBe("Asked Client Birch for Notes: Venues back. It stays there until they answer.");
    expect(askBackHere(r.pass.id)).toBe(false);
    expect(must(toasts.value.at(-1)).text).toBe("You already asked Client Birch. It is their answer now.");
    // still there
    expect(savedApps(birch)).toEqual(["term", "notes"]);
    enterRoom(birch); settle(); reconcilePaper();
    const lent = notesItem().id;
    expect(borrowed.value.get(lent)).toBe(r.pass.id);
    expect(askPending(must(paper.value.passes[0]), Date.now())).toBe(true);
    expect(keepHere(r.pass.id)).toBe(true);
    expect(must(toasts.value.at(-1)).text).toBe("Kept Notes: Venues for now. Research can still end the lend.");
    const p = must(paper.value.passes[0]);
    expect(askPending(p, Date.now())).toBe(false);
    expect(canAskBack(p, Date.now())).toBe(true);
    expect(onScreen()).toEqual(["term", "notes"]);
    // asked again, the holder gives it back
    expect(askBackHere(r.pass.id)).toBe(true);
    expect(giveBackHere(r.pass.id)).toBe(true);
    expect(onScreen()).toEqual(["term"]);
    expect(paper.value.log[0]).toMatchObject({ ended: "returned" });
  });

  it("a give: only the holder's press sends it back, into the room it came from", () => {
    const r = passToRoom({ itemId: notesItem().id, title: "Notes: Venues", mode: "give", roomId: birch });
    if (!r.ok) throw new Error(r.message);
    settle();
    expect(savedApps(research)).toEqual(["agent"]);
    expect(endLend(r.pass.id).changed).toBe(false);
    expect(askBackHere(r.pass.id)).toBe(true);
    expect(savedApps(birch)).toEqual(["term", "notes"]);
    enterRoom(birch); settle(); reconcilePaper();
    const given = notesItem().id;
    expect(askedHere.value.get(given)).toBe(r.pass.id);
    expect(borrowed.value.size).toBe(0);
    expect(giveBackHere(r.pass.id)).toBe(true);
    expect(must(toasts.value.at(-1)).text).toBe("Gave Notes: Venues back to Research.");
    expect(onScreen()).toEqual(["term"]);
    expect(savedApps(birch)).toEqual(["term"]);
    expect(savedApps(research)).toEqual(["agent", "notes"]);
    expect(askedHere.value.size).toBe(0);
    expect(paper.value.log[0]).toMatchObject({ ended: "returned" });
    enterRoom(research); settle(); reconcilePaper();
    expect(onScreen()).toEqual(["agent", "notes"]);
    expect(notesItem().params).toEqual({ note: "venues" });
  });

  it("a give the holder keeps stays theirs", () => {
    const r = passToRoom({ itemId: notesItem().id, title: "Notes", mode: "give", roomId: birch });
    if (!r.ok) throw new Error(r.message);
    askBackHere(r.pass.id);
    enterRoom(birch); settle(); reconcilePaper();
    expect(keepHere(r.pass.id)).toBe(true);
    expect(must(toasts.value.at(-1)).text).toBe("Kept Notes. It is yours.");
    reconcilePaper();
    expect(askedHere.value.size).toBe(0);
    expect(onScreen()).toEqual(["term", "notes"]);
  });
});

describe("lending to a window in no room", () => {
  const peer = { windowId: "win_2", title: "Notes", views: [], focusedAt: 0 };
  const presence = (room: string | null) => localStorage.setItem(PRESENCE_KEY, JSON.stringify({ win_2: { room, at: Date.now() } }));
  const beWindow = (id: string) => { (window as { __MINI__?: unknown }).__MINI__ = { windowId: id }; };

  it("offers only open windows that said they are in no room", () => {
    peerWindows.value = [peer, { windowId: "win_3", title: "Window", views: [], focusedAt: 0 }];
    presence(null);
    expect(looseWindows().map((w) => w.windowId)).toEqual(["win_2"]);
    presence("rm_x");
    expect(looseWindows()).toEqual([]);
    expect(windowName(peer)).toBe("Notes window");
    expect(windowName({ windowId: "main", title: "Main", main: true })).toBe("Main window");
    expect(windowName({ windowId: "win_3", title: "Window" })).toBe("Another window");
  });

  it("shows there view only, follows the owner's pane, and leaves when the lend ends", () => {
    peerWindows.value = [peer];
    presence(null);
    const r = lendToWindow({ itemId: notesItem().id, title: "Notes: Venues", windowId: "win_2" });
    if (!r.ok) throw new Error(r.message);
    expect(r.pass).toMatchObject({ mode: "lend", canEdit: false, holder: { userId: "win:win_2", name: "Notes window" }, window: { windowId: "win_2", appId: "notes" }, from: { name: "Research", roomId: research, key: "c1" } });
    expect(must(toasts.value.at(-1)).text).toBe("Lent Notes: Venues to Notes window.");
    expect(lentOut.value.get(notesItem().id)).toBe(r.pass.id);
    expect(JSON.parse(localStorage.getItem(LIVE_KEY) ?? "{}")[r.pass.id]).toMatchObject({ params: { note: "venues" } });
    // A second lend of the same pane is refused.
    expect(lendToWindow({ itemId: notesItem().id, title: "Notes", windowId: "win_2" })).toEqual({ ok: false, message: "Already lent to Notes window. End the lend first." });

    // Now this is the other window: in no room, showing Terminal.
    beWindow("win_2");
    leaveRoom();
    layout.value = { mode: 1, items: [v("t", "term")] };
    __resetPaperRoomsForTests();
    reconcilePaper();
    expect(onScreen()).toEqual(["term", "notes"]);
    const lent = notesItem().id;
    expect(notesItem().params).toEqual({ note: "venues" });
    expect(borrowed.value.get(lent)).toBe(r.pass.id);
    expect(lockedPanes.value.has(lent)).toBe(true);
    expect(lentOut.value.size).toBe(0);

    // The owner's window writes a new view of its pane: this one follows.
    localStorage.setItem(LIVE_KEY, JSON.stringify({ [r.pass.id]: { params: { note: "hotels" }, at: Date.now() + 10_000 } }));
    window.dispatchEvent(new StorageEvent("storage", { key: LIVE_KEY }));
    vi.advanceTimersByTime(1);
    expect(notesItem().params).toEqual({ note: "hotels" });

    // The owner ends the lend: it leaves this window.
    endLend(r.pass.id);
    reconcilePaper();
    expect(onScreen()).toEqual(["term"]);
    expect(borrowed.value.size).toBe(0);
  });

  it("waits while that window is in a room, and is not put back once closed there", () => {
    peerWindows.value = [peer];
    presence(null);
    const r = lendToWindow({ itemId: notesItem().id, title: "Notes", windowId: "win_2", canEdit: true });
    if (!r.ok) throw new Error(r.message);
    beWindow("win_2");
    __resetPaperRoomsForTests();
    reconcilePaper();
    // In a room (Research here): not shown.
    expect(borrowed.value.size).toBe(0);
    leaveRoom();
    layout.value = { mode: 1, items: [v("t", "term")] };
    reconcilePaper();
    expect(onScreen()).toEqual(["term", "notes"]);
    expect(lockedPanes.value.size).toBe(0);
    layout.value = { ...layout.value, items: layout.value.items.filter((i) => i.appId !== "notes") };
    reconcilePaper();
    expect(onScreen()).toEqual(["term"]);
  });

  it("refuses a closed window and one that is in a room now", () => {
    expect(lendToWindow({ itemId: notesItem().id, title: "Notes", windowId: "win_2" })).toEqual({ ok: false, message: "That window is closed." });
    peerWindows.value = [peer];
    presence("rm_x");
    expect(lendToWindow({ itemId: notesItem().id, title: "Notes", windowId: "win_2" })).toEqual({ ok: false, message: "That window is in a room now. Lend it to the room instead." });
    expect(paper.value.passes).toHaveLength(0);
  });
});

describe("giving and copying to a window in no room", () => {
  const peer = { windowId: "win_2", title: "Notes", views: [], focusedAt: 0 };
  const presence = (room: string | null) => localStorage.setItem(PRESENCE_KEY, JSON.stringify({ win_2: { room, at: Date.now() } }));
  const beWindow = (id: string) => { (window as { __MINI__?: unknown }).__MINI__ = { windowId: id }; };
  /** Now this is the other window: in no room, showing Terminal, nothing of the pass on screen yet. */
  const beTheOther = () => { beWindow("win_2"); leaveRoom(); layout.value = { mode: 1, items: [v("t", "term")] }; __resetPaperRoomsForTests(); reconcilePaper(); };

  it("a give stays here until that window opens it, then leaves with Undo", () => {
    peerWindows.value = [peer];
    presence(null);
    const r = passToWindow({ itemId: notesItem().id, title: "Notes", windowId: "win_2", mode: "give" });
    if (!r.ok) throw new Error(r.message);
    expect(r.pass).toMatchObject({ mode: "give", holder: { userId: "win:win_2" }, window: { windowId: "win_2", from: browserSelf, params: { note: "venues" } } });
    expect(r.pass.window?.landedAt).toBeUndefined();
    expect(must(toasts.value.at(-1)).text).toBe("Giving Notes to Notes window. It leaves here once that window opens it.");
    expect(onScreen()).toEqual(["agent", "notes"]);
    // The other window opened it (it writes the record; this window hears it): the pane leaves here, with Undo.
    landPass(r.pass.id);
    reconcilePaper();
    expect(onScreen()).toEqual(["agent"]);
    const t = must(toasts.value.at(-1));
    expect(t.text).toBe("Gave Notes to Notes window.");
    must(t.onAction)();
    expect(onScreen()).toEqual(["agent", "notes"]);
    expect(must(paper.value.passes[0]).undoneAt).toBeTypeOf("number");
    expect(must(toasts.value.at(-1)).text).toBe("Notes is back.");
  });

  it("that window opens a give or a copy once, with the view as it was, as its own pane", () => {
    peerWindows.value = [peer];
    presence(null);
    const g = passToWindow({ itemId: notesItem().id, title: "Notes", windowId: "win_2", mode: "give" });
    const c = passToWindow({ itemId: must(layout.value.items.find((i) => i.appId === "agent")).id, title: "Agent", windowId: "win_2", mode: "copy" });
    if (!g.ok || !c.ok) throw new Error("refused");
    expect(must(toasts.value.at(-1)).text).toBe("Copied Agent to Notes window. It opens the same item, not a duplicate.");
    beTheOther();
    expect(onScreen()).toEqual(["term", "notes", "agent"]);
    expect(notesItem().params).toEqual({ note: "venues" });
    // Its own panes: not lent, not locked, opened once.
    expect(borrowed.value.size).toBe(0);
    expect(lockedPanes.value.size).toBe(0);
    expect(paper.value.passes.every((p) => typeof p.window?.landedAt === "number")).toBe(true);
    // Closed here, it is not opened again, even after this window reloads.
    layout.value = { ...layout.value, items: layout.value.items.filter((i) => i.appId !== "agent") };
    reconcilePaper();
    __resetPaperRoomsForTests(true);
    reconcilePaper();
    expect(onScreen()).toEqual(["term", "notes"]);
    // The give is undone from the giver's notice: it leaves this window.
    reconcilePaper();
    undoGiven(g.pass.id);
    reconcilePaper();
    expect(onScreen()).toEqual(["term"]);
  });

  it("waits while that window is full, and can be called off before it opens there", () => {
    peerWindows.value = [peer];
    presence(null);
    const r = passToWindow({ itemId: notesItem().id, title: "Notes", windowId: "win_2", mode: "give" });
    if (!r.ok) throw new Error(r.message);
    expect(callOffHere(r.pass.id)).toBe(true);
    expect(must(toasts.value.at(-1)).text).toBe("Called off. Notes stays here.");
    expect(onScreen()).toEqual(["agent", "notes"]);
    beTheOther();
    expect(onScreen()).toEqual(["term"]);
    expect(must(paper.value.passes[0]).window?.landedAt).toBeUndefined();
  });

  it("a give with a kept copy leaves nothing here, and refuses a window in a room", () => {
    peerWindows.value = [peer];
    presence("rm_x");
    expect(passToWindow({ itemId: notesItem().id, title: "Notes", windowId: "win_2", mode: "copy" })).toEqual({ ok: false, message: "That window is in a room now. Pass it to the room instead." });
    presence(null);
    const r = passToWindow({ itemId: notesItem().id, title: "Notes", windowId: "win_2", mode: "give", keepCopy: true });
    if (!r.ok) throw new Error(r.message);
    expect(must(toasts.value.at(-1)).text).toBe("Gave Notes to Notes window. You kept a copy. It opens the same item, not a duplicate.");
    landPass(r.pass.id);
    reconcilePaper();
    expect(onScreen()).toEqual(["agent", "notes"]);
  });
});

describe("a lend to a browser tab across its reload", () => {
  const beWindow = (id: string) => { (window as { __MINI__?: unknown }).__MINI__ = { windowId: id }; };
  const beBrowserTab = () => { delete (window as { __MINI__?: unknown }).__MINI__; };
  const old = "browser:oldload";

  function lendToTheTab() {
    // The owner is a desktop window; the other is a browser tab that said its id and its tab name.
    beWindow("win_1");
    peerWindows.value = [{ windowId: old, title: "Notes", views: [], focusedAt: 0 }];
    localStorage.setItem(PRESENCE_KEY, JSON.stringify({ [old]: { room: null, at: Date.now(), tab: "tab_x" }, win_1: { room: research, at: Date.now() } }));
    const r = lendToWindow({ itemId: notesItem().id, title: "Notes", windowId: old });
    if (!r.ok) throw new Error(r.message);
    expect(r.pass.window).toMatchObject({ windowId: old, tab: "tab_x", from: "win_1" });
    return r.pass;
  }
  /** That tab after a reload: a new window id, the same session storage, and its old line taken out as the page went. */
  function reloadTheTab() {
    beBrowserTab();
    sessionStorage.setItem(TAB_KEY, JSON.stringify({ key: "tab_x", self: old }));
    const map = JSON.parse(localStorage.getItem(PRESENCE_KEY) ?? "{}") as Record<string, unknown>;
    delete map[old];
    localStorage.setItem(PRESENCE_KEY, JSON.stringify(map));
    peerWindows.value = [{ windowId: "win_1", title: "Main", views: [], focusedAt: 0 }];
  }

  it("finds its lend again by the tab's name, follows its new id, and does not open it twice", () => {
    const p = lendToTheTab();
    reloadTheTab();
    leaveRoom();
    layout.value = { mode: 1, items: [v("t", "term")] };
    __resetPaperRoomsForTests();
    sessionStorage.setItem(TAB_KEY, JSON.stringify({ key: "tab_x", self: old }));
    reconcilePaper();
    expect(selfTab()).toBe("tab_x");
    expect(onScreen()).toEqual(["term", "notes"]);
    expect(borrowed.value.get(notesItem().id)).toBe(p.id);
    expect(lockedPanes.value.has(notesItem().id)).toBe(true);
    expect(must(paper.value.passes[0])).toMatchObject({ holder: { userId: `win:${browserSelf}` }, window: { windowId: browserSelf, tab: "tab_x" } });
    // It reloads again with the lent pane in its saved layout: the same pane is found, not a second one.
    rebindPass(p.id, "browser:gone");
    __resetPaperRoomsForTests(true);
    reconcilePaper();
    expect(onScreen()).toEqual(["term", "notes"]);
    expect(must(paper.value.passes[0]).window?.windowId).toBe(browserSelf);
    // The owner ends the lend: it leaves the tab.
    endLend(p.id);
    reconcilePaper();
    expect(onScreen()).toEqual(["term"]);
  });

  it("a duplicated tab takes a name of its own and does not take the lend", () => {
    lendToTheTab();
    beBrowserTab();
    leaveRoom();
    layout.value = { mode: 1, items: [v("t", "term")] };
    __resetPaperRoomsForTests();
    // A copy of the original's session storage, while the original is still open (its line is still there).
    sessionStorage.setItem(TAB_KEY, JSON.stringify({ key: "tab_x", self: old }));
    reconcilePaper();
    expect(selfTab()).not.toBe("tab_x");
    expect(onScreen()).toEqual(["term"]);
    expect(must(paper.value.passes[0]).window?.windowId).toBe(old);
  });

  it("each tab says its name with its line, and takes the line out as the page goes", () => {
    beBrowserTab();
    __resetPaperRoomsForTests();
    sayPresence(null);
    const line = (JSON.parse(localStorage.getItem(PRESENCE_KEY) ?? "{}") as Record<string, { tab?: string }>)[browserSelf];
    expect(line?.tab).toBe(selfTab());
    dropPresence();
    expect(JSON.parse(localStorage.getItem(PRESENCE_KEY) ?? "{}")).not.toHaveProperty(browserSelf);
    // A desktop window's id already lasts: no tab name.
    beWindow("win_9");
    expect(selfTab()).toBeNull();
  });
});

describe("a real Copy (round fourteen): the duplicate the app made", () => {
  const micro = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
  const COPY = { params: { note: "copy-of-venues" }, title: "Copy of Venues" };

  it("a copy the app made opens the duplicate in the room, with Undo; deleting it is a second press", async () => {
    const discard = vi.fn(async () => ({ deleted: true }));
    const r = passToRoom({ itemId: notesItem().id, title: "Notes: Venues", mode: "copy", roomId: birch, copy: { ...COPY, discard } });
    if (!r.ok) throw new Error(r.message);
    expect(must(room(birch).layout.panes?.find((p) => p.appId === "notes")).params).toEqual(COPY.params);
    expect(r.pass.snapshot?.params).toEqual(COPY.params);
    // yours is untouched
    expect(notesItem().params).toEqual({ note: "venues" });
    const t = must(toasts.value.at(-1));
    expect(t.text).toBe("Copied Notes: Venues into Client Birch as “Copy of Venues”.");
    expect(t.action).toBe("Undo");
    // Undo takes the pane out of the room; nothing is deleted yet.
    must(t.onAction)();
    expect(savedApps(birch)).toEqual(["term"]);
    expect(paper.value.log[0]).toMatchObject({ ended: "undone" });
    expect(discard).not.toHaveBeenCalled();
    const offer = must(toasts.value.at(-1));
    expect(offer.text).toBe("Took the copy back from Client Birch. “Copy of Venues” is still in Notes.");
    expect(offer.action).toBe("Delete the copy");
    // Only the second press asks the app to delete it.
    must(offer.onAction)();
    expect(discard).toHaveBeenCalledTimes(1);
    await micro();
    expect(must(toasts.value.at(-1)).text).toBe("Deleted “Copy of Venues” in Notes.");
    // a second Undo changes nothing
    must(t.onAction)();
    expect(discard).toHaveBeenCalledTimes(1);
  });

  it("says why the app kept the copy", async () => {
    const r = passToRoom({ itemId: notesItem().id, title: "Notes", mode: "copy", roomId: birch, copy: { ...COPY, discard: async () => ({ deleted: false, reason: "It was changed after it was made, so it stays." }) } });
    if (!r.ok) throw new Error(r.message);
    must(must(toasts.value.at(-1)).onAction)();
    must(must(toasts.value.at(-1)).onAction)();
    await micro();
    expect(must(toasts.value.at(-1)).text).toBe("“Copy of Venues” stays in Notes. It was changed after it was made, so it stays.");
  });

  it("without a duplicate, the copy opens the same item and the notice says so", () => {
    const r = passToRoom({ itemId: notesItem().id, title: "Notes: Venues", mode: "copy", roomId: birch });
    if (!r.ok) throw new Error(r.message);
    expect(must(room(birch).layout.panes?.find((p) => p.appId === "notes")).params).toEqual({ note: "venues" });
    const t = must(toasts.value.at(-1));
    expect(t.text).toBe("Copied Notes: Venues into Client Birch. It opens the same item, not a duplicate.");
    expect(t.action).toBe("Go there");
  });

  it("a copy to a window carries the duplicate's params, and its Undo takes it out of that window", () => {
    peerWindows.value = [{ windowId: "win_2", title: "Notes", views: [], focusedAt: 0 }];
    localStorage.setItem(PRESENCE_KEY, JSON.stringify({ win_2: { room: null, at: Date.now() } }));
    const r = passToWindow({ itemId: notesItem().id, title: "Notes", windowId: "win_2", mode: "copy", copy: COPY });
    if (!r.ok) throw new Error(r.message);
    expect(r.pass.window?.params).toEqual(COPY.params);
    const t = must(toasts.value.at(-1));
    expect(t.text).toBe("Copied Notes to Notes window as “Copy of Venues”.");
    must(t.onAction)();
    expect(must(paper.value.passes[0]).undoneAt).toBeTypeOf("number");
    // no discard was handed over: the second notice only says where the copy is
    expect(must(toasts.value.at(-1))).toMatchObject({ text: "Took the copy back from Notes window. “Copy of Venues” is still in Notes.", action: undefined });
  });

  it("passProblem says whether a pass would go through, and changes nothing", () => {
    expect(passProblem({ itemId: notesItem().id, title: "Notes", mode: "copy", roomId: birch })).toBeNull();
    expect(passProblem({ itemId: notesItem().id, title: "Notes", mode: "copy", roomId: research })).toBe("The pane is already in Research.");
    expect(passProblem({ itemId: "nope", title: "Notes", mode: "copy", roomId: birch })).toBe("That pane is no longer open.");
    expect(passProblem({ itemId: notesItem().id, title: "Notes", mode: "copy", windowId: "win_9" })).toBe("That window is closed.");
    expect(paper.value.passes).toHaveLength(0);
    expect(savedApps(birch)).toEqual(["term"]);
  });
});

describe("a give that keeps a real duplicate (round eighteen)", () => {
  const micro = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
  const KEPT = { params: { note: "copy-of-venues" }, title: "Copy of Venues" };

  it("gives the pane as it was to the room, and this pane turns to the duplicate; Undo turns it back, deleting is a second press", async () => {
    const discard = vi.fn(async () => ({ deleted: true }));
    const id = notesItem().id;
    const r = passToRoom({ itemId: id, title: "Notes: Venues", mode: "give", roomId: birch, keepCopy: true, kept: { ...KEPT, discard } });
    if (!r.ok) throw new Error(r.message);
    // The holder gets the original; the giver keeps the same pane, now showing the duplicate.
    expect(must(room(birch).layout.panes?.find((p) => p.appId === "notes")).params).toEqual({ note: "venues" });
    expect(onScreen()).toEqual(["agent", "notes"]);
    expect(notesItem()).toMatchObject({ id, params: KEPT.params });
    expect(r.pass).toMatchObject({ mode: "give", keptCopy: true, keptAs: "Copy of Venues", snapshot: { title: "Copy of Venues", params: KEPT.params } });
    const t = must(toasts.value.at(-1));
    expect(t).toMatchObject({ text: "Gave Notes: Venues to Client Birch. You kept “Copy of Venues”.", action: "Undo" });
    // The kept duplicate is the giver's own pane again: it can be passed on.
    expect(passProblem({ itemId: id, title: "Notes: Copy of Venues", mode: "lend", roomId: birch })).toBeNull();
    // Undo: out of the room, the pane shows the original again; nothing is deleted yet.
    must(t.onAction)();
    expect(savedApps(birch)).toEqual(["term"]);
    expect(notesItem()).toMatchObject({ id, params: { note: "venues" } });
    expect(discard).not.toHaveBeenCalled();
    const offer = must(toasts.value.at(-1));
    expect(offer).toMatchObject({ text: "Took it back from Client Birch. Notes: Venues is back in its pane. “Copy of Venues” is still in Notes.", action: "Delete the copy" });
    must(offer.onAction)();
    expect(discard).toHaveBeenCalledTimes(1);
    await micro();
    expect(must(toasts.value.at(-1)).text).toBe("Deleted “Copy of Venues” in Notes.");
  });

  it("Undo leaves a pane alone that shows something else by then", () => {
    const id = notesItem().id;
    const r = passToRoom({ itemId: id, title: "Notes: Venues", mode: "give", roomId: birch, keepCopy: true, kept: KEPT });
    if (!r.ok) throw new Error(r.message);
    layout.value = { ...layout.value, items: layout.value.items.map((i) => (i.id === id ? { ...i, params: { note: "other" } } : i)) };
    must(must(toasts.value.at(-1)).onAction)();
    expect(notesItem().params).toEqual({ note: "other" });
    expect(must(toasts.value.at(-1))).toMatchObject({ text: "Took it back from Client Birch. Its pane shows something else now, so it was left as it is. “Copy of Venues” is still in Notes.", action: undefined });
  });

  it("without a duplicate, the kept copy is the same item and the pane is still not the giver's to pass", () => {
    const r = passToRoom({ itemId: notesItem().id, title: "Notes: Venues", mode: "give", roomId: birch, keepCopy: true });
    if (!r.ok) throw new Error(r.message);
    expect(notesItem().params).toEqual({ note: "venues" });
    expect(must(toasts.value.at(-1)).text).toBe("Gave Notes: Venues to Client Birch. You kept a copy. It opens the same item, not a duplicate.");
    expect(passProblem({ itemId: notesItem().id, title: "Notes", mode: "lend", roomId: birch })).toBe("You gave this pane to Client Birch. It is theirs now.");
  });

  it("to a window: that window gets the original, and calling it off turns this pane back", () => {
    peerWindows.value = [{ windowId: "win_2", title: "Notes", views: [], focusedAt: 0 }];
    localStorage.setItem(PRESENCE_KEY, JSON.stringify({ win_2: { room: null, at: Date.now() } }));
    const r = passToWindow({ itemId: notesItem().id, title: "Notes", windowId: "win_2", mode: "give", keepCopy: true, kept: KEPT });
    if (!r.ok) throw new Error(r.message);
    expect(r.pass.window?.params).toEqual({ note: "venues" });
    expect(notesItem().params).toEqual(KEPT.params);
    expect(must(toasts.value.at(-1)).text).toBe("Gave Notes to Notes window. You kept “Copy of Venues”.");
    expect(callOffHere(r.pass.id)).toBe(true);
    expect(notesItem().params).toEqual({ note: "venues" });
    expect(onScreen()).toEqual(["agent", "notes"]);
    expect(must(toasts.value.at(-1)).text).toBe("Called off. Notes is back in its pane. “Copy of Venues” is still in Notes.");
  });
});

describe("which window is the owner's side of a lend to a window", () => {
  // Every window of one profile restores the same saved layout, so each shows a Notes pane with the same view item id "n".
  const beWindow = (id: string) => { (window as { __MINI__?: unknown }).__MINI__ = { windowId: id }; };
  const beBrowserTab = () => { delete (window as { __MINI__?: unknown }).__MINI__; };
  const peer = { windowId: "win_2", title: "Notes", views: [], focusedAt: 0 };
  const notes = (note: string) => [v("n", "notes", { params: { note } })];
  const liveNote = (passId: string) => (JSON.parse(localStorage.getItem(LIVE_KEY) ?? "{}")[passId] as { params?: { note?: string } } | undefined)?.params?.note;
  const lentPane = () => layout.value.items.find((i) => i.id !== "n");
  let screens: Record<string, typeof layout.value> = {};
  let at = "win_1";

  /** Look at this Mini from another window: that window's own screen and state, and what it does on its next pass. */
  function inWindow(id: string) {
    screens[at] = layout.value;
    at = id;
    beWindow(id);
    layout.value = screens[id] ?? { mode: 2, items: notes("venues") };
    __resetPaperRoomsForTests(true);
    reconcilePaper();
  }
  const storageEvent = () => { window.dispatchEvent(new StorageEvent("storage", { key: LIVE_KEY })); vi.advanceTimersByTime(1); };
  const liveWrites = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter(([k]) => k === LIVE_KEY).length;

  /** Window ONE (in no room) lends its Notes pane to window TWO, which opens it. Window TWO's own Notes pane shows other params. */
  function lendOneToTwo() {
    leaveRoom();
    screens = { win_1: { mode: 2, items: notes("venues") }, win_2: { mode: 2, items: notes("hotels") }, win_3: { mode: 2, items: notes("venues") } };
    at = "win_1";
    beWindow("win_1");
    layout.value = must(screens.win_1);
    peerWindows.value = [peer];
    localStorage.setItem(PRESENCE_KEY, JSON.stringify({ win_1: { room: null, at: Date.now() }, win_2: { room: null, at: Date.now() } }));
    const r = lendToWindow({ itemId: "n", title: "Notes", windowId: "win_2" });
    if (!r.ok) throw new Error(r.message);
    expect(r.pass.window).toMatchObject({ windowId: "win_2", from: "win_1" });
    expect(lentOut.value.get("n")).toBe(r.pass.id);
    return r.pass;
  }
  afterEach(() => { beBrowserTab(); vi.restoreAllMocks(); });

  it("the window that holds the lend does not wear the owner's strip on its own pane of the same view", () => {
    const p = lendOneToTwo();
    inWindow("win_2");
    expect(borrowed.value.get(must(lentPane()).id)).toBe(p.id);
    expect(lentOut.value.size).toBe(0);
    // Back in the owner's window the strip is still there.
    inWindow("win_1");
    expect(lentOut.value.get("n")).toBe(p.id);
  });

  it("only the owner writes what the pane shows, so two windows with different params settle", () => {
    const p = lendOneToTwo();
    const writes = vi.spyOn(Storage.prototype, "setItem");
    const seen: (string | undefined)[] = [];
    for (let i = 0; i < 6; i++) {
      inWindow("win_1"); storageEvent();
      inWindow("win_2"); storageEvent();
      seen.push(liveNote(p.id));
    }
    expect(seen).toEqual(Array(6).fill("venues"));
    expect(liveWrites(writes)).toBe(0);
    expect(must(lentPane()).params).toEqual({ note: "venues" });
    // The owner navigates its pane: the record follows it once and then stays put while the windows keep waking each other.
    inWindow("win_1");
    layout.value = { ...layout.value, items: notes("dinner") };
    reconcilePaper();
    expect(liveNote(p.id)).toBe("dinner");
    const before = liveWrites(writes);
    for (let i = 0; i < 4; i++) { inWindow("win_2"); storageEvent(); inWindow("win_1"); storageEvent(); }
    expect(liveWrites(writes)).toBe(before);
    expect(liveNote(p.id)).toBe("dinner");
  });

  it("the owner still wears its strip and writes the record after its browser tab reloads", () => {
    beBrowserTab();
    sessionStorage.setItem(TAB_KEY, JSON.stringify({ key: "tab_o", self: browserSelf }));
    __resetPaperRoomsForTests(true); // the lab is on here: presence already named this tab once
    peerWindows.value = [peer];
    leaveRoom();
    layout.value = { mode: 2, items: notes("venues") };
    localStorage.setItem(PRESENCE_KEY, JSON.stringify({ [browserSelf]: { room: null, at: Date.now(), tab: "tab_o" }, win_2: { room: null, at: Date.now() } }));
    const r = lendToWindow({ itemId: "n", title: "Notes", windowId: "win_2" });
    if (!r.ok) throw new Error(r.message);
    expect(r.pass.window).toMatchObject({ from: browserSelf, fromTab: "tab_o" });
    // The tab reloads: the pass still names the id the tab had, and the tab's name.
    paper.value = { ...paper.value, passes: paper.value.passes.map((x) => (x.window ? { ...x, window: { ...x.window, from: "browser:before" } } : x)) };
    layout.value = { mode: 2, items: notes("dinner") };
    __resetPaperRoomsForTests(true);
    reconcilePaper();
    expect(selfTab()).toBe("tab_o");
    expect(lentOut.value.get("n")).toBe(r.pass.id);
    expect(liveNote(r.pass.id)).toBe("dinner");
  });

  it("a third window that only restored the same layout shows no strip and writes nothing", () => {
    const p = lendOneToTwo();
    const writes = vi.spyOn(Storage.prototype, "setItem");
    inWindow("win_3");
    expect(lentOut.value.size).toBe(0);
    expect(liveWrites(writes)).toBe(0);
    expect(liveNote(p.id)).toBe("venues");
  });

  it("a pass made before the record said who passed it still marks the pane in any window but the holder's", () => {
    const p = lendOneToTwo();
    paper.value = { ...paper.value, passes: paper.value.passes.map((x) => (x.window ? { ...x, window: { windowId: x.window.windowId, appId: x.window.appId, viewId: x.window.viewId } } : x)) };
    inWindow("win_3");
    expect(lentOut.value.get("n")).toBe(p.id);
    inWindow("win_2");
    expect(lentOut.value.size).toBe(0);
  });
});
