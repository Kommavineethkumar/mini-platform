// Live across apps (Trail, Labs; docs/design/trail.md "Live across apps"). A place in another app that this app started (a talk in
// Creative about a frame on the board) can have people in it right now. Canvas's mark under the frame and Builder's row in "Where
// this app is" say so with one quiet line: a small dot in that app's tint and "Live in Creative · 3 here". This is the shared
// part: `useTrailLive`, which asks the other app while the line could be seen, and `TrailLive`, the dot and the words.
//
// - Asks gently. Only while the asker is mounted and its frame is on screen: at once, then every `everyMs` (30 s by default), when
//   the window gets focus (at most every 2 s) and when the asker says it opened (`refresh`). Nothing while the frame is hidden
//   (`frameHidden`, or the app's own `onActive`); an answer to an earlier ask, for another key, or after unmount is dropped.
// - Says only what was confirmed. A count of 1 or more shows; 0, no answer, an error or a late answer shows nothing. Nothing ever says
//   that nobody is there: missing is not a fact. The count is a small whole number; no names, colours or ids reach this part.
// - Quiet. The dot steps in once when the line appears (a ring breathes out from it once, on the kit's settling curve), and never
//   loops; with reduced motion, motion off or in a hidden frame it simply appears. The words are text, so colour is never the only
//   sign. It is not a live region: a count that changes every half a minute would talk over the person, so it is read when reached.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { frameHidden, onFrameHidden } from "./motion";
import { trailLiveHere, trailLiveShort } from "./trailSaid";
import type { TrailApp } from "./trailModel";
import "./trailLive.css";

/** How often a mark on screen asks again: a glance, not a roster, so slower than presence's own 20 s heartbeat. */
export const TRAIL_LIVE_EVERY_MS = 30_000;
/** Focus asks again only when the last ask is older than this. */
const FOCUS_GAP_MS = 2000;

export interface TrailLiveOptions {
  /** How often to ask while on screen. Default `TRAIL_LIVE_EVERY_MS`. */
  everyMs?: number;
  /** The frame's on-screen state (`mini.onActive`): `cb(active)` at once and on each change; returns the stop function. Default: the kit's `frameHidden`. */
  onActive?: (cb: (active: boolean) => void) => () => void;
}

/** A count to show: a whole number of 1 or more, else null. */
const shown = (n: unknown): number | null => (typeof n === "number" && Number.isInteger(n) && n >= 1 ? n : null);

/**
 * How many people the other app says are in the place with this `key` right now: a whole number of 1 or more, or null (no one,
 * no answer, not asked). `ask` gets the key and gives a count or null; it is read at each ask, so a new function each render is fine.
 * `refresh` asks at once (when a panel opens), if the frame is on screen. With no key or no `ask`, nothing is asked.
 */
export function useTrailLive(
  key: string | null | undefined, ask: ((key: string) => Promise<number | null>) | null | undefined, o: TrailLiveOptions = {},
): { here: number | null; refresh: () => void } {
  const [answer, setAnswer] = useState<{ key: string; here: number } | null>(null);
  const asking = useRef(ask);
  asking.current = ask;
  const poke = useRef<() => void>(() => {});
  const everyMs = o.everyMs ?? TRAIL_LIVE_EVERY_MS;
  const onActive = o.onActive;
  const can = !!key && !!ask;
  useEffect(() => {
    if (!key || !can) { setAnswer(null); return; }
    let alive = true, active = false, last = 0, seq = 0;
    let timer: ReturnType<typeof setInterval> | null = null;
    const poll = () => {
      const a = asking.current;
      if (!alive || !active || !a) return;
      const mine = ++seq;
      last = Date.now();
      void Promise.resolve().then(() => a(key)).then((n) => shown(n), () => null).then((here) => {
        // An answer to an earlier ask, or one that came after the frame was hidden or the mark went, is dropped.
        if (!alive || mine !== seq || !active) return;
        setAnswer((was) => (here === null ? null : was?.key === key && was.here === here ? was : { key, here }));
      });
    };
    const setActive = (a: boolean) => {
      if (!alive || a === active) return;
      active = a;
      if (timer) { clearInterval(timer); timer = null; }
      if (a) { poll(); timer = setInterval(poll, everyMs); }
      // Hidden: nobody sees the line, so it waits for the next ask rather than showing a count nobody confirmed since.
      else { seq++; setAnswer(null); }
    };
    poke.current = () => { if (active) poll(); };
    const onFocus = () => { if (active && Date.now() - last >= FOCUS_GAP_MS) poll(); };
    const off = onActive ? onActive(setActive) : onFrameHidden((hidden) => setActive(!hidden));
    if (!onActive) setActive(!frameHidden());
    if (typeof window !== "undefined") window.addEventListener("focus", onFocus);
    return () => {
      alive = false;
      seq++;
      poke.current = () => {};
      off();
      if (timer) clearInterval(timer);
      if (typeof window !== "undefined") window.removeEventListener("focus", onFocus);
    };
  }, [key, can, everyMs, onActive]);
  const refresh = useCallback(() => poke.current(), []);
  return { here: can && answer?.key === key ? answer.here : null, refresh };
}

export interface TrailLiveProps {
  /** How many are there, as the other app counted them; nothing shows for null, 0 or anything but a whole number. */
  here: number | null | undefined;
  /** The app whose place it is: its tint and its name. Default Creative. */
  app?: TrailApp;
  /** Only "3 here", where the line sits inside something already named with the whole words (a button's label). */
  short?: boolean;
  class?: string;
}

/** The line: a small dot in the app's tint and "Live in Creative · 3 here". Nothing at all with no count. */
export function TrailLive({ here, app = "creative", short, class: cls }: TrailLiveProps) {
  const words = trailLiveHere(here, app);
  if (!words) return null;
  return (
    <span class={`mini-trail-live${cls ? ` ${cls}` : ""}`} data-app={app} title={words}>
      <span class="mini-trail-live-dot" aria-hidden="true" />
      <span class="mini-trail-live-words">{short ? trailLiveShort(here) : words}</span>
    </span>
  );
}
