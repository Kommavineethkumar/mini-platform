// The next thing, the shell's side (labs.nextthing; the model is state/nextThing.ts). Gathers what Mini already keeps on
// this device (Schedule's "Up next" rows, Rooms' visits, Cairn's stones, Tape's moments, Journal's entries, Gravity's
// weights, Mise en place's "Never for this" rules), keeps the person's answers on this device, and does the one press.
//
// What it never does: send, post, run the Agent, edit or fetch anything. Each source is read only while its own lab is on
// (a stone only with Cairn on, a moment only with Tape on, and so on), and nothing is offered while the lab is off (The
// desk at this hour, labs.deskhour, is a skin of it: with that lab on, the same one thing sits on the desk), while
// Mini is locked or while you are presenting. The one press opens or arranges views through the shell's ordinary paths,
// each one undo step: entering a room, `replaceLayout`, Cairn's reopen, Tape's put back, Journal's reopen, or activating a
// sidebar tab.
import { computed, effect, signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { sidebarRowsPrivate } from "@mini/types";
import { api } from "../api/client";
import { sidebarCommand } from "../frame/sidebar/commands";
import { announce } from "./announce";
import { audienceContext, lockedNow } from "./audience";
import { cairnState, reopenStone } from "./cairnStore";
import { deskTape, restoreMoment, tapeRecord } from "./deskTapeStore";
import { lastVisit, weightOf } from "./gravity";
import { reopenEntry, journal } from "./journalStore";
import { labCairn, labDeskHour, labGravity, labJournal, labNextThing, labTape } from "./labs";
import { columnSlots, type ShellLayout } from "./layout";
import { SCHEDULE_APP, eventsFromWidget, nameableEvents, type MiseEvent, type MiseRoom } from "./mise";
import { miseClock, miseState, miseTop, miseTurnedAwayAt, personalWorkspace } from "./miseStore";
import {
  NEXT_KEY, QUIET_MS, deskSig, doneNext, emptyNext, nextThing, notNowNext, parseNext, pruneNext, undoNotNowNext,
  type DeskVisit, type NextStone, type NextTab, type NextState, type NextThing,
} from "./nextThing";
import { currentRoomId, enterRoom, roomsState } from "./roomsStore";
import { bundleEnv, bundleLayout, matchesSaved } from "./savedLayouts";
import { seasonOffer, seasonTurnedAwayAt, seasonsClock } from "./seasonsStore";
import { entries } from "./sidebar";
import { gravityEligible } from "./sidebarModel";
import { activeWorkspaceId, appById, layout, maxPanes, replaceLayout, toast, undoLayoutStep } from "./store";
import { visibleInterval } from "./visibleInterval";

/** The next thing is worked out while its own lab is on, or The desk at this hour's (which shows it as a note on the desk). */
export const nextThingWanted = computed(() => labNextThing.value || labDeskHour.value);

/** How often the suggestion looks at the clock and at Schedule while the lab is on. */
export const NEXT_TICK_MS = 60_000;

const local = typeof localStorage === "undefined" ? undefined : localStorage;
const read = (): NextState => { try { return parseNext(local?.getItem(NEXT_KEY) ?? null); } catch { return emptyNext(); } };

/** The person's answers ("Not now", done), on this device only. */
export const nextState = signal<NextState>(read());
/** Schedule's next events, read while the lab is on. */
export const nextEvents = signal<MiseEvent[]>([]);
/** The minute clock the suggestion is made against. */
export const nextClock = signal(Date.now());

function commit(next: NextState) {
  if (next === nextState.peek()) return;
  nextState.value = next;
  try { local?.setItem(NEXT_KEY, JSON.stringify(next)); } catch { /* private mode or full: kept for this session */ }
}
if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === NEXT_KEY) nextState.value = read(); });

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const appNameOf = (appId: string) => appById.peek().get(appId)?.manifest.name ?? appId.split(".").pop() ?? appId;

/** The views on screen: the columns and the dock. */
function onScreenIds(l: ShellLayout): Set<string> {
  const ids = new Set(columnSlots(l).filter(Boolean).map((i) => i!.id));
  for (const i of l.items) if (i.slot === "dock") ids.add(i.id);
  return ids;
}

/** Tape's moments and Journal's entries of this workspace as desk visits (each only while its lab is on; rooms left out). */
function deskVisits(now: number): DeskVisit[] {
  const out: DeskVisit[] = [];
  if (labTape.value) {
    const ws = activeWorkspaceId.value;
    void deskTape.value; // a new moment re-ranks at once, not at the next minute
    for (const m of tapeRecord(now).moments) {
      if (m.room || (ws && m.workspace && m.workspace !== ws)) continue;
      const cols = [...m.panes].sort((a, b) => a.col - b.col);
      if (!cols.length || cols.some((p) => p.blank)) continue;
      out.push({ at: m.at, sig: deskSig(cols), names: cols.map((p) => p.app || appNameOf(p.appId)), ref: { kind: "moment", id: m.id } });
    }
  }
  if (labJournal.value) {
    for (const e of journal.value.entries) {
      if (e.roomId || e.kind === "gap" || e.kind === "room" || !e.layout) continue;
      const cols = e.panes.filter((p) => !p.dock);
      if (!cols.length) continue;
      out.push({ at: e.at, sig: deskSig(cols.map((p) => ({ appId: p.app, viewId: p.view }))), names: cols.map((p) => p.appName || appNameOf(p.app)), ref: { kind: "journal", id: e.id } });
    }
  }
  return out;
}

/** Gravity's weighted tabs (only with Gravity on; never a pinned, private or redacted row). */
function weightedTabs(now: number): NextTab[] {
  if (!labGravity.value) return [];
  const apps = appById.value;
  return entries.value
    .filter((e) => gravityEligible(e, sidebarRowsPrivate(apps.get(e.appId)?.manifest)))
    .map((e) => ({ key: `${e.appId}:${e.id}`, appId: e.appId, id: e.id, title: e.title, app: appNameOf(e.appId), weight: weightOf(e, now), lastVisit: lastVisit(e, now), selected: !!e.selected }));
}

/** Cairn's live stones (only with Cairn on). */
function liveStones(): NextStone[] {
  if (!labCairn.value) return [];
  return cairnState.value.stones.map((s) => ({ id: s.id, paneId: s.paneId, appId: s.appId, app: s.app, title: s.title, kind: s.kind, state: s.state, createdAt: s.createdAt }));
}

/** One suggestion was turned away, on any card (here, Mise en place's or Seasons'): until this time only a meeting about to start is offered. */
const quietUntil = computed(() => Math.max(nextState.value.quietUntil, miseTurnedAwayAt.value + QUIET_MS, seasonTurnedAwayAt.value + QUIET_MS));

/** The one next thing now, or null. Null with the lab off, while locked or while presenting. */
export const theNextThing = computed<NextThing | null>(() => {
  if (!nextThingWanted.value || lockedNow.value || audienceContext.value.presenting) return null;
  const now = nextClock.value;
  const l = layout.value;
  const maxCols = maxPanes.value;
  void appById.value; // the installed apps decide what can open
  const env = bundleEnv();
  const rooms: MiseRoom[] = roomsState.value.rooms.map((r) => ({ id: r.id, name: r.name, layout: r.layout, visits: r.visits }));
  const state = { ...nextState.value, quietUntil: quietUntil.value };
  return nextThing({
    now, events: nameableEvents(nextEvents.value, personalWorkspace.value), rooms, stones: liveStones(), desks: deskVisits(now), tabs: weightedTabs(now),
    state, miseNever: miseState.value.never, miseSnoozed: miseState.value.snoozed,
    available: env.available, onScreen: (s) => matchesSaved(l, s, maxCols),
    paneIds: onScreenIds(l), roomId: currentRoomId.value, deskSig: deskSig(columnSlots(l)),
    time: clock, maxCols,
  });
});

/**
 * Whose suggestion the start page and the palette show, so there is never more than one: a meeting about to start first (Mise en
 * place's desk for it, or The next thing's), then the season the schedule offers, then a desk for a usual room, then the next thing.
 */
export const suggesting = computed<"mise" | "season" | "next" | null>(() => {
  const desk = miseTop.value;
  const next = theNextThing.value;
  if (desk?.source.kind === "event") return "mise";
  if (next?.kind === "meeting") return "next";
  if (seasonOffer.value && quietUntil.value <= seasonsClock.value) return "season";
  if (desk && quietUntil.value <= miseClock.value) return "mise";
  return next ? "next" : null;
});
/** The desk, the season's offer and the next thing as the start page and the palette show them: at most one is not null. */
export const shownMise = computed(() => (suggesting.value === "mise" ? miseTop.value : null));
export const shownSeasonOffer = computed(() => (suggesting.value === "season" ? seasonOffer.value : null));
export const shownNextThing = computed<NextThing | null>(() => (suggesting.value === "next" ? theNextThing.value : null));

/** How many of the start page's suggestion cards other than the season's own are on screen in this window. */
const cardsUp = signal(0);
/** Counts a suggestion card while it is on screen (Mise en place's, The next thing's). */
export function useSuggestionUp(up: boolean): void {
  useEffect(() => {
    if (!up) return;
    cardsUp.value = cardsUp.peek() + 1;
    return () => { cardsUp.value = cardsUp.peek() - 1; };
  }, [up]);
}
/** The season's offer as the top bar says it: held back while the start page shows another suggestion. Its menu always has it. */
export const chipSeasonOffer = computed(() => (cardsUp.value > 0 ? null : seasonOffer.value));

let pullSeq = 0;
/** Read Schedule's next events now (nothing when it is not installed, or the lab is off). */
export async function pullNextEvents(): Promise<void> {
  const app = appById.peek().get(SCHEDULE_APP);
  if (!nextThingWanted.peek() || !app || app.enabled === false) { pullSeq++; nextEvents.value = []; return; }
  const mine = ++pullSeq;
  let got: MiseEvent[] = [];
  try { got = eventsFromWidget((await api.widgetRead(SCHEDULE_APP, "next")).data); }
  catch { /* Schedule is off or its widget failed: the other sources still work */ }
  // A slow answer: a newer read has been asked for since, or the lab went off while Schedule answered. It is not kept.
  if (mine !== pullSeq) return;
  nextEvents.value = nextThingWanted.peek() ? got : [];
}

/** Open or arrange what the suggestion names. Never sends or runs anything. False when it could not be done. */
async function act(t: NextThing): Promise<boolean> {
  const a = t.act;
  switch (a.kind) {
    case "room": {
      if (!roomsState.peek().rooms.some((r) => r.id === a.roomId)) { toast("That room is no longer here.", { icon: "info" }); return false; }
      const ok = enterRoom(a.roomId);
      if (ok) announce(`${t.title}.`);
      return ok;
    }
    case "layout": {
      const before = layout.peek();
      const r = bundleLayout(before, a.layout, bundleEnv());
      if (r.layout === before) { toast("Nothing it would open can open here.", { icon: "warn" }); return false; }
      replaceLayout(r.layout, [], r.focus);
      toast(`${t.title}. The panes you had are parked, not closed.`, { private: true, icon: "check", action: "Undo", onAction: () => { void undoLayoutStep(); } });
      return true;
    }
    case "stone": return reopenStone(a.stoneId);
    case "moment": return restoreMoment(a.momentId);
    case "journal": return reopenEntry(a.entryId);
    case "tab": {
      const e = entries.peek().find((x) => x.appId === a.appId && x.id === a.entryId);
      if (!e) { toast("That tab is no longer open.", { icon: "info" }); return false; }
      await sidebarCommand(e, "activate");
      return true;
    }
  }
}

/** The one press: do it, and do not offer it again for this moment. */
export async function doNextThing(t: NextThing): Promise<boolean> {
  if (!nextThingWanted.peek()) return false;
  const ok = await act(t);
  if (!ok) return false;
  if (!nextThingWanted.peek()) return true; // the lab went off while it opened: nothing is remembered
  const now = Date.now();
  commit(doneNext(nextState.peek(), t, now));
  nextClock.value = now;
  return true;
}

/** "Not now": remembered on this device; it counts against this suggestion next time. With Undo. */
export function notNowNextThing(t: NextThing): void {
  if (!nextThingWanted.peek()) return;
  const before = nextState.peek();
  const now = Date.now();
  commit(notNowNext(before, t, now));
  nextClock.value = now;
  // Undo takes this answer back and no other: one given since (another Not now, something opened) stays.
  const undo = () => {
    if (!nextThingWanted.peek()) return;
    const undoNow = Date.now();
    commit(undoNotNowNext(nextState.peek(), t, now, undoNow));
    nextClock.value = undoNow;
  };
  toast("Not now. Mini remembers that on this device.", { icon: "info", action: "Undo", onAction: undo });
}

let wired = false;
let stopTick: (() => void) | null = null;
let stopWire: (() => void) | null = null;
/** Follow the lab: while it is on, look at the clock and at Schedule every minute the window can be seen. Idempotent. */
export function wireNextThing(): void {
  if (wired) return;
  wired = true;
  stopWire = effect(() => {
    const on = nextThingWanted.value;
    void appById.value; // Schedule installed or removed
    stopTick?.();
    stopTick = null;
    if (!on) { nextEvents.value = []; return; }
    const tick = () => { nextClock.value = Date.now(); commit(pruneNext(nextState.peek(), Date.now())); void pullNextEvents(); };
    tick();
    stopTick = visibleInterval(tick, NEXT_TICK_MS);
  });
}

/** Test hook. */
export function __resetNextForTests(): void {
  pullSeq = 0;
  stopWire?.();
  stopWire = null;
  stopTick?.();
  stopTick = null;
  wired = false;
  nextState.value = emptyNext();
  nextEvents.value = [];
  nextClock.value = Date.now();
}
