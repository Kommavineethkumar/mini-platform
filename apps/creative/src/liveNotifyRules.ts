// Tell me when it's live (Labs, Creative `labsLiveNotify`; docs/apps/creative.md "Tell me when it's live"). A person rings
// the small bell on a session they care about. When someone presses Start on it, Mini tells them once, calmly, wherever they
// are in Mini, with one tap to hop in:
//   - looking at Creative: a small "Also live" note at the foot of the screen, never a toast over their own work;
//   - anywhere else in Mini: one toast in the shell, which Mini may also show as a native notification when no Mini window
//     has their attention (the host applies Do Not Disturb, its limits and the person's notification settings);
//   - while Do Not Disturb is on: nothing. The news waits, and when Do Not Disturb ends it is told in one line, only for the
//     sessions that are still going. A session that ended meanwhile is dropped, never told late.
// Sessions that go live together are told together, in one line. The host is never told about their own start, and a
// session the person already has on screen is never told.
//
// Pure: no DOM and no sdk, so the rules are tested on their own. LiveNotify.tsx does the watching and the telling.
import { isKind, SESSION_ID, type Kind } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const LIVE_NOTIFY_SETTING = "labsLiveNotify";
/** The lab is on only when the setting is exactly `true`. */
export function liveNotifyLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[LIVE_NOTIFY_SETTING] === true;
}

/** Where the bells are kept, on this device only: per workspace or project, by its scope key. */
export const FOLLOWS_KEY = "creative.liveNotify.follows.v1";
/** Which starts were already told, on this device, so that reopening Creative never tells one twice. */
export const TOLD_KEY = "creative.liveNotify.told.v1";

/** At most this many bells in one workspace: each one is a room Creative keeps an ear on. */
export const FOLLOW_MAX = 8;
const SCOPES_MAX = 16;
const TITLE_MAX = 120;
const NAME_MAX = 40;
/** A start older than this when first heard is not news any more (Creative was closed when it began). */
export const FRESH_MS = 15 * 60_000;
/** Starts heard within this long of each other are told in one line. */
export const GATHER_MS = 2_500;
/** At most one toast in this long; anything more joins the next one. */
export const SPACING_MS = 90_000;
/** How long a told start is remembered. */
const TOLD_KEEP_MS = 24 * 3600_000;
const TOLD_MAX = 80;

export interface Followed { session: string; title: string; kind: Kind; at: number }
export type Follows = Record<string, Followed[]>;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;

/** Text that came from a room is untrusted: one line, no control or direction-changing characters, a short length. */
export function clean(s: unknown, max: number): string {
  const t = (typeof s === "string" ? s : "").replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).replace(/[\ud800-\udbff]$/, "")}…` : t;
}

/** The bells as stored. Anything that is not one of ours is dropped, so a damaged value only loses bells. */
export function readFollows(raw: unknown): Follows {
  const out: Follows = {};
  if (!isRecord(raw)) return out;
  for (const [scope, list] of Object.entries(raw).slice(0, SCOPES_MAX)) {
    if (!scope || !Array.isArray(list)) continue;
    const kept: Followed[] = [];
    for (const f of list) {
      if (!isRecord(f) || typeof f.session !== "string" || !SESSION_ID.test(f.session) || !isTime(f.at)) continue;
      if (kept.some((k) => k.session === f.session)) continue;
      kept.push({ session: f.session, title: clean(f.title, TITLE_MAX) || "Untitled session", kind: isKind(f.kind) ? f.kind : "meeting", at: f.at });
      if (kept.length >= FOLLOW_MAX) break;
    }
    if (kept.length) out[scope] = kept;
  }
  return out;
}

export const followsIn = (f: Follows, scope: string | null | undefined): Followed[] => (scope ? f[scope] ?? [] : []);
export const isFollowed = (f: Follows, scope: string | null | undefined, session: string): boolean => followsIn(f, scope).some((x) => x.session === session);

/**
 * Ring or quiet the bell of one session. A new bell goes first; past FOLLOW_MAX the bell rung longest ago is let go
 * (`dropped` says which, so the screen can say so).
 */
export function toggleFollow(f: Follows, scope: string, item: Omit<Followed, "at">, now: number): { follows: Follows; on: boolean; dropped?: Followed } {
  const list = followsIn(f, scope);
  if (list.some((x) => x.session === item.session)) {
    const rest = list.filter((x) => x.session !== item.session);
    const next = { ...f };
    if (rest.length) next[scope] = rest; else delete next[scope];
    return { follows: next, on: false };
  }
  const added = [{ session: item.session, title: clean(item.title, TITLE_MAX) || "Untitled session", kind: item.kind, at: now }, ...list];
  const dropped = added.length > FOLLOW_MAX ? added[added.length - 1] : undefined;
  const next: Follows = { ...f, [scope]: added.slice(0, FOLLOW_MAX) };
  const scopes = Object.keys(next);
  // The scope worked in least recently goes first when there are too many.
  if (scopes.length > SCOPES_MAX) {
    const oldest = scopes.filter((s) => s !== scope).sort((a, b) => Math.max(...next[a].map((x) => x.at)) - Math.max(...next[b].map((x) => x.at)))[0];
    if (oldest) delete next[oldest];
  }
  return { follows: next, on: true, ...(dropped ? { dropped } : {}) };
}

/** Starts already told: `session|startedAt` → when it was told. Old ones are forgotten. */
export type Told = Record<string, number>;
export function readTold(raw: unknown, now: number): Told {
  const out: Told = {};
  if (!isRecord(raw)) return out;
  const rows = Object.entries(raw).filter(([k, v]) => k.length <= 120 && isTime(v) && now - v < TOLD_KEEP_MS) as [string, number][];
  for (const [k, v] of rows.sort((a, b) => b[1] - a[1]).slice(0, TOLD_MAX)) out[k] = v;
  return out;
}
export const toldKey = (session: string, startedAt: number): string => `${session}|${startedAt}`;
export const markTold = (t: Told, keys: readonly string[], now: number): Told => readTold({ ...t, ...Object.fromEntries(keys.map((k) => [k, now])) }, now);

/** A followed session someone just started. */
export interface Started {
  session: string;
  title: string;
  kind: Kind;
  startedAt: number;
  host: { id: string; name: string };
}

export interface Moment {
  /** Who this person is in the workspace. */
  me: string;
  /** The session on this person's Creative screen, if any. */
  here: string | null;
  /** Creative has the person's attention: visible and focused. */
  looking: boolean;
  /** Mini's Do Not Disturb is on. */
  dnd: boolean;
  now: number;
  told: Told;
}

export type Way = "skip" | "hold" | "note" | "toast";
export type Why = "yours" | "here" | "told" | "old" | "ended";

/** How (and whether) one start is told at this moment. */
export function wayFor(s: Started & { endedAt?: number | null }, m: Moment): { way: Way; why?: Why } {
  if (s.endedAt != null) return { way: "skip", why: "ended" };
  if (s.host.id === m.me) return { way: "skip", why: "yours" };
  if (m.here === s.session) return { way: "skip", why: "here" };
  if (m.told[toldKey(s.session, s.startedAt)] !== undefined) return { way: "skip", why: "told" };
  if (m.now - s.startedAt > FRESH_MS) return { way: "skip", why: "old" };
  if (m.dnd) return { way: "hold" };
  return { way: m.looking ? "note" : "toast" };
}

/** The params Creative's view opens a session with (parseParams): the same as Join in Mini, so the normal open runs. */
export const hopParams = (s: Pick<Started, "session" | "title" | "kind">): { session: string; title: string; kind: Kind } => ({ session: s.session, title: s.title, kind: s.kind });

const hostedBy = (s: Started): string => {
  const name = clean(s.host.name, NAME_MAX);
  return name ? ` · ${name} is hosting` : "";
};
const quoted = (s: Started): string => clean(s.title, 60) || "A session";

/** The toast's words and button. One start opens that session; several open Creative's list, where they show as Live. */
export function toastFor(list: readonly Started[], held = false): { text: string; action: string; params: Record<string, unknown> } | null {
  if (list.length === 0) return null;
  const lead = held ? "While Do Not Disturb was on, " : "";
  if (list.length === 1) {
    const s = list[0];
    const text = held ? `${lead}${quoted(s)} went live, and it's still going` : `${quoted(s)} just went live${hostedBy(s)}`;
    return { text, action: "Hop in", params: hopParams(s) };
  }
  const names = list.length === 2 ? `${quoted(list[0])} and ${quoted(list[1])}` : `${list.length} sessions you follow`;
  const text = held ? `${lead}${names} went live, and they're still going` : `${names} just went live`;
  return { text, action: "See them", params: {} };
}

/** The words of the small note inside Creative. */
export function noteFor(s: Started): string {
  return `${quoted(s)} is live${hostedBy(s)}`;
}

/** The bell's label, said the same way on Home, in a session and to a screen reader. */
export const bellLabel = (title: string, on: boolean): string => on ? `Stop telling me when ${clean(title, 60) || "this session"} goes live` : `Tell me when ${clean(title, 60) || "this session"} goes live`;

/**
 * When the next toast may go: at most one per SPACING_MS. Returns 0 to go now, else how long to wait. The host has its own
 * limits on native notifications; this keeps the shell's toasts calm too.
 */
export const waitBeforeToast = (lastAt: number | null, now: number): number => (lastAt === null ? 0 : Math.max(0, lastAt + SPACING_MS - now));
