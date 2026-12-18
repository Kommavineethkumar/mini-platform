// Faces (Labs): calm away and back.
//
// The prototype's people carried a small status line ("Away · back 3pm"). In a Creative session that reads as: when
// someone steps away from a session that is still open (no pointer or key for a while, or another window in front), their
// pebble settles, greys a little, breathes slowly and wears a small moon, so the others can see who is not looking without
// anyone being told off. When they come back, the pebble hops up into its colour and the row says "Ben is back".
//
// A window shares only the moment it stepped away, under AWAY_KEY in presence `live`, and only while Faces is on. Closing
// or hiding the window is not "away": the room's presence already stops beating then, and the person leaves the row.
import { useEffect } from "preact/hooks";
import type { LiveSession } from "@mini/sdk";
import { setLiveExtra } from "./liveExtra";

/** The key, inside presence `live`, under which this window says it stepped away. */
export const AWAY_KEY = "creative.away";
/** No pointer, key or scroll for this long, and the window counts as away. */
export const AWAY_IDLE_MS = 120_000;
/** Another window in front for this long, and the window counts as away. */
export const AWAY_BLUR_MS = 60_000;
/** How often the window looks at whether it has stepped away. */
export const AWAY_CHECK_MS = 10_000;
/** How long a pebble that came back keeps its hop and its "is back" tag. */
export const BACK_MS = 2400;

/** When this peer stepped away, when their presence carries a well-formed away signal; null when they are here. */
export function awayOf(live: Readonly<Record<string, unknown>> | null | undefined): number | null {
  const a = live?.[AWAY_KEY];
  if (!a || typeof a !== "object") return null;
  const since = (a as { since?: unknown }).since;
  return typeof since === "number" && Number.isFinite(since) && since > 0 ? since : null;
}

/**
 * When this window stepped away, or null when it has not. `lastInput` is the last pointer, key or scroll, `blurredAt`
 * when another window came in front (null while this one has focus).
 */
export function awaySince(now: number, lastInput: number, blurredAt: number | null, idle = AWAY_IDLE_MS, blur = AWAY_BLUR_MS): number | null {
  const idleAt = now - lastInput >= idle ? lastInput : null;
  const blurAt = blurredAt !== null && now - blurredAt >= blur ? blurredAt : null;
  if (idleAt === null) return blurAt;
  if (blurAt === null) return idleAt;
  return Math.min(idleAt, blurAt);
}

/** "away for a moment", "away for 3 min", "away for an hour", "away for 2 hours". */
export function awayFor(since: number, now: number): string {
  const min = Math.max(0, Math.floor((now - since) / 60_000));
  if (min < 1) return "away for a moment";
  if (min < 60) return `away for ${min} min`;
  const h = Math.floor(min / 60);
  return h === 1 ? "away for an hour" : `away for ${h} hours`;
}

/** "Ben is back", "Ben and Cleo are back", "Ben, Cleo and Dev are back", "Ben and 3 others are back". */
export function backLine(names: readonly string[]): string {
  const list = names.map((n) => n.trim()).filter(Boolean);
  if (!list.length) return "";
  if (list.length === 1) return `${list[0]} is back`;
  if (list.length <= 3) return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]} are back`;
  return `${list[0]} and ${list.length - 1} others are back`;
}

/**
 * While `on`, tell the room when this window steps away and when it comes back. Input only records the time; the window
 * looks every AWAY_CHECK_MS, and comes back at once on the first input or focus.
 */
export function useAwayBeacon(live: LiveSession | null, on: boolean): void {
  useEffect(() => {
    if (!live || !on || typeof window === "undefined") return;
    let lastInput = Date.now();
    let blurredAt: number | null = typeof document !== "undefined" && document.hasFocus?.() === false ? Date.now() : null;
    let shared: number | null = null;
    const share = (since: number | null) => {
      if (since === shared) return;
      shared = since;
      setLiveExtra(live, AWAY_KEY, since === null ? null : { since });
    };
    const look = () => share(awaySince(Date.now(), lastInput, blurredAt));
    const input = () => { lastInput = Date.now(); if (shared !== null) share(null); };
    const focus = () => { blurredAt = null; input(); };
    const blur = () => { blurredAt = Date.now(); };
    const opts = { passive: true, capture: true } as const;
    const kinds = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const k of kinds) window.addEventListener(k, input, opts);
    window.addEventListener("focus", focus);
    window.addEventListener("blur", blur);
    const timer = setInterval(look, AWAY_CHECK_MS);
    return () => {
      clearInterval(timer);
      for (const k of kinds) window.removeEventListener(k, input, opts);
      window.removeEventListener("focus", focus);
      window.removeEventListener("blur", blur);
      share(null);
    };
  }, [live, on]);
}
