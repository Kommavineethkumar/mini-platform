// The menu of one task, wherever it stands on the board, in the table or on the timeline: another column, another day or your own
// name in two presses, the top of its column, a copy, or off your board, without opening it. A right-click, the button in a card's corner, or M on the task that has the keyboard.
import type { RefObject } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { Icon, MenuGroup, MenuItem, MenuSep, Popover, useMenuGroups } from "@mini/kit";
import type { Column, Task } from "./core";
import { assigneeValue } from "./core";
import { columnsFor, daysFor } from "./cardDays";
import "./cardMenu.css";

const WIDTH = 220;
interface At { id: string; x: number; y: number }
export interface CardMenuState { at: At | null; /** From the keyboard or the button: under the task `id` stands on. */ openAt: (id: string, by?: Element) => void; close: () => void }

const cardOf = (id: string) => [...document.querySelectorAll<HTMLElement>("[data-task]")].find((n) => n.dataset.task === id);

/** Follows right-clicks on any task inside `page` while the person may change the board. */
export function useCardMenu(page: RefObject<HTMLElement>, on: boolean): CardMenuState {
  const [at, setAt] = useState<At | null>(null);
  useEffect(() => {
    const root = page.current;
    if (!on || !root) return;
    const menu = (e: MouseEvent) => {
      const from = e.target instanceof Element ? e.target.closest(".task-wrap, tr, [data-task]") : null;
      const card = from?.matches("[data-task]") ? from : from?.querySelector("[data-task]");
      // The status of a table row is a control of its own.
      if (!(card instanceof HTMLElement) || !card.dataset.task || (e.target as Element).closest("select, input")) return;
      e.preventDefault();
      // The task has the keyboard while its menu is open, so it comes back here after it, or goes where the task went.
      card.focus({ preventScroll: true });
      const r = card.getBoundingClientRect(), byKey = e.clientX === 0 && e.clientY === 0;
      setAt({ id: card.dataset.task, x: byKey ? r.left : e.clientX, y: byKey ? r.bottom : e.clientY });
    };
    root.addEventListener("contextmenu", menu);
    return () => root.removeEventListener("contextmenu", menu);
  }, [page, on]);
  const openAt = useCallback((id: string, by?: Element) => {
    const card = cardOf(id), r = (by ?? card)?.getBoundingClientRect();
    if (!r) return;
    card?.focus({ preventScroll: true });
    setAt({ id, x: by ? Math.max(0, r.right - WIDTH) : r.left, y: r.bottom });
  }, []);
  return { at, openAt, close: useCallback(() => setAt(null), []) };
}

/** The most rows it shows before the last ones go under a name. */
const MOST_ROWS = 10;

export function CardMenu({ menu, tasks, columns, done, today, first, onMove, onTop, onDue, onTake, onRename, onCover, onDuplicate, onDelete }: {
  menu: CardMenuState; tasks: readonly Task[]; columns: readonly Column[]; done: string | undefined; today: string;
  /** Whether a card is the first of its column. Undefined where the order of the column does not show. */ first: ((t: Task) => boolean) | undefined;
  /** Renames it on its card. Undefined where it is not drawn as one. */ onRename: ((t: Task) => void) | undefined;
  /** Sets its cover. Undefined where cards have none, or for who may not. */ onCover?: ((t: Task) => void) | undefined;
  onTop: (t: Task) => void; onDuplicate: (t: Task) => void;
  /** Deletes it, with an Undo. Undefined where a deletion is looked over first, in the task (a team's board). */ onDelete: ((t: Task) => void) | undefined;
  onMove: (id: string, column: string) => void; onDue: (t: Task, due: string | null) => void;
  /** Gives a task that nobody has to the person. Undefined where tasks have no assignee (your own board). */ onTake: ((t: Task) => void) | undefined;
}) {
  const shown = useRef<Task>();
  const groups = useMenuGroups("board-card");
  const task = menu.at ? tasks.find((t) => t.id === menu.at?.id) : undefined;
  shown.current = task;
  // A task a teammate deletes takes its menu with it.
  useEffect(() => { if (menu.at && !task) menu.close(); }, [menu, task]);
  if (!menu.at || !task) return null;
  // What is on the board when the row is pressed, not when the menu opened.
  const pick = (act: (t: Task) => void) => () => { const t = shown.current; menu.close(); if (t) act(t); };
  const to = columnsFor(task, columns, done), finished = task.column === done;
  const days = finished ? [] : daysFor(task, today), take = !finished && onTake && !assigneeValue(task), top = first && !first(task);
  const rows = to.length + days.length + (take ? 1 : 0) + (top ? 1 : 0) + 1 + (onRename ? 1 : 0) + (onCover ? 1 : 0) + (onDelete ? 1 : 0);
  return (
    <Popover x={menu.at.x} y={menu.at.y} width={WIDTH} label={task.title} onClose={menu.close}>
      {to.map((c) => <MenuItem key={c.id} icon={c.id === done ? "check" : "right"} onClick={pick((t) => onMove(t.id, c.id))}>Move to {c.name}</MenuItem>)}
      {top && <MenuItem icon="up" onClick={pick(onTop)}>Move to the top</MenuItem>}
      {!finished && <MenuSep />}
      {take && <MenuItem icon="users" onClick={pick(onTake)}>Assign to me</MenuItem>}
      {days.map((d) => <MenuItem key={d.label} icon={d.due ? "cal" : "x"} sub={d.day} onClick={pick((t) => onDue(t, d.due))}>{d.label}</MenuItem>)}
      <MenuSep />
      <MenuGroup id="more" label="More" icon="more" groups={groups} flat={rows <= MOST_ROWS}>
        {onRename && <MenuItem icon="text" shortcut="F2" onClick={pick(onRename)}>Rename</MenuItem>}
        {onCover && <MenuItem icon="image" onClick={pick(onCover)}>Cover…</MenuItem>}
        <MenuItem icon="copy" onClick={pick(onDuplicate)}>Duplicate</MenuItem>
        {onDelete && <MenuItem icon="trash" danger onClick={pick(onDelete)}>Delete</MenuItem>}
      </MenuGroup>
    </Popover>
  );
}

/** The way in for a pointer, in the corner beside "Run with Agent". The keyboard has M, so it is no Tab stop of its own. */
export function CardMenuButton({ task, onOpen }: { task: Task; onOpen: (id: string, by: Element) => void }) {
  return (
    <button type="button" class="card-more" tabIndex={-1} aria-haspopup="menu" aria-label={`Actions for ${task.title}`} title="Move it, change its date and more" onClick={(e) => onOpen(task.id, e.currentTarget)}>
      <Icon name="more" size={14} />
    </button>
  );
}
