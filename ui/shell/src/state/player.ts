// Controls for what's playing (Labs, the Browser's `labsPlayer`, off; docs/design/player.md): the pure half of what the top bar
// draws. The Browser says what plays (apps/browser/src/player.ts); its answer holds a page's own words, so it is checked again here
// and only ever drawn as text. Nothing here is stored, sent to the host or told to another app.

export type PlayerDo = "pause" | "play" | "seek" | "skip" | "rate" | "pip" | "unpip" | "mute" | "unmute" | "close" | "continue";

export interface Playing {
  id: string;
  /** The Browser view that runs the page. */
  view: string;
  /** `page` may be named. The others say only that something plays. */
  kind: "page" | "private" | "agent" | "plain";
  playing: boolean; since: number; pausedAt?: number; muted?: boolean; reach?: boolean; held?: boolean;
  title?: string; by?: string; at?: number; length?: number; seek?: boolean; rate?: number; speed?: boolean; pip?: "can" | "on"; continueAt?: number;
}

export const MAX_PLAYING = 8;
/** The player asks again this soon while its open panel shows a moving position, while a picture in picture window is open, while it
 *  shows something, and while all that plays is in front of the person anyway. */
export const ASK_OPEN_MS = 1000;
export const ASK_PIP_MS = 2000;
export const ASK_MS = 5000;
export const ASK_FRONT_MS = 15_000;
/** Just after a sound starts it is asked again once it can count as playing (2 seconds, core/player.ts in the Browser). */
export const ASK_NEW_MS = 2100;
export const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;
export const BACK_S = 10;
export const FORWARD_S = 30;

const num = (v: unknown, max = 1e14): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? v : undefined);
const line = (v: unknown): string | undefined => {
  if (typeof v !== "string") return undefined;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control and direction marks are what is taken out
  const t = v.slice(0, 400).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, " ").trim();
  return t || undefined;
};

/** One view's answer, checked. `null`: the switch is off there, or it is not an answer. */
export function readPlaying(out: unknown, view: string): Playing[] | null {
  const list = (out as { players?: unknown } | null | undefined)?.players;
  if (!Array.isArray(list)) return null;
  const got: Playing[] = [];
  for (const raw of list.slice(0, MAX_PLAYING)) {
    const r = (raw ?? {}) as Record<string, unknown>;
    const kind = r.kind, since = num(r.since);
    if (typeof r.id !== "string" || !r.id || r.id.length > 200 || typeof r.playing !== "boolean" || since === undefined) continue;
    if (kind !== "page" && kind !== "private" && kind !== "agent" && kind !== "plain") continue;
    const pausedAt = num(r.pausedAt);
    const p: Playing = { id: r.id, view, kind, playing: r.playing, since, ...(pausedAt !== undefined ? { pausedAt } : {}), ...(r.muted === true ? { muted: true } : {}), ...(r.reach === true ? { reach: true } : {}), ...(r.held === true ? { held: true } : {}) };
    if (kind === "page") {
      const length = num(r.length, 1e6), at = num(r.at, 1e6), rate = num(r.rate, 16), go = num(r.continueAt, 1e6), title = line(r.title), by = line(r.by);
      if (title) p.title = title;
      if (by) p.by = by;
      if (length && at !== undefined) { p.length = length; p.at = Math.min(at, length); if (r.seek === true) p.seek = true; }
      if (r.speed === true && rate) { p.speed = true; p.rate = rate; }
      if (r.pip === "can" || r.pip === "on") p.pip = r.pip;
      if (go !== undefined && p.seek) p.continueAt = go;
    }
    got.push(p);
  }
  return got;
}

/** What plays first, the latest to start in front; then what was paused, the latest in front. */
export const orderPlaying = (list: readonly Playing[]): Playing[] =>
  [...list].sort((a, b) => Number(b.playing) - Number(a.playing) || (b.pausedAt ?? b.since) - (a.pausedAt ?? a.since));

/** Someone else can see the screen: a page keeps only that it plays, whatever was answered before that began. */
export const unnamed = (p: Playing): Playing =>
  p.kind !== "page" ? p : { id: p.id, view: p.view, kind: "plain", playing: p.playing, since: p.since, pausedAt: p.pausedAt, muted: p.muted, reach: p.reach, held: p.held };

/** The words for a tab that is not named. */
export function plainName(p: Playing): string {
  const who = p.kind === "private" ? "A private tab" : p.kind === "agent" ? "An Agent tab" : "A tab";
  return `${who} is ${p.playing ? "playing" : "paused"}`;
}

/** How long until the player asks again; null: not at all. */
export function askIn(o: { items: readonly Playing[]; heard: boolean; open: boolean; inFront: (id: string) => boolean }): number | null {
  if (!o.items.length) return o.heard ? ASK_MS : null;
  if (o.open && o.items.some((p) => p.playing && p.length !== undefined)) return ASK_OPEN_MS;
  if (o.items.some((p) => p.pip === "on")) return ASK_PIP_MS;
  return o.open || o.items.some((p) => !o.inFront(p.id)) ? ASK_MS : ASK_FRONT_MS;
}

/** The picture in picture window went away and the page plays on from where it was: the person pressed "back to the tab" on it. A
 *  window that was closed pauses the page, and another video starts somewhere else, so neither brings anyone back. */
export function cameBack(before: Playing | undefined, now: Playing | undefined, ms: number): boolean {
  if (before?.pip !== "on" || !now || now.pip === "on" || !now.playing || !before.playing || before.title !== now.title) return false;
  return before.at !== undefined && now.at !== undefined && Math.abs(now.at - before.at) <= (ms / 1000) * (now.rate ?? 1) + 3;
}

/** 4:10, 1:02:03. */
export function clock(s: number): string {
  const t = Math.floor(Math.max(0, s)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), ss = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}
const unit = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
/** A time as a screen reader should say it: "4 minutes 10 seconds". */
export function said(s: number): string {
  const t = Math.floor(Math.max(0, s)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  const parts = [h && unit(h, "hour"), m && unit(m, "minute"), sec && unit(sec, "second")].filter(Boolean);
  return parts.length ? parts.join(" ") : "the start";
}
export const placeSaid = (at: number, length: number): string => `${said(at)} of ${said(length)}`;
export const speedSaid = (r: number): string => (r === 1 ? "Normal" : `${r}×`);
