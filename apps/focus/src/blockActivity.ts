// The running block as a live entry in the island (CONTRACT § 3.11): the time left counts down by itself, with Pause and five
// more minutes on it, or Resume while it is paused. It says nothing about what the block is for: the island is also seen while
// Mini is locked. An older Mini without live entries gets the one text line Focus always wrote.
//
// Mini follows this entry (Labs › Focus dims the world, ui/shell/src/state/focusDim.ts reads its id and its end), so the id stays.
import type { WorkerCtx } from "@mini/sdk/worker";
import { BLOCK_MAX, MORE_MIN } from "./moreTime";

export const BLOCK_ACTIVITY = "block";
export const PAUSE = "pause", RESUME = "resume", MORE = "more";

export type Moment =
  | { state: "running"; endsAt: number; durationMin: number; /** The block begins (or comes back): the entry is made anew. */ fresh?: boolean }
  | { state: "paused"; remainingMs: number; fresh?: boolean }
  | { state: "done"; minutes: number }
  | { state: "gone" };

const minutesLeft = (ms: number) => Math.max(1, Math.ceil(ms / 60_000));
const MINUTE = 60_000;

/** The call for a moment of the block. Going on uses `update`, so an entry the person closed stays closed until the next block. */
export function blockCall(m: Moment, now: number): Record<string, unknown> {
  const id = BLOCK_ACTIVITY;
  if (m.state === "gone") return { op: "end", id, dismissAfterMs: 0 };
  if (m.state === "done") return { op: "end", id, final: { title: "Focus block complete", ...(m.minutes >= 1 ? { subtitle: `${m.minutes} min` } : {}), icon: "check", tint: "ok" }, dismissAfterMs: 10_000 };
  const fields: Record<string, unknown> = m.state === "running"
    ? {
        title: "Focus", subtitle: "Counting down to the end of the block", icon: "clock", startedAt: now, endsAt: m.endsAt, staleAt: m.endsAt + 2 * MINUTE,
        actions: [{ id: PAUSE, label: "Pause" }, ...(m.durationMin + MORE_MIN <= BLOCK_MAX ? [{ id: MORE, label: `Add ${MORE_MIN} min` }] : [])],
      }
    : { title: "Focus is paused", subtitle: `${minutesLeft(m.remainingMs)} min left`, icon: "pause", compact: { text: "Paused" }, actions: [{ id: RESUME, label: "Resume" }] };
  if (m.fresh) return { op: "start", id, kind: "timer", ...fields };
  return { op: "update", id, ...fields, ...(m.state === "running" ? { compact: null } : { startedAt: null, endsAt: null, staleAt: null }) };
}

/** The one line an older Mini shows, in the words it reads ("Focus · 25m left", "Focus · paused"). */
export function blockLine(m: Moment, now: number): { state: string; text: string } {
  if (m.state === "running") return { state: "working", text: `Focus · ${minutesLeft(m.endsAt - now)}m left` };
  if (m.state === "paused") return { state: "working", text: "Focus · paused" };
  return m.state === "done" ? { state: "done", text: "Focus block complete" } : { state: "rest", text: "" };
}

/** Show it. The block itself never waits on this or fails for it. */
export async function showBlock(c: WorkerCtx, m: Moment): Promise<void> {
  const now = Date.now();
  try { await c.cap("notify", "activity", blockCall(m, now)); } catch {
    await c.cap("notify", "island", blockLine(m, now)).catch(() => {});
  }
}
