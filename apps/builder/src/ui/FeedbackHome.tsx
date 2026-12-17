// Feedback comes home (Trail, Labs; core/feedback.ts): what people said about this app on a board or in a review session, back
// on its working screen. One quiet line ("3 notes came back: 2 from the board, 1 from the review session") that opens a short
// list; each note says where it came from (a chip that opens it there again) and which part it was on, with one primary action,
// Change this, that puts a change request in the chat box and waits for the person. Done ticks a note off for good (on this
// device); Not now sets it aside for this visit. New notes step in a beat apart, like people arriving through a Doorway; with
// reduced motion, or in a hidden frame, they simply appear.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, frameHidden, Icon, motionLevel, TRAIL_APP_ICON, TRAIL_APP_NAME } from "@mini/kit";
import { WORK_FEEDBACK_POLL_MS, type WorkFeedbackBack } from "@mini/sdk";
import { doneFor, feedbackLine, homeNotes, markDone, readDoneBook, storedDone, type DoneBook, type HomeNote } from "../core/feedback";

/** What Builder needs from Mini to ask: the link to Canvas and Creative, the frame's on-screen state, and its kv for Done. */
export interface FeedbackHost {
  source: () => { ask(project: string): Promise<WorkFeedbackBack>; rest(): void } | null;
  onActive?: (cb: (active: boolean) => void) => () => void;
  done?: { get(): Promise<unknown>; set(value: unknown): Promise<void> };
}

const focused = () => { try { return typeof document === "undefined" || typeof document.hasFocus !== "function" || document.hasFocus(); } catch { return true; } };

/**
 * The notes that came back for this app. Asks only while `project` is set and the lab is on, the frame is on screen: at once,
 * when the window gets focus, and every minute while it has it. No provider or an error is quietly nothing.
 */
export function useFeedbackHome(project: string | null | undefined, on: boolean, host: FeedbackHost | undefined) {
  const [back, setBack] = useState<WorkFeedbackBack>({ canvas: null, creative: null });
  const [book, setBook] = useState<DoneBook>([]);
  const [later, setLater] = useState<ReadonlySet<string>>(() => new Set());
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
    if (!source || !project) return;
    let alive = true, active = true, asking = false;
    const ask = () => {
      if (!alive || !active || asking) return;
      asking = true;
      source.ask(project).then((b) => { if (alive) setBack(b); }, () => {}).finally(() => { asking = false; });
    };
    ask();
    const timer = setInterval(() => { if (focused()) ask(); }, WORK_FEEDBACK_POLL_MS);
    const onFocus = () => ask();
    window.addEventListener("focus", onFocus);
    const offActive = host?.onActive?.((a) => { active = a; if (a) ask(); else source.rest(); });
    return () => { alive = false; clearInterval(timer); window.removeEventListener("focus", onFocus); offActive?.(); source.rest(); };
  }, [source, project, host]);

  const hidden = useMemo(() => new Set([...doneFor(book, project), ...later]), [book, project, later]);
  const notes = useMemo(() => (live ? homeNotes(back, hidden) : []), [live, back, hidden]);
  return {
    notes,
    done: (key: string) => {
      if (!project) return;
      setBook((prev) => markDone(prev, project, key));
      const storage = host?.done;
      if (!storage) return;
      follow(tail.current.then(async (prev) => {
        if (!prev) return null; // A failed read is not an empty book; keep this tick local.
        const next = markDone(prev, project, key);
        await storage.set(storedDone(next)).catch(() => {});
        return next;
      }));
    },
    later: (key: string) => setLater((s) => new Set([...s, key])),
  };
}

export interface FeedbackHomeProps {
  notes: readonly HomeNote[];
  /** Change this: put the note's change request in the chat box. */
  onChange: (n: HomeNote) => void;
  onDone: (key: string) => void;
  onLater: (key: string) => void;
  /** Open where a note was written, by its re-checked way back. Absent: the chip is not a button. */
  onOpen?: (n: HomeNote) => void;
}

/** The line and its list. Nothing when no note waits. */
export function FeedbackHome({ notes, onChange, onDone, onLater, onOpen }: FeedbackHomeProps) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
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

  if (!notes.length) return null;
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
      if (next) next.focus(); else toggle.current?.focus();
    });
  };
  const froms = [...new Set(notes.map((n) => n.from))];
  return (
    <section class="bd-feedback" aria-label="Feedback">
      <button type="button" ref={toggle} class="bd-feedback-line" aria-expanded={open} aria-controls="bd-feedback-list" onClick={() => setOpen((o) => !o)}>
        <span class="bd-feedback-marks" aria-hidden="true">
          {froms.map((f, i) => <span key={f} class="bd-feedback-mark" {...(moving && fresh.length ? { "data-arriving": "", style: { "--fb-i": i } } : {})}><Icon name={TRAIL_APP_ICON[f]} size={12} /></span>)}
        </span>
        <span class="bd-feedback-words">{line}</span>
        <Icon name={open ? "up" : "down"} size={12} />
      </button>
      {open && (
        <ul id="bd-feedback-list" ref={list} class="bd-feedback-list" aria-label="Notes that came back"
          onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } }}>
          {notes.map((n, i) => {
            const where = `${TRAIL_APP_NAME[n.from]} · ${n.place.title}`;
            return (
              <li key={n.key} class="bd-feedback-item" {...step(n.key)}>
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
    </section>
  );
}
