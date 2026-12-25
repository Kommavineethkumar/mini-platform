// The day in one line, in the greeting: what is left of today as blocks, the free time between them, and tomorrow once today is over
// (core/dayLine.ts). A press on an event opens its day in Schedule; a press on free time offers what it can be used for: a focus
// block that ends with it, or time in Schedule for a task that is due. It is there only when Schedule has something to show, and
// not while someone else may be looking. The tasks are read when free time is pressed, and nothing here is kept.
import { NO_WORKING_DAYS, MenuItem, MenuSep, Popover, readWorkingDays, type WorkingDays } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useState } from "preact/hooks";
import { FOCUS_APP, FOCUS_START, SCHEDULE_APP, dayLine, focusOffers, freeMinutes, openDay, planIn, tasksFor, type DayLine as Line, type Piece } from "../core/dayLine";
import { dayAfter, dayOf } from "../core/days";
import { timeOfDay } from "../core/format";
import { shortLength } from "../core/nextUp";
import { boardOf, type Board } from "../core/settle";
import { TASKS_ASKED } from "../core/wrapup";
import type { Store } from "../store";
import { dayShown, useStore } from "./ctx";
import { audience, showsAll } from "./Redacted";

const BOARD_APP = "dev.mini.teamboard", MENU_WIDTH = 300, MIN = 60_000;
/** While it is on screen, it asks Schedule again this often. */
const AGAIN_MS = 2 * MIN;
const here = (store: Store, app: string): boolean => store.decls.value.some((d) => d.appId === app);
/** On a team's board only the person's own tasks are theirs to do; a personal board has nobody to assign to. */
const mine = (store: Store) => (!store.orgWorkspace() || !store.docWorkspace || store.docWorkspace.startsWith("local:") ? {} : { assignee: "me" });

function useDay(store: Store, on: boolean): Line | null {
  const now = store.minute.value, ws = store.workspace(), away = store.hiddenSince.value !== null, today = dayOf(now);
  const [read, setRead] = useState<{ ws: string; out: unknown; working: WorkingDays } | null>(null);
  const ask = on && !away && here(store, SCHEDULE_APP);
  useEffect(() => {
    if (!ask) return;
    let live = true;
    const days = { from: today, to: dayAfter(now) };
    void Promise.all([store.readDay({ ...days, limit: 100 }), store.readHours(days).then(readWorkingDays, () => NO_WORKING_DAYS)])
      .then(([out, working]) => { if (live) setRead({ ws, out, working }); });
    return () => { live = false; };
  }, [store, ask, ws, today, Math.floor(now / AGAIN_MS)]);
  return useMemo(() => (on && read && read.ws === ws ? dayLine(read.out, now, read.working) : null), [on, read, ws, now]);
}

export function DayLine({ id }: { id: string }) {
  const store = useStore();
  void audience.value; // subscribe: `showsAll` reads the current audience
  const line = useDay(store, !store.editing.value && showsAll("private"));
  const [menu, setMenu] = useState<{ piece: Piece; x: number; y: number } | null>(null);
  const shown = !!line;
  useLayoutEffect(() => { dayShown.value = shown; }, [shown]);
  useEffect(() => () => { dayShown.value = false; }, []);
  if (!line) return null;
  const span = line.to - line.from, at = (ms: number) => `${((ms - line.from) / span) * 100}%`;
  const between = (p: Piece) => `${timeOfDay(p.start)} to ${timeOfDay(p.end)}`;
  const box = (p: Piece) => ({ insetInlineStart: at(p.start), width: `${((p.end - p.start) / span) * 100}%` });
  const openMenu = (p: Piece, e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    // On the pointer where there is one: a stretch of free time can be most of the line.
    setMenu({ piece: p, x: Math.max(8, Math.min(e.detail ? e.clientX : r.left, window.innerWidth - MENU_WIDTH - 8)), y: r.bottom + 4 });
  };
  return (
    <section class="day" aria-label={`${line.tomorrow ? "Tomorrow" : "The rest of today"}, ${shortLength(line.free)} free`}>
      {line.tomorrow && <span class="day-w">Tomorrow</span>}
      <div class="day-in">
        <div class="day-bar">
          {line.pieces.map((p) => (p.kind === "event" ? (
            <button type="button" key={`e${p.start}`} class="day-p day-e" data-now={p.now ? "" : undefined} style={box(p)} title={`${p.title}, ${between(p)}`}
              aria-label={`${p.title}, ${between(p)}${p.now ? ", now" : ""}. Open in Schedule`} onClick={() => store.open(openDay(line.day, Date.now()))}>
              <span class="day-t" dir="auto">{p.title}</span>
            </button>
          ) : (
            <button type="button" key={`f${p.end}`} class="day-p day-f" data-long={freeMinutes(p) > 60 && freeMinutes(p) % 60 ? "" : undefined} style={box(p)} title={`Free, ${between(p)}`} aria-haspopup="menu" aria-expanded={menu?.piece.end === p.end}
              aria-label={`Free, ${between(p)}. Use this time`} onClick={(e) => openMenu(p, e)}>
              <span class="day-t">{shortLength(freeMinutes(p))}<span class="day-x"> free</span></span>
            </button>
          )))}
          {line.now !== null && <span class="day-now" style={{ insetInlineStart: at(line.now) }} aria-hidden="true" />}
        </div>
        <div class="day-hours num" aria-hidden="true">{line.ticks.map((t) => <span key={t} style={{ insetInlineStart: at(t) }}>{new Date(t).toLocaleTimeString(undefined, { hour: "numeric" })}</span>)}</div>
      </div>
      {menu && <FreeMenu store={store} id={id} line={line} piece={menu.piece} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
    </section>
  );
}

/** What this free time can be used for. Focus starts at once; a task opens Schedule's own form, which saves nothing by itself. */
function FreeMenu({ store, id, line, piece, x, y, onClose }: { store: Store; id: string; line: Line; piece: Piece; x: number; y: number; onClose: () => void }) {
  const board = here(store, BOARD_APP);
  const [tasks, setTasks] = useState<Board | "reading" | null>(board ? "reading" : null);
  useEffect(() => {
    if (!board) return;
    let live = true;
    void store.readOther("teamboard.tasks.list.v1", { limit: TASKS_ASKED, ...mine(store) }).then(boardOf, () => null).then((b) => { if (live) setTasks(b); });
    return () => { live = false; };
  }, [store, board]);
  const now = Date.now(), today = dayOf(now), lengths = here(store, FOCUS_APP) ? focusOffers(piece, now) : [];
  const due = tasks && tasks !== "reading" ? tasksFor(tasks.tasks, line.day) : [], project = tasks && tasks !== "reading" ? tasks.project : undefined;
  const pick = (fn: () => void) => () => { onClose(); fn(); };
  const focus = (minutes: number) => pick(() => {
    const until = timeOfDay(Date.now() + minutes * MIN);
    void store.runAction(id, { id: FOCUS_START, label: "Focus", input: { title: "Focus", minutes }, done: `Focusing until ${until}` }).then((ok) => { if (ok) store.refreshApp(FOCUS_APP); });
  });
  return (
    <Popover x={x} y={y} width={MENU_WIDTH} label="Use this time" onClose={onClose}>
      {lengths.map((n) => <MenuItem key={n} icon="clock" onClick={focus(n)}>{n * MIN > piece.end - now - MIN ? `Focus until ${timeOfDay(piece.end)}` : `Focus for ${shortLength(n)}`}</MenuItem>)}
      <MenuItem icon="cal" onClick={pick(() => store.open(openDay(line.day, Date.now())))}>{line.tomorrow ? "Open tomorrow in Schedule" : "Open today in Schedule"}</MenuItem>
      {tasks === "reading" && <><MenuSep /><MenuItem disabled>Reading your tasks…</MenuItem></>}
      {due.length > 0 && (
        <fieldset class="day-make" aria-label="Make time for a task">
          <MenuSep />
          <span class="day-cap" aria-hidden="true">Make time for</span>
          {due.map((t) => <MenuItem key={t.id} icon="plus" sub={t.due < today ? "Overdue" : t.due === today ? "Due today" : "Due tomorrow"} onClick={pick(() => store.open(planIn(piece, t, Date.now(), project)))}>{t.title}</MenuItem>)}
        </fieldset>
      )}
    </Popover>
  );
}
