// Waiting for you, on the screen: what the rows of the list say (waitingFor.ts), when this person had a session open, and
// landing on what waited when a session is opened from its row (landing.ts).
import type { RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { frameHidden, motionLevel } from "@mini/kit";
import { mini, type MiniCollab } from "@mini/sdk";
import { landingPlace, type Landing } from "./landing";
import { markLookedTo, newestOf } from "./late";
import type { Board, SessionInfo, SessionList } from "./model";
import { usePinsLab } from "./PinBoard";
import type { Room } from "./rooms";
import { lookedAt, markLooked, newestSessions, readWaiting, type Waiting } from "./waitingFor";

/** A session read less than this long ago, and not opened since, is not read again. */
export const REREAD_MS = 60_000;

type Lines = ReadonlyMap<string, Waiting | null>;
const NOTHING: Lines = new Map();
/** What was read last, by workspace and then session, so coming back to the list shows it at once. */
const known = new Map<string, Map<string, { at: number; line: Waiting | null }>>();
/** The lines that are still so: a session opened since says nothing until it is read again. */
const stillSo = (place: string, scope: string): Lines =>
  new Map([...(known.get(place) ?? [])].filter(([session, k]) => (lookedAt(scope, session) ?? 0) < k.at).map(([session, k]) => [session, k.line]));
const outOfSight = () => frameHidden() || document.visibilityState === "hidden";

/** What waits in the newest sessions of the list, by session. Read when the list shows, when a session comes to it, and on coming
 *  back to it after a while; never on a timer, and never while it is out of sight. */
export function useWaitingFor(room: Room<SessionInfo> | null, list: SessionList, now: number): Lines {
  const pins = usePinsLab();
  const scope = room?.scope.key;
  const place = `${scope ?? ""}\n${pins}`;
  const [lines, setLines] = useState<Lines>(() => (scope ? stillSo(place, scope) : NOTHING));
  const rows = useMemo(() => newestSessions(list, now), [list, now]);
  const rowsNow = useRef(rows);
  rowsNow.current = rows;
  const key = rows.map((r) => `${r.session}:${r.kind}`).join("\n");
  useEffect(() => {
    if (!scope) { setLines(NOTHING); return; }
    setLines(stillSo(place, scope));
    let gone = false, reading = false;
    const read = async () => {
      if (gone || reading || outOfSight()) return;
      const at = Date.now(), so = stillSo(place, scope), have = known.get(place) ?? new Map();
      const due = rowsNow.current.filter((r) => !so.has(r.session) || at - have.get(r.session).at >= REREAD_MS);
      if (due.length === 0) return;
      reading = true;
      const got = await readWaiting(due, { collab: (mini as { collab?: MiniCollab }).collab, scope, pins, stop: () => gone || outOfSight() });
      reading = false;
      if (gone) return;
      for (const [session, line] of got) have.set(session, { at, line });
      known.set(place, have);
      // All at once, so the rows make room for their lines in one step.
      setLines(stillSo(place, scope));
    };
    void read();
    let off: (() => void) | undefined;
    // A moment later, once the page itself knows that it is on screen again.
    try { off = mini.onActive((active) => { if (active) setTimeout(() => { void read(); }, 0); }); } catch { /* a host that does not say */ }
    return () => { gone = true; off?.(); };
  }, [scope, key, place]);
  return lines;
}

/** Keeps when this person last had the session open, on this device: as it opens, and as they leave it or look away. What was before
 *  them (`entries`) is kept as they leave, for what comes in late (late.ts). */
export function useLooked(scope: string | undefined, session: string, entries: readonly { seq?: number }[]): void {
  const now = useRef(entries);
  now.current = entries;
  useEffect(() => {
    if (!scope) return;
    const save = () => { markLooked(scope, session); markLookedTo(scope, session, newestOf(now.current)); };
    const hidden = () => { if (document.visibilityState === "hidden") save(); };
    markLooked(scope, session);
    markLookedTo(scope, session, null);
    addEventListener("pagehide", save);
    document.addEventListener("visibilitychange", hidden);
    return () => { removeEventListener("pagehide", save); document.removeEventListener("visibilitychange", hidden); save(); };
  }, [scope, session]);
}

/** Opened for something that waits here: once the board has loaded, brings its lane and card into sight, lights the card once as
 *  the walk of Catch up does, and gives a card the keyboard when nothing else has it. A card that is gone changes nothing. */
export function useLanding(o: {
  to: Landing | null; ready: boolean; board: Board; narrow: boolean; showLane: (i: number) => void;
  lanesRef: RefObject<HTMLElement>; light: (card: string) => void;
  /** Runs first, and once it was looked for, found or not. */
  before?: () => void; onDone?: () => void;
}): void {
  const done = useRef<Landing | null>(null);
  useEffect(() => {
    if (!o.to || !o.ready || done.current === o.to) return;
    done.current = o.to;
    o.before?.();
    o.onDone?.();
    const at = landingPlace(o.to), card = at.card;
    const lane = o.board.lanes.findIndex((l) => (card ? l.cards.some((c) => c.id === card) : l.lane.id === at.lane));
    if (lane < 0) return;
    if (o.narrow) o.showLane(lane);
    if (!card) return;
    o.light(card);
    const keys = !("pin" in o.to);
    setTimeout(() => {
      const el = o.lanesRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(card)}"]`);
      el?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
      const has = document.activeElement; // the session's title only holds the keyboard until there is a better place
      if (keys && el && (!has || has === document.body || has.matches(".heading h1"))) el.focus({ preventScroll: true });
    }, 0);
  }, [o.ready, o.to]);
}
