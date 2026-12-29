// "Back to work" in My tasks: what came of the tasks this person handed over, and the way back for the ones they tick. A task
// that nobody answered comes back at once and its holder is told; one that a teammate has is asked for and stays with them.
// Closing changes nothing. Beside it the line that offers it some days after a hand-over (cameBack.ts says when).
//
// What is read, and which task may come back how, is cameBack.ts's. Each task is read again right before it is written to, and
// the run itself is the one of "Hand over my work" (stepRun.tsx).
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Badge, Button, Checkbox, Dialog, ErrorNote, IconButton, LinkButton, MenuItem, Popover, Skeleton } from "@mini/kit";
import { readKept } from "./backStore";
import { backOne, backWords, lineOf, likelyGiven, pressLabel, pressWords, roundOf, roundWords, takePass, type Back, type BackJob, type Came, type Given, type Remembered } from "./cameBack";
import { dueInfo, explain } from "./core";
import type { Ctx, MyTask } from "./core";
import { readBack, type BackRead } from "./handReads";
import { noteAgain, tasksWord } from "./handSeveral";
import type { BoardApi } from "./portal";
import { StepList, stepFooter, useStepRun, type StepWords } from "./stepRun";
import "./handOver.css";
import "./handMany.css";
import "./backToWork.css";

const GROUPS: { came: Came; title: string; tick?: string }[] = [
  { came: "finished", title: "Finished" },
  { came: "working", title: "Still being worked on", tick: "Tick a task to ask for it back. It stays with them until they give it back." },
  { came: "waiting", title: "Nobody answered", tick: "Tick a task and it comes back to you at once." },
  { came: "elsewhere", title: "Given back or passed on" },
];

export function BackToWork({ api, ctx, meId, today, due, onOpen, onChanged, onSeen, onClose }: {
  api: BoardApi; ctx: Ctx; meId: string; today: string;
  /** What was due while somebody covered (backParam), in place of what was handed over. */
  due?: Given[] | null;
  onOpen: (t: MyTask) => void;
  /** Tasks came back or were asked for: read the lists again. */
  onChanged: () => void;
  /** What came of the tasks was on screen: the line has done its work. */
  onSeen: () => void;
  onClose: () => void;
}) {
  const [now] = useState(Date.now);
  const [got, setGot] = useState<BackRead | null>(null);
  const [step, setStep] = useState<{ done: number; of: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const names = useMemo(() => new Map(got?.rows.flatMap((r) => (r.holder ? [[r.holder.id, r.holder.name] as const] : [])) ?? []), [got]);
  const nameOf = (id: string) => names.get(id) ?? "Somebody else";
  const run = useStepRun<BackJob>({
    one: (j, again) => backOne(api, j, nameOf, again),
    note: (j, was) => noteAgain(api, takePass(j), was),
    onChanged, onClose,
    onLate: (left) => mini.ui.toastError(left.length === 1 ? `You have the task again, but ${left[0]?.holder.name} was not told.` : `You have ${tasksWord(left.length)} again, but nobody was told.`),
  });
  const { jobs, live } = run, box = useRef<HTMLDivElement>(null);

  const read = useCallback(async () => {
    setGot(null); setError(null); setStep(null);
    // "Try again" and "Look at the tasks again" go with their press: the keyboard stays with what is read.
    window.setTimeout(() => { if (live.current && document.activeElement === document.body) box.current?.focus({ preventScroll: true }); }, 0);
    try {
      const known = due ?? roundOf((await readKept(ctx, meId)).given);
      const all = await readBack({ api, ctx, meId, known, now: Date.now(), live: () => live.current, onStep: (done, of) => { if (live.current) setStep({ done, of }); } });
      if (!live.current) return;
      setGot(all);
      setTicked((was) => new Set(all.rows.flatMap((r) => (r.way && was.has(r.task.id) ? [r.task.id] : []))));
      if (all.rows.length && !due) onSeen();
    } catch (e) { if (live.current) setError(explain(e)); }
  }, [api, meId, due]);
  useEffect(() => { void read(); }, [read]);

  const rows = got?.rows ?? [], can = rows.filter((r) => r.way), chosen = can.filter((r) => ticked.has(r.task.id));
  const list = chosen.flatMap((r): BackJob[] => (r.way && r.holder ? [{ id: r.task.id, title: r.task.title, way: r.way, holder: r.holder, me: meId, since: Date.now(), doneColumn: r.doneColumn }] : []));
  const tick = (id: string, on: boolean) => setTicked((was) => { const next = new Set(was); if (on) next.add(id); else next.delete(id); return next; });
  const at = (way: BackJob["way"]) => (jobs ?? []).filter((j) => { const s = run.steps[j.id]?.at; return j.way === way && (s === "done" || s === "unsent"); }).length;
  const answered = (jobs ?? []).some((j) => { const s = run.steps[j.id]; return s?.at === "kept" && !s.retry; });
  const leave = () => run.leave(false);

  const footer = stepFooter(run, { left: (n) => `${tasksWord(n)} not done yet.`, onClose, more: answered && run.count.unsent === 0 && <Button onClick={() => { run.reset(); setTicked(new Set()); void read(); }}>Look at the tasks again</Button> })
    ?? <>
      {can.length > 0 && <p class="hm-told" role="status">{pressWords(list) || "Nothing changes unless you tick a task."}</p>}
      {/* One button from the first read on, so the keyboard stays on it when the tasks arrive. */}
      <Button key="leave" onClick={leave}>{can.length ? "Leave them" : "Close"}</Button>
      {can.length > 0 && <Button kind="primary" disabled={!list.length} onClick={() => run.start(list)}>{pressLabel(list)}</Button>}
    </>;

  return (
    <Dialog title="Back to work" sub={jobs || !got?.round.length ? undefined : due ? `What came of ${tasksWord(got.rows.length)} while you were away.` : `${roundWords(got.round, now)}.`} width={620} onClose={leave} footer={footer} class="hm">
      {jobs ? <StepList run={run} doing="Task" end={backWords(run.count, at("take"), at("ask"))} title={(j) => j.title} words={wordsFor} />
      : <div ref={box} tabIndex={-1} class="bw-box">{error ? <div class="hm-form"><ErrorNote error={error} /><div><Button size="sm" icon="refresh" onClick={() => void read()}>Try again</Button></div></div>
      : !got ? <div class="hm-form" role="status" aria-busy="true" aria-label="Looking up what came of your tasks">
        {step && step.of > 0 && <p class="ho-note" aria-hidden="true">Reading {Math.min(step.done + 1, step.of)} of {tasksWord(step.of)}</p>}
        {[70, 85, 60].map((w) => <Skeleton key={w} width={`${w}%`} height={14} />)}
      </div>
      : <div class="hm-form">
        {GROUPS.map((g) => {
          const mine = rows.filter((r) => r.came === g.came), may = mine.filter((r) => r.way), every = may.every((r) => ticked.has(r.task.id));
          return mine.length > 0 && <section key={g.came} class="bw-group" aria-label={g.title}>
            <div class="bw-title"><h3>{g.title}</h3><Badge>{mine.length}</Badge>
              {may.length > 1 && <LinkButton tone="muted" label={`${every ? "Untick all" : "Tick all"}: ${g.title}`} onClick={() => setTicked((was) => { const next = new Set(was); for (const r of may) if (every) next.delete(r.task.id); else next.add(r.task.id); return next; })}>{every ? "Untick all" : "Tick all"}</LinkButton>}</div>
            {g.tick && may.length > 0 && <p class="ho-note">{g.tick}</p>}
            <ul class="hm-rows">{mine.map((r) => <Row key={r.task.id} row={r} today={today} on={ticked.has(r.task.id)} onTick={(on) => tick(r.task.id, on)} onOpen={() => onOpen(r.task)} />)}</ul>
          </section>;
        })}
        {!rows.length && !got.unread.length && <p class="ho-note">{got.gone ? `None of the tasks ${due ? "that were due while you were away" : "you handed over"} is here for you any more.` : "You have not handed over any tasks with a note lately. When you do, what came of them shows here."}</p>}
        {got.unread.length > 0 && <div role="alert"><p class="ho-note">{tasksWord(got.unread.length)} could not be read. <LinkButton onClick={() => void read()}>Try again</LinkButton></p>
          <ul class="bw-unread">{got.unread.map((t) => <li key={t.id}>{t.title}</li>)}</ul></div>}
        {rows.length > 0 && got.gone > 0 && <p class="ho-note">{tasksWord(got.gone)} left out: deleted, or on a board you can no longer see.</p>}
        {got.more > 0 && <p class="ho-note">{tasksWord(got.more)} more not shown here. Look on the board for {got.more === 1 ? "it" : "them"}.</p>}
      </div>}</div>}
    </Dialog>
  );
}

function wordsFor(j: BackJob): StepWords {
  const { name } = j.holder;
  return j.way === "take"
    ? { waiting: "Waiting to come back to you", working: `Taking it back from ${name}…`, done: `You have it again, and ${name} was told`, kept: "Not changed.", unsent: `You have this task again, but ${name} was not told.`, gone: <><b>{name} was not told.</b> Somebody else has this task now.</> }
    : { waiting: `Waiting to ask ${name}`, working: `Asking ${name}…`, done: `Asked ${name}. It stays with them until they give it back`, kept: "Not asked.", unsent: "", gone: "" };
}

function Row({ row: { task, words, said, way, look, came }, today, on, onTick, onOpen }: { row: Back; today: string; on: boolean; onTick: (on: boolean) => void; onOpen: () => void }) {
  const due = came === "finished" ? null : dueInfo(task.due, today);
  const place = <>{[task.scope.project?.name ?? task.scope.workspace.name, came === "finished" ? "" : task.columnName].filter(Boolean).join(" · ")}{due && <> · <span class={`due ${due.tone}`}>{due.label}</span></>}</>;
  const open = look ? "Look it over" : "Open";
  return (
    <li class="hm-row bw-row" data-tick={way ? "" : undefined}>
      {way ? <Checkbox checked={on} onChange={onTick} label={task.title} sub={place} /> : <div><div class="hm-title">{task.title}</div><div class="ho-note">{place}</div></div>}
      <div class="bw-came">{words} <LinkButton size="inline" tone="muted" underline="always" label={`${open}: ${task.title}`} onClick={onOpen}>{open}</LinkButton>
        {said && <span class="hm-said">{said}</span>}</div>
    </li>
  );
}

/** Whether there may be something to look back on: kept on this device, or in sight on the boards. */
export const mayLookBack = (kept: Remembered | undefined, meId: string, tasks: readonly MyTask[] | null): boolean =>
  !!meId && (!!kept?.given.length || likelyGiven(tasks ?? [], meId, Date.now()).length > 0);

/** The one line in My tasks. `tasks`: everything this person can see in the organisation, null until it was read. */
export function BackLine({ kept, meId, tasks, onShow, onDismiss }: { kept: Remembered | undefined; meId: string; tasks: readonly MyTask[] | null; onShow: () => void; onDismiss: () => void }) {
  const now = Date.now(), round = useMemo(() => (kept && tasks && meId ? lineOf(kept, tasks, meId, now) : null), [kept, tasks, meId]);
  if (!round) return null;
  return (
    <div class="bw-line">
      <p>{roundWords(round, now)}. <LinkButton size="inline" underline="always" onClick={onShow}>See what happened</LinkButton></p>
      <IconButton icon="x" size={12} label="Dismiss what happened to the tasks you handed over" onClick={onDismiss} />
    </div>
  );
}

/** The line goes with what was pressed on it: the keyboard goes to the menu that still has "Back to work". */
export const toHandMenu = () => { window.setTimeout(() => { if (document.activeElement === document.body) document.querySelector<HTMLElement>('.panel-head [aria-haspopup="menu"]')?.focus({ preventScroll: true }); }, 0); };

/** "Hand over my work" and "Back to work", each while it applies. */
export function HandMenu({ onHand, onBack }: { onHand?: (() => void) | undefined; onBack?: (() => void) | undefined }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  if (!onHand && !onBack) return null;
  const item = (icon: string, words: ComponentChildren, go: () => void) => <MenuItem icon={icon} onClick={() => { setAt(null); go(); }}>{words}</MenuItem>;
  return <>
    <IconButton icon="more" label="More" haspopup="menu" expanded={!!at}
      onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt((was) => (was ? null : { x: Math.max(8, r.right - 220), y: r.bottom + 4 })); }} />
    {at && <Popover x={at.x} y={at.y} width={220} label="More" onClose={() => setAt(null)}>
      {onHand && item("user", "Hand over my work", onHand)}
      {onBack && item("history", "Back to work", onBack)}
    </Popover>}
  </>;
}
