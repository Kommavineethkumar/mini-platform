// Session templates (Labs; guide.ts): the one calm line over the board that says how the session goes. Before it starts,
// it shows the steps and lets whoever runs the session start them; during a step, the step's name, what to do and the
// time left, with Next; after the last, that they are all done. The lane the step works in is lit on the board, and the
// session hears each new step once.
import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton } from "@mini/kit";
import { guideState, moveTo, stepSaid, stepTimeText, type Guide } from "./guide";
import { useLanes } from "./lanesHere";
import type { Kind, Person } from "./model";
import { minutesText, ribbonOf, totalMinutes } from "./templates";

/** The board's lane that the step on now works in gets this attribute, so the board can light it. */
export const GUIDE_LANE_ATTR = "data-guide-lane";

export function GuideLine({ guide, kind, canRun, me, onMove }: {
  guide: Guide; kind: Kind; canRun: boolean; me: Person; onMove: (next: Guide) => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const s = guideState(guide, now);
  useEffect(() => {
    if (s.phase !== "on") return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [s.phase]);
  // Each person may put the line away; a new step brings it back.
  const [hidden, setHidden] = useState<number | null>(null);
  const shown = hidden !== guide.now;

  const lanes = useLanes(kind);
  // The lane the step works in is lit on the board.
  const line = useRef<HTMLElement>(null);
  const laneTitle = s.step?.lane ? lanes.find((l) => l.id === s.step?.lane)?.title : undefined;
  useLayoutEffect(() => {
    const main = line.current?.closest("main");
    if (!main || !laneTitle) return;
    const lane = [...main.querySelectorAll<HTMLElement>("section.lane")].find((el) => el.getAttribute("aria-label") === laneTitle);
    if (!lane) return;
    lane.setAttribute(GUIDE_LANE_ATTR, "");
    return () => lane.removeAttribute(GUIDE_LANE_ATTR);
  }, [laneTitle, guide.now]);

  // The session hears a new step once, not the step that was on when it opened.
  const [said, setSaid] = useState("");
  const heard = useRef(guide.now);
  useEffect(() => {
    if (heard.current === guide.now) return;
    heard.current = guide.now;
    setSaid(stepSaid(guide));
  }, [guide]);

  const move = (to: number) => onMove(moveTo(guide, to, me, Date.now()));
  const parts = ribbonOf(guide.steps);
  const next = guide.steps[s.index + 1];
  const over = s.phase === "on" && s.left <= 0;
  if (!shown) return <p class="sr-only" role="status">{said}</p>;
  return (
    <section ref={line} class={`guide-line${s.phase === "on" ? " on" : ""}${over ? " over" : ""}`} aria-label="How this session goes">
      <span class="guide-dots" aria-hidden="true">
        {guide.steps.map((st, i) => (
          <span key={i} class={`guide-dot${st.warm ? " warm" : ""}${i < s.index ? " done" : ""}${i === s.index ? " now" : ""}`}
            style={{ "--w": (parts[i]?.width ?? 0).toFixed(4) } as JSX.CSSProperties} />
        ))}
      </span>
      <span class="guide-words">
        {s.phase === "ready" && <>
          <strong>{guide.name}</strong>
          <span class="muted">{` · ${guide.steps.length} steps · ${minutesText(totalMinutes(guide.steps))}`}</span>
        </>}
        {s.phase === "on" && s.step && <>
          <span class="guide-count muted">{`${s.index + 1} of ${guide.steps.length}`}</span>
          <strong>{s.step.warm ? <><Icon name="zap" size={12} /> {s.step.name}</> : s.step.name}</strong>
          {s.step.say && <span class="guide-say muted">{s.step.say}</span>}
        </>}
        {s.phase === "done" && <><Icon name="check" size={14} /> <strong>All steps done</strong></>}
      </span>
      <span class="grow" />
      {s.phase === "on" && <span class="guide-time" role="timer" aria-live="off">{stepTimeText(s.left)}</span>}
      {canRun && s.phase === "ready" && <Button size="sm" kind="primary" onClick={() => move(0)}>Start</Button>}
      {canRun && s.phase === "on" && (
        <Button size="sm" kind={over ? "primary" : "ghost"} onClick={() => move(s.index + 1)}>{next ? `Next: ${next.name}` : "Finish"}</Button>
      )}
      {canRun && s.phase === "done" && <Button size="sm" kind="ghost" onClick={() => move(0)}>Start again</Button>}
      <IconButton icon="x" label="Hide the steps" onClick={() => setHidden(guide.now)} />
      {s.phase === "on" && <span class="guide-fill" aria-hidden="true" style={{ "--guide-gone": s.share.toFixed(4) } as JSX.CSSProperties} />}
      <span class="sr-only" role="status">{said}</span>
    </section>
  );
}
