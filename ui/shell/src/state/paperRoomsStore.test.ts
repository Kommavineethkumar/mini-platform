// @vitest-environment happy-dom
// Passing paper on this device (state/paperRoomsStore.ts): a pane passed from one Room to another really moves. A lend shows in
// the other room as a view-only live view with a band and leaves at once when it ends (here, or from another window); a give
// moves it with an Undo; a copy is a new pane nothing links to yours.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { columns, type ViewItem } from "./layout";
import { SAVE_DELAY, __resetRoomsForTests, currentRoomId, enterRoom, leaveRoom, roomsState, saveAsRoom, updateRoom } from "./roomsStore";
import { apps, layout, peerWindows, toasts, winW } from "./store";
import { PAPER_KEY, askPending, canAskBack, endLend, paper, recordPass, resetPaperForTest, revoke, roomHolder, serialisePaper } from "./passingPaper";
import { placeInRoom } from "./paperRooms";
import {
  LIVE_KEY, PRESENCE_KEY, __resetPaperRoomsForTests, askBackHere, askedHere, borrowed, giveBackHere, keepHere, lendToWindow, lentOut, looseWindows, passToRoom, reconcilePaper, windowName,
} from "./paperRoomsStore";
import { lockedPanes } from "./paneLocks";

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
