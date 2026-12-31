// Board timer (Labs, `labsTimer`, off by default): start a 3, 5 or 10 minute countdown from the command menu and a
// small clock sits in the corner of the board, for you and, on a shared board, for everyone in the room. It is how a
// group keeps a round of sticky notes or a review to time without anyone watching a phone. Nothing is stored: the
// timer travels in its starter's presence (`live.timer`) and goes when they stop it, leave, or a moment after it ends. It stays while
// they only look at another app (quietPeers.ts).
import type { CollabPeer } from "@mini/types";

/** The Canvas app's own Labs switch (manifest setting `labsTimer`): only an explicit `true` turns it on. */
export const timerLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsTimer === true;

/** The lengths the command menu offers, in minutes. */
export const TIMER_CHOICES: readonly number[] = [3, 5, 10];
/** A minute, which is what "Add a minute" adds. */
export const MINUTE = 60_000;
/** No timer runs longer than an hour, however many minutes are added. */
export const TIMER_MAX_MS = 60 * MINUTE;
/** How long "Time's up" stays in the corner once a timer has run out, before it goes. */
export const TIMER_UP_MS = 8000;

/** What travels in presence: when the timer ends (by the starter's clock) and how long it was set for. */
export interface LiveTimer { end: number; len: number }

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** A person's running timer, when their presence carries a well-formed one. */
export function liveTimer(peer: Pick<CollabPeer, "live">): LiveTimer | null {
  const t = (peer.live as { timer?: unknown } | null | undefined)?.timer as Partial<LiveTimer> | null | undefined;
  if (!t || typeof t !== "object") return null;
  const { end, len } = t;
  if (!finite(end) || end <= 0 || !finite(len) || len <= 0 || len > TIMER_MAX_MS) return null;
  return { end, len };
}

/** A new timer of `minutes`, from `now`. */
export function newTimer(minutes: number, now: number): LiveTimer {
  const len = Math.min(TIMER_MAX_MS, Math.max(MINUTE, Math.round(minutes) * MINUTE));
  return { end: now + len, len };
}

/** The same timer with a minute more; one that has run out starts a fresh minute. Never past an hour in all. */
export function addMinute(t: LiveTimer, now: number): LiveTimer {
  const left = Math.max(0, t.end - now), more = Math.min(TIMER_MAX_MS, left + MINUTE);
  return { end: now + more, len: Math.min(TIMER_MAX_MS, Math.max(t.len, more)) };
}

/** Less than this is the way a heartbeat takes, not a clock that is wrong. */
const CLOCK_SLACK_MS = 2000;
type Beat = { session?: string; at?: number };
/**
 * How far this computer's clock is ahead of each teammate's: a heartbeat says when it was sent, by their clock. A timer ends by its
 * starter's clock, so on a computer some minutes off it would show another time, or be over at once. The least seen counts: the rest is delay.
 */
export function peerClocks(): (peers: readonly Beat[], now: number) => (peer: Beat) => number {
  const seen = new Map<string, { at: number; ahead: number }>();
  return (peers, now) => {
    for (const { session, at } of peers) {
      if (!session || !finite(at) || at <= 0) continue;
      const was = seen.get(session);
      if (was?.at !== at) seen.set(session, { at, ahead: Math.min(was?.ahead ?? Infinity, now - at) });
    }
    return ({ session }) => { const ahead = (session && seen.get(session)?.ahead) || 0; return Math.abs(ahead) < CLOCK_SLACK_MS ? 0 : ahead; };
  };
}

/** The timer shown in the corner. */
export interface Shown { who: string; hue: number; mine: boolean; end: number; len: number }

/**
 * Which timer the corner shows: the one that ends first among mine and everyone's on the board, while it runs or has
 * only just run out. Null when there is none. A teammate's end is told by this computer's clock (`ahead`, see `peerClocks`).
 */
export function shownTimer(mine: LiveTimer | null, peers: readonly (Pick<CollabPeer, "live"> & { name?: string; hue?: number } & Beat)[], now: number, ahead: (peer: Beat) => number = () => 0): Shown | null {
  const all: Shown[] = [];
  if (mine) all.push({ who: "You", hue: 0, mine: true, ...mine });
  for (const p of peers) {
    const t = liveTimer(p);
    if (t) all.push({ who: p.name || "Someone", hue: p.hue ?? 0, mine: false, ...t, end: t.end + ahead(p) });
  }
  const live = all.filter((t) => now < t.end + TIMER_UP_MS);
  live.sort((a, b) => a.end - b.end || Number(b.mine) - Number(a.mine));
  return live[0] ?? null;
}

/** Time left as the clock shows it: minutes and seconds, counting up to the next whole second. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Time left as a screen reader says it, in whole minutes until the last one. */
export function spoken(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s >= 60) { const m = Math.round(s / 60); return m === 1 ? "1 minute" : `${m} minutes`; }
  return s === 1 ? "1 second" : `${s} seconds`;
}
