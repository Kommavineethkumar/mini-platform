// The board in rows (rows.ts): the columns stay where they are, and each person, label, milestone, due date or value of a field has a
// row across them. The names of the columns and the row that is being read stay in sight while the page scrolls. A row folds to one
// line that still says what it holds. A card held over a cell shows where it would land; over a row's name it goes to that row and
// keeps its column; and the rows with no task wait in a tray at the foot for as long as a card is held.
// Board.tsx draws the cards, the names of the columns and the form for a new task, and saves what a drop asks for.
import type { ComponentChildren, JSX, RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Avatar, Icon, IconButton } from "@mini/kit";
import { useViewPlace } from "@mini/kit/src/viewPlace";
import { edgeScroll, type EdgeScroll } from "@mini/sdk/dragging";
import { labelHue } from "./cardColor";
import { colorHue, indexFromY, type Column, type Task } from "./core";
import { useLineGlide } from "./boardMotion";
import { shortDay } from "./plan";
import { dueRow, type Lane, type LaneMark, type RowBy } from "./rows";
import "./lanes.css";

/** Cards a cell draws at first, and how many more each press brings. */
export const CELL_FIRST = 12, CELL_MORE = 24;

const tasksWord = (n: number): string => `${n} ${n === 1 ? "task" : "tasks"}`;

/** The face, colour or icon before a row's name. The name says the same in words. */
export function LaneSign({ mark, size = 22 }: { mark: LaneMark; size?: number }) {
  if (mark.kind === "person") return <Avatar name={mark.name} size={size} />;
  if (mark.kind === "agent") return <span class="agent-av" style={{ width: size, height: size }} aria-hidden="true"><Icon name="agent" size={Math.round(size * 0.6)} /></span>;
  if (mark.kind === "color" || mark.kind === "tone") return <span class="ln-dot" style={{ "--hue": mark.kind === "color" ? colorHue(mark.color) : labelHue(mark.name) } as JSX.CSSProperties} aria-hidden="true" />;
  if (mark.kind === "yes") return <span class="ln-ic" aria-hidden="true"><Icon name="check" size={13} /></span>;
  if (mark.kind === "milestone") return <span class="ln-ic" aria-hidden="true"><Icon name="flag" size={13} /></span>;
  if (mark.kind === "due") return <span class="ln-ic" data-due={mark.tone} aria-hidden="true"><Icon name={mark.tone === "overdue" ? "clock" : "cal"} size={13} /></span>;
  return <span class="ln-dot none" aria-hidden="true" />;
}

interface Over { lane: string; /** Null over a row's name: the card keeps its column. */ column: string | null; index: number; /** Why it cannot land there. */ no: string | null }

export interface LaneBoardProps {
  root: RefObject<HTMLDivElement>; onScroll: () => void;
  by: RowBy; lanes: readonly Lane[]; columns: readonly Column[]; doneColumn: string | undefined; today: string;
  folded: ReadonlySet<string>; onFold: (lane: Lane) => void; onFoldAll: (fold: boolean) => void;
  /** Rows with no task stand among the others. */ empties: boolean; onEmpties: () => void;
  head: (c: Column) => ComponentChildren; card: (t: Task, completed: boolean) => ComponentChildren;
  /** What is shown, as a string that changes with the search and the filters. */ view: string; filtered: boolean; nothingMatches: boolean;
  /** A card that has to be drawn, however many its cell holds. */ bring: string | null;
  /** The card that is held. */ held: string | null;
  onDrop: (id: string, lane: Lane, column: string | null, before: string | null, at: { x: number; y: number }) => void; onDropEnd: () => void;
  /** What the row holds besides a number of tasks, like "21 points"; "" for nothing. */ sum: (tasks: readonly Task[]) => string;
  canWrite: boolean; mayAdd: (column: string) => boolean;
  adding: { column: string; lane: string | null } | null; onAdd: (column: string, lane: string) => void; form: (c: Column, lane: Lane | null) => ComponentChildren;
}

export function LaneBoard(p: LaneBoardProps) {
  const { by, columns, lanes, held } = p;
  useViewPlace(p.root, p.view, p.filtered);
  const stands = (l: Lane) => l.tasks.length > 0 || p.adding?.lane === l.key;
  const shownLanes = p.empties ? lanes.filter((l) => stands(l) || !l.shut) : lanes.filter(stands), hidden = lanes.filter((l) => !stands(l) && !l.shut);
  const fromLane = held === null ? undefined : lanes.find((l) => l.tasks.some((t) => t.id === held));

  // ---- a held card
  const [over, setOver] = useState<Over | null>(null);
  const heldNow = useRef(held);
  heldNow.current = held;
  const now = useRef({ lanes, fromLane });
  now.current = { lanes, fromLane };
  const at = useRef({ x: 0, y: 0 }), frame = useRef(0), edge = useRef<EdgeScroll>();
  useEffect(() => () => { edge.current?.stop(); cancelAnimationFrame(frame.current); }, []);
  useEffect(() => { if (held === null) { edge.current?.stop(); cancelAnimationFrame(frame.current); frame.current = 0; setOver(null); } }, [held]);
  /** What is under a place of the window, whichever row last heard of the card: they move under a pointer that rests. */
  const under = (x: number, y: number): Over | null => {
    const hit = document.elementFromPoint?.(x, y)?.closest<HTMLElement>("[data-lane]"), lane = now.current.lanes.find((l) => l.key === hit?.dataset.lane);
    if (!hit || !lane || !p.root.current?.contains(hit)) return null;
    const own = lane.key === now.current.fromLane?.key, column = hit.dataset.col ?? null;
    if (column === null) return own ? null : { lane: lane.key, column, index: 0, no: lane.shut };
    const mids = [...hit.querySelectorAll<HTMLElement>("[data-task]")].filter((n) => n.dataset.task !== heldNow.current).map((n) => { const r = n.getBoundingClientRect(); return r.top + r.height / 2; });
    return { lane: lane.key, column, index: indexFromY(mids, y), no: own ? null : lane.shut };
  };
  const look = () => {
    const next = under(at.current.x, at.current.y);
    setOver((was) => (was === next || (was && next && was.lane === next.lane && was.column === next.column && was.index === next.index && was.no === next.no) ? was : next));
  };
  const onOver = (e: DragEvent) => {
    if (heldNow.current === null) return;
    at.current = { x: e.clientX, y: e.clientY };
    const hit = (e.target as Element | null)?.closest?.<HTMLElement>("[data-lane]"), lane = hit && now.current.lanes.find((l) => l.key === hit.dataset.lane);
    // Taken also where it cannot land: the row then says why, and the drop does nothing.
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = lane && (lane.key === now.current.fromLane?.key || !lane.shut) ? "move" : "none";
    frame.current ||= requestAnimationFrame(() => { frame.current = 0; if (heldNow.current !== null) look(); });
    const el = p.root.current;
    edge.current ??= edgeScroll(look);
    if (el) edge.current.over(e.clientX, e.clientY, [{ el, axis: "x" }, { el, axis: "y" }]);
  };
  const onDrop = (e: DragEvent) => {
    const id = heldNow.current;
    if (id === null) return;
    e.preventDefault();
    // The line is a preview. What is under the pointer at release is what counts.
    const to = under(e.clientX, e.clientY), lane = to && lanes.find((l) => l.key === to.lane);
    p.onDropEnd();
    if (!to || !lane || to.no) return;
    const cell = to.column === null ? [] : lane.tasks.filter((t) => t.column === to.column && t.id !== id);
    p.onDrop(id, lane, to.column, cell[to.index]?.id ?? null, { x: e.clientX, y: e.clientY });
  };

  // ---- how many cards each cell draws
  const [more, setMore] = useState<ReadonlyMap<string, number>>(new Map());
  const cellKey = (lane: string, column: string) => `${column}/${lane}`;
  const allFolded = shownLanes.length > 0 && shownLanes.every((l) => p.folded.has(l.key));
  const loose = p.adding && (p.adding.lane === null || !lanes.some((l) => l.key === p.adding?.lane)) ? p.adding : null;

  return (
    <section ref={p.root} class="lanes" aria-label={`Board in rows by ${by.name.toLowerCase()}`} data-mini-region="columns" data-mini-region-label="Board" data-held={held !== null ? "" : undefined}
      style={{ "--ln-n": columns.length } as JSX.CSSProperties} onScroll={p.onScroll} onDragOver={onOver} onDragEnter={onOver} onDrop={onDrop}>
      <div class="ln-heads">
        {columns.map((c) => <div key={c.id} class={`ln-colhead${c.id === p.doneColumn ? " completed" : ""}`}>{p.head(c)}</div>)}
      </div>
      {/* A new task that was not asked for from a row: it gets one when it is there. */}
      {loose && <div class="ln-cells ln-loose">{columns.map((c) => <div key={c.id} class="ln-cell" data-col={c.id} data-empty={c.id === loose.column ? undefined : ""}>{c.id === loose.column && p.form(c, null)}</div>)}</div>}
      {shownLanes.map((l) => (
        <LaneRow key={l.key} sum={p.sum(l.tasks)} lane={l} by={by} columns={columns} doneColumn={p.doneColumn} today={p.today} folded={p.folded.has(l.key)} onFold={() => p.onFold(l)} over={over?.lane === l.key ? over : null} held={held} bring={p.bring}
          drawn={(c) => more.get(cellKey(l.key, c)) ?? CELL_FIRST} onMore={(c, n) => setMore((m) => new Map(m).set(cellKey(l.key, c), n))}
          card={p.card} canWrite={p.canWrite} mayAdd={p.mayAdd} adding={p.adding?.lane === l.key ? p.adding.column : null} onAdd={p.onAdd} form={p.form} />
      ))}
      {!p.nothingMatches && (hidden.length > 0 || shownLanes.length > 1) && (
        <div class="ln-foot">
          {hidden.length > 0 && <button type="button" class="ln-quiet" aria-expanded={p.empties} onClick={p.onEmpties}>
            <Icon name={p.empties ? "down" : "right"} size={12} /> {p.empties ? "Hide rows with no tasks" : `${hidden.length} ${hidden.length === 1 ? "row" : "rows"} with no tasks`}
          </button>}
          {shownLanes.length > 1 && <button type="button" class="ln-quiet" onClick={() => p.onFoldAll(!allFolded)}>{allFolded ? "Open all rows" : "Fold all rows"}</button>}
        </div>
      )}
      {held !== null && !p.empties && hidden.length > 0 && <Tray lanes={hidden} over={over?.column === null ? over.lane : null} />}
    </section>
  );
}

/** The rows with no task, within reach of a card that is held. */
function Tray({ lanes, over }: { lanes: readonly Lane[]; over: string | null }) {
  return (
    <div class="ln-tray mini-settle-sm" aria-hidden="true">
      <span class="ln-tray-say">No tasks yet</span>
      {lanes.map((l) => <span key={l.key} class={`ln-chip${over === l.key ? " over" : ""}`} data-lane={l.key}><LaneSign mark={l.mark} size={18} /><span class="ell">{l.label}</span></span>)}
    </div>
  );
}

function LaneRow({ lane, sum, by, columns, doneColumn, today, folded, onFold, over, held, bring, drawn, onMore, card, canWrite, mayAdd, adding, onAdd, form }: Pick<LaneBoardProps, "by" | "columns" | "doneColumn" | "today" | "held" | "bring" | "card" | "canWrite" | "mayAdd" | "onAdd" | "form"> & {
  lane: Lane; sum: string; folded: boolean; onFold: () => void; over: Over | null; drawn: (column: string) => number; onMore: (column: string, n: number) => void; adding: string | null;
}) {
  const id = `ln-${by.id}-${lane.key || "none"}`.replace(/[^A-Za-z0-9_-]/g, "_");
  const cells = useMemo(() => new Map(columns.map((c) => [c.id, lane.tasks.filter((t) => t.column === c.id)])), [columns, lane.tasks]);
  const done = doneColumn ? cells.get(doneColumn)?.length ?? 0 : 0, total = lane.tasks.length;
  const late = lane.mark.kind === "due" ? 0 : lane.tasks.filter((t) => dueRow(t.due, today, t.column === doneColumn) === "overdue").length;
  const first = columns.find((c) => mayAdd(c.id)), whole = over !== null && over.column === null && !over.no;
  return (
    <section class={`ln${whole ? " over" : ""}${folded ? " folded" : ""}`} aria-labelledby={`${id}-t`} data-lane-row={lane.key}>
      <div class="ln-head" data-lane={lane.key} data-flip-key={`lane:${lane.key}`}>
        <div class="ln-head-in">
          <h3 class="ln-h"><button type="button" class="ln-fold" id={`${id}-t`} aria-expanded={!folded} aria-controls={folded ? undefined : id} onClick={onFold}>
            <span class="ln-chev" aria-hidden="true"><Icon name="right" size={12} /></span>
            <LaneSign mark={lane.mark} />
            <span class="ln-name">{lane.label}</span><span class="sr-only">, {tasksWord(total)}</span>
          </button></h3>
          <span class="ln-count num" aria-hidden="true">{total}</span>
          {sum && <span class="col-sum num">{sum}</span>}
          {total > 0 && doneColumn && <span class="ln-prog" role="img" aria-label={`${done} of ${total} done`} title={`${done} of ${total} done`} data-all={done === total ? "" : undefined}><i style={{ transform: `scaleX(${done / total})` }} /></span>}
          {late > 0 && <span class="ln-late num">{late} overdue</span>}
          {lane.due && <span class="ln-day">Due {shortDay(lane.due)}</span>}
          {over?.no && <span class="ln-no" role="status">{over.no}</span>}
          {folded && total > 0 && <span class="ln-sum">{columns.filter((c) => cells.get(c.id)?.length).map((c) => <span key={c.id}>{c.name} <b class="num">{cells.get(c.id)?.length}</b></span>)}</span>}
          {canWrite && !lane.shut && first && !folded && <span class="ln-plus"><IconButton icon="plus" size={14} label={`Add a task to ${lane.label}`} onClick={() => onAdd(first.id, lane.key)} /></span>}
        </div>
      </div>
      {!folded && <div class="ln-cells" id={id}>
        {columns.map((c) => {
          const tasks = cells.get(c.id) ?? [];
          return <Cell key={c.id} lane={lane} column={c} completed={c.id === doneColumn} tasks={tasks} limit={drawn(c.id)} onMore={(n) => onMore(c.id, n)} bring={bring} held={held} line={over && over.column === c.id && !over.no ? over.index : null}
            card={card} add={canWrite && !lane.shut && mayAdd(c.id) && adding !== c.id ? () => onAdd(c.id, lane.key) : undefined} form={adding === c.id ? form(c, lane) : null} />;
        })}
      </div>}
    </section>
  );
}

function Cell({ lane, column, completed, tasks, limit, onMore, bring, held, line, card, add, form }: {
  lane: Lane; column: Column; completed: boolean; tasks: readonly Task[]; limit: number; onMore: (n: number) => void; bring: string | null; held: string | null; line: number | null;
  card: LaneBoardProps["card"]; add: (() => void) | undefined; form: ComponentChildren;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLineGlide(ref, line);
  // A card that has to be there is drawn, and stays drawn.
  const need = bring === null ? 0 : tasks.findIndex((t) => t.id === bring) + 1;
  useLayoutEffect(() => { if (need > limit) onMore(need); }, [need > limit]);
  const n = Math.max(limit, need), left = tasks.length > n + 2 ? tasks.length - n : 0, items: ComponentChildren[] = [];
  const mark = <li key="drop" class="drop-line" aria-hidden="true" />;
  let k = 0;
  for (const t of left ? tasks.slice(0, n) : tasks) {
    if (t.id !== held) { if (line === k) items.push(mark); k++; }
    items.push(card(t, completed));
  }
  if (line !== null && line >= k) items.push(mark);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset lays its children out by rules of its own, and a section would make a landmark of every cell.
    <div ref={ref} class={`ln-cell${completed ? " completed" : ""}${line !== null ? " over" : ""}`} data-col={column.id} data-lane={lane.key} role="group" aria-label={`${column.name}, ${lane.label}, ${tasksWord(tasks.length)}`} data-empty={tasks.length || form ? undefined : ""}>
      {items.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
        <ul class="col-cards" role="list" aria-label={`Tasks in ${column.name}, ${lane.label}`}>{items}</ul>
      )}
      {left > 0 && <button type="button" class="ln-quiet" onClick={() => onMore(n + CELL_MORE)}>Show {Math.min(left, CELL_MORE)} more</button>}
      {form}
      {add && <button type="button" class="ln-add" aria-label={`Add a task to ${column.name}, ${lane.label}`} onClick={add}><Icon name="plus" size={12} /> <span>Add task</span></button>}
    </div>
  );
}
