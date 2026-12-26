// Update from the session (Trail, Labs: Canvas `labsTrail`, no switch of its own; docs/design/trail.md "Update from the session").
// Creative's "Where this session is" panel offers Update on a board that shows an older version of the session. Update opens the
// board exactly as Open does, through Canvas's own link (`{ go, board? }`), with one small hint beside it:
// `inStep: { v: 1, session }`, the session's id as Trail's book already keeps it. Read strictly here (`readInStepHint`).
//
// With the lab on, the next time New cards from the session (sessionInStep.ts) looks at that board it looks at that session
// first. Then, once:
//
// - new cards: its usual quiet line, "3 new cards in Spring launch · Bring them in", shows at once, the focus moves to Bring
//   them in and the board says so in words. Nothing changes on the board until the person presses it;
// - nothing new (Creative answered and the board has every card): the same place says "This board already shows the session's
//   cards" for a few seconds, with no button, so a press in Creative is never met with silence;
// - Canvas cannot tell (the session is not on this board any more, Creative did not answer, the board is view only or in its
//   history): nothing is said, and the board is simply open, as Open leaves it. A guess would be worse than nothing.
//
// The hint is good for a short while only: a later look at the board never moves the focus. An older Canvas, or this one with its
// lab off, ignores the hint. Nothing is kept or sent: the hint names no person, card or vote.
import { useEffect, useRef, useState } from "preact/hooks";
import { linkOfParams } from "./links";
import { newsText } from "./sessionInStep";

/** The view param, as Creative's Update sends it. */
export const IN_STEP_PARAM = "inStep";
export const IN_STEP_V = 1;
/** The hint is acted on only this long after it came: a board that takes longer to open just opens. */
export const IN_STEP_WAIT_MS = 15_000;
/** How long the quiet "already shows" line stays. */
export const ALREADY_SHOWN_MS = 6_000;
/** The quiet line when Creative answered and nothing is new on this board. */
export const ALREADY_SHOWN = "This board already shows the session's cards";
/** Said with the offer when it shows from an Update. */
export const offerSpoken = (count: number, title: string) => `${newsText(count, title)}. Nothing changes on the board until you press Bring them in.`;

/** A session id as `work.feedback` reads one (sdk/js workFeedback.ts, `boards`). */
const SESSION_ID = /^[a-z0-9][a-z0-9._-]{0,60}$/;
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** What an Update asks: the session, and the board its link opens (a copy's name, null for the shared board). */
export interface InStepHint { session: string; board: string | null }

/**
 * The hint in view params, or null. Strict: it rides only on a Canvas link that reads as one, and is exactly
 * `{ v: 1, session }` with a session id as `work.feedback` reads one. Anything else is no hint, and the link opens as it is.
 */
export function readInStepHint(params: unknown): InStepHint | null {
  const p = rec(params), h = rec(p?.[IN_STEP_PARAM]);
  if (!h) return null;
  const keys = Object.keys(h);
  if (keys.length !== 2 || h.v !== IN_STEP_V || typeof h.session !== "string" || !SESSION_ID.test(h.session)) return null;
  const link = linkOfParams(p);
  return link ? { session: h.session, board: link.board } : null;
}

/** The arrivals to look at, the wanted session's first, the rest in their order. */
export function wantedFirst<T extends { session: string }>(list: readonly T[], session: string | null): T[] {
  if (!session) return [...list];
  return [...list.filter((a) => a.session === session), ...list.filter((a) => a.session !== session)];
}

/** What a look found for the wanted session. */
export type InStepOutcome =
  | { kind: "news"; key: string; count: number; title: string }
  | { kind: "none"; key: string }
  | { kind: "unknown"; key?: string };

export interface InStepHintState {
  /** Read view params; true when they carry a hint and it was taken (the lab on). */
  take: (params: unknown, on: boolean) => boolean;
  /** The session wanted on this board (a copy's name, null for the shared board), while the hint is fresh. */
  wanted: (board: string | null) => string | null;
  /** What the look found; only the first outcome for a hint counts. */
  settle: (outcome: InStepOutcome) => void;
  /** The arrival whose offer takes the focus when it shows, once. */
  focus: string | null;
  /** Called once the offer has the focus. */
  focused: () => void;
  /** The arrival the quiet "already shows" line is about, while it shows. */
  quiet: string | null;
}

export function useInStepHint(say: (text: string) => void, now: () => number = Date.now): InStepHintState {
  const want = useRef<{ session: string; board: string | null; at: number } | null>(null);
  const [focus, setFocus] = useState<{ key: string; at: number } | null>(null);
  const [quiet, setQuiet] = useState<string | null>(null);
  const sayRef = useRef(say);
  sayRef.current = say;
  useEffect(() => {
    if (!quiet) return;
    const t = setTimeout(() => setQuiet(null), ALREADY_SHOWN_MS);
    return () => clearTimeout(t);
  }, [quiet]);
  useEffect(() => {
    if (!focus) return;
    const t = setTimeout(() => setFocus(null), IN_STEP_WAIT_MS);
    return () => clearTimeout(t);
  }, [focus]);
  const fresh = () => { const w = want.current; if (w && now() - w.at > IN_STEP_WAIT_MS) want.current = null; return want.current; };
  return {
    take: (params, on) => {
      const h = on ? readInStepHint(params) : null;
      if (!h) return false;
      want.current = { ...h, at: now() };
      setQuiet(null);
      return true;
    },
    wanted: (board) => { const w = fresh(); return w && w.board === board ? w.session : null; },
    settle: (o) => {
      if (!fresh()) return;
      want.current = null;
      if (o.kind === "news") { setFocus({ key: o.key, at: now() }); sayRef.current(offerSpoken(o.count, o.title)); }
      else if (o.kind === "none") { setQuiet(o.key); sayRef.current(`${ALREADY_SHOWN}.`); }
    },
    focus: focus && now() - focus.at <= IN_STEP_WAIT_MS ? focus.key : null,
    focused: () => setFocus(null),
    quiet,
  };
}
