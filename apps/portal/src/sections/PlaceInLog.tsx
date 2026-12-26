// What tells a reader where they are in a conversation: the line where new messages start, the days, and the way to either end.
import { useRef } from "preact/hooks";
import { Button, useLeaving } from "@mini/kit";
import { useFades } from "../moves";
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

/** Over the foot of the log, while the newest message is out of sight (`shown`). The place it stands in stays, and takes no room. */
export function ToNewest({ shown, came, onPress }: { shown: boolean; came: number; onPress: () => void }) {
  // It comes over the text while the reader scrolls: it fades in, and out where it stood. With new words the whole button fades in
  // again: over a page that scrolls, WebKitGTK leaves a part that faded by itself inside it unpainted.
  const box = useRef<HTMLSpanElement>(null), words = belowWords(came);
  useFades(box, words);
  const leaving = useLeaving(box);
  return <div class="msg-jump" data-at="end">{shown && <span ref={leaving} class="msg-jump-in"><Button size="sm" icon="down" title="Go to the newest message" onClick={onPress}>{words}</Button></span>}</div>;
}
