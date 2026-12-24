// Fork the moment, desk scope (labs.fork), the shell's side. The plan is pure (state/forkMoment.ts); this builds the room,
// puts it on screen through Rooms (`openNewRoom`), shows the branch in the Rooms sidebar, and keeps, closes or goes back.
//
// Only with both labs on: Fork the moment needs Tape (labs.tape), whose record is the only thing it reads. It records
// nothing of its own. The desk you are on is never changed: its room is saved as it is, its views are parked (not closed),
// and "Back" puts it on screen again. Nothing is run: a fork opens views, it never re-runs an agent step or replays an
// action, and a private pane stays empty.
import { announce } from "./announce";
import { forkPlan, forkSummary, type ForkInfo } from "./forkMoment";
import { restorable, type TapeMoment } from "./deskTape";
import { rewindOpen, rewindPick, tapePreview, tapeRecord } from "./deskTapeStore";
import { labFork, labTape } from "./labs";
import { CORE, columns, dockOf, type Mode, type ShellLayout } from "./layout";
import { surfaceAppFor } from "./layoutModeModel";
import { recallAppName } from "./layoutRecallStore";
import { MAX_ROOMS, newRoomId, type Room } from "./rooms";
import { currentRoom, currentRoomId, deleteRoomWithUndo, enterRoom, flushRooms, leaveRoom, openNewRoom, roomsState, updateRoom } from "./roomsStore";
import { bundleEnv, bundleLayout, captureLayout } from "./savedLayouts";
import { setSidebarLayout, sidebarLayout } from "./sidebar";
import { launchable, layout, maxPanes, replaceLayout, sidebarSheet, sidebarShown, toast } from "./store";

/** Both switches are on: Fork the moment and the Tape it reads. */
export const forkReady = (): boolean => labFork.peek() && labTape.peek();

/** The app that opens a web address (the Browser), or null. */
function pageAppId(): string | null {
  return surfaceAppFor("browser", launchable.peek())?.id ?? null;
}

const quoted = (n: string) => `“${n}”`;

/**
 * "Fork from here": open a new room laid out as the desk was at tape moment `id`, and show it beside the desk you are on
 * in Rooms. Returns the room, or null when nothing changed (a toast says why).
 */
export function forkFromMoment(id: string, now = Date.now()): Room | null {
  if (!forkReady()) return null;
  const m = tapeRecord(now).moments.find((x) => x.id === id);
  if (!m) { toast("That moment is no longer on the tape.", { icon: "warn" }); return null; }
  if (roomsState.peek().rooms.length >= MAX_ROOMS) {
    toast(`You have ${MAX_ROOMS} rooms, the most Mini keeps here. Delete one to fork another.`, { icon: "warn" });
    return null;
  }
  const env = bundleEnv();
  const page = pageAppId();
  const roomId = newRoomId();
  const maxCols = maxPanes.peek() as Mode;
  const plan = forkPlan(m, { available: env.available, opensAddress: (a) => a !== CORE && a === page, appName: recallAppName, now, maxCols, taken: roomsState.peek().rooms.map((r) => r.name) }, { id: roomId });
  if (!plan) {
    toast(m.panes.every((p) => p.blank) && (!m.dock || m.dock.blank)
      ? "Every pane in that moment was private, so there is nothing to fork."
      : "Nothing in that moment can be opened here.", { icon: "info" });
    return null;
  }
  const l = layout.peek();
  // Fresh views, never the ones on screen or parked: moving those would take them from the desk you are on, and they show
  // their own page rather than the address the moment had. Only the sidebar panel stays where it is.
  const base: ShellLayout = { ...l, items: l.items.filter((i) => i.slot === "sidebar-panel") };
  const out = bundleLayout(base, plan.layout, { ...env, reuse: () => undefined });
  if (!columns(out.layout).length && !dockOf(out.layout)) { toast("Nothing in that moment can be opened here.", { icon: "warn" }); return null; }

  const here = currentRoom.peek();
  const fork: ForkInfo = { at: m.at, madeAt: now, fromName: here?.name ?? "the desk", panes: plan.panes };
  if (here) fork.from = here.id;
  else if (columns(l).length || dockOf(l)) fork.back = captureLayout(l, maxCols, { id: `lay_back${now.toString(36)}`, name: "The desk", kind: "bundle", pinned: false, now });
  const room: Room = {
    id: roomId, name: plan.name, layout: { ...plan.layout, name: plan.name }, tabs: {}, members: [], focus: "c0", zoom: null,
    origin: "save", pinned: false, visitedAt: now, visits: [now], createdAt: now, updatedAt: now, fork,
  };
  if (!openNewRoom(room, out)) { toast("Mini is still switching rooms. Try again in a moment.", { icon: "warn" }); return null; }
  // Saved now, not with the next autosave: a window that closes right after the press keeps the fork.
  flushRooms();
  // Rooms shows the branch: the fork on top, the desk you left beside it.
  if (sidebarLayout.peek() !== "rooms") setSidebarLayout("rooms", "window");
  if (!sidebarShown.peek()) sidebarSheet.value = true;
  const left = out.skipped.length ? ` ${out.skipped.length === 1 ? "One app is" : `${out.skipped.length} apps are`} not installed here.` : "";
  toast(`Opened ${quoted(room.name)}. ${forkSummary(fork)}${left} ${here ? quoted(here.name) : "The desk you were on"} is as you left it.`, {
    icon: "check", action: "Close fork", onAction: () => { closeFork(room.id); },
  });
  return room;
}

/** The room forked last from the tape moment that began at `at` (kept or not), or null: what "Open that fork" opens. */
export function forkOfMoment(at: number): Room | null {
  return roomsState.value.rooms.reduce<Room | null>((best, r) => (r.fork?.at === at && (r.fork.madeAt > (best?.fork?.madeAt ?? -1)) ? r : best), null);
}

/** The room a fork came from, if it is still in Rooms. */
export function forkParent(f: ForkInfo): Room | null {
  return f.from ? roomsState.peek().rooms.find((r) => r.id === f.from) ?? null : null;
}

/**
 * Back to the desk a fork was made from: its room, or the arrangement that was on screen when it was in no room. The fork
 * stays in Rooms. False when that desk is gone (its room was deleted since).
 */
export function backFromFork(id: string): boolean {
  const room = roomsState.peek().rooms.find((r) => r.id === id);
  const f = room?.fork;
  if (!room || !f) return false;
  const parent = forkParent(f);
  if (parent) return enterRoom(parent.id);
  if (f.back) {
    leaveRoom();
    const r = bundleLayout(layout.peek(), f.back, bundleEnv());
    if (r.layout !== layout.peek()) replaceLayout(r.layout, [], r.focus);
    announce(`Back to ${f.fromName}`);
    return true;
  }
  toast(`The desk ${quoted(room.name)} was forked from is no longer in Rooms.`, { icon: "info" });
  return false;
}

/**
 * Close a fork: back to the desk it came from when it is on screen, then delete it (with Undo). When that desk is gone
 * there is nowhere to go back to, so the fork stays (Keep it, or delete it from Rooms) and the person is told so.
 */
export function closeFork(id: string): boolean {
  const room = roomsState.peek().rooms.find((r) => r.id === id);
  if (!room?.fork) return false;
  if (currentRoomId.peek() === id && !forkParent(room.fork) && !room.fork.back) {
    toast(`${quoted(room.name)} was not closed: the desk it was forked from is gone, so there is nowhere to go back to. It stays in Rooms to keep or delete.`, { icon: "warn" });
    return false;
  }
  if (currentRoomId.peek() === id) backFromFork(id);
  const gone = deleteRoomWithUndo(id);
  flushRooms();
  return gone;
}

/** Keep a fork: it becomes an ordinary room (no branch view, no pane notes), still named for where it came from. */
export function keepFork(id: string): boolean {
  const ok = updateRoom(id, (r) => (r.fork && !r.fork.kept ? { ...r, fork: { ...r.fork, kept: true }, updatedAt: Math.max(Date.now(), r.updatedAt + 1) } : r));
  const r = roomsState.peek().rooms.find((x) => x.id === id);
  flushRooms();
  if (ok && r) announce(`Kept ${r.name}`);
  return ok;
}

// ------------------------------------------------------------------ what the command bar offers (frame/forkCommands.ts)
// Read with `.value` so a list built while rendering follows them.

/**
 * The moment Tape's scrubber is on, when it can be forked (both labs on, an earlier moment, not all private): Rewind the
 * desk's scrubber while it is open, else the Tape frame the panes show as a diagram (hovered or pressed in the sidebar).
 */
export function scrubbedMoment(): TapeMoment | null {
  if (!labFork.value || !labTape.value) return null;
  const id = rewindOpen.value ? rewindPick.value : tapePreview.value;
  const m = id ? tapeRecord().moments.find((x) => x.id === id) : undefined;
  return m && restorable(m) ? m : null;
}

/** The fork room on screen that is not kept yet (where Keep, Back and Close apply), or null. */
export function liveForkRoom(): Room | null {
  if (!labFork.value) return null;
  const r = currentRoom.value;
  return r?.fork && !r.fork.kept ? r : null;
}

/** Where Back goes from a fork: the room it was forked from, by its name now, "the desk" it left in no room, or null when that desk is gone. */
export function forkBackTo(f: ForkInfo): string | null {
  void roomsState.value;
  const p = forkParent(f);
  if (p) return p.name;
  return f.back ? "the desk" : null;
}
