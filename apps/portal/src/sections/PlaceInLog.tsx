// What tells a reader where they are in a conversation: the line where new messages start, the days, and the way to either end.
import { Button } from "@mini/kit";
import { belowWords, type Over } from "../whereInLog";

export function OverLine({ over }: { over: Over }) {
  return <li class="msg-over" data-fresh={over.fresh ? "" : undefined}>
    {over.day && <span>{over.day}</span>}
    {over.fresh && <span class="msg-over-new">New<span class="sr-only"> messages start here</span></span>}
  </li>;
}

/** Over the top of the log: new messages start further back than what is loaded. */
export function ToFirstNew({ busy, onPress }: { busy: boolean; onPress: () => void }) {
  return <div class="msg-jump" data-at="top"><Button size="sm" icon="up" disabled={busy} onClick={onPress}>{busy ? "Loading…" : "Go to the first new message"}</Button></div>;
}

/** Over the foot of the log, while the newest message is out of sight. */
export function ToNewest({ came, onPress }: { came: number; onPress: () => void }) {
  return <div class="msg-jump" data-at="end"><Button size="sm" icon="down" title="Go to the newest message" onClick={onPress}>{belowWords(came)}</Button></div>;
}
