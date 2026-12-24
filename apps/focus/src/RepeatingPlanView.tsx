// A line of "Coming up" for a plan that repeats (repeatPlans.ts): what the person can say of it, what its planner can do for everyone,
// and the days that are left out.
import { Chip, IconButton, LinkButton, MenuItem, Popover } from "@mini/kit";
import { useState } from "preact/hooks";
import { dayInLine, type PlanRow, type PlanSeries } from "./focusTogether";
import { peopleWords } from "./inFocus";
import type { Say } from "./repeatPlans";
import { daysWords } from "./repeating";

const MENU_WIDTH = 240;
type SeriesRow = PlanRow & { series: PlanSeries };

/** "Not today", "Not Friday". A time that needs its date is "this time". */
const notDay = (start: number, now: number) => { const day = dayInLine(start, now); return /\d/.test(day) ? "Not this time" : `Not ${day}`; };

export function RepeatActs({ row, when, describedBy, onSay, onTakeBack, onSkip, onStop }: {
  row: SeriesRow;
  /** Its next time, inside a sentence. */
  when: string;
  /** What being in shows, for someone who is not. */
  describedBy: string;
  onSay: (say: Say) => void;
  /** Its planner is the only one in it. */
  onTakeBack: () => void;
  onSkip: () => void;
  onStop: () => void;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const { series, first: mine } = row, { my, alone } = series, days = daysWords(series.days), inIt = my === "every" || my === "once", only = mine && alone && my !== "none";
  const link: { words: string; label: string; run: () => void } = my === "none" ? { words: "Just this time", label: `Just this time, I’m in for ${when} and no other`, run: () => onSay("once") }
    : my === "once" ? { words: "Every time", label: `Every time, I’m in ${days}`, run: () => onSay("every") }
    : my === "every" ? { words: notDay(row.start, Date.now()), label: `${notDay(row.start, Date.now())}, and in every other time`, run: () => onSay("skip") }
    : { words: "Out every time", label: "Out every time, not only this one", run: only ? onTakeBack : () => onSay("out") };
  const day = dayInLine(row.start, Date.now());
  const pick = (run: () => void) => () => { setMenu(undefined); run(); };
  return <span class="in-focus-acts">
    {/* Both buttons stay whatever is said, so the keyboard stays on the one that was pressed. */}
    <LinkButton tone="muted" label={link.label} onClick={link.run}>{link.words}</LinkButton>
    {only && inIt
      ? <Chip size="sm" label={`Take it back, your plan for ${days}`} title="Nobody else is in, so the plan goes" onClick={onTakeBack}>Take it back</Chip>
      : <Chip size="sm" {...(inIt ? { tone: "ok" as const } : {})} pressed={inIt} describedBy={inIt ? undefined : describedBy}
        label={`I’m in ${my === "once" ? `for ${when} only` : `every time from ${when}, ${days}`}, ${row.minutes} minutes${row.names.length ? `, with ${peopleWords({ me: false, names: row.names })}` : ""}`}
        title={my === "every" ? "You are in every time. Press to be out of all of them" : my === "once" ? "You are in this time. Press to take it back" : "Say that you are in every time"}
        onClick={() => onSay(inIt ? "out" : "every")}>I’m in</Chip>}
    {mine && !(only && inIt) && <IconButton icon="more" label={`More for your plan ${days}`} title="More" haspopup="menu" expanded={!!menu} onClick={(e) => {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setMenu(menu ? undefined : { x: Math.max(8, r.right - MENU_WIDTH), y: r.bottom + 4 });
    }} />}
    {menu && <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="Your plan, for everyone" onClose={() => setMenu(undefined)}>
      <MenuItem icon="calendar" disabled={series.full} {...(series.full ? { sub: "No more days can be skipped for now" } : {})} onClick={pick(onSkip)}>Skip {day} for everyone</MenuItem>
      <MenuItem icon="x" danger onClick={pick(onStop)}>Stop for everyone</MenuItem>
    </Popover>}
  </span>;
}

/** What the person said for this time alone, and the days before it that are left out for everyone. */
export function RepeatNotes({ row, mayWrite, onPutBack }: { row: SeriesRow; mayWrite: boolean; onPutBack: (date: string, day: string) => void }) {
  const { my, skipped } = row.series, now = Date.now(), ahead = skipped.filter((t) => t.start > now), last = ahead.at(-1), day = last && dayInLine(last.start, now);
  return <>
    {(my === "once" || my === "skipped") && <span>{my === "once" ? "You are in this time only" : "You are out this time only"}</span>}
    {last && day && <span>Skipped for everyone: {ahead.length > 1 ? `the ${ahead.length} times before this` : day}{mayWrite && row.first && <>. <LinkButton size="inline" onClick={() => onPutBack(last.date, day)}>Put {day} back</LinkButton></>}</span>}
  </>;
}
