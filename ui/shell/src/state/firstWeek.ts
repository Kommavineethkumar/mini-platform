// First-week steps (flow ONB-23, the live half; the rules are in firstWeekModel.ts, the rows in frame/firstWeekCommands.ts):
// during a person's first seven days the empty command bar suggests one step, and "Not now" puts it off for good. Per device,
// never synced. Someone who already used Mini when this shipped never sees it. Settings › General › Show tips turns it off.
import { signal } from "@preact/signals";
import { api } from "../api/client";
import { hintMemory, hintsBlocked, tipsOff } from "./firstHints";
import {
  EMPTY_WEEK, FIRST_WEEK_KEY, markWeekDone, nextWeekStep, parseWeek, serializeWeek, skipWeekStep as skipped, stampWeek, weekOpen,
  type WeekMemory, type WeekStepId,
} from "./firstWeekModel";
import { readMemory as readRehearsal } from "./rehearse";
import { openOnStage } from "./stageMode";
import { openCore, paletteOpen } from "./store";

const storage = (): Storage | null => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } };
const readWeek = (): WeekMemory => { try { return parseWeek(storage()?.getItem(FIRST_WEEK_KEY)); } catch { return EMPTY_WEEK; } };

/** What this device remembers about the first week. */
export const weekMemory = signal<WeekMemory>(readWeek());
/** The step the bar suggests now, or null. Set by `refreshWeek` when the palette opens. */
export const theWeekStep = signal<WeekStepId | null>(null);

/** How long a look at the host's models stays good (the bar can open many times a minute). */
const MODEL_CHECK_MS = 60_000;
let modelCheck: { at: number; connected: boolean | null } | null = null;
let importReady: () => boolean = () => false;
let wired = false;

function remember(next: WeekMemory): void {
  if (next === weekMemory.peek()) return;
  weekMemory.value = next;
  try { storage()?.setItem(FIRST_WEEK_KEY, serializeWeek(next)); } catch { /* a full or refused store: the week still keeps to this session */ }
}

/** A model or agent is connected: true or false, or null when the host could not be asked (so nothing is suggested). */
async function modelConnected(now: number): Promise<boolean | null> {
  if (modelCheck && now - modelCheck.at < MODEL_CHECK_MS) return modelCheck.connected;
  const [providers, agents] = await Promise.allSettled([api.providers(), api.acpRegistrations()]);
  const count = (r: PromiseSettledResult<unknown[]>) => (r.status === "fulfilled" && Array.isArray(r.value) ? r.value.length : null);
  const p = count(providers);
  const a = count(agents);
  const connected = (p ?? 0) > 0 || (a ?? 0) > 0 ? true : p === null || a === null ? null : false;
  modelCheck = { at: now, connected };
  return connected;
}

/** Work out the step to suggest. Called when the palette opens. Stays silent when the host cannot be reached. */
export async function refreshWeek(): Promise<void> {
  const now = Date.now();
  const ready = importReady();
  const blocked = tipsOff.peek() || hintsBlocked.peek();
  const first = weekMemory.peek();
  // The host is asked only while the model step could still show: not after the week, with tips off, or once it is done or put off.
  const asks = !blocked && weekOpen(first, now) && !first.done.includes("model") && !first.skipped.includes("model");
  const connected = asks ? await modelConnected(now) : null;
  // A model that is connected counts as done for good, so removing its key later does not bring the step back.
  if (connected === true) remember(markWeekDone(weekMemory.peek(), "model"));
  theWeekStep.value = nextWeekStep(weekMemory.peek(), now, { tipsOff: blocked, importReady: ready, modelConnected: connected });
}

/** The bookmarks moved in through Moving day: the import step is done. */
export function noteBookmarksMoved(): void {
  remember(markWeekDone(weekMemory.peek(), "import"));
  if (theWeekStep.peek() === "import") theWeekStep.value = null;
}

/** Open the page of the step, and close the bar. */
export function doWeekStep(id: WeekStepId): void {
  paletteOpen.value = false;
  // The person is off to connect a model: the next look at the host must be a fresh one, not the minute-old "none".
  if (id === "model") modelCheck = null;
  openOnStage(() => { if (id === "import") openCore("moving"); else openCore("settings", "models"); });
}

/** "Not now": the step stays hidden for good on this device. */
export function skipWeekStep(id: WeekStepId): void {
  remember(skipped(weekMemory.peek(), id));
  if (theWeekStep.peek() === id) theWeekStep.value = null;
}

/**
 * Start the week on first run (or retire it for someone already using Mini) and follow other windows' changes.
 * `ready` says whether the import page would lead somewhere (Moving day is on and the Browser app can import).
 */
export function wireFirstWeek(ready: () => boolean): void {
  importReady = ready;
  if (wired || typeof window === "undefined") return;
  wired = true;
  const alreadyUsingMini = hintMemory.peek().seen.length > 0 || readRehearsal(storage()).done.length > 0;
  remember(stampWeek(weekMemory.peek(), Date.now(), alreadyUsingMini));
  window.addEventListener("storage", (e) => {
    if (e.key === FIRST_WEEK_KEY || e.key === null) weekMemory.value = readWeek();
  });
}

/** Test hook. */
export function resetFirstWeekForTest(): void {
  weekMemory.value = readWeek();
  theWeekStep.value = null;
  modelCheck = null;
  importReady = () => false;
  wired = false;
}
