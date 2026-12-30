// A card that became a task (cardTasks.ts), on the board: one quiet chip under the card's words that says where the task stands on
// the Board ("Priya · In progress", then "Done" with a tick) and opens it there, `Make a task` or `Open its task` in the card's menu
// (T on the card), and the small dialog that makes one. The session hands all of it down in one context, as it does the answers, so a
// card takes one line to show its task and news from the Board redraws only the chips. Without the Board app nothing shows.
//
// A card made from a Board task has that task (cardTasks.ts `tasksOf`). This chip then stands in for the one that says where the card came
// from (SourceChip.tsx), once the Board has said where the task stands; until then, and when it never does, that one stays.
import { createContext } from "preact";
import { useContext, useEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { Button, Dialog, ErrorNote, Field, frameHidden, Icon, LinkButton, motionLevel, Select, TextArea } from "@mini/kit";
import { actionId } from "./actionItems";
import { cardWork, TASK_ICON } from "./addToTask";
import { TASK_TITLE_MAX, type CardTaskHere } from "./cardTaskItems";
import {
  boardNow, cardTaskWords, CREATE_MS, CREATE_TASK, inPlace, LIST_PEOPLE, makeCardTask, nextFree, NOTES_MAX, openTask, sentOf, standing, standingSentence, standingWords, taskPlace, tasksOf, UPDATE_TASK, useBoardReads,
  type NewTask, type Outcome, type Standing, type TaskEntry, type TaskPlace, type TaskRoom,
} from "./cardTasks";
import type { SessionBack } from "./handoff";
import { CARD_ID } from "./landing";
import { oneLine, type Item, type Person } from "./model";
import { roomNow } from "./roomClock";
import type { Room } from "./rooms";
import { saidBy } from "./cardDays";
import { whenId } from "./timelineItems";
import { addressOf, cardSays, dayOf, type BoardPerson, type Says } from "./whoWhen";
import "./cardTask.css";

export const MAKE_A_TASK = "Make a task";
export const OPEN_ITS_TASK = "Open its task";
export const TASK_MADE = "Task added to the Board.";
export const TASK_FOUND = "That task was already on the Board. The card shows it now.";

interface Shown { task: string; title: string; standing: Standing; /** The card was made from this task. */ from?: true }
export interface CardTaskStep { label: string; run: () => void }
export interface CardTasks {
  /** The tasks to show, by card; empty until the Board has been looked at once. */
  shown: ReadonlyMap<string, Shown>;
  /** The Board has been looked at since the session opened: a chip that comes after that arrives, one that was there does not move. */
  looked: boolean;
  /** What the card's menu and T do now: open its task, make one, or nothing (null). */
  act(card: string): CardTaskStep | null;
  open(task: string): void;
  /** The card's task, made or on its way, on the Board or not yet looked for there; none once it was deleted. */
  task(card: string): CardTaskHere | undefined;
  gone(task: string): boolean;
  /** There are tasks to show, and the Board has not said anything since the session opened. */
  waiting: boolean;
}
const Tasks = createContext<CardTasks | null>(null);
export const CardTasksProvider = Tasks.Provider;

// ------------------------------------------------------------------ on a card

/** Whether a card's task chip also says where the card came from, so it needs no second one for the same task. */
export const useSaysSource = (id: string): boolean => useContext(Tasks)?.shown.get(id)?.from === true;

/** A card's task, as one quiet line. Nothing on a card without one. */
export function CardTaskChip({ id }: { id: string }) {
  const b = useContext(Tasks), t = b?.shown.get(id);
  // Whether a task was there at the last look, and whether this one came while the card was on screen.
  const had = useRef<boolean | null>(null), arriving = useRef(false);
  if (b?.looked) {
    if (had.current === false && t) arriving.current = motionLevel() === "full" && !frameHidden();
    had.current = !!t;
  }
  if (!b || !t) return null;
  const done = t.standing.is === "known" && t.standing.state.done;
  return (
    <button type="button" class="card-task" data-done={done ? "" : undefined} data-from={t.from ? "" : undefined} aria-keyshortcuts={t.from ? "O" : undefined} data-arriving={arriving.current ? "" : undefined}
      title={`${t.title}. Open it on the Board`} aria-label={["Task:", `${t.title}.`, standingSentence(t.standing), "Open it on the Board"].filter(Boolean).join(" ")}
      onAnimationEnd={(e) => { if (e.target === e.currentTarget) { arriving.current = false; e.currentTarget.removeAttribute("data-arriving"); } }}
      onClick={() => b.open(t.task)}>
      <Icon name={done ? "check" : TASK_ICON} size={12} /><span class="ell">{standingWords(t.standing)}</span>
    </button>
  );
}

// ------------------------------------------------------------------ the dialog

export type TaskPerson = BoardPerson;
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

/** Why a card cannot become a task now: somebody's task, or one on its way. */
export const takenWords = (t: CardTaskHere, me: string): string => (t.from ? "This card is already on the Board." : t.by.id === me ? (t.state === "made" ? "You already made a task from this card." : "You are making a task from this card right now.")
  : t.state === "made" ? `${t.by.name} already made a task from this card.` : `${t.by.name} is making a task from this card right now.`);

interface DialogProps {
  start: TaskFields;
  /** Who the card says does it, once the people here are known. */
  suggest?: Says["who"];
  /** The card has words that are in the notes. */
  more: boolean;
  /** Where the task goes, as a person calls it; null on this device's own Board, where there is nobody to give it to. */
  where: string | null;
  me: string;
  people(): Promise<TaskPerson[]>;
  /** What became of the card while this was open: a task of somebody else's, nothing left to make one from, or no right to. */
  taken: CardTaskHere | undefined; gone: boolean; readonly: boolean;
  /** `owner`: who it is given to, null for a suggested person who was taken off. */
  create(fields: TaskFields, owner?: Person | null): Promise<Outcome>;
  open(task: string): void;
  onClose(): void;
}

function MakeTaskDialog(p: DialogProps) {
  const [fields, setFields] = useState(p.start);
  const [people, setPeople] = useState<TaskPerson[] | "loading" | "failed">("loading");
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const making = useRef(false), alive = useRef(true), turn = useRef(0), sent = useRef<TaskFields | null>(null);
  // Nothing here changes by itself once the person has changed something.
  const touched = useRef(false), suggested = useRef("");
  const set = (patch: Partial<TaskFields>) => { touched.current = true; setFields((f) => ({ ...f, ...patch })); };
  const found = (list: TaskPerson[]) => {
    const who = touched.current ? undefined : p.suggest?.(list)?.id;
    if (who) { suggested.current = who; setFields((f) => ({ ...f, who })); }
    setPeople(list);
  };
  const load = () => {
    if (p.where === null) return;
    const mine = ++turn.current;
    setPeople("loading");
    p.people().then((list) => { if (alive.current && mine === turn.current) found(list); }, () => { if (alive.current && mine === turn.current) setPeople("failed"); });
  };
  useEffect(() => { alive.current = true; load(); return () => { alive.current = false; }; }, []);

  const taken = busy ? undefined : p.taken, title = fields.title.trim(), list = Array.isArray(people) ? people : [];
  const who = list.find((x) => x.id === fields.who), stop = busy || !title || !!taken || p.gone || p.readonly;
  const create = async () => {
    if (making.current || stop) return;
    making.current = touched.current = true;
    sent.current = fields;
    setBusy(true); setProblem(null);
    const out = await p.create(fields, who ? { id: who.id, name: who.name } : suggested.current ? null : undefined);
    making.current = false;
    if (!alive.current) return;
    setBusy(false);
    if (out.is === "refused") setProblem(out.why);
    else if (out.is === "gone") setProblem("The card or its session is no longer open, so no task was made.");
  };
  // Leaving by accident asks first while there is something to lose: not what was sent, which the card keeps, nor who the card itself suggests.
  const formOf = (f: TaskFields) => [f.title, f.notes, f.due, f.who], lost = !p.taken && sent.current !== fields;
  const typed = formOf(!lost ? p.start : fields.who === suggested.current ? { ...fields, who: p.start.who } : fields);
  return (
    <Dialog title={MAKE_A_TASK} sub={p.where === null ? "It goes on your own Board, on this device." : `It goes on the Board in ${p.where}.`} class="creative-task" width={440} typed={typed} onClose={p.onClose} footer={
      taken?.state === "made"
        ? <><Button onClick={p.onClose}>Close</Button><Button kind="primary" onClick={() => { p.onClose(); p.open(taken.task); }}>{OPEN_ITS_TASK}</Button></>
        : <><Button onClick={p.onClose}>{busy ? "Close" : "Cancel"}</Button><Button kind="primary" busy={busy} disabled={stop} onClick={() => void create()}>{busy ? "Creating…" : "Create task"}</Button></>
    }>
      <form class="creative-task-form" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <Field label="What needs doing" value={fields.title} onInput={(v) => set({ title: v.slice(0, TASK_TITLE_MAX) })} disabled={busy} autoFocus onEnter={() => void create()} required />
        {p.where !== null && <div>
          <Select label="Who (optional)" value={fields.who} disabled={busy || !Array.isArray(people)} options={people === "loading" ? [{ value: "", label: "Finding the people here…" }] : whoOptions(list, p.me)} onChange={(v) => set({ who: v })} />
          {people === "failed" && <p role="status">The people here could not be read. You can still make the task, for nobody yet. <LinkButton size="inline" onClick={load}>Try again</LinkButton></p>}
        </div>}
        <Field label="When (optional)" type="date" value={fields.due} disabled={busy} onInput={(v) => set({ due: v })} />
        <details class="set-disc" open={p.more}>
          <summary>Notes, with the session it came from</summary>
          <TextArea ariaLabel="Notes" rows={3} value={fields.notes} maxLength={NOTES_MAX} disabled={busy} onInput={(v) => set({ notes: v })} />
        </details>
        {p.where !== null && <p data-tells>Everyone in {p.where} can see it on the Board.{who && who.id !== p.me ? ` ${who.name} will be told it is theirs.` : ""}</p>}
        {taken && <p role="status">{takenWords(taken, p.me)}</p>}
        {p.gone && !taken && <p role="status">This card is no longer on the board, so a task cannot be linked to it. Copy the words you want to keep.</p>}
        {p.readonly && !p.gone && !taken && <p role="status">You can only view this session now, so you cannot make a task from it.</p>}
        <ErrorNote error={problem} />
      </form>
    </Dialog>
  );
}

// ------------------------------------------------------------------ the session

export interface UseCardTasks {
  room: Room<Item> | null;
  /** Everything the room holds, once `ready`. */
  entries: readonly TaskEntry[]; ready: boolean;
  /** The session, for the notes of a task and its way back. */
  back: SessionBack; me: Person; readonly: boolean;
  /** Said to a screen reader; shown as a line at the top; a failure shown there. */
  said(text: string): void; tell(text: string): void; failed(text: string): void;
  /** Gives a card the keyboard. */
  focus(card: string): void;
  /** What the card's notes and checklist say (cardDetails.ts): they go in the task's notes. */
  details?(card: string): string;
}

/** Who gets a card's task, when, and what else it says. */
export interface TaskAsk {
  /** An address the Board takes. */
  to?: string; due?: string;
  /** Who it is for by name, for the notes when the Board has nobody for them. */
  name?: string;
  labels?: string[];
  /** Who the card's action item is to name from now on; left out, it stays as it is. */
  owner?: Person | null;
}

/** What making several at once needs of the Board (MakeTasks.tsx); held through the whole run, so it is all on the Board it began on. */
export interface BoardMaking {
  /** As the dialog has it: null on this device's own Board. */
  where: string | null; me: string;
  people(): Promise<TaskPerson[]>;
  taskOf(card: string): CardTaskHere | undefined;
  /** Where a card's task stands, in the chip's words. */
  standsAt(card: string): string;
  /** Who and when the card says. */
  says(card: string): Says;
  /** One task with the words the dialog would start with. */
  make(card: string, ask: TaskAsk): Promise<Outcome>;
  /** Changes a task on the Board and looks at it again. */
  change(task: string, patch: { assignee?: string | null; due?: string | null }): Promise<void>;
  open(task: string): void;
}

/** Makes the one task of a card, on the Board at `place`, with the way back to that very card, and lets its action item say who and when as
 *  the task does. The session's own dialog and sheet come here, and so does the list over all sessions (Library.tsx). */
export async function taskFromCard({ room, place, back, card, words, ask, me, current }: {
  room: Room<Item>; place: TaskPlace; back: SessionBack; card: string; words: { title: string; notes: string }; ask: TaskAsk; me: Person;
  /** This is still where the person pressed. */
  current(): boolean;
}): Promise<Outcome> {
  // The way back to this very card, which the task keeps as a link.
  const work = CARD_ID.test(card) ? cardWork(back, card) : undefined;
  const input = (to?: string): NewTask => {
    const notes = [words.notes.trim(), !to && ask.name ? `For ${ask.name}.` : ""].filter(Boolean).join("\n");
    return { title: words.title, ...(notes ? { notes } : {}), ...(to ? { assignee: to } : {}), ...(ask.due ? { due: ask.due } : {}), ...(ask.labels ? { labels: ask.labels } : {}) };
  };
  const out = await makeCardTask({
    room: room as unknown as TaskRoom, card, by: me, input: input(ask.to), ...(ask.to && ask.name ? { spare: input() } : {}),
    read: () => boardNow(place),
    create: (task) => mini.call(CREATE_TASK, { ...task, ...(work ? { work } : {}) }, { ...inPlace(place), timeoutMs: CREATE_MS }),
    current,
  });
  // The card's action item says who and when as its task does.
  const e = out.is === "made" ? room.get(actionId(card)) : undefined, item = e?.value;
  if (e && item?.t === "todo") {
    const next = { ...item, due: ask.due || null, ...(ask.owner === undefined ? {} : { owner: ask.owner }) };
    if (JSON.stringify(next) !== JSON.stringify(item)) await room.update(actionId(card), next, { ifSeq: e.seq }).catch(() => { /* someone just changed it */ });
  }
  return out;
}
/** The people a task on this Board can be given to. */
export async function peopleOn(place: TaskPlace): Promise<TaskPerson[]> {
  const list = readPeople(await mini.call<unknown>(LIST_PEOPLE, {}, { ...inPlace(place), timeoutMs: 15_000 }));
  if (!list) throw new Error("No list of people.");
  return list;
}

/** The session's tasks: `value` for `CardTasksProvider` around its board, the dialog while one is being made, and `many` where this
 *  person can make tasks on a Board. */
export function useCardTasks(o: UseCardTasks): { value: CardTasks; dialog: preact.ComponentChild; many: BoardMaking | null } {
  const { room, me } = o, scope = room?.scope as CollabScope | undefined;
  const place = useMemo(() => (o.ready ? taskPlace(scope) : undefined), [scope?.key, scope?.account, o.ready]);
  const [tick, redraw] = useReducer((n: number) => n + 1, 0);
  const entries = o.ready ? o.entries : NO_ENTRIES;
  // Only the tasks of cards that are still here, and the same map as before while none of them changed: a vote redraws no chip.
  const last = useRef<{ key: string; links: Map<string, CardTaskHere>; sent: ReturnType<typeof sentOf> }>({ key: "[[],[]]", links: new Map(), sent: new Map() });
  const { links, sent } = useMemo(() => {
    const now = tasksOf(entries, roomNow()), old = sentOf(entries), key = JSON.stringify([[...now], [...old]]);
    if (key !== last.current.key) last.current = { key, links: now, sent: old };
    return last.current;
  }, [entries, tick]);
  const wanted = useMemo(() => [...links.values(), ...sent.values()].flatMap((l) => (l.state === "made" ? [l.task] : [])), [links, sent]);
  const reads = useBoardReads(place, wanted);
  // A card someone took and never finished is offered again when its time is up.
  const free = nextFree(entries, roomNow());
  useEffect(() => {
    if (free === null) return;
    const timer = setTimeout(() => redraw(undefined as never), Math.max(free - roomNow(), 0) + 1000);
    return () => clearTimeout(timer);
  }, [free]);

  // Chips wait for the first look at the Board, and arrive only after it.
  const looked = useRef<Room<Item> | null>(null);
  if (o.ready && reads.installed && wanted.every((t) => reads.tried.has(t))) looked.current = room;
  const isLooked = room !== null && looked.current === room;
  const waiting = place !== undefined && !isLooked && !wanted.every((t) => reads.tried.has(t));
  const now = useRef({ ...o, links, sent, reads, place });
  now.current = { ...o, links, sent, reads, place };

  // The dialog is about one card of one session. What was typed is kept when it is closed while the task is being made, so a
  // refusal that comes after that loses nothing.
  const [asking, setAsking] = useState<{ card: string; start: TaskFields; suggest?: Says["who"]; more: boolean; room: Room<Item> } | null>(null);
  const kept = useRef(new Map<string, TaskFields>()), shownAsk = useRef(asking);
  shownAsk.current = asking;
  const close = () => { const card = asking?.card; setAsking(null); if (card) setTimeout(() => now.current.focus(card), 0); };
  /** The task a card has now: none when the Board says for certain that it was deleted. */
  const gone = (task: string): boolean => standing(now.current.reads.read, task).is === "gone";
  const taskOf = (card: string): CardTaskHere | undefined => [now.current.links.get(card), now.current.sent.get(card)].find((l) => l && !(l.state === "made" && gone(l.task)));
  const says = (r: Room<Item>, card: string): Says => {
    const c = r.get(card)?.value, item = r.get(actionId(card))?.value, when = r.get(whenId(card))?.value;
    // What people settled on the timeline comes before what the words of the card say.
    return c?.t === "card" ? cardSays(c, item?.t === "todo" ? item : saidBy(when?.t === "when" ? when : undefined), dayOf(Date.now())) : { due: null, who: () => null };
  };

  const value = useMemo<CardTasks>(() => {
    const shown = new Map<string, Shown>();
    if (isLooked && reads.installed) for (const card of links.keys()) {
      const l = taskOf(card);
      if (l?.state !== "made" || !reads.tried.has(l.task)) continue;
      const s = standing(reads.read, l.task);
      // Not known: where the card came from says more than "Task" does, and is on the card already.
      if (l.from && s.is !== "known") continue;
      shown.set(card, { task: l.task, title: (s.is === "known" && s.state.title) || l.title, standing: s, ...(l.from ? { from: true } : {}) });
    }
    const open = (task: string) => { const { place: at, failed } = now.current, why = at && openTask(at, task); if (why) failed(why); };
    return {
      shown, looked: isLooked, waiting, open, gone, task: taskOf,
      act(card) {
        const { room: r, reads: rd, readonly, back } = now.current, has = taskOf(card), c = r?.get(card)?.value;
        if (!r || !rd.installed || !now.current.place) return null;
        if (has?.state === "made") return { label: OPEN_ITS_TASK, run: () => open(has.task) };
        if (readonly || c?.t !== "card") return null;
        return { label: MAKE_A_TASK, run: () => {
          const { more, ...words } = cardTaskWords(c.text, back.title, now.current.details?.(card)), was = kept.current.get(card);
          const start = was ?? { ...words, who: "", due: says(r, card).due ?? "" };
          setAsking({ card, more: more || !!was, room: r, start, ...(was ? {} : { suggest: (people) => says(r, card).who(people) }) });
        } };
      },
    };
  }, [links, sent, reads, isLooked, waiting, o.readonly]);

  const make = (r: Room<Item>, at: TaskPlace, back: SessionBack, card: string, words: { title: string; notes: string }, ask: TaskAsk): Promise<Outcome> =>
    taskFromCard({ room: r, place: at, back, card, words, ask, me, current: () => now.current.room === r });
  const create = async (fields: TaskFields, owner?: Person | null): Promise<Outcome> => {
    const at = now.current.place;
    if (!asking || !at) return { is: "gone" };
    const { card, room: r } = asking;
    kept.current.set(card, fields);
    const out = await make(r, at, o.back, card, fields, { due: fields.due, owner, ...(fields.who ? { to: addressOf(fields.who) } : {}) });
    if (now.current.room !== r) return out;
    const still = shownAsk.current === asking;
    if (out.is === "made") {
      kept.current.delete(card);
      if (still) close();
      if (out.found) now.current.tell(TASK_FOUND); else now.current.said(TASK_MADE);
    } else if (!still && out.is !== "gone") now.current.failed(out.is === "taken" ? "No task was made: someone else made one from that card first." : out.why);
    return out;
  };

  const label = scope?.label, where = place?.context ? oneLine(label?.project ?? label?.workspace ?? "this workspace") : null;
  const people = async (): Promise<TaskPerson[]> => {
    if (!place) throw new Error("No list of people.");
    return peopleOn(place);
  };
  const dialog = asking && asking.room === room && place ? (
    <MakeTaskDialog key={asking.card} start={asking.start} suggest={asking.suggest} more={asking.more} me={me.id} where={where}
      taken={taskOf(asking.card)} gone={room.get(asking.card) === undefined} readonly={o.readonly} people={people} create={create} open={value.open} onClose={close} />
  ) : null;
  const many: BoardMaking | null = room && place && reads.installed && !o.readonly ? {
    where, me: me.id, people, taskOf, open: value.open,
    standsAt: (card) => standingWords(value.shown.get(card)?.standing ?? { is: "unknown" }),
    says: (card) => says(room, card),
    make: async (card, ask) => {
      const c = room.get(card)?.value;
      if (c?.t !== "card") return { is: "gone" };
      const out = await make(room, place, o.back, card, cardTaskWords(c.text, o.back.title, o.details?.(card)), ask);
      if (out.is === "made") kept.current.delete(card);
      return out;
    },
    change: async (task, patch) => { await mini.call(UPDATE_TASK, { id: task, ...patch }, { ...inPlace(place), timeoutMs: CREATE_MS }); now.current.reads.again(); },
  } : null;
  return { value, dialog, many };
}
const NO_ENTRIES: readonly TaskEntry[] = [];
