// Plan a few blocks (Labs): the list on the setup screen, and what comes after the block that runs.
import { mini } from "@mini/sdk";
import { Icon, IconButton, LinkButton } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { addBlock, beginBlock, cleanTitle, dayOf, noteCancelled, packPlan, parsePlan, PLAN_KEY, PLAN_MAX, PLAN_MIN, removeBlock, stateOf, swapBlocks, timeNotes, timesFrom, type BlockPlan, type PlannedBlock, type PlannedTask, type TimerNow } from "./blockPlan";
import { placeOf } from "./focusTasks";
import { useKept, type KeptKey } from "./useKept";

const readTask = (v: unknown): PlannedTask | undefined => {
  const o = typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {}, place = placeOf(o.place);
  return place && typeof o.taskId === "string" && o.taskId ? { taskId: o.taskId, place } : undefined;
};
const KEPT: KeptKey<BlockPlan> = { key: PLAN_KEY, parse: (v) => parsePlan(v, dayOf(Date.now()), readTask), pack: (p, stored) => packPlan(p, stored, dayOf(Date.now())) };
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const nameOf = (b: PlannedBlock) => b.title || "Focus block";

/** Today's plan of the workspace in front, against the block the timer reads. */
export function useBlockPlan(on: boolean, workspace: string | undefined, timer: TimerNow | undefined) {
  const kept = useKept(on, workspace, KEPT);
  const [open, setOpen] = useState(false);
  const [cleared, setCleared] = useState<PlannedBlock[]>();
  const [finished, setFinished] = useState<string>();
  const [problem, setProblem] = useState(false);
  const today = dayOf(Date.now());
  const blocks = kept.value?.day === today ? kept.value.blocks : [];
  const states = blocks.map((b) => stateOf(b, timer));
  const rest = blocks.filter((_, i) => states[i] === "todo");
  const allDone = blocks.length > 0 && states.every((s) => s === "done");
  const loaded = kept.value !== undefined;

  useEffect(() => { setOpen(false); setCleared(undefined); setFinished(undefined); setProblem(false); }, [on, workspace]);
  const save = async (fn: (p: BlockPlan) => BlockPlan) => { setProblem(false); const ok = await kept.change(fn); if (!ok) setProblem(true); return ok; };
  // A plan is for its own day.
  const stale = loaded && kept.value?.day !== today;
  useEffect(() => { if (stale) { setCleared(undefined); void kept.change((p) => (p.blocks.length ? p : { ...p })); } }, [stale]);
  // A block of the plan that was cancelled is still to do, also once the timer has gone on to another; one brought back is not.
  const { startedAt, status } = timer ?? { status: "" };
  const mine = !!startedAt && blocks.some((b) => b.startedAt === startedAt);
  useEffect(() => { if (mine) void kept.change((p) => noteCancelled(p, startedAt, status === "cancelled")); }, [mine, startedAt, status]);
  useEffect(() => {
    if (!allDone) return;
    if (status === "completed") setFinished(startedAt);
    setOpen(false);
    void kept.change((p) => ({ ...p, blocks: [] }));
  }, [allDone]);

  const showing = on && loaded && !allDone && (open || rest.length > 0);
  return {
    ready: on && loaded,
    /** The setup screen is about the plan. */
    planning: showing,
    /** A block of it has been begun, so what matters now is the next one. */
    begun: states.some((s) => s !== "todo"),
    blocks, rest,
    done: states.filter((s) => s === "done").length,
    full: blocks.length >= PLAN_MAX,
    canStart: rest.length >= PLAN_MIN || (rest.length > 0 && states.some((s) => s !== "todo")),
    cleared: on && !showing ? cleared : undefined,
    finished: on && !showing && finished !== undefined && finished === startedAt && status === "completed",
    problem: on && problem,
    open: () => { setOpen(true); setCleared(undefined); },
    add: (b: { title: string; minutes: number; task?: PlannedTask }) => {
      const block: PlannedBlock = { id: newId(), title: cleanTitle(b.title), minutes: b.minutes, ...(b.task ? { task: b.task } : {}) };
      setOpen(true);
      return save((p) => addBlock(p, block, dayOf(Date.now())));
    },
    remove: (id: string) => { setOpen(true); void save((p) => removeBlock(p, id)); },
    swap: (a: string, b: string) => void save((p) => swapBlocks(p, a, b)),
    started: (answer: unknown, id: string) => {
      const at = (answer as { session?: { startedAt?: unknown } } | null | undefined)?.session?.startedAt;
      setOpen(false);
      if (typeof at === "string") void save((p) => beginBlock(p, id, at));
    },
    clear: () => { setOpen(false); setCleared(blocks.length ? blocks : undefined); void save((p) => ({ ...p, blocks: [] })); },
    undo: () => { const back = cleared; setCleared(undefined); if (back) void save((p) => (p.blocks.length ? p : { day: dayOf(Date.now()), blocks: back })); },
  };
}
export type BlockPlanLab = ReturnType<typeof useBlockPlan>;

/** The minute it is now, followed only while the times depend on it. */
export function useMinute(live: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return;
    setNow(Date.now());
    return mini.activeInterval(() => setNow((was) => (Math.floor(Date.now() / 60_000) === Math.floor(was / 60_000) ? was : Date.now())), 5_000);
  }, [live]);
  return live ? now : Date.now();
}

type Times = { from: number; breakMin: number; timeOf: (ms: number) => string };

/** "10:05 to 10:30", with "tomorrow" on one that starts after midnight. */
function When(props: { start: number; end: number; now: number; timeOf: (ms: number) => string }) {
  const late = dayOf(props.start) !== dayOf(props.now);
  return <span class="plan-when"><time dateTime={new Date(props.start).toISOString()}>{props.timeOf(props.start)}</time> to <time dateTime={new Date(props.end).toISOString()}>{props.timeOf(props.end)}</time>{late && " tomorrow"}</span>;
}

function Notes(props: { times: ReturnType<typeof timesFrom>; now: number }) {
  const { clears, clocks } = timeNotes(props.times, props.now);
  return <>{clears && " The plan clears at midnight, so blocks not started by then are not kept."}{clocks && " The clocks change on the way, and the times shown allow for it."}</>;
}

/** The plan on the setup screen. `breakUntil` moves the times to the end of a break that runs. */
export function BlockPlanList(props: { lab: BlockPlanLab; breakUntil: number | undefined; breakMin: number; timeOf: (ms: number) => string; disabled: boolean; canStart: boolean; composing: boolean; onStart: (b: PlannedBlock) => void; onAdd: () => void; onCleared: () => void }) {
  const { lab, breakUntil, breakMin, timeOf, disabled, onStart } = props;
  const now = useMinute(true);
  const [said, setSaid] = useState("");
  const list = useRef<HTMLOListElement>(null);
  const next = useRef<{ id?: string; index: number; act: "up" | "down" | "remove" }>();
  // A row that moves or goes keeps the keyboard where it was: the same button of the same row, else the nearest one that works.
  useLayoutEffect(() => {
    const n = next.current;
    if (!n) return;
    next.current = undefined;
    const rows = [...(list.current?.querySelectorAll<HTMLElement>("li") ?? [])];
    const row = rows.find((r) => r.dataset.id === n.id) ?? rows[Math.min(n.index, rows.length - 1)];
    const at = (act: string) => row?.querySelector<HTMLButtonElement>(`[data-act="${act}"] button:not(:disabled)`);
    (at(n.act) ?? at("down") ?? at("up") ?? at("remove"))?.focus();
    if (!row) props.onCleared();
  });
  const { rest } = lab, first = rest[0];
  const times = timesFrom(rest, breakUntil ?? now, breakMin);
  const move = (b: PlannedBlock, index: number, by: -1 | 1) => {
    const other = rest[index + by];
    if (!other || disabled) return;
    next.current = { id: b.id, index: index + by, act: by < 0 ? "up" : "down" };
    lab.swap(b.id, other.id);
    setSaid(`${nameOf(b)} is now ${index + by + 1} of ${rest.length}.`);
  };
  const need = PLAN_MIN - rest.length;
  return <section class="plan" aria-labelledby="plan-h">
    <h3 id="plan-h">Your plan for today{lab.done > 0 && <span class="plan-done"> · {lab.done} of {lab.blocks.length} done</span>}</h3>
    {rest.length > 0 && <ol ref={list}>
      {rest.map((b, i) => {
        const t = times[i];
        return <li key={b.id} class="plan-row" data-id={b.id} onKeyDown={(e) => {
          if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
          e.preventDefault(); move(b, i, e.key === "ArrowUp" ? -1 : 1);
        }}>
          <span class="plan-b" id={`plan-${b.id}`}>
            <span class={i ? "plan-t" : "plan-t plan-first"} title={nameOf(b)}>{nameOf(b)}</span>
            <span class="plan-m">{t && <When start={t.start} end={t.end} now={now} timeOf={timeOf} />} · {b.minutes} min</span>
          </span>
          <span class="plan-acts">
            {rest.length > 1 && <>
              <span data-act="up"><IconButton icon="up" label={`Move ${nameOf(b)} up`} shortcut="Alt+Up" size={14} disabled={disabled || i === 0} onClick={() => move(b, i, -1)} /></span>
              <span data-act="down"><IconButton icon="down" label={`Move ${nameOf(b)} down`} shortcut="Alt+Down" size={14} disabled={disabled || i === rest.length - 1} onClick={() => move(b, i, 1)} /></span>
            </>}
            <span data-act="remove"><IconButton icon="x" label={`Remove ${nameOf(b)}`} size={14} disabled={disabled} onClick={() => {
              next.current = { index: i, act: "remove" };
              lab.remove(b.id); setSaid(`Removed ${nameOf(b)}.`);
            }} /></span>
          </span>
        </li>;
      })}
    </ol>}
    <p class="plan-note">{!lab.begun && need > 0
      ? `${rest.length ? "Add one more" : `Add ${PLAN_MIN} to ${PLAN_MAX} blocks`}: say what each is for and pick a length above, then press Add to plan.`
      : <>Times if you start {breakUntil === undefined ? "now" : "when your break ends"}{rest.length > 1 && `, with ${breakMin} min breaks between`}. Nothing starts by itself.</>}
      {rest.length > 0 && <Notes times={times} now={now} />}
      {lab.full && props.composing && ` ${PLAN_MAX} blocks is the most a plan holds.`}</p>
    <p class="sr-only" role="status">{said}</p>
    {lab.problem && <p class="lab-line" role="alert">Your plan could not be saved on this device. Try again.</p>}
    {first && lab.canStart && <button type="button" class="btn primary cta" disabled={disabled || !props.canStart} aria-describedby={`plan-${first.id}`} onClick={() => onStart(first)}><Icon name="play" size={14} />{lab.begun ? "Start next" : "Start first block"}</button>}
    <div class="plan-foot">
      {!props.composing && !lab.full && <LinkButton tone="muted" disabled={disabled} onClick={props.onAdd}>Add a block</LinkButton>}
      <LinkButton tone="muted" disabled={disabled} onClick={() => { lab.clear(); props.onCleared(); }}>{lab.blocks.length ? "Clear plan" : "Stop planning"}</LinkButton>
    </div>
  </section>;
}

/** The way in, with the way back from a cleared plan beside it. */
export function BlockPlanStart({ lab, disabled, onOpen, onUndo }: { lab: BlockPlanLab; disabled: boolean; onOpen: () => void; onUndo: () => void }) {
  return <div class="plan-foot" data-plan-in>
    {lab.finished && <p class="lab-line" role="status">That was the last block of your plan.</p>}
    {lab.problem && <p class="lab-line" role="alert">Your plan could not be saved on this device. Try again.</p>}
    {lab.cleared ? <p class="lab-line"><span role="status">Plan cleared.</span> <LinkButton size="inline" onClick={() => { lab.undo(); onUndo(); }}>Undo</LinkButton></p>
      : <LinkButton tone="muted" disabled={disabled} onClick={onOpen}>Plan a few blocks</LinkButton>}
  </div>;
}

const AHEAD = 1;
/** Under a running timer: what comes after it, and when if it goes on as it is. The rest of a longer plan waits behind a press. */
export function BlockPlanAhead({ rest, endsAt, leftMs, breakMin, timeOf }: { rest: PlannedBlock[]; endsAt: number | undefined; leftMs: number } & Omit<Times, "from">) {
  const now = useMinute(endsAt === undefined);
  const [all, setAll] = useState(false);
  // One more than that shows whole: a button would take as much room.
  const folds = rest.length > AHEAD + 1;
  const times = timesFrom(rest, (endsAt ?? now + leftMs) + breakMin * 60_000, breakMin);
  return <section class="plan plan-ahead" aria-labelledby="plan-ahead-h">
    <h3 id="plan-ahead-h">Next in your plan</h3>
    <ol>{(folds && !all ? rest.slice(0, AHEAD) : rest).map((b, i) => {
      const t = times[i];
      return <li key={b.id} class="plan-row"><span class="plan-b">
        <span class={i ? "plan-t" : "plan-t plan-first"} title={nameOf(b)}>{nameOf(b)}</span>
        <span class="plan-m">{t && <When start={t.start} end={t.end} now={now} timeOf={timeOf} />}</span>
      </span></li>;
    })}</ol>
    {folds && <LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${rest.length - AHEAD} more`}</LinkButton>}
    <p class="plan-note">{endsAt === undefined ? "Times if you resume now" : "Times if this block runs to its end"}, with {breakMin} min breaks.<Notes times={times} now={now} /></p>
  </section>;
}
