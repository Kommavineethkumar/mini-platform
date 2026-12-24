// What a block of "Plan today" (Labs, planRecord.ts) offers where it is shown: "Start focus" while it is on or about to start,
// and the way back to its task or note. Focus is only asked on a press. It runs one block at a time, so when one is running
// already that is said, and nothing about it is changed.
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { shortLength } from "./lengths";
import { MINUTE, statusOf, type ScheduleEvent } from "./model";
import type { PlanItem } from "./planRecord";

export const FOCUS_START = "focus.session.start.v1";
/** The lengths Focus takes, in minutes. */
const SHORTEST = 15, LONGEST = 180;

/** The minutes a Focus block for this event would have now: what is left of it, or all of it before it starts. */
export function focusMinutes(e: { start: number; end: number }, now: number): number {
  return Math.min(LONGEST, Math.max(SHORTEST, Math.ceil((e.end - Math.max(now, e.start)) / MINUTE)));
}

/** Opens the thing where it lives. A task may be on another project's board than the one in front now. */
export function openThing(item: PlanItem): void {
  const here = mini.context;
  const elsewhere = item.source === "board" && here && (here.project ?? undefined) !== item.project;
  const { project: _, ...place } = here ?? {};
  mini.ui.openView({ ...item.open, ...(elsewhere ? { context: { ...place, ...(item.project ? { project: item.project } : {}) } as typeof here } : {}) });
}

type Said = { text: string; waiting?: boolean; running?: boolean } | null;

export function PlannedNow({ items, value, now, focusHere, list, told, onError }: {
  /** The things of this block, one or a few quick ones. */
  items: PlanItem[];
  value: ScheduleEvent;
  now: number;
  /** Asked once, when the button could show: Focus is installed. */
  focusHere: () => Promise<boolean>;
  /** Name each thing with its own way in (the event dialog). Otherwise only the button for one thing. */
  list?: boolean;
  /** The dialog says what the block is for by itself, with the way to it (`about`), so this does not repeat it. */
  told?: boolean;
  onError(message: string): void;
}) {
  const status = statusOf(value, now);
  const near = status === "live" || status === "soon";
  const [here, setHere] = useState(false);
  const [said, setSaid] = useState<Said>(null);
  const alive = useRef(true);
  // Leaving withdraws a start that still waits for a yes in Requests, so no block begins that the person has walked away from.
  const waiting = useRef<AbortController>();
  useEffect(() => { alive.current = true; return () => { alive.current = false; waiting.current?.abort(); }; }, []);
  useEffect(() => {
    if (!near) return;
    let current = true;
    void focusHere().then((yes) => { if (current) setHere(yes); });
    return () => { current = false; };
  }, [near]);

  const only = items.length === 1 ? items[0] : undefined;
  const start = async () => {
    if (waiting.current) return;
    const stop = new AbortController();
    waiting.current = stop;
    const minutes = focusMinutes(value, Date.now());
    setSaid({ text: "Starting…", waiting: true });
    let after: Said;
    try {
      await mini.call(FOCUS_START, { title: only?.title ?? value.title, minutes, ...(only?.source === "board" ? { linkedTaskId: only.id } : {}) }, {
        signal: stop.signal, onPending: () => { if (alive.current) setSaid({ text: "Waiting for your yes in Requests.", waiting: true }); },
      });
      after = { text: `Focus started, ${shortLength(minutes * MINUTE)}.`, running: true };
    } catch (e) {
      const code = (e as { code?: unknown } | null)?.code;
      after = code === "conflict" ? { text: "A Focus block is already running.", running: true }
        : code === "request_denied" || code === "request_expired" ? { text: "Focus was not started." }
        : { text: "Focus did not start. Try again." };
    }
    waiting.current = undefined;
    if (alive.current) setSaid(after);
  };
  const open = (i: PlanItem) => { try { openThing(i); } catch (e) { onError(`Could not open ${i.source === "board" ? "the task" : "the note"}: ${e instanceof Error ? e.message : String(e)}`); } };
  const openFocus = () => { try { mini.ui.openView({ app: "dev.mini.focus", view: "main" }); } catch { onError("Could not open Focus."); } };
  const word = (i: PlanItem) => (i.source === "board" ? "Open task" : "Open note");

  const way = only && !told ? only : undefined;
  if (told && only && !said && !(near && here)) return null;
  return (
    <div class={`planned-now${list ? " full" : ""}`}>
      {list && !only && <ul class="planned-things">
        {items.map((i) => <li class="planned-thing" key={`${i.source}:${i.id}`}><span class="planned-title" title={i.title}>{i.title}</span>
          <Button size="sm" kind="ghost" label={`${word(i)}: ${i.title}`} onClick={() => open(i)}>{word(i)}</Button></li>)}
      </ul>}
      <div class="planned-acts">
        <span class="planned-said" role="status">{said?.text}</span>
        {near && here && !said?.running && <Button size="sm" icon="play" disabled={said?.waiting} title={`Starts a Focus block of ${shortLength(focusMinutes(value, now) * MINUTE)}`} onClick={() => void start()}>Start focus</Button>}
        {said?.running && <Button size="sm" kind="ghost" onClick={openFocus}>Open Focus</Button>}
        {way && <Button size="sm" kind="ghost" onClick={() => open(way)}>{word(way)}</Button>}
      </div>
    </div>
  );
}
