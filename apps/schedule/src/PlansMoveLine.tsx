// "Plans that move with the day" (Labs) as it is drawn: one quiet line above the days, with the move as its button. More than one
// thing opens as a short list under it. What it all means is in planShift.ts, and what a press does in usePlansMove.ts.
import { Button, Icon, MenuItem, Popover, Segmented } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { DayLine } from "./dayLine";
import type { Span } from "./model";
import { coveredSaid, lateSaid, missedPress, missedSaid, passedKey, runLateSaid, whereSaid, type Delay, type OwnBlock } from "./planShift";
import { whenSaid } from "./taskBlocks";
import { isLate } from "./useFitTasks";
import type { OfferedMove, PlansMove } from "./usePlansMove";

const TIMES_WIDTH = 230;
const DELAY_WORDS: Record<Delay, string> = { now: "Start from now", 15: "15 min late", 30: "30 min late", 60: "1 hr late" };

interface Common { plans: PlansMove; now: number; hour12: boolean }

/** The other open times for one block. */
function OtherTimes({ plans, block, now, hour12 }: Common & { block: OwnBlock }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const times = at ? plans.others(block) : [];
  const task = block.taskId === null ? undefined : plans.tasks.get(block.taskId);
  return <>
    <Button size="sm" kind="ghost" haspopup="menu" expanded={!!at} disabled={plans.writing} label={`Other times for ${block.value.title}`} onClick={(e) => {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setAt(at ? null : { x: Math.max(0, Math.min(r.left, window.innerWidth - TIMES_WIDTH - 8)), y: r.bottom + 4 });
    }}>Other times</Button>
    {at && (
      <Popover x={at.x} y={at.y} width={TIMES_WIDTH} label="Other times" onClose={() => setAt(null)}>
        {times.length === 0 && <p class="fit-none">No other open time was found.</p>}
        {times.map((s) => <MenuItem key={s.start} sub={isLate(s, task) ? "after its date" : undefined} onClick={() => { setAt(null); plans.moveTo(block, s); }}>{whenSaid(s, now, hour12)}</MenuItem>)}
      </Popover>
    )}
  </>;
}

/** The one move that is offered for a covered block, and the two other things to do about it. */
function CoveredActs({ plans, m, now, hour12, short }: Common & { m: OfferedMove; /** In a list the title is beside it. */ short?: boolean }) {
  const { block, to } = m;
  const where = to && whereSaid(to, block.value, now, hour12);
  return <>
    {to && where && <Button key="move" size="sm" disabled={plans.writing} label={short ? `Move ${block.value.title} to ${where}` : undefined} onClick={() => plans.move([m])}>{short ? "Move" : "Move it"} to {where}</Button>}
    <OtherTimes plans={plans} block={block} now={now} hour12={hour12} />
    <Button key="leave" size="sm" kind="ghost" disabled={plans.writing} label={short ? `Leave ${block.value.title} where it is` : undefined} onClick={() => plans.leave([m.key])}>Leave it</Button>
  </>;
}

/** What is not good about the time that is offered, when something is. */
function toldOf(plans: PlansMove, block: OwnBlock, to: Span | null): string {
  if (!to) return " No open time was found in the coming weeks.";
  return isLate(to, block.taskId === null ? undefined : plans.tasks.get(block.taskId)) ? " The next open time is after its date." : "";
}

function Shell({ icon, said, label, note, children, below }: { icon: string; said: ComponentChildren; label: string; note: string | null; children: ComponentChildren; below?: ComponentChildren }) {
  return (
    <section class="shift" aria-label={label} tabIndex={-1}>
      <div class="hold-line shift-line">
        <Icon name={icon} size={13} />
        <span class="hold-said" role="status">{said}{note && <> <span class="shift-note">{note}</span></>}</span>
        {children}
      </div>
      {below}
    </section>
  );
}

function CoveredLine({ plans, now, hour12 }: Common) {
  const [open, setOpen] = useState(false);
  const list = plans.covered, [one] = list;
  if (!one) return null;
  if (list.length === 1) return (
    <Shell icon="warn" label="Your plan has changed" note={plans.note} said={<>{coveredSaid(one.covered, now)}{toldOf(plans, one.block, one.to)}</>}>
      <CoveredActs plans={plans} m={one} now={now} hour12={hour12} />
    </Shell>
  );
  const movable = list.filter((m) => m.to);
  return (
    <Shell icon="warn" label="Your plan has changed" note={plans.note} said={`${list.length} blocks of your time now have something else on them.`}
      below={open && (
        <div class="shift-list">
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
          <ul role="list">
            {list.map((m) => (
              <li key={m.block.id} class="shift-row">
                <span class="shift-what"><span class="shift-title" title={m.block.value.title}>{m.block.value.title}</span>
                  <span class="shift-sub">{whenSaid(m.block.value, now, hour12)}, under “{m.covered.by[0].value.title}”{m.covered.by.length > 1 ? ` and ${m.covered.by.length - 1} more` : ""}.{toldOf(plans, m.block, m.to)}</span></span>
                <span class="shift-acts"><CoveredActs plans={plans} m={m} now={now} hour12={hour12} short /></span>
              </li>
            ))}
          </ul>
          <div class="shift-foot">
            {movable.length > 1 && <Button size="sm" disabled={plans.writing} onClick={() => plans.move(movable)}>{movable.length === list.length ? `Move all ${movable.length}` : `Move ${movable.length} of them`}</Button>}
            <Button size="sm" kind="ghost" disabled={plans.writing} onClick={() => plans.leave(list.map((m) => m.key))}>Leave them all</Button>
          </div>
        </div>
      )}>
      <Button size="sm" expanded={open} onClick={() => setOpen(!open)}>{open ? "Close the list" : "See them"}</Button>
    </Shell>
  );
}

/** What a delay would do. The blocks with a new time today are dashed in the grid; those with no room left today are listed here. */
function DraftLine({ plans, now, hour12 }: Common) {
  const d = plans.draft;
  if (!d) return null;
  const off = d.late.over.filter((m) => d.off.has(m.block.id)).length;
  const nowhere = d.late.over.filter((m) => !m.to && !d.off.has(m.block.id)).length;
  const n = d.late.moves.length + d.late.over.length - nowhere;
  return (
    <Shell icon="clock" label="Running late" note={plans.note} said={runLateSaid(d.late, d.off)}
      below={d.late.over.length > 0 && (
        <div class="shift-list">
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
          <ul role="list">
            {d.late.over.map((m) => (
              <li key={m.block.id} class="shift-row">
                <span class="shift-what"><span class="shift-title" title={m.block.value.title}>{m.block.value.title}</span>
                  <span class="shift-sub">No room left today.{toldOf(plans, m.block, m.to)}</span></span>
                <span class="shift-acts">
                  <Segmented kind="choice" label={`What to do with ${m.block.value.title}`} value={d.off.has(m.block.id) ? "off" : "to"} onChange={(v) => plans.takeOff(m.block.id, v === "off")}
                    items={[{ value: "to", label: m.to ? `Move to ${whereSaid(m.to, m.block.value, now, hour12)}` : "Leave it" }, { value: "off", label: "Take it off" }]} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}>
      {d.delays.length > 1 && <Segmented kind="choice" label="How late" value={d.by} onChange={plans.delay} items={d.delays.map((by) => ({ value: by, label: DELAY_WORDS[by] }))} />}
      {n > 0 && <Button key="apply" size="sm" disabled={plans.writing} onClick={plans.apply}>{plans.writing ? "Moving…" : `${off > 0 ? "Change" : "Move"} ${n} ${n === 1 ? "block" : "blocks"}`}</Button>}
      <Button key="cancel" size="sm" kind="ghost" disabled={plans.writing} onClick={plans.cancel}>Cancel</Button>
    </Shell>
  );
}

function LateLine({ plans, hour12 }: Common) {
  const b = plans.late;
  if (!b) return null;
  return (
    <Shell icon="clock" label="Running late" note={plans.note} said={lateSaid(b, hour12)}>
      <Button key="run" size="sm" title="Shows where the rest of today would go. Nothing moves until you say so." onClick={plans.runLate}>Running late</Button>
      <Button key="leave" size="sm" kind="ghost" onClick={() => plans.leave([passedKey("late", b)])}>Leave it</Button>
    </Shell>
  );
}

function MissedLine({ plans, now, hour12 }: Common) {
  const list = plans.missed, movable = list.filter((m) => m.to), [one] = list;
  if (!one) return null;
  const titles = list.length > 1 ? list.map((m) => m.block.value.title).join(", ") : undefined;
  return (
    <Shell icon="history" label="What did not happen today" note={plans.note} said={<span title={titles}>{missedSaid(list.map((m) => m.block))}{list.length === 1 ? toldOf(plans, one.block, one.to) : ""}</span>}>
      {movable.length > 0 && <Button key="move" size="sm" disabled={plans.writing} title={movable.map((m) => `${m.block.value.title}: ${m.to ? whenSaid(m.to, now, hour12) : ""}`).join("\n")} onClick={() => plans.move(movable)}>{missedPress(movable, now)}</Button>}
      {list.length === 1 && <OtherTimes plans={plans} block={one.block} now={now} hour12={hour12} />}
      <Button key="leave" size="sm" kind="ghost" disabled={plans.writing} onClick={() => plans.leave(list.map((m) => passedKey("missed", m.block)))}>{list.length === 1 ? "Leave it" : "Leave them"}</Button>
    </Shell>
  );
}

const LINES = { draft: DraftLine, covered: CoveredLine, late: LateLine, missed: MissedLine } as const;
export const saysOf = (line: DayLine | null): line is keyof typeof LINES => line !== null && line in LINES;

/** The line the person sees, when it is this part of Schedule that has the most to say. */
export function PlansMoveLine({ line, ...p }: Common & { line: keyof typeof LINES }) {
  const Line = LINES[line];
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
  return <div ref={box} class="shift-box"><Line key={line} {...p} /></div>;
}
