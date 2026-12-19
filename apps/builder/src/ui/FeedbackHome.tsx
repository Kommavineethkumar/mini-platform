// Feedback comes home (Trail, Labs; core/feedback.ts): what people said about this app on a board or in a review session, back
// on its working screen. One quiet line ("3 notes came back: 2 from the board, 1 from the review session") that opens a short
// list; each note says where it came from (a chip that opens it there again) and which part it was on, with one primary action,
// Change this, that puts a change request in the chat box and waits for the person. Done ticks a note off for good (on this
// device); Not now sets it aside for this visit. New notes step in a beat apart, like people arriving through a Doorway; with
// reduced motion, or in a hidden frame, they simply appear.
//
// Closing the loop: Done also tells the app the note came from, which marks it "Changed in Builder" there. The line Done leaves
// says "Marked done." (and "Canvas will show it was changed." once Canvas said so) and offers Undo for a few seconds.
//
// This file asks and keeps; what a person sees (the count, Read, the list, the line Done leaves) is drawn by the one strip under
// the app's name, ui/AroundThisApp.tsx.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { WORK_FEEDBACK_POLL_MS, type WorkAsked, type WorkBoardUpdate, type WorkFeedbackApp, type WorkFeedbackBack, type WorkMade, type WorkMadeResult, type WorkOutline, type WorkReviewMade, type WorkScreenPart } from "@mini/sdk";
import {
  DONE_UNDO_MS, doneFor, homeNotes, markDone, noteOf, readDoneBook, storedDone, unmarkDone, type DoneBook, type FeedbackFrom, type HomeNote,
} from "../core/feedback";
import { isSketchNoteId } from "../core/arrivedSketch";

/** What Builder needs from Mini to ask: the link to Canvas and Creative, the frame's on-screen state, and its kv for Done. */
export interface FeedbackHost {
  source: () => {
    ask(project: string): Promise<WorkFeedbackBack>;
    /** Closing the loop: tell the app a note came from that it was dealt with (or not after all); true when it marked it. */
    answer?(project: string, app: WorkFeedbackApp, id: string, done: boolean): Promise<boolean>;
    /** Keeping the board and session in step (ui/BoardInStep.tsx): bring the board (Canvas) or review session (Creative) up to date. */
    update?(project: string, outline: WorkOutline, app?: WorkFeedbackApp, screen?: readonly WorkScreenPart[] | null): Promise<WorkBoardUpdate>;
    /** Ask the board and the session (ui/AskSession.tsx): whether Canvas or Creative takes questions, and put one to it. */
    asks?(app?: WorkFeedbackApp): Promise<boolean>;
    question?(project: string, question: string, app?: WorkFeedbackApp): Promise<WorkAsked>;
    /** The sketch knows its app (ui/sketchHome.ts `useTellMade`): tell Canvas which frame became this app. */
    made?(m: WorkMade): Promise<WorkMadeResult>;
    /** The review follows the sketch into the app (ui/reviewHome.ts): tell Creative which reviewed sketch became this app. */
    reviewMade?(m: WorkReviewMade): Promise<WorkMadeResult>;
    rest(): void;
  } | null;
  onActive?: (cb: (active: boolean) => void) => () => void;
  done?: { get(): Promise<unknown>; set(value: unknown): Promise<void> };
  /** Keeping the board in step: what was last put on a board, per app, kept on this device. */
  boards?: { get(): Promise<unknown>; set(value: unknown): Promise<void> };
  /** Keeping the session in step: what a review session was last sent or told, per app, kept on this device. */
  sessions?: { get(): Promise<unknown>; set(value: unknown): Promise<void> };
  /** Ask the session: the questions asked, per app, kept on this device. */
  asks?: { get(): Promise<unknown>; set(value: unknown): Promise<void> };
  /** Make an app from a sketch (core/arrivedSketch.ts): the sketch each app was made from, kept on this device. */
  sketches?: { get(): Promise<unknown>; set(value: unknown): Promise<void> };
}

const NONE: readonly HomeNote[] = [];
const NO_ANSWERS: WorkFeedbackBack = { canvas: null, creative: null };
/** The notes with Builder's own among them, newest first; one ticked off or set aside stays away. */
const withOwn = (notes: HomeNote[], own: readonly HomeNote[], hidden: ReadonlySet<string>): HomeNote[] =>
  own.length ? [...notes, ...own.filter((n) => !hidden.has(n.key) && !notes.some((x) => x.key === n.key))].sort((a, b) => b.at - a.at) : notes;

/** The line Done leaves: which note, the app it came from, and whether that app said it marked it. */
export interface DoneAfter { key: string; from: FeedbackFrom; marked: boolean }

const focused = () => { try { return typeof document === "undefined" || typeof document.hasFocus !== "function" || document.hasFocus(); } catch { return true; } };

/**
 * The notes that came back for this app. Asks only while `project` is set and the lab is on, the frame is on screen: at once,
 * when the window gets focus, and every minute while it has it. No provider or an error is quietly nothing.
 */
export function useFeedbackHome(project: string | null | undefined, on: boolean, host: FeedbackHost | undefined, own: readonly HomeNote[] = NONE) {
  const [back, setBack] = useState<WorkFeedbackBack>({ canvas: null, creative: null });
  const [book, setBook] = useState<DoneBook>([]);
  const [later, setLater] = useState<ReadonlySet<string>>(() => new Set());
  // Notes whose Done was undone on this visit: they show again even while their app still says changed.
  const [undone, setUndone] = useState<ReadonlySet<string>>(() => new Set());
  const [after, setAfter] = useState<DoneAfter | null>(null);
  // While the pointer or the focus is on that line, it stays.
  const [held, setHeld] = useState(false);
  // The device stores one book for all projects. Fold each click onto the initial read, never
  // onto a partial screen snapshot. Only the tail can reconcile the optimistic ticks below.
  const tail = useRef<Promise<DoneBook | null>>(Promise.resolve(null));
  const follow = useCallback((task: Promise<DoneBook | null>) => {
    tail.current = task;
    void task.then((next) => {
      if (!next || tail.current !== task) return;
      // An empty read must not redraw newly arriving notes and cancel their entrance.
      setBook((prev) => !prev.length && !next.length ? prev : next);
    });
  }, []);
  const live = on && !!project && !!host;
  const source = useMemo(() => (live ? host?.source() ?? null : null), [live, host]);
  const visit = useMemo(() => ({ source, project, host }), [source, project, host]);
  const [drawnVisit, setDrawnVisit] = useState<typeof visit | null>(null);
  const showing = live && drawnVisit === visit;
  const marks = useRef(new Map<string, Promise<boolean>>());

  useEffect(() => {
    const storage = host?.done;
    if (!live || !storage) return;
    follow(tail.current.then(() => storage.get()).then(readDoneBook).catch(() => null));
    // A new visit waits for outstanding writes, but the old visit cannot update the screen.
    return () => { tail.current = tail.current.then(() => null); };
  }, [live, host, follow]);

  useEffect(() => {
    setBack({ canvas: null, creative: null });
    setLater(new Set());
    setUndone(new Set());
    setAfter(null);
    // The new app must not show the old app's feedback/Undo while this reset is waiting to run.
    setDrawnVisit(visit);
    const { source, project, host } = visit;
    if (!source || !project) return;
    let alive = true, active = true;
    let asking: symbol | null = null;
    const ask = () => {
      if (!alive || !active || asking) return;
      const read = Symbol();
      asking = read;
      source.ask(project).then((b) => { if (asking === read) setBack(b); }, () => {})
        .finally(() => { if (asking === read) asking = null; });
    };
    ask();
    const timer = setInterval(() => { if (focused()) ask(); }, WORK_FEEDBACK_POLL_MS);
    const onFocus = () => ask();
    window.addEventListener("focus", onFocus);
    const rest = () => {
      // The next visible visit reads afresh; a reply on a closed link cannot replace it.
      asking = null;
      // A queued mark must not reopen links after leaving this app, hiding Builder or switching Trail off.
      marks.current = new Map();
      source.rest();
    };
    const offActive = host?.onActive?.((a) => { active = a; if (a) ask(); else rest(); });
    return () => { alive = false; clearInterval(timer); window.removeEventListener("focus", onFocus); offActive?.(); rest(); };
  }, [visit]);

  const hidden = useMemo(() => new Set([...doneFor(book, project), ...later]), [book, project, later]);
  // Notes Builder makes itself (Make an app from a sketch, core/arrivedSketch.ts) stand among the others, hidden the same way.
  const notes = useMemo(() => (showing ? withOwn(homeNotes(back, hidden, undone), own, hidden) : []), [showing, back, hidden, undone, own]);
  const keep = (change: (prev: DoneBook) => DoneBook) => {
    setBook(change);
    const storage = host?.done;
    if (!storage) return;
    follow(tail.current.then(async (prev) => {
      if (!prev) return null; // A failed read is not an empty book; keep this change local.
      const next = change(prev);
      await storage.set(storedDone(next)).catch(() => {});
      return next;
    }));
  };
  // Tell the app the note came from. Its answer never shows an error: without it, Done here still holds.
  const tell = (key: string, done: boolean): Promise<boolean> => {
    const n = noteOf(key);
    // A note Builder made itself was written nowhere else, so there is nothing to tell.
    if (!project || !n || !source?.answer || isSketchNoteId(n.id)) return Promise.resolve(false);
    // Keep Done and Undo for one note in click order without making other notes wait.
    const pending = marks.current;
    const send = async () => pending === marks.current && await source.answer?.(project, n.from, n.id, done) === true;
    const prior = pending.get(key);
    const task = (prior ? prior.then(send) : send()).catch(() => false);
    pending.set(key, task);
    void task.then(() => { if (pending.get(key) === task) pending.delete(key); });
    return task;
  };
  // The line leaves on its own after a few seconds (counted again once nobody is on it); a newer Done or an Undo replaces it.
  useEffect(() => {
    if (!after || held) return;
    const timer = setTimeout(() => setAfter((a) => (a?.key === after.key ? null : a)), DONE_UNDO_MS);
    return () => clearTimeout(timer);
  }, [after?.key, after?.marked, held]);
  return {
    notes,
    // Ask the session (ui/AskSession.tsx): the link, and whether a review session from this app answered.
    source,
    hasSession: live && !!back.creative,
    // Ask the board: a board this app was put on answered.
    hasBoard: live && !!back.canvas,
    // Where this app is (core/whereItIs.ts): what the board and the review session answered (their names and ways back).
    answers: live ? back : NO_ANSWERS,
    after: showing ? after : null,
    done: (key: string) => {
      const n = noteOf(key);
      if (!project || !n) return;
      keep((prev) => markDone(prev, project, key));
      setHeld(false);
      setUndone((s) => { if (!s.has(key)) return s; const next = new Set(s); next.delete(key); return next; });
      const line: DoneAfter = { key, from: n.from, marked: false };
      setAfter(line);
      void tell(key, true).then((ok) => { if (ok) setAfter((a) => (a === line ? { ...line, marked: true } : a)); });
    },
    undo: (key: string) => {
      if (!project) return;
      keep((prev) => unmarkDone(prev, project, key));
      setUndone((s) => new Set([...s, key]));
      setAfter(null);
      setHeld(false);
      void tell(key, false);
    },
    later: (key: string) => setLater((s) => new Set([...s, key])),
    hold: setHeld,
  };
}
