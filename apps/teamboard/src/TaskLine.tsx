// One line as a task (Labs, lineRead.ts): the chips under the box a new task is typed in, and what is asked of Schedule for them.
// Nothing is asked until the line names a time, then only which actions are here; whether that time is taken is asked once the
// typing pauses, and an answer about another time is dropped. Nothing is written before the task is added (useLinePlan).
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Chip, PLAN_WIDTH, TimesPanel } from "@mini/kit";
import { NO_WORKING_DAYS, WORKING_HOURS, readWorkingDays } from "@mini/kit/src/workingDays";
import { mini } from "@mini/sdk";
import type { Person, Task } from "./core";
import { EVENTS, eventsAsk, inTheWay, nextThatDay, readPlan, takenSaid, takenTimes, type LinePlan } from "./lineTime";
import { NOT_ADDED, ask, place } from "./PlanTime";
import { WAITS, whyNot, write } from "./write";
import { dueSaid, readTaskLine, timeSaid, type Left, type Part, type PriorityField, type TaskLine } from "./lineRead";
import { ADD_EVENT, LENGTH_KEY, OFFERED, OPEN_TIME, UNDO_EVENT, addInput, canPlan, openForm, planTask, readLength, readTimes, type Length, type Slot } from "./taskTime";
import { dayWord, startClock } from "@mini/kit/src/planTimeModel";
import { UNDO_DELETE_MS, type UndoAdded, type UndoStep } from "./undo";

/** How long the typing rests before Schedule is asked about a time. */
export const TIME_PAUSE_MS = 350;

/** The same words as where the day alone is read (DueRead.tsx). */
const KEEP_DAY = "No due date, keep the words in the title";

/** Who a line is read for. Absent while the switch is off. */
export interface LineOf { people: Person[]; meId: string; today: string; /** The board's labels and its Priority field, for "#label" and "!high". */ labels?: readonly string[]; priority?: PriorityField | null }
/** What goes with the title and the due date when the task is added. */
export interface LineSaid { who: string | null; time: Slot | null; /** Left out when the line named none. */ labels?: string[]; fields?: Record<string, string> }
export interface LineAdd { title: string; due?: string; /** Left out when only a title was read. */ said?: LineSaid }
interface Able { here: boolean; actions: ReadonlySet<string>; minutes: number }
const NOT_HERE: Able = { here: false, actions: new Set(), minutes: 60 };

async function whatIsHere(): Promise<Able> {
  const [list, length] = await Promise.all([
    Promise.resolve().then(() => mini.cap<{ actions?: { id?: unknown }[] }>("actions.invoke", "list", {})).catch(() => null),
    Promise.resolve().then(() => mini.kv.get(LENGTH_KEY)).catch(() => undefined),
  ]);
  return { here: canPlan(list), actions: new Set((Array.isArray(list?.actions) ? list.actions : []).map((a) => String(a?.id))), minutes: Number(readLength(length)) };
}

/** The next open time after one that is taken: that day when it has one, else as Plan time would offer it. */
async function nextOpen(s: Slot, taken: Parameters<typeof nextThatDay>[1], able: Able): Promise<Slot | null> {
  const hours = able.actions.has(WORKING_HOURS) ? readWorkingDays(await ask(WORKING_HOURS, { from: s.day, to: s.day })) : NO_WORKING_DAYS;
  const near = nextThatDay(s, taken, hours);
  if (near) return near;
  const times = readTimes(await ask(OPEN_TIME, { minutes: Math.round((s.end - s.start) / 60_000), from: s.day, limit: OFFERED }), Date.now());
  return times?.find((t) => t.start > s.start) ?? null;
}

export interface LineUse {
  /** What the task would be called now. */
  title: string;
  /** The title and what goes with it, as Enter adds them. It waits only while it is not known yet whether there is a Schedule. */
  settle: (text: string) => LineAdd | Promise<LineAdd>;
  /** After the task was added: the next line starts afresh. */
  clear: () => void;
  view: ComponentChildren;
}

export function useTaskLine(of: LineOf | undefined, text: string, focusBox: () => void): LineUse {
  const [left, setLeft] = useState<readonly Left[]>([]);
  const [able, setAble] = useState<Able>();
  const asking = useRef<Promise<Able>>();
  /** Another time taken instead of the typed one, for as long as the words of the time stay. */
  const [instead, setInstead] = useState<{ words: string; slot: Slot }>();
  const [taken, setTaken] = useState<{ start: number; end: number; said: string; next: Slot | null }>();
  const read = (line: string, a: Able | undefined): TaskLine | null => {
    if (!of) return null;
    const got = readTaskLine(line, { now: Date.now(), people: of.people, meId: of.meId, minutes: a?.minutes ?? 60, times: a?.here !== false, left, ...(of.labels ? { labels: of.labels } : {}), ...(of.priority ? { priority: of.priority } : {}) });
    return got.time && instead?.words === got.time.words ? { ...got, time: { ...got.time, ...instead.slot } } : got;
  };
  const full = useMemo(() => read(text, able), [of?.people, of?.meId, of?.today, of?.labels, of?.priority, text, able, left, instead]);
  const known = () => (asking.current ??= whatIsHere().catch(() => NOT_HERE).then((a) => { setAble(a); return a; }));
  const wantsTime = !!full?.time;
  useEffect(() => { if (wantsTime) void known(); }, [wantsTime]);
  // Until it is known that a time can be set aside, its words are still the title's.
  const line = full?.time && !able ? read(text, NOT_HERE) : full;
  const time = line?.time ?? null;

  useEffect(() => {
    if (!time || !able?.actions.has(EVENTS)) return;
    let live = true;
    const was = place(), slot: Slot = time;
    const t = window.setTimeout(() => void (async () => {
      const all = takenTimes(await ask(EVENTS, eventsAsk(slot))), hit = all && inTheWay(slot, all);
      const next = live && all && hit ? await nextOpen(slot, all, able) : null;
      if (live && was === place()) setTaken(hit ? { start: slot.start, end: slot.end, said: takenSaid(slot, hit), next } : undefined);
    })(), TIME_PAUSE_MS);
    return () => { live = false; window.clearTimeout(t); };
  }, [time?.start, time?.end, able]);

  const off = (part: Part, words: string) => { setLeft((l) => [...l.filter((x) => x.part !== part || x.words !== words), { part, words }]); focusBox(); };
  // An emptied box is a new line.
  useEffect(() => { if (!text.trim()) { setLeft([]); setInstead(undefined); } }, [!text.trim()]);

  const saidOf = (l: TaskLine | null, typed: string): LineAdd =>
    (l && (l.who || l.due || l.time || l.labels || l.priority) ? { title: l.title, ...(l.due ? { due: l.due.day } : {}), said: { who: l.who?.id ?? null, time: l.time, ...(l.labels ? { labels: l.labels.map((x) => x.label) } : {}), ...(l.priority ? { fields: { [l.priority.field]: l.priority.option } } : {}) } } : { title: typed });
  const use = {
    title: line?.title ?? text,
    settle: (typed: string) => {
      const got = read(typed, able);
      return got?.time && !able ? known().then((a) => saidOf(read(typed, a), typed)) : saidOf(got, typed);
    },
    clear: () => { setLeft([]); setInstead(undefined); setTaken(undefined); },
  };
  if (!of || !line) return { ...use, view: null };

  const today = of.today, chips: { part: Part; icon: "cal" | "users" | "clock" | "tag" | "flag"; words: string; text: string }[] = [];
  if (time) chips.push({ part: "time", icon: "clock", words: time.words, text: timeSaid(time, today) });
  if (line.due) chips.push({ part: "due", icon: "cal", words: line.due.words, text: dueSaid(line.due.day, today) });
  if (line.who) chips.push({ part: "who", icon: "users", words: line.who.words, text: line.who.name });
  for (const l of line.labels ?? []) chips.push({ part: "label", icon: "tag", words: l.words, text: l.fresh ? `${l.label} (new label)` : l.label });
  if (line.priority) chips.push({ part: "priority", icon: "flag", words: line.priority.words, text: `${line.priority.name}: ${line.priority.label}` });
  const clash = time && taken?.start === time.start && taken.end === time.end ? taken : undefined, next = clash?.next;
  const nextWords = next && time && (next.day === time.day ? startClock(next) : `${dayWord(next.day, today).replace(/^To(?=day|morrow)/, "to").replace(/,$/, "")} at ${startClock(next)}`);
  return { ...use, view: <>
    <span class="tb-sr" role="status">{chips.length ? `${chips.map((c) => c.text).join(". ")}. ${clash?.said ?? ""}`.trim() : ""}</span>
    {chips.length > 0 && <div class="line-read">
      <ul class="line-chips" aria-label="Added with the task">
        {chips.map((c) => <li key={`${c.part}:${c.words}`}><Chip icon={c.icon} tone={c.part === "time" && clash ? "warn" : "neutral"} removeLabel={c.words ? `Keep “${c.words.replace(/^[\s,;–—-]+/, "")}” in the title` : KEEP_DAY} onRemove={() => off(c.part, c.words)}>{c.text}</Chip></li>)}
      </ul>
      {clash && <div class="line-taken">
        <span>{clash.said}</span>
        {next && <button type="button" class="btn sm" onClick={() => { setInstead({ words: time?.words ?? "", slot: next }); focusBox(); }}>Use {nextWords}</button>}
      </div>}
      {time && <p class="line-where">Only you see the time, on your Schedule.</p>}
    </div>}
  </> };
}

// ------------------------------------------------------------------ after it was added

/** Its time, in the message about the new task. */
export const planSaid = (p: LinePlan, today: string): string =>
  ("event" in p ? `${timeSaid(p.slot, today).replace(/^./, (c) => c.toUpperCase())}, on your Schedule` : p.waits ? `Its time is not on your Schedule yet. ${p.why}` : `Its time was not set aside. ${p.why === NOT_ADDED ? "" : p.why}`.trim());

export interface LinePlanUse {
  /** Sets the time of the task just made aside, and says both in one message with one Undo. */
  added: (task: Task, to: string, time: Slot | null, note?: string) => Promise<void>;
  /** Takes the time off again. False when it is still on the Schedule. */
  takeOff: (p: LinePlan) => Promise<boolean>;
  /** "Plan time", in a message whose time could not be set aside. */
  button: (u: UndoStep) => ComponentChildren;
  panel: ComponentChildren;
}

export function useLinePlan(p: { active: { current: UndoStep | null }; show: (u: UndoStep) => void; say: (words: string) => void; today: string }): LinePlanUse {
  const latest = useRef(p), turn = useRef(0), working = useRef(false);
  latest.current = p;
  const [open, setOpen] = useState<{ x: number; y: number; u: UndoAdded; task: Task }>();
  const [length, setLength] = useState<Length>("60");
  const tasks = useRef(new Map<string, Task>());

  /** The time that waits for an answer in Requests, so that Undo of its task ends the wait. */
  const asking = useRef<AbortController>();
  /** Null when its task was taken back before the answer. `onWait`: what is said until the answer comes. */
  const book = async (task: Task, slot: Slot, onWait: (plan: LinePlan) => void): Promise<LinePlan | null> => {
    const mine = new AbortController();
    try {
      return readPlan(slot, await write(ADD_EVENT, addInput(planTask(task, mini.context), slot), () => { asking.current = mine; onWait({ slot, why: WAITS, waits: true }); }, mine.signal), NOT_ADDED);
    } catch (e) { return mine.signal.aborted ? null : { slot, why: whyNot(e, "", NOT_ADDED) }; }
  };
  const tell = (u: UndoAdded, note = "") => {
    const { show, say, today } = latest.current;
    show(u);
    say(`${u.title}. Added to ${u.to}. ${u.plan ? `${planSaid(u.plan, today).replace(/\.$/, "")}. ` : ""}Press Z to undo.${note}`);
  };
  return {
    async added(task, to, time, note) {
      const mine = ++turn.current, was = place();
      let waited = false;
      const say = (plan?: LinePlan) => {
        if (was !== place()) return;
        const { active, today } = latest.current, now = active.current;
        if (mine !== turn.current || (waited && now && !(now.kind === "added" && now.id === task.id))) {
          // Something else was done meanwhile and has the message; only what went wrong, or what was waited for, is still news.
          if (plan && ("why" in plan || waited)) mini.ui.toast(`${task.title}: ${planSaid(plan, today)}`);
          return;
        }
        tasks.current = new Map([[task.id, task]]);
        tell({ kind: "added", id: task.id, title: task.title, to, made: [{ id: task.id, updatedAt: task.updatedAt }], ...(plan ? { plan } : {}), expires: Date.now() + UNDO_DELETE_MS }, note);
      };
      const plan = time ? await book(task, time, (p) => { say(p); waited = true; }) : undefined;
      if (plan !== null) say(plan);
    },
    async takeOff(plan) {
      if (!("event" in plan)) { if (plan.waits) asking.current?.abort(); return true; }
      const out = await write(UNDO_EVENT, plan.event, () => mini.ui.toast(WAITS)).catch(() => null) as { removed?: unknown } | null;
      return out?.removed === true;
    },
    button: (u) => {
      const task = u.kind === "added" && u.plan && "why" in u.plan && !u.plan.waits ? tasks.current.get(u.id) : undefined;
      return task && u.kind === "added" ? <button type="button" class="tb-undo-btn" aria-haspopup="dialog" onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        void Promise.resolve().then(() => mini.kv.get(LENGTH_KEY)).then((v) => setLength(readLength(v))).catch(() => { /* the usual hour */ });
        setOpen({ x: Math.max(8, Math.min(r.left, window.innerWidth - PLAN_WIDTH - 8)), y: r.top - 8, u, task });
      }}>Plan time</button> : null;
    },
    panel: open ? <TimesPanel at={open} label="Plan time for this task" ask={ask} length={length} onLength={setLength} due={open.task.due ?? ""} today={p.today} onClose={() => setOpen(undefined)}
      onForm={(slot) => { setOpen(undefined); mini.ui.openView(openForm(planTask(open.task, mini.context), length, slot, Date.now())); }}
      onPick={(slot) => {
        const { u, task } = open;
        setOpen(undefined);
        if (working.current) return;
        working.current = true;
        const was = place(), held = latest.current.active.current;
        const say = (plan: LinePlan) => {
          if (was !== place()) return;
          const now = latest.current.active.current;
          // Something else was done meanwhile and has the message.
          if (now && now !== held && !(now.kind === "added" && now.id === u.id)) { mini.ui.toast(`${task.title}: ${planSaid(plan, latest.current.today)}`); return; }
          tell({ ...u, plan, expires: Date.now() + UNDO_DELETE_MS });
        };
        void book(task, slot, say).then((plan) => { working.current = false; if (plan) say(plan); });
      }} /> : null,
  };
}
