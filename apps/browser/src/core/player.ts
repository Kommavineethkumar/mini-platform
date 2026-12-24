// Controls for what's playing (Labs, `labsPlayer`, off by default; docs/design/player.md): the rules, with no imports, so they are
// tested without a page. player.ts keeps one `Life` per tab and answers the shell; the shell draws (ui/shell/src/frame/player/).

/** A sound has to last this long before it counts as playing: a notification's ding never shows. */
export const HEARD_MS = 2000;
/** How long something paused stays, so it can go on. */
export const LINGER_MS = 60_000;
/** Closed by the person: it comes back once the tab was quiet at least this long and then plays again. */
export const REST_MS = 10_000;
/** What was paused for the person's voice comes back by itself only within this time. */
export const HOLD_MAX_MS = 30 * 60_000;
/** Speed is offered for a video, and for sound at least this long (a podcast, not a song). */
export const LONG_S = 600;
/** "Continue at": only past this far in, and only when the page starts at least a minute before it. */
export const CONTINUE_FROM_S = 120;
export const CONTINUE_GAP_S = 60;

export interface PlayerRead {
  /** The page has a player the script can press. */
  reach: boolean;
  on: boolean; sound: boolean; video: boolean; ended: boolean;
  /** Seconds. `length` is absent for a stream with no end, `at` with it. */
  at?: number; length?: number;
  /** Where it was before the script moved it. */
  from?: number;
  seek: boolean; rate?: number; pip?: "can" | "on"; title?: string; by?: string;
}

const DAY_S = 200 * 3600;
const secs = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= DAY_S ? v : undefined);
/** One line of plain words out of a page's string, or nothing. */
export function words(v: unknown, max = 200): string | undefined {
  if (typeof v !== "string") return undefined;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control and direction marks are what is taken out
  const t = v.slice(0, 1000).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim();
  return t ? [...t].slice(0, max).join("") : undefined;
}

/** What the page answered, checked field by field. `null`: no answer. A page with no player it can name reads as `on: false`. */
export function readPlayer(raw: unknown): PlayerRead | null {
  const r = raw as Record<string, unknown> | null | undefined;
  if (!r || typeof r !== "object" || typeof r.on !== "boolean" || typeof r.found !== "number") return null;
  const length = secs(r.length), at = secs(r.at), from = secs(r.from);
  const known = length !== undefined && length > 0 && at !== undefined;
  const rate = secs(r.rate), title = words(r.title), by = words(r.by);
  return {
    reach: typeof r.at === "number", on: r.on, sound: r.sound === true, video: r.video === true, ended: r.ended === true, seek: known && r.seek === true,
    ...(known ? { at: Math.min(at, length), length, ...(from !== undefined ? { from } : {}) } : {}),
    ...(rate !== undefined && rate > 0 && rate <= 16 ? { rate } : {}),
    ...(r.pip === "can" || r.pip === "on" ? { pip: r.pip } : {}),
    ...(title ? { title } : {}), ...(by ? { by } : {}),
  };
}

/** Whether speed is offered: a video, or something long, that has an end. */
export const mayChangeSpeed = (r: PlayerRead): boolean => r.length !== undefined && r.rate !== undefined && (r.video || r.length >= LONG_S);

export interface Life {
  /** When it began to play, this time. */
  since: number;
  /** It played long enough to show. */
  shown: boolean;
  pausedAt?: number;
  /** The person closed it. */
  closed?: boolean;
}

/** The next moment of a tab's player, or nothing when it is over. `held`: paused for the person's voice, so it waits past the minute. */
export function stepLife(l: Life | undefined, heard: boolean, now: number, held = false): Life | undefined {
  if (heard) {
    if (!l) return { since: now, shown: false };
    if (l.pausedAt !== undefined) {
      const closed = l.closed && now - l.pausedAt < REST_MS;
      return { since: now, shown: l.shown, ...(closed ? { closed } : {}) };
    }
    return l.shown || now - l.since < HEARD_MS ? l : { ...l, shown: true };
  }
  if (!l?.shown) return undefined;
  const pausedAt = l.pausedAt ?? now;
  if (!held && now - pausedAt >= LINGER_MS) return undefined;
  return l.pausedAt === undefined ? { ...l, pausedAt } : l;
}

/** Where a long video or podcast was, before its tab reloaded or slept. In memory only. */
export interface Spot { url: string; at: number; length: number; load: string }

/** Where to offer to go on from, when `now` is the same thing on a later load of the same page and starts well before it. */
export function continueAt(was: Spot | undefined, now: Spot): number | undefined {
  if (!was || was.load === now.load || was.url !== now.url || Math.abs(was.length - now.length) > 2) return undefined;
  if (now.length < LONG_S || was.at < CONTINUE_FROM_S || was.at > was.length - 30) return undefined;
  return now.at < was.at - CONTINUE_GAP_S ? was.at : undefined;
}

/** 4:10, 1:02:03. */
export function clock(s: number): string {
  const t = Math.floor(Math.max(0, s)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), ss = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** What the shell is told about one tab. A private or an Agent tab has its kind and whether it plays, and nothing else. */
export interface PlayerItem {
  id: string; kind: "page" | "private" | "agent" | "plain";
  playing: boolean; since: number; pausedAt?: number; muted?: boolean;
  /** The page has a player Mini can press; without it there is only mute and going to the tab. */
  reach?: boolean;
  /** It waits for the person's voice. */
  held?: boolean;
  title?: string; by?: string; at?: number; length?: number; seek?: boolean; rate?: number; speed?: boolean; pip?: "can" | "on";
  continueAt?: number;
}
