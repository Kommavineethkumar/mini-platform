// Keeping the board and session in step (Trail, Labs; core/inStep.ts): when this app was put on a board or sent for feedback in a
// review session, and has changed since, one quiet line on its working screen: "The board and the review session show an older
// version." (or just the one it was sent to) with Update. Update asks Canvas to bring the board up to date in place and Creative
// to tell the session what changed, each only where it is behind; the line then says what came of it ("Updated: board 3 new, 1
// not in the app now; session told.") for a few seconds and goes. When a place is not open, or would not, the line says which in
// plain words and the button stays for another try, for that place only.
//
// A sketch of the screen: when only the page order changed (the outline is the same), the board is behind only if its Canvas
// says it takes the page order; Builder asks that once when it matters, and again when the window gets focus while it said no.
//
// This file asks and keeps; the words and the one Update are drawn by the strip under the app's name, ui/AroundThisApp.tsx.
import { useEffect, useRef, useState } from "preact/hooks";
import type { WorkBoardUpdate, WorkFeedbackApp, WorkOutline, WorkScreenPart } from "@mini/sdk";
import {
  BOARD_UPDATED_MS, boardBehind, IN_STEP_TO, inStepSaid, keepSent, readBoards, screenBehind, sentFor, sentScreenFor, storedBoards,
  type BoardsBook, type InStepResults, type InStepTo,
} from "../core/inStep";

type Book = { get(): Promise<unknown>; set(value: unknown): Promise<void> };
/** What the line needs from Mini: a way to ask Canvas and Creative, and this device's kv for what was last sent to each. */
export interface BoardInStepHost {
  source: () => {
    update?(project: string, outline: WorkOutline, app?: WorkFeedbackApp, screen?: readonly WorkScreenPart[] | null): Promise<WorkBoardUpdate>;
    /** Whether the board's Canvas takes the page order (`screen`). */
    screens?(app?: WorkFeedbackApp): Promise<boolean>;
    rest(): void;
  } | null;
  /** What was last put on a board, per app. */
  boards?: Book;
  /** What a review session was last sent or told, per app. */
  sessions?: Book;
}

export type Said = { text: string; ok: boolean; at: number };

const NO_BOOKS: Record<InStepTo, BoardsBook> = { canvas: [], creative: [] };

/**
 * The line for `project` while the lab is on: which places show an older version than `now`, what the last press said, and
 * `sent` to note what a send just put in a place (any project, any screen). `screen`, the app's parts in page order, goes with
 * the board's update (a sketch of the screen), only to a Canvas that says it takes it.
 */
export function useBoardInStep(
  project: string | null | undefined, on: boolean, now: WorkOutline | null, host: BoardInStepHost | undefined, screen?: readonly WorkScreenPart[] | null,
) {
  const [books, setBooks] = useState<Record<InStepTo, BoardsBook>>(NO_BOOKS);
  const [said, setSaid] = useState<Said | null>(null);
  const [busy, setBusy] = useState(false);
  // Whether the board's Canvas takes the page order: unknown until it matters.
  const [screens, setScreens] = useState<boolean | null>(null);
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
  useEffect(() => { setSaid(null); setBusy(false); setScreens(null); }, [project]);
  // Only the page order changed on a board: whether its Canvas takes the page order decides whether it is behind.
  const orderOnly = live && !!project && !!host?.boards && !boardBehind(sentFor(books.canvas, project), now)
    && screenBehind(sentScreenFor(books.canvas, project), screen);
  useEffect(() => {
    if (!orderOnly || screens) return;
    let alive = true;
    const ask = () => {
      const source = host?.source();
      if (!source?.screens) return;
      source.screens("canvas").then((yes) => { if (alive) setScreens(yes === true); }, () => {}).finally(() => source.rest());
    };
    if (screens === null) ask();
    window.addEventListener("focus", ask);
    return () => { alive = false; window.removeEventListener("focus", ask); };
  }, [orderOnly, screens, host]);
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
  const behindIn: InStepTo[] = live && project
    ? IN_STEP_TO.filter((to) => !!store(to) && (boardBehind(sentFor(books[to], project), now) || (to === "canvas" && orderOnly && screens === true)))
    : [];
  return {
    behind: behindIn.length > 0,
    to: behindIn,
    said: live && project ? said : null,
    busy,
    sent: (p: string | null | undefined, outline: WorkOutline, to: InStepTo = "canvas", parts?: readonly WorkScreenPart[] | null) => {
      if (live && p && store(to)) keep(to, keepSent(booksRef.current[to], p, outline, to === "canvas" ? parts : null));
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
          try { if (source?.update) out = await (to === "canvas" && screen?.length ? source.update(project, now, to, screen) : source.update(project, now, to)); } catch { /* said below */ }
          results[to] = out;
          if (out.state === "updated") keep(to, keepSent(booksRef.current[to], project, now, to === "canvas" ? screen : null));
        }));
      } finally {
        source?.rest();
      }
      setBusy(false);
      setSaid({ ...inStepSaid(results), at: Date.now() });
    },
  };
}
