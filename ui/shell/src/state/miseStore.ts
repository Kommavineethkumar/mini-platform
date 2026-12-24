// Mise en place, the shell's side (labs.mise; the model is state/mise.ts). Gathers the local signals (Schedule's "Up
// next" rows, the workspace's rooms and their visits), keeps the person's answers ("Not now", "Never for this") on this
// device, and sets a desk up through the shell's own one undo step.
//
// What it never does: run an agent, send, edit or load anything on its own. Proposals are only offered (an empty pane, the
// palette); only "Set it up" changes the screen, and then only which views sit in which panes. Nothing is read or offered
// while the lab is off, while Mini is locked or while you are presenting.
import { computed, effect, signal } from "@preact/signals";
import { api } from "../api/client";
import { announce } from "./announce";
import { audienceContext, lockedNow } from "./audience";
import { labMise } from "./labs";
import type { ShellLayout } from "./layout";
import type { LayoutHistory } from "./layoutHistory";
import {
  MISE_KEY, PUT_BACK_MS, SCHEDULE_APP, allowMise, emptyMise, eventsFromWidget, neverMise, isPersonalWorkspace, nameableEvents, parseMise, proposeMise, pruneMise, snoozeMise, unsnoozeMise,
  type MiseEvent, type MiseProposal, type MiseRoom, type MiseState,
} from "./mise";
import { currentRoomId, enterRoom, leaveRoom, roomsState } from "./roomsStore";
import { bundleEnv, bundleLayout, matchesSaved } from "./savedLayouts";
import { activeWorkspaceId, appById, contexts, layout, layoutHistory, maxPanes, replaceLayout, toast, undoLayout } from "./store";
import { visibleInterval } from "./visibleInterval";

/** How often the proposals look at the clock and at Schedule while the lab is on. */
export const MISE_TICK_MS = 60_000;

const local = typeof localStorage === "undefined" ? undefined : localStorage;
const read = (): MiseState => { try { return parseMise(local?.getItem(MISE_KEY) ?? null); } catch { return emptyMise(); } };

/** The person's answers: snoozes and "Never for this" rules. */
export const miseState = signal<MiseState>(read());
/** Schedule's next events, read while the lab is on. */
export const miseEvents = signal<MiseEvent[]>([]);
/** The minute clock proposals are made against. */
export const miseClock = signal(Date.now());
/** Only this person sees this workspace's schedule (state/mise.ts `nameableEvents`). */
export const personalWorkspace = computed(() => isPersonalWorkspace(contexts.value?.active));
/** When a desk was last turned away here, this session: The next thing then waits its own short quiet before it steps in. */
export const miseTurnedAwayAt = signal(0);
/** The last desk set up, for Put it back (10 minutes). */
interface MiseSet { at: number; name: string; sig: string; roomId?: string; workspace: string; mark: LayoutHistory | null }
export const miseLastSet = signal<MiseSet | null>(null);

function commit(next: MiseState) {
  if (next === miseState.peek()) return;
  miseState.value = next;
  try { local?.setItem(MISE_KEY, JSON.stringify(next)); } catch { /* private mode or full: kept for this session */ }
}
if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === MISE_KEY) miseState.value = read(); });

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** The proposals for now, best first. Empty with the lab off, while locked or while presenting. */
export const miseProposals = computed<MiseProposal[]>(() => {
  if (!labMise.value || lockedNow.value || audienceContext.value.presenting) return [];
  const now = miseClock.value;
  const l = layout.value;
  const maxCols = maxPanes.value;
  void appById.value; // the installed apps decide what can open
  const env = bundleEnv();
  const rooms: MiseRoom[] = roomsState.value.rooms.map((r) => ({ id: r.id, name: r.name, layout: r.layout, visits: r.visits }));
  return proposeMise({
    now, events: nameableEvents(miseEvents.value, personalWorkspace.value), rooms, state: miseState.value, maxCols, time: clock,
    available: env.available,
    onScreen: (s) => matchesSaved(l, s, maxCols),
  });
});
/** The one an empty pane offers. */
export const miseTop = computed<MiseProposal | null>(() => miseProposals.value[0] ?? null);
/** Put it back is offered for 10 minutes after Set it up, while the panes are still the ones it set. */
export const canPutBack = computed(() => {
  const last = miseLastSet.value;
  return !!last && labMise.value && miseClock.value - last.at <= PUT_BACK_MS
    && ownsPutBack(last, layoutHistory.value, activeWorkspaceId.value, currentRoomId.value, layout.value);
});

/** Column mode, dock placement and view positions identify the desk. Resizing alone does not. */
const sigOf = (l: ShellLayout) =>
  `${l.mode}|${l.dockSpan ?? "first"}|${l.items.map((i) => `${i.id}:${i.slot}:${i.col ?? ""}`).join("|")}`;

/** A matching desk alone is not enough: a later rearrangement can return the same panes. */
function ownsPutBack(last: MiseSet, history: LayoutHistory, workspace: string, room: string | null, l: ShellLayout): boolean {
  return last.mark === history && last.workspace === workspace && (!last.roomId || last.roomId === room) && sigOf(l) === last.sig;
}

/** Read Schedule's next events now (nothing when it is not installed, or the lab is off). */
let pullSeq = 0;
export async function pullMiseEvents(): Promise<void> {
  const my = ++pullSeq;
  const app = appById.peek().get(SCHEDULE_APP);
  if (!labMise.peek() || !app || app.enabled === false) { miseEvents.value = []; return; }
  // A read that comes back after a newer one started, or after the lab went off or Schedule went away, is dropped.
  const stale = () => my !== pullSeq || !labMise.peek() || appById.peek().get(SCHEDULE_APP)?.enabled === false;
  try {
    const data = (await api.widgetRead(SCHEDULE_APP, "next")).data;
    if (!stale()) miseEvents.value = eventsFromWidget(data);
  } catch { if (!stale()) miseEvents.value = []; /* Schedule is off or its widget failed: habits still work */ }
}

/**
 * Set the desk up: enter its room, or open its views in their panes. One undo step either way (`replaceLayout`); the views
 * the screen had are parked, not closed, so Put it back is instant. False when nothing of it can open here.
 */
export function setUpMise(p: MiseProposal): boolean {
  if (!labMise.peek()) return false;
  const before = layout.peek();
  const historyBefore = layoutHistory.peek();
  const workspace = activeWorkspaceId.peek();
  let skipped = 0;
  const roomId = p.roomId && roomsState.peek().rooms.some((r) => r.id === p.roomId) ? p.roomId : undefined;
  if (roomId) {
    if (!enterRoom(roomId)) return false;
  } else {
    const r = bundleLayout(before, p.layout, bundleEnv());
    if (r.layout === before) { toast(`Nothing on the desk for ${p.name} can open here.`, { icon: "warn" }); return false; }
    replaceLayout(r.layout, [], r.focus);
    skipped = r.skipped.length;
  }
  const now = Date.now();
  const mark = layoutHistory.peek();
  const done: MiseSet = {
    at: now, name: p.name, sig: sigOf(layout.peek()), workspace,
    mark: mark !== historyBefore && mark.past.at(-1) === before ? mark : null,
    ...(roomId ? { roomId } : {}),
  };
  commit(snoozeMise(miseState.peek(), p, now));
  miseLastSet.value = done;
  miseClock.value = now;
  const left = skipped ? ` ${skipped === 1 ? "One app is" : `${skipped} apps are`} not installed and ${skipped === 1 ? "was" : "were"} left out.` : "";
  const withUndo = ownsPutBack(done, layoutHistory.peek(), activeWorkspaceId.peek(), currentRoomId.peek(), layout.peek());
  toast(`Desk set for ${p.name}.${left}`, {
    icon: skipped ? "warn" : "check",
    ...(withUndo ? { action: "Put it back", onAction: () => { if (miseLastSet.peek() === done) putBackMise(); } } : {}),
  });
  announce(`Desk set for ${p.name}.${withUndo ? " Put it back is in the command bar for 10 minutes." : ""}`);
  return true;
}

/** Put the panes back as they were before Set it up. False when there is nothing to put back. */
export function putBackMise(): boolean {
  if (!labMise.peek()) return false;
  const last = miseLastSet.peek();
  if (!last || Date.now() - last.at > PUT_BACK_MS) { announce("There is no desk to put back."); return false; }
  if (!ownsPutBack(last, layoutHistory.peek(), activeWorkspaceId.peek(), currentRoomId.peek(), layout.peek())) {
    toast("The panes changed after the desk was set, so Put it back would undo something else. Use Undo layout instead.", { icon: "info" });
    return false;
  }
  // Leave the room first, so its autosave keeps the room as it was set, not the arrangement that comes back.
  if (last.roomId && currentRoomId.peek() === last.roomId) leaveRoom();
  const ok = undoLayout();
  if (ok) {
    if (miseLastSet.peek() === last) miseLastSet.value = null;
    announce("Put the panes back as they were.");
  }
  return ok;
}

/** A desk was turned away; the returned function takes that back, unless another has been turned away since. */
function turnAway(): () => void {
  const at = Date.now();
  miseTurnedAwayAt.value = at;
  return () => { if (miseTurnedAwayAt.peek() === at) miseTurnedAwayAt.value = 0; };
}

/** "Not now": not for this moment (with Undo). */
export function notNowMise(p: MiseProposal): void {
  commit(snoozeMise(miseState.peek(), p, Date.now()));
  const back = turnAway();
  toast("Not now. Mini remembers that on this device.", { icon: "info", action: "Undo", onAction: () => { commit(unsnoozeMise(miseState.peek(), p)); back(); } });
}

/** "Never for this": never offer this event's or this room's desk again (with Undo). */
export function neverForMise(p: MiseProposal): void {
  commit(neverMise(miseState.peek(), p.rule));
  const back = turnAway();
  toast(`Mini won't offer the desk for ${p.name} again.`, { icon: "info", action: "Undo", onAction: () => { commit(allowMise(miseState.peek(), p.rule)); back(); } });
}

let wired = false;
let stopTick: (() => void) | null = null;
let stopWire: (() => void) | null = null;
/** Follow the lab: while it is on, look at the clock and at Schedule every minute the window can be seen. Idempotent. */
export function wireMise(): void {
  if (wired) return;
  wired = true;
  stopWire = effect(() => {
    const on = labMise.value;
    void appById.value; // Schedule installed or removed
    stopTick?.();
    stopTick = null;
    if (!on) { miseEvents.value = []; return; }
    const tick = () => { miseClock.value = Date.now(); commit(pruneMise(miseState.peek(), Date.now())); void pullMiseEvents(); };
    tick();
    stopTick = visibleInterval(tick, MISE_TICK_MS);
  });
}

/** Test hook. */
export function __resetMiseForTests(): void {
  stopWire?.();
  stopWire = null;
  stopTick?.();
  stopTick = null;
  wired = false;
  miseState.value = emptyMise();
  miseEvents.value = [];
  miseLastSet.value = null;
  miseTurnedAwayAt.value = 0;
  miseClock.value = Date.now();
}
