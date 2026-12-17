// Keeping the board and session in step (Trail, Labs; core/inStep.ts): when this app was put on a board or sent for feedback in a
// review session, and has changed since, one quiet line on its working screen: "The board and the review session show an older
// version." (or just the one it was sent to) with Update. Update asks Canvas to bring the board up to date in place and Creative
// to tell the session what changed, each only where it is behind; the line then says what came of it ("Updated: board 3 new, 1
// not in the app now; session told.") for a few seconds and goes. When a place is not open, or would not, the line says which in
// plain words and the button stays for another try, for that place only.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { WorkBoardUpdate, WorkFeedbackApp, WorkOutline } from "@mini/sdk";
import {
  BOARD_UPDATED_MS, boardBehind, behindWords, IN_STEP_TO, inStepSaid, keepSent, readBoards, sentFor, storedBoards, UPDATE_WORDS, updateLabel,
  type BoardsBook, type InStepResults, type InStepTo,
} from "../core/inStep";

type Book = { get(): Promise<unknown>; set(value: unknown): Promise<void> };
/** What the line needs from Mini: a way to ask Canvas and Creative, and this device's kv for what was last sent to each. */
export interface BoardInStepHost {
  source: () => { update?(project: string, outline: WorkOutline, app?: WorkFeedbackApp): Promise<WorkBoardUpdate>; rest(): void } | null;
  /** What was last put on a board, per app. */
  boards?: Book;
  /** What a review session was last sent or told, per app. */
  sessions?: Book;
}

export type Said = { text: string; ok: boolean; at: number };

const NO_BOOKS: Record<InStepTo, BoardsBook> = { canvas: [], creative: [] };

/**
 * The line for `project` while the lab is on: which places show an older version than `now`, what the last press said, and
 * `sent` to note what a send just put in a place (any project, any screen).
 */
export function useBoardInStep(project: string | null | undefined, on: boolean, now: WorkOutline | null, host: BoardInStepHost | undefined) {
  const [books, setBooks] = useState<Record<InStepTo, BoardsBook>>(NO_BOOKS);
  const [said, setSaid] = useState<Said | null>(null);
  const active = useRef(new Map<string, Set<InStepTo>>());
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const live = on && !!(host?.boards || host?.sessions);
  const store = (to: InStepTo): Book | undefined => (to === "canvas" ? host?.boards : host?.sessions);

  // Each device book belongs to all projects. Queue changes after that book's first read, not the other app's.
  const tails = useRef<Record<InStepTo, Promise<BoardsBook | null>>>({ canvas: Promise.resolve(null), creative: Promise.resolve(null) });
  const follow = useCallback((to: InStepTo, task: Promise<BoardsBook | null>) => {
    tails.current[to] = task;
    void task.then((next) => {
      if (next && tails.current[to] === task) setBooks((prev) => ({ ...prev, [to]: next }));
    });
  }, []);
  useLayoutEffect(() => {
    if (!live) return;
    const stores = { canvas: host?.boards, creative: host?.sessions };
    for (const to of IN_STEP_TO) {
      const storage = stores[to];
      if (storage) follow(to, tails.current[to].then(() => storage.get()).then(readBoards).catch(() => null));
    }
    return () => { for (const to of IN_STEP_TO) tails.current[to] = tails.current[to].then(() => null); };
  }, [live, host, follow]);
  // A project switch retires the line, not a confirmed update for the original project.
  // Leaving Trail retires both the line and the device record handoff.
  const currentSession = useMemo(() => ({ live, host }), [live, host]);
  const session = useRef<typeof currentSession | null>(null);
  const visit = useRef(0);
  useLayoutEffect(() => {
    session.current = currentSession;
    setPending((p) => (p.size ? new Set() : p));
    return () => { session.current = null; active.current.clear(); };
  }, [currentSession]);
  useLayoutEffect(() => {
    visit.current++;
    setSaid(null);
  }, [project, live, host]);
  // "Updated: …" leaves on its own after a few seconds.
  useEffect(() => {
    if (!said?.ok) return;
    const timer = setTimeout(() => setSaid((s) => (s === said ? null : s)), BOARD_UPDATED_MS);
    return () => clearTimeout(timer);
  }, [said]);

  const keep = (to: InStepTo, projectId: string, outline: WorkOutline) => {
    const storage = store(to);
    if (!storage) return;
    setBooks((prev) => ({ ...prev, [to]: keepSent(prev[to], projectId, outline) }));
    follow(to, tails.current[to].then(async (prev) => {
      if (!prev) return null; // An unreadable book is not empty: preserve existing storage.
      const next = keepSent(prev, projectId, outline);
      await storage.set(storedBoards(next)).catch(() => {});
      return next;
    }));
  };
  const behindIn: InStepTo[] = live && project ? IN_STEP_TO.filter((to) => !!store(to) && boardBehind(sentFor(books[to], project), now)) : [];
  return {
    behind: behindIn.length > 0,
    to: behindIn,
    said: live && project ? said : null,
    busy: !!project && pending.has(project),
    sent: (p: string | null | undefined, outline: WorkOutline, to: InStepTo = "canvas") => {
      if (!live || !p || currentSession !== session.current) return;
      // An earlier Update receipt must not replace the outline just sent to a new place.
      active.current.get(p)?.delete(to);
      keep(to, p, outline);
    },
    update: async () => {
      if (!behindIn.length || !project || active.current.has(project) || !now || !host || currentSession !== session.current) return;
      const source = host.source();
      const requested = visit.current;
      // Keep an in-flight update busy if you leave and return to this project; other projects can proceed.
      const targets = new Set(behindIn);
      active.current.set(project, targets);
      setPending(new Set(active.current.keys()));
      const results: InStepResults = {};
      try {
        await Promise.all(behindIn.map(async (to) => {
          let out: WorkBoardUpdate = { state: "absent" };
          try { if (source?.update) out = await source.update(project, now, to); } catch { /* said below */ }
          if (currentSession !== session.current || !targets.has(to)) return;
          results[to] = out;
          if (out.state === "updated") keep(to, project, now);
        }));
      } finally {
        source?.rest();
      }
      if (currentSession !== session.current) return;
      active.current.delete(project);
      setPending(new Set(active.current.keys()));
      if (requested === visit.current && targets.size) {
        // The place may have received a new handoff while the other destination was still answering.
        for (const to of behindIn) if (!targets.has(to)) delete results[to];
        setSaid({ ...inStepSaid(results), at: Date.now() });
      }
    },
  };
}

export interface BoardInStepProps {
  behind: boolean;
  /** The places that show an older version (the board, the review session or both). */
  to?: readonly InStepTo[];
  said: Said | null;
  busy: boolean;
  onUpdate: () => void;
}

/** One line at most. Drawn while the lab is on so a screen reader hears it when it changes; empty when there is nothing to say. */
export function BoardInStep({ behind, to = ["canvas"], said, busy, onUpdate }: BoardInStepProps) {
  const done = said?.ok && !behind ? said : null;
  const problem = said && !said.ok && behind ? said : null;
  return (
    <p class="bd-instep" role="status">
      {done ? <span>{done.text}</span> : behind && <>
        <span>{problem ? problem.text : behindWords(to)}</span>
        <Button kind="ghost" size="sm" class="bd-instep-update" disabled={busy} onClick={onUpdate} label={updateLabel(to)}>{UPDATE_WORDS}</Button>
      </>}
    </p>
  );
}
