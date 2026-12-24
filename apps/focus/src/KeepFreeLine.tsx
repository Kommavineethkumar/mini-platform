// "Keep it free in Schedule" on the line of a plan the person is in, and what is left there of a plan they are out of (keepFree.ts).
import { LinkButton } from "@mini/kit";
import { timeOfDay } from "./BarDryRun";
import { whenInLine, type PlanRow } from "./focusTogether";
import type { FreeEvent } from "./keepFree";
import { timeInLine } from "./NextEventView";
import type { KeepFree } from "./useKeepFree";

const WAITING = "Waiting for your answer in Requests.";

/** One button all along, so the keyboard stays on it whatever was pressed. */
export function KeepFreeLine({ row, free, onKeep, onMove, onTakeOut }: { row: PlanRow; free: KeepFree; onKeep: () => void; onMove: (from: FreeEvent) => void; onTakeOut: (e: FreeEvent) => void }) {
  const state = free.of(row), now = Date.now();
  if (!state) return null;
  const busy = free.busy?.tag === row.tag, when = whenInLine(row.start, now, timeOfDay);
  return <span>
    {state.is === "kept" ? "Kept free in your Schedule. " : state.is === "elsewhere" ? `Your Schedule has it ${state.event.start === row.start ? "with another length" : `for ${whenInLine(state.event.start, now, timeInLine)}`}. ` : ""}
    <LinkButton size="inline" tone="muted" busy={busy}
      label={state.is === "kept" ? `Take it out of your Schedule, ${when}` : state.is === "elsewhere" ? `Change it in your Schedule too, to ${when}, ${row.minutes} minutes` : `Keep ${when} free in Schedule`}
      title={state.is === "none" ? "Adds an Only me event to your Schedule. If you share when you are busy, others see that you are busy then, and nothing else" : undefined}
      onClick={() => (state.is === "kept" ? onTakeOut(state.event) : state.is === "elsewhere" ? onMove(state.event) : onKeep())}>
      {state.is === "kept" ? "Take it out" : state.is === "elsewhere" ? "Change it there too" : "Keep it free in Schedule"}</LinkButton>
    {busy && free.busy?.asking && ` ${WAITING}`}
  </span>;
}

/** Schedule still keeps a time for a plan that the person is not in now. */
export function StillFree({ free, onTakeOut, onLeave }: { free: KeepFree; onTakeOut: (e: FreeEvent) => void; onLeave: (e: FreeEvent) => void }) {
  return <>{free.left.map((e) => { const when = whenInLine(e.start, Date.now(), timeOfDay), busy = free.busy?.tag === e.tag;
    return <p key={e.eventId} class="note-line">You are not in for {whenInLine(e.start, Date.now(), timeInLine)}, and your Schedule still keeps it free.{" "}
      <LinkButton size="inline" busy={busy} label={`Take ${when} out of your Schedule`} onClick={() => onTakeOut(e)}>Take it out</LinkButton>{" "}
      <LinkButton size="inline" tone="muted" label={`Leave ${when} in your Schedule`} onClick={() => onLeave(e)}>Leave it</LinkButton>
      {busy && free.busy?.asking && ` ${WAITING}`}</p>; })}</>;
}
