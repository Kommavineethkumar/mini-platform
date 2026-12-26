// Labs: Where the time went (app setting `labsTimeSplit`, off by default; Settings › Labs). The strip above a run's trace:
// one line, left to right, coloured by what the run was doing at each moment, a small key with each share, and the
// sentence that says it. The pure part is timeSplitModel.ts; this file only draws it and keeps a live run's clock moving.
// Reads the run it is given and nothing else; changes nothing. A step named in the sentence is named as the trace names it,
// card and routing numbers masked (numbersShown.ts).
import { useEffect, useState } from "preact/hooks";
import type { Run } from "../core/types";
import type { Controller } from "./controller";
import { stepTitleMasked } from "./numbersShown";
import { KIND_WORDS, namedParts, spoken, splitTime, timeSplitOn, timeWords, waitNote } from "./timeSplitModel";

type MiniLike = { settings?: Record<string, unknown>; on?: (ev: string, fn: (v: unknown) => void) => unknown };
const miniOf = (c: Controller): MiniLike | undefined => (c as Partial<Controller>).mini as MiniLike | undefined;

/** The lab's switch, followed live (a fake controller in a test, or an older SDK, reads as off). */
export function useTimeSplit(c: Controller): boolean {
  const mini = miniOf(c);
  const [on, setOn] = useState(() => timeSplitOn(mini?.settings));
  useEffect(() => {
    if (typeof mini?.on !== "function") return;
    const off = mini.on("settings", (v) => setOn(timeSplitOn(v as Record<string, unknown>)));
    return typeof off === "function" ? () => { (off as () => void)(); } : undefined;
  }, [mini]);
  return on;
}

const isLive = (run: Pick<Run, "status">) => run.status === "running" || run.status === "waiting";

export function TimeSplitStrip({ run, now: fixedNow }: { run: Run; now?: number }) {
  const live = isLive(run);
  const [tick, setTick] = useState(() => fixedNow ?? Date.now());
  useEffect(() => {
    if (!live || fixedNow !== undefined) return;
    setTick(Date.now());
    const id = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [live, fixedNow]);
  const now = fixedNow ?? tick;
  const split = splitTime(run, now);
  if (!split) return null;
  const words = timeWords(split, live, now);
  const waited = split.longestWait ? run.steps.find((x) => x.id === split.longestWait?.stepId) : undefined;
  const note = waitNote(split, live, waited ? stepTitleMasked(waited) : undefined);
  const key = namedParts(split);
  return (
    <div class="ts" data-live={live ? "" : undefined} data-waiting={live && split.waitingSince !== undefined ? "" : undefined}>
      <div class="ts-strip" aria-hidden="true">
        {split.segments.map((seg) => (
          <span key={`${seg.kind}-${seg.from}`} class={`ts-seg ts-${seg.kind}`} style={{ flexGrow: seg.to - seg.from }} title={`${KIND_WORDS[seg.kind][0]?.toUpperCase()}${KIND_WORDS[seg.kind].slice(1)}, ${spoken(seg.to - seg.from)}`} />
        ))}
      </div>
      {key.length > 1 && (
        <ul class="ts-key" aria-hidden="true">
          {key.map((p) => (
            <li key={p.kind} class={`ts-key-${p.kind}`}><span class={`ts-dot ts-${p.kind}`} />{KIND_WORDS[p.kind]} <span class="num">{Math.round((p.ms / split.total) * 100)}%</span></li>
          ))}
        </ul>
      )}
      <p class="ts-words">{words}{note ? ` ${note}` : ""}</p>
    </div>
  );
}
