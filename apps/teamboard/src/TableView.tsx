// The tasks as a table that works as a spreadsheet does: every value is changed where it stands, the keyboard goes from cell to cell,
// cells are copied and pasted, and the person chooses the columns, sorts by more than one, groups, and sees what numbers add up to.
// What can be worked out without a page is in tableSetup.ts, tableCells.ts and tableKeys.ts; saving is useTableEdits.ts's.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { EmptyPanel, Icon, IconButton, MenuItem, Popover, useListMotion } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { assigneeName, dueInfo } from "./core";
import type { Column, FieldDef, Milestone, Person, Task } from "./core";
import { useDrawn, useSameProps } from "./drawn";
import { useViewPlace } from "@mini/kit/src/viewPlace";
import { sortTasks } from "./table";
import type { Sort } from "./table";
import { AssigneeMark, BlockedPill, LabelPill, NoMatches, RiskPills } from "./parts";
import { FieldReadout, OptionChip } from "./fields";
import { blockedByServer } from "./triage";
import { isDay, shortDay } from "./plan";
import { SinceLine } from "./SinceYou";
import { NewMark } from "./NewComments";
import { FollowMark } from "./useFollows";
import { WaitingMark } from "./OfflineNotes";
import { StepsBadge } from "./StepsBadge";
import { PickBox } from "./SelectBar";
import type { Several } from "./SelectBar";
import { TableBar } from "./TableBar";
import { CellEditor, editorOf, type After } from "./TableEditors";
import { blockOf, cellText, fromCells, joinEdits, pasteCells, readCell, toCells, withSet, type Block, type CellFacts, type CellSet, type TaskEdit } from "./tableCells";
import { TITLE, TOTALS, allColumns, alsoSort, chosenColumns, clampWidth, groupRows, moveColumn, numberWords, stepColumn, totalOf, type GridColumn, type GroupGives, type TableGroup, type TableSetup } from "./tableSetup";
import { moveTo, samePlace, type Place } from "./tableKeys";
import type { TableEdits } from "./useTableEdits";
import "./tableView.css";

/** Below these the pane has no room for columns beside the title and the status, and none for a milestone's. */
const NARROW = "(max-width: 640px)", SLIM = "(max-width: 860px)", SLIM_WIDTH = 136;
function useMedia(query: string): boolean {
  const ask = () => (typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(query) : null);
  const [on, setOn] = useState(() => !!ask()?.matches);
  useEffect(() => {
    const q = ask();
    if (!q) return;
    const say = () => setOn(q.matches);
    say();
    q.addEventListener?.("change", say);
    return () => q.removeEventListener?.("change", say);
  }, [query]);
  return on;
}

/** What makes the table one to work in. Without it, it is there to read, sort and open tasks from. */
export interface TableGrid {
  setup: TableSetup | undefined; onSetup: (part: Partial<TableSetup>) => void; onSorts: (sorts: Sort[]) => void;
  /** Every task of the board, whatever is filtered: for the labels in use, and whether there are any. */
  tasks: readonly Task[]; agents: readonly string[]; meId: string; dayFirst: boolean;
  /** Where a task goes that is added outside any column's group, and the column none may be added to. */
  addTo: string; closed: string | undefined;
  /** The board asks for fields a line of text cannot give: the form is opened instead. */
  needsForm: boolean; onForm: (column: string) => void;
  onAdd: (title: string, gives: GroupGives) => Promise<boolean>;
  edits: TableEdits; onUndo: () => void; say: (words: string) => void;
  /** A task to rename, asked for in its menu. */
  renameId: string | null; onRenaming: () => void;
}
type Row = { id: string } & ({ kind: "task"; task: Task } | { kind: "group"; group: TableGroup; folded: boolean } | { kind: "add"; gives: GroupGives; where: string });
const NO_SETUP: TableSetup = {};
const cellsWords = (n: number): string => `${n} ${n === 1 ? "cell" : "cells"}`;

/** A dense, sortable list of the tasks on the board. A title opens its task; every other value is changed in its cell. */
export function TableView(p: {
  tasks: Task[]; columns: Column[]; defs: FieldDef[]; people: Person[]; today: string; sort: Sort | null; canWrite: boolean; selected: string | null;
  /** The filters that chose these tasks: when they change, the rows are other rows. */
  view?: string;
  filtered: boolean; /** What to say when the search or the filters leave nothing. */ noMatches?: ComponentChildren; total: number; addSlot?: ComponentChildren; milestones?: Milestone[]; personal?: boolean; doneColumn?: string;
  /** One surface (labs): "Also on: Notes, Launch canvas" for a linked card, else "". */
  alsoOn?: (taskId: string) => string;
  /** Since you last looked (Labs): a few words by task id while only those tasks are shown. */
  since?: ReadonlyMap<string, string> | null;
  /** Change several tasks (Labs): the selection. */
  several?: Several | undefined;
  grid?: TableGrid;
  onSort: (key: string) => void; onOpen: (t: Task) => void; onStatus: (t: Task, column: string) => void;
}) {
  const grid = p.grid, setup = grid?.setup ?? NO_SETUP, canEdit = !!grid && p.canWrite, pending = grid?.edits.pending;
  const narrow = useMedia(NARROW), slim = useMedia(SLIM);
  // What is being saved shows already.
  const tasks = useMemo(() => (pending?.size ? p.tasks.map((t) => { const set = pending.get(t.id); return set ? withSet(t, set, p.people) : t; }) : p.tasks), [p.tasks, pending, p.people]);

  // ---- columns and order
  // On a personal board every task is yours, so the column of names is there only once a bot or an agent has one.
  const showWho = !p.personal || p.tasks.some((t) => t.assignee || t.assigneeLabel);
  const showMs = (p.milestones?.length ?? 0) > 0 || p.tasks.some((t) => t.milestoneId);
  const hasLabels = useMemo(() => !!grid?.tasks.some((t) => t.labels.length), [grid?.tasks]);
  const facts = { defs: p.defs, who: showWho, milestones: showMs, labels: hasLabels, slim: slim && !setup.cols };
  const all = allColumns(facts), cols: GridColumn[] = [TITLE, ...(narrow ? all.slice(0, 1) : chosenColumns(facts, setup.cols))], keys = cols.map((c) => c.key);
  const there = (k: string) => keys.includes(k) || (narrow && all.some((c) => c.key === k));
  // A sort pauses while its column is not in the table, without writing over what the board remembers.
  const sorts = [...(p.sort ? [p.sort] : []), ...(setup.also ?? [])].filter((s, i, list) => there(s.key) && list.findIndex((x) => x.key === s.key) === i), sortKey = JSON.stringify(sorts);
  const sorted = useMemo(() => sortTasks(tasks, sorts, { columns: p.columns, defs: p.defs, people: p.people, milestones: p.milestones }), [tasks, sortKey, p.columns, p.defs, p.people, p.milestones]);
  const by = setup.group ? all.find((c) => c.key === setup.group) : undefined;
  const groups = useMemo(() => (by ? groupRows(sorted, by, { columns: p.columns, people: p.people, milestones: p.milestones ?? [], defs: p.defs, today: p.today, doneColumn: p.doneColumn, filtered: p.filtered }) : null), [sorted, by?.key, by?.def, p.columns, p.people, p.milestones, p.defs, p.today, p.doneColumn, p.filtered]);
  const folded = setup.folded ?? [];
  const mayAdd = (gives: GroupGives | null): gives is GroupGives => canEdit && !!gives && (gives.column ?? grid?.addTo) !== grid?.closed;
  const rows: Row[] = groups
    ? groups.flatMap((g): Row[] => {
        const shut = folded.includes(g.id);
        return [{ id: `g:${g.id}`, kind: "group", group: g, folded: shut }, ...(shut ? [] : g.tasks.map((t): Row => ({ id: t.id, kind: "task", task: t }))), ...(!shut && mayAdd(g.gives) ? [{ id: `+:${g.id}`, kind: "add", gives: g.gives, where: g.label } as const] : [])];
      })
    : [...sorted.map((t): Row => ({ id: t.id, kind: "task", task: t })), ...(sorted.length && mayAdd({}) ? [{ id: "+:", kind: "add", gives: {}, where: "" } as const] : [])];
  const ids = rows.map((r) => r.id), inSight = rows.flatMap((r) => (r.kind === "task" ? [r.task] : []));

  // ---- where the keyboard is
  const [at, setAt] = useState<Place | null>(null), [from, setFrom] = useState<Place | null>(null);
  const [edit, setEdit] = useState<(Place & { typed?: string | undefined }) | null>(null), [adding, setAdding] = useState<string | null>(null);
  const here = at && ids.includes(at.row) ? { row: at.row, col: keys.includes(at.col) ? at.col : "title" } : null;
  const stop: Place = here ?? { row: rows.find((r) => r.kind === "task")?.id ?? ids[0] ?? "", col: "title" };
  const spot = (x: Place) => ({ row: inSight.findIndex((t) => t.id === x.row), col: keys.indexOf(x.col) });
  const block: Block | null = (() => { if (!here) return null; const a = spot(here), b = from ? spot(from) : a; return a.row < 0 || b.row < 0 || b.col < 0 ? null : blockOf(a, b); })();
  const many = !!block && !!from && (block.top !== block.bottom || block.left !== block.right);

  const body = useRef<HTMLTableSectionElement>(null), wrap = useRef<HTMLDivElement>(null);
  useListMotion(body, ids, { view: `${p.view ?? ""}|${setup.group ?? ""}`, still: !!edit });
  useViewPlace(wrap, p.view ?? "", p.filtered);
  // A long table draws a part of itself.
  const drawn = useDrawn(rows, { scroller: wrap, guessPx: 38, keep: p.selected ?? here?.row ?? null, itemOf: (el) => el.closest<HTMLElement>("tr[data-flip-key]")?.dataset.flipKey });
  const same = useSameProps(p);
  const cellOf = (x: Place): HTMLElement | null => wrap.current?.querySelector<HTMLElement>(`tr[data-flip-key="${CSS.escape(x.row)}"] > [data-c="${CSS.escape(x.col)}"]`) ?? null;
  const focusOf = (x: Place): HTMLElement | null => {
    const row = wrap.current?.querySelector<HTMLElement>(`tr[data-flip-key="${CSS.escape(x.row)}"]`);
    if (!row?.dataset.kind || row.dataset.kind !== "task") return row?.querySelector<HTMLElement>("[data-stop]") ?? null;
    return x.col === "title" ? row.querySelector<HTMLElement>(".tv-open") : cellOf(x);
  };
  /** The next drawing puts the keyboard on the cell it is told to be on. */
  const want = useRef(false);
  useLayoutEffect(() => {
    if (!want.current || edit || !here) return;
    want.current = false;
    const el = focusOf(here);
    el?.focus({ preventScroll: true });
    (el?.closest("td") ?? el)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  });
  const go = (to: Place, stretch = false) => {
    if (stretch) { if (!from && here) setFrom(here); } else setFrom(null);
    want.current = true;
    setAt(to);
  };
  const placeOf = (el: EventTarget | null): Place | null => {
    const row = el instanceof Element ? el.closest<HTMLElement>("tr[data-flip-key]")?.dataset.flipKey : undefined;
    if (!row) return null;
    return { row, col: (el as Element).closest<HTMLElement>("[data-c]")?.dataset.c ?? here?.col ?? "title" };
  };

  // ---- changing cells
  const cellFacts: CellFacts = { columns: p.columns, people: p.people, milestones: p.milestones ?? [], agents: grid?.agents ?? [], meId: grid?.meId ?? "", today: p.today, dayFirst: !!grid?.dayFirst };
  const taskAt = (id: string | undefined) => inSight.find((t) => t.id === id);
  const colOf = (k: string) => cols.find((c) => c.key === k);
  const one = (t: Task, c: GridColumn, set: CellSet) => { if (set.column !== undefined) p.onStatus(t, set.column); else grid?.edits.run([{ id: t.id, set }], () => (c.type === "title" ? "Renamed" : `${c.name} changed`)); };
  const start = (x: Place, typed?: string) => {
    const t = taskAt(x.row), c = colOf(x.col);
    if (!canEdit || !t || !c) return;
    if (editorOf(c) === "tick" && c.def) { one(t, c, { fields: { [c.def.id]: t.fields?.[c.def.id] === true ? null : true } }); return; }
    setAt({ row: x.row, col: x.col }); setFrom(null); setEdit({ ...x, typed });
  };
  const done = (set: CellSet | null, after: After) => {
    if (!edit) return;
    const t = taskAt(edit.row), c = colOf(edit.col);
    setEdit(null);
    if (after !== "away") {
      const r = inSight.findIndex((x) => x.id === edit.row), k = keys.indexOf(edit.col) + (after === "next" ? 1 : after === "back" ? -1 : 0);
      go({ row: inSight[after === "down" ? r + 1 : r]?.id ?? edit.row, col: keys[k] ?? edit.col });
    }
    if (set && t && c) one(t, c, set);
  };
  const cellsOf = (b: Block) => inSight.slice(b.top, b.bottom + 1).map((t) => ({ t, cs: cols.slice(b.left, b.right + 1) }));
  const clear = (b: Block, words = "cleared") => {
    const edits: TaskEdit[] = [], left: string[] = [], alone = b.top === b.bottom && b.left === b.right;
    for (const { t, cs } of cellsOf(b)) for (const c of cs) {
      const read = readCell(c, "", cellFacts);
      if ("set" in read) edits.push({ id: t.id, set: read.set }); else if (alone || c.def) left.push(read.why);
    }
    grid?.edits.run(joinEdits(edits), (n) => `${cellsWords(n)} ${words}`, left);
  };
  const paste = (text: string, b: Block) => {
    if (!text) return;
    const got = pasteCells(fromCells(text), b, inSight, cols, cellFacts), { rows: r, cols: k } = got.over;
    const over = [r > 0 && `${r} ${r === 1 ? "row" : "rows"}`, k > 0 && `${k} ${k === 1 ? "column" : "columns"}`].filter(Boolean).join(" and ");
    grid?.edits.run(got.edits, (n) => `${cellsWords(n)} pasted`, [...got.left, ...(over ? [`${over} did not fit in the table.`] : [])]);
  };
  const wordsOf = (b: Block) => toCells(cellsOf(b).map(({ t, cs }) => cs.map((c) => cellText(c, t, cellFacts))));

  // The clipboard's own keys reach the page as events of its document, wherever the cell is.
  const clip = useRef<{ copy: (e: ClipboardEvent, cut: boolean) => void; paste: (e: ClipboardEvent) => void; mine: () => boolean }>();
  clip.current = {
    mine: () => {
      const el = document.activeElement;
      return !!grid && !!block && !edit && !!el && !!body.current?.contains(el) && !el.matches("input, textarea, select") && !window.getSelection()?.toString();
    },
    copy: (e, cut) => {
      if (!block || !e.clipboardData) return;
      e.preventDefault();
      e.clipboardData.setData("text/plain", wordsOf(block));
      const n = (block.bottom - block.top + 1) * (block.right - block.left + 1);
      if (cut && canEdit) clear(block, "cut"); else grid?.say(`${cellsWords(n)} copied`);
    },
    paste: (e) => { if (!block || !canEdit || !e.clipboardData) return; e.preventDefault(); paste(e.clipboardData.getData("text/plain"), block); },
  };
  useEffect(() => {
    if (!grid) return;
    const on = (e: Event) => {
      const c = clip.current;
      if (!c?.mine()) return;
      if (e.type === "copy" || e.type === "cut") c.copy(e as ClipboardEvent, e.type === "cut");
      else if (e.type === "paste") c.paste(e as ClipboardEvent);
      else e.preventDefault(); // WebKit asks first whether there is anything to copy
    };
    const kinds = ["copy", "cut", "paste", "beforecopy", "beforecut", "beforepaste"];
    for (const k of kinds) document.addEventListener(k, on);
    return () => { for (const k of kinds) document.removeEventListener(k, on); };
  }, [!!grid]);

  const fold = (id: string, shut: boolean) => grid?.onSetup({ folded: shut ? [...folded.filter((x) => x !== id), id] : folded.filter((x) => x !== id) });
  const onKey = (e: KeyboardEvent) => {
    if (!grid || edit || e.defaultPrevented || e.isComposing) return;
    const el = e.target as HTMLElement, x = placeOf(el), row = x && rows.find((r) => r.id === x.row);
    if (!x || !row || el.closest("input, textarea")) return;
    const mod = e.ctrlKey || e.metaKey, did = () => { e.preventDefault(); };
    if (el.matches("select")) { if (e.key === "Escape") { did(); go({ row: x.row, col: x.col }); } return; }
    if (e.altKey) return;
    if (mod && e.key.toLowerCase() === "z" && !e.shiftKey) { did(); grid.onUndo(); return; }
    if (mod && e.key.toLowerCase() === "a" && inSight.length) { did(); setFrom({ row: inSight[0]?.id ?? "", col: "title" }); want.current = true; setAt({ row: inSight.at(-1)?.id ?? "", col: keys.at(-1) ?? "title" }); return; }
    if (mod && e.key.toLowerCase() === "d" && block && canEdit && row.kind === "task") {
      did();
      const top = inSight[block.top], high = block.bottom - block.top;
      if (!top || !high) return;
      const got = pasteCells([cols.slice(block.left, block.right + 1).map((c) => cellText(c, top, cellFacts))], { ...block, top: block.top + 1 }, inSight, cols, cellFacts);
      grid.edits.run(got.edits, (n) => `${cellsWords(n)} filled in`, got.left);
      return;
    }
    if (row.kind === "group" && !mod && !e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { did(); fold(row.group.id, e.key === "ArrowLeft"); return; }
    const to = moveTo(e.key, mod, x, ids, keys);
    if (to) {
      did();
      if (!e.shiftKey) { go(to); return; }
      // A block is made of tasks: the headings between them are stepped over.
      const step = to.row === x.row ? 0 : ids.indexOf(to.row) > ids.indexOf(x.row) ? 1 : -1;
      let i = ids.indexOf(to.row);
      while (step && rows[i] && rows[i]?.kind !== "task") i += step;
      if (row.kind === "task" && rows[i]) go({ row: ids[i] as string, col: to.col }, true);
      return;
    }
    if (row.kind !== "task" || mod) return;
    const c = colOf(x.col), title = x.col === "title";
    if (e.key === "F2" && canEdit) { did(); start(x); return; }
    if (e.key === "Escape" && from) { did(); setFrom(null); return; }
    if (title && el.closest("button")) return; // the title's own keys: Enter opens the task, and the board's single keys go on working
    if (e.key === "Enter" || e.key === " ") { did(); if (canEdit) start(x); else p.onOpen(row.task); return; }
    if ((e.key === "Delete" || e.key === "Backspace") && canEdit && block) { did(); clear(block); return; }
    if (e.key.length !== 1 || !c) return;
    if (!canEdit) { const by1 = e.key === "j" ? "ArrowDown" : e.key === "k" ? "ArrowUp" : ""; const next = by1 && moveTo(by1, false, x, ids, keys); if (next) { did(); go(next); } return; }
    const words = ["words", "long", "list"].includes(editorOf(c));
    if (!words && (e.key === "?" || e.key === "/")) return;
    did();
    if (editorOf(c) !== "tick") start(x, words ? e.key : undefined);
  };

  // ---- the pointer: a press goes to a cell, one more changes it, and drawing over cells takes them all
  const press = useRef<{ place: Place; again: boolean; drew: boolean } | null>(null);
  const onDown = (e: MouseEvent) => {
    press.current = null;
    const x = placeOf(e.target);
    if (!grid || e.button !== 0 || !x || !taskAt(x.row) || (e.target as Element).closest("button, select, a, input, textarea")) return;
    press.current = { place: x, again: samePlace(x, here) && !from, drew: false };
    if (e.shiftKey && !p.several?.on) e.preventDefault(); // no words are chosen on the way
  };
  const onOver = (e: MouseEvent) => {
    const down = press.current, x = down && e.buttons === 1 ? placeOf(e.target) : null;
    if (!down || !x || !taskAt(x.row) || (!down.drew && samePlace(x, down.place)) || samePlace(x, here) && down.drew) return;
    down.drew = true;
    window.getSelection()?.removeAllRanges();
    setFrom(down.place); want.current = true; setAt(x);
  };
  const onRow = (e: MouseEvent, t: Task) => {
    const down = press.current;
    press.current = null;
    if ((e.target as Element).closest("button, select, a, input, textarea") || down?.drew || window.getSelection()?.toString()) return;
    if (p.several?.took(t, e)) return;
    const x = placeOf(e.target);
    // A table to look at opens the task from anywhere on its row; the title does so in every table.
    if (!canEdit || narrow || !x || x.col === "title") { p.onOpen(t); return; }
    if (e.shiftKey && here && taskAt(here.row)) { setFrom(from ?? here); want.current = true; setAt(x); return; }
    if (down?.again) start(x); else go(x);
  };
  // A row that is drawn already is not drawn again for this, so it reads what is so now.
  const rowPress = useRef(onRow);
  rowPress.current = onRow;
  const onFocus = (e: FocusEvent) => {
    drawn.onFocus(e);
    const x = grid && !edit ? placeOf(e.target) : null;
    if (x && !want.current && !samePlace(x, here)) { setAt(x); if (!press.current) setFrom(null); }
  };
  useEffect(() => {
    if (!grid?.renameId) return;
    if (taskAt(grid.renameId)) start({ row: grid.renameId, col: "title" });
    grid.onRenaming();
  }, [grid?.renameId]);

  // ---- headings: sorting, moving and widening
  const [wide, setWide] = useState<{ key: string; px: number } | null>(null), [move, setMove] = useState<{ key: string; before: string | null } | null>(null);
  const widthOf = (c: GridColumn): number | undefined => (wide?.key === c.key ? wide.px : setup.widths?.[c.key]) ?? (c.key === "title" || narrow ? undefined : slim && !setup.cols ? Math.min(c.width, SLIM_WIDTH) : c.width);
  const setWidth = (k: string, px: number | null) => { const { [k]: _, ...rest } = setup.widths ?? {}; grid?.onSetup({ widths: px === null ? rest : { ...rest, [k]: clampWidth(px) } }); };
  const headWidth = (k: string): number => wrap.current?.querySelector<HTMLElement>(`thead [data-h="${CSS.escape(k)}"]`)?.offsetWidth ?? 0;
  const grip = useRef<{ key: string; x: number; px: number } | null>(null), drag = useRef<{ key: string; x: number; on: boolean } | null>(null), dropped = useRef(false);
  const beforeAt = (x: number): string | null => {
    for (const c of cols.slice(1)) { const r = wrap.current?.querySelector(`thead [data-h="${CSS.escape(c.key)}"]`)?.getBoundingClientRect(); if (r && x < r.left + r.width / 2) return c.key; }
    return null;
  };
  const rest = keys.slice(1);
  const head = (c: GridColumn) => {
    const i = sorts.findIndex((s) => s.key === c.key), dir = i < 0 ? undefined : sorts[i]?.dir, movable = !!grid && !narrow && c.key !== "title";
    return (
      <th key={c.key} scope="col" data-h={c.key} class={`${classOf(c)}${move?.key === c.key ? " moving" : ""}${move && move.before === c.key ? " drop" : ""}`} aria-sort={dir ? (dir === "asc" ? "ascending" : "descending") : "none"}>
        <button type="button" class={`tv-sort${dir ? " on" : ""}`} aria-keyshortcuts={movable ? "Alt+ArrowLeft Alt+ArrowRight Alt+Shift+ArrowLeft Alt+Shift+ArrowRight" : undefined}
          title={grid ? `Sort by ${c.name}. Hold Shift to sort by it after the others` : undefined}
          onClick={(e) => { if (dropped.current) { dropped.current = false; return; } if (e.shiftKey && grid) grid.onSorts(alsoSort(sorts, c.key)); else p.onSort(c.key); }}
          onPointerDown={(e) => { dropped.current = false; if (movable && e.button === 0 && e.pointerType !== "touch") { drag.current = { key: c.key, x: e.clientX, on: false }; (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); } }}
          onPointerMove={(e) => { const d = drag.current; if (!d || (!d.on && Math.abs(e.clientX - d.x) < 6)) return; d.on = true; setMove({ key: d.key, before: beforeAt(e.clientX) }); }}
          onPointerUp={(e) => { const d = drag.current; drag.current = null; setMove(null); if (!d?.on) return; dropped.current = true; grid?.onSetup({ cols: moveColumn(rest, d.key, beforeAt(e.clientX)) }); }}
          onPointerCancel={() => { drag.current = null; setMove(null); }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && drag.current?.on) { drag.current = null; setMove(null); dropped.current = true; e.preventDefault(); return; }
            const way = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
            if (!way || !e.altKey || !movable) return;
            e.preventDefault();
            if (e.shiftKey) { const px = clampWidth((widthOf(c) ?? headWidth(c.key)) + way * 16); setWidth(c.key, px); grid?.say(`${c.name}, ${px} pixels wide`); }
            else { const next = stepColumn(rest, c.key, way); grid?.onSetup({ cols: next }); grid?.say(`${c.name} is column ${next.indexOf(c.key) + 2} of ${cols.length}`); }
          }}>
          <span class="ell">{c.name}</span>
          <span class="tv-arrow" aria-hidden="true"><Icon name={dir === "desc" ? "down" : "up"} size={12} /></span>
          {sorts.length > 1 && i >= 0 && <span class="tv-nth num"><span class="sr-only">, sort </span>{i + 1}</span>}
        </button>
        {grid && !narrow && <span class="tv-grip" aria-hidden="true" title="Drag to change the width. Double-click for the usual one"
          onPointerDown={(e) => { if (e.button !== 0) return; e.preventDefault(); grip.current = { key: c.key, x: e.clientX, px: headWidth(c.key) }; (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); }}
          onPointerMove={(e) => { const g = grip.current; if (g) setWide({ key: g.key, px: clampWidth(g.px + e.clientX - g.x) }); }}
          onPointerUp={(e) => { const g = grip.current; grip.current = null; setWide(null); if (g && Math.abs(e.clientX - g.x) > 1) setWidth(g.key, g.px + e.clientX - g.x); }}
          onPointerCancel={() => { grip.current = null; setWide(null); }} onDblClick={() => setWidth(c.key, null)} />}
      </th>
    );
  };

  // ---- what stands in a cell
  const msName = (t: Task) => (t.milestoneId ? p.milestones?.find((m) => m.id === t.milestoneId)?.title ?? null : null);
  const colName = (id: string) => p.columns.find((c) => c.id === id)?.name ?? "Unknown column";
  const none = <span class="muted">—</span>;
  const dateOf = (t: Task) => {
    const completed = t.column === p.doneColumn, due = completed ? null : dueInfo(t.due, p.today), target = completed && isDay(t.due) ? t.due : null;
    return target ? <time class="due" dateTime={target} title={`Target date ${target}`}>Target {shortDay(target)}</time> : due && <span class={`due ${due.tone}`}>{due.label}</span>;
  };
  // On a personal board every task is yours: as on its cards, an unassigned row names nobody.
  const unowned = (t: Task) => !!p.personal && !t.assignee && !t.assigneeLabel;
  const labelsOf = (t: Task) => (blockedByServer(t) ? t.labels.filter((l) => l.trim().toLowerCase() !== "blocked") : t.labels);
  /** The colour a column has at its head on the board. */
  const dotOf = (id: string): string => (id === p.doneColumn ? "done" : String(Math.max(0, p.columns.findIndex((c) => c.id === id)) % 5));
  const inCell = (c: GridColumn, t: Task): ComponentChildren => {
    if (c.type === "column") return p.canWrite
      ? <span class="tv-st" data-dot={dotOf(t.column)}><i aria-hidden="true" /><select class="inp sm tv-status" tabIndex={grid ? -1 : undefined} aria-label={`Status of ${t.title}`} value={t.column} onChange={(e) => {
          const next = e.currentTarget.value;
          e.currentTarget.value = t.column; // A selection is a request; keep showing the board's current status.
          p.onStatus(t, next);
        }}>
          {p.columns.map((x) => <option value={x.id}>{x.name}</option>)}
        </select></span>
      : <span class="tv-st" data-dot={dotOf(t.column)}><i aria-hidden="true" /><span class="ell">{colName(t.column)}</span></span>;
    if (c.type === "assignee") return unowned(t) ? none : <span class="tv-who"><AssigneeMark task={t} size={18} /><span class="ell">{assigneeName(t)}</span></span>;
    if (c.type === "due") return dateOf(t) ?? none;
    if (c.type === "labels") { const list = labelsOf(t); return list.length ? <span class="tv-row">{list.map((l) => <LabelPill key={l} label={l} />)}</span> : none; }
    if (c.type === "milestone") { const name = msName(t); return name ? <span class="t-ms" title={`Milestone: ${name}`}><Icon name="flag" size={12} /><span class="ell">{name}</span></span> : <span class="muted">{t.milestoneId ? "Linked milestone name unavailable" : "—"}</span>; }
    const def = c.def as FieldDef, value = t.fields?.[def.id];
    if (def.type === "checkbox" && canEdit) return (
      // biome-ignore lint/a11y/useSemanticElements: the cell has the keyboard, and a checkbox input would take it
      <button type="button" role="checkbox" aria-checked={value === true} aria-label={`${def.name} of ${t.title}`} tabIndex={-1} class="mini-check tv-tick" onClick={() => one(t, c, { fields: { [def.id]: value === true ? null : true } })}>
        <span class="box" aria-hidden="true" data-checked={value === true ? "" : undefined}>{value === true && <Icon name="check" size={11} />}</span>
      </button>
    );
    return <FieldReadout def={def} value={value} people={p.people} today={p.today} />;
  };
  const editing = (c: GridColumn, t: Task) => {
    const cell = edit && cellOf(edit);
    return cell ? <CellEditor col={c} task={t} facts={cellFacts} typed={edit.typed} tasks={grid?.tasks ?? p.tasks} cell={cell} onDone={done} onRefuse={(why) => { grid?.edits.run([], () => "", [why]); }} /> : null;
  };
  const msIn = showMs && !keys.includes("milestone"), labelsIn = !keys.includes("labels");
  const taskRow = (t: Task, i: number) => {
    const n = block && block.top <= block.bottom ? inSight.indexOf(t) : -1, inBlock = many && block && n >= block.top && n <= block.bottom ? block : null;
    const active = here?.row === t.id ? here.col : "", tab = stop.row === t.id ? stop.col : "", open = edit?.row === t.id ? edit.col : "";
    const cls = (c: GridColumn, k: number) => `${classOf(c)}${grid && active === c.key ? " at" : ""}${inBlock && k >= inBlock.left && k <= inBlock.right ? " in" : ""}${open === c.key ? " open" : ""}`;
    return same(`${t.id}|${active}|${tab}|${open}|${open ? edit?.typed ?? "" : ""}|${inBlock ? `${inBlock.left}-${inBlock.right}` : ""}`, () => {
      const date = dateOf(t), who = assigneeName(t), free = unowned(t), milestone = msName(t), also = p.alsoOn?.(t.id) ?? "", written = open && open !== "title" ? "" : open;
      return (
        <tr key={t.id} data-flip-key={t.id} data-kind="task" aria-rowindex={grid ? i + 2 : undefined} class={p.selected === t.id ? "sel" : ""} data-saving={pending?.has(t.id) ? "" : undefined} data-picked={p.several?.has(t.id) ? "" : undefined} onClick={(e) => rowPress.current(e, t)}>
          {/* biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole lint/a11y/useFocusableInteractive lint/a11y/useSemanticElements: the task names its row; a th would take the column heads' look, and a row header takes no focus. */}
          <td class={cls(TITLE, 0)} data-c="title" role="rowheader">
            {p.several && <PickBox several={p.several} task={t} />}
            {written === "title" ? editing(TITLE, t) : <span class="tv-name">
              <button type="button" class="tv-open" data-task={t.id} tabIndex={grid ? (tab === "title" ? 0 : -1) : undefined} aria-pressed={p.several?.picking ? p.several.has(t.id) : undefined} aria-keyshortcuts={canEdit ? "F2" : undefined} onClick={(e) => { if (!p.several?.took(t, e)) p.onOpen(t); }}>{t.title}</button>
              {canEdit && !narrow && <span class="tv-pen"><IconButton icon="edit" size={12} label={`Rename ${t.title}`} onClick={() => start({ row: t.id, col: "title" })} /></span>}
            </span>}
            <span class="tv-tags">
              <BlockedPill task={t} />
              <RiskPills task={t} personal={p.personal} />
              <StepsBadge task={t} />
              {labelsIn && labelsOf(t).map((l) => <LabelPill key={l} label={l} />)}
              <NewMark taskId={t.id} alone />
              <FollowMark taskId={t.id} /><WaitingMark taskId={t.id} />
              {msIn && milestone && <span class="t-ms tv-ms-in" title={`Milestone: ${milestone}`}><Icon name="flag" size={12} /><span class="ell">{milestone}</span></span>}
            </span>
            {also && <span class="t-also tv-also"><Icon name="link" size={12} /> {also}</span>}
            <SinceLine words={p.since?.get(t.id)} />
            <span class="tv-sub">{free ? null : who}{date ? <>{free ? null : " · "}{date}</> : null}{milestone ? <>{free && !date ? null : " · "}{milestone}</> : null}</span>
          </td>
          {cols.slice(1).map((c, k) => (
            // biome-ignore lint/a11y/useAriaPropsSupportedByRole: a cell is chosen only in the grid, where its role says that it can be.
            <td key={c.key} class={cls(c, k + 1)} data-c={c.key} role={grid ? "gridcell" : undefined} tabIndex={grid ? (tab === c.key ? 0 : -1) : undefined} aria-selected={inBlock && k + 1 >= inBlock.left && k + 1 <= inBlock.right ? true : undefined}>
              {open === c.key ? <>{editorOf(c) === "words" || editorOf(c) === "long" ? null : inCell(c, t)}{editing(c, t)}</> : inCell(c, t)}
            </td>
          ))}
          {spare && <td class="tv-spare" aria-hidden="true" />}
        </tr>
      );
    });
  };

  // ---- groups, their totals and the row that adds a task
  const numbers = cols.filter((c) => c.def?.type === "number"), howOf = (c: GridColumn) => setup.totals?.[c.key] ?? "sum";
  const totalWords = (list: readonly Task[], c: GridColumn): string => { const n = c.def ? totalOf(list, c.def, howOf(c)) : null; return n === null ? "" : numberWords(n); };
  const shortOf = (c: GridColumn) => TOTALS.find((x) => x.id === howOf(c))?.short ?? "Sum";
  const [totalAt, setTotalAt] = useState<{ col: string; x: number; y: number } | null>(null);
  const groupRow = (r: Extract<Row, { kind: "group" }>, i: number) => {
    const { group: g } = r, tab = stop.row === r.id;
    return (
      <tr key={r.id} data-flip-key={r.id} data-kind="group" class="tv-group" aria-rowindex={i + 2}>
        <td class="tv-c-title" data-c="title">
          <button type="button" class="tv-fold" data-stop="" aria-expanded={!r.folded} tabIndex={tab ? 0 : -1} onClick={() => fold(g.id, !r.folded)}>
            <span class="tv-chev" aria-hidden="true"><Icon name="down" size={12} /></span>
            {g.color ? <OptionChip option={{ label: g.label, color: g.color }} small /> : <span class="ell">{g.label}</span>}
            <span class="tv-n num"><span class="sr-only">, </span>{g.tasks.length}<span class="sr-only"> {g.tasks.length === 1 ? "task" : "tasks"}</span></span>
          </button>
        </td>
        {cols.slice(1).map((c) => <td key={c.key} class={classOf(c)} data-c={c.key}>{c.def?.type === "number" && g.tasks.length > 0 ? <span class="tv-sum num" title={`${shortOf(c)} of ${c.name}`}>{totalWords(g.tasks, c)}</span> : null}</td>)}
        {spare && <td class="tv-spare" aria-hidden="true" />}
      </tr>
    );
  };
  const addRow = (r: Extract<Row, { kind: "add" }>, i: number) => {
    const label = r.where ? `Add a task to ${r.where}` : "Add a task";
    const open = () => { if (grid?.needsForm) grid.onForm(r.gives.column ?? grid.addTo); else setAdding(r.id); };
    return (
      <tr key={r.id} data-flip-key={r.id} data-kind="add" class="tv-add-row" aria-rowindex={i + 2}>
        <td class="tv-c-title" data-c="title" colSpan={cols.length + (spare ? 1 : 0)}>
          {adding === r.id && grid
            ? <AddLine label={label} onAdd={(title) => grid.onAdd(title, r.gives)} onClose={(byKey) => { setAdding(null); if (byKey) go({ row: r.id, col: "title" }); }} />
            : <button type="button" class="tv-plus" data-stop="" aria-label={label} tabIndex={stop.row === r.id ? 0 : -1} onClick={open}><Icon name="plus" size={12} /> Add task</button>}
        </td>
      </tr>
    );
  };

  // The title takes the room that is left, until somebody gives it a width: then what is left stands after the last column.
  const spare = !narrow && widthOf(TITLE) !== undefined, least = cols.reduce((sum, c) => sum + (widthOf(c) ?? (narrow ? 0 : slim ? 200 : 280)), 0);
  const gap = <tr {...drawn.gapProps} key={drawn.gapProps.key} class="tv-gap"><td colSpan={cols.length} style={{ height: drawn.gapPx }} /></tr>;
  const sum = many && block ? selectionWords(cellsOf(block)) : "";
  const place = new Map(ids.map((id, i) => [id, i]));
  const sortedBy = sorts.map((s) => `${cols.concat(all).find((c) => c.key === s.key)?.name ?? "a field"} ${s.dir === "asc" ? "ascending" : "descending"}`).join(", then ");
  return (
    <>
      {grid && p.tasks.length > 0 && <TableBar all={all} shown={cols.slice(1)} sorts={sorts} setup={setup} slim={narrow} saving={pending?.size ?? 0} count={sum}
        foldable={{ open: !!groups?.some((g) => !folded.includes(g.id)), folded: !!groups?.some((g) => folded.includes(g.id)) }}
        onSetup={grid.onSetup} onSorts={grid.onSorts} onFold={(shut) => grid.onSetup({ folded: shut ? groups?.map((g) => g.id) ?? [] : [] })} />}
      <div class="tv-wrap tv-room" ref={wrap}>
        {p.addSlot}
        {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: they are given only while the table is a grid, whose cells are gone to and changed. */}
        <table class={`tv tv-g${canEdit ? " tv-edit" : ""}${narrow ? " tv-narrow" : ""}${p.several?.on ? " can-pick" : ""}`} data-picking={p.several?.picking || p.several?.selected.length ? "" : undefined}
          role={grid ? "grid" : undefined} aria-readonly={grid && !canEdit ? true : undefined} aria-rowcount={grid ? rows.length + 1 : undefined} aria-multiselectable={grid ? true : undefined} style={narrow ? undefined : { minWidth: `${least}px` }}>
          <caption class="tb-sr">Tasks{sorts.length ? `, sorted by ${sortedBy}` : ""}{groups && by ? `, grouped by ${by.name}` : ""}</caption>
          <colgroup>
            {cols.map((c) => { const w = widthOf(c); return <col key={c.key} class={`col-${c.type}`} style={w === undefined ? undefined : { width: `${w}px` }} />; })}
            {spare && <col />}
          </colgroup>
          <thead><tr>{cols.map(head)}{spare && <td class={`tv-spare${move && move.before === null ? " drop" : ""}`} aria-hidden="true" />}</tr></thead>
          {/* biome-ignore lint/a11y/useKeyWithMouseEvents: a block is drawn with the pointer held down; the keyboard has Shift and the arrows for it. */}
          <tbody ref={body} onFocusCapture={onFocus} onKeyDown={onKey} onMouseDown={onDown} onMouseOver={onOver}>
            {drawn.items.flatMap((r, i) => {
              const nth = place.get(r.id) ?? i, row = r.kind === "task" ? taskRow(r.task, nth) : r.kind === "group" ? groupRow(r, nth) : addRow(r, nth);
              return drawn.gap && i === drawn.head ? [gap, row] : [row];
            })}
            {drawn.gap > 0 && !drawn.foot && gap}
          </tbody>
          {grid && numbers.length > 0 && inSight.length + (groups?.length ?? 0) > 0 && <tfoot><tr>
            <td class="tv-c-title"><span class="muted">{groups ? "All groups" : "Total"}</span></td>
            {cols.slice(1).map((c) => <td key={c.key} class={classOf(c)}>{c.def?.type === "number" && (
              <button type="button" class="tv-total num" aria-haspopup="menu" aria-expanded={totalAt?.col === c.key} title={`${shortOf(c)} of ${c.name}. Press for another total`} onClick={(e) => { const at1 = e.currentTarget.getBoundingClientRect(); setTotalAt((m) => (m ? null : { col: c.key, x: Math.max(8, at1.right - 220), y: at1.top - 4 })); }}>
                <span class="tv-how">{shortOf(c)}</span> {totalWords(sorted, c) || "—"}
              </button>)}</td>)}
            {spare && <td class="tv-spare" aria-hidden="true" />}
          </tr></tfoot>}
        </table>
        {p.tasks.length === 0 && (p.filtered && p.total > 0 ? p.noMatches ?? <NoMatches /> : <EmptyPanel size="compact" icon={null} title="No tasks yet" />)}
      </div>
      {totalAt && <Popover up x={totalAt.x} y={totalAt.y} width={220} label="Total to show" onClose={() => setTotalAt(null)}>
        {TOTALS.map((t) => { const c = colOf(totalAt.col); return <MenuItem key={t.id} check={!!c && howOf(c) === t.id} onClick={() => { setTotalAt(null); grid?.onSetup({ totals: { ...setup.totals, [totalAt.col]: t.id } }); }}>{t.label}</MenuItem>; })}
      </Popover>}
    </>
  );
}

const classOf = (c: GridColumn): string => ({ title: "tv-c-title", column: "tv-c-status", assignee: "tv-c-assignee", due: "tv-c-due num", labels: "tv-c-labels", milestone: "tv-c-ms", field: `tv-c-field${c.def?.type === "number" ? " tv-c-num num" : ""}` })[c.type];
/** "6 cells · sum 42 · average 7": what is chosen, and what its numbers come to. */
function selectionWords(block: { t: Task; cs: GridColumn[] }[]): string {
  let cells = 0;
  const all: number[] = [];
  for (const { t, cs } of block) for (const c of cs) { cells++; const v = c.def?.type === "number" ? t.fields?.[c.def.id] : undefined; if (typeof v === "number") all.push(v); }
  const sum = all.reduce((a, b) => a + b, 0);
  return [cellsWords(cells), ...(all.length > 1 ? [`sum ${numberWords(sum)}`, `average ${numberWords(sum / all.length)}`] : [])].join(" · ");
}

/** The line at the end of a group: a title and Enter makes a task, and it stays open for the next one. */
function AddLine({ label, onAdd, onClose }: { label: string; onAdd: (title: string) => Promise<boolean>; onClose: (byKey: boolean) => void }) {
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), box = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { box.current?.focus({ preventScroll: true }); box.current?.scrollIntoView?.({ block: "nearest" }); }, []);
  const add = async () => {
    const title = text.trim();
    if (!title || busy) return;
    setBusy(true);
    const ok = await onAdd(title);
    setBusy(false);
    if (ok) setText("");
    box.current?.focus({ preventScroll: true });
  };
  return (
    <span class="tv-line">
      <Icon name="plus" size={12} />
      <input ref={box} class="tv-in" value={text} maxLength={200} placeholder="Task title" aria-label={label} aria-busy={busy} autoComplete="off" onInput={(e) => setText(e.currentTarget.value)}
        onBlur={() => { if (!text.trim() && !busy) onClose(false); }}
        onKeyDown={(e) => { if (e.isComposing) return; if (e.key === "Enter") { e.preventDefault(); void add(); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(true); } }} />
      <span class="muted tv-hint">{busy ? "Adding…" : "Enter adds it"}</span>
    </span>
  );
}
