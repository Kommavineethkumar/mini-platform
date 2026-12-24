// "Remember where things went" (Labs: labs.wentto; CONTRACT § 3.8 "Went to"): which app a note, a task, an event or anything else that names
// itself (`data.back`) was sent to, so the launcher and the sending app can say it and open what was made. It grew from the seams' ledger
// (state/seams.ts), which knows panes for a session; this one knows items, across sessions, and follows the same privacy rules.
//
// Kept in this device's own storage, never in the settings that sync: app ids, a hash of the item's ids (they are only ever compared, and
// one may be a path), the kind of thing as one of our own words, and the view params that open what was made, only when each is a plain
// id. Never a title, a text, an address or a file's name. At most `MOST` entries; turning the lab off forgets them all, and an app that
// is uninstalled takes its own along. Nothing is recorded or answered while the person presents or Mini is locked. Private tabs never
// send (docs/design/cross-app-flow.md).
import type { IntentHandler } from "@mini/types";
import { backIds } from "@mini/types/links";
import type { Made } from "@mini/types/made";
import { audienceContext } from "./audience";
import { labWentTo } from "./labSignals";
import { eventTaps } from "./store";

export interface Went {
  /** The sending app, and its item: hashes of the ids in its way back. */
  from: string; ids: string[];
  /** The workspace it was in: ids of one mean nothing in another. */
  ws: string;
  to: string;
  kind?: string;
  /** What opens the thing that was made, when the receiver's answer said so in plain ids; without it only its app is opened. */
  view?: string; params?: Record<string, string | number | boolean>;
  /** How many, and when an event is, as its app said when it was made: for the person only, an app is never told either. */
  count?: number; when?: number | string;
  at: number;
  /** Sent from the launcher: the app the item is in did not send it and is not told. */
  own?: true;
}

const KEY = "mini.wentTo.v1";
export const MOST = 300;
const MOST_FOR_ONE = 6;

/** Two 53-bit halves (cyrb53): enough to compare ids by, and nothing to read them from at a glance. Not a secret and not used as one. */
function half(s: string, seed: number): string {
  let a = 0xdeadbeef ^ seed, b = 0x41c6ce57 ^ seed;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
export const idHash = (id: string): string => `${half(id, 1)}.${half(id, 2)}`;

const PLAIN_ID = /^[A-Za-z0-9_.:~-]{1,128}$/;
/** View params that are plain ids, or undefined when one is not: then only the app is opened. */
function plainParams(raw: Record<string, unknown> | undefined): Went["params"] | undefined {
  if (!raw) return undefined;
  const all = Object.entries(raw);
  return all.length <= 8 && all.every(([k, v]) => PLAIN_ID.test(k) && ((typeof v === "string" && PLAIN_ID.test(v)) || typeof v === "number" || typeof v === "boolean")) ? (raw as Went["params"]) : undefined;
}

const MADE: Readonly<Record<string, string>> = { "create.task": "task", "create.event": "event", "create.note": "note", "focus.start": "focus block" };
/** One of our own words for what an action made: from the intent, else from the action's own id ("teamboard.task.create.v1"). Null when unsure. */
export function madeKind(intent: string, h: Pick<IntentHandler, "kind" | "action">): string | null {
  if (h.kind !== "action") return null;
  if (Object.hasOwn(MADE, intent)) return MADE[intent] ?? null;
  const m = /(?:^|\.)(task|note|event)s?\.create\./.exec(h.action ?? "");
  return m?.[1] ?? null;
}

const str = (v: unknown, n = 200): v is string => typeof v === "string" && v.length > 0 && v.length <= n;
function valid(v: unknown): v is Went {
  const w = v as Partial<Went> | null;
  return !!w && typeof w === "object" && str(w.from) && str(w.to) && str(w.ws) && Array.isArray(w.ids) && w.ids.length > 0 && w.ids.every((i) => str(i, 60)) && Number.isFinite(w.at)
    && (w.kind === undefined || str(w.kind, 20)) && (w.count === undefined || (Number.isInteger(w.count) && w.count > 1)) && (w.when === undefined || typeof w.when === "number" || str(w.when, 20)) && (w.view === undefined || str(w.view, 64)) && (w.params === undefined || (typeof w.params === "object" && !!plainParams(w.params)));
}
function read(): Went[] {
  try { const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown; return Array.isArray(raw) ? raw.filter(valid).slice(-MOST) : []; } catch { return []; }
}
function write(all: Went[]): void {
  try { if (all.length) localStorage.setItem(KEY, JSON.stringify(all.slice(-MOST))); else localStorage.removeItem(KEY); } catch { /* storage is off: nothing is remembered */ }
}

/** Neither recorded nor told: the lab is off, the person presents, or Mini is locked. */
const off = () => { const a = audienceContext.peek(); return !labWentTo.peek() || a.presenting || a.locked; };

export interface Sent {
  from: string; ws: string | undefined; intent: string; data: Record<string, unknown>; handler: IntentHandler;
  open?: { view: string; params: Record<string, unknown> }; own?: boolean;
}
/** Remember one hand-off that arrived. False when there is nothing to remember it by. */
export function recordWent(s: Sent, at = Date.now()): boolean {
  const ids = backIds(s.data.back).map(idHash);
  if (off() || !ids.length || !s.ws || s.handler.appId === s.from) return false;
  const kind = madeKind(s.intent, s.handler), params = plainParams(s.open?.params), view = params && s.open?.view;
  const went: Went = { from: s.from, ids, ws: s.ws, to: s.handler.appId, ...(kind ? { kind } : {}), ...(view ? { view } : {}), ...(params ? { params } : {}), at, ...(s.own ? { own: true as const } : {}) };
  if (!valid(went)) return false;
  // The same item to the same app again, with nothing of its own made there, is the same line with a new time.
  const same = (w: Went) => !params && !w.params && w.from === went.from && w.to === went.to && w.ws === went.ws && w.ids.join() === ids.join();
  write([...read().filter((w) => !same(w)), went]);
  return true;
}

/**
 * The view it went to said what the person made of it (state/sentMade.ts): the line of that send says it from here on. `line`: the one it
 * said so of before, when more was made of the same thing. The line's time, or undefined when there is none: a send that was not remembered stays so.
 */
export function recordMade(s: { from: string; ws: string | undefined; to: string; back: unknown; made: Made }, line?: number): number | undefined {
  const ids = backIds(s.back).map(idHash).join();
  if (off() || !ids || !s.ws) return undefined;
  const all = read(), mine = all.filter((w) => w.from === s.from && w.to === s.to && w.ws === s.ws && w.ids.join() === ids);
  const was = line === undefined ? mine.filter((w) => !w.kind).pop() : mine.find((w) => w.at === line);
  if (!was) return undefined;
  const { kind, count, at, open } = s.made, params = plainParams(open?.params), { view: _view, params: _params, count: _count, when: _when, ...rest } = was;
  const now: Went = { ...rest, kind, ...(count ? { count } : {}), ...(at !== undefined && !count ? { when: at } : {}), ...(open && params ? { view: open.view, params } : {}) };
  if (!valid(now)) return undefined;
  write(all.map((w) => (w === was ? now : w)));
  return now.at;
}

/** Where the item of `from` that `ids` name went, the latest first. `own`: the launcher asks, so what was sent from it counts too. */
export function wentFrom(from: string, ws: string | undefined, ids: readonly string[], own: boolean): Went[] {
  if (off() || !ids.length || !ws) return [];
  const want = ids.map(idHash);
  return read().filter((w) => w.from === from && w.ws === ws && (own || !w.own) && want.every((i) => w.ids.includes(i))).sort((a, b) => b.at - a.at).slice(0, MOST_FOR_ONE);
}

/** Forget what app `id` sent and what went to it. */
export function forgetApp(id: string): void { const all = read(), rest = all.filter((w) => w.from !== id && w.to !== id); if (rest.length !== all.length) write(rest); }
export const forgetWent = (): void => write([]);

let wired = false;
/** Mounted with the chooser: off means nothing is kept, and an uninstalled app is forgotten. */
export function wireWentTo(labsReady: () => boolean): void {
  if (wired) return;
  wired = true;
  labWentTo.subscribe((on) => { if (!on && labsReady()) forgetWent(); });
  eventTaps.add((ev) => { if (ev.type === "apps.changed" && ev.change === "uninstalled" && typeof ev.appId === "string") forgetApp(ev.appId); });
}
