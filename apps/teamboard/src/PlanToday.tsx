// Plan today (Labs): the view over the board where a person decides what to do today. On one side their open tasks, what
// slipped first; on the other the ones they picked, in order, with how long each takes and whether that fits. What is picked
// stays on this device (useToday.tsx). The board itself changes only through its own saves: a new date (planDates.ts), or done.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { mini } from "@mini/sdk";
import { formatShortcut, Button, Disclosure, EmptyPanel, Field, Icon, IconButton, MenuItem, MenuSep, Popover, Segmented, NO_WORKING_DAYS, WORKING_HOURS, readWorkingDays, useFocusScope, useListMotion, actionsHere } from "@mini/kit";
import type { WorkingDays } from "@mini/kit";
import { namesById } from "./boardPeople";
import { assignedUserId, assigneeKind, assigneeName, explain, indexFromY } from "./core";
import type { Column, Person, Task } from "./core";
import { isTyping } from "./keys";
import { LOCKED, noteBeside, openTodo, todoTask } from "./noteTodos";
import type { NoteTodo, PickedTodo } from "./noteTodos";
import { dayLabel, isDay } from "./plan";
import { moveDates, putBack } from "./planDates";
import type { DateBoard } from "./planDates";
import { onBack } from "./onBack";
import { NOT_ADDED, ask, place as here } from "./PlanTime";
import { WAITS, whyNot, write } from "./write";
import { placeAll, placedWords, takeBackAll } from "./planPlaces";
import type { PlacedTask } from "./planPlaces";
import { ADD_EVENT, BOARD_APP, OPEN_TIME, PLANNED, UNDO_EVENT, addInput, canPlan, openDay, planTask, plannedAt, readTimes } from "./taskTime";
import type { PlannedSlot } from "./taskTime";
import { DEFAULT_LENGTH, LENGTHS, addPicks, busyOn, dropPicks, fitWords, freeMinutes, goneTodos, isMine, leftOver, leftOverWords, lengthWords, markTodo, movedWords, picksOn, placePick, planGroups, plannedAsk, plannedTimes, quickDays, setLength, settleDay, spansOn, todayTasks, whenDue } from "./todayPicks";
import type { Free, Kept, Planned, Span, TodayTask } from "./todayPicks";
import type { Changed } from "./severalTasks";
import { isBlocked, openBlockers } from "./triage";
import type { NoteTodos } from "./useNoteTodos";
import type { TodayState } from "./useToday";
import { waitingColumns } from "./waiting";

const EVENTS = "schedule.events.list.v1", FOCUS = "focus.session.start.v1";
/** Rows shown in a group before "Show n more". */
const GROUP_CAP = 10;
const TICK_MS = 30_000;

export interface PlanTodayProps {
  tasks: Task[]; columns: Column[]; doneColumn: string | undefined; people: Person[]; meId: string; personal: boolean;
  /** Where the board lives, in words. */
  where: string;
  /** The last refresh failed: what is shown is the last confirmed board. */
  stale: boolean;
  canWrite: boolean;
  today: TodayState;
  /** Dated to-dos from notes, to pick beside the tasks (a personal board, with Notes). */
  todos: NoteTodos;
  dates: DateBoard;
  onDatesEnd: (changed: number, failed: boolean) => void;
  /** Moves a task to another column, by the board's own rules (a review, a blocker, its undo). */
  onMove: (t: Task, column: string) => void;
  /** The board's own undo of the last move (marking one done), while there is one. */
  onUndo: (() => void) | undefined;
  /** A task sheet or a dialog is above this view, and has the keyboard. */
  covered: boolean;
  onOpen: (t: Task) => void;
  onClose: () => void;
}

/** What the other apps say about today: which are installed, when the person works and is busy, and which of `picks` have a time already. */
function useAround(day: string, picks: readonly Planned[]) {
  const picked = picks.map((x) => x.id).sort().join("\n"), holds = useRef(picks);
  holds.current = picks;
  const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState<Span[] | "unread" | null>(null);
  const [planned, setPlanned] = useState<ReadonlyMap<string, readonly PlannedSlot[]>>(() => new Map());
  const [able, setAble] = useState(false);
  const [working, setWorking] = useState<WorkingDays>(NO_WORKING_DAYS);
  const again = useRef<() => Promise<void>>(async () => {});
  const [now, setNow] = useState(() => new Date());
  useEffect(() => mini.activeInterval(() => setNow(new Date()), TICK_MS), []);
  useEffect(() => {
    let turn = 0, live = true;
    const read = async () => {
      const mine = ++turn, current = () => live && mine === turn;
      // Which actions are here is asked first, so an app that is not installed is never asked.
      const answer = await actionsHere<{ actions?: { id?: unknown }[] }>(mini).catch(() => null);
      if (!current()) return;
      const have = new Set((Array.isArray(answer?.actions) ? answer.actions : []).map((a) => String(a?.id)));
      const can = canPlan(answer), wanted = holds.current;
      setIds(have); setNow(new Date());
      if (!have.has(EVENTS)) { setBusy(null); setPlanned(new Map()); setAble(false); setWorking(NO_WORKING_DAYS); return; }
      const [events, times, hours] = await Promise.all([
        mini.call<unknown>(EVENTS, { from: day, to: day, limit: 100 }).catch(() => null),
        can && wanted.length ? ask(PLANNED, plannedAsk(BOARD_APP, wanted)) : null,
        have.has(WORKING_HOURS) ? mini.call<unknown>(WORKING_HOURS, { from: day, to: day }).catch(() => null) : null,
      ]);
      if (!current()) return;
      setBusy(busyOn(events, day) ?? "unread");
      setWorking(readWorkingDays(hours));
      setPlanned(plannedTimes(times, wanted.map((x) => x.id), Date.now()));
      // One that does not say what is planned already is not asked to plan it again.
      setAble(can && (times !== null || !wanted.length));
    };
    again.current = read;
    void read();
    const off = onBack(() => void read());
    return () => { live = false; off(); };
  }, [day, picked]);
  return { schedule: ids.has(EVENTS), able, focus: ids.has(FOCUS), busy, working, planned, read: () => again.current(), minute: now.getHours() * 60 + now.getMinutes() };
}

/** A date moved from here: the row keeps its place and says so until this view closes. */
interface Moved { due: string | null; to: string | null; changed: Changed; alone: boolean }
type Side = "choose" | "today";
interface Menu { x: number; y: number; ids: string[]; form: boolean; dated: boolean }
/** What was just done to the list of today, where it was done, with the way back. */
interface Said { at: "offer" | number; text: string; undo: (k: Kept) => Kept; /** What else Undo does: opens the to-do in its note again. */ also?: () => void }

const quoted = (t: Pick<Task, "title">): string => `“${t.title}”`;
const tasksWord = (n: number): string => `${n} ${n === 1 ? "task" : "tasks"}`;

export function PlanToday(p: PlanTodayProps) {
  const { day, kept, change } = p.today;
  const root = useRef<HTMLElement>(null);
  useFocusScope(root, { onEscape: () => p.onClose(), trap: true, first: ["[data-pt-add]", ".tb-lab-head button"] });
  const picks = kept ? picksOn(kept, day) : [];
  const around = useAround(day, picks);
  const list = useMemo(() => todayTasks(picks, p.tasks, p.doneColumn, p.todos.said), [kept, day, p.tasks, p.doneColumn, p.todos.said]);
  const open = list.filter((x) => !x.done);
  const [said, setSaid] = useState<Said | null>(null);
  const [words, setWords] = useState("");
  const say = (w: string) => setWords((cur) => (cur === w ? `${w}\u00a0` : w));

  // ---- dates
  const [moved, setMoved] = useState<ReadonlyMap<string, Moved>>(() => new Map());
  const [notes, setNotes] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [saving, setSaving] = useState<ReadonlySet<string>>(() => new Set());
  /** The last change of several at once: its words, and the tasks its one Undo puts back. */
  const [batch, setBatch] = useState<{ text: string; ids: string[]; to: string | null } | null>(null);
  /** What the last "Put it in my schedule" did. `last`: nothing with a way back of its own was done since. */
  const [put, setPut] = useState<{ text: string; made: PlacedTask[]; last: boolean } | null>(null);
  const [putting, setPutting] = useState<"add" | "undo" | null>(null);
  /** Mini asked the person first, and waits for their answer. */
  const [waits, setWaits] = useState(false);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [side, setSide] = useState<Side>("choose");
  const [shown, setShown] = useState<ReadonlyMap<string, number>>(() => new Map());
  const [restOpen, setRestOpen] = useState(false);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  // The to-dos of notes stand with the tasks here, so that one is picked, ordered and brought along like any other.
  const todos = p.todos.said?.open, todoOf = (id: string): NoteTodo | undefined => todos?.get(id);
  const byId = useMemo(() => new Map([...p.tasks, ...[...(todos?.values() ?? [])].map((t) => todoTask(t.id, t)), ...list.flatMap((x) => (x.todo ? [x.task] : []))].map((t) => [t.id, t])), [p.tasks, todos, list]);
  const gone = goneTodos(picks, p.todos.said);
  const isOpen = (id: string) => { const t = byId.get(id); return !!t && t.column !== p.doneColumn && isMine(t, p.meId, p.personal); };
  const over = kept ? leftOver(kept, day, isOpen) : null;
  const overTasks = (over?.picks ?? []).flatMap((x) => byId.get(x.id) ?? []);
  const groups = useMemo(() => planGroups({
    tasks: p.tasks, columns: p.columns, doneColumn: p.doneColumn, meId: p.meId, personal: p.personal, today: day,
    picked: new Set([...picks, ...(over?.picks ?? [])].map((x) => x.id)), moved: new Map([...moved].map(([id, m]) => [id, m.due])),
  }), [p.tasks, p.columns, p.doneColumn, p.meId, p.personal, day, kept, moved]);
  const fromNotes = [...(todos?.keys() ?? [])].flatMap((id) => (picks.some((x) => x.id === id) || over?.picks.some((x) => x.id === id) ? [] : byId.get(id) ?? []));

  // ---- where the keyboard is: what was pressed often leaves with the press
  const want = useRef<(() => HTMLElement | null | undefined) | null>(null);
  useLayoutEffect(() => {
    const find = want.current;
    if (!find) return;
    want.current = null;
    (find() ?? root.current?.querySelector<HTMLElement>(".tb-lab-head button"))?.focus({ preventScroll: true });
  });
  const all = (sel: string) => [...(root.current?.querySelectorAll<HTMLElement>(sel) ?? [])];
  /** What was pressed is gone, and nothing else has the keyboard. */
  const lost = () => !document.activeElement || document.activeElement === document.body || document.activeElement === root.current;
  /** After a task left the list: the next one to add, or the one before it, or the list it went to. */
  const toNextAdd = (id: string) => {
    const was = all("[data-pt-add]").findIndex((el) => el.dataset.ptAdd === id);
    want.current = () => { const now = all("[data-pt-add]"); return now[Math.min(Math.max(0, was), now.length - 1)] ?? root.current?.querySelector<HTMLElement>(".pt-today-h"); };
  };
  const toRow = (id: string) => { want.current = () => all("[data-pt-add]").find((el) => el.dataset.ptAdd === id); };

  // ---- today
  const add = (t: Task) => {
    toNextAdd(t.id);
    const minutes = over?.picks.find((x) => x.id === t.id)?.minutes ?? DEFAULT_LENGTH;
    const n = todoOf(t.id), pick: Planned = { id: t.id, minutes, ...(n ? { todo: { noteId: n.noteId, at: n.at, title: n.title, due: n.due } } : {}) };
    setSaid(null); setBatch(null);
    change((k) => addPicks(k, day, [pick]));
    say(`${t.title} added to Today. ${fitWords([...list, { task: t, minutes, done: false }], { kind: "none" })}`);
  };
  const remove = (x: TodayTask) => {
    const at = picks.findIndex((q) => q.id === x.task.id), was = picks[at];
    if (!was) return;
    want.current = () => root.current?.querySelector<HTMLElement>(".pt-said button");
    change((k) => dropPicks(k, day, [was.id]));
    setSaid({ at: list.indexOf(x), text: `Removed ${quoted(x.task)} from Today.`, undo: (k) => addPicks(k, day, [was], at) });
    say(`${x.task.title} removed from Today`);
  };
  const place = (id: string, before: string | null, focus?: HTMLElement | null) => {
    if (focus) want.current = () => (focus.isConnected ? focus : null);
    setSaid(null);
    change((k) => placePick(k, day, id, before));
    const rest = list.filter((x) => x.task.id !== id), at = before === null ? rest.length : rest.findIndex((x) => x.task.id === before);
    say(`${byId.get(id)?.title ?? "Task"}, position ${at + 1} of ${list.length}`);
  };
  /** One step up or down among the tasks as they are shown. */
  const step = (id: string, dir: 1 | -1, focus: HTMLElement | null) => {
    const i = list.findIndex((x) => x.task.id === id);
    if (i < 0 || !list[i + dir]) return;
    place(id, (dir < 0 ? list[i - 1] : list[i + 2])?.task.id ?? null, focus);
  };
  const bring = () => {
    if (!over) return;
    const { day: from, picks: left } = over;
    want.current = () => root.current?.querySelector<HTMLElement>(".pt-said button");
    change((k) => settleDay(addPicks(k, day, left), from, true));
    setSaid({ at: "offer", text: `${tasksWord(left.length)} brought along to Today.`, undo: (k) => settleDay(dropPicks(k, day, left.map((x) => x.id)), from, false) });
    say(`${tasksWord(left.length)} brought along to Today`);
  };
  const leave = () => {
    if (!over) return;
    const from = over.day;
    want.current = () => root.current?.querySelector<HTMLElement>(".pt-said button");
    change((k) => settleDay(k, from, true));
    setSaid({ at: "offer", text: "Not brought along. They are still on the board.", undo: (k) => settleDay(k, from, false) });
  };
  const undoSaid = () => {
    if (!said) return;
    want.current = () => (said.at === "offer" ? root.current?.querySelector<HTMLElement>(".pt-offer button") : all(".pt-pick")[said.at]?.querySelector<HTMLElement>("button"));
    change(said.undo);
    setSaid(null);
    say("Undone");
    said.also?.();
  };
  const camefrom = useRef(new Map<string, string>());
  /** Ticks a to-do's line in its note, or opens it again. Shown once Notes has done it. */
  const tickTodo = async (task: Task, todo: PickedTodo, done: boolean) => {
    if (saving.has(task.id)) return;
    setSaving((s) => new Set([...s, task.id]));
    setNotes((n) => { const m = new Map(n); m.delete(task.id); return m; });
    const why = await p.todos.tick(task.id, todo, done, (w) => { if (live.current) { setNotes((n) => new Map(n).set(task.id, w)); say(w); } });
    if (!why) change((k) => markTodo(k, day, task.id, done));
    if (!live.current) { if (why) mini.ui.toastError(why); return; }
    setSaving((s) => { const n = new Set(s); n.delete(task.id); return n; });
    setNotes((n) => { const m = new Map(n); if (why) m.set(task.id, why); else m.delete(task.id); return m; });
    if (why) { say(why); return; }
    setBatch(null);
    setSaid(done ? { at: list.findIndex((x) => x.task.id === task.id) + 1, text: `Ticked ${quoted(task)} in its note.`, undo: (k) => k, also: () => void tickTodo(task, todo, false) } : null);
    say(done ? `${task.title}, ticked in its note` : `${task.title}, open again in its note`);
  };
  const toggleDone = (x: TodayTask) => {
    if (x.todo) { void tickTodo(x.task, x.todo, !x.done); return; }
    if (!p.doneColumn) return;
    if (!x.done) { camefrom.current.set(x.task.id, x.task.column); p.onMove(x.task, p.doneColumn); return; }
    const waiting = waitingColumns(p.columns, p.doneColumn);
    const back = camefrom.current.get(x.task.id) ?? p.columns.find((c) => c.id !== p.doneColumn && !waiting.has(c.id))?.id ?? p.columns[0]?.id;
    if (back) p.onMove(x.task, back);
  };

  // ---- moving dates, one run after another: each reads the board again first
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const inLine = (ids: string[], work: () => Promise<{ changed: Changed[]; notes: Map<string, string> }>, then: (r: { changed: Changed[]; notes: Map<string, string> }) => void) => {
    setSaving((s) => new Set([...s, ...ids]));
    line.current = line.current.then(work).catch((e) => ({ changed: [], notes: new Map(ids.map((id) => [id, explain(e)])) })).then((r) => {
      if (live.current) {
        setSaving((s) => { const n = new Set(s); for (const id of ids) n.delete(id); return n; });
        setNotes((n) => { const m = new Map(n); for (const id of ids) { const why = r.notes.get(id); if (why) m.set(id, why); else m.delete(id); } return m; });
        then(r);
      }
      p.onDatesEnd(r.changed.length, r.notes.size > 0);
    });
  };
  const moveTo = (ids: string[], to: string | null) => {
    setMenu(null);
    const seen = ids.flatMap((id) => byId.get(id) ?? []), alone = ids.length === 1;
    if (!seen.length) return;
    setBatch(null); setSaid(null); setPut((x) => x && { ...x, last: false });
    inLine(ids, () => moveDates(seen, to, p.dates), (r) => {
      setMoved((m) => new Map([...m, ...r.changed.map((c): [string, Moved] => [c.id, { due: c.due, to, changed: c, alone }])]));
      const title = seen[0]?.title ?? "";
      const text = alone ? (r.changed.length ? `${title}: ${movedWords(to, day).toLowerCase()}` : r.notes.get(ids[0] ?? "") ?? "")
        : `${r.changed.length ? `${tasksWord(r.changed.length)} ${to === null ? (r.changed.length === 1 ? "has no date now" : "have no date now") : movedWords(to, day).replace(/^M/, "m")}.` : "Nothing was moved."}${r.notes.size ? ` ${r.notes.size} ${r.notes.size === 1 ? "was" : "were"} not.` : ""}`;
      if (!alone) setBatch({ text, ids: r.changed.map((c) => c.id), to });
      say(text);
      // The button that was pressed is gone: its row's Undo, or the one for all of them, has the keyboard now.
      if (lost())
        want.current = () => (alone ? all("[data-pt-undo]").find((el) => el.dataset.ptUndo === ids[0]) ?? all("[data-pt-add]").find((el) => el.dataset.ptAdd === ids[0]) : root.current?.querySelector<HTMLElement>(".pt-batch button") ?? all("[data-pt-add]")[0]);
    });
  };
  const undoMove = (ids: string[], to: string | null) => {
    const back = ids.flatMap((id) => moved.get(id)?.changed ?? []);
    setBatch(null);
    inLine(ids, () => putBack(back, to, p.dates), (r) => {
      const undone = r.changed.length;
      // One that could not be put back stays where it is, with why, and can be tried again.
      setMoved((m) => { const n = new Map(m); for (const c of back) { const cur = n.get(c.id); if (r.notes.has(c.id) && cur) n.set(c.id, { ...cur, alone: true }); else n.delete(c.id); } return n; });
      say(undone ? `${tasksWord(undone)} put back` : [...r.notes.values()][0] ?? "");
      if (ids[0]) toRow(ids[0]);
    });
  };

  // Z takes back what was done last, as on the board: a move there first, since its bar is up.
  const lastAlone = [...moved].filter(([id, m]) => m.alone && !saving.has(id)).at(-1);
  const back = p.onUndo ?? (said ? undoSaid : batch?.ids.length ? () => undoMove(batch.ids, batch.to) : put?.last && put.made.length ? () => undoPut() : lastAlone ? () => undoMove([lastAlone[0]], lastAlone[1].to) : undefined);
  const keys = useRef({ back, covered: true });
  keys.current = { back, covered: p.covered || !!menu || !!rowMenu };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = keys.current;
      if (e.key !== "z" || !k.back || k.covered || e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || isTyping(e.target as HTMLElement | null)) return;
      e.preventDefault();
      k.back();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ---- the other apps
  const inPlan = spansOn(open.flatMap((x) => around.planned.get(x.task.id) ?? []), day);
  const elsewhere = new Set(open.flatMap((x) => { const at = around.planned.get(x.task.id)?.[0]; return at && at.day !== day ? [x.task.id] : []; }));
  // Working days are Monday to Friday, or the person's own (Schedule, "My working hours"): on a day off there are no working hours to count.
  const own = around.working.get(day);
  const dayOff = own ? own.off : [0, 6].includes(new Date(`${day}T12:00`).getDay());
  const free: Free = !around.schedule || around.busy === null || dayOff ? { kind: "none" } : around.busy === "unread" ? { kind: "unread" } : { kind: "free", minutes: freeMinutes(around.busy, around.minute, inPlan, own?.parts), now: around.minute, end: own?.parts.at(-1)?.to };
  const toPlace = around.able ? open.filter((x) => !x.todo && !around.planned.has(x.task.id)) : [];
  const inHand = useRef(false);
  /** One press at a time, and nothing is shown of it once this view has gone. */
  const withSchedule = async (kind: "add" | "undo", run: () => Promise<{ text: string; made: PlacedTask[] }>) => {
    if (inHand.current) return;
    inHand.current = true;
    setPutting(kind);
    try {
      const r = await run();
      if (!live.current) { if (r.text) mini.ui.toast(r.text); return; }
      await around.read();
      if (!live.current) return;
      setPut({ ...r, last: true }); say(r.text);
      if (lost()) want.current = () => root.current?.querySelector<HTMLElement>(".pt-foot .btn");
    } finally { inHand.current = false; if (live.current) setPutting(null); }
  };
  const waitsNow = () => { if (live.current) { setWaits(true); say(WAITS); } };
  const putAll = () => {
    const was = here();
    setSaid(null); setBatch(null); setPut(null);
    void withSchedule("add", async () => {
      const r = await placeAll(toPlace.map((x) => ({ ...planTask(x.task, mini.context), minutes: x.minutes })), {
        still: () => was === here(),
        next: async (minutes) => { const times = readTimes(await ask(OPEN_TIME, { minutes, limit: 1 }), Date.now()); return times === null ? undefined : times[0] ?? null; },
        add: async (t, slot) => {
          try {
            const out = (await write(ADD_EVENT, addInput(t, slot), waitsNow)) as { created?: unknown; id?: unknown; version?: unknown; message?: unknown };
            if (out.created === true && typeof out.id === "string" && typeof out.version === "number") return { id: out.id, version: out.version };
            return typeof out.message === "string" ? out.message.slice(0, 200) : NOT_ADDED;
          } catch (e) { return whyNot(e, "That time was not added.", NOT_ADDED); }
          finally { if (live.current) setWaits(false); }
        },
      });
      return { text: placedWords(r, day), made: r.made };
    });
  };
  const undoPut = () => {
    const made = put?.made;
    if (!made?.length) return;
    void withSchedule("undo", async () => {
      const r = await takeBackAll(made, async (e) => {
        try { return (await write(UNDO_EVENT, { ...e }, waitsNow) as { removed?: unknown }).removed === true; } catch { return false; } finally { if (live.current) setWaits(false); }
      });
      return { text: r.words, made: [] };
    });
  };
  const starting = useRef(false);
  const startFocus = async (x: TodayTask) => {
    if (starting.current) return;
    starting.current = true;
    try {
      const r = await mini.intents.send({ intent: "focus.start", data: { title: x.task.title, minutes: x.minutes, ...(x.todo ? {} : { linkedTaskId: x.task.id }) } });
      const status = (r.output as { session?: { status?: unknown } } | undefined)?.session?.status;
      if (r.ok && status === "active") mini.ui.toast(`Focus started: ${x.task.title}, ${lengthWords(x.minutes)}.`);
      else if (r.status === "pending") mini.ui.toast("Focus is waiting for your answer in Requests.");
      else if (r.status !== "cancelled") mini.ui.toastError(r.error?.code === "conflict" ? "A focus block is already running. Finish it in Focus, then start this one." : r.error?.message ?? "Focus did not say that it started. Check Focus before trying again.");
    } catch (e) { mini.ui.toastError(explain(e)); }
    finally { starting.current = false; }
  };

  // ---- drag to put today in order (the keyboard has Alt with the arrows, and the row's menu)
  const listRef = useRef<HTMLOListElement>(null);
  const dragging = useRef<string | null>(null);
  const [drop, setDrop] = useState<number | null>(null);
  const indexAt = (y: number) => indexFromY(all(".pt-pick").filter((el) => el.dataset.ptPick !== dragging.current).map((el) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; }), y);
  const others = () => list.filter((x) => x.task.id !== dragging.current);
  useListMotion(listRef, list.map((x) => x.task.id));

  const names = namesById(p.people, p.meId);
  const column = (t: Task) => p.columns.find((c) => c.id === t.column)?.name ?? "";
  const withWhom = (t: Task): string => {
    if (isMine(t, p.meId, p.personal)) return "";
    const id = assignedUserId(t);
    return assigneeKind(t) === null ? "Nobody has this now" : `With ${(id && names.get(id)) || assigneeName(t)} now`;
  };
  const held = (t: Task): string => { const b = openBlockers(t)[0]; return b ? `Waits for ${quoted(b)}` : isBlocked(t) ? "Blocked" : ""; };
  const openMenu = (e: MouseEvent, ids: string[], dated: boolean) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({ x: Math.max(8, r.right - 240), y: r.bottom + 4, ids, form: false, dated });
  };
  const next = open[0];
  const menuTask = rowMenu ? list.find((x) => x.task.id === rowMenu.id) : undefined;
  useEffect(() => { if (rowMenu && !menuTask) setRowMenu(null); }, [rowMenu, menuTask]);

  const openNote = (t: NoteTodo) => mini.ui.openView(openTodo(t));
  const openIt = (t: Task, todo: NoteTodo | undefined) => (todo ? openNote(todo) : p.onOpen(t));
  const row = (t: Task, group: string) => {
    const todo = todos?.get(t.id);
    const m = moved.get(t.id), late = group !== "today" && isDay(t.due) && t.due < day, busy = saving.has(t.id), note = notes.get(t.id);
    const facts = [group === "today" ? "" : whenDue(m ? m.due : t.due, day), column(t), held(t), todo && noteBeside(todo), todo && group === "offer" && "Notes"].filter(Boolean);
    return (
      <li key={t.id} class="pt-row" data-moved={m ? "" : undefined} aria-busy={busy || undefined}>
        <button type="button" class="pt-title" title={t.title} onClick={() => openIt(t, todo)}>
          <span class="pt-t">{t.title}</span>
          <span class="pt-m">{busy ? "Saving…" : m ? movedWords(m.to, day) : facts.join(" · ")}</span>
        </button>
        {busy ? null : m
          ? m.alone && <span class="pt-acts"><button type="button" class="btn sm ghost" data-pt-undo={t.id} aria-label={`Undo the new date of ${t.title}`} onClick={() => undoMove([t.id], m.to)}>Undo</button></span>
          : <span class="pt-acts">
              {late && !todo && p.canWrite && <Button size="sm" kind="ghost" haspopup="menu" label={`Move the date of ${t.title}`} onClick={(e) => openMenu(e, [t.id], true)}>Move date</Button>}
              <button type="button" class="btn sm" data-pt-add={t.id} aria-label={`Add ${t.title} to Today`} onClick={() => add(t)}><Icon name="plus" size={12} />Add</button>
            </span>}
        {note && !busy && <p class="pt-note" role="status">{note}</p>}
      </li>
    );
  };
  const rows = (id: string, tasks: Task[]) => {
    const cap = shown.get(id) ?? GROUP_CAP, cut = tasks.length > cap + 1 ? tasks.slice(0, cap) : tasks;
    return <>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back. */}
      <ul class="pt-rows" role="list">{cut.map((t) => row(t, id))}</ul>
      {cut.length < tasks.length && <Button size="sm" kind="ghost" onClick={() => {
        const from = cut[cut.length - 1]?.id;
        want.current = () => { const at = all(".pt-title"), i = at.findIndex((el) => el.closest(".pt-row")?.querySelector<HTMLElement>("[data-pt-add]")?.dataset.ptAdd === from); return at[i + 1]; };
        setShown((s) => new Map([...s, [id, cap + 30]]));
      }}>Show {Math.min(30, tasks.length - cut.length)} more</Button>}
    </>;
  };
  const head = (title: string, n: number, more?: ComponentChildren) => <div class="pt-gh"><h3>{title} {n > 0 && <span class="num muted">{n}</span>}</h3>{more}</div>;
  const nothing = kept && !over && groups.length === 0 && fromNotes.length === 0;

  return (
    <section ref={root} class="tb-lab pt" role="dialog" aria-modal="true" aria-label="Plan today" tabIndex={-1}>
      <header class="tb-lab-head">
        <h2 class="tb-lab-h">Plan today</h2>
        <span class="tb-lab-where muted ell">{dayLabel(day, { weekday: "long", month: "long", day: "numeric" })}{p.where ? ` · ${p.where}` : ""}</span>
        <IconButton icon="x" label="Close Plan today" shortcut="Esc" onClick={p.onClose} />
      </header>
      <div class="pt-sides"><Segmented<Side> label="What to show" value={side} onChange={setSide} items={[{ value: "choose", label: "Choose" }, { value: "today", label: `Today · ${open.length}` }]} /></div>
      <div class="pt-body" data-side={side}>
        <section class="pt-choose" aria-label="Tasks to choose from">
          {p.stale && <p class="pt-stale muted">The board could not refresh, so this is the last confirmed board.</p>}
          {!p.personal && !p.meId && <p class="muted" role="status">Finding the tasks assigned to you…</p>}
          {over && <section class="pt-group pt-offer" aria-label={leftOverWords(over.day, day)}>
            {head(leftOverWords(over.day, day), over.picks.length, <span class="pt-acts">
              <Button size="sm" kind="ghost" onClick={leave}>Leave them</Button>
              <Button size="sm" onClick={bring}>{over.picks.length === 1 ? "Bring it along" : `Bring all ${over.picks.length} along`}</Button>
            </span>)}
            {rows("offer", overTasks)}
          </section>}
          {said?.at === "offer" && <SaidLine text={said.text} onUndo={undoSaid} />}
          {groups.map((g) => {
            if (g.id === "rest") return <Disclosure key="rest" class="pt-group" title={g.title} sub={tasksWord(g.tasks.length)} open={restOpen} onToggle={setRestOpen}>{restOpen && rows("rest", g.tasks)}</Disclosure>;
            const left = g.id === "slipped" ? g.tasks.filter((t) => !moved.has(t.id)) : g.tasks;
            return (
              <section key={g.id} class="pt-group" aria-label={g.title}>
                {head(g.title, left.length, g.id === "slipped" && (left.length === 0 ? <span class="muted pt-hint">None left here.</span>
                  : left.length > 1 && p.canWrite && <Button size="sm" haspopup="menu" disabled={left.some((t) => saving.has(t.id))} onClick={(e) => openMenu(e, left.map((t) => t.id), true)}>Move all {left.length}</Button>))}
                {g.id === "slipped" && batch && <SaidLine class="pt-batch" text={batch.text} onUndo={batch.ids.length ? () => undoMove(batch.ids, batch.to) : undefined} />}
                {rows(g.id, g.tasks)}
              </section>
            );
          })}
          {kept && fromNotes.length > 0 && <section class="pt-group" aria-label="From your notes">
            {head("From your notes", fromNotes.length)}
            {rows("notes", fromNotes)}
          </section>}
          {nothing && (p.personal || p.meId) && <EmptyPanel size="compact" icon={null} title={open.length ? "Every open task of yours is in Today" : p.personal ? "No open tasks" : "No open tasks are assigned to you"}
            body={open.length ? undefined : "Add a task on the board and it can be picked here."} />}
        </section>

        <section class="pt-today" aria-label="Today">
          <h3 class="pt-today-h" tabIndex={-1}>Today</h3>
          <p class="pt-fit num">{kept ? fitWords(list, free, undefined, elsewhere) : ""}</p>
          {kept && list.length === 0 && gone.length === 0 && !said && <EmptyPanel size="compact" icon="sun" title="Nothing picked yet" body="Add the few tasks you mean to do today. They stay on this device." />}
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back. */}
          <ol ref={listRef} class="pt-picks" role="list" aria-label="Picked for today, in order"
            onDragEnter={(e) => { if (dragging.current) e.preventDefault(); }}
            onDragOver={(e) => { if (!dragging.current) return; e.preventDefault(); const at = indexAt(e.clientY); setDrop((d) => (d === at ? d : at)); }}
            onDrop={(e) => { const id = dragging.current; if (!id) return; e.preventDefault(); const before = others()[indexAt(e.clientY)]?.task.id ?? null; dragging.current = null; setDrop(null); place(id, before); }}>
            {list.flatMap((x, i) => {
              const { task: t } = x, at = around.planned.get(t.id)?.[0];
              const facts = [x.done ? "Done" : x === next ? "Next" : "", at && !x.done ? plannedAt(at, day) : "", x.done ? "" : whenDue(t.due, day), x.done ? "" : column(t), x.done ? "" : held(t), withWhom(t), x.todo ? "Notes" : ""].filter(Boolean);
              const why = x.todo ? notes.get(t.id) : undefined;
              const here = drop !== null && others()[drop]?.task.id === t.id, last = drop !== null && i === list.length - 1 && drop >= others().length;
              return [
                ...(said?.at === i ? [<li key="said"><SaidLine text={said.text} onUndo={undoSaid} /></li>] : []),
                <li key={t.id} data-flip-key={t.id} data-pt-pick={t.id} class="pt-pick" data-done={x.done ? "" : undefined} data-drop={here ? "before" : last ? "after" : undefined} draggable
                  onDragStart={(e) => { dragging.current = t.id; e.dataTransfer?.setData("text/plain", t.title); if (e.dataTransfer) e.dataTransfer.effectAllowed = "move"; }}
                  onDragEnd={() => { dragging.current = null; setDrop(null); }}
                  onKeyDown={(e) => {
                    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                    e.preventDefault(); e.stopPropagation();
                    step(t.id, e.key === "ArrowUp" ? -1 : 1, e.target instanceof HTMLElement ? e.target : null);
                  }}>
                  {/* biome-ignore lint/a11y/useSemanticElements: the tick follows the board's answer (a review or a blocker can refuse it), which a checkbox input would show too early */}
                  {x.locked ? null : <button type="button" role="checkbox" aria-checked={x.done} aria-label={`${t.title}, done`} class="mini-check pt-check" aria-busy={saving.has(t.id) || undefined} disabled={x.todo ? !p.todos.canTick : !p.canWrite} onClick={() => toggleDone(x)}>
                    <span class="box" aria-hidden="true" data-checked={x.done ? "" : undefined}>{x.done && <Icon name="check" size={11} />}</span>
                  </button>}
                  <button type="button" class="pt-title" title={x.locked ? LOCKED : t.title} onClick={() => openIt(t, x.todo)}>
                    <span class="pt-t">{t.title}</span>
                    <span class="pt-m">{facts.join(" · ")}</span>
                  </button>
                  <span class="pt-acts">
                    {x.done ? null : <select class="inp sm pt-len" aria-label={`Time for ${t.title}`} value={String(x.minutes)} onChange={(e) => { const n = Number(e.currentTarget.value); change((k) => setLength(k, day, t.id, n)); }}>
                      {LENGTHS.map((n) => <option key={n} value={String(n)}>{lengthWords(n)}</option>)}
                    </select>}
                    <IconButton icon="more" label={`More for ${t.title}`} haspopup="menu" expanded={rowMenu?.id === t.id} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setRowMenu({ x: Math.max(8, r.right - 220), y: r.bottom + 4, id: t.id }); }} />
                  </span>
                  {why && <p class="pt-note pt-why" role="status">{why}</p>}
                  {x === next && around.focus && <span class="pt-go"><Button size="sm" icon="play" onClick={() => void startFocus(x)}>Start focus</Button></span>}
                </li>,
              ];
            })}
            {said !== null && said.at !== "offer" && said.at >= list.length && <li key="said"><SaidLine text={said.text} onUndo={undoSaid} /></li>}
          </ol>
          {gone.map((x) => <p key={x.id} class="pt-said"><span>{quoted(x.todo)} is not open in its note any more. The line was changed, moved or ticked there.</span>
            <span class="pt-acts"><Button size="sm" kind="ghost" label={`Remove ${x.todo.title} from Today`} onClick={() => { want.current = () => root.current?.querySelector<HTMLElement>(".pt-today-h"); change((k) => dropPicks(k, day, [x.id])); }}>Remove</Button><Button size="sm" label={`Open the note of ${x.todo.title}`} onClick={() => openNote(x.todo)}>Open note</Button></span>
          </p>)}
          {around.schedule && open.length > 0 && <div class="pt-foot">
            <Button kind="primary" icon="cal" busy={!!putting} onClick={toPlace.length ? putAll : () => mini.ui.openView(openDay([...around.planned.values()].flat().sort((a, b) => a.start - b.start)[0]?.day ?? day, Date.now()))}>{putting === "add" ? "Finding open times…" : toPlace.length ? "Put it in my schedule" : "Open my schedule"}</Button>
            {toPlace.length > 0 && !putting && open.some((x) => x.todo) && <p class="muted pt-hint">To-dos from your notes are not put in the schedule from here.</p>}
            {putting && waits && <SaidLine text={WAITS} />}
            {put && !putting && put.text && <SaidLine text={put.text} onUndo={put.made.length ? undoPut : undefined} />}
          </div>}
        </section>
      </div>

      {menu && !menu.form && <Popover x={menu.x} y={menu.y} width={240} label="Move the date" onClose={() => setMenu(null)}>
        {quickDays(day).map((q) => <MenuItem key={q.day} icon="cal" sub={q.sub} onClick={() => moveTo(menu.ids, q.day)}>{q.label}</MenuItem>)}
        <MenuItem icon="cal" onClick={() => setMenu({ ...menu, form: true })}>Pick a date…</MenuItem>
        <MenuSep />
        <MenuItem icon="x" onClick={() => moveTo(menu.ids, null)}>No date</MenuItem>
      </Popover>}
      {menu?.form && <Popover role="dialog" modal x={menu.x} y={menu.y} width={240} label="Pick a date" onClose={() => setMenu(null)}>
        <DateForm n={menu.ids.length} onSet={(to) => moveTo(menu.ids, to)} />
      </Popover>}
      {rowMenu && menuTask && (() => {
        const i = list.indexOf(menuTask), id = menuTask.task.id, close = () => setRowMenu(null);
        const button = () => root.current?.querySelector<HTMLElement>(`[data-pt-pick="${CSS.escape(id)}"] .mini-ib`) ?? null;
        return <Popover x={rowMenu.x} y={rowMenu.y} width={220} label={menuTask.task.title} onClose={close}>
          <MenuItem icon={menuTask.todo ? "note" : "kanban"} onClick={() => { close(); openIt(menuTask.task, menuTask.todo); }}>{menuTask.todo ? "Open note" : "Open task"}</MenuItem>
          {around.focus && !menuTask.done && <MenuItem icon="play" onClick={() => { close(); void startFocus(menuTask); }}>Start focus</MenuItem>}
          {i > 0 && <MenuItem icon="up" shortcut={formatShortcut("Alt+ArrowUp")} onClick={() => { close(); step(id, -1, button()); }}>Move up</MenuItem>}
          {i < list.length - 1 && <MenuItem icon="down" shortcut={formatShortcut("Alt+ArrowDown")} onClick={() => { close(); step(id, 1, button()); }}>Move down</MenuItem>}
          <MenuItem icon="x" onClick={() => { close(); remove(menuTask); }}>Remove from Today</MenuItem>
        </Popover>;
      })()}
      <div class="sr-only" aria-live="polite" aria-atomic="true">{words}</div>
    </section>
  );
}

function SaidLine({ text, onUndo, class: cls = "" }: { text: string; onUndo?: (() => void) | undefined; class?: string }) {
  return <p class={`pt-said ${cls}`}><span>{text}</span>{onUndo && <Button size="sm" onClick={onUndo}>Undo</Button>}</p>;
}

function DateForm({ n, onSet }: { n: number; onSet: (day: string) => void }) {
  const [day, setDay] = useState("");
  return (
    <form class="col-room-form" noValidate onSubmit={(e) => { e.preventDefault(); if (isDay(day)) onSet(day); }}>
      <Field label={n === 1 ? "New date" : `New date for ${n} tasks`} type="date" value={day} onInput={setDay} />
      <div class="col-room-acts"><Button size="sm" kind="primary" type="submit" disabled={!isDay(day)}>Move</Button></div>
    </form>
  );
}
