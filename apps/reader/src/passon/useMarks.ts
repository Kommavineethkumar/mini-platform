// Turn words into a task, event or card (Labs: `labsPassOn`): the marks of the PDF that is open. Kept on this device as Study
// keeps its excerpts, found again on the pages by their words, and followed to where their tasks and events stand now: Board and
// Schedule are asked once when the PDF opens and once each time the Reader comes back into sight, and only about these marks.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { Context } from "@mini/types";
import { read } from "../neighbours/client";
import type { Placed } from "../passageSeek";
import type { DocState, ReaderSession } from "../session";
import { onTop } from "../stored";
import { ACTIONS, boardHere, eventStatuses, eventsToAsk, READER_APP, taskStatuses, TASKS_MAX, type Status } from "./apps";
import { passKey, readMarks, withMark, writeMarksOver, type Mark } from "./model";
import { PASS_TASK } from "./switch";
import { usePlaced } from "./usePlaced";

/** How long the other app may take to say where things stand. Board may have to ask the team's server first. */
export const STATUS_MS = 6000;
/** Coming back is heard more than once: one look is enough. */
const AGAIN_MS = 1000;

export const contextNow = (): Context | undefined => { try { return mini.context; } catch { return undefined; } };
const placeWords = (c: Context | undefined): string => JSON.stringify([c?.account, c?.org, c?.workspace, c?.project]);

/** Where one PDF's marks are kept. */
export interface Shelf { key: string; workspace: string }

/** Marks made for a workspace that was left before the other app answered: kept when the person is back there. */
const late = new Map<string, Mark[]>();

const NONE: readonly Mark[] = [], NO_WORD: ReadonlyMap<string, Status> = new Map();

export interface Marks {
  shelf: Shelf | null;
  /** What is kept for this PDF has been read. */
  loaded: boolean;
  marks: readonly Mark[];
  statuses: ReadonlyMap<string, Status>;
  setStatus(id: string, status: Status): void;
  /** Where each passage is now; null for one that is gone, and nothing yet for one still looked for. */
  at: ReadonlyMap<string, Placed | null>;
  /** Changes a PDF's marks, read fresh from storage first so another Reader pane's are kept. Rejects when they were not saved. */
  change(shelf: Shelf, fn: (m: readonly Mark[]) => readonly Mark[]): Promise<void>;
}

/** `moves` goes up when what is kept for a PDF was moved in storage (home/): it is read again. */
export function useMarks({ session, s, here, moves, problem }: { session: ReaderSession; s: DocState; here: ReadonlySet<string>; moves: number; problem(text: string): void }): Marks {
  const context = contextNow(), workspace = context?.workspace ?? "", generation = s.generation;
  const key = s.status === "ready" && s.path && workspace ? passKey(workspace, s.path) : null;
  const shelf = useMemo(() => (key ? { key, workspace } : null), [key, workspace]);
  const [held, setHeld] = useState<{ key: string; marks: readonly Mark[] } | null>(null);
  const loaded = held !== null && held.key === key, marks = loaded ? held.marks : NONE;
  const now = useRef({ key, marks, problem });
  now.current = { key, marks, problem };

  // ---- coming back into sight ------------------------------------------------------------------------------------------
  const [seen, setSeen] = useState(0);
  const looked = useRef(0);
  useEffect(() => mini.on("visibility", (visible) => {
    if (!visible || Date.now() - looked.current < AGAIN_MS) return;
    looked.current = Date.now();
    setSeen((n) => n + 1);
  }), []);

  // ---- kept on this device ---------------------------------------------------------------------------------------------
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  const change = useCallback((to: Shelf, fn: (m: readonly Mark[]) => readonly Mark[]): Promise<void> => {
    const run = writes.current.then(async () => {
      let next: readonly Mark[] = NONE;
      await onTop(mini.kv, to.key, to.workspace, (raw) => { const stored = readMarks(raw); next = fn(stored); return next === stored ? undefined : writeMarksOver(raw, next); });
      if (now.current.key === to.key) setHeld({ key: to.key, marks: next });
    });
    writes.current = run.catch(() => {});
    return run;
  }, []);
  useEffect(() => {
    if (!shelf) return;
    looked.current = Date.now();
    let on = true;
    const waited = late.get(shelf.key);
    if (waited) { late.delete(shelf.key); void change(shelf, (m) => waited.reduce<readonly Mark[]>((all, x) => withMark(all, x), m)).catch(() => {}); }
    // After any write on its way, so an older answer never lands on a newer one.
    void writes.current.then(() => mini.kv.get(shelf.key, shelf.workspace)).then((raw) => { if (on) setHeld({ key: shelf.key, marks: readMarks(raw) }); })
      .catch(() => { if (on) now.current.problem("Couldn’t read what you made from this PDF. Try opening it again."); });
    return () => { on = false; };
  }, [shelf, generation, seen, change, moves]);

  // ---- where things stand now ------------------------------------------------------------------------------------------
  const where = placeWords(context), board = boardHere(context);
  const [told, setTold] = useState<{ where: string; map: ReadonlyMap<string, Status> }>({ where, map: NO_WORD });
  const tasks = here.has(ACTIONS.tasks), events = here.has(ACTIONS.events);
  // `held` may still be the last PDF's when this one's key is already here: nothing is asked until its own marks are in.
  useEffect(() => {
    if (!loaded || !key) return;
    let on = true;
    const still = () => on && placeWords(contextNow()) === where;
    /** What was asked about loses its old word when no answer came: it may not be so any more. */
    const tell = (asked: readonly Mark[], said: ReadonlyMap<string, Status>) => {
      if (!still()) return;
      setTold((was) => {
        const map = new Map(was.where === where ? was.map : NO_WORD);
        for (const m of asked) { const word = said.get(m.id); if (word) map.set(m.id, word); else map.delete(m.id); }
        return { where, map };
      });
    };
    const onBoard = now.current.marks.filter((m) => m.kind === "task" && m.board === board);
    if (tasks && onBoard.length) void read(ACTIONS.tasks, { limit: TASKS_MAX }, STATUS_MS).then((r) => tell(onBoard, taskStatuses(r, onBoard)));
    const planned = eventsToAsk(now.current.marks, Date.now());
    if (events && planned.length) void read(ACTIONS.events, { app: READER_APP, tasks: planned.map((m) => `${PASS_TASK}${m.id}`) }, STATUS_MS).then((r) => tell(planned, eventStatuses(r, planned, Date.now())));
    return () => { on = false; };
  }, [key, loaded, generation, seen, where, board, tasks, events]);
  const setStatus = useCallback((id: string, status: Status) => {
    const w = placeWords(contextNow());
    setTold((was) => ({ where: w, map: new Map(was.where === w ? was.map : NO_WORD).set(id, status) }));
  }, []);

  const at = usePlaced(session, generation, marks);
  return { shelf, loaded, marks, statuses: told.where === where ? told.map : NO_WORD, setStatus, at, change };
}

/** Hold a mark whose workspace is not in front, so that it is not lost. */
export const keepForLater = (shelf: Shelf, m: Mark): void => { late.set(shelf.key, [...late.get(shelf.key) ?? [], m]); };
