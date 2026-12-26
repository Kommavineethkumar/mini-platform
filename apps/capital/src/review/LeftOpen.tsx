// The hours a week left open, and where each goes: the next week's plan, the backlog, or nowhere. Nothing moves before the review is
// finished, but for the two answers in a row's menu, which are changes of their own with their own Undo.
import { Button, Segmented } from "@mini/kit";
import type { Act, Row } from "../core";
import { categoryName } from "../core";
import { MoreMenu } from "../MoreMenu";
import { ProjectTag } from "../projects/parts";
import { clockWord, dayInWords, dayWord } from "../planTimes";
import { hourStart } from "../todayGlanceModel";
import { isPast, type Pick, type Place } from "./reviewModel";

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export function LeftOpen({ open, picks, places, setPicks, week, there, today, now, act, busy }: {
  open: Row[]; picks: ReadonlyMap<string, Pick>; places: ReadonlyMap<string, Place | null>; setPicks: (picks: Map<string, Pick>) => void;
  /** What the week they can go to is called: "Next week". */ week: string;
  /** The same hour in the plan of that week already, from a usual day or a repeat. */ there: (h: Row) => Row | undefined;
  today: string; now: Date; act: Act; busy: boolean;
}) {
  const choices: { value: Pick; label: string }[] = [{ value: "week", label: week }, { value: "backlog", label: "Backlog" }, { value: "leave", label: "Leave it" }];
  const all = (to: Pick) => setPicks(new Map(open.map(h => [h.id, to])));
  const same = (to: Pick) => open.every(h => (picks.get(h.id) ?? "leave") === to);
  return <section class="rv-left" aria-labelledby="rv-left-h">
    <div class="card-head"><h2 id="rv-left-h">Still open<span class="timeline-count">{open.length}</span></h2>
      {open.length > 1 && <div class="rv-all"><Button size="sm" disabled={busy || same("week")} onClick={() => all("week")}>All to {week.toLowerCase()}</Button><Button size="sm" disabled={busy || same("backlog")} onClick={() => all("backlog")}>All to the backlog</Button></div>}</div>
    <p class="quiet rv-sub">Choose what comes with you. It moves when you finish the review.</p>
    {open.map(h => {
      const name = text(h.intention) || "Untitled", pick = picks.get(h.id) ?? "leave", place = places.get(h.id), fixed = typeof h.updatedAt !== "string";
      const goes = pick === "week" ? (place ? `Goes to ${dayInWords(place.date, today)} at ${clockWord(place.startTime)}` : "That week has no free hour, so it stays here") : pick === "backlog" ? `Goes to the backlog, with no day${text(h.notes) || Array.isArray(h.steps) && h.steps.length > 0 ? " and without its steps and notes" : ""}` : !isPast(h, now) ? ((hourStart(h) ?? Infinity) <= now.getTime() ? "Going on now" : "Still to come") : "";
      const other = there(h), also = other ? `${pick === "week" ? "It is also" : `${week} has it already,`} planned for ${dayInWords(text(other.date), today)} at ${clockWord(other.startTime)}` : "";
      return <article key={h.id} data-row={h.id} class="cap-row rv-row">
        <div class="row-main"><strong>{name}</strong><p>{dayWord(text(h.date), today)} {clockWord(h.startTime)} · {categoryName(h.category)}<ProjectTag row={h}/></p>{(goes || also) && <p class="rv-goes">{[goes, also].filter(Boolean).join(". ")}</p>}</div>
        <div class="row-acts"><Segmented<Pick> kind="choice" label={`Where ${name} goes`} items={fixed ? choices.slice(1) : choices} value={pick} onChange={to => setPicks(new Map(picks).set(h.id, to))}/>
          <MoreMenu label={`More for ${name}`} items={[
            { label: "Happened as planned", sub: "Closes it now", onSelect: () => void act("hour.done", { id: h.id }, `Closed “${name}” as planned`) },
            { label: "Remove from plan", danger: true, onSelect: () => void act("hour.delete", { id: h.id }, `Removed “${name}”`) },
          ]}/></div>
      </article>;
    })}
  </section>;
}
