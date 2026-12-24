// Start what you planned (Labs): one card under the Start button with what today's plan says is now or next, and the block it
// starts, with the next event of the day in it (nextEvent.ts), so one place speaks for the schedule. Schedule and the Team board
// are only read here: before a block, and once during one that Focus was opened on. With neither, nothing is drawn.
import { mini } from "@mini/sdk";
import { Disclosure, LinkButton } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { actionIds, placeOf, samePlace, type OfferedTask, type TaskPlace } from "./focusTasks";
import { blocksOf, BLOCKS_ACTION, dayOf, eventsBeside, laterWords, leadWords, lengthOf, parseSkips, picksOf, planOf, sameName, SKIPS_KEY, spokenOf, TODAY_ACTION, withoutSkip, withSkip, type PlannedItem, type Skips } from "./planned";
import { nextOf, type DayEvent } from "./nextEvent";
import { NextEventLine } from "./NextEventView";
import type { TodoRef } from "./noteTodos";
import { useKept, type KeptKey } from "./useKept";

const KEPT: KeptKey<Skips> = { key: SKIPS_KEY, parse: (v) => parseSkips(v, Date.now()), pack: (s) => (s.keys.length ? s : undefined) };
/** How often the card follows the clock, and how often the plan is read again while Focus stays in sight. */
const LOOK_MS = 30_000, READ_MS = 5 * 60_000;

type Block = { title?: string; status: string; startedAt?: string; completedAt?: string; linkedTaskId?: string };
/** What the screen is about; undefined until the timer has been read. */
export type Phase = "idle" | "planning" | "running" | undefined;
type Read = { place: TaskPlace; day: string; blocks: unknown; picks: unknown };
/** What a press starts. */
export interface PlannedStart { title: string; minutes: number; task?: { taskId: string; place: TaskPlace }; /** The to-dos in Notes it is for. */ todos?: TodoRef[] }

const here = (): TaskPlace | undefined => placeOf(mini.context);

/**
 * Today's plan, offered while `idle`. `finished` names the task of the block that has just ended: while its own question stands (done with
 * it, or keep going) the card waits, until that is answered, a break starts or Focus is opened again. So one thing asks at a time.
 * `todos`: that block was for to-dos in Notes, which are asked about in the same way.
 */
export function usePlanned(on: boolean, phase: Phase, workspace: string | undefined, block: Block | undefined, finished: string | undefined, onBreak: boolean, todos = false) {
  const idle = phase === "idle";
  const [read, setRead] = useState<Read>();
  const [settled, setSettled] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [aside, setAside] = useState<PlannedItem>();
  const [answered, setAnswered] = useState<string>();
  const kept = useKept(on, workspace, KEPT);
  const turn = useRef(0), readAt = useRef(0), ran = useRef<string>();
  if (block?.status === "active" || block?.status === "paused") ran.current = block.startedAt;

  const load = async () => {
    const mine = ++turn.current, place = here(), day = dayOf(Date.now());
    readAt.current = Date.now();
    if (!place) { setRead(undefined); setSettled(true); return; }
    const current = () => turn.current === mine && samePlace(place, here());
    const ids = await Promise.resolve().then(() => mini.cap("actions.invoke", "list", {})).then(actionIds, () => null);
    if (!current()) return;
    // One that is not here is never asked, and one that cannot answer is left out: this card is never in the way of a block.
    const ask = (id: string, input: object) => (ids?.has(id) ? mini.call<unknown>(id, input).catch(() => undefined) : undefined);
    const [blocks, picks] = await Promise.all([ask(BLOCKS_ACTION, { from: day, to: day }), ask(TODAY_ACTION, {})]);
    if (!current()) return;
    setRead({ place, day, blocks, picks });
    setNow(Date.now()); setSettled(true);
  };
  useEffect(() => {
    if (!on || !idle) return;
    let at = here();
    void load();
    const offContext = mini.on("context", () => {
      if (samePlace(at, here())) return;
      at = here();
      setRead(undefined); setAside(undefined); setSettled(false);
      void load();
    });
    const offVisible = mini.on("visibility", (v: boolean) => { if (v) { setAnswered(ran.current); setAside(undefined); void load(); } });
    const stop = mini.activeInterval(() => {
      setNow(Date.now());
      if (Date.now() - readAt.current >= READ_MS || dayOf(readAt.current) !== dayOf(Date.now())) void load();
    }, LOOK_MS);
    return () => { turn.current++; offContext(); offVisible(); stop(); };
  }, [on, idle, workspace]);
  // Opened during a block, the plan is read once: the line about what comes next knows the person's own time blocks by name.
  const unread = on && phase !== undefined && !idle && !read;
  useEffect(() => { if (unread) void load(); }, [unread, workspace]);
  useEffect(() => { if (!on) { setRead(undefined); setAside(undefined); setSettled(false); } }, [on]);
  const startedAt = block?.startedAt;
  useEffect(() => { if (onBreak) setAnswered(startedAt); }, [onBreak, startedAt]);

  const doneAt = block?.status === "completed" ? Date.parse(block.completedAt ?? "") : Number.NaN;
  const today = useMemo(() => (read ? { blocks: blocksOf(read.blocks), picks: picksOf(read.picks, read.day) } : undefined), [read]);
  const plan = useMemo(() => {
    if (!read || !today || read.day !== dayOf(now)) return undefined;
    const last = Number.isFinite(doneAt) && dayOf(doneAt) === read.day ? { title: block?.title ?? "", completedAt: doneAt, ...(finished ? { taskId: finished } : {}) } : undefined;
    return planOf(today.blocks, today.picks, now, last);
  }, [read, today, now, doneAt, finished, block?.title]);

  const asking = (finished !== undefined || todos) && startedAt !== undefined && ran.current === startedAt && answered !== startedAt;
  const lead = on && idle && !asking && kept.value && plan?.lead;
  const shown = lead && !kept.value?.keys.includes(lead.key) ? { lead, later: plan?.later ?? [] } : undefined;
  const ofPlan = shown ? [shown.lead, ...shown.later] : [];
  return {
    shown, now, place: read?.place,
    /** Nothing more is coming: what else could be offered may show without being pushed away a moment later. */
    settled: !on || !idle || (settled && kept.value !== undefined),
    /** The day's events for the one line about what is next. Before a block the card speaks for the person's own time blocks. */
    events: (events: DayEvent[]): DayEvent[] => {
      if (!on || !today || !samePlace(read?.place, here())) return events;
      const { status, title = "", linkedTaskId } = block ?? {}, about = status && status !== "cancelled" ? { title, ...(linkedTaskId ? { taskId: linkedTaskId } : {}) } : undefined;
      return eventsBeside(events, today.blocks, (b) => (idle && !asking) || spokenOf(b, today.picks.done, about));
    },
    aside: on && idle && !asking && !shown ? aside : undefined,
    /** Whether the card already has this task, so the list of open tasks leaves it out. */
    has: (t: Pick<OfferedTask, "id" | "title">): boolean => ofPlan.some((p) => (p.taskId ? p.taskId === t.id : sameName(p.title) === sameName(t.title))),
    notNow: (t: PlannedItem) => { setAside(t); void kept.change((s) => withSkip(s, t.key)); },
    undo: (t: PlannedItem) => { setAside(undefined); void kept.change((s) => withoutSkip(s, t.key)); },
    /** The finished block's question was answered, and the plan may have changed with it. */
    answered: () => { setAnswered(startedAt); if (on) void load(); },
  };
}
export type Planned = ReturnType<typeof usePlanned>;

export function PlannedCard(props: { lab: Planned; usual: number; disabled: boolean; events: DayEvent[]; /** Start with what the person typed, to end before the next event; left out when they typed nothing. */ onUntil?: (minutes: number) => void; timeOf: (ms: number) => string; onStart: (start: PlannedStart) => void }) {
  const { lab, usual, disabled, timeOf } = props;
  const box = useRef<HTMLDivElement>(null), follow = useRef(false);
  const { shown, aside, now, place } = lab;
  // The button that was pressed leaves with the card, so focus goes to what took its place.
  useLayoutEffect(() => {
    if (!follow.current) return;
    follow.current = false;
    box.current?.querySelector<HTMLElement>("button")?.focus();
  }, [shown?.lead.key, aside?.key]);
  if (!shown) return aside ? <div class="next-step planned" ref={box}>
    <p class="lab-line"><span role="status">Put aside for today.</span> <LinkButton size="inline" label={`Undo, and show ${aside.title} again`} onClick={() => { follow.current = true; lab.undo(aside); }}>Undo</LinkButton></p>
  </div> : null;
  const start = (t: PlannedItem) => props.onStart({ title: t.title, minutes: lengthOf(t, Date.now(), usual, nextOf(props.events, Date.now())), ...(t.taskId && place ? { task: { taskId: t.taskId, place } } : {}), ...(t.todos ? { todos: t.todos } : {}) });
  const { lead, later } = shown, next = nextOf(props.events, now), minutes = lengthOf(lead, now, usual, next);
  return <div class="next-step planned" ref={box}>
    <section class="next-card" aria-label="Your plan">
      <p class="next-say"><span class="planned-when">{leadWords(lead, now, timeOf)}<span class="sr-only">: </span></span><strong class="next-title">{lead.title}</strong></p>
      <div class="next-acts">
        <button type="button" class="sec-btn" disabled={disabled} aria-label={`Start ${lead.title}, ${minutes} minutes`} onClick={() => start(lead)}>Start {minutes} min</button>
        <LinkButton tone="muted" disabled={disabled} label={`Not now: ${lead.title}`} onClick={() => { follow.current = true; lab.notNow(lead); }}>Not now</LinkButton>
      </div>
      <NextEventLine events={props.events} minutes={usual} soon={!props.onUntil} disabled={disabled} {...(props.onUntil ? { onUntil: props.onUntil } : {})} />
      {later.length > 0 && <Disclosure title={<>Later today <span class="planned-count">{later.length}</span></>} class="planned-later">
        <ul class="planned-list">
          {later.map((t) => {
            const when = laterWords(t, now, timeOf), long = lengthOf(t, now, usual, next);
            return <li key={t.key} class="planned-row">
              <span class="planned-b"><span class="planned-t" title={t.title}>{t.title}</span>{when && <span class="planned-m">{when}</span>}</span>
              <LinkButton disabled={disabled} label={`Start ${t.title}, ${long} minutes`} onClick={() => start(t)}>Start {long} min</LinkButton>
            </li>;
          })}
        </ul>
      </Disclosure>}
    </section>
  </div>;
}
