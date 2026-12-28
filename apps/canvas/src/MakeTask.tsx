// Make a task from a sticky, a shape with words or a frame (boardTasks.ts): the small dialog, and everything the board needs for it
// in one hook, `useBoardTasks`: the shared room of links, where their tasks stand, the marks (TaskMark.tsx), the menu row and the
// two commands. It is there only on a team's own board where the Board app is installed; anywhere else nothing shows and nothing
// is read. The frames and shapes that were added to a task from here (linkedTasks.ts) have the same marks. Someone who may only view the board sees the marks and can open the tasks, and is not offered to make one.
import type { RefObject } from "preact";
import { useEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { mini, type CollabRoom, type MiniCollab } from "@mini/sdk";
import { Button, Dialog, ErrorNote, Field, LinkButton, Select, TextArea, useCollabRoom } from "@mini/kit";
import type { ContextRow } from "./BoardContextMenu";
import type { CanvasRoom } from "./collab";
import { commands, type CommandContext } from "./commands";
import { KIND_NAME } from "./kinds";
import type { ThreadView } from "./feedback";
import type { Doc, Rect, ShapeId } from "./model";
import { besideBoard } from "./teamBoards";
import type { Viewport } from "./tools";
import {
  boardNow, canBeTask, CREATE_TASK, isThreadLink, linkProblem, LIST_MAX, LIST_TASKS, READ_MS, readBoard, threadWords, linksOf, LIST_PEOPLE, madeFrom, makeShapeTask, MAKING_MS, NOTES_MAX, openTask, standing, taskPlace, TASKS_ROOM, taskWords, TITLE_MAX, useBoardReads,
  type LinkRoom, type LinkValue, type NewTask, type Outcome, type ShapeTask, type Standing, type TaskPlace,
} from "./boardTasks";
import { boardsHere } from "./sessionBoards";
import { thingOf } from "./things";
import { useLinkedTasks, withLinked } from "./linkedTasks";
import { shownTasks, TaskMarks } from "./TaskMark";
import { movesOf, moveTask, notMoved, unsure } from "./taskMove";
import "./taskMark.css";

export interface TaskPerson { id: string; name: string; email?: string }
export interface TaskFields { title: string; notes: string; who: string; due: string }

export function readPeople(answer: unknown): TaskPerson[] | null {
  const list = (answer as { people?: unknown } | null)?.people;
  if (!Array.isArray(list)) return null;
  return list.flatMap((p: { id?: unknown; name?: unknown; email?: unknown } | null) => (p && typeof p.id === "string" && p.id && typeof p.name === "string" && p.name.trim()
    ? [{ id: p.id, name: p.name.trim(), ...(typeof p.email === "string" && p.email ? { email: p.email } : {}) }] : []));
}
/** Me first, then the others by name. Two people of one name are told apart by their address. */
export function whoOptions(people: readonly TaskPerson[], me: string): { value: string; label: string }[] {
  const twice = (n: string) => people.filter((p) => p.name === n).length > 1;
  const label = (p: TaskPerson) => `${p.name}${p.id === me ? " (you)" : ""}${twice(p.name) && p.email ? `, ${p.email}` : ""}`;
  return [{ value: "", label: "Nobody yet" }, ...[...people].sort((a, b) => Number(b.id === me) - Number(a.id === me) || a.name.localeCompare(b.name)).map((p) => ({ value: p.id, label: label(p) }))];
}

export interface MakeTaskProps {
  /** What it is made from: "sticky note", "frame". */
  from: string;
  start: TaskFields;
  /** Where the task goes, as a person calls it. */
  where: string;
  me: string;
  people(): Promise<TaskPerson[]>;
  /** What became of the shape while this was open: a task of somebody else's, or nothing left to make one from. */
  taken: ShapeTask | undefined; gone: boolean;
  create(fields: TaskFields): Promise<Outcome>;
  open(task: string): void;
  onClose(): void;
}

export function MakeTaskDialog(p: MakeTaskProps) {
  const [fields, setFields] = useState(p.start);
  const [people, setPeople] = useState<TaskPerson[] | "loading" | "failed">("loading");
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const making = useRef(false), alive = useRef(true), turn = useRef(0);
  const set = (patch: Partial<TaskFields>) => setFields((f) => ({ ...f, ...patch }));
  const load = () => {
    const mine = ++turn.current;
    setPeople("loading");
    p.people().then((list) => { if (alive.current && mine === turn.current) setPeople(list); }, () => { if (alive.current && mine === turn.current) setPeople("failed"); });
  };
  useEffect(() => { alive.current = true; load(); return () => { alive.current = false; }; }, []);

  const taken = busy ? undefined : p.taken, title = fields.title.trim(), list = Array.isArray(people) ? people : [];
  const who = list.find((x) => x.id === fields.who);
  const create = async () => {
    if (making.current || !title || taken || p.gone) return;
    making.current = true;
    setBusy(true); setProblem(null);
    const out = await p.create(fields);
    making.current = false;
    if (!alive.current) return;
    setBusy(false);
    if (out.is === "refused") setProblem(out.why);
    else if (out.is === "gone") setProblem("This board is no longer open, so no task was made.");
  };
  return (
    <Dialog title="Make a task" sub={`From this ${p.from}. It goes on the Board in ${p.where}.`} width={440} onClose={p.onClose} footer={
      taken?.state === "made"
        ? <><Button onClick={p.onClose}>Close</Button><Button kind="primary" onClick={() => { p.onClose(); p.open(taken.task); }}>Open its task</Button></>
        : <><Button onClick={p.onClose}>{busy ? "Close" : "Cancel"}</Button><Button kind="primary" busy={busy} disabled={busy || !title || !!taken || p.gone} onClick={() => void create()}>{busy ? "Creating…" : "Create task"}</Button></>
    }>
      <form class="task-form" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <Field label="What needs doing" value={fields.title} onInput={(v) => set({ title: v.slice(0, TITLE_MAX) })} disabled={busy} autoFocus onEnter={() => void create()} required />
        <div>
          <Select label="Who (optional)" value={fields.who} disabled={busy || !Array.isArray(people)} options={people === "loading" ? [{ value: "", label: "Finding the people here…" }] : whoOptions(list, p.me)} onChange={(v) => set({ who: v })} />
          {people === "failed" && <p role="status">The people here could not be read. You can still make the task, for nobody yet. <LinkButton size="inline" onClick={load}>Try again</LinkButton></p>}
        </div>
        <div>
          <Field label="When (optional)" type="date" value={fields.due} disabled={busy} onInput={(v) => set({ due: v })} />
          {/* An empty date field shows today's date in grey in some browsers, which reads as one that was chosen. */}
          {!fields.due && <p>No date yet.</p>}
        </div>
        <details class="set-disc" open={!!p.start.notes}>
          <summary>Notes</summary>
          <TextArea ariaLabel="Notes" rows={3} value={fields.notes} maxLength={NOTES_MAX} disabled={busy} onInput={(v) => set({ notes: v })} />
        </details>
        <p data-tells>Everyone in {p.where} can see it on the Board.{who && who.id !== p.me ? ` ${who.name} will be told it is theirs.` : ""}</p>
        {taken && <p role="status">{taken.state === "made" ? `${taken.mine ? "You" : taken.name} already made a task from this ${p.from}.` : `${taken.mine ? "You are" : `${taken.name} is`} making a task from this ${p.from} right now.`}</p>}
        {p.gone && !taken && <p role="status">This {p.from} is no longer on the board, so a task cannot be linked to it. Copy the words you want to keep.</p>}
        <ErrorNote error={problem} />
      </form>
    </Dialog>
  );
}

type TaskRoom = CollabRoom<LinkValue, never>;
/** The team board's room of links, while there is one to open. A board without it is a board without marks. */
function useTaskRoom(collab: MiniCollab | undefined, canvas: CanvasRoom | null): TaskRoom | null {
  const [state, setState] = useState<{ canvas: CanvasRoom; room: TaskRoom } | null>(null);
  useEffect(() => {
    if (!collab || !canvas) return;
    let live = true, opened: TaskRoom | null = null;
    collab.room<LinkValue, never>(besideBoard(TASKS_ROOM, canvas.name), { validate: linkProblem, presenceMs: 0, notifySetConfirmation: true }).then((r) => {
      if (live && r.scope.key === canvas.scope.key) { opened = r; setState({ canvas, room: r }); } else r.close();
    }, () => { /* the board works without its links */ });
    return () => { live = false; opened?.close(); };
  }, [collab, canvas]);
  return state?.canvas === canvas ? state.room : null;
}

/** Shorter than the time a shape stays taken, so a task that waits for an approval is given up before someone else may start. */
const CREATE_MS = MAKING_MS - 30_000;

export interface BoardTasks {
  /** The row of the shape's menu: make its task, or open the one it has. Null when neither applies. */
  row: ContextRow | null;
  /** The shapes that show a mark, for what else stands under them (PlanTime.tsx). */
  marked: ReadonlySet<ShapeId>;
  /** Which shape became which task, for the list of what came of the board (useOutcomes.tsx). */
  links: ReadonlyMap<ShapeId, ShapeTask>; place: TaskPlace | undefined;
  /** The links are still being read. */
  reading: boolean;
  /** Makes one task without the dialog, for the list of what came of the board; null for someone who may not. */
  makeOne: ((shape: ShapeId, input: NewTask, back: boolean) => Promise<Outcome>) | null;
  /** Look at the Board again: something here changed a task. */
  again(): void;
  marks: preact.ComponentChild;
  dialog: preact.ComponentChild;
  /** The tasks made from comments (FeedbackPanel.tsx); null where a comment cannot become one. */
  threads: ThreadTasks | null;
  /** The one step on that the task of this frame can take, for a single press; null when it has none, or several tasks. */
  step(shape: ShapeId): Promise<{ sub: string; open: { label: string; act(): void } } | null>;
}
export interface ThreadTasks {
  /** The comment's task: being made by somebody, or where it stands. */
  of(id: string): { is: "making"; name: string } | { is: "made"; standing: Standing; open(): void } | null;
  /** Opens the dialog; null for someone who may not make one. */
  make: ((v: ThreadView) => void) | null;
}

export function useBoardTasks(o: {
  collab: MiniCollab | undefined;
  /** The team's own board; null on any other, and while it opens. */
  room: CanvasRoom | null;
  doc: Doc; selection: readonly ShapeId[]; readOnly: boolean;
  layer: RefObject<HTMLDivElement>; stage: RefObject<HTMLElement>; vp: Viewport;
  bounds(id: ShapeId): Rect | undefined; place(): void;
  say(text: string, ok: boolean): void;
  /** The comments of the board, and what a frame is called. */
  threads?: readonly ThreadView[]; frameName?(id: ShapeId): string;
  /** The notice with Undo. */
  moved?(text: string, undo: () => void): void;
}): BoardTasks {
  const { room: canvas, doc, selection } = o;
  const scope = canvas?.scope, place = useMemo(() => taskPlace(scope), [scope?.key, scope?.account]);
  const [seen, setSeen] = useState<readonly string[]>([]);
  const reads = useBoardReads(place, seen);
  const linked = useLinkedTasks(place, canvas?.name);
  const room = useTaskRoom(o.collab, reads.installed && place ? canvas : null);
  const state = useCollabRoom<LinkValue, never>(room);
  const entries = room && state.room === room ? state.entries : [], ready = !!room && state.room === room && (state.status === "live" || state.status === "offline");
  const me = scope?.self?.id ?? "me", [tick, redraw] = useReducer((n: number) => n + 1, 0);
  const links = useMemo(() => linksOf(entries, me, Date.now()), [entries, me, tick]);
  const threadOf = (id: string): ThreadView | undefined => (isThreadLink(id) ? o.threads?.find((v) => v.id === id) : undefined);
  // Only what is still on the board is asked about.
  const wanted = useMemo(() => [...links.values()].flatMap((l) => (l.state === "made" && (doc.has(l.shape) || threadOf(l.shape)) ? [l.task] : [])), [links, doc, o.threads]);
  useEffect(() => { setSeen(wanted); }, [wanted.join(" ")]);
  // A shape someone took and never finished is offered again when its time is up.
  const next = Math.min(...entries.filter((e) => e.value.state === "making" && Date.now() - e.at < MAKING_MS).map((e) => e.at + MAKING_MS));
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => redraw(undefined as never), Math.min(Math.max(next - Date.now(), 0), MAKING_MS) + 1000);
    return () => clearTimeout(timer);
  }, [next]);

  /** The task a shape has now: none when the Board says for certain that it was deleted. */
  const taskOf = (id: ShapeId | undefined): ShapeTask | undefined => {
    const l = id === undefined ? undefined : links.get(id);
    return l?.state === "made" && standing(reads.read, l.task).is === "gone" ? undefined : l;
  };
  const here = useRef({ canvas, room });
  here.current = { canvas, room };
  const open = (task: string) => { const why = place && openTask(place, task); if (why) o.say(why, false); };

  // The dialog is about one shape of one board. What was typed is kept when it is closed while the task is being made, so a
  // refusal that comes after that loses nothing.
  const [asking, setAsking] = useState<{ shape: ShapeId; from: string; start: TaskFields; canvas: CanvasRoom } | null>(null);
  const kept = useRef(new Map<ShapeId, TaskFields>()), shown = useRef(asking);
  shown.current = asking;
  const from = (id: ShapeId) => { if (isThreadLink(id)) return "comment"; const s = doc.get(id); return (s && s.kind in KIND_NAME ? KIND_NAME[s.kind as keyof typeof KIND_NAME] : "shape").toLowerCase(); };
  const make = (id: ShapeId) => { if (canvas) setAsking({ shape: id, from: from(id), canvas, start: kept.current.get(id) ?? { ...taskWords(doc.get(id)), who: "", due: "" } }); };
  const makeOf = (v: ThreadView) => {
    const id = v.id as string as ShapeId;
    if (canvas) setAsking({ shape: id, from: "comment", canvas, start: kept.current.get(id) ?? { ...threadWords(v.value.text, v.value.author?.name.trim() || "a teammate", o.frameName?.(v.value.frame) ?? "a frame"), who: "", due: "" } });
  };
  /** Where the task of a comment leads back to: what it is pinned to, or its frame. Nowhere once that is gone. */
  const backOf = (id: ShapeId): ShapeId | null => { const v = threadOf(id); return !v ? id : v.value.shape && doc.has(v.value.shape) ? v.value.shape : v.orphan ? null : v.value.frame; };
  /** `back`: it is a shape, and the task leads back to it. An idea of a workshop (voteLeads.ts) is none. */
  const makeOne = async (shape: ShapeId, input: NewTask, back: boolean, goes = backOf(shape)): Promise<Outcome> => (!room || !place ? { is: "gone" } : makeShapeTask({
    room: room as LinkRoom, shape, name: scope?.self?.name ?? "", input,
    read: () => boardNow(place),
    // Named here, so a switch of project in between cannot send the task to another board.
    create: (task) => mini.call(CREATE_TASK, back && goes ? { ...task, work: madeFrom(scope && boardsHere(scope).name, goes, canvas?.name) } : task, { context: { ...place }, timeoutMs: CREATE_MS }),
    current: () => here.current.canvas === canvas && here.current.room === room,
  }));
  const create = async (fields: TaskFields): Promise<Outcome> => {
    if (!asking || !room || !place) return { is: "gone" };
    const { shape } = asking;
    const input: NewTask = { title: fields.title, ...(fields.notes.trim() ? { notes: fields.notes.trim() } : {}), ...(fields.who ? { assignee: `user:${fields.who}` } : {}), ...(fields.due ? { due: fields.due } : {}) };
    kept.current.set(shape, fields);
    const out = await makeOne(shape, input, true);
    const still = shown.current === asking;
    if (out.is === "made") {
      kept.current.delete(shape);
      if (still) setAsking(null);
      o.say(out.found ? `That task was already on the Board. This ${isThreadLink(shape) ? "comment" : "shape"} shows it now.` : "Task added to the Board.", true);
    } else if (!still && out.is !== "gone") o.say(out.is === "taken" ? "No task was made: someone else made one from it first." : out.why, false);
    return out;
  };

  const only = selection.length === 1 ? selection[0] : undefined, has = ready ? taskOf(only) : undefined;
  const canMake = ready && !o.readOnly && !state.readOnly && only !== undefined && canBeTask(doc.get(only));
  const row: ContextRow | null = has?.state === "made" ? { label: "Open its task", icon: "kanban", run: () => open(has.task) }
    : canMake && only !== undefined ? { label: "Make a task", icon: "kanban", run: () => make(only) } : null;
  const act = useRef(row);
  act.current = row;
  useEffect(() => {
    const on = (label: string) => (ctx: CommandContext) => !ctx.presenting && ctx.selection.length === 1 && act.current?.label === label;
    const undo = [
      commands.register({ id: "task.make", label: "Make a task", keywords: ["board", "to do", "assign", "action item", "follow up"], enabled: on("Make a task"), run: () => act.current?.run() }),
      commands.register({ id: "task.open", label: "Open its task", keywords: ["board", "to do", "go to task"], enabled: on("Open its task"), run: () => act.current?.run() }),
    ];
    return () => { for (const u of undo) u(); };
  }, []);

  // Marks that are there when the board opens do not move: they wait for the first look at the Board, and arrive only after it.
  const looked = useRef<TaskRoom | null>(null);
  if (ready && doc.size > 0 && wanted.every(reads.tried)) looked.current = room;
  const mayShow = (id: ShapeId) => doc.has(id) && !thingOf(doc.get(id), false);
  const made = ready && looked.current === room ? shownTasks(links, mayShow, (task) => (reads.tried(task) ? standing(reads.read, task) : undefined)) : null;
  // What was put on a task that was there already has the same mark (linkedTasks.ts).
  const tasks = withLinked(made, linked, mayShow);
  const mayWrite = ready && !o.readOnly && !state.readOnly;
  const threads: ThreadTasks | null = !ready || !o.threads ? null : {
    of(id) {
      const l = taskOf(id as ShapeId);
      return !l ? null : l.state === "making" ? { is: "making", name: l.mine ? "You" : l.name } : { is: "made", standing: standing(reads.read, l.task), open: () => open(l.task) };
    },
    make: mayWrite ? makeOf : null,
  };
  const step: BoardTasks["step"] = async (shape) => {
    const ids = [...new Set((tasks ?? []).filter((t) => t.shape === shape).map((t) => t.task))];
    if (!place || !mayWrite || !ids.length) return null;
    const answer = await mini.call<unknown>(LIST_TASKS, { limit: LIST_MAX }, { context: { ...place }, timeoutMs: READ_MS }), read = readBoard(answer);
    const steps = ids.flatMap((id) => {
      const task = read?.tasks.get(id), moves = task && !task.done ? movesOf(answer, id) : null, n = moves ? moves.columns.findIndex((c) => c.id === moves.at) : -1, next = moves?.columns[n + 1];
      return task && moves && n >= 0 && next ? [{ id, title: task.title, column: task.column, at: moves.at, next }] : [];
    });
    const [one] = steps;
    if (!one || steps.length > 1) return null;
    const move = async (to: { id: string; name: string }, from: { id: string; name: string }, back: boolean): Promise<void> => {
      try { await moveTask(one.id, to.id, from.id, place); }
      catch (e) { o.say(notMoved(e), false); if (unsure(e)) reads.again(); return; }
      reads.again();
      if (back) o.say(`Moved back to ${to.name}.`, true);
      else o.moved?.(`“${one.title}” moved to ${to.name}`, () => { void move(from, to, true); });
    };
    return {
      sub: `Its task “${one.title}” is in ${one.column}.`,
      // A team may let only a person on the Board finish a task: then the press opens it there.
      open: one.next.there ? { label: "Open its task", act: () => open(one.id) } : { label: `Move it to ${one.next.name}`, act: () => { void move(one.next, { id: one.at, name: one.column }, false); } },
    };
  };
  const askingHere = asking && asking.canvas === canvas ? asking : null;
  return {
    marked: new Set((tasks ?? []).map((t) => t.shape)),
    row, threads, step, links, place, reading: reads.installed && !!place && !ready, makeOne: ready && !o.readOnly && !state.readOnly ? makeOne : null, again: reads.again,
    marks: <TaskMarks tasks={tasks} layer={o.layer} place={o.place} stage={o.stage} vp={o.vp} bounds={o.bounds} open={(t) => open(t.task)} />,
    dialog: askingHere && place && <MakeTaskDialog key={askingHere.shape} from={askingHere.from} start={askingHere.start} me={me}
      where={scope?.label.project ?? scope?.label.workspace ?? "this workspace"} taken={taskOf(askingHere.shape)} gone={isThreadLink(askingHere.shape) ? !threadOf(askingHere.shape) : !doc.has(askingHere.shape)}
      people={async () => { const list = readPeople(await mini.call<unknown>(LIST_PEOPLE, {}, { context: { ...place }, timeoutMs: 15_000 })); if (!list) throw new Error("No list of people."); return list; }}
      create={create} open={open} onClose={() => { setAsking(null); }} />,
  };
}
