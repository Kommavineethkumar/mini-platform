// Chrome on demand (labs.chromeond; shell.html#chrome-on-demand): whether the top band has stepped aside into a seam, and each
// pane's pace. The decisions are in chromeOnDemandModel.ts; the seam, the grip and the ways back are drawn and heard in
// frame/ChromeSeam.tsx. Activity reaches here from the shell's own pages and, kinds only, from app frames (`shell.busy`).
// The per-pane choice is kept in this device's localStorage; the stepped-aside state is this window's alone and is never
// kept. Nothing leaves the device and nothing here changes what any app or the agent may do.
import { batch, effect, signal } from "@preact/signals";
import { labChromeOnDemand } from "./labSignals";
import { focused } from "./store";
import {
  afterFor, emptyPrefs, parsePrefs, PREFS_KEY, shouldSettle, stepRun, withChoice,
  type BackHow, type BusyKind, type BusyRun, type ChromePrefs, type SettleAfter,
} from "./chromeOnDemandModel";

function loadPrefs(): ChromePrefs {
  try { return parsePrefs(typeof localStorage === "undefined" ? null : localStorage.getItem(PREFS_KEY)); } catch { return emptyPrefs; }
}

/** Each pane's pace (Never until the person sets one), on this device. */
export const chromePrefs = signal<ChromePrefs>(loadPrefs());
/** The band has stepped aside into the seam. One window-wide state, however many panes. */
export const bandSettled = signal(false);
/** The stretch of work in the focused pane that counts toward stepping aside. */
export const chromeRun = signal<BusyRun | null>(null);
/**
 * Why the band may not step aside right now, or null: set by the seam (frame/ChromeSeam.tsx) from what the band is showing.
 * `needs`: the island has something to say (a request, an activity, a live microphone, Voice); `edit`: the layout editor is on;
 * `stage`: a skin or the launcher strip already hides the band; `frame`: a theme's frame draws no band.
 */
export const chromeHold = signal<"needs" | "edit" | "stage" | "frame" | null>(null);
/** What brought the band back last (for the seam's tests and the docs; not shown). */
export const bandBackBy = signal<BackHow | null>(null);

/** The focused pane's pace. */
export const focusedAfter = (): SettleAfter => afterFor(chromePrefs.peek(), focusedPane());

/** The pane the rule follows: the focused view (or, with none focused, the first column, as the rest of the shell reads it). */
const focusedPane = (): string | null => focused.peek()?.id ?? null;

function settle(): void {
  if (bandSettled.peek()) return;
  batch(() => { bandSettled.value = true; bandBackBy.value = null; });
}

/** Bring the band back, by whatever way. The count starts again from nothing. */
export function bringBandBack(how: BackHow): void {
  batch(() => {
    chromeRun.value = null;
    if (!bandSettled.peek()) return;
    bandSettled.value = false;
    bandBackBy.value = how;
  });
}

/**
 * A second of typing or reading in `pane`. Counted only for the focused pane (focus carries the rule), only with the lab on and
 * nothing holding the band; once the run is as long as the pane's pace, the band steps aside.
 */
export function noteBusy(pane: string, kind: BusyKind, at = Date.now()): void {
  if (!labChromeOnDemand.peek() || chromeHold.peek() || bandSettled.peek()) return;
  if (!pane || pane !== focusedPane()) return;
  const after = afterFor(chromePrefs.peek(), pane);
  if (after === 0) { if (chromeRun.peek()) chromeRun.value = null; return; }
  const run = stepRun(chromeRun.peek(), pane, kind, at);
  chromeRun.value = run;
  if (shouldSettle(run, after)) settle();
}

/** Set a pane's pace (0 is Never) and keep it on this device. Never on the focused pane brings the band back at once. */
export function setPaneSettle(pane: string, after: SettleAfter, at = Date.now()): void {
  const next = withChoice(chromePrefs.peek(), pane, after, at);
  chromePrefs.value = next;
  try {
    if (Object.keys(next.panes).length) localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    else localStorage.removeItem(PREFS_KEY);
  } catch { /* private mode: kept for this session */ }
  if (pane !== focusedPane()) return;
  if (after === 0) bringBandBack("never");
  else if (!bandSettled.peek() && !chromeHold.peek() && labChromeOnDemand.peek() && shouldSettle(chromeRun.peek(), after)) settle();
}

let wired = false;
/** Follow the lab, the focused pane and what holds the band. Called once from Frame. */
export function wireChromeOnDemand(): void {
  if (wired) return;
  wired = true;
  // Off: the band is back and nothing counts.
  effect(() => { if (!labChromeOnDemand.value) bringBandBack("off"); });
  // Focus moves the rule with it: a new pane starts from nothing, and a pane set to Never has the band.
  let last = focusedPane();
  effect(() => {
    const id = focused.value?.id ?? null;
    if (id === last) return;
    last = id;
    chromeRun.value = null;
    if (bandSettled.peek() && afterFor(chromePrefs.peek(), id) === 0) bringBandBack("never");
  });
  // Something in the band needs the person (a request, an activity, Voice), the layout editor is on, or there is no band.
  effect(() => { if (chromeHold.value) bringBandBack("needs"); });
}

/** Tests: forget what this module holds (and re-read the device's prefs). */
export function resetChromeOnDemandForTest(): void {
  batch(() => {
    chromePrefs.value = loadPrefs();
    bandSettled.value = false;
    chromeRun.value = null;
    chromeHold.value = null;
    bandBackBy.value = null;
  });
}
