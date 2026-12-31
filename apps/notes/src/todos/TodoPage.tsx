// The To-dos page (labs): open checkboxes from the notes shown, by when. A ticked one stays in its place, struck through and
// with Undo, for a few seconds, then fades and the rows below move up.
import { homeWeek } from "@mini/types/region";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Checkbox, Empty, Field, IconButton, MenuItem, Popover, Skeleton, useFlip, useKeepFocus, useUnsaved } from "@mini/kit";
import { useLocalDay } from "../bringback/useLocalDay";
import { LISTED_MOST, type NoteView } from "../core";
import { walkRows } from "../shelf/ShelfRail";
import { FILTER_FROM, WHEN_LABEL, dateOf, daysBetween, filterTodos, groupTodos, plainWords, todosIn, weekEnd, type Todo } from "./model";
import { laterWords } from "./move";

/** How long a ticked to-do stays with its Undo, and how long it takes to fade (`--dur-slow`). */
export const UNDO_MS = 6000;
const FADE_MS = 240;
/** Rows drawn before "Show more". */
const PAGE = 200;

/** A to-do ticked here: being saved, saved and waiting with Undo, or fading. */
type Held = { todo: Todo; state: "saving" | "done" | "leaving" };

/** The first day of the week where the person is: 1 for Monday to 7 for Sunday. */
const firstDay = (): number => homeWeek().first;

/** "Add a to-do": what is typed goes into this person's To-dos note, and shows in the list by the date in it. */
function Adder({ add, added }: { add: (words: string) => Promise<string | null>; added: (words: string) => void }) {
  const [words, setWords] = useState(""), [busy, setBusy] = useState(false), [why, setWhy] = useState<string | null>(null);
  useUnsaved(!!words.trim());
  const save = async () => {
    if (!words.trim() || busy) return;
    setBusy(true); setWhy(null);
    const no = await add(words);
    setBusy(false);
    // Words typed while it was saving are the next one's.
    if (no) setWhy(no); else { setWords((now) => (now === words ? "" : now)); added(words.trim()); }
  };
  return (
    <div class="todo-add">
      <Field value={words} onInput={(v) => { setWords(v); setWhy(null); }} onEnter={() => void save()} icon="plus" placeholder="Add a to-do, with a date if it has one" ariaLabel="Add a to-do" error={why ?? undefined} />
      <Button size="sm" disabled={!words.trim()} busy={busy} onClick={() => void save()}>Add</Button>
    </div>
  );
}

/** A day in the person's words: Tomorrow, or the weekday and date (with the year when it is far off). */
export function dayWords(day: string, today: string): string {
  const away = daysBetween(today, day);
  if (away === 0) return "Today";
  if (away === 1) return "Tomorrow";
  if (away === -1) return "Yesterday";
  return dateOf(day).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", ...(Math.abs(away) < 300 ? {} : { year: "numeric" }) });
}

type Later = ReturnType<typeof laterWords>[number];

function Row({ todo, held, dated, late, today, readOnly, busy, onTick, onOpen, onLater }: {
  todo: Todo; held: Held["state"] | undefined; dated: boolean; late: boolean; today: string; readOnly: boolean; busy: boolean; onTick: (done: boolean) => void; onOpen: () => void; onLater: (to: Later) => void;
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  // What is due or late can wait for another day; what is still ahead has its day already.
  const later = held || readOnly || todo.due === null || todo.due > today ? [] : laterWords(todo, today);
  return (
    <li dir="auto" class={`todo-row${held ? " done" : ""}${held === "leaving" ? " leaving" : ""}`} data-flip-key={todo.key} data-todo={todo.key}>
      <Checkbox checked={!!held} disabled={readOnly || busy} onChange={onTick} label={<span class="sr-only">{todo.shown}</span>} />
      <button type="button" class="todo-open" title={`Open “${todo.note}” at this line`} onClick={onOpen}>
        <span class="todo-words">{todo.shown}</span>
        {dated && <span class="todo-where"><span class="todo-note" dir="auto" title={todo.note}>{todo.note}</span>{todo.due && todo.due !== today && <span class={late ? "todo-late" : undefined}>{dayWords(todo.due, today)}</span>}</span>}
      </button>
      {held === "done" && <Button size="sm" kind="ghost" class="todo-undo" onClick={() => onTick(false)}>Undo<span class="sr-only">: {todo.shown}</span></Button>}
      {later.length > 0 && <Button size="sm" kind="ghost" class="todo-later" icon="cal" label={`Move “${todo.shown}” to another day`} haspopup="menu" expanded={!!at}
        onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? null : { x: b.right - 220, y: b.bottom + 4 }); }}>Later</Button>}
      {at && <Popover x={at.x} y={at.y} width={220} label="Move to another day" onClose={() => setAt(null)}>
        {later.map((to) => <MenuItem key={to.name} icon="cal" sub={dateOf(to.day).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })} onClick={() => { setAt(null); onLater(to); }}>{to.name === "tomorrow" ? "Tomorrow" : "Next week"}</MenuItem>)}
      </Popover>}
    </li>
  );
}

export function TodoPage({ notes, readOnly, compact, query, setQuery, landing, more, tick, reword, add, openTodo, onBack }: {
  notes: readonly NoteView[] | null; readOnly: boolean; compact: boolean;
  query: string; setQuery: (query: string) => void;
  /** The to-do to come back to, after its note was opened from here. */
  landing: string | undefined;
  /** There are older notes than could be read. */
  more: boolean;
  tick: (todo: Todo, done: boolean) => Promise<string | null>;
  /** Write other words in place of a to-do's; answers why not, or null. */
  reword: (todo: Todo, words: string) => Promise<string | null>;
  /** Add one to the person's own; absent where these are a team's notes. */
  add?: ((words: string) => Promise<string | null>) | undefined; openTodo: (todo: Todo) => void; onBack: () => void;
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
  const today = useLocalDay(true);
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

  /** The to-do put off last, as it reads now and as it read before, so that it can be put back. */
  const [moved, setMoved] = useState<{ now: Todo; was: string; name: string } | null>(null);
  const put = async (todo: Todo, words: string, after: () => void) => {
    setNotice(null); setMoved(null);
    const why = await reword(todo, words);
    if (!live.current) return;
    if (why) setNotice(why); else after();
  };
  const onLater = (todo: Todo, to: Later) => {
    const now = { ...todo, text: to.words };
    return put(todo, to.words, () => {
      setMoved({ now, was: todo.text, name: to.name }); setSaid(`Moved to ${to.name}: ${todo.shown}.`);
      setTimeout(() => rowOf(`${todo.noteId}:${todo.line}:${to.words}`)?.querySelector<HTMLElement>(".todo-open")?.focus({ preventScroll: true }), 0);
    });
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
      {moved && <Banner layout="bleed" role="note" onDismiss={() => setMoved(null)} action={<Button size="sm" onClick={() => void put(moved.now, moved.was, () => setSaid(`Back on its day: ${moved.was}.`))}>Undo</Button>}>Moved to {moved.name}: {plainWords(moved.was)}</Banner>}
      {add && notes !== null && <Adder add={add} added={(words) => { if (query) setQuery(""); setMoved(null); setSaid(`Added: ${words}.`); }} />}
      {notes === null ? <div class="todo-scroll" role="status" aria-busy="true" aria-label="Loading to-dos">{["60%", "45%", "55%"].map((w) => <div key={w} class="todo-skel"><Skeleton width={16} height={16} radius={4} /><Skeleton width={w} height={11} /></div>)}</div>
        : rows.length === 0 ? <div class="center"><Empty icon="check" title="Nothing left to do" sub={readOnly ? "Open to-dos from these notes show here." : add ? "Open to-dos from all your notes show here. Add one above, or start a line in any note with “- [ ] ”." : "Open to-dos from all your notes show here. To add one, start a line in any note with “- [ ] ”."} /></div>
        : matching.length === 0 ? <div class="center"><Empty icon="search" title="No matches" sub={`No open to-do has “${query.trim()}”.`} action={<Button size="sm" onClick={() => setQuery("")}>Show all to-dos</Button>} /></div>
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
                      {p.items.map((t) => <Row key={t.key} todo={t} held={held.get(t.key)?.state} busy={held.get(t.key)?.state === "leaving"} dated={g.id !== "none"} late={g.id === "overdue"} today={today} readOnly={readOnly} onTick={(done) => void onTick(t, done)} onOpen={() => openTodo(t)} onLater={(to) => void onLater(t, to)} />)}
                    </ul>
                  </div>
                ))}
              </section>
            ))}
            {hidden > 0 && <Button size="sm" kind="ghost" onClick={() => setLimit((n) => n + PAGE)}>Show {Math.min(PAGE, hidden)} more</Button>}
            {more && hidden === 0 && <p class="todo-foot">These are from your {LISTED_MOST.toLocaleString("en-US")} most recent notes.</p>}
          </div>
        )}
    </section>
  );
}
