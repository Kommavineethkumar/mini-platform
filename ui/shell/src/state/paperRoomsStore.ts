// Passing paper on this device (labs.paper): passing a pane to another Room really moves it, with no network. The pure part is
// state/paperRooms.ts; the record and "What crossed" are state/passingPaper.ts; Rooms keep their panes in state/roomsStore.ts.
//
//  - Lend: the pane joins the other room as a live view of yours. It follows your pane's view (the room you lent from saves it,
//    and the other room reads it), it takes no input unless the lend allows editing, and it carries a band naming the room it
//    came from with "Give it back". Ending the lend, giving it back or its end time takes it out of that room at once, in this
//    window and in any other window that shows the room (the record is followed across windows).
//  - Give: the pane leaves where it is and joins the other room. Undo, from its notice, puts it back.
//  - Copy: a new pane in the other room with the view as it is now. Nothing links it to yours.
//
// Round three: the owner's pane wears a dashed "Lent to" strip while it is lent (`lentOut`), with "Ask for it back" and End lend;
// the holder sees an ask on their band and answers it with their own press (`askedHere` for a given pane); and a lend can go to
// another window that is in no Room (each window says on this device whether it is in a room, `PRESENCE_KEY`). A lend follows
// the owner's pane through the room it was lent from or, when the owner's window shows the pane, through `LIVE_KEY`. For a lend
// to a window, the owner's window is the one that passed it (`ownerSide`): the window that holds it, or a third one that
// restored the same layout, shows a pane of the same view that is not the lent one, and wears no strip and writes no record.
//
// Round four: a give or a copy can go to such a window too, through the same record (`passToWindow`). That window opens it
// beside its panes and marks it opened (`landPass`); only then does a give leave the window it came from, with Undo on its
// notice. Until it opens there (that window full, in a room or closed) the giver keeps it, and What crossed can call it off. A
// browser tab gets a new window id on each reload, so each tab also names itself in a way that lasts across its reloads
// (`selfTab`, kept in the tab's session storage) and says it in `PRESENCE_KEY`; a pass to that tab carries the name, and the
// tab finds its pass again by it after a reload (the record then follows the new id). A duplicated tab starts with a copy of
// its original's session storage, so it takes a name of its own while the original is still open.
//
// Round eighteen: a give with "Keep a copy for me" to a room or a window can carry `kept`, a duplicate the app made on that press
// (frame/paperDuplicate.ts). The holder gets the pane as it was, and the giver's pane, the same frame, turns to the duplicate in
// place (`keepHere`), so a later "Delete the copy" reaches the frame that made it. Undo, or calling the give off, turns the pane
// back to what it showed and offers "Delete the copy" as a second press; nothing is deleted without it.
//
// Every pass is the person's own press in the pass dialog; this file never passes anything by itself. What it does unasked is
// keep the receiving side true to the record: show a pane that was passed into the room this window is in, take one out when
// its lend ends, and keep a view-only lend view only.
//
// With the lab off nothing of this runs. The record is the person's, kept on the device across sessions (state/passingPaper.ts,
// "saved on this device only"), so switching the lab off neither ends a lend nor edits the record: stored lends stay stored and
// inert, and take up again when the lab comes back. The one gate is `reconcilePaper`, which every other part of the store goes
// through (the effect below, the storage event, the end-time timer, each action's follow-up); it reads `labPaper`, and the
// effect reads it too so the switch itself, which another window learns through settings sync and not its own toggle, wakes
// it. On the way off, once, `standDown` tidies this window: a pane shown only because of an active lend is taken off the screen
// and out of its room as a lend's end would take it (the record is not marked ended; the room it left is noted in
// `PAUSED_KEY`), every lock and strip goes, what this window remembers about the record is dropped and the timers are
// cancelled. A pane the person owns is never moved: the owner keeps theirs, and a give or a copy that already landed is an
// ordinary pane. A give that has not landed in its window stays with the giver and lands once the lab is on. On the way back,
// a lend still in force is put back in its room and shown with its band; one whose end time passed meanwhile ends then.
// What a person can still press while off (a notice's Undo, `askBackHere`, `keepHere`, `giveBackHere`, `callOffHere`, and a
// new pass) says "Passing paper is off." and changes nothing, since finishing any of them takes the lab's own follow-up in
// the rooms and windows involved; "Go there" only enters a room, and "Delete the copy" asks the app to delete what it made, so
// both stay. Presence is the lab's too: no line is written, and the line already there is taken back.
import { batch, effect, signal } from "@preact/signals";
import { columns, dockOf, findItem, type Mode, type ViewItem } from "./layout";
import { paneKeyOf, viewAt, type PaneKey } from "./rooms";
import { currentRoom, currentRoomId, enterRoom, roomsState, updateRoom, UNDO_MS } from "./roomsStore";
import { apps, closeView, deliverParams, isAuxiliaryWindow, layout, maxPanes, openView, peerWindows, setLayout, toast } from "./store";
import { cleanPassedParams, findPlaced, placeInRoom, removeFromRoom, sourceParams, type Spot } from "./paperRooms";
import {
  askForBack, askPending, clearPlace, crossedOpen, giveBack, holderSees, isActiveLend, keepForNow, landPass, passPane, rebindPass, recordGiveBack, settlePaper, holderMayEdit, paper, passDialogFor, placedLive, recordPass,
  roomHolder, shiftPlaces, undoCopied, undoGiven, windowHolder, type Holder, type PanePass, type PanePlace, type PassMode, type WindowPlace,
} from "./passingPaper";
import type { DiscardAnswer } from "@mini/types/viewDuplicate";
import { browserSelf, selfWindowId, type RuntimePeer } from "./runtimeBus";
import { labPaper } from "./labSignals";
import { setLockedPanes } from "./paneLocks";
import { PREVIEW } from "./packPreview";

/** How a pane's source is named when it was in no room. */
export const LOOSE_NAME = "your panes outside a room";

/** The lent panes this window shows now: view item id -> pass id. Only for the room this window is in. */
export const borrowed = signal<ReadonlyMap<string, string>>(new Map());

/** The owner's panes this window shows that are lent now: view item id -> pass id (the dashed "Lent to" strip). */
export const lentOut = signal<ReadonlyMap<string, string>>(new Map());
/** Given panes this window shows whose giver asked for them back: view item id -> pass id. */
export const askedHere = signal<ReadonlyMap<string, string>>(new Map());

/** Each window of this Mini on this device says here whether it is in a room: window id -> { room, at }. */
export const PRESENCE_KEY = "mini.passingPaper.windows.v1";
/** The owner's view params of lends whose pane a window shows: pass id -> { params, at }. */
export const LIVE_KEY = "mini.passingPaper.live.v1";
/** In this window only: which views have shown each pass made to this window (newest last), so a reload does not open it twice. */
const WIN_HELD_KEY = "mini.passingPaper.winHeld";
/** In this window only: passes whose pane the person closed here, so a reload does not put it back. */
const WIN_GONE_KEY = "mini.passingPaper.winGone";
/** In this browser tab only: its own name, the same across its reloads, and the window id it last had. */
export const TAB_KEY = "mini.passingPaper.tab";
/** On this device: lends whose pane `standDown` took out of its room, pass id -> true, so the lab coming back puts it in again. */
export const PAUSED_KEY = "mini.passingPaper.paused.v1";
const MAX_HELD_IDS = 4;
const MAX_PRESENCE = 24;

/** What this window shows of each pass in its room (or, for a lend to this window, on its screen): pass id -> view item id. */
const held = new Map<string, string>();
/** Passes whose pane this window showed and the person then closed here: never put back by this window. */
const gone = new Set<string>();
/** The owner's view params a lend last followed, as JSON: pass id -> text. */
const followed = new Map<string, string>();
/** Gives from this window whose pane it has already taken off (or found gone) once the other window opened it. */
const tookOff = new Set<string>();
/** This browser tab's own name (undefined: not read yet). */
let tabName: string | null | undefined;
let expiry: ReturnType<typeof setTimeout> | undefined;
/** Whether this window has followed the record since the lab last came on, so that going off has something to tidy. */
let engaged = false;

/** What a person is told when they press something of the lab while it is off. */
const OFF = "“Lend or copy a pane” is off.";
/** Whether the lab is off; if so, says so. For the presses that can still arrive (a notice's Undo, an old button). */
function refusedOff(): boolean {
  if (labPaper.peek()) return false;
  toast(OFF, { icon: "info" });
  return true;
}

const fail = (message: string) => ({ ok: false as const, message });
const json = (v: unknown) => { try { return JSON.stringify(v ?? null); } catch { return "null"; } };

/**
 * Round fourteen, a real Copy: what the app behind the pane made when the person pressed Copy (`view.duplicate`, answered with
 * the params that open it and its name). The Copy pane opens that, not the same item. `discard` asks the app to delete it; it
 * is called only on the person's second press, after Undo took the pane back.
 */
export interface CopyOf {
  params: Record<string, unknown>;
  title: string;
  discard?: () => Promise<DiscardAnswer>;
}

export interface RoomPassInput {
  /** The view item id of the pane on screen (the dialog's `pane.key`). */
  itemId: string;
  /** The pane's name, as the log shows it. */
  title: string;
  mode: PassMode;
  roomId: string;
  canEdit?: boolean;
  until?: number;
  keepCopy?: boolean;
  /** A copy only: the duplicate the app made. Absent: the copy opens the same item, as before. */
  copy?: CopyOf;
  /** A give with `keepCopy` only: the duplicate the app made for the giver. Absent: the kept copy opens the same item. */
  kept?: CopyOf;
  /** Round twenty-eight: where in the room it lands (`landingSpots`), and that spot's words for the notice. Absent: as before. */
  spot?: Spot;
  where?: string;
  /** Round thirty: where the pane was being read (`view.position`), so it opens there. Absent: at its top, as before. */
  reading?: unknown;
}

/** The app's name, for "Copy of Queue notes is still in Notes." */
const appNameOf = (appId: string) => apps.peek().find((a) => a.id === appId)?.manifest.name ?? "its app";

/** The copy notice when the app made no duplicate: it says plainly that the copy opens the same item. */
const SAME_ITEM = "It opens the same item, not a duplicate.";

/** Gives from this window whose pane turned to a kept duplicate: pass id -> the pane, what it showed, and the duplicate. */
const keptSwaps = new Map<string, { itemId: string; was: unknown; kept: CopyOf }>();

/** Whether `params` still show what `want` opens: every field of `want` is the same there (an app may add its own fields). */
function shows(params: unknown, want: Record<string, unknown>): boolean {
  if (!params || typeof params !== "object") return false;
  const o = params as Record<string, unknown>;
  return Object.keys(want).every((k) => json(o[k]) === json(want[k]));
}

/** Turn a pane on screen to other view params in place: the same pane and frame, now showing `params`. */
function turnPane(itemId: string, params: unknown): void {
  const l = layout.peek();
  setLayout({ ...l, items: l.items.map((x) => (x.id === itemId ? { ...x, params } : x)) });
  deliverParams(itemId, params);
}

/** A give that kept a duplicate: the giver's pane turns to it, and this window remembers how to turn it back. */
function keepDuplicate(passId: string, item: ViewItem, kept: CopyOf): void {
  keptSwaps.set(passId, { itemId: item.id, was: item.params, kept });
  turnPane(item.id, kept.params);
}

/**
 * A give with a kept duplicate was undone or called off: the giver's pane turns back to what it showed, while it still shows the
 * duplicate, and a notice offers "Delete the copy" (a second press; nothing is deleted without it). False when this window
 * kept no duplicate for that give.
 */
function unkeepDuplicate(pass: PanePass, lead: string): boolean {
  const swap = keptSwaps.get(pass.id);
  if (!swap) return false;
  keptSwaps.delete(pass.id);
  const item = findItem(layout.peek(), swap.itemId);
  const back = !!item && item.appId === pass.pane.appId && item.viewId === pass.pane.viewId && shows(item.params, swap.kept.params);
  if (back) turnPane(swap.itemId, swap.was);
  const appName = appNameOf(pass.pane.appId);
  const what = pass.pane.title;
  const text = `${lead} ${back ? `${what} is back in its pane.` : "Its pane shows something else now, so it was left as it is."} “${swap.kept.title}” is still in ${appName}.`;
  const discard = swap.kept.discard;
  if (!discard) { toast(text, { icon: "check" }); return true; }
  toast(text, {
    icon: "check", action: "Delete the copy", ttl: UNDO_MS,
    onAction: () => {
      void discard().then(
        (r) => toast(r.deleted ? `Deleted “${swap.kept.title}” in ${appName}.` : `“${swap.kept.title}” stays in ${appName}.${r.reason ? ` ${r.reason}` : ""}`, { private: true, icon: r.deleted ? "check" : "info" }),
        () => toast(`${appName} did not answer. “${swap.kept.title}” stays there.`, { private: true, icon: "info" }),
      );
    },
  });
  return true;
}

/**
 * The Undo on a copy's notice, when the app made a duplicate: the copy's pane leaves where it went, and a second notice offers
 * to delete what the app made. Only that second press asks the app (`discard`); nothing is deleted otherwise.
 */
function undoCopyNotice(pass: PanePass, copy: CopyOf, where: string): () => void {
  return () => {
    if (refusedOff() || !undoCopied(pass.id).changed) return;
    reconcilePaper();
    const appName = appNameOf(pass.pane.appId);
    const kept = `Took the copy back from ${where}. “${copy.title}” is still in ${appName}.`;
    if (!copy.discard) { toast(kept, { icon: "check" }); return; }
    const discard = copy.discard;
    toast(kept, {
      icon: "check", action: "Delete the copy", ttl: UNDO_MS,
      onAction: () => {
        void discard().then(
          (r) => toast(r.deleted ? `Deleted “${copy.title}” in ${appName}.` : `“${copy.title}” stays in ${appName}.${r.reason ? ` ${r.reason}` : ""}`, { private: true, icon: r.deleted ? "check" : "info" }),
          () => toast(`${appName} did not answer. “${copy.title}” stays there.`, { private: true, icon: "info" }),
        );
      },
    });
  };
}

type Prepared<T> = { ok: true } & T | { ok: false; message: string };

/** The checks of a pass to a room, and where it would go. Changes nothing. */
function prepareRoom(i: RoomPassInput, now: number): Prepared<{ target: ReturnType<typeof roomsState.peek>["rooms"][number]; l: typeof layout.value; item: ViewItem; placed: Extract<ReturnType<typeof placeInRoom>, { ok: true }>; cur: ReturnType<typeof currentRoom.peek>; key: PaneKey | null }> {
  if (!labPaper.peek()) return fail(OFF);
  const target = roomsState.peek().rooms.find((r) => r.id === i.roomId);
  if (!target) return fail("That room is no longer here.");
  if (target.id === currentRoomId.peek()) return fail(`The pane is already in ${target.name}.`);
  const l = layout.peek();
  const item = findItem(l, i.itemId);
  if (!item) return fail("That pane is no longer open.");
  if (borrowed.peek().has(item.id)) return fail("This pane is lent to this room. Only the room it came from can pass it on.");
  const params = i.mode === "copy" && i.copy ? i.copy.params : item.params;
  const placed = placeInRoom(target, { appId: item.appId, viewId: item.viewId, params }, now, i.spot);
  if (!placed.ok) return fail(placed.message);
  const cur = currentRoom.peek();
  const key = cur ? paneKeyOf(l, item.id, maxPanes.peek() as Mode) : null;
  // The same pane of this room, lent before this window last opened the room (its view has a new id since).
  const lentNow = cur && key && i.mode !== "copy" ? paper.peek().passes.find((p) => p.mode === "lend" && placedLive(p, now) && p.from?.roomId === cur.id && p.from.key === key && p.pane.appId === item.appId && p.pane.viewId === item.viewId) : undefined;
  if (lentNow) return fail(`Already lent to ${lentNow.holder.name}. End the lend first.`);
  return { ok: true, target, l, item, placed, cur, key };
}

/** Whether the record would take this pass (a pane given away, a lend standing). Changes nothing. */
function recordProblem(item: ViewItem, title: string, mode: PassMode, holder: Holder, now: number): string | null {
  const r = passPane(paper.peek(), { pane: { key: item.id, appId: item.appId, viewId: item.viewId, title }, mode, holder }, now, () => "check");
  return r.ok ? null : r.message;
}

/**
 * Whether a pass to a room or a window would go through, without changing anything: asked before the app is asked to make a
 * duplicate for a Copy, so nothing is made for a pass that would be refused.
 */
export function passProblem(i: { itemId: string; title: string; mode: PassMode; spot?: Spot } & ({ roomId: string } | { windowId: string }), now = Date.now()): string | null {
  if ("roomId" in i) {
    const p = prepareRoom(i, now);
    return p.ok ? recordProblem(p.item, i.title, i.mode, roomHolder(p.target), now) : p.message;
  }
  const p = prepareWindow(i, now);
  return p.ok ? recordProblem(p.item, i.title, i.mode, windowHolder({ windowId: p.peer.windowId, name: windowName(p.peer) }), now) : p.message;
}

/**
 * Pass a pane on screen to another room, on the person's press: placed in that room's arrangement, recorded in "What crossed",
 * and for a give taken off the screen with an Undo. Refused (nothing changes) when the room is gone, is the one this window is
 * in, is full, or the record refuses it (a pane already lent, or given away).
 */
export function passToRoom(i: RoomPassInput, now = Date.now()): { ok: true; pass: PanePass } | { ok: false; message: string } {
  const prep = prepareRoom(i, now);
  if (!prep.ok) return prep;
  const { target, l, item, placed, cur, key } = prep;
  const copy = i.mode === "copy" ? i.copy : undefined;
  const kept = i.mode === "give" && i.keepCopy ? i.kept : undefined;
  const r = recordPass({
    pane: { key: item.id, appId: item.appId, viewId: item.viewId, title: i.title },
    mode: i.mode, holder: roomHolder(target), canEdit: i.canEdit, until: i.until, keepCopy: i.keepCopy, params: copy ? copy.params : item.params,
    ...(kept ? { keptAs: { title: kept.title, params: kept.params } } : {}),
    place: placed.place, from: cur ? { name: cur.name, ...(key ? { roomId: cur.id, key } : {}) } : { name: LOOSE_NAME },
    ...(i.reading !== undefined ? { reading: i.reading } : {}),
  }, now);
  if (!r.ok) return fail(r.message);
  updateRoom(target.id, () => placed.room);
  // A column put in beside a pane moved the panes after it along: the record's other keys for that room follow them.
  if (placed.place.inserted) shiftPlaces(target.id, Number(placed.place.key.slice(1)), 1, r.pass.id);
  const what = r.pass.pane.title;
  const at = i.where ? `, ${i.where.charAt(0).toLowerCase()}${i.where.slice(1)}` : "";
  if (i.mode === "give") {
    const back = !i.keepCopy ? takeOff(item, l) : null;
    if (kept) keepDuplicate(r.pass.id, item, kept);
    const said = kept ? `Gave ${what} to ${target.name}${at}. You kept “${kept.title}”.` : i.keepCopy ? `Gave ${what} to ${target.name}${at}. You kept a copy. ${SAME_ITEM}` : `Gave ${what} to ${target.name}${at}.`;
    toast(said, {
      icon: "users", action: "Undo", ttl: UNDO_MS,
      onAction: () => {
        if (refusedOff() || !undoGiven(r.pass.id).changed) return;
        back?.(); reconcilePaper();
        if (!unkeepDuplicate(r.pass, `Took it back from ${target.name}.`)) toast(`${what} is back.`, { private: true, icon: "check" });
      },
    });
  } else if (copy) {
    toast(`Copied ${what} into ${target.name}${at} as “${copy.title}”.`, { private: true, icon: "users", action: "Undo", ttl: UNDO_MS, onAction: undoCopyNotice(r.pass, copy, target.name) });
  } else {
    const said = i.mode === "lend" ? `Lent ${what} to ${target.name}${at}.` : `Copied ${what} into ${target.name}${at}. ${SAME_ITEM}`;
    toast(said, { icon: "users", action: "Go there", onAction: () => { enterRoom(target.id); } });
  }
  reconcilePaper(now);
  return { ok: true, pass: r.pass };
}

/** Take a given pane off the screen; the function returned puts it back where it was (Undo). */
function takeOff(item: ViewItem, l: typeof layout.value): () => void {
  const key = paneKeyOf(l, item.id, maxPanes.peek() as Mode);
  closeView(item.id);
  return () => {
    const spec = { appId: item.appId, viewId: item.viewId, params: item.params, newInstance: true };
    if (key === "dock") openView({ ...spec, slot: "dock" });
    else if (key === "side") openView({ ...spec, slot: "sidebar-panel" });
    else openView({ ...spec, slot: "pane", index: key ? Number(key.slice(1)) : undefined });
  };
}

/** The band's "Give it back": the holder ends a lend on this device. */
export function giveBackHere(passId: string): boolean {
  if (refusedOff()) return false;
  const g = paper.peek().passes.find((x) => x.id === passId);
  if (g?.mode === "give") return giveBackGiven(g);
  const r = giveBack(passId);
  if (r.changed) {
    const p = paper.peek().passes.find((x) => x.id === passId);
    reconcilePaper();
    if (p) toast(`Gave ${p.pane.title} back to ${p.from?.name ?? "its owner"}.`, { private: true, icon: "check" });
  } else toast(r.message, { icon: "info" });
  return r.changed;
}

/**
 * Keep this window true to the record: a pass whose lend ended (or whose give was undone) leaves its room and this screen; a
 * pane passed into the room this window is in shows here; a lend follows its owner's pane and stays view only unless it may
 * be edited. Safe to call any time; it changes nothing when everything already matches. This is the lab's gate: with it off,
 * nothing here runs, and the first call after it went off is the one tidy (`standDown`).
 */
export function reconcilePaper(now = Date.now()): void {
  if (isAuxiliaryWindow) return;
  if (!labPaper.peek()) { standDown(now); return; }
  engaged = true;
  settlePaper(now);
  const s = paper.peek();
  takeUpPaused(s.passes, now);
  const roomId = currentRoomId.peek();
  let next = Infinity;
  for (const p of s.passes) {
    if (p.mode === "lend" && p.until !== undefined && holderSees(p, now)) next = Math.min(next, p.until);
    if (p.place) placeHere(p.id, p.place, placedLive(p, now), roomId, now, true);
    if (p.back) placeHere(`${p.id}:back`, p.back, true, roomId, now, false);
    if (p.window) { windowHere(p, roomId, now); if (p.mode === "give") leaveGiver(p, now); }
    if (p.mode === "lend" && holderSees(p, now)) follow(p);
  }
  publish(now);
  clearTimeout(expiry);
  expiry = next < Infinity ? setTimeout(() => reconcilePaper(), Math.min(Math.max(0, next - now) + 20, 86_400_000)) : undefined;
}

/**
 * Take a passed pane out of its room (`removeFromRoom`). When it went in as a column beside a pane and is still there, the panes
 * after it move back, and the record's other keys for that room move with them. Whether the room changed.
 */
function takeOutOfRoom(place: PanePlace, passId: string, now: number): boolean {
  const room = roomsState.peek().rooms.find((r) => r.id === place.roomId);
  const col = /^c\d$/.test(place.key) ? Number(place.key.slice(1)) : -1;
  const closes = !!room && !!place.inserted && !!place.grew && col >= 0 && room.layout.mode > 1 && col < room.layout.mode - 1 && findPlaced(room, place) === place.key;
  const did = updateRoom(place.roomId, (r) => removeFromRoom(r, place, now));
  if (did && closes) shiftPlaces(place.roomId, col + 1, -1, passId);
  return !!did;
}

/** The lab came back: a lend still in force whose pane `standDown` took out of its room goes in again, as it first went in. */
function takeUpPaused(passes: readonly PanePass[], now: number): void {
  const paused = readMap(PAUSED_KEY);
  const ids = Object.keys(paused);
  if (!ids.length) return;
  for (const id of ids) {
    const p = passes.find((x) => x.id === id);
    const place = p?.place;
    if (!p || !place || place.cleared || !placedLive(p, now)) continue;
    const target = roomsState.peek().rooms.find((r) => r.id === place.roomId);
    if (!target || findPlaced(target, place)) continue;
    const placed = placeInRoom(target, { appId: place.appId, viewId: place.viewId, params: ownerParams(p) }, now);
    if (placed.ok) updateRoom(target.id, () => placed.room);
  }
  writeMap(PAUSED_KEY, {});
}

/**
 * The lab went off. The one tidy: what this window shows only because of an active lend leaves the screen, and the room it was
 * lent into takes it out as a lend's end would (noted in `PAUSED_KEY`, so it goes back in with the lab); the record is not
 * touched. Locks and strips go, what this window remembers about the record is dropped, and the timers stop. Safe to call
 * again; it does nothing when the lab was never followed here.
 */
function standDown(now: number): void {
  clearTimeout(queued); queued = undefined;
  clearTimeout(expiry); expiry = undefined;
  if (!engaged) return;
  engaged = false;
  const paused = readMap(PAUSED_KEY);
  let took = false;
  for (const p of paper.peek().passes) {
    if (!isActiveLend(p, now)) continue;
    const place = p.place;
    if (place && !place.cleared) {
      const id = held.get(p.id);
      if (id !== undefined && findItem(layout.peek(), id)) closeView(id);
      if (takeOutOfRoom(place, p.id, now)) { paused[p.id] = true; took = true; }
    } else if (p.window) closeShown(p.id, holdsHere(p.window));
  }
  held.clear(); followed.clear();
  if (took) writeMap(PAUSED_KEY, paused);
  batch(() => {
    borrowed.value = new Map(); askedHere.value = new Map(); lentOut.value = new Map();
    setLockedPanes(new Set());
  });
}

/** Take off this screen the pane that shows a pass to this window, and forget it: not the person's closing, so it may open again. */
function closeShown(hid: string, mine: boolean): void {
  const l = layout.peek();
  const id = held.get(hid) ?? (mine ? shownIds(hid).find((x) => findItem(l, x)) : undefined);
  held.delete(hid); followed.delete(hid);
  if (mine) winHeld(hid, null);
  if (id !== undefined && findItem(l, id)) closeView(id);
}

/**
 * One pane a pass put in a room (`hid` is the pass id, or the pass id and ":back" for a give that went back): out of the room
 * and off this screen once it is no longer live; on this screen while this window shows that room.
 */
function placeHere(hid: string, place: PanePlace, live: boolean, roomId: string | null, now: number, forward: boolean): void {
  const maxCols = maxPanes.peek() as Mode;
  if (!live) {
    const id = held.get(hid);
    held.delete(hid); followed.delete(hid);
    if (id !== undefined && findItem(layout.peek(), id)) closeView(id);
    if (forward && !place.cleared) { takeOutOfRoom(place, hid, now); clearPlace(hid); }
    return;
  }
  if (place.roomId !== roomId) { held.delete(hid); followed.delete(hid); return; }
  const l = layout.peek();
  const shown = held.get(hid);
  // Off this screen (closed here, or a zoom or a re-entry gave it a new view): look for it again, but never put back by
  // this window a pane the person closed here.
  if (shown !== undefined && !findItem(l, shown)) { held.delete(hid); followed.delete(hid); gone.add(hid); }
  if (held.has(hid)) return;
  const room = roomsState.peek().rooms.find((r) => r.id === roomId);
  const key = room ? findPlaced(room, place) : null;
  if (!key) return;
  const at = viewAt(l, key, maxCols);
  // A zoomed room shows one pane alone, in the first column.
  const same = l.items.filter((x) => x.appId === place.appId && x.viewId === place.viewId);
  const v = at && at.appId === place.appId && at.viewId === place.viewId ? at : room?.zoom && same.length === 1 ? same[0] : undefined;
  if (v) { held.set(hid, v.id); return; }
  if (gone.has(hid)) return;
  // Never over a pane of the person's: only into an empty column, a new one, or an empty dock.
  if (key === "dock" ? !dockOf(l) : key.startsWith("c") && Number(key.slice(1)) < maxCols && (columns(l).length < l.mode || l.mode < Math.min(3, maxCols))) {
    // Passed in while this window shows the room (another window pressed Hand across): put it on screen here too.
    const params = room ? sourceParams(room, { key, appId: place.appId, viewId: place.viewId })?.params : undefined;
    // A column put in beside a pane goes in between, as in the room; any other goes in its own column.
    const where = key === "dock" ? { slot: "dock" as const } : place.inserted ? { slot: "pane" as const, index: Number(key.slice(1)) } : { slot: "pane" as const, column: Number(key.slice(1)), placement: "beside" as const };
    const id = openView({ appId: place.appId, viewId: place.viewId, params, newInstance: true, ...where });
    if (id) held.set(hid, id); else gone.add(hid);
  }
}

/**
 * A pass to a window: shown on that window's screen beside its panes while the window is in no room. A lend stays while it lasts
 * and is taken off once it ends. A give or a copy opens there once (`landPass`) and is then that window's own pane; a give that
 * is undone or handed back leaves it again. Never over a pane of the person's: when the window has no free column it waits.
 */
function windowHere(p: PanePass, roomId: string | null, now: number): void {
  const w = p.window!;
  const hid = p.id;
  const mine = holdsHere(w);
  if (!holderSees(p, now)) { closeShown(hid, mine); return; }
  if (!mine || roomId !== null) { held.delete(hid); followed.delete(hid); return; }
  // Found again under a new window id (this browser tab reloaded): the record follows.
  if (w.windowId !== selfWindowId()) rebindPass(hid, selfWindowId());
  const l = layout.peek();
  const before = held.get(hid);
  const found = before !== undefined && findItem(l, before) ? before : shownIds(hid).find((x) => findItem(l, x));
  if (found !== undefined) {
    held.set(hid, found);
    if (p.mode !== "lend" && w.landedAt === undefined) landPass(hid, now);
    return;
  }
  // It was on this screen and is not now: the person closed it here. Never put back by this window, even after a reload.
  if (before !== undefined) { held.delete(hid); followed.delete(hid); winHeld(hid, null); markGone(hid); }
  if (gone.has(hid) || wasGone(hid)) return;
  // A give or a copy opened here once is this window's own pane: never opened a second time.
  if (p.mode !== "lend" && w.landedAt !== undefined) return;
  // Still loading this window's apps and layout: wait, so a pane the saved layout brings back is found, not opened twice.
  if (!apps.peek().length) return;
  const maxCols = maxPanes.peek() as Mode;
  if (columns(l).length >= Math.min(3, maxCols)) return;
  const params = p.mode === "lend" ? ownerParams(p) : w.params;
  const id = openView({ appId: w.appId, viewId: w.viewId, params, newInstance: true, slot: "pane", placement: "beside" });
  if (!id) { gone.add(hid); return; }
  held.set(hid, id); winHeld(hid, id);
  if (p.mode !== "lend") landPass(hid, now);
}

/**
 * The giving window's side of a give to another window: once that window opened it, the pane leaves here, with Undo on its
 * notice while the give is fresh. A kept copy stays. Until it opens there nothing leaves.
 */
function leaveGiver(p: PanePass, now: number): void {
  const w = p.window!;
  if (p.keptCopy || w.landedAt === undefined || !holderSees(p, now) || tookOff.has(p.id) || !sentFromHere(w)) return;
  tookOff.add(p.id);
  const l = layout.peek();
  const item = findItem(l, p.pane.key);
  if (!item || item.appId !== p.pane.appId || item.viewId !== p.pane.viewId) return;
  const back = takeOff(item, l);
  const what = p.pane.title;
  if (now - w.landedAt > UNDO_MS) { toast(`${what} went to ${p.holder.name}.`, { private: true, icon: "users" }); return; }
  toast(`Gave ${what} to ${p.holder.name}.`, { private: true,
    icon: "users", action: "Undo", ttl: UNDO_MS,
    onAction: () => { if (!refusedOff() && undoGiven(p.id).changed) { back(); reconcilePaper(); toast(`${what} is back.`, { private: true, icon: "check" }); } },
  });
}

/** A window that is open now, other than this one: it says so on the runtime bus, or has a line in `PRESENCE_KEY`. */
function alive(windowId: string): boolean {
  if (windowId === selfWindowId()) return true;
  return peerWindows.peek().some((p) => p.windowId === windowId) || windowId in readMap(PRESENCE_KEY);
}

/**
 * Whether this window holds a pass to a window: it has that window's id, or it is the browser tab the pass went to under an
 * id it had before a reload (the same tab name, and no open window has the old id).
 */
function holdsHere(w: WindowPlace): boolean {
  if (w.windowId === selfWindowId()) return true;
  const tab = selfTab();
  return !!tab && w.tab === tab && !alive(w.windowId);
}

/** Whether a pass to a window was made from this window (or from this browser tab before a reload). */
function sentFromHere(w: WindowPlace): boolean {
  if (w.from === selfWindowId()) return true;
  const tab = selfTab();
  return !!tab && w.fromTab === tab && (!w.from || !alive(w.from));
}

/**
 * Whether this window is the owner's side of a lend: the one whose pane wears the "Lent to" strip and tells the holder what it
 * shows. A lend to a room: any window that shows the pane (the room is what is shared). A lend to a window: only the window
 * that passed it, found by id or by its tab's name; never the window that holds it, which may show a pane of the same view
 * from its own restored layout, nor a third window that did the same. A pass made before the record named who passed it has
 * no such window to find, so any window but the holder's is its owner's side, as it was.
 */
function ownerSide(p: PanePass): boolean {
  const w = p.window;
  if (!w) return true;
  if (holdsHere(w)) return false;
  return w.from === undefined && w.fromTab === undefined ? true : sentFromHere(w);
}

/**
 * This browser tab's own name on this device, the same across its reloads; null in a desktop window, whose id already lasts.
 * Kept in the tab's session storage with the window id it had. A duplicated tab copies that storage while its original is
 * still open (the original's line is still in `PRESENCE_KEY`; a reload takes its own line out as the page goes), so it takes
 * a name of its own.
 */
export function selfTab(): string | null {
  if (selfWindowId() !== browserSelf) return null;
  if (tabName !== undefined) return tabName;
  let saved: { key?: unknown; self?: unknown } = {};
  try { saved = (JSON.parse(sessionStorage.getItem(TAB_KEY) ?? "{}") as typeof saved) ?? {}; } catch { saved = {}; }
  const prev = typeof saved.self === "string" ? saved.self : null;
  const copied = prev !== null && prev !== browserSelf && prev in readMap(PRESENCE_KEY);
  tabName = typeof saved.key === "string" && saved.key && !copied ? saved.key.slice(0, 80) : `tab_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
  if (!PREVIEW) try { sessionStorage.setItem(TAB_KEY, JSON.stringify({ key: tabName, self: browserSelf })); } catch { /* private mode */ }
  return tabName;
}

function readSession<T>(key: string, empty: T): T {
  try { const v = JSON.parse(sessionStorage.getItem(key) ?? "null") as unknown; return v && typeof v === "object" ? (v as T) : empty; } catch { return empty; }
}
function writeSession(key: string, v: unknown): void {
  if (PREVIEW) return; // a pack preview writes none of the person's storage
  try { sessionStorage.setItem(key, JSON.stringify(v)); } catch { /* private mode */ }
}

/** The views that have shown a pass in this window, newest last. */
function shownIds(passId: string): string[] {
  const v = readSession<Record<string, unknown>>(WIN_HELD_KEY, {})[passId];
  return (Array.isArray(v) ? v : typeof v === "string" ? [v] : []).filter((x): x is string => typeof x === "string").reverse();
}

/** Remember (`id`) or forget (`null`) the views that show a pass in this window, kept for this window only. */
function winHeld(passId: string, id: string | null): void {
  const map = readSession<Record<string, unknown>>(WIN_HELD_KEY, {});
  if (id === null) delete map[passId];
  else map[passId] = [...shownIds(passId).reverse().filter((x) => x !== id), id].slice(-MAX_HELD_IDS);
  writeSession(WIN_HELD_KEY, map);
}

function markGone(passId: string): void {
  gone.add(passId);
  const list = readSession<unknown[]>(WIN_GONE_KEY, []).filter((x): x is string => typeof x === "string" && x !== passId);
  writeSession(WIN_GONE_KEY, [...list, passId].slice(-200));
}
const wasGone = (passId: string) => { const v = readSession<unknown[]>(WIN_GONE_KEY, []); return Array.isArray(v) && v.includes(passId); };

function readMap(key: string): Record<string, unknown> {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch { return {}; }
}
function writeMap(key: string, map: Record<string, unknown>): void {
  if (PREVIEW) return; // a pack preview shares the person's storage and is no window to lend to
  try { localStorage.setItem(key, JSON.stringify(map)); } catch { /* storage full or blocked */ }
}

interface Live { params: unknown; at: number }
const liveOf = (v: unknown): Live | undefined =>
  v && typeof v === "object" && typeof (v as Live).at === "number" ? { params: (v as Live).params ?? undefined, at: (v as Live).at } : undefined;

/**
 * The owner's view params for a lend, whichever is newer: what a window showing the owner's pane last wrote, or what the room it
 * was lent from keeps (a window that left the room stops writing, and the room's later saves win).
 */
function ownerParams(p: PanePass): unknown {
  const live = liveOf(readMap(LIVE_KEY)[p.id]);
  const from = p.from;
  const at = p.place ?? p.window;
  const owner = from?.roomId && from.key && at ? roomsState.peek().rooms.find((r) => r.id === from.roomId) : undefined;
  const src = owner && from?.key && at ? sourceParams(owner, { key: from.key, appId: at.appId, viewId: at.viewId }) : undefined;
  if (live && (!src || !owner || live.at > owner.updatedAt)) return live.params;
  return src?.params;
}

/** A lend shows its owner's pane: when the owner's view of it changes, the lent pane takes it too. */
function follow(p: PanePass): void {
  const id = held.get(p.id);
  if (!id) return;
  const params = ownerParams(p);
  const text = json(params);
  const last = followed.get(p.id);
  followed.set(p.id, text);
  if (last === undefined || last === text) return;
  const l = layout.peek();
  const item = findItem(l, id);
  if (!item || json(item.params) === text) return;
  setLayout({ ...l, items: l.items.map((x) => (x.id === id ? { ...x, params } : x)) });
  deliverParams(id, params);
}

function publish(now: number): void {
  const map = new Map<string, string>();
  const asked = new Map<string, string>();
  const locked = new Set<string>();
  const passes = paper.peek().passes;
  const byId = new Map(passes.map((p) => [p.id, p]));
  for (const [hid, id] of held) {
    const p = byId.get(hid);
    if (!p) continue;
    if (p.mode === "give" && askPending(p, now)) asked.set(id, hid);
    if (p.mode !== "lend") continue;
    map.set(id, hid);
    if (!holderMayEdit(p, now)) locked.add(id);
  }
  // The owner's side: an active lend whose pane this window shows (the same view, or the same pane of the room it came from).
  const l = layout.peek();
  const roomId = currentRoomId.peek();
  const mine = new Set(held.values());
  const out = new Map<string, string>();
  const live = readMap(LIVE_KEY);
  let liveChanged = false;
  for (const p of passes) {
    if (!isActiveLend(p, now)) { if (p.id in live) { delete live[p.id]; liveChanged = true; } continue; }
    if (!ownerSide(p)) continue;
    const same = (v: { appId: string; viewId: string } | undefined) => !!v && v.appId === p.pane.appId && v.viewId === p.pane.viewId;
    let v = findItem(l, p.pane.key);
    if (!same(v) && roomId && p.from?.roomId === roomId && p.from.key) v = viewAt(l, p.from.key as PaneKey, maxPanes.peek() as Mode);
    if (!v || !same(v) || mine.has(v.id) || out.has(v.id)) continue;
    out.set(v.id, p.id);
    // Tell the holder's window what the owner's pane shows now (only for a lend that went somewhere on this device).
    if (p.place || p.window) {
      const params = cleanPassedParams(v.params);
      const was = liveOf(live[p.id]);
      if (!was || json(was.params) !== json(params)) { live[p.id] = { params: params ?? null, at: now }; liveChanged = true; }
    }
  }
  if (liveChanged) writeMap(LIVE_KEY, live);
  const same = (a: ReadonlyMap<string, string>, b: Map<string, string>) => a.size === b.size && [...b].every(([k, v]) => a.get(k) === v);
  batch(() => {
    if (!same(borrowed.peek(), map)) borrowed.value = map;
    if (!same(askedHere.peek(), asked)) askedHere.value = asked;
    if (!same(lentOut.peek(), out)) lentOut.value = out;
    setLockedPanes(locked);
  });
}

// Follow the record, the room this window is in, the rooms and the screen. The work runs a moment later, outside the effect,
// since it may change the screen it reads.
let queued: ReturnType<typeof setTimeout> | undefined;
const queue = () => { clearTimeout(queued); queued = setTimeout(() => { queued = undefined; reconcilePaper(); }, 0); };
effect(() => {
  // Off, this reads the switch alone: the work waits for it, and the first run after it went off is the tidy.
  if (!labPaper.value) {
    // An open "Pass this pane" or "What crossed" goes with the switch for good: it must not come back, with a pane and a
    // Room picked some time ago, when the lab is next turned on.
    if (passDialogFor.peek()) passDialogFor.value = null;
    if (crossedOpen.peek()) crossedOpen.value = false;
    if (engaged) queue();
    return;
  }
  void paper.value; void currentRoomId.value; void roomsState.value; void layout.value;
  queue();
});
// The owner's window wrote what a lent pane shows now: follow it.
if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === LIVE_KEY) queue(); });
// Say on this device whether this window is in a room, so another window can offer to lend to it only while it is in none.
// With the lab off this window writes no line, and takes back one it wrote while the lab was on.
effect(() => {
  const room = currentRoomId.value;
  if (isAuxiliaryWindow) return;
  if (labPaper.value) sayPresence(room); else dropPresence();
});
// A browser tab takes its line out as the page goes, so after a reload it is told apart from a duplicated tab (`selfTab`), and
// says it again if the page comes back from the back-forward cache.
if (typeof window !== "undefined" && !isAuxiliaryWindow) {
  window.addEventListener("pagehide", () => { if (selfWindowId() === browserSelf) dropPresence(); });
  window.addEventListener("pageshow", (e) => { if ((e as PageTransitionEvent).persisted && labPaper.peek()) sayPresence(currentRoomId.peek()); });
}

/** Take this window's line out of `PRESENCE_KEY`. */
export function dropPresence(): void {
  const map = readMap(PRESENCE_KEY);
  if (!(selfWindowId() in map)) return;
  delete map[selfWindowId()];
  writeMap(PRESENCE_KEY, map);
}

/** Write this window's line in `PRESENCE_KEY`, keeping only the newest few windows. */
export function sayPresence(room: string | null, now = Date.now()): void {
  // A theme-pack preview page is a picture of the chrome, not a window: it writes nothing about itself.
  if (typeof location !== "undefined" && new URLSearchParams(location.search).has("preview")) return;
  const map = readMap(PRESENCE_KEY);
  const tab = selfTab();
  map[selfWindowId()] = { room, at: now, ...(tab ? { tab } : {}) };
  const keep = Object.entries(map).filter(([, v]) => v && typeof v === "object" && typeof (v as { at?: unknown }).at === "number")
    .sort((a, b) => (b[1] as { at: number }).at - (a[1] as { at: number }).at).slice(0, MAX_PRESENCE);
  writeMap(PRESENCE_KEY, Object.fromEntries(keep));
}

/** A window's name in the pass dialog and on the strip. */
export function windowName(peer: Pick<RuntimePeer, "title" | "main" | "windowId">): string {
  if (peer.main || peer.windowId === "main") return "Main window";
  const t = peer.title.trim();
  return t && t !== "Window" ? `${t} window` : "Another window";
}

/** Other windows of this Mini that are open now and said they are in no room: the windows a pane can be lent to. */
export function looseWindows(peers: readonly RuntimePeer[] = peerWindows.peek()): RuntimePeer[] {
  const map = readMap(PRESENCE_KEY);
  const self = selfWindowId();
  return peers.filter((p) => {
    const v = map[p.windowId] as { room?: unknown } | undefined;
    return p.windowId !== self && !!v && typeof v === "object" && v.room === null;
  });
}

export interface WindowPassInput { itemId: string; title: string; windowId: string; mode?: PassMode; canEdit?: boolean; until?: number; keepCopy?: boolean; copy?: CopyOf; kept?: CopyOf; reading?: unknown }
export type WindowLendInput = Omit<WindowPassInput, "mode" | "keepCopy" | "copy" | "kept">;

/** The checks of a pass to a window. Changes nothing. */
function prepareWindow(i: { itemId: string; windowId: string; mode?: PassMode }, now: number): Prepared<{ peer: RuntimePeer; l: typeof layout.value; item: ViewItem; cur: ReturnType<typeof currentRoom.peek>; key: PaneKey | null }> {
  if (!labPaper.peek()) return fail(OFF);
  const mode = i.mode ?? "lend";
  const peer = peerWindows.peek().find((p) => p.windowId === i.windowId);
  if (!peer) return fail("That window is closed.");
  if (!looseWindows([peer]).length) return fail(`That window is in a room now. ${mode === "lend" ? "Lend" : "Pass"} it to the room instead.`);
  const l = layout.peek();
  const item = findItem(l, i.itemId);
  if (!item) return fail("That pane is no longer open.");
  if (borrowed.peek().has(item.id)) return fail("This pane is lent to this room. Only the room it came from can pass it on.");
  const cur = currentRoom.peek();
  const key = cur ? paneKeyOf(l, item.id, maxPanes.peek() as Mode) : null;
  const lentNow = cur && key && mode !== "copy" ? paper.peek().passes.find((p) => isActiveLend(p, now) && p.from?.roomId === cur.id && p.from.key === key && p.pane.appId === item.appId && p.pane.viewId === item.viewId) : undefined;
  if (lentNow) return fail(`Already lent to ${lentNow.holder.name}. End the lend first.`);
  return { ok: true, peer, l, item, cur, key };
}

/**
 * Pass a pane on screen to another window that is in no room, on the person's press. The record follows to that window through
 * the storage event, and that window opens it beside its panes. A lend stays linked and leaves when it ends; a give leaves this
 * window once that window opened it (Undo on its notice), unless a copy is kept; a copy is a new pane there, linked to nothing.
 * Refused when the window is closed or in a room now.
 */
export function passToWindow(i: WindowPassInput, now = Date.now()): { ok: true; pass: PanePass } | { ok: false; message: string } {
  const mode = i.mode ?? "lend";
  const prep = prepareWindow(i, now);
  if (!prep.ok) return prep;
  const { peer, item, cur, key } = prep;
  const copy = mode === "copy" ? i.copy : undefined;
  const name = windowName(peer);
  const said = readMap(PRESENCE_KEY)[peer.windowId] as { tab?: unknown } | undefined;
  const tab = typeof said?.tab === "string" && said.tab ? said.tab : undefined;
  const myTab = selfTab();
  const keepCopy = mode === "give" && i.keepCopy === true;
  const kept = keepCopy ? i.kept : undefined;
  const r = recordPass({
    pane: { key: item.id, appId: item.appId, viewId: item.viewId, title: i.title },
    mode, holder: windowHolder({ windowId: peer.windowId, name }), canEdit: i.canEdit, until: mode === "lend" ? i.until : undefined, keepCopy, params: copy ? copy.params : item.params,
    ...(kept ? { keptAs: { title: kept.title, params: kept.params } } : {}),
    window: { windowId: peer.windowId, appId: item.appId, viewId: item.viewId, ...(tab ? { tab } : {}), from: selfWindowId(), ...(myTab ? { fromTab: myTab } : {}) },
    from: cur ? { name: cur.name, ...(key ? { roomId: cur.id, key } : {}) } : { name: LOOSE_NAME },
    ...(i.reading !== undefined ? { reading: i.reading } : {}),
  }, now);
  if (!r.ok) return fail(r.message);
  const what = r.pass.pane.title;
  if (mode === "lend") toast(`Lent ${what} to ${name}.`, { private: true, icon: "users" });
  else if (copy) toast(`Copied ${what} to ${name} as “${copy.title}”.`, { private: true, icon: "users", action: "Undo", ttl: UNDO_MS, onAction: undoCopyNotice(r.pass, copy, name) });
  else if (mode === "copy") toast(`Copied ${what} to ${name}. ${SAME_ITEM}`, { private: true, icon: "users" });
  else if (keepCopy) {
    if (kept) keepDuplicate(r.pass.id, item, kept);
    toast(kept ? `Gave ${what} to ${name}. You kept “${kept.title}”.` : `Gave ${what} to ${name}. You kept a copy. ${SAME_ITEM}`, { private: true,
      icon: "users", action: "Undo", ttl: UNDO_MS,
      onAction: () => {
        if (refusedOff() || !undoGiven(r.pass.id).changed) return;
        reconcilePaper();
        if (!unkeepDuplicate(r.pass, `Took it back from ${name}.`)) toast(`${what} is back with you only.`, { private: true, icon: "check" });
      },
    });
  } else toast(`Giving ${what} to ${name}. It leaves here once that window opens it.`, { private: true, icon: "users" });
  reconcilePaper(now);
  return { ok: true, pass: r.pass };
}

/**
 * Round thirty: the pass this window shows as view item `itemId` (a pane passed into the room it is in, or to this window), or
 * undefined. A give handed back (`:back`) is not a pass shown here.
 */
export function shownPass(itemId: string): string | undefined {
  for (const [hid, id] of held) if (id === itemId && !hid.endsWith(":back")) return hid;
  return undefined;
}

/** Lend a pane on screen to another window that is in no room (`passToWindow` with a lend). */
export function lendToWindow(i: WindowLendInput, now = Date.now()): { ok: true; pass: PanePass } | { ok: false; message: string } {
  return passToWindow({ ...i, mode: "lend" }, now);
}

/** "Call it off" in What crossed: a give or a copy to a window that has not opened there yet. Nothing had left this window. */
export function callOffHere(passId: string): boolean {
  if (refusedOff()) return false;
  const p = paper.peek().passes.find((x) => x.id === passId);
  const r = undoGiven(passId);
  if (r.changed) reconcilePaper();
  if (r.changed && p && unkeepDuplicate(p, "Called off.")) return true;
  toast(r.changed && p ? `Called off. ${p.pane.title} stays here.` : r.changed ? "Called off." : r.message, { private: true, icon: r.changed ? "check" : "info" });
  return r.changed;
}

/** The owner's "Ask for it back" (the strip, or What crossed). Nothing moves until the holder answers. */
export function askBackHere(passId: string): boolean {
  if (refusedOff()) return false;
  const r = askForBack(passId);
  const p = paper.peek().passes.find((x) => x.id === passId);
  toast(r.changed && p ? `Asked ${p.holder.name} for ${p.pane.title} back. It stays there until they answer.` : r.changed ? "Asked for it back." : r.message, { private: true, icon: r.changed ? "users" : "info" });
  return r.changed;
}

/** The holder's "Keep it for now". */
export function keepHere(passId: string): boolean {
  if (refusedOff()) return false;
  const r = keepForNow(passId);
  const p = paper.peek().passes.find((x) => x.id === passId);
  if (r.changed && p) toast(p.mode === "lend" ? `Kept ${p.pane.title} for now. ${p.from?.roomId ? p.from.name : "Its owner"} can still end the lend.` : `Kept ${p.pane.title}. It is yours.`, { private: true, icon: "check" });
  else if (!r.changed) toast(r.message, { icon: "info" });
  return r.changed;
}

/** The holder hands a given pane back to the room it came from, on their own press. */
function giveBackGiven(p: PanePass): boolean {
  const src = p.from?.roomId ? roomsState.peek().rooms.find((r) => r.id === p.from!.roomId) : undefined;
  if (!src) { toast(p.from?.roomId ? `${p.from.name} is no longer here, so it cannot go back.` : "It came from no room, so there is nowhere for it to go back to.", { private: true, icon: "info" }); return false; }
  const id = held.get(p.id);
  const item = id ? findItem(layout.peek(), id) : undefined;
  const placed = placeInRoom(src, { appId: p.place?.appId ?? p.pane.appId, viewId: p.place?.viewId ?? p.pane.viewId, params: item?.params }, Date.now());
  if (!placed.ok) { toast(placed.message, { icon: "info" }); return false; }
  const r = recordGiveBack(p.id, placed.place);
  if (!r.changed) { toast(r.message, { icon: "info" }); return false; }
  updateRoom(src.id, () => placed.room);
  reconcilePaper();
  toast(`Gave ${p.pane.title} back to ${src.name}.`, { private: true, icon: "check" });
  return true;
}

/** Tests only: forget what this window shows. `reload`: as a reload would, keeping this window's session storage. */
export function __resetPaperRoomsForTests(reload = false): void {
  held.clear(); gone.clear(); followed.clear(); tookOff.clear(); keptSwaps.clear();
  engaged = false;
  tabName = undefined;
  if (!reload) try { sessionStorage.removeItem(WIN_HELD_KEY); sessionStorage.removeItem(WIN_GONE_KEY); } catch { /* none */ }
  clearTimeout(expiry); expiry = undefined;
  clearTimeout(queued); queued = undefined;
  borrowed.value = new Map(); askedHere.value = new Map(); lentOut.value = new Map();
  setLockedPanes(new Set());
}
