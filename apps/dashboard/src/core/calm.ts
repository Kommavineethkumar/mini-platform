// Only what changed (Labs, `labsCalmboard`). Pure: what a tile says, as a short digest, and whether it says the same as the last
// time the person looked today. CalmToggle.tsx keeps the record and draws the toggle; ui/Grid.tsx softens the tiles.
//
// A tile called "the same" that is not would be a lie, so every doubt goes the other way: a tile that failed, is out of date or
// was not there last time is left in full with no word. The digest is of what a person reads in the tile. Left out are the times
// the widget itself was read, and words that move on their own: "5 min ago" anywhere, and "in 5 min" only in a row that also
// carries its real time, which is compared instead. What is kept is the digest, never the words.
import { buildBriefing, type BriefingInput } from "./briefing";
import { dayOf } from "./days";
import type { WidgetData, WidgetRef } from "./types";

export const CALM_KEY = "calm.v1";
/** Coming back sooner than this is still the same look, so marks do not vanish because someone switched away for a moment. */
export const SAME_LOOK_MS = 60_000;

export interface Look { at: number; tiles: Record<string, string> }
export interface CalmRecord { on: boolean; /** What this look is compared with. */ base: Look | null; /** What is on screen now, or was when it was left. */ seen: Look | null }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const UNIT = "(?:s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?)";
const SPAN = `\\d+\\s*${UNIT}\\b(?:\\s*\\d+\\s*${UNIT}\\b)?`;
const PAST = new RegExp(`\\b${SPAN}\\s+ago\\b|\\bjust now\\b`, "gi");
const AHEAD = new RegExp(`\\bin\\s+${SPAN}`, "gi");
const still = (s: string | undefined, timed = false): string => {
  const t = (s ?? "").replace(PAST, "~");
  return timed ? t.replace(AHEAD, "~") : t;
};

/** What a widget from an app, or one the person built, shows in words and numbers. */
function widgetSays(d: WidgetData): unknown {
  return [
    d.kind, still(d.title), still(d.subtitle), still(d.caption), d.value, d.unit, d.delta?.value, d.delta?.good,
    d.items?.map((i) => { const timed = typeof i.time === "number"; return [still(i.title), still(i.subtitle, timed), still(i.badge, timed), i.tint, i.icon, i.time, i.action?.label]; }),
    d.chart, d.series, d.columns, d.rows, still(d.markdown), d.progress, still(d.footer?.text), still(d.empty?.text),
  ];
}

/** What a built-in shows, or null for one with nothing to compare (the greeting, links, the clock). */
function builtinSays(id: string, data: unknown): unknown {
  switch (id) {
    case "activity": return isObj(data) && Array.isArray(data.rows) ? data.rows.map((r) => (isObj(r) ? [r.id, r.title, r.what] : null)) : null;
    case "needs-you": {
      if (!isObj(data) || data.ok !== true) return null;
      return [arr(data.requests).map((r) => (isObj(r) ? [r.id, r.summary, r.risk] : null)), arr(data.runs).map((r) => (isObj(r) ? [r.id, r.title, r.status] : null))];
    }
    case "today": {
      if (!isObj(data)) return null;
      const b = buildBriefing(data as Partial<BriefingInput>);
      return b.sections.some((s) => s.state === "error") ? null : b.sections.map((s) => [s.id, s.state, s.headline, s.badge, s.items.map((i) => [i.title, i.badge])]);
    }
    case "summary": return isObj(data) && isObj(data.summary) ? [data.summary.count, data.summary.sessions, data.widgets, data.today, data.capped, data.tasks] : null;
    default: return null;
  }
}

/** A short digest of what a tile says, or null when there is nothing to compare. */
export function digestOf(ref: WidgetRef, data: unknown): string | null {
  if (data === undefined || data === null || ref.t === "action") return null;
  const says = ref.t === "builtin" ? builtinSays(ref.id, data) : isObj(data) ? widgetSays(data as unknown as WidgetData) : null;
  return says === null ? null : hash(JSON.stringify(says));
}

/** 53 bits of a string (cyrb53): enough to tell a tile's own versions apart; not a secret and not used as one. */
function hash(s: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

function parseLook(v: unknown): Look | null {
  if (!isObj(v) || typeof v.at !== "number" || !Number.isFinite(v.at) || !isObj(v.tiles)) return null;
  const tiles = Object.entries(v.tiles).filter((e): e is [string, string] => typeof e[1] === "string" && /^[0-9a-z]{1,14}$/.test(e[1])).slice(0, 100);
  return { at: v.at, tiles: Object.fromEntries(tiles) };
}
export function parseCalm(v: unknown): CalmRecord {
  return isObj(v) ? { on: v.on === true, base: parseLook(v.base), seen: parseLook(v.seen) } : { on: false, base: null, seen: null };
}

/** What a look starting `now` is compared with: the last one when it was earlier today, or the same as before for a short absence. */
export function baseFor(r: CalmRecord, now: number): Look | null {
  const from = r.seen && now - r.seen.at < SAME_LOOK_MS && now >= r.seen.at ? r.base : r.seen;
  return fromToday(from, now);
}
export const fromToday = (l: Look | null, now: number): Look | null => (l && l.at <= now && dayOf(l.at) === dayOf(now) ? l : null);

export type CalmMark = "same" | "changed";
export function marksOf(base: Look | null, tiles: ReadonlyMap<string, string>): Map<string, CalmMark> {
  const out = new Map<string, CalmMark>();
  if (base) for (const [id, d] of tiles) if (Object.hasOwn(base.tiles, id)) out.set(id, base.tiles[id] === d ? "same" : "changed");
  return out;
}

/** The line beside the toggle: what is compared, and with when. */
export function calmLine(base: Look | null, marks: ReadonlyMap<string, CalmMark>, loading: boolean): string {
  if (!base) return "First look today, so nothing to compare with yet";
  const when = new Date(base.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const n = [...marks.values()].filter((m) => m === "changed").length;
  if (n) return `${n} changed since you looked at ${when}`;
  return loading ? `Comparing with ${when}…` : `No changes seen since you looked at ${when}`;
}
