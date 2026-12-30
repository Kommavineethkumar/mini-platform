// The To-dos page (labs): open checkboxes from the notes shown, by when. A ticked one stays in its place, struck through and
// with Undo, for a few seconds, then fades and the rows below move up.
import { homeWeek } from "@mini/types/region";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Checkbox, Empty, Field, IconButton, Skeleton, useFlip, useKeepFocus } from "@mini/kit";
import type { NoteView } from "../core";
import { walkRows } from "../shelf/ShelfRail";
import { FILTER_FROM, WHEN_LABEL, dateOf, dayOf, daysBetween, filterTodos, groupTodos, todosIn, weekEnd, type Todo } from "./model";

/** How long a ticked to-do stays with its Undo, and how long it takes to fade (`--dur-slow`). */
export const UNDO_MS = 6000;
const FADE_MS = 240;
/** Rows drawn before "Show more". */
const PAGE = 200;

/** A to-do ticked here: being saved, saved and waiting with Undo, or fading. */
type Held = { todo: Todo; state: "saving" | "done" | "leaving" };

/** The first day of the week where the person is: 1 for Monday to 7 for Sunday. */
const firstDay = (): number => homeWeek().first;

/** A day in the person's words: Tomorrow, or the weekday and date (with the year when it is far off). */
export function dayWords(day: string, today: string): string {
  const away = daysBetween(today, day);
  if (away === 0) return "Today";
  if (away === 1) return "Tomorrow";
  if (away === -1) return "Yesterday";
  return dateOf(day).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", ...(Math.abs(away) < 300 ? {} : { year: "numeric" }) });
}

function Row({ todo, held, dated, late, today, readOnly, busy, onTick, onOpen }: {
  todo: Todo; held: Held["state"] | undefined; dated: boolean; late: boolean; today: string; readOnly: boolean; busy: boolean; onTick: (done: boolean) => void; onOpen: () => void;
}) {
  return (
    <li dir="auto" class={`todo-row${held ? " done" : ""}${held === "leaving" ? " leaving" : ""}`} data-flip-key={todo.key} data-todo={todo.key}>
      <Checkbox checked={!!held} disabled={readOnly || busy} onChange={onTick} label={<span class="sr-only">{todo.shown}</span>} />
      <button type="button" class="todo-open" title={`Open “${todo.note}” at this line`} onClick={onOpen}>
        <span class="todo-words">{todo.shown}</span>
        {dated && <span class="todo-where"><span class="todo-note" dir="auto" title={todo.note}>{todo.note}</span>{todo.due && todo.due !== today && <span class={late ? "todo-late" : undefined}>{dayWords(todo.due, today)}</span>}</span>}
      </button>
      {held === "done" && <Button size="sm" kind="ghost" class="todo-undo" onClick={() => onTick(false)}>Undo<span class="sr-only">: {todo.shown}</span></Button>}
    </li>
  );
}

export function TodoPage({ notes, readOnly, compact, query, setQuery, landing, more, earlier, tick, openTodo, onBack }: {
  notes: readonly NoteView[] | null; readOnly: boolean; compact: boolean;
  query: string; setQuery: (query: string) => void;
  /** The to-do to come back to, after its note was opened from here. */
  landing: string | undefined;
  /** There are older notes than could be read. */
  more: boolean;
  /** The older notes are still being read, or could not be read. The recent notes can still be used. */
  earlier?: "reading" | "unavailable" | undefined;
  tick: (todo: Todo, done: boolean) => Promise<string | null>; openTodo: (todo: Todo) => void; onBack: () => void;
}) {
  const [held, setHeld] = useState<ReadonlyMap<string, Held>>(new Map());
  const [notice, setNotice] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const root = useRef<HTMLElement>(null);
  useKeepFocus(root);
  const list = useRef<HTMLDivElement>(null);
  const timers = useRef(new Map<string, number>());
  const live = useRef(true);
  useEffect(() => () => { live.current = false; for (const t of timers.current.values()) window.clearTimeout(t); }, []);
  const today = dayOf(new Date());
  // Notes keep the place they had when the page first saw them: ticking a box makes its note the newest, and nothing should jump.
  const ranks = useRef(new Map<string, number>());
  const rank = (id: string) => { const r = ranks.current.get(id) ?? ranks.current.size; ranks.current.set(id, r); return r; };

  const open = useMemo(() => todosIn(notes ?? [], today).filter((t) => !held.has(t.key)), [notes, today, held]);
  const rows = useMemo(() => {
    for (const n of notes ?? []) rank(n.id);
    return [...open, ...[...held.values()].map((h) => h.todo)];
  }, [open, held, notes]);
  const matching = useMemo(() => filterTodos(rows, query), [rows, query]);
  const groups = useMemo(() => groupTodos(matching, today, weekEnd(today, firstDay()), rank), [matching, today]);
  let left = limit;
  const drawn = groups.flatMap((g) => {
    const parts = g.parts.flatMap((p) => { const items = p.items.slice(0, Math.max(0, left)); left -= items.length; return items.length ? [{ ...p, items }] : []; });
    return parts.length ? [{ ...g, parts }] : [];
  });
  useFlip(drawn.flatMap((g) => g.parts.flatMap((p) => p.items.map((t) => t.key))), list, { selector: ".todo-row" });

  const hold = (key: string, next: Held | null) => setHeld((cur) => { const m = new Map(cur); if (next) m.set(key, next); else m.delete(key); return m; });
  const rowOf = (key: string) => [...(list.current?.querySelectorAll<HTMLElement>(".todo-row") ?? [])].find((r) => r.dataset.todo === key);
  /** Let a ticked row go once its time is up, but never from under the keyboard or a pointer on its Undo. */
  const settle = (todo: Todo, wait: number) => {
    window.clearTimeout(timers.current.get(todo.key));
    timers.current.set(todo.key, window.setTimeout(() => {
      const row = rowOf(todo.key), at = document.activeElement;
      if (row && ((at instanceof HTMLElement && row.contains(at) && at.matches(":focus-visible")) || row.querySelector(".todo-undo:hover"))) { settle(todo, 1000); return; }
      hold(todo.key, { todo, state: "leaving" });
      timers.current.set(todo.key, window.setTimeout(() => { timers.current.delete(todo.key); hold(todo.key, null); }, FADE_MS));
    }, wait));
  };
  const onTick = async (todo: Todo, done: boolean) => {
    const was = held.get(todo.key);
    if (was?.state === "saving" || was?.state === "leaving") return;
    window.clearTimeout(timers.current.get(todo.key));
    setNotice(null);
    const row = rowOf(todo.key), fromUndo = !done && !!row?.querySelector(".todo-undo")?.contains(document.activeElement);
    hold(todo.key, { todo, state: "saving" });
    const why = await tick(todo, done);
    if (!live.current) return;
    if (why) {
      setNotice(why);
      hold(todo.key, was ?? null);
      if (was) settle(todo, UNDO_MS);
      return;
    }
    if (done) { hold(todo.key, { todo, state: "done" }); settle(todo, UNDO_MS); setSaid(`Done: ${todo.shown}. Undo is next to it.`); }
    else { hold(todo.key, null); setSaid(`Open again: ${todo.shown}.`); if (fromUndo) setTimeout(() => rowOf(todo.key)?.querySelector<HTMLElement>("input")?.focus(), 0); }
  };

  // Back from a note opened here: the same to-do is in view and has the keyboard. Opened fresh in a narrow pane, where the
  // list went away with the button that was pressed, the page itself takes it.
  useEffect(() => {
    const row = landing ? rowOf(landing) : undefined;
    if (row) { row.scrollIntoView?.({ block: "center" }); row.querySelector<HTMLElement>(".todo-open")?.focus({ preventScroll: true }); }
    else if (compact) root.current?.focus();
  }, []);

  const filtering = query.trim() !== "";
  // Once offered, the filter stays while the page is open: ticking a few boxes must not take it away.
  const filterable = useRef(false);
  filterable.current ||= rows.length > FILTER_FROM || filtering;
  const hidden = matching.length - Math.min(limit, matching.length);
  return (
    <section ref={root} class="editor todo-page" aria-label="To-dos" tabIndex={-1} data-mini-region="todos" data-mini-region-label="To-dos">
      <div class="bar" data-mini-region="todos/header" data-mini-region-label="To-dos header">
        {compact && <IconButton icon="left" label="Back to notes" onClick={onBack} />}
        <h2 class="grow">To-dos{open.length > 0 && <span class="todo-total">{open.length} open</span>}</h2>
        {filterable.current && rows.length > 0 && <div class="todo-filter"><Field value={query} onInput={(q) => { setQuery(q); setLimit(PAGE); }} icon="search" placeholder="Filter to-dos" /></div>}
      </div>
      <div class="sr-only" role="status" aria-live="polite">{said}</div>
      {notice && <Banner tone="warn" layout="bleed" onDismiss={() => setNotice(null)}>{notice}</Banner>}
      {earlier && <p class="todo-foot" role="status">{earlier === "reading" ? "Looking through older notes…" : "Older notes could not be read. Showing recent notes only."}</p>}
      {notes === null ? <div class="todo-scroll" role="status" aria-busy="true" aria-label="Loading to-dos">{["60%", "45%", "55%"].map((w) => <div key={w} class="todo-skel"><Skeleton width={16} height={16} radius={4} /><Skeleton width={w} height={11} /></div>)}</div>
        : rows.length === 0 ? <div class="center"><Empty icon={earlier || more ? "search" : "check"} title={earlier || more ? "No open to-dos in the notes read" : "Nothing left to do"} sub={earlier ? "Older notes may have more to-dos." : more ? "These are from your 500 most recent notes." : readOnly ? "Open to-dos from these notes show here." : "Open to-dos from all your notes show here. To add one, start a line in any note with “- [ ] ”."} /></div>
        : matching.length === 0 ? <div class="center"><Empty icon="search" title="No matches" sub={`No open to-do${earlier || more ? " in the notes read" : ""} has “${query.trim()}”.`} action={<Button size="sm" onClick={() => setQuery("")}>Show all to-dos</Button>} /></div>
        : (
          // biome-ignore lint/a11y/noStaticElementInteractions: the arrows only move between the boxes and buttons inside, which stay in the Tab order
          <div ref={list} class="todo-scroll" onKeyDown={(e) => walkRows(e, list.current, (e.target as HTMLElement).tagName === "INPUT" ? ".todo-row input" : ".todo-open")}>
            {drawn.map((g) => (
              <section key={g.id} class="todo-group" aria-labelledby={`todos-${g.id}`}>
                <h3 id={`todos-${g.id}`} class="todo-when">{WHEN_LABEL[g.id]}</h3>
                {g.parts.map((p) => (
                  <div key={p.key} class="todo-part">
                    {p.note !== null && <h4 class="todo-from" dir="auto" title={p.note}>{p.note}</h4>}
                    <ul>
                      {p.items.map((t) => <Row key={t.key} todo={t} held={held.get(t.key)?.state} busy={held.get(t.key)?.state === "leaving"} dated={g.id !== "none"} late={g.id === "overdue"} today={today} readOnly={readOnly} onTick={(done) => void onTick(t, done)} onOpen={() => openTodo(t)} />)}
                    </ul>
                  </div>
                ))}
              </section>
            ))}
            {hidden > 0 && <Button size="sm" kind="ghost" onClick={() => setLimit((n) => n + PAGE)}>Show {Math.min(PAGE, hidden)} more</Button>}
            {more && hidden === 0 && <p class="todo-foot">These are from your 500 most recent notes.</p>}
          </div>
        )}
    </section>
  );
}
