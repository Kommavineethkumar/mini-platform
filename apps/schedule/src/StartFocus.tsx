// "Start focus" in the dialog of a block made with "Fit my tasks" (Labs): asks Focus for a session as long as the block, and says
// what came of it.
import { mini } from "@mini/sdk";
import { Button } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ScheduleEvent } from "./model";
import { focusMinutes } from "./taskBlocks";

/** `taskId`: the Board task the block is for; left out for to-dos, which Focus only knows by the block's title. */
export function StartFocus({ value, taskId }: { value: ScheduleEvent; taskId?: string }) {
  const [said, setSaid] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const start = async () => {
    const workspace = mini.context?.workspace;
    if (starting || !workspace) return;
    setStarting(true); setSaid(null);
    let words = "Mini did not confirm a focus block. Look in Focus before you try again.";
    try {
      const r = await mini.intents.send({ intent: "focus.start", data: { title: value.title, minutes: focusMinutes(value, Date.now()), ...(taskId === undefined ? {} : { linkedTaskId: taskId }), expectedWorkspace: workspace } });
      if (r.ok) words = "Focus started.";
      else if (r.status === "pending") words = "Focus is waiting for your answer in Requests.";
      else if (r.status === "cancelled") words = "Focus was not started.";
      else if (r.status === "none") words = "Focus is not installed here.";
      else if (r.error?.code === "conflict") words = "A focus block is already running. End it first.";
    } catch { /* the words above */ }
    if (!alive.current) return;
    setStarting(false); setSaid(words);
  };
  return <>
    <Button size="sm" icon="play" disabled={starting} onClick={() => void start()}>{starting ? "Starting…" : "Start focus"}</Button>
    <span class="task-row-note" role="status">{said}</span>
  </>;
}
