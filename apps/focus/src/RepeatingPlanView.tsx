// A line of "Coming up" for a plan that repeats (repeatPlans.ts): what the person can say of it, what its planner can do for everyone,
// what changed since they last said something (planCare.ts), and the days that are left out.
import { Chip, IconButton, LinkButton, MenuItem, Popover } from "@mini/kit";
import { useState } from "preact/hooks";
import { dayInLine, type PlanRow, type PlanSeries } from "./focusTogether";
import { peopleWords } from "./inFocus";
import { timeInLine } from "./NextEventView";
import { newsWords } from "./planCare";
import type { Say } from "./repeatPlans";
import { daysWords } from "./repeating";

const MENU_WIDTH = 240;
type SeriesRow = PlanRow & { series: PlanSeries };

/** "Not today", "Not Friday". A time that needs its date is "this time". */
const notDay = (start: number, now: number) => { const day = dayInLine(start, now); return /\d/.test(day) ? "Not this time" : `Not ${day}`; };

export function RepeatActs({ row, when, describedBy, onSay, onTakeBack, onSkip, onChange, onTake, onStop }: {
  row: SeriesRow;
  /** Its next time, inside a sentence. */
  when: string;
  /** What being in shows, for someone who is not. */
  describedBy: string;
  onSay: (say: Say) => void;
  /** Its planner is the only one in it. */
  onTakeBack: () => void;
  onSkip: () => void;
  onChange: () => void;
  onTake: () => void;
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
    {(mine || series.take) && <IconButton icon="more" label={`More for ${mine ? "your" : "the"} plan ${days}`} title="More" haspopup="menu" expanded={!!menu} onClick={(e) => {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setMenu(menu ? undefined : { x: Math.max(8, r.right - MENU_WIDTH), y: r.bottom + 4 });
    }} />}
    {menu && !mine && series.take && <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="The plan, for everyone" onClose={() => setMenu(undefined)}>
      <MenuItem icon="user" sub={series.take === "back" ? `You handed it to ${series.planner}` : `${series.planner} is not in it any more`} onClick={pick(onTake)}>{series.take === "back" ? "Take this plan back" : "Take over this plan"}</MenuItem>
    </Popover>}
    {menu && mine && <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="Your plan, for everyone" onClose={() => setMenu(undefined)}>
      <MenuItem icon="edit" onClick={pick(onChange)}>{alone ? "Change it" : "Change it or hand it on"}</MenuItem>
      {/* Alone in it, "Not today" and "Take it back" are there already. */}
      {!(only && inIt) && <><MenuItem icon="calendar" disabled={series.full} {...(series.full ? { sub: "No more days can be skipped for now" } : {})} onClick={pick(onSkip)}>Skip {day} for everyone</MenuItem>
      <MenuItem icon="x" danger onClick={pick(onStop)}>Stop for everyone</MenuItem></>}
    </Popover>}
  </span>;
}

/** What changed, as one sentence or two. */
export const newsText = (row: SeriesRow, timeOf: (ms: number) => string): { text: string; name?: true }[] => {
  const { news, days } = row.series;
  return news ? [...newsWords(news, { start: row.start, days, minutes: row.minutes }, timeOf), ...(news.out ? [{ text: " You were in on a day that it does not have now, so you are not in." }] : [])] : [];
};

/** What changed, what the person said for this time alone, and the days before it that are left out for everyone. */
export function RepeatNotes({ row, told, mayWrite, onOk, onPutBack }: { row: SeriesRow; /** What the person just did to the plan. */ told: string | undefined; mayWrite: boolean; onOk: () => void; onPutBack: (date: string, day: string) => void }) {
  const { my, skipped, news } = row.series, now = Date.now(), ahead = skipped.filter((t) => t.start > now), last = ahead.at(-1), day = last && dayInLine(last.start, now);
  return <>
    {news ? <span class="coming-news">{newsText(row, timeInLine).map((p, i) => (p.name ? <bdi key={i}>{p.text}</bdi> : p.text))}{mayWrite && news.may && <> <LinkButton size="inline" label="OK, clear this message" onClick={onOk}>OK</LinkButton></>}</span> : told && <span>{told}</span>}
    {(my === "once" || my === "skipped") && <span>{my === "once" ? "You are in this time only" : "You are out this time only"}</span>}
    {last && day && <span>Skipped for everyone: {ahead.length > 1 ? `the ${ahead.length} times before this` : day}{mayWrite && row.first && <>. <LinkButton size="inline" onClick={() => onPutBack(last.date, day)}>Put {day} back</LinkButton></>}</span>}
  </>;
}
