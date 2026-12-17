// The desk at this hour, the shell's side (labs.deskhour; the model is state/deskHour.ts). It reads only what the shell
// already keeps and this device's clock: The next thing's one suggestion and Schedule's next events (nextThingStore.ts,
// which reads them each minute while this lab is on), Cairn's stones (with Cairn on), the season on now (with Seasons on),
// the panes the Ambient rim lights (with the rim on), the rest of today's Schedule for the sticky notes (only the read Mise
// en place or The next thing already makes, so only with one of their own switches on), the Agent's runs the sidebar lists
// and its questions waiting on you (the plant), and for the mug the desk's own minute ticks (which stop while the window is
// out of sight), Mini's lock, Glance-safe's idle mark and the last Focus dims block. It loads nothing, sends nothing and
// runs nothing; each object on the desk does one thing when pressed, through the shell's own paths: The next thing's
// press, opening Schedule (or the Agent) in this pane, Cairn's reopen, the Seasons page, focusing the lit pane, opening
// the Agent's run the way its sidebar row does, or (the mug) counting the stretch again from now.
import { batch, computed, effect, signal } from "@preact/signals";
import { sidebarCommand } from "../frame/sidebar/commands";
import { announce } from "./announce";
import { audienceContext, lockedNow } from "./audience";
import { cairnState, reopenStone } from "./cairnStore";
import {
  breakDue, deskObjects, deskPhase, deskSentence, lightAt, minuteOfDay, stepStretch,
  type DeskAgent, type DeskBreak, type DeskObject, type DeskPhase, type DeskRim, type DeskStone, type Light, type Stretch,
} from "./deskHour";
import { focusDigest } from "./focusDim";
import { focusDimActive } from "./focusDimSignals";
import { idleAway } from "./glanceSafeStore";
import { AGENT_APP, labCairn, labDeskHour, labFocusDim, labGlance, labMise, labNextThing } from "./labs";
import { columnSlots, columns, dockOf, type ViewItem } from "./layout";
import { SCHEDULE_APP, type MiseEvent } from "./mise";
import { miseEvents, miseTop } from "./miseStore";
import { doNextThing, nextClock, nextEvents, theNextThing } from "./nextThingStore";
import { runsFrom } from "./pointerTail";
import { rimPanes } from "./rimStore";
import { activeSeason } from "./seasonsStore";
import { entries } from "./sidebar";
import { appById, focusView, layout, openCore, openView, pendingRequests, toast } from "./store";

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const appNameOf = (appId: string) => appById.peek().get(appId)?.manifest.name ?? appId.split(".").pop() ?? appId;

/** The desk scene replaces the first empty pane's plain start page while the lab is on. */
export const deskHourOn = computed(() => labDeskHour.value);

/** The lit panes on screen, with their app's name (empty with the rim off or out). */
function litPanes(): DeskRim[] {
  const lit = rimPanes.value;
  if (!lit.size) return [];
  const l = layout.value;
  const items = [...columnSlots(l, l.mode).filter((c): c is ViewItem => !!c), ...(dockOf(l) ? [dockOf(l) as ViewItem] : [])];
  const out: DeskRim[] = [];
  for (const it of items) {
    const kind = lit.get(it.id);
    if (kind) out.push({ paneId: it.id, app: appNameOf(it.appId), kind });
  }
  return out;
}

/** Cairn's stones (only with Cairn on). */
function deskStones(): DeskStone[] {
  if (!labCairn.value) return [];
  return cairnState.value.stones.map((s) => ({ id: s.id, title: s.title, app: s.app, state: s.state, createdAt: s.createdAt, ...(s.keptAt ? { keptAt: s.keptAt } : {}) }));
}

/** Schedule's events for the sticky notes: The next thing's read with its own switch on, else Mise en place's; none with both off. */
function dueSource(): readonly MiseEvent[] {
  if (labNextThing.value) return nextEvents.value;
  if (labMise.value) return miseEvents.value;
  return [];
}

// ------------------------------------------------------------------ the mug

/** The stretch at the desk now (session only, never kept): stepped on each of the desk's minute ticks. */
export const deskStretch = signal<Stretch | null>(null);
/** When the person last took a break from the mug, this session. */
export const breakTakenAt = signal<number | null>(null);

/** Away from the desk: Mini locked, or Glance-safe's idle mark (with that lab on). The window out of sight stops the tick itself. */
const awayNow = () => lockedNow.peek() || (labGlance.peek() && idleAway.peek());

/** A break that is due now, or null (also with the lab off). */
export const deskBreak = computed<DeskBreak | null>(() => {
  if (!labDeskHour.value) return null;
  const d = labFocusDim.value ? focusDigest.value : null;
  return breakDue({
    now: nextClock.value,
    stretch: deskStretch.value,
    takenAt: breakTakenAt.value,
    focus: d ? { startedAt: d.startedAt, endedAt: d.endedAt } : null,
    focusing: labFocusDim.value && focusDimActive.value,
  });
});

/** Take the break the mug offers: the stretch counts again from now. Nothing opens or runs. With Undo. */
export function takeBreak(): boolean {
  if (!labDeskHour.peek() || !deskBreak.peek()) return false;
  const before = { stretch: deskStretch.peek(), taken: breakTakenAt.peek() };
  const now = Date.now();
  batch(() => { deskStretch.value = { start: now, last: now }; breakTakenAt.value = now; });
  toast("Break time. The mug is back after your next long stretch.", {
    icon: "check", action: "Undo",
    onAction: () => { if (breakTakenAt.peek() === now) batch(() => { deskStretch.value = before.stretch; breakTakenAt.value = before.taken; }); },
  });
  return true;
}

// ------------------------------------------------------------------ the plant

/** The Agent as the plant: null with no Agent app; waiting when a run waits or it asked you something, working when a run goes. */
function deskAgent(): DeskAgent | null {
  const a = appById.value.get(AGENT_APP);
  if (!a || a.enabled === false) return null;
  const runs = runsFrom(entries.value).filter((r) => r.appId === AGENT_APP);
  const waitingRun = runs.find((r) => r.waiting);
  if (waitingRun) return { mood: "waiting", runId: waitingRun.runId };
  // A question can arrive before its sidebar row stops showing work. Never substitute an unrelated running row.
  const asked = pendingRequests.value.filter((r) => r.actor.kind === "agent" && r.actor.appId === AGENT_APP && (!r.status || r.status === "pending"));
  if (asked.length) {
    const match = runs.find((run) => asked.some(({ actor }) => actor.kind === "agent" && actor.runId === run.runId));
    return match ? { mood: "waiting", runId: match.runId } : { mood: "waiting" };
  }
  if (runs[0]) return { mood: "working", runId: runs[0].runId };
  return { mood: "idle" };
}

export interface DeskScene {
  phase: DeskPhase;
  /** The clock now, in the person's clock ("9:40"). */
  time: string;
  /** The light now (it follows the minute) and where it stands when it must not drift (reduced motion). */
  light: Light;
  still: Light;
  objects: DeskObject[];
  sentence: string;
}

/** The scene now, or null with the lab off. Titles stay off the desk while Mini is locked or you are presenting. */
export const deskScene = computed<DeskScene | null>(() => {
  if (!deskHourOn.value) return null;
  const now = nextClock.value;
  const minute = minuteOfDay(now);
  const phase = deskPhase(minute);
  const hidden = lockedNow.value || audienceContext.value.presenting;
  void appById.value; // app names on the laptop
  const objects = hidden ? [] : deskObjects({
    now,
    // When Mise en place has a desk to offer, its card stands alone, as The next thing's card does.
    next: miseTop.value ? null : theNextThing.value,
    events: nextEvents.value,
    stones: deskStones(),
    season: activeSeason.value?.name ?? null,
    rims: litPanes(),
    due: dueSource(),
    rest: deskBreak.value,
    agent: deskAgent(),
    time: clock,
  });
  return { phase, time: clock(now), light: lightAt(minute), still: lightAt(minute, true), objects, sentence: deskSentence(phase, objects) };
});

/** Open `appId` in the empty pane in `column` (a new view of it when one is already on screen). */
function openHere(appId: string, column: number, viewId?: string): boolean {
  const app = appById.peek().get(appId);
  if (!app || app.enabled === false) return false;
  const newInstance = columns(layout.peek()).some((c) => c.appId === appId);
  return openView({ appId, ...(viewId ? { viewId } : {}), slot: "pane", placement: "replace", column, newInstance }) !== null;
}

/**
 * One press on an object of the desk in empty column `column`. Only opens or goes somewhere; never sends or runs. False when
 * nothing could be done (the lab off, or what it names is gone).
 */
export async function openDeskObject(o: DeskObject, column: number): Promise<boolean> {
  if (!labDeskHour.peek()) return false;
  switch (o.kind) {
    case "note": return doNextThing(o.thing);
    case "event": case "stickies": return openHere(SCHEDULE_APP, column);
    case "mug": return takeBreak();
    case "plant": {
      // A run: open it the way its sidebar row does (nothing is answered or approved for you). Otherwise the Agent, here.
      const row = o.runId ? runsFrom(entries.peek()).find((r) => r.appId === AGENT_APP && r.runId === o.runId) : undefined;
      if (row) { await sidebarCommand(row.entry, "activate"); announce(o.mood === "waiting" ? "Opened the Agent's run that waits on you." : "Opened the Agent's run."); return true; }
      return openHere(AGENT_APP, column, "main");
    }
    case "stone": return reopenStone(o.stoneId);
    case "calendar": openCore("seasons"); return true;
    case "laptop": {
      if (!columns(layout.peek()).some((c) => c.id === o.paneId) && dockOf(layout.peek())?.id !== o.paneId) return false;
      focusView(o.paneId);
      return true;
    }
  }
}

// ------------------------------------------------------------------ wiring

let stopWire: (() => void) | null = null;
/** Follow the desk's minute ticks: each one steps the stretch at the desk (only while the lab is on). Idempotent. */
export function wireDeskHour(): void {
  if (stopWire) return;
  stopWire = effect(() => {
    const now = nextClock.value;
    if (!labDeskHour.value) { if (deskStretch.peek()) deskStretch.value = null; return; }
    void lockedNow.value; void idleAway.value; // away ends the stretch at once, not at the next minute
    const next = stepStretch(deskStretch.peek(), now, awayNow());
    if (next !== deskStretch.peek()) deskStretch.value = next;
  });
}

/** Test hook. */
export function __resetDeskHourForTests(): void {
  stopWire?.();
  stopWire = null;
  batch(() => { deskStretch.value = null; breakTakenAt.value = null; });
}
