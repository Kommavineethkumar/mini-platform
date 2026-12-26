// Keeps a board's automatic steps (autoStep.ts) in their room and runs them. A change this window made is noticed once the board has
// confirmed it, and the steps it starts run here and nowhere else. A step's own changes go out marked, so they start nothing. For a
// date, the windows that are open ask the room for the same claim, and the one that gets it does the work.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { useCollabRoom } from "@mini/kit";
import { mini, type CollabRoom } from "@mini/sdk";
import { bare, type BoardData, type Ctx, type Task } from "./core";
import type { BoardApi, TaskPatch } from "./portal";
import { atOnce } from "./roomNow";
import { failure, whyNot, type Change } from "./severalTasks";
import { backOf, changesOf, patchFor, type CellSet } from "./tableCells";
import { useDayTurn } from "./DueStrip";
import { useTakeBack } from "./useTakeBack";
import type { TakeBack } from "./useSavedViews";
import { MAX_STEPS, STEPS_ROOM, bodyOf, claimId, didWords, doingOf, dueNow, entryProblem, factsOf, missing, ranId, readRan, readSteps, stale, starts, stepId, stepWords, type By, type Entry, type Facts, type Happened, type Ran, type RanEntry, type Step, type StepBody, type StepEntry } from "./autoStep";

type Room = CollabRoom<Entry, never>;
export const STEPS_OFFLINE = "You are offline. Automatic steps can be changed when you are back online.";
export const STEPS_FULL = `There are ${MAX_STEPS} automatic steps here, as many as Board keeps. Delete one first.`;
export const STEP_GONE = "That step is not here any more.";
export const STEP_CHANGED = "Somebody changed this step meanwhile, so yours was not saved over it. Open it again.";
export const STEPS_FAILED = "The step was not changed. Check your connection and try again.";
/** The most tasks changed at once that steps follow: beyond it, somebody brings in a whole list. */
export const MOST_AT_ONCE = 25;
const WAIT_MS = 100, WAITS = 50, SWEEP_MS = 1_200;

/** What of a change says it is the same one, whoever sends it on. */
const markOf = (id: string, p: TaskPatch): string => JSON.stringify([id, p.column ?? null, p.due ?? null, p.labels ?? null, p.assignee ?? null, p.fields ?? null]);
/** Changes a step made that the board has not answered yet. */
export type Marks = Set<string>;

/** The board's own calls, saying what this person changed once it is saved. `known` is the task as the board had it. Never holds up or fails the change. */
export function noticing(api: BoardApi, known: (id: string) => Task | undefined, marks: Marks, tell: (h: Happened) => void): BoardApi {
  const say = (make: () => Happened | null) => { try { const h = make(); if (h) tell(h); } catch { /* the change is saved */ } };
  /** Only what was sent is this person's: the rest of the answer may be a teammate's. */
  const seen = (now: Task, before: Task, p: TaskPatch): Task => ({ ...now, ...(p.column !== undefined ? { column: before.column } : {}), ...(p.due !== undefined ? { due: before.due } : {}), ...(p.labels !== undefined ? { labels: before.labels } : {}), ...(p.assignee !== undefined ? { assignee: before.assignee, assigneeLabel: before.assigneeLabel } : {}) });
  return {
    ...api,
    createTask: async (...a) => { const task = await api.createTask(...a); say(() => (task?.id ? { task, was: null } : null)); return task; },
    updateTask: async (id, patch) => {
      const was = known(id), before = was && { ...was, ...patch.base } as Task, mark = markOf(id, patch), task = await api.updateTask(id, patch);
      if (!marks.delete(mark)) say(() => (before && task?.id === id ? { task, was: seen(task, before, patch) } : null));
      return task;
    },
    moveTask: async (id, to, index) => {
      const before = known(id), task = await api.moveTask(id, to, index);
      say(() => (before && task?.id === id ? { task, was: { ...task, column: before.column } } : null));
      return task;
    },
  };
}

export interface StepsPorts {
  board: () => BoardData | null;
  /** The board read again from its source, or null when it could not be. */
  read: () => Promise<BoardData | null>;
  /** No other change of that task is on its way. */
  free: (id: string) => boolean;
  /** Saves everything but the column, and a move. Each throws when it was not saved or not confirmed. */
  save: (t: Task, set: CellSet) => Promise<Task>;
  move: (t: Task, change: Change, index?: number) => Promise<Task>;
  comment: (id: string, body: string) => Promise<unknown>;
  offline: () => boolean;
  onEnd: (changed: boolean, failed: boolean, milestones: boolean) => void;
  say: (words: string) => void;
}
export interface AutoSteps {
  steps: readonly Step[]; ran: readonly Ran[];
  /** The room was read: before that nobody is told that there are none. */
  known: boolean; offline: boolean; mayWrite: boolean;
  /** What somebody just changed. */
  happened: (h: Happened) => void;
  /** An undo puts a task back: that starts nothing. */
  hush: (id: string) => void;
  add: (body: StepBody, on?: boolean) => Promise<Step | null>;
  update: (was: Step, part: Partial<StepBody & { on: boolean }>) => Promise<TakeBack | null>;
  remove: (s: Step) => Promise<TakeBack | null>;
  /** Does it now for these tasks, because the person asked. */
  runFor: (s: Step, tasks: readonly Task[]) => Promise<void>;
  putBack: (r: Ran) => Promise<boolean>;
  /** Steps that run right now. */
  running: number;
}

/** Why a change was not made, in words. */
class No { constructor(readonly why: string) {} }
const codeOf = (e: unknown): unknown => (e as { collabCode?: unknown } | null)?.collabCode;
/** A new entry, now or not at all: one that could not be sent does not wait here to turn up later. Throws when somebody was first. */
async function create(r: Room, id: string, value: Entry): Promise<void> {
  if (!(await r.update(id, value, { ifSeq: 0 })).pending || r.scope.kind === "personal") return;
  await r.remove(id).catch(() => {});
  throw Object.assign(new Error("Not sent."), { collabCode: "collab_offline" });
}
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** The part of what a step did that is still so, with what puts it back. */
export function stillSo(t: Task, set: CellSet, back: CellSet): CellSet | null {
  const out: CellSet = {};
  for (const k of ["column", "due", "labels", "assignee"] as const) {
    if (set[k] === undefined || back[k] === undefined || changesOf(t, { [k]: set[k] })) continue;
    Object.assign(out, { [k]: back[k] }, k === "assignee" ? { assigneeLabel: back.assigneeLabel ?? null } : {});
  }
  for (const [id, v] of Object.entries(set.fields ?? {})) if (!changesOf(t, { fields: { [id]: v } })) out.fields = { ...out.fields, [id]: back.fields?.[id] ?? null };
  return changesOf(t, out);
}

export function useAutoSteps(o: { on: boolean; ctx: Ctx; personal: boolean; canWrite: boolean; me: By | null; today: string; doneColumn: string | undefined; tasks: Task[]; marks: Marks; ports: StepsPorts }): AutoSteps {
  const { on, ctx, personal, canWrite } = o;
  const [room, setRoom] = useState<Room | null>(null), [running, setRunning] = useState(0);
  const now = useRef(o), live = useRef(room);
  now.current = o; live.current = room;
  useEffect(() => {
    const collab = mini.collab;
    if (!on || !collab) return;
    let turn = 0, mine: Room | null = null;
    const leave = () => { mine?.close(); mine = null; setRoom(null); };
    const open = async () => {
      const at = ++turn;
      try {
        const r = await collab.room<Entry, never>(STEPS_ROOM, { presenceMs: 0, validate: entryProblem }), { scope } = r;
        // Opened for another place than the board on screen: neither read nor run.
        const here = personal ? scope.kind === "personal" : scope.kind !== "personal" && bare(scope.workspaceId) === bare(ctx.workspace) && bare(scope.projectId ?? "") === bare(ctx.project ?? "");
        if (at !== turn || !here) { r.close(); return; }
        mine = r;
        setRoom(r);
      } catch { /* the board works without its steps */ }
    };
    const off = collab.onScope(() => { leave(); void open(); });
    void open();
    return () => { turn++; off(); leave(); };
  }, [on, personal, ctx.account, ctx.workspace, ctx.project]);

  const rs = useCollabRoom<Entry, never>(room), known = !!room && (rs.status === "live" || rs.status === "offline");
  const steps = useMemo(() => (known ? readSteps(rs.entries) : []), [known, rs.entries]), ran = useMemo(() => (known ? readRan(rs.entries) : []), [known, rs.entries]);
  const dated = steps.some((s) => s.on && (s.when.k === "soon" || s.when.k === "over"));
  useDayTurn(dated && canWrite);
  const takeBack = useTakeBack();
  const acts = useRef<Omit<AutoSteps, "steps" | "ran" | "known" | "offline" | "mayWrite" | "running"> & { sweep: () => Promise<void> }>();
  acts.current ??= (() => {
    const quiet = new Map<string, number>(), tried = new Set<string>();
    let queue: Promise<unknown> = Promise.resolve(), waiting = 0, told = false;
    const facts = (): Facts | null => { const b = now.current.ports.board(); return b && factsOf(b, now.current.today, now.current.doneColumn); };
    const writer = (r: Room | null): r is Room => !!r && !r.readOnly && r.status === "live";
    /** Puts an entry in now or not at all. False: it is there already, or it could not be sent. */
    const put = async (r: Room, id: string, value: Entry): Promise<boolean> => { try { await create(r, id, value); return true; } catch { return false; } };

    /** One change of the list on what the room holds this moment; null, with the reason said, when it was not made. */
    const change = async <T extends true | object>(what: (r: Room) => Promise<T | No>): Promise<T | null> => {
      const r = live.current;
      if (!writer(r)) { mini.ui.toastError(STEPS_OFFLINE); return null; }
      try {
        const out = await what(r);
        if (!(out instanceof No)) return out;
        mini.ui.toastError(out.why);
      } catch (e) { const code = codeOf(e); mini.ui.toastError(code === "collab_conflict" ? STEP_CHANGED : code === "collab_offline" ? STEPS_OFFLINE : STEPS_FAILED); }
      return null;
    };
    const who = (r: Room): By => ({ id: (r.scope.self?.id ?? now.current.me?.id ?? "me").slice(0, 200), name: (r.scope.self?.name ?? now.current.me?.name ?? "").slice(0, 120) });
    const entryOf = ({ id: _, ...value }: Step): StepEntry => value;
    const over = (id: string, at: number, value: StepEntry) => change<Step>(async (r) => {
      const was = r.get(id);
      if (was?.value.t !== "step") return new No(STEP_GONE);
      if (was.value.at !== at) return new No(STEP_CHANGED);
      await atOnce(r, { op: "set", id, value, ifSeq: was.seq }, () => live.current === r);
      return { ...value, id };
    });
    const insert = (id: string, value: StepEntry) => change<Step>(async (r) => {
      if (readSteps(r.entries()).length >= MAX_STEPS) return new No(STEPS_FULL);
      await create(r, id, value);
      return { ...value, id };
    });

    const save = async (t: Task, set: CellSet, back: boolean, index?: number): Promise<{ made: CellSet; why: string[]; task: Task }> => {
      const { ports, marks } = now.current, board = ports.board(), { column, ...rest } = set, made: CellSet = {}, why: string[] = [];
      let task = t;
      if (!board?.can.write || ports.offline()) return { made, why: ["You were offline, so nothing was changed."], task };
      const marked = async <T,>(patch: TaskPatch, go: () => Promise<T>): Promise<T> => { const mark = markOf(t.id, patch); marks.add(mark); try { return await go(); } catch (e) { marks.delete(mark); throw e; } };
      try {
        if (Object.keys(rest).length) { task = await marked(sentOf(rest), () => ports.save(task, rest)); Object.assign(made, rest); }
        if (column !== undefined) {
          const move: Change = { kind: "move", to: column }, no = whyNot(task, task, move, board.board, back);
          if (no) { if (no !== "same") why.push(no); }
          else { task = await marked({ column }, () => ports.move(task, move, index)); made.column = column; }
        }
      } catch (e) { why.push(failure(t.title, e).text); }
      return { made, why, task };
    };
    /** One step on one task. `asked`: the person pressed for it, so it says when nothing was to do. */
    const runOne = async (s: Step, given: Task, r: Room): Promise<"done" | "nothing" | "not"> => {
      const { ports, me } = now.current;
      // The save that started it may still be landing on the board.
      for (let i = 0; i < WAITS && !(ports.free(given.id) && ports.board()?.tasks.some((t) => t.id === given.id)); i++) await wait(WAIT_MS);
      const f = facts(), seen = f?.tasks.find((t) => t.id === given.id);
      if (!f || !me || live.current !== r) return "not";
      const t = seen && seen.updatedAt >= given.updatedAt ? seen : seen ? { ...seen, ...given } : given, doer = me, doing = doingOf(s, t, f, doer);
      if (!Object.keys(doing.set).length && !doing.comments.length && !doing.not.length) return "nothing";
      const done = Object.keys(doing.set).length ? await save(t, doing.set, false) : { made: {}, why: [] as string[], task: t }, why = [...doing.not, ...done.why], did = didWords(done.made, t, f);
      for (const c of doing.comments) {
        if (c.self) { mini.ui.toast(`“${t.title}”: ${c.text}`); did.push(c.did); continue; }
        try { await ports.comment(t.id, c.text); did.push(c.did); } catch (e) { why.push(failure(t.title, e).text); }
      }
      const entry: RanEntry = { t: "ran", v: 1, step: s.id, says: stepWords(s).slice(0, 1_000), task: t.id, title: t.title.slice(0, 500), did: did.slice(0, 9).map((d) => d.slice(0, 300)), why: why.join(" ").slice(0, 1_000), end: did.length ? (why.length ? "part" : "done") : "not", set: done.made, back: backOf(t, done.made), by: who(r), at: Date.now() };
      const id = ranId();
      await put(r, id, entry);
      ports.onEnd(Object.keys(done.made).length > 0, done.why.length > 0, done.made.column !== undefined);
      const words = did.length ? `Automatic step: ${did.join(", ")}` : "";
      if (words) {
        ports.say(`${words}: ${t.title}`);
        if (Object.keys(done.made).length) takeBack(`${words}. “${t.title}”`, () => putBack({ ...entry, id }));
      }
      if (why.length) mini.ui.toastError(`An automatic step could not finish. ${why.join(" ")}`);
      return did.length ? "done" : "not";
    };
    const tidy = async (r: Room) => { for (const id of stale(r.entries(), now.current.today, now.current.ports.board()?.tasks ?? [])) await r.remove(id).catch(() => {}); };
    /** In turn, so two steps never change one task at the same time. */
    const inTurn = <T,>(go: (r: Room) => Promise<T>): Promise<T | undefined> => {
      waiting++; setRunning(waiting);
      const mine = queue.then(async () => { const r = live.current; return writer(r) ? go(r) : undefined; }).finally(() => { waiting--; setRunning(waiting); if (!waiting) { told = false; const r = live.current; if (writer(r)) void tidy(r); } });
      queue = mine.catch(() => {});
      return mine;
    };
    const putBack = async (r: Ran): Promise<boolean> => (await inTurn(async (to) => {
      const { ports } = now.current, board = await ports.read(), t = board?.tasks.find((x) => x.id === r.task);
      if (!board) { mini.ui.toastError("The board could not be read, so nothing was put back. Try again."); return false; }
      const back = t && stillSo(t, r.set, r.back);
      if (!t || !back) { mini.ui.toast(t ? "This task was changed since, so it stays as it is." : "This task is no longer on the board."); return false; }
      const { made, why } = await save(t, back, true);
      ports.onEnd(Object.keys(made).length > 0, why.length > 0, made.column !== undefined);
      if (why.length) mini.ui.toastError(why.join(" "));
      if (!Object.keys(made).length) return false;
      const kept = to.get(r.id);
      if (kept?.value.t === "ran") await atOnce(to, { op: "set", id: r.id, value: { ...kept.value, end: "back" }, ifSeq: kept.seq }, () => live.current === to).catch(() => {});
      ports.say(`Put back: ${t.title}`);
      return true;
    })) ?? false;

    return {
      happened: (h) => {
        const f = facts(), r = live.current, until = quiet.get(h.task.id);
        if (until !== undefined) { if (until > Date.now()) return; quiet.delete(h.task.id); }
        if (!f || !writer(r) || !now.current.canWrite) return;
        for (const s of readSteps(r.entries())) {
          if (!s.on || !starts(s, h, f) || missing(s, f).length) continue;
          if (waiting >= MOST_AT_ONCE) { if (!told) { told = true; mini.ui.toast(`Many tasks changed at once, so automatic steps ran for the first ${MOST_AT_ONCE} only.`); } return; }
          const day = h.task.due && s.when.k === "over" ? h.task.due : s.when.k === "soon" ? h.task.due : null;
          void inTurn(async (to) => { if (day && !(await put(to, claimId(s.id, h.task.id, day), { t: "claim", v: 1, day, at: Date.now() }))) return; await runOne(s, h.task, to); });
        }
      },
      hush: (id) => { quiet.set(id, Date.now() + 3_000); },
      sweep: async () => {
        const f = facts(), r = live.current;
        if (!f || !writer(r) || !now.current.canWrite || now.current.ports.offline()) return;
        for (const s of readSteps(r.entries())) {
          if (missing(s, f).length) continue;
          for (const { task } of dueNow(s, f)) {
            const day = task.due as string, id = claimId(s.id, task.id, day);
            if (waiting >= MOST_AT_ONCE) return;
            if (tried.has(id) || r.get(id)) continue;
            tried.add(id);
            void inTurn(async (to) => { if (await put(to, id, { t: "claim", v: 1, day, at: Date.now() })) await runOne(s, task, to); });
          }
        }
      },
      add: (body, on = true) => { const r = live.current, at = Date.now(); return insert(stepId(), { t: "step", v: 1, ...bodyOf(body), on, since: at, day: now.current.today, by: r ? who(r) : { id: "me", name: "" }, at }); },
      update: async (was, part) => {
        const r = live.current, at = Math.max(Date.now(), was.at + 1), next = { ...entryOf(was), ...part }, fresh = part.on === true || part.when !== undefined;
        if ("only" in part && !part.only) delete next.only;
        const done = await over(was.id, was.at, { ...next, by: r ? who(r) : was.by, at, ...(fresh ? { since: at, day: now.current.today } : {}) });
        return done && (async () => !!(await over(was.id, done.at, { ...entryOf(was), at: done.at + 1 })));
      },
      remove: (s) => change<TakeBack>(async (r) => {
        const was = r.get(s.id);
        if (was?.value.t !== "step") return new No(STEP_GONE);
        const kept = was.value;
        await atOnce(r, { op: "del", id: s.id, ifSeq: was.seq }, () => live.current === r);
        return async () => !!(await insert(s.id, kept));
      }),
      runFor: async (s, tasks) => {
        const ends = await Promise.all(tasks.slice(0, MOST_AT_ONCE).map((t) => inTurn((r) => runOne(s, t, r)))), done = ends.filter((e) => e === "done").length;
        mini.ui.toast(done ? `Done for ${done} ${done === 1 ? "task" : "tasks"}. History has the details.` : "Nothing was changed.");
      },
      putBack,
    };
  })();

  const mayWrite = canWrite && known && rs.status === "live" && !rs.readOnly;
  useEffect(() => {
    if (!mayWrite || !dated) return;
    const t = setTimeout(() => { void acts.current?.sweep(); }, SWEEP_MS);
    return () => clearTimeout(t);
  }, [mayWrite, dated, steps, o.tasks, o.today, running === 0]);
  return { steps, ran, known, offline: known && rs.status === "offline", mayWrite, running, ...acts.current };
}
/** What the board's save sends for these cells, as `markOf` reads it (tableCells.ts, patchFor). */
const sentOf = (set: CellSet): TaskPatch => patchFor(set) as TaskPatch;
