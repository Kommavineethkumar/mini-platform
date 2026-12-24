// Apps that grow, the shell's side (lab `labs.grow`; the model is state/grow.ts). While the lab is on it keeps, on this device only,
// how often each installed app is opened (the same opens the host counts for AK10, through `openTaps`) and how long one of its
// views has the person's focus while Mini's window is in front, how often one of its widgets is used (`widgetTaps`: a sidebar
// widget expanded, its details opened or one of its buttons run), and which apps are installed. With the lab off it notes nothing
// and Library is unchanged. `growPreview` (the Garden's "Weeks from now") only reads the record.
//
// What it never does: remove, disable or hide an app, or send anything anywhere. Nothing is noted while Mini is locked or when app
// use counting is turned off. A wilted tile only offers "Uninstall it?"; the press opens the app's own Uninstall and its confirmation.
import { computed, effect, signal } from "@preact/signals";
import { lockedNow } from "./audience";
import {
  GROW_KEY, emptyGrow, growTile, noteDwell, noteInstalled, noteOpen, noteWidget, parseGrow, projectTile, pruneGrow, resumeGrow, snoozeNudge,
  type GrowApp, type GrowAppFacts, type GrowState, type GrowTile, type HostCount,
} from "./grow";
import { labGrow } from "./labs";
import { appById, focused } from "./store";
import { openTaps, usageInfo, widgetTaps } from "./usage";
import { visibleInterval } from "./visibleInterval";

/** How often focus time is credited while the window can be seen. */
export const GROW_TICK_MS = 15_000;
/** How often the tiles look at the clock (fading and wilting move by days). */
const CLOCK_MS = 10 * 60_000;
const CORE = "core";

const local = typeof localStorage === "undefined" ? undefined : localStorage;
const stored = (): string | null => { try { return local?.getItem(GROW_KEY) ?? null; } catch { return null; } };
const read = (now = Date.now()): GrowState => parseGrow(stored(), now);

/** The record on this device. Absent from storage until the lab is first turned on. */
export const growState = signal<GrowState>(read());
export const growClock = signal(Date.now());

/** Set when the person turned the lab off, so turning it back on watches from then instead of counting the gap as unused. */
const OFF_KEY = `${GROW_KEY}.off`;

function write(next: GrowState) {
  try { local?.setItem(GROW_KEY, JSON.stringify(next)); } catch { /* private mode or full: kept for this session */ }
  growState.value = next;
}

/** Change the record: read storage first, so two windows add to the same record. */
function update(fn: (s: GrowState) => GrowState) {
  const now = Date.now();
  const raw = stored();
  // Nothing stored yet: a record started now (or the one kept in memory where storage is unavailable).
  const mem = growState.peek();
  const cur = raw ? parseGrow(raw, now) : mem.known.length || Object.keys(mem.apps).length ? mem : emptyGrow(now);
  const next = fn(cur);
  if (next !== cur || !raw) write(next);
  else if (next !== growState.peek()) growState.value = next;
}

if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === GROW_KEY) growState.value = read(); });

const counting = () => usageInfo.peek()?.enabled !== false;

/** Whether Mini notes use now: the lab is on, Mini is not locked and app use counting is not off. */
export function growNoting(): boolean {
  return labGrow.peek() && !lockedNow.peek() && counting();
}

type TileOf = (app: GrowAppFacts, rec: GrowApp | undefined, since: number, now: number, host?: HostCount) => GrowTile;

/** A tile for every installed app, by app id, drawn by `tile`. Empty with the lab off. Reads the signals, so a caller re-runs on change. */
function tilesWith(tile: TileOf): Map<string, GrowTile> {
  const out = new Map<string, GrowTile>();
  if (!labGrow.value) return out;
  const s = growState.value;
  const now = growClock.value;
  const info = usageInfo.value;
  const host = new Map((info?.enabled ? info.apps : []).map((a) => [a.app, a.opens] as const));
  for (const a of appById.value.values()) {
    if (a.id === CORE) continue;
    const opens = host.get(a.id);
    out.set(a.id, tile(
      { id: a.id, opens: (a.manifest.views ?? []).length > 0, required: a.required === true, dev: a.source === "dev" },
      s.apps[a.id], s.since, now, opens && info ? { opens, windowDays: info.windowDays } : undefined,
    ));
  }
  return out;
}

/** The tiles for the installed apps, by app id. Empty with the lab off. */
export const growTiles = computed<ReadonlyMap<string, GrowTile>>(() => tilesWith(growTile));

/**
 * "Weeks from now": the tiles as they would look `weeks` weeks ahead if use went on as it is (state/grow.ts `projectTile`). A
 * preview only: it reads the record and changes, notes and stores nothing. 0 weeks is the live garden.
 */
export function growPreview(weeks: number): ReadonlyMap<string, GrowTile> {
  return weeks <= 0 ? growTiles.value : tilesWith((app, rec, since, now, host) => projectTile(app, rec, since, now, weeks, host));
}

/** "Not now" on a wilted app's nudge: it stays quiet for six weeks, or until the app is used again. */
export function snoozeGrowNudge(appId: string): void {
  update((s) => snoozeNudge(s, appId, Date.now()));
}

/** "Start over": the record of opens and focus time is deleted; Mini watches from now. */
export function forgetGrow(): void {
  try { local?.removeItem(GROW_KEY); } catch { /* nothing kept */ }
  const fresh = noteInstalled(emptyGrow(Date.now()), [...appById.peek().keys()].filter((id) => id !== CORE), Date.now());
  if (labGrow.peek()) write(fresh); else growState.value = fresh;
  growClock.value = Date.now();
}

// Focus time: the view being timed and since when.
let track: { appId: string; at: number } | null = null;
const shown = () => typeof document === "undefined" || (document.visibilityState !== "hidden" && (typeof document.hasFocus !== "function" || document.hasFocus()));

/** One step: credit the view being timed, then time the one in focus now (if Mini may note it). Exported for tests. */
export function growStep(now: number = Date.now(), inFront: boolean = shown()): void {
  const ok = growNoting();
  if (track && ok) {
    const t = track;
    const secs = (now - t.at) / 1000;
    if (secs >= 1) update((s) => noteDwell(s, t.appId, secs, now));
  }
  const id = focused.peek()?.appId;
  track = ok && inFront && id && id !== CORE ? { appId: id, at: now } : null;
}

let wired = false;
let stops: (() => void)[] = [];
/** Follow the lab: note opens and focus time while it is on, and which apps are installed. Idempotent. */
export function wireGrow(): void {
  if (wired) return;
  wired = true;
  const tap = (appId: string) => { if (appId !== CORE && growNoting()) update((s) => noteOpen(s, appId, Date.now())); };
  openTaps.add(tap);
  stops.push(() => openTaps.delete(tap));
  // A widget used counts toward its app too, at a lower weight than an open (state/grow.ts `noteWidget`).
  const widgetTap = (appId: string) => { if (appId !== CORE && growNoting()) update((s) => noteWidget(s, appId, Date.now())); };
  widgetTaps.add(widgetTap);
  stops.push(() => widgetTaps.delete(widgetTap));
  // While the lab is on: focus time is timed, and the tiles look at the clock. With it off none of this is listening or ticking.
  let stopWatch: (() => void) | null = null;
  const watch = (): (() => void) => {
    const onVis = () => growStep();
    const unsubs: (() => void)[] = [];
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVis);
      unsubs.push(() => document.removeEventListener("visibilitychange", onVis));
    }
    if (typeof window !== "undefined") {
      window.addEventListener("focus", onVis);
      window.addEventListener("blur", onVis);
      unsubs.push(() => { window.removeEventListener("focus", onVis); window.removeEventListener("blur", onVis); });
    }
    unsubs.push(visibleInterval(() => growStep(), GROW_TICK_MS));
    unsubs.push(visibleInterval(() => {
      growClock.value = Date.now();
      if (labGrow.peek()) update((s) => pruneGrow(s, Date.now()));
    }, CLOCK_MS));
    return () => { for (const u of unsubs) u(); };
  };
  stops.push(() => { stopWatch?.(); stopWatch = null; });
  // The switch: on for the first time starts the record; back on after the person turned it off watches from then.
  let was = false;
  stops.push(effect(() => {
    const on = labGrow.value;
    if (on && !was) {
      let resumed = false;
      try { resumed = typeof local?.getItem(OFF_KEY) === "string"; local?.removeItem(OFF_KEY); } catch { /* storage unavailable */ }
      update((s) => (resumed ? resumeGrow(s, Date.now()) : s));
      growClock.value = Date.now();
      stopWatch?.();
      stopWatch = watch();
    } else if (!on && was) {
      try { local?.setItem(OFF_KEY, String(Date.now())); } catch { /* storage unavailable */ }
      track = null;
      stopWatch?.();
      stopWatch = null;
    }
    was = on;
  }));
  // Which apps are installed (a new install starts its idle clock; an update changes nothing).
  stops.push(effect(() => {
    const ids = [...appById.value.keys()].filter((id) => id !== CORE);
    if (!labGrow.value || !ids.length) return;
    update((s) => noteInstalled(s, ids, Date.now()));
  }));
  // Focus moving to another view is a step.
  stops.push(effect(() => { void focused.value?.appId; void labGrow.value; void lockedNow.value; growStep(); }));
}

/** Test hook. */
export function __resetGrowForTests(): void {
  for (const s of stops) s();
  stops = [];
  wired = false;
  track = null;
  growState.value = read();
  growClock.value = Date.now();
}
