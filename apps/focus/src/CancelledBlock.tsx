// A block cancelled by mistake can be brought back, as it was: one quiet line under Start, for as long as Focus still can
// (undo.ts: 10 minutes, and a block that was running only until its own time is up). What it shows is the session the timer
// already holds, so nothing more is stored, and the line is there too when Focus is opened again within that time.
import { Icon } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { RESTORE_WINDOW_MS, restoreProblem, stateBefore } from "./undo";

export interface CancelledSession { title: string; status: string; startedAt?: string; endsAt?: string; remainingMs?: number; completedAt?: string }
export interface BringBack { title: string; was: "active" | "paused"; /** When it can no longer be brought back. */ until: number }

/** What can be brought back now, or null. */
export function bringBackOf(s: CancelledSession | undefined, now: number): BringBack | null {
  if (s?.status !== "cancelled" || !s.startedAt || !s.endsAt || !s.completedAt) return null;
  const was = stateBefore(undefined, s), cancelledAt = Date.parse(s.completedAt), endsAt = Date.parse(s.endsAt);
  if (restoreProblem(was, cancelledAt, endsAt, s.remainingMs, now)) return null;
  const late = cancelledAt + RESTORE_WINDOW_MS;
  return { title: s.title.trim(), was, until: was === "active" ? Math.min(late, endsAt) : late };
}

export function CancelledBlock(props: { session: CancelledSession | undefined; disabled: boolean; onBringBack: (was: "active" | "paused") => void }) {
  const [now, setNow] = useState(() => Date.now());
  // Read against the clock at each draw: the session may be newer than the last time kept here.
  const back = bringBackOf(props.session, Math.max(now, Date.now()));
  const until = back?.until;
  useEffect(() => {
    if (until === undefined) return;
    const t = setTimeout(() => setNow(Date.now()), Math.max(0, until - Date.now()) + 1);
    return () => clearTimeout(t);
  }, [until]);
  if (!back) return null;
  return <div class="cancelled-row">
    <p class="cancelled-say">{back.title ? <>Cancelled <strong class="cancelled-t">{back.title}</strong></> : "Focus block cancelled"}</p>
    <button type="button" class="sec-btn" aria-label={`Bring back ${back.title || "the focus block"}`} title="Go on with this block as it was" disabled={props.disabled} onClick={() => props.onBringBack(back.was)}><Icon name="history" size={13} />Bring it back</button>
  </div>;
}
