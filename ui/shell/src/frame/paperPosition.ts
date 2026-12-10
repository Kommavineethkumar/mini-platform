// Passing paper, round thirty: where you were reading goes with the pane (CONTRACT § 5, "Opening where you were reading"). The
// hub's pane bundle carries "URL, scroll, selection, form state"; a pass on this device carried the view params only, so the
// pane landed at its top however far down the person was when they handed it across.
//
//  - On the press of Hand across, with "Open it where I am reading" left on, the dialog asks the pane's app `view.position`
//    (`askReading`): fractions of how far its main scroller can move. The record keeps them (state/passingPaper.ts `reading`).
//  - The first time a window shows the passed pane (a room it is in, or the window it went to), its new frame is asked
//    `view.position.set` with them (`openAtReading`), once per pass in that window, so a reload or re-entering the room never
//    moves a pane the person has scrolled since.
//
// Only a scroll position crosses, and only on this device. Nothing is clicked, typed, selected or sent. An app on an older SDK
// answers `not_found`: the pane opens at its top, as before. With the lab off nothing is asked.
import { PLACE_REPLY_MS, VIEW_POSITION, VIEW_POSITION_SET, parsePlacedAnswer, parseReadingSpot, type ReadingSpot } from "@mini/types/viewPosition";
import { callFrame, frameById, onFrameReady, type FrameCtx } from "./bridge";
import { labPaper } from "../state/labSignals";
import { passById } from "../state/passingPaper";
import { shownPass } from "../state/paperRoomsStore";

/** How long Hand across waits for the pane to say where it is being read, before the pass goes without it. */
export const POSITION_WAIT_MS = 800;
/** In this window only: the passes it has already opened at their reading spot (newest last). */
export const OPENED_KEY = "mini.passingPaper.openedAt";
const MAX_OPENED = 100;
/** When a newly ready frame is looked at again: the record may name its pane a moment after the frame said hello. */
export const LOOK_AGAIN_MS: readonly number[] = [0, 400, 1500];

/** Whether the pane `itemId` has a ready frame of app `appId` that could be asked where it is being read. */
export function canAskReading(itemId: string, appId: string): boolean {
  const ctx = frameById(itemId);
  return !!ctx?.ready && ctx.appId === appId;
}

/** Ask the pane `itemId` where it is being read. Null at its top, with no ready frame, on an older SDK or when it is slow. */
export async function askReading(itemId: string, appId: string, waitMs = POSITION_WAIT_MS): Promise<ReadingSpot | null> {
  const ctx = frameById(itemId);
  if (!ctx?.ready || ctx.appId !== appId) return null;
  const reply = await callFrame(ctx, VIEW_POSITION, {}, waitMs);
  if (reply.error) return null;
  return parseReadingSpot(reply.output);
}

/** Passes opened here when session storage can't be read or written. */
const openedMem = new Set<string>();
function opened(): string[] {
  try {
    const v = JSON.parse(globalThis.sessionStorage?.getItem(OPENED_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch { return []; }
}
function markOpened(passId: string): void {
  openedMem.add(passId);
  try { globalThis.sessionStorage?.setItem(OPENED_KEY, JSON.stringify([...opened().filter((x) => x !== passId), passId].slice(-MAX_OPENED))); } catch { /* kept in memory */ }
}
const wasOpened = (passId: string) => openedMem.has(passId) || opened().includes(passId);

/**
 * Open the passed pane that frame `ctx` shows where its giver was reading, the first time this window shows it. Whether it was
 * placed there. Nothing for a pane that is no pass's, a pass with no reading spot, another app's frame, or with the lab off.
 */
export async function openAtReading(ctx: FrameCtx): Promise<boolean> {
  if (!labPaper.peek() || !ctx.ready) return false;
  const passId = shownPass(ctx.itemId);
  const p = passId ? passById(passId) : undefined;
  if (!p?.reading || ctx.appId !== (p.place?.appId ?? p.window?.appId) || wasOpened(p.id)) return false;
  // Once per pass in this window, whatever the answer: never again over the holder's own scrolling.
  markOpened(p.id);
  const reply = await callFrame(ctx, VIEW_POSITION_SET, p.reading, PLACE_REPLY_MS);
  return !reply.error && parsePlacedAnswer(reply.output).placed;
}

/** Watch frames as they get ready, while the lab is on (mounted by frame/PassingPaper.tsx). The function returned stops it. */
export function watchReading(): () => void {
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const stop = onFrameReady((ctx) => {
    for (const ms of LOOK_AGAIN_MS) {
      const t = setTimeout(() => { timers.delete(t); if (frameById(ctx.itemId) === ctx) void openAtReading(ctx); }, ms);
      timers.add(t);
    }
  });
  return () => { stop(); for (const t of timers) clearTimeout(t); timers.clear(); };
}

export function __resetPaperPositionForTests(): void {
  openedMem.clear();
  try { globalThis.sessionStorage?.removeItem(OPENED_KEY); } catch { /* none */ }
}
