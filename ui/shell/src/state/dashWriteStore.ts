// Dashboard that writes itself, the shell's side (labs.dashwrite; the model is state/dashWrite.ts). Keeps the record of app opens
// on this device (app id and time, nothing else) while the lab is on, gathers what Mini already keeps (the host's usage counters,
// Rooms' visits, Schedule's "Up next" times, Gravity's weights) and sends the Dashboard its hints (bridge `dashwrite`).
//
// What it never does: add, remove or move a widget, send, post, run anything or fetch from the network. The Dashboard draws the
// hints as ghost widgets; only the person's press there adds one. Nothing is noticed or sent while the lab is off, while Mini is
// locked, presenting or in Do Not Disturb, when the organisation turned suggestions off (`dashboard.proactive`), or when the
// person said "Don't suggest from my usage".
import { computed, effect, signal } from "@preact/signals";
import { sidebarRowsPrivate, type DashWriteHint } from "@mini/types";
import { api } from "../api/client";
import { broadcast } from "../frame/bridge";
import { lastVisit, weightOf } from "./gravity";
import { labDashWrite, labGravity } from "./labs";
import { SCHEDULE_APP, eventsFromWidget } from "./mise";
import { roomsState } from "./roomsStore";
import { entries } from "./sidebar";
import { gravityEligible } from "./sidebarModel";
import { appById, toast } from "./store";
import { blockedBy } from "./suggestionsModel";
import { dashboardWatching, gate, suggestionState } from "./suggestions";
import { openTaps, usageInfo } from "./usage";
import { DASHBOARD_APP } from "./widgets";
import { visibleInterval } from "./visibleInterval";
import {
  DASHWRITE_KEY, dashHints, emptyDashWrite, noteOpen, parseDashWrite, pruneDashWrite,
  type DashWriteState, type DwApp, type DwRoom, type DwTab,
} from "./dashWrite";

/** How often the hints look at the clock, and at Schedule while the Dashboard is on screen. */
export const DASHWRITE_TICK_MS = 10 * 60_000;

const local = typeof localStorage === "undefined" ? undefined : localStorage;
const read = (): DashWriteState => { try { return parseDashWrite(local?.getItem(DASHWRITE_KEY) ?? null); } catch { return emptyDashWrite(); } };

/** The record of app opens, on this device only. */
export const dashWriteState = signal<DashWriteState>(read());
/** Schedule's next events (start times only), read while the lab is on and the Dashboard is on screen. */
export const dashEvents = signal<number[]>([]);
export const dashClock = signal(Date.now());

function commit(next: DashWriteState) {
  if (next === dashWriteState.peek()) return;
  dashWriteState.value = next;
  try { if (next.opens.length) local?.setItem(DASHWRITE_KEY, JSON.stringify(next)); else local?.removeItem(DASHWRITE_KEY); } catch { /* private mode or full: kept for this session */ }
}
if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === DASHWRITE_KEY) dashWriteState.value = read(); });

/** Whether suggestions may be made now: the lab is on and nothing blocks them. */
export const dashWriteOn = computed(() => {
  if (!labDashWrite.value) return false;
  const g = gate.value;
  return !blockedBy(g) && g.usageOn && !suggestionState.value.ledger.neverUsage;
});

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** Installed apps as the model needs them. */
const dwApps = computed(() => {
  const out = new Map<string, DwApp>();
  for (const a of appById.value.values()) out.set(a.id, { id: a.id, name: a.manifest.name, enabled: a.enabled !== false, widgets: (a.manifest.widgets ?? []).length });
  return out;
});

/** Rooms with the apps in their panes, dock and side panel. */
function rooms(): DwRoom[] {
  return roomsState.value.rooms.map((r) => {
    const l = r.layout;
    const apps = new Set<string>();
    for (const p of l.panes ?? []) apps.add(p.appId);
    if (l.dock?.appId) apps.add(l.dock.appId);
    if (l.sidePanel?.appId) apps.add(l.sidePanel.appId);
    return { id: r.id, name: r.name, apps: [...apps], visits: r.visits };
  });
}

/** Gravity's weighted tabs (only with Gravity on; never a pinned, private or redacted row, and no titles). */
function tabs(now: number): DwTab[] {
  if (!labGravity.value) return [];
  const apps = appById.value;
  return entries.value
    .filter((e) => gravityEligible(e, sidebarRowsPrivate(apps.get(e.appId)?.manifest)))
    .map((e) => ({ appId: e.appId, weight: weightOf(e, now), lastVisit: lastVisit(e, now) }));
}

/** The hints the Dashboard is sent now: none with the lab off or suggestions blocked. */
export const dashWriteHints = computed<DashWriteHint[]>(() => {
  if (!dashWriteOn.value) return [];
  const now = dashClock.value;
  return dashHints({
    now, apps: dwApps.value, opens: dashWriteState.value.opens,
    counted: usageInfo.value?.enabled ? usageInfo.value.apps : [],
    rooms: rooms(), events: dashEvents.value, scheduleApp: SCHEDULE_APP, tabs: tabs(now), time: clock,
    skip: new Set([DASHBOARD_APP, "core"]),
  });
});

/** Send the Dashboard its hints (and whether the lab is on, so it can show nothing and keep no tally when off). */
export function postDashWrite(): void {
  broadcast({ type: "dashwrite", on: dashWriteOn.peek(), hints: dashWriteHints.peek() }, (c) => c.appId === DASHBOARD_APP);
}

/** "Forget what it noticed" on the Dashboard: the record of app opens is deleted. */
export function clearDashOpens(): void {
  commit(emptyDashWrite());
  dashClock.value = Date.now();
  toast("Mini forgot the app opens it noticed for the Dashboard.", { icon: "check" });
}

/** Which Schedule read is the latest; an older one's answer is ignored. */
let pulls = 0;
/** Read Schedule's next events now: times only, never titles. Nothing when it is not installed or the lab is off. */
export async function pullDashEvents(): Promise<void> {
  const mine = ++pulls;
  const app = appById.peek().get(SCHEDULE_APP);
  if (!dashWriteOn.peek() || !app || app.enabled === false) { dashEvents.value = []; return; }
  try {
    const events = eventsFromWidget((await api.widgetRead(SCHEDULE_APP, "next")).data).map((e) => e.start);
    // An answer that arrives after the lab went off (or after a newer read began) is dropped, so Schedule's times are not kept.
    if (mine === pulls && dashWriteOn.peek()) dashEvents.value = events;
  }
  catch { if (mine === pulls) dashEvents.value = []; /* Schedule is off or its widget failed: the other sources still work */ }
}

let wired = false;
let stops: (() => void)[] = [];
/** Follow the lab: note opens while it is on, re-rank on a timer the window can be seen, and keep the Dashboard told. Idempotent. */
export function wireDashWrite(): void {
  if (wired) return;
  wired = true;
  const tap = (appId: string) => { if (dashWriteOn.peek() && appId !== DASHBOARD_APP) { commit(noteOpen(dashWriteState.peek(), appId, Date.now())); dashClock.value = Date.now(); } };
  openTaps.add(tap);
  stops.push(() => openTaps.delete(tap));
  let stopTick: (() => void) | null = null;
  stops.push(effect(() => {
    const on = dashWriteOn.value;
    stopTick?.();
    stopTick = null;
    if (!on) { pulls++; dashEvents.value = []; return; }
    const tick = () => { dashClock.value = Date.now(); commit(pruneDashWrite(dashWriteState.peek(), Date.now())); if (dashboardWatching.peek()) void pullDashEvents(); };
    tick();
    stopTick = visibleInterval(tick, DASHWRITE_TICK_MS);
  }));
  stops.push(() => { stopTick?.(); stopTick = null; });
  // The Dashboard coming on screen reads Schedule once (the timer covers the rest).
  stops.push(effect(() => { if (dashboardWatching.value && dashWriteOn.peek()) void pullDashEvents(); }));
  // The Dashboard hears every change.
  stops.push(effect(() => { void dashWriteOn.value; void dashWriteHints.value; postDashWrite(); }));
}

/** Test hook. */
export function __resetDashWriteForTests(): void {
  for (const s of stops) s();
  stops = [];
  wired = false;
  dashWriteState.value = emptyDashWrite();
  dashEvents.value = [];
  dashClock.value = Date.now();
}
