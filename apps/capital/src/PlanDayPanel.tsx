// Plan the day in one go (Labs): tick what today is for, see it laid into the free hours, shift it, then plan it all at once.
import { mini } from "@mini/sdk";
import { Checkbox, IconButton, LinkButton, useListMotion, useMakesRoom } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { type ActAll, categories, categoryName, type Row } from "./core";
import { type Busy, keptClear } from "./day/around";
import { clockAt, minutesOf, type Work } from "./dayTime";
import { focusSoon } from "./focusSoon";
import { actionIds, ALL_TASKS, backlogIdeas, dueTasks, hoursToPlan, type Idea, inOrder, lastCategory, layOut, notYetToday, openStarts, pickedTasks, type Placed, planFrom, sameAs, shift, shiftChoices, TODAY_TASKS, usualIdeas } from "./planDay";
import type { UsualDay } from "./usual/model";
import "./planDay.css";

type BoardRead = { kind: "none" } | { kind: "failed" } | { kind: "tasks"; title: string; ideas: Idea[]; /** They were picked for today on Board. */ picked?: boolean };
const FIRST = 5;
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The Board tasks to offer: those picked for today, else the open ones due within a week. A Board that is not there is never asked. */
async function readBoard(today: string): Promise<BoardRead> {
  let ids: ReadonlySet<string>;
  try { ids = actionIds(await mini.cap("actions.invoke", "list", {})); } catch { return { kind: "none" }; }
  try {
    if (ids.has(TODAY_TASKS)) {
      const ideas = pickedTasks(await mini.call<unknown>(TODAY_TASKS, {}), today);
      if (ideas?.length) return { kind: "tasks", title: "On the Board for today", ideas, picked: true };
    }
    if (!ids.has(ALL_TASKS)) return { kind: "none" };
    // A workspace that belongs to no organisation has nobody else on its board; on a shared one, only the person's own.
    const at = mini.context as { workspace?: string; account?: string } | undefined;
    const personal = !at?.account || !!at.workspace?.startsWith("local:");
    const ideas = dueTasks(await mini.call<unknown>(ALL_TASKS, { ...(personal ? {} : { assignee: "me" }), limit: 500 }), today, personal);
    return ideas ? { kind: "tasks", title: "On the Board, due this week", ideas } : { kind: "failed" };
  } catch { return { kind: "failed" }; }
}

export function PlanDayPanel({ usual = [], want = null, hours, busy: events, backlog, today, now, work, actAll, quiet, onClose }: { /** Days kept under a name: each can be ticked whole. */ usual?: readonly UsualDay[]; /** What gets the week to the hours wanted (Labs). */ want?: Idea | null; hours: Row[]; /** Today's events: nothing is laid over them. */ busy: readonly Busy[]; backlog: Row[]; today: string; now: Date; /** The hours worked today. */ work: Work; actAll: ActAll; quiet: boolean; onClose: () => void }) {
  const [board, setBoard] = useState<BoardRead>({ kind: "none" });
  const [chosen, setChosen] = useState<Placed[]>([]);
  const heading = useRef<HTMLHeadingElement>(null), busy = useRef(false), turn = useRef(0);
  const load = () => { const mine = ++turn.current; void readBoard(today).then(r => { if (mine === turn.current) setBoard(r); }); };
  useEffect(() => {
    heading.current?.focus();
    return () => { turn.current++; };
  }, []);
  useEffect(load, [today]);

  const at = minutesOf(now), last = lastCategory(hours);
  // Laid out again as time passes and hours are planned; what has its place keeps it.
  const day = inOrder(layOut(chosen, hours, today, at, events, work));
  // What is ticked goes to its time in the day, and another time takes it there.
  const box = useRef<HTMLDivElement>(null);
  useListMotion(box, day.map(p => p.idea.key));
  const placed = day.filter(p => p.start !== null).length;
  const has = (i: Idea) => day.some(p => p.idea.key === i.key);
  const add = (ideas: Idea[]) => setChosen(layOut([...day, ...ideas.filter(i => !has(i)).map(idea => ({ idea, category: idea.category ?? last, start: null }))], hours, today, at, events, work));
  const drop = (keys: string[]) => setChosen(day.filter(p => !keys.includes(p.idea.key)));
  const plan = async () => {
    if (busy.current || placed === 0) return;
    busy.current = true;
    const steps = hoursToPlan(day, today);
    const saved = await actAll(steps.map(input => ({ action: "hour.plan", input })), `${count(steps.length, "hour")} planned.`);
    busy.current = false;
    if (saved === steps.length) onClose();
    else drop(day.slice(0, saved).map(p => p.idea.key));
  };

  const earlier = [...usualIdeas(usual), ...sameAs(hours, today)].map(s => ({ ...s, ideas: notYetToday(s.ideas, hours, today) })).filter(s => s.ideas.length > 0);
  const tasks = board.kind === "tasks" ? notYetToday(board.ideas, hours, today) : [];
  const wanted = want ? notYetToday([want], hours, today) : [];
  const open = notYetToday(backlogIdeas(backlog), hours, today).filter(i => !wanted.some(w => w.key === i.key));
  const source = (ideas: Idea[]) => ({ ideas, has, onTick: (i: Idea, on: boolean) => (on ? add([i]) : drop([i.key])) });
  const nothing = wanted.length === 0 && earlier.length === 0 && tasks.length === 0 && open.length === 0;
  const full = openStarts(hours, today, at, events, work).length === 0;
  const kept = keptClear(events, planFrom(at, work), work[work.length - 1]?.end ?? 0), picked = board.kind === "tasks" && board.picked;
  const boardTasks = tasks.length > 0 && board.kind === "tasks" && <Source title={board.title} {...source(tasks)}/>;

  return <section class="plan-day" data-flip-key="plan-day" aria-labelledby="plan-day-h">
    <div class="card-head"><h2 id="plan-day-h" ref={heading} tabIndex={-1}>Plan the day</h2><LinkButton tone="muted" onClick={onClose}>Close</LinkButton></div>
    {full ? <p class="quiet">{work.length > 0 ? `No free hour is left today before ${clockAt(work[work.length - 1]?.end ?? 0)}.` : "Today is a day off in your working hours."} Close this to plan a single hour, this evening or another day.</p> : <div class="pd-cols">
      <div class="pd-from">
        {/* What the person already picked for today comes before anything else. */}
        {picked && boardTasks}
        {wanted.length > 0 && <Source title="Toward the hours you want" {...source(wanted)}/>}
        {earlier.length > 0 && <div class="pd-same">{earlier.map(s => {
          const on = s.ideas.every(has);
          return <button key={s.day} type="button" class="intent-chip" aria-pressed={on} onClick={() => (on ? drop(s.ideas.map(i => i.key)) : add(s.ideas))}>{s.label}, {count(s.ideas.length, "hour")}</button>;
        })}</div>}
        {!picked && boardTasks}
        {board.kind === "failed" && <p class="quiet">Your Board tasks could not be read. <LinkButton size="inline" onClick={() => { heading.current?.focus(); /* The line goes once the Board is read. */ load(); }}>Try again</LinkButton></p>}
        {open.length > 0 && <Source title="Open backlog" {...source(open)}/>}
        {nothing && board.kind !== "failed" && <p class="quiet">Nothing to pick from yet. Add something on the Backlog page, or give a Board task a date this week.</p>}
      </div>
      <div ref={box} class="pd-day">
        <h3>Your day</h3>
        {day.length === 0 ? <p class="quiet">Tick what today is for. Each one takes a free hour.</p> : <ol>
          {day.map(p => <li key={p.idea.key} data-flip-key={p.idea.key}>
            {p.start === null ? <span class="pd-none">No free hour</span> : <select class="pd-time" aria-label={`Start time of ${p.idea.title}`} value={String(p.start)} onChange={e => setChosen(shift(day, p.idea.key, Number(e.currentTarget.value)))}>
              {shiftChoices(day, p.idea.key, hours, today, at, events, work).map(m => <option key={m} value={String(m)}>{clockAt(m)}</option>)}
            </select>}
            <strong title={p.idea.title}>{p.idea.title}</strong>
            <select class="pd-cat" aria-label={`Category of ${p.idea.title}`} value={p.category} onChange={e => { const category = e.currentTarget.value; setChosen(day.map(x => (x === p ? { ...x, category } : x))); }}>{categories.map(c => <option key={c} value={c}>{categoryName(c)}</option>)}</select>
            <IconButton icon="x" size={13} label={`Take out ${p.idea.title}`} onClick={() => { drop([p.idea.key]); heading.current?.focus(); }}/>
          </li>)}
        </ol>}
        {kept && <p class="quiet pd-kept">{kept}</p>}
        {placed > 0 && <button type="button" class={quiet ? undefined : "primary"} onClick={() => void plan()}>Plan {count(placed, "hour")}</button>}
        <span class="sr-only" role="status">{day.length > 0 ? `${count(placed, "hour")} laid out${day.length > placed ? `, ${day.length - placed} without a free hour` : ""}.` : ""}</span>
      </div>
    </div>}
  </section>;
}

/** One place ideas come from: its first few to tick, and the rest behind "Show more". */
function Source({ title, ideas, has, onTick }: { title: string; ideas: Idea[]; has: (idea: Idea) => boolean; onTick: (idea: Idea, on: boolean) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? ideas : ideas.slice(0, FIRST);
  const rest = useRef<HTMLFieldSetElement>(null);
  useMakesRoom(rest, all ? "all" : "", `:scope > :nth-child(n + ${FIRST + 2})`);
  return <fieldset ref={rest} class="pd-source">
    <legend>{title}</legend>
    {shown.map(i => <Checkbox key={i.key} checked={has(i)} onChange={on => onTick(i, on)} label={i.title} sub={i.note}/>)}
    {ideas.length > shown.length && <LinkButton tone="muted" onClick={() => { setAll(true); /* The button goes: on to the first row it brought. */ focusSoon(() => rest.current?.querySelectorAll("input")[shown.length]); }}>Show {ideas.length - shown.length} more</LinkButton>}
  </fieldset>;
}
