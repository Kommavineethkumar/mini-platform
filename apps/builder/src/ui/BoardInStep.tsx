// Keeping the board and session in step (Trail, Labs; core/inStep.ts): when this app was put on a board or sent for feedback in a
// review session, and has changed since, one quiet line on its working screen: "The board and the review session show an older
// version." (or just the one it was sent to) with Update. Update asks Canvas to bring the board up to date in place and Creative
// to tell the session what changed, each only where it is behind; the line then says what came of it ("Updated: board 3 new, 1
// not in the app now; session told.") for a few seconds and goes. When a place is not open, or would not, the line says which in
// plain words and the button stays for another try, for that place only.
import { useEffect, useRef, useState } from "preact/hooks";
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
  const [busy, setBusy] = useState(false);
  const booksRef = useRef(books);
  booksRef.current = books;
  const store = (to: InStepTo): Book | undefined => (to === "canvas" ? host?.boards : host?.sessions);
  const live = on && !!(host?.boards || host?.sessions);

  useEffect(() => {
    if (!live) return;
    let alive = true;
    for (const to of IN_STEP_TO) {
      store(to)?.get().then((stored) => { if (alive) setBooks((b) => { const next = { ...b, [to]: readBoards(stored) }; booksRef.current = next; return next; }); }, () => {});
    }
    return () => { alive = false; };
  }, [live, host]);
  // Another app, another line.
  useEffect(() => { setSaid(null); setBusy(false); }, [project]);
  // "Updated: …" leaves on its own after a few seconds.
  useEffect(() => {
    if (!said?.ok) return;
    const timer = setTimeout(() => setSaid((s) => (s === said ? null : s)), BOARD_UPDATED_MS);
    return () => clearTimeout(timer);
  }, [said]);

  const keep = (to: InStepTo, next: BoardsBook) => {
    booksRef.current = { ...booksRef.current, [to]: next };
    setBooks(booksRef.current);
    void store(to)?.set(storedBoards(next)).catch(() => {});
  };
  const behindIn: InStepTo[] = live && project ? IN_STEP_TO.filter((to) => !!store(to) && boardBehind(sentFor(books[to], project), now)) : [];
  return {
    behind: behindIn.length > 0,
    to: behindIn,
    said: live && project ? said : null,
    busy,
    sent: (p: string | null | undefined, outline: WorkOutline, to: InStepTo = "canvas") => {
      if (live && p && store(to)) keep(to, keepSent(booksRef.current[to], p, outline));
    },
    update: async () => {
      if (!behindIn.length || busy || !project || !now || !host) return;
      const asked = [...behindIn];
      const source = host.source();
      const results: InStepResults = {};
      setBusy(true);
      try {
        await Promise.all(asked.map(async (to) => {
          let out: WorkBoardUpdate = { state: "absent" };
          try { if (source?.update) out = await source.update(project, now, to); } catch { /* said below */ }
          results[to] = out;
          if (out.state === "updated") keep(to, keepSent(booksRef.current[to], project, now));
        }));
      } finally {
        source?.rest();
      }
      setBusy(false);
      setSaid({ ...inStepSaid(results), at: Date.now() });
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
