// Who has room (Labs): the board's open tasks by person, over the board. It follows the board's live tasks. The one thing it
// changes is who has a task, from the unassigned list, through the board's own save (Board.tsx `handTask`), with an undo.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, EmptyPanel, IconButton, Listbox, useFieldId, useFocusScope } from "@mini/kit";
import { userAddress, type Address } from "@mini/types";
import type { Column, Person, Task } from "./core";
import { AssigneeMark } from "./parts";
import { LabCard } from "./LabCard";
import { SLICES, loadWords, roomOf, sliceWords } from "./room";
import type { RoomRow, Slice } from "./room";

/** Unassigned tasks shown before "Show n more". */
const LIST_CAP = 6;

export interface WhoHasRoomProps {
  tasks: Task[]; columns: Column[]; doneColumn: string | undefined; people: Person[]; meId: string; today: string;
  where: string; filtering: boolean; stale: boolean; canWrite: boolean;
  /** Saves who has a task. Null when it was not saved; the board has then said why and read itself again. */
  onHand: (t: Task, to: Address | null) => Promise<Task | null>;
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
  const [shown, setShown] = useState<{ key: string; slice: Slice } | null>(null);
  const [all, setAll] = useState(false);

  // ---- handing a task over
  const pending = useRef(new Set<string>());
  const [, repaint] = useState(0);
  const [said, setSaid] = useState<{ text: string; undo?: { id: string; to: Address } } | null>(null);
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
    if (saved && live.current) setSaid({ text: `“${saved.title}” is with ${name} now.`, undo: { id: t.id, to } });
  };
  const undo = async (u: { id: string; to: Address }) => {
    const t = p.tasks.find((x) => x.id === u.id);
    if (!t || t.assignee !== u.to) { setSaid({ text: "This task has changed hands since, so it was not taken back." }); return; }
    const saved = await save(t, null);
    if (saved && live.current) setSaid({ text: `“${saved.title}” is unassigned again.` });
  };
  // The row that was pressed goes with its task: focus moves to what happened instead of falling to the page.
  useEffect(() => { if (said && !root.current?.contains(document.activeElement)) status.current?.focus({ preventScroll: true }); }, [said]);

  const options = useMemo(() => room.people.flatMap((r) => {
    const person = r.here ? p.people.find((x) => `user:${x.id}` === r.key) : undefined;
    const to = person && userAddress(person.id);
    return to ? [{ value: to as string, label: r.name, sub: loadWords(r) }] : [];
  }), [room, p.people]);
  const list = all || room.unassigned.length <= LIST_CAP + 1 ? room.unassigned : room.unassigned.slice(0, LIST_CAP);
  const rowProps = { most: room.most, columnNames, today: p.today, onOpen: p.onOpen, onShow: (key: string, slice: Slice) => setShown((cur) => (cur?.key === key && cur.slice === slice ? null : { key, slice })) };

  return (
    <section ref={root} class="tb-lab whr" role="dialog" aria-modal="true" aria-label="Who has room" tabIndex={-1}>
      <header class="tb-lab-head">
        <h2 class="tb-lab-h">Who has room</h2>
        <span class="tb-lab-where muted ell">{p.where}</span>
        <IconButton icon="x" label="Close Who has room" shortcut="Esc" onClick={p.onClose} />
      </header>
      <div class="wb-body">
        <div class="whr-in">
          <p class="whr-note muted">This counts tasks on this board only. It does not know how big they are, or what anyone is doing elsewhere.
            {p.filtering && " It shows every task: the board's filters do not apply here."}
            {p.stale && " The board could not refresh, so this is the last confirmed board."}</p>

          <section class="wb-sec" aria-label="Unassigned tasks">
            <h3>Unassigned <span class="num muted">{room.unassigned.length}</span></h3>
            <div ref={status} class="whr-said" role="status" tabIndex={-1} hidden={!said}>
              {said && <><span>{said.text}</span>{said.undo && <Button size="sm" disabled={pending.current.has(said.undo.id)} onClick={() => { if (said.undo) void undo(said.undo); }}>Undo</Button>}</>}
            </div>
            {room.unassigned.length === 0
              ? <p class="wb-sec-hint muted">Every open task on this board has someone.</p>
              : <>
                <p class="wb-sec-hint muted">{p.canWrite ? "Hand a task to someone here, and they get the board's usual notice. To give one to a bot, open the task." : "You can view this board but not change it."}</p>
                <ul>{list.map((t) => (
                  <li key={t.id} class="whr-free">
                    <LabCard task={t} columnName={columnNames.get(t.column) ?? ""} today={p.today} onOpen={p.onOpen} />
                    {p.canWrite && options.length > 0 && <Listbox ariaLabel={`Hand “${t.title}” to`} placeholder="Hand to…" value="" options={options} disabled={pending.current.has(t.id)} width={150}
                      onChange={(v) => { const to = options.find((o) => o.value === v); if (to) void hand(t, to.value as Address, to.label); }} />}
                  </li>
                ))}</ul>
                {list.length < room.unassigned.length && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>Show {room.unassigned.length - list.length} more</Button>}
              </>}
          </section>

          <section class="wb-sec" aria-label="People">
            <h3>People</h3>
            {room.people.length === 0 ? <EmptyPanel size="inline" icon={null} class="tb-flush" title="Nobody is listed on this board." />
              : <>
                <p class="wb-sec-hint muted">By name. A bar shows open tasks, and its darker part is what is in progress. Press a number to see the tasks.</p>
                <ul class="whr-rows">{room.people.map((r) => <Row key={r.key} row={r} shown={shown?.key === r.key ? shown.slice : null} {...rowProps} />)}</ul>
              </>}
          </section>

          {room.bots.length > 0 && <section class="wb-sec" aria-label="Bots and agents">
            <h3>Bots and agents</h3>
            <ul class="whr-rows">{room.bots.map((r) => <Row key={r.key} row={r} shown={shown?.key === r.key ? shown.slice : null} {...rowProps} />)}</ul>
          </section>}
        </div>
      </div>
    </section>
  );
}

function Row({ row, most, shown, columnNames, today, onShow, onOpen }: {
  row: RoomRow; most: number; shown: Slice | null; columnNames: Map<string, string>; today: string; onShow: (key: string, slice: Slice) => void; onOpen: (t: Task) => void;
}) {
  const id = useFieldId("whr");
  const slices = SLICES.filter((s) => row[s].length > 0);
  const list = shown ? row[shown] : [];
  return (
    <li class="whr-row">
      <AssigneeMark task={row.mark} size={28} />
      <div class="whr-main">
        <div class="whr-name">{row.name}</div>
        {slices.length === 0 ? <div class="whr-none muted">Nothing open on this board</div>
          : <div class="whr-nums">{slices.map((s) => (
              <button key={s} type="button" class="whr-num" aria-label={`${row.name}: ${sliceWords(s, row[s].length)}`} aria-expanded={shown === s} aria-controls={shown === s ? id : undefined} onClick={() => onShow(row.key, s)}>{sliceWords(s, row[s].length)}</button>
            ))}</div>}
      </div>
      <div class="whr-bar" aria-hidden="true">
        {row.open.length > 0 && <span class="whr-fill" style={{ width: `${(row.open.length / Math.max(1, most)) * 100}%` }}><i class="whr-busy" style={{ width: `${(row.progress.length / row.open.length) * 100}%` }} /></span>}
      </div>
      {list.length > 0 && shown && <ul id={id} class="whr-tasks" aria-label={`${row.name}: ${sliceWords(shown, list.length)}`}>
        {list.map((t) => <li key={t.id}><LabCard plain task={t} columnName={columnNames.get(t.column) ?? ""} today={today} onOpen={onOpen} /></li>)}
      </ul>}
    </li>
  );
}
