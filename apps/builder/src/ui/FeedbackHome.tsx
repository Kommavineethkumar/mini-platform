// Feedback comes home (Trail, Labs; core/feedback.ts): what people said about this app on a board or in a review session, back
// on its working screen. One quiet line ("3 notes came back: 2 from the board, 1 from the review session") that opens a short
// list; each note says where it came from (a chip that opens it there again) and which part it was on, with one primary action,
// Change this, that puts a change request in the chat box and waits for the person. Done ticks a note off for good (on this
// device); Not now sets it aside for this visit. New notes step in a beat apart, like people arriving through a Doorway; with
// reduced motion, or in a hidden frame, they simply appear.
//
// Closing the loop: Done also tells the app the note came from, which marks it "Changed in Builder" there. The line Done leaves
// says "Marked done." (and "Canvas will show it was changed." once Canvas said so) and offers Undo for a few seconds.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, frameHidden, Icon, motionLevel, TRAIL_APP_ICON, TRAIL_APP_NAME } from "@mini/kit";
import { WORK_FEEDBACK_POLL_MS, type WorkBoardUpdate, type WorkFeedbackApp, type WorkFeedbackBack, type WorkOutline } from "@mini/sdk";
import {
  DONE_UNDO_MS, doneFor, doneLine, feedbackLine, homeNotes, markDone, noteOf, readDoneBook, storedDone, unmarkDone, type DoneBook, type FeedbackFrom,
  type HomeNote,
} from "../core/feedback";

/** What Builder needs from Mini to ask: the link to Canvas and Creative, the frame's on-screen state, and its kv for Done. */
export interface FeedbackHost {
  source: () => {
    ask(project: string): Promise<WorkFeedbackBack>;
    /** Closing the loop: tell the app a note came from that it was dealt with (or not after all); true when it marked it. */
    answer?(project: string, app: WorkFeedbackApp, id: string, done: boolean): Promise<boolean>;
    /** Keeping the board and session in step (ui/BoardInStep.tsx): bring the board (Canvas) or review session (Creative) up to date. */
    update?(project: string, outline: WorkOutline, app?: WorkFeedbackApp): Promise<WorkBoardUpdate>;
    rest(): void;
  } | null;
  onActive?: (cb: (active: boolean) => void) => () => void;
  done?: { get(): Promise<unknown>; set(value: unknown): Promise<void> };
  /** Keeping the board in step: what was last put on a board, per app, kept on this device. */
  boards?: { get(): Promise<unknown>; set(value: unknown): Promise<void> };
  /** Keeping the session in step: what a review session was last sent or told, per app, kept on this device. */
  sessions?: { get(): Promise<unknown>; set(value: unknown): Promise<void> };
}

/** The line Done leaves: which note, the app it came from, and whether that app said it marked it. */
export interface DoneAfter { key: string; from: FeedbackFrom; marked: boolean }

const focused = () => { try { return typeof document === "undefined" || typeof document.hasFocus !== "function" || document.hasFocus(); } catch { return true; } };

/**
 * The notes that came back for this app. Asks only while `project` is set and the lab is on, the frame is on screen: at once,
 * when the window gets focus, and every minute while it has it. No provider or an error is quietly nothing.
 */
export function useFeedbackHome(project: string | null | undefined, on: boolean, host: FeedbackHost | undefined) {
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
  const notes = useMemo(() => (showing ? homeNotes(back, hidden, undone) : []), [showing, back, hidden, undone]);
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
    if (!project || !n || !source?.answer) return Promise.resolve(false);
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

export interface FeedbackHomeProps {
  notes: readonly HomeNote[];
  /** Change this: put the note's change request in the chat box. */
  onChange: (n: HomeNote) => void;
  onDone: (key: string) => void;
  onLater: (key: string) => void;
  /** The line Done left, with its Undo, while it stays. */
  after?: DoneAfter | null;
  onUndo?: (key: string) => void;
  /** The pointer or the focus is on the line Done left (true), or left it (false): it stays while it is held. */
  onHold?: (held: boolean) => void;
  /** Open where a note was written, by its re-checked way back. Absent: the chip is not a button. */
  onOpen?: (n: HomeNote) => void;
}

/** The line and its list. Nothing when no note waits. */
export function FeedbackHome({ notes, onChange, onDone, onLater, onOpen, after, onUndo, onHold }: FeedbackHomeProps) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const afterRef = useRef<HTMLParagraphElement>(null);
  // Which notes are new since the last time this drew: they step in, a beat apart, in the order they are listed.
  const shown = useRef<Set<string> | null>(null);
  const fresh = useMemo(() => {
    const before = shown.current ?? new Set<string>();
    return notes.filter((n) => !before.has(n.key)).map((n) => n.key);
  }, [notes]);
  useEffect(() => { shown.current = new Set(notes.map((n) => n.key)); }, [notes]);
  // Nobody sees a hidden frame move; with reduced motion the notes simply appear.
  const moving = motionLevel() === "full" && !frameHidden();
  const step = (key: string) => (moving && fresh.includes(key) ? { "data-arriving": "", style: { "--fb-i": fresh.indexOf(key) } } : {});

  // Always drawn while the section is, in the same place (the line and the list leave theirs empty when no note waits), so a
  // screen reader hears the words when they come; empty otherwise.
  const holdOn = () => onHold?.(true);
  const holdOff = (e: FocusEvent | PointerEvent) => {
    if (e.type === "focusout" && afterRef.current?.contains((e as FocusEvent).relatedTarget as Node | null)) return;
    onHold?.(false);
  };
  const afterLine = (
    <p ref={afterRef} class="bd-feedback-after" role="status" onPointerEnter={holdOn} onPointerLeave={holdOff} onFocusIn={holdOn} onFocusOut={holdOff}>
      {after && <span>{doneLine(after.from, after.marked)}</span>}
      {after && onUndo && <Button kind="ghost" size="sm" class="bd-feedback-undo" onClick={() => {
        const before = document.activeElement;
        onUndo(after.key);
        // The note is back: its Change this (else the line) takes the focus.
        requestAnimationFrame(() => {
          // Do not move focus back if the person moved on after pressing Undo.
          const active = document.activeElement;
          if (active && active !== before && active !== document.body && active !== document.documentElement && active.isConnected) return;
          const back = list.current?.querySelector<HTMLButtonElement>(`[data-note="${CSS.escape(after.key)}"] .bd-feedback-change`);
          (back ?? toggle.current)?.focus();
        });
      }}>Undo</Button>}
    </p>
  );
  if (!notes.length && !after) return null;
  const line = feedbackLine(notes);
  const close = () => { setOpen(false); toggle.current?.focus(); };
  // After a note leaves the list, the next one (else the line) keeps the focus, so the keyboard is never dropped.
  const leave = (i: number, key: string, act: (key: string) => void) => {
    act(key);
    requestAnimationFrame(() => {
      // A deliberate focus move before the next frame wins over restoring lost focus.
      const active = document.activeElement;
      if (active && active !== document.body && active !== document.documentElement && active.isConnected) return;
      const rows = list.current?.querySelectorAll<HTMLButtonElement>(".bd-feedback-change");
      const next = rows?.[Math.min(i, (rows?.length ?? 1) - 1)];
      if (next) next.focus(); else (toggle.current ?? afterRef.current?.querySelector<HTMLButtonElement>(".bd-feedback-undo"))?.focus();
    });
  };
  const froms = [...new Set(notes.map((n) => n.from))];
  return (
    <section class="bd-feedback" aria-label="Feedback">
      {notes.length > 0 && <button type="button" ref={toggle} class="bd-feedback-line" aria-expanded={open} aria-controls="bd-feedback-list" onClick={() => setOpen((o) => !o)}>
        <span class="bd-feedback-marks" aria-hidden="true">
          {froms.map((f, i) => <span key={f} class="bd-feedback-mark" {...(moving && fresh.length ? { "data-arriving": "", style: { "--fb-i": i } } : {})}><Icon name={TRAIL_APP_ICON[f]} size={12} /></span>)}
        </span>
        <span class="bd-feedback-words">{line}</span>
        <Icon name={open ? "up" : "down"} size={12} />
      </button>}
      {open && notes.length > 0 && (
        <ul id="bd-feedback-list" ref={list} class="bd-feedback-list" aria-label="Notes that came back"
          onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } }}>
          {notes.map((n, i) => {
            const where = `${TRAIL_APP_NAME[n.from]} · ${n.place.title}`;
            return (
              <li key={n.key} class="bd-feedback-item" data-note={n.key} {...step(n.key)}>
                <p class="bd-feedback-text">{n.text}</p>
                <p class="bd-feedback-meta">
                  {n.place.back && onOpen
                    ? <button type="button" class="bd-feedback-from" title={`Open in ${TRAIL_APP_NAME[n.from]}: ${n.place.title}`} onClick={() => onOpen(n)}><Icon name={TRAIL_APP_ICON[n.from]} size={12} /><span class="ell">{where}</span></button>
                    : <span class="bd-feedback-from"><Icon name={TRAIL_APP_ICON[n.from]} size={12} /><span class="ell">{where}</span></span>}
                  {n.part && <span class="bd-feedback-part">On {n.part}</span>}
                </p>
                <div class="bd-feedback-acts">
                  <Button kind="primary" size="sm" class="bd-feedback-change" onClick={() => { setOpen(false); onChange(n); }}>Change this</Button>
                  <Button kind="ghost" size="sm" onClick={() => leave(i, n.key, onDone)}>Done</Button>
                  <Button kind="ghost" size="sm" onClick={() => leave(i, n.key, onLater)}>Not now</Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {afterLine}
    </section>
  );
}
