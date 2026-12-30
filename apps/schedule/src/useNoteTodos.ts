// The dated to-dos of Notes for "Fit my tasks" (Labs), and ticking one off. Notes is asked only while there is a use for the answer:
// the panel is open, or a block for one of its to-dos is on the calendar. Then again when Schedule comes back into view or is
// clicked (a to-do may have been ticked in the pane beside it), and now and then. The only write is a tick, on the person's press.
import { actionsHere } from "@mini/kit";
import { MiniApiError, mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { addDays, dayKey, startOfDay } from "./model";
import { SLIPPED_DAYS, TODO_DAYS, noteTasks, tickedTasks, type PlanTask } from "./taskBlocks";
import { actionIds, refused, type BoardState } from "./useBoardTasks";

const DATED = "notes.todos.dated.v1", TICKED = "notes.todos.ticked.v1", SET = "notes.todo.set.v1";
const REFRESH_MS = 5 * 60_000, SAME_RETURN_MS = 500;
/** After this long the panel says that Notes did not answer. An answer that still comes is used. */
export const PATIENCE_MS = 6000;
/** A block that passed is brought up for four weeks, and its to-do may have been two weeks past its date when it was made. */
const BACK_DAYS = SLIPPED_DAYS + TODO_DAYS, AHEAD_DAYS = 366;

export interface NotesRead {
  state: BoardState;
  /** The open ones with a date, and those ticked lately. */
  todos: PlanTask[];
  /** `todos` holds every open one, so one that is not there is not open any more. */
  all: boolean;
  /** Notes can be asked to tick. */
  canTick: boolean;
}
const NONE: NotesRead = { state: "loading", todos: [], all: false, canTick: false };

/** Where a to-do was when it was last seen open: what Notes needs to tick it, or to open it again. */
export const lineOf = (at: string | undefined): { line: number; text: string } | null => {
  const m = at === undefined ? null : /^(\d{1,6}):([\s\S]+)$/.exec(at);
  return m?.[2] ? { line: Number(m[1]), text: m[2] } : null;
};

export const LOCKED = "This note is locked for other apps. Tick it in Notes.";
/** What a press that came to nothing says. Notes' own words when it has some: that the line changed, or that the note is in Trash. */
function tickRefused(e: unknown, done: boolean): string {
  const not = done ? "It was not ticked." : "It was not opened again.", code = e instanceof MiniApiError ? e.code : "";
  // A Notes that does not say `locked` yet refuses in words written for an agent.
  if (e instanceof Error && /agents can only read/i.test(e.message)) return `${not} ${LOCKED}`;
  if (refused(e) || code === "request_denied") return `${not} Schedule was not allowed to change the note.`;
  if (code === "request_expired") return `${not} The request was not answered in time.`;
  const said = e instanceof Error && !/^(?:timeout|upstream_error|network_error)$/.test(code) ? e.message.trim() : "";
  return `${not} ${said || "Notes did not answer. Look in the note before you try again."}`;
}

/** `place`: which schedule is open; null reads nothing. `ticked`: a block for a to-do is there, so it matters whether it is done. */
export function useNoteTodos(place: string | null, ticked: boolean): NotesRead & { retry: () => void; tick: (id: string, done: boolean) => Promise<string | null> } {
  const [read, setRead] = useState<NotesRead & { place: string | null }>({ ...NONE, place });
  const turn = useRef(0);
  const placeNow = useRef(place);
  placeNow.current = place;
  /** Ticked from here. Notes tells of a tick only when an earlier version of the note proves it, so until the to-do is open again this is remembered. */
  const here = useRef(new Map<string, PlanTask>());
  const ask = useRef(() => {});
  ask.current = () => {
    if (place === null) return;
    const mine = ++turn.current;
    let answered = false;
    const settle = (next: NotesRead) => { if (mine === turn.current) setRead((was) => (next.state === "failed" && was.place === place && was.state === "ok" ? was : { ...next, place })); };
    const slow = setTimeout(() => { if (!answered) settle({ ...NONE, state: "failed" }); }, PATIENCE_MS);
    void (async () => {
      const ids = actionIds(await actionsHere(mini));
      if (mine !== turn.current) return;
      if (!ids?.has(DATED)) { settle({ ...NONE, state: ids ? "missing" : "failed" }); return; }
      const today = startOfDay(Date.now()), since = addDays(today, -BACK_DAYS);
      const [dated, done] = await Promise.all([
        mini.call<unknown>(DATED, { today: dayKey(today), from: dayKey(since), to: dayKey(addDays(today, AHEAD_DAYS)) }),
        ticked && ids.has(TICKED) ? mini.call<unknown>(TICKED, { since }).catch(() => null) : null,
      ]);
      const open = noteTasks(dated);
      if (mine !== turn.current) return;
      if (!open) { settle({ ...NONE, state: "failed" }); return; }
      const seen = new Set(open.map((t) => t.id));
      for (const id of seen) here.current.delete(id);
      const over = [...here.current.values(), ...tickedTasks(done)].filter((t) => !seen.has(t.id) && seen.add(t.id));
      settle({ state: "ok", todos: [...open, ...over], all: (dated as { more?: unknown }).more !== true, canTick: ids.has(SET) });
    })().catch((e) => settle({ ...NONE, state: refused(e) ? "denied" : "failed" })).finally(() => { answered = true; clearTimeout(slow); });
  };
  useEffect(() => {
    if (place === null) return;
    let last = 0;
    const look = () => { last = Date.now(); ask.current(); };
    const stop = mini.activeInterval(look, REFRESH_MS, { immediate: true, resume: "always" });
    // One return is often heard twice: the view is shown, and the window has the keyboard.
    const again = () => { if (Math.abs(Date.now() - last) >= SAME_RETURN_MS) look(); };
    window.addEventListener("focus", again);
    return () => { turn.current++; stop(); window.removeEventListener("focus", again); };
  }, [place, ticked]);
  useEffect(() => { here.current.clear(); }, [place]);

  const shown = read.place === place && place !== null ? read : NONE;
  /** Ticks a to-do in its note, or opens it again. Answers what went wrong, in words. */
  const tick = async (id: string, done: boolean): Promise<string | null> => {
    const t = shown.todos.find((x) => x.id === id), at = lineOf(t?.note?.at), workspace = mini.context?.workspace;
    if (!t?.note || !at || !workspace) return "This to-do could not be found in its note. Open the note to change it.";
    const was = place;
    try { await mini.call(SET, { id: t.note.id, ...at, done, expectedWorkspace: workspace }); }
    catch (e) {
      ask.current();
      return tickRefused(e, done);
    }
    if (placeNow.current !== was) return null;
    const next = { ...t, done };
    if (done) here.current.set(id, next); else here.current.delete(id);
    setRead((r) => ({ ...r, todos: r.todos.map((x) => (x.id === id ? next : x)) }));
    ask.current();
    return null;
  };
  return { state: shown.state, todos: shown.todos, all: shown.all, canTick: shown.canTick, tick, retry: () => { setRead({ ...NONE, place }); ask.current(); } };
}
