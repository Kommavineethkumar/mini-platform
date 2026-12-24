// Who has room (Labs): the board's open tasks by person, over the board, beside the next two weeks as people share them in
// Schedule: days away and time taken (roomAhead.ts). It follows the board's live tasks. The one thing it
// changes is who has a task, whoever has it now, through the board's own save (Board.tsx `handTask`), with an undo.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, EmptyPanel, IconButton, Listbox, useFieldId, useFocusScope } from "@mini/kit";
import { mini } from "@mini/sdk";
import { userAddress, type Address } from "@mini/types";
import type { ComponentChildren } from "preact";
import type { Column, Ctx, MyTask, Person, Task } from "./core";
import { AssigneeMark } from "./parts";
import { LabCard } from "./LabCard";
import { RoomDayOpen, RoomHead, RoomStrip, moveDays } from "./RoomDays";
import type { BoardApi } from "./portal";
import { SLICES, loadWords, roomOf, sliceWords } from "./room";
import type { RoomRow, Slice } from "./room";
import { asOfDay, awayLine, awayWhenDue, daysShown } from "./roomAhead";
import type { Ahead, RoomDay } from "./roomAhead";
import { elsewhereWords, whereOf } from "./roomElsewhere";
import { openElsewhere } from "./openElsewhere";
import { useElsewhere } from "./useElsewhere";
import { useRoomAhead } from "./useRoomAhead";

/** Unassigned tasks shown before "Show n more". */
const LIST_CAP = 6;

export interface WhoHasRoomProps {
  api: Pick<BoardApi, "orgTasks">; ctx: Ctx;
  tasks: Task[]; columns: Column[]; doneColumn: string | undefined; people: Person[]; meId: string; today: string;
  where: string; filtering: boolean; stale: boolean; canWrite: boolean;
  /** Saves who has a task. Null when it was not saved; the board has then said why and read itself again. */
  onHand: (t: Task, to: Address | null) => Promise<Task | null>;
  /** What was changed of this task is only on this device so far. */
  waits?: (id: string) => boolean;
  onOpen: (t: Task) => void;
  onClose: () => void;
}

export function WhoHasRoom(p: WhoHasRoomProps) {
  const root = useRef<HTMLElement>(null);
  const close = useRef(p.onClose);
  close.current = p.onClose;
  useFocusScope(root, { onEscape: () => close.current(), trap: true, first: ".tb-lab-head button" });
  const room = useMemo(() => roomOf({ tasks: p.tasks, columns: p.columns, doneColumn: p.doneColumn, people: p.people, meId: p.meId, today: p.today }),
    [p.tasks, p.columns, p.doneColumn, p.people, p.meId, p.today]);
  const columnNames = useMemo(() => new Map(p.columns.map((c) => [c.id, c.name])), [p.columns]);
  const [shown, setShown] = useState<Shown | null>(null);
  const { ahead, asking, unopened } = useRoomAhead(p.people, p.meId, p.today);
  const elsewhere = useElsewhere(p.api, p.ctx, p.people, p.tasks);
  const othersOf = (r: RoomRow): readonly MyTask[] => (r.here ? elsewhere?.by.get(r.key.replace(/^user:/, "")) : undefined) ?? NONE;
  const days = useMemo(() => daysShown(p.today, [...room.people.flatMap((r) => r.open), ...[...(elsewhere?.by.values() ?? [])].flat()], ahead), [p.today, room, ahead, elsewhere]);
  /** The day Tab comes to: the one last used, else the first of the first person. */
  const [stop, setStop] = useState<{ key: string; day: string } | null>(null);
  const at = stop && days.some((d) => d.day === stop.day) && room.people.some((r) => r.key === stop.key) ? stop : { key: room.people[0]?.key ?? "", day: p.today };
  const [all, setAll] = useState(false);

  // ---- handing a task over
  const pending = useRef(new Set<string>());
  const [, repaint] = useState(0);
  const [said, setSaid] = useState<{ text: string; undo?: Handed; /** It waits on this device: who gets it, by name. */ waits?: { id: string; to: Address; name: string } } | null>(null);
  const status = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const save = async (t: Task, to: Address | null): Promise<Task | null> => {
    if (pending.current.has(t.id)) return null;
    pending.current.add(t.id);
    repaint((n) => n + 1);
    try { return await p.onHand(t, to); }
    finally { pending.current.delete(t.id); if (live.current) repaint((n) => n + 1); }
  };
  const hand = async (t: Task, to: Address, name: string) => {
    setSaid(null);
    const saved = await save(t, to);
    if (!saved || !live.current) return;
    // Back to a bot would set it to work again, and someone who left cannot be given it: those are for the task itself.
    const from = t.assignee ?? null, before = options.find((o) => o.value === from);
    const waits = !!p.waits?.(t.id);
    setSaid({ text: waits ? `“${saved.title}” goes to ${name} once you are online.` : `“${saved.title}” is with ${name} now.`, ...(waits ? { waits: { id: t.id, to, name } } : {}), ...(from && !before ? {} : { undo: { id: t.id, to, from, was: before?.label ?? "" } }) });
  };
  // Back online it was sent, or a teammate was first: then the board says so, and this no longer does.
  const waited = said?.waits, over = !!waited && !p.waits?.(waited.id);
  useEffect(() => {
    if (!waited || !over) return;
    const t = p.tasks.find((x) => x.id === waited.id);
    setSaid((s) => (s?.waits !== waited ? s : t?.assignee === waited.to ? { text: `“${t.title}” is with ${waited.name} now.`, ...(s.undo ? { undo: s.undo } : {}) } : null));
  }, [over, waited, p.tasks]);
  const undo = async (u: Handed) => {
    const t = p.tasks.find((x) => x.id === u.id);
    if (!t || t.assignee !== u.to) { setSaid({ text: "This task has changed hands since, so it was not taken back." }); return; }
    if (p.doneColumn && t.column === p.doneColumn) { setSaid({ text: "It is finished now, so it was left as it is." }); return; }
    const saved = await save(t, u.from);
    if (saved && live.current) setSaid({ text: p.waits?.(t.id) ? "It is taken back once you are online." : u.from ? `“${saved.title}” is with ${u.was} again.` : `“${saved.title}” is unassigned again.` });
  };
  // The row that was pressed goes with its task: focus moves to what happened instead of falling to the page.
  useEffect(() => { if (said && !root.current?.contains(document.activeElement)) status.current?.focus({ preventScroll: true }); }, [said]);

  const options = useMemo(() => room.people.flatMap((r) => {
    const person = r.here ? p.people.find((x) => `user:${x.id}` === r.key) : undefined;
    const to = person && userAddress(person.id);
    return person && to ? [{ value: to as string, label: r.name, id: person.id, load: [r.open.length ? loadWords(r) : "Nothing open here", ...(othersOf(r).length ? [elsewhereWords(othersOf(r).length)] : [])].join(", ") }] : [];
  }), [room, p.people, elsewhere]);
  /** The choice of who gets a task, beside it: how much each has open, and whether they are away when it is due. */
  const handTo = (t: Task) => {
    const list = p.canWrite ? options.filter((o) => o.value !== t.assignee) : [];
    return list.length === 0 ? null : (
      <Listbox ariaLabel={`Hand “${t.title}” to`} placeholder="Hand to…" value="" disabled={pending.current.has(t.id)} width={150} menuWidth={380}
        options={list.map((o) => ({ value: o.value, label: o.label, sub: [awayWhenDue(o.id, t.due, ahead, p.today), o.load].filter(Boolean).join(" · ") }))}
        onChange={(v) => { const to = list.find((o) => o.value === v); if (to) void hand(t, to.value as Address, to.label); }} />
    );
  };
  const list = all || room.unassigned.length <= LIST_CAP + 1 ? room.unassigned : room.unassigned.slice(0, LIST_CAP);
  /** A task in a list under a person. One on another board says which, and opens there: it is handed on where it lives. */
  const card = (t: Task) => ("scope" in t
    ? <LabCard plain task={t} columnName={whereOf(t as MyTask)} today={p.today} onOpen={() => { openElsewhere(p.ctx, t as MyTask); }} />
    : <><LabCard plain task={t} columnName={columnNames.get(t.column) ?? ""} today={p.today} onOpen={p.onOpen} />{handTo(t)}</>);
  const rowProps = { today: p.today, card, onShow: (next: Shown) => setShown((cur) => (cur && sameShown(cur, next) ? null : next)) };

  return (
    <section ref={root} class="tb-lab whr" role="dialog" aria-modal="true" aria-label="Who has room" tabIndex={-1}>
      <header class="tb-lab-head">
        <h2 class="tb-lab-h">Who has room</h2>
        <span class="tb-lab-where muted ell">{p.where}</span>
        <IconButton icon="x" label="Close Who has room" shortcut="Esc" onClick={p.onClose} />
      </header>
      {/* Always there, so its words are read out as they come: a status that was hidden until then is often passed over. */}
      <span class="sr-only" role="status">{said?.text ?? ""}</span>
      <div ref={status} class="whr-said" tabIndex={-1} hidden={!said}>
        {said && <><span>{said.text}</span>{said.undo && <Button size="sm" disabled={pending.current.has(said.undo.id)} onClick={() => { if (said.undo) void undo(said.undo); }}>Undo</Button>}</>}
      </div>
      <div class="wb-body">
        <div class="whr-in">
          <p class="whr-note muted">This counts tasks on {elsewhere ? "this board and on the others you can open" : "this board only"}{ahead ? ", beside what people share in Schedule" : ""}. It does not know how big they are, or what {elsewhere ? "else anyone has on" : "anyone is doing elsewhere"}.
            {elsewhere && elsewhere.missed.size > 0 && ` Other boards could not be read for ${elsewhere.missed.size === 1 ? "one person" : `${elsewhere.missed.size} people`}.`}
            {p.filtering && " It shows every task: the board's filters do not apply here."}
            {p.stale && " The board could not refresh, so this is the last confirmed board."}</p>

          <section class="wb-sec" aria-label="Unassigned tasks">
            <h3>Unassigned <span class="num muted">{room.unassigned.length}</span></h3>
            {room.unassigned.length === 0
              ? <p class="wb-sec-hint muted">Every open task on this board has someone.</p>
              : <>
                <p class="wb-sec-hint muted">{p.canWrite ? "Hand a task to someone here, and they get the board's usual notice. A task that has somebody already is handed on from their row. To give one to a bot, open the task." : "You can view this board but not change it."}</p>
                <ul>{list.map((t) => (
                  <li key={t.id} class="whr-free">
                    <LabCard task={t} columnName={columnNames.get(t.column) ?? ""} today={p.today} onOpen={p.onOpen} />
                    {handTo(t)}
                  </li>
                ))}</ul>
                {list.length < room.unassigned.length && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>Show {room.unassigned.length - list.length} more</Button>}
              </>}
          </section>

          <section class="wb-sec" aria-label="People">
            <h3>People</h3>
            {room.people.length === 0 ? <EmptyPanel size="inline" icon={null} class="tb-flush" title="Nobody is listed on this board." />
              : <>
                <p class="wb-sec-hint muted">{ahead ? "By name. Days show time away, hours busy and tasks due. A blank day has nothing shared, so ask first."
                  : asking ? "By name. Days show the tasks due."
                  : unopened ? "By name. Days show the tasks due. To see who is away or busy too, open this team's Schedule once on this computer."
                  : "By name. Days show the tasks due. Schedule could not say who is away or busy."}</p>
                {ahead?.asOf && <p class="wb-sec-hint muted">What people share is from {asOfDay(ahead.asOf)}. Open Schedule to bring it up to date.</p>}
                {(unopened || ahead?.asOf) && <Button size="sm" onClick={() => mini.ui.openView({ app: "dev.mini.schedule", view: "main" })}>Open Schedule</Button>}
                {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys of the days inside it */}
                <div class="whr-people" onKeyDown={(e) => moveDays(e, days.length)}>
                  <RoomHead days={days} />
                  <ul class="whr-rows">{room.people.map((r) => <Row key={r.key} row={r} others={othersOf(r)} shown={shown?.key === r.key ? shown : null} {...rowProps}
                    plan={{ days, ahead, stop: at.key === r.key ? at.day : null, onStop: (day) => { if (at.key !== r.key || at.day !== day) setStop({ key: r.key, day }); } }} />)}</ul>
                </div>
              </>}
          </section>

          {room.bots.length > 0 && <section class="wb-sec" aria-label="Bots and agents">
            <h3>Bots and agents</h3>
            <ul class="whr-rows">{room.bots.map((r) => <Row key={r.key} row={r} shown={shown?.key === r.key ? shown : null} {...rowProps} />)}</ul>
          </section>}
        </div>
      </div>
    </section>
  );
}

/** A hand-over that can be taken back: who has it now, and who had it before (nobody: null), by address and in words. */
interface Handed { id: string; to: Address; from: Address | null; was: string }
/** What is open under a row: the tasks behind a number, or one day. */
type Shown = { key: string; slice: Slice | "others" } | { key: string; day: string };
const NONE: readonly MyTask[] = [];
const sameShown = (a: Shown, b: Shown): boolean => a.key === b.key && ("day" in a ? "day" in b && a.day === b.day : "slice" in b && a.slice === b.slice);
interface RowPlan { days: readonly RoomDay[]; ahead: Ahead | null; stop: string | null; onStop: (day: string) => void }

function Row({ row, others = NONE, shown, plan, today, card, onShow }: {
  row: RoomRow; /** What they have open on other boards. */ others?: readonly MyTask[]; shown: Shown | null; /** Left out for a bot, which has no days. */ plan?: RowPlan; today: string; card: (t: Task) => ComponentChildren; onShow: (next: Shown) => void;
}) {
  const id = useFieldId("whr");
  const nums = [...SLICES.map((s) => ({ slice: s as Slice | "others", tasks: row[s] as readonly Task[], words: sliceWords(s, row[s].length) })), { slice: "others" as const, tasks: others, words: elsewhereWords(others.length) }].filter((n) => n.tasks.length > 0);
  const open = others.length ? [...row.open, ...others] : row.open;
  const slice = shown && "slice" in shown ? shown.slice : null, day = shown && "day" in shown ? shown.day : null;
  const list = nums.find((n) => n.slice === slice);
  const person = row.here ? row.key.replace(/^user:/, "") : null;
  const away = plan && person ? awayLine(person, plan.ahead, today) : "";
  return (
    <li class="whr-row" data-days={plan ? "" : undefined}>
      <AssigneeMark task={row.mark} size={28} />
      <div class="whr-main">
        <div class="whr-name">{row.name}</div>
        {away && <div class="whr-away">{away}</div>}
        {row.open.length === 0 && <div class="whr-none muted">Nothing open on this board</div>}
        {nums.length > 0 && <div class="whr-nums">{nums.map((n) => (
          <button key={n.slice} type="button" class="whr-num" aria-label={`${row.name}: ${n.words}`} aria-expanded={slice === n.slice} aria-controls={slice === n.slice ? id : undefined} onClick={() => onShow({ key: row.key, slice: n.slice })}>{n.words}</button>
        ))}</div>}
      </div>
      {plan && <RoomStrip name={row.name} id={person} open={open} days={plan.days} ahead={plan.ahead} shown={day} stop={plan.stop} panel={id} onStop={plan.onStop} onDay={(d) => onShow({ key: row.key, day: d })} />}
      {list && <ul id={id} class="whr-tasks" aria-label={`${row.name}: ${list.words}`}>
        {list.tasks.map((t) => <li key={t.id} class="whr-free">{card(t)}</li>)}
      </ul>}
      {plan && day && plan.days.some((d) => d.day === day) && <RoomDayOpen panel={id} name={row.name} id={person} day={day} today={today} open={open} ahead={plan.ahead} card={card} />}
    </li>
  );
}
