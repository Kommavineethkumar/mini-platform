// Keeping the board and session in step (Trail, Labs; core/inStep.ts): when this app was put on a board or sent for feedback in a
// review session, and has changed since, one quiet line on its working screen, in Builder's own words of what it did: "Sent an
// older version to the board and the review session" (or just the one it was sent to) with Update. Update asks Canvas to bring
// the board up to date in place and Creative to tell the session what changed, each only where it is behind; the line then says
// what their answers said ("Updated: board 3 new, 1 not in the app now; session told.") for a few seconds and goes. When a place
// gave no answer, the line says it is not confirmed ("Canvas board not confirmed", the kit's words); when it would not, it says
// so; either way the button stays for another try, for that place only.
//
// A sketch of the screen: when only the page order changed (the outline is the same), the board is behind only if its Canvas
// says it takes the page order; Builder asks that once when it matters, and again when the window gets focus while it said no.
// The screen in the session: the review session is kept the same way, with the screen going to a Creative that says `screen`
// (the source sends it only where the place says so), so a session's sketch of the app follows the app too.
//
// Every step has its moment (docs/design/trail.md "The story so far"): a send keeps when it went, and an Update the place answered
// "updated" keeps when, with what it holds (`keepUpdated`); no answer or a refusal keeps nothing. `times` gives them to Where this
// app is's story.
//
// This file asks and keeps; the words and the one Update are drawn by the strip under the app's name, ui/AroundThisApp.tsx.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { WorkBoardUpdate, WorkFeedbackApp, WorkOutline, WorkScreenPart } from "@mini/sdk";
import {
  BOARD_UPDATED_MS, boardBehind, IN_STEP_TO, inStepSaid, keepSent, keepUpdated, readBoards, screenBehind, sentFor, sentScreenFor, sentTimesFor,
  storedBoards, type BoardsBook, type InStepResults, type InStepTo, type SentTimes,
} from "../core/inStep";

type Book = { get(): Promise<unknown>; set(value: unknown): Promise<void> };
/** What the line needs from Mini: a way to ask Canvas and Creative, and this device's kv for what was last sent to each. */
export interface BoardInStepHost {
  source: () => {
    update?(project: string, outline: WorkOutline, app?: WorkFeedbackApp, screen?: readonly WorkScreenPart[] | null): Promise<WorkBoardUpdate>;
    /** Whether that place's app (the board's Canvas, the session's Creative) takes the page order (`screen`). */
    screens?(app?: WorkFeedbackApp): Promise<boolean>;
    rest(): void;
  } | null;
  /** What was last put on a board, per app. */
  boards?: Book;
  /** What a review session was last sent or told, per app. */
  sessions?: Book;
}

/** What a press said: its words, whether it all went, when, and (a place gave no answer) what to do, as the words' tooltip. */
export type Said = { text: string; ok: boolean; at: number; hint?: string };

const NO_BOOKS: Record<InStepTo, BoardsBook> = { canvas: [], creative: [] };
const NO_SCREENS: Record<InStepTo, boolean | null> = { canvas: null, creative: null };
/** The story so far's times per place, for one app. */
export type PlaceTimes = Partial<Record<InStepTo, SentTimes>>;
const NO_TIMES: PlaceTimes = {};
const timesIn = (books: Record<InStepTo, BoardsBook>, project: string): PlaceTimes => {
  const out: PlaceTimes = {};
  for (const to of IN_STEP_TO) { const t = sentTimesFor(books[to], project); if (t) out[to] = t; }
  return out;
};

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
  const active = useRef(new Map<string, Set<InStepTo>>());
  // Whether each place's app takes the page order: unknown until it matters.
  const [screens, setScreens] = useState<Record<InStepTo, boolean | null>>(NO_SCREENS);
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
  setScreens(NO_SCREENS); }, [project, live, host]);
  // Only the page order changed in a place: whether its app takes the page order decides whether it is behind.
  const orderOnly = (to: InStepTo) => live && !!project && !!store(to) && !boardBehind(sentFor(books[to], project), now)
    && screenBehind(sentScreenFor(books[to], project), screen);
  // The places to ask, as one stable key: those where only the order changed and whose app has not said yes.
  const asking = IN_STEP_TO.filter((to) => orderOnly(to) && !screens[to]).join(",");
  useEffect(() => {
    if (!asking) return;
    let alive = true;
    const places = asking.split(",") as InStepTo[];
    const ask = (which: readonly InStepTo[]) => {
      const source = host?.source();
      const screensOf = source?.screens;
      if (!source || !screensOf || !which.length) return;
      Promise.all(which.map((to) => screensOf.call(source, to).then((yes) => { if (alive) setScreens((s) => ({ ...s, [to]: yes === true })); }, () => {})))
        .finally(() => source.rest());
    };
    ask(places.filter((to) => screens[to] === null));
    const again = () => ask(places);
    window.addEventListener("focus", again);
    return () => { alive = false; window.removeEventListener("focus", again); };
  }, [asking, screens.canvas, screens.creative, host]);
  // "Updated: …" leaves on its own after a few seconds.
  useEffect(() => {
    if (!said?.ok) return;
    const timer = setTimeout(() => setSaid((s) => (s === said ? null : s)), BOARD_UPDATED_MS);
    return () => clearTimeout(timer);
  }, [said]);

  const keep = (to: InStepTo, projectId: string, outline: WorkOutline, parts: readonly WorkScreenPart[] | null | undefined, at: number, record = keepSent) => {
    const storage = store(to);
    if (!storage) return;
    setBooks((prev) => ({ ...prev, [to]: record(prev[to], projectId, outline, parts, at) }));
    follow(to, tails.current[to].then(async (prev) => {
      if (!prev) return null; // An unreadable book is not empty: preserve existing storage.
      const next = record(prev, projectId, outline, parts, at);
      await storage.set(storedBoards(next)).catch(() => {});
      return next;
    }));
  };
  const behindIn: InStepTo[] = live && project
    ? IN_STEP_TO.filter((to) => !!store(to) && (boardBehind(sentFor(books[to], project), now) || (orderOnly(to) && screens[to] === true)))
    : [];
  return {
    behind: behindIn.length > 0,
    to: behindIn,
    // Where this app is (core/whereItIs.ts): the places this device sent the app to, behind or not.
    sentTo: live && project ? IN_STEP_TO.filter((to) => !!store(to) && !!sentFor(books[to], project)) : [],
    // The story so far: when this device sent the app to each place and the Updates there that place confirmed.
    times: live && project ? timesIn(books, project) : NO_TIMES,
    said: live && project ? said : null,
    busy: !!project && pending.has(project),
    sent: (p: string | null | undefined, outline: WorkOutline, to: InStepTo = "canvas", parts?: readonly WorkScreenPart[] | null) => {
      if (!live || !p || currentSession !== session.current) return;
      // An earlier Update receipt must not replace the outline just sent to a new place.
      active.current.get(p)?.delete(to);
      keep(to, p, outline, parts, Date.now());
    },
    /** Bring every place that is behind up to date, or only `only` (Where this app is: one row's Update, which says its own result). */
    update: async (only?: InStepTo): Promise<InStepResults | undefined> => {
      const asked = only ? behindIn.filter((to) => to === only) : [...behindIn];
      if (!asked.length || !project || active.current.has(project) || !now || !host || currentSession !== session.current) return undefined;
      const source = host.source();
      const requested = visit.current;
      // Keep an in-flight update busy if you leave and return to this project; other projects can proceed.
      const targets = new Set(asked);
      active.current.set(project, targets);
      setPending(new Set(active.current.keys()));
      const results: InStepResults = {};
      try {
        await Promise.all(asked.map(async (to) => {
          let out: WorkBoardUpdate = { state: "absent" };
          try { if (source?.update) out = await (screen?.length ? source.update(project, now, to, screen) : source.update(project, now, to)); } catch { /* said below */ }
          if (currentSession !== session.current || !targets.has(to)) return;
          results[to] = out;
          // Only the place's own "updated" is kept, with its time; no answer or a refusal changes nothing here.
          if (out.state === "updated") keep(to, project, now, screen, Date.now(), keepUpdated);
        }));
      } finally {
        source?.rest();
      }
      if (currentSession !== session.current) return;
      active.current.delete(project);
      setPending(new Set(active.current.keys()));
      if (requested === visit.current && targets.size) {
        // The place may have received a new handoff while the other destination was still answering.
        for (const to of asked) if (!targets.has(to)) delete results[to];
        setSaid({ ...inStepSaid(results), at: Date.now() });
      }
      return results;
    },
  };
}
