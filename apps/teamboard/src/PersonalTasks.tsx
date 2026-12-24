// "My tasks" in the sidebar for a workspace that is the person's own: what is open on their personal board, soonest due first, with
// a box to finish a task and a line to add one, so a small thing needs no trip to the board. It reads and changes the board itself
// (personal.ts) and keeps nothing of its own.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Badge, Button, Checkbox, Empty, ErrorNote, IconButton, LinkButton, Skeleton, inShell, useListMotion } from "@mini/kit";
import { userAddress } from "@mini/types";
import { boardDoneColumn, dayString, dueInfo, explain } from "./core";
import type { BoardData, Ctx, Task } from "./core";
import { dueGroups } from "./dueGroups";
import { nameHere, openDigest } from "./everywhere";
import { EverywhereList, WhereChoice, WhereNote, countEverywhere } from "./EverywhereList";
import { RepeatBadge } from "./RepeatBadge";
import { PERSONAL_ME, personalBoard } from "./personal";
import { dayWords, readMark } from "./repeat";
import { makeNext, takeBack } from "./repeatNext";
import type { NextCtx } from "./repeatNext";
import { type UndoMove, planUndo } from "./undo";
import { useEverywhere } from "./useEverywhere";
import { viewStore } from "./viewStore";
import { isDone, mineOf } from "./widgets";

const POLL_MS = 15_000;

export function PersonalTasks({ ctx, onOrganisation }: { ctx: Ctx; onOrganisation: () => void }) {
  const api = useMemo(() => personalBoard(viewStore(ctx.workspace), ctx).api, [ctx.workspace]);
  const [data, setData] = useState<BoardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  /** Tasks being finished: their box shows the tick until the board has it. */
  const [ticked, setTicked] = useState<readonly string[]>([]);
  const [last, setLast] = useState<UndoMove | null>(null);
  const [said, setSaid] = useState("");
  const live = useRef(true), ticket = useRef(0), adding = useRef(false);
  const undoLine = useRef<HTMLParagraphElement>(null), scroll = useRef<HTMLDivElement>(null);
  /** Where focus goes once the row or the button that had it is gone. */
  const focusNext = useRef<string | null>(null);

  const load = useCallback(async () => {
    const mine = ++ticket.current;
    try {
      const next = await api.board();
      if (live.current && mine === ticket.current) { setData(next); setError(null); }
    } catch (e) { if (live.current && mine === ticket.current) setError(explain(e)); }
  }, [api]);
  useEffect(() => {
    live.current = true;
    void load();
    const again = () => void load();
    window.addEventListener("focus", again);
    const offs = [mini.on("visibility", (v) => { if (v) again(); }), mini.activeInterval(again, POLL_MS, { resume: "never" })];
    return () => { live.current = false; window.removeEventListener("focus", again); for (const off of offs) off(); };
  }, [load]);
  useEffect(() => { try { mini.ui?.setTitle?.("My tasks", "Board"); } catch { /* not hosted */ } }, []);

  // My tasks everywhere (Labs): this board's own tasks are the ones read here, the other places' come beside them.
  const digest = useMemo(() => (data ? openDigest(data.tasks, 0) : null), [data]);
  const every = useEverywhere(ctx, { tasks: digest, error, retry: () => void load() });
  const everywhere = every.where === "everywhere", hereName = everywhere ? nameHere(every.places, ctx) : "";
  const addWords = hereName ? `Add a task in ${hereName}` : "Add a task";

  const today = dayString(new Date());
  const open = useMemo(() => (data ? mineOf(data).filter((t) => !isDone(t, data)) : []), [data]);
  const groups = useMemo(() => dueGroups(open, today), [open, today]);
  useListMotion(scroll, groups.flatMap((g) => [`sec:${g.key}`, ...g.items.map((t) => t.id)]));

  useLayoutEffect(() => {
    const to = focusNext.current;
    if (!to) return;
    const at = to === "undo" ? undoLine.current?.querySelector("button") : scroll.current?.querySelector<HTMLElement>(`[data-flip-key="${CSS.escape(to)}"] input`);
    if (!at) return;
    focusNext.current = null;
    at.focus({ preventScroll: true });
  });

  /** What the next one of a task that repeats is made with (repeatNext.ts). */
  const nextCtx = async (t: Task, d: BoardData): Promise<NextCtx> => ({ data: d, milestones: t.milestoneId ? await api.milestones().catch(() => []) : [], meId: PERSONAL_ME.id, today });
  const finish = async (t: Task) => {
    const done = data && boardDoneColumn(data.board);
    const step = data && done ? planUndo(data.tasks, data.board.columns, t.id, done, undefined, Date.now()) : null;
    if (!data || !step || ticked.includes(t.id)) return;
    setTicked((l) => [...l, t.id]);
    try {
      const moved = await api.moveTask(t.id, { column: step.toColumn });
      const next = readMark(moved.notes) ? await makeNext(api, moved, await nextCtx(moved, data)) : null;
      await load();
      if (!live.current) return;
      if (next?.kind === "failed") mini.ui.toastError(`The next one was not made. ${next.text}`);
      focusNext.current = "undo";
      setLast(next?.kind === "next" ? { ...step, next: `Next one is due ${dayWords(next.due, today)}` } : step);
      setSaid("");
    } catch (e) { if (live.current) { mini.ui.toastError(explain(e)); void load(); } }
    finally { if (live.current) setTicked((l) => l.filter((id) => id !== t.id)); }
  };
  const undo = async (step: UndoMove) => {
    try {
      const moved = await api.moveTask(step.id, { column: step.fromColumn, index: step.fromIndex, force: true });
      const back = data && readMark(moved.notes) ? await takeBack(api, moved, await nextCtx(moved, data)) : null;
      await load();
      if (!live.current) return;
      focusNext.current = step.id;
      setLast(null);
      setSaid(`${step.title} is open again.${back?.kind === "back" ? " The next one was taken away." : back?.kind === "stays" ? ` ${back.text}` : ""}`);
      if (back?.kind === "stays") mini.ui.toast(back.text);
    } catch (e) { if (live.current) mini.ui.toastError(explain(e)); }
  };
  const add = async () => {
    const title = text.trim(), to = userAddress(PERSONAL_ME.id);
    if (!title || !to || adding.current) return;
    adding.current = true;
    try {
      await api.createTask({ title, assignee: to });
      if (!live.current) return;
      setText((now) => (now.trim() === title ? "" : now));
      setLast(null);
      setSaid(hereName ? `${title} was added in ${hereName}.` : `${title} was added.`);
      await load();
    } catch (e) { if (live.current) mini.ui.toastError(explain(e)); }
    finally { adding.current = false; }
  };

  const count = everywhere ? countEverywhere(every) : open.length;
  return (
    <div class="tb mini-root panel">
      <div class="panel-head">
        {inShell() ? <h1 class="sr-only">My tasks</h1> : <span class="panel-title">My tasks</span>}
        {count > 0 && <span class="tb-head-count muted num">{count} open</span>}
        <WhereChoice every={every} />
        <span class="grow" />
        {everywhere && <IconButton icon="refresh" label="Refresh my tasks" onClick={() => { void load(); every.refresh(); }} />}
        <IconButton icon="kanban" label="Open the board" onClick={() => mini.ui.openView({ view: "main" })} />
      </div>
      {data && (
        <div class="panel-add">
          <input class="inp" aria-label={addWords} placeholder={addWords} value={text} maxLength={200}
            onInput={(e) => setText(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.isComposing || e.keyCode === 229 || e.repeat) return;
              e.preventDefault();
              void add();
            }} />
        </div>
      )}
      <span class="sr-only" role="status">{said}</span>
      {last && !everywhere && <p ref={undoLine} class="panel-undo muted"><span class="ell" role="status">Done: {last.title}{last.next && `. ${last.next}`}</span> <LinkButton onClick={() => void undo(last)}>Undo</LinkButton></p>}
      <WhereNote every={every} />
      {everywhere ? <EverywhereList every={every} ctx={ctx} today={today} /> : <div ref={scroll} class="panel-scroll">
        {error && <div class="tb-pad"><ErrorNote error={data ? `${error} Showing your tasks as they were last read.` : error} /><Button size="sm" icon="refresh" onClick={() => void load()}>Try again</Button></div>}
        {!data && !error && <div class="panel-skel" aria-busy="true"><span class="sr-only" role="status">Loading your tasks</span>{[0, 1, 2].map((i) => <Skeleton key={i} width={i % 2 ? "70%" : "85%"} height={11} />)}</div>}
        {data && open.length === 0 && <Empty icon="check" title="Nothing open" sub="Add a task above when one comes up. It goes on your personal board, kept on this device."
          action={<div class="tb-pointer"><Button icon="kanban" onClick={() => mini.ui.openView({ view: "main" })}>Open personal board</Button><Button kind="ghost" icon="org" onClick={onOrganisation}>Connect an organisation</Button></div>} />}
        {data && groups.map((g) => (
          <div key={g.key}>
            <div class="sec" data-flip-key={`sec:${g.key}`}>{g.label}<Badge>{g.items.length}</Badge></div>
            {g.items.map((t) => {
              const due = dueInfo(t.due, today), column = data.board.columns.find((c) => c.id === t.column)?.name;
              return (
                <div key={t.id} class="mine-row" data-flip-key={t.id}>
                  <Checkbox checked={ticked.includes(t.id)} disabled={ticked.includes(t.id)} onChange={() => void finish(t)} label={<span class="sr-only">Finish {t.title}</span>} />
                  <button type="button" class="mine" onClick={() => mini.ui.openView({ view: "main", params: { task: t.id } })}>
                    <span class="mine-main">
                      <span class="mine-title" title={t.title}>{t.title}</span>
                      <span class="mine-meta"><span class="ell">{column}</span>{due && <><span class="mine-sep"> · </span><span class={`due ${due.tone}`}>{due.label}</span></>}<RepeatBadge task={t} /></span>
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>}
    </div>
  );
}
