// "Plans that move with the day" (Labs) as it is drawn: one quiet line above the days, with the move as its button. What it all means is in planShift.ts, and what a press does in usePlansMove.ts.
import { Button, Icon, MenuItem, Popover } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Span } from "./model";
import { missedPress, missedSaid, passedKey, tasksFor, type OwnBlock } from "./planShift";
import { whenSaid } from "./taskBlocks";
import { isLate } from "./useFitTasks";
import type { PlansMove } from "./usePlansMove";

const TIMES_WIDTH = 230;

interface Common { plans: PlansMove; now: number; hour12: boolean }

/** The other open times for one block. */
function OtherTimes({ plans, block, now, hour12 }: Common & { block: OwnBlock }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const times = at ? plans.others(block) : [];
  const of = tasksFor(block, plans.tasks);
  return <>
    <Button size="sm" kind="ghost" haspopup="menu" expanded={!!at} disabled={plans.writing} label={`Other times for ${block.value.title}`} onClick={(e) => {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setAt(at ? null : { x: Math.max(0, Math.min(r.left, window.innerWidth - TIMES_WIDTH - 8)), y: r.bottom + 4 });
    }}>Other times</Button>
    {at && (
      <Popover x={at.x} y={at.y} width={TIMES_WIDTH} label="Other times" onClose={() => setAt(null)}>
        {times.length === 0 && <p class="fit-none">No other open time was found.</p>}
        {times.map((s) => <MenuItem key={s.start} sub={isLate(s, of, now) ? "after its date" : undefined} onClick={() => { setAt(null); plans.moveTo(block, s); }}>{whenSaid(s, now, hour12)}</MenuItem>)}
      </Popover>
    )}
  </>;
}

/** What is not good about the time that is offered, when something is. */
function toldOf(plans: PlansMove, block: OwnBlock, to: Span | null, now: number): string {
  if (!to) return " No open time was found in the coming weeks.";
  return isLate(to, tasksFor(block, plans.tasks), now) ? " The next open time is after its date." : "";
}

function Shell({ icon, said, label, note, children }: { icon: string; said: ComponentChildren; label: string; note: string | null; children: ComponentChildren }) {
  return (
    <section class="shift" aria-label={label} tabIndex={-1}>
      <div class="hold-line shift-line">
        <Icon name={icon} size={13} />
        <span class="hold-said" role="status">{said}{note && <> <span class="shift-note">{note}</span></>}</span>
        {children}
      </div>
    </section>
  );
}

function MissedLine({ plans, now, hour12 }: Common) {
  const list = plans.missed, movable = list.filter((m) => m.to), [one] = list;
  if (!one) return null;
  const titles = list.length > 1 ? list.map((m) => m.block.value.title).join(", ") : undefined;
  return (
    <Shell icon="history" label="What did not happen today" note={plans.note} said={<span title={titles}>{missedSaid(list.map((m) => m.block))}{list.length === 1 ? toldOf(plans, one.block, one.to, now) : ""}</span>}>
      {movable.length > 0 && <Button key="move" size="sm" disabled={plans.writing} title={movable.map((m) => `${m.block.value.title}: ${m.to ? whenSaid(m.to, now, hour12) : ""}`).join("\n")} onClick={() => plans.move(movable)}>{missedPress(movable, now)}</Button>}
      {list.length === 1 && <OtherTimes plans={plans} block={one.block} now={now} hour12={hour12} />}
      <Button key="leave" size="sm" kind="ghost" disabled={plans.writing} onClick={() => plans.leave(list.map((m) => passedKey("missed", m.block)))}>{list.length === 1 ? "Leave it" : "Leave them"}</Button>
    </Shell>
  );
}

/** The line the person sees, when it is this part of Schedule that has the most to say. */
export function PlansMoveLine(p: Common) {
  const box = useRef<HTMLDivElement>(null);
  // A press takes its button away with the line it was on: focus goes on to the first button of what is there now.
  const had = useRef(false);
  useEffect(() => {
    const root = box.current;
    const note = () => { had.current = !!root?.contains(document.activeElement); };
    document.addEventListener("focusin", note);
    return () => document.removeEventListener("focusin", note);
  }, []);
  useLayoutEffect(() => {
    const at = document.activeElement;
    if (!had.current || (at && at !== document.body) || p.plans.writing) return;
    box.current?.querySelector<HTMLElement>("button:not([disabled])")?.focus({ preventScroll: true });
  });
  return <div ref={box} class="shift-box"><MissedLine {...p} /></div>;
}
