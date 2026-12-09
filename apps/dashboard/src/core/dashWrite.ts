// Dashboard that writes itself, the Dashboard's half (labs.dashwrite; docs/design/mini-vision/apps.html "Dashboard that writes
// itself"). Pure: no DOM, no signals, no host, no clock of its own.
//
// The shell sends hints (bridge `dashwrite`): per app, what Mini noticed on this device and a because line. This file turns them
// into proposals the person can take or leave:
//   add     a widget of a hinted app that can go on the Dashboard and is not on it yet, drawn as a ghost with the because line.
//           At most two at a time, strongest hint first.
//   remove  a tile nobody has pressed for three weeks while the Dashboard was on screen on at least five days in that time.
//           Only app widgets, your own widgets and pinned actions; the built-in ones (greeting, clock...) are for glancing at.
//           At most one at a time.
// Nothing here changes the layout: the person's press does (store.place, store.remove), with an Undo for ten minutes.
// "Not now" hides a proposal for two weeks; the second "Not now" for the same proposal hides it for good. The tally (when each
// tile was first seen and last pressed, which days the Dashboard was on screen) is kept per workspace on this device, only while
// the lab is on, and "Forget what it noticed" deletes it.
import { DASHWRITE_LIMITS, DASHWRITE_SIGNALS, cleanReason, type DashWriteHint, type DashWriteSignal } from "@mini/types";
import type { Doc, Instance, WidgetDecl } from "./types";
import { MAX_ITEMS } from "./doc";

export const DW_KEY = "dashwrite.v1";
const DAY = 86_400_000;
/** Add proposals shown at most. */
export const MAX_ADDS = 2;
/** "Not now" hides a proposal this long; this many of them hide it for good. */
export const NOT_NOW_DAYS = 14;
export const DISMISSALS_TO_DROP = 2;
/** A tile is offered for removal after this long unpressed... */
export const IDLE_DAYS = 21;
/** ...while the Dashboard was on screen on at least this many days of it. */
export const SEEN_DAYS = 5;
/** Undo after an Add or a Remove stays offered this long. */
export const UNDO_MS = 10 * 60_000;
const KEEP_DAYS = 60;

export interface TileSeen { since: number; press?: number }
export interface DwLedger {
  /** Proposal id → hidden until (ms). */
  notNow: Record<string, number>;
  /** Proposal id → times "Not now" was pressed. */
  dismissed: Record<string, number>;
  /** Instance id → when this tally first saw it and when it was last pressed. */
  tiles: Record<string, TileSeen>;
  /** Local days ("2026-12-09") the Dashboard was on screen, oldest first. */
  days: string[];
}
export const emptyLedger = (): DwLedger => ({ notNow: {}, dismissed: {}, tiles: {}, days: [] });

export type Proposal =
  | { kind: "add"; id: string; app: string; widget: string; decl: WidgetDecl; because: string; evidence: string[]; signals: DashWriteSignal[] }
  | { kind: "remove"; id: string; inst: string; title: string; because: string; evidence: string[] };

// ---------------------------------------------------------------- reading what came in

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined);

/** The shell's hints, leniently: anything malformed is dropped; words are cleaned and cut. */
export function parseHints(v: unknown): DashWriteHint[] {
  if (!Array.isArray(v)) return [];
  const out: DashWriteHint[] = [];
  for (const h of v) {
    if (!isObj(h)) continue;
    const app = str(h.app, 200), appName = str(h.appName, 120), because = cleanReason(h.because);
    if (!app || !appName || !because) continue;
    const evidence = (Array.isArray(h.evidence) ? h.evidence : []).map(cleanReason).filter(Boolean).slice(0, DASHWRITE_LIMITS.evidence);
    const signals = (Array.isArray(h.signals) ? h.signals : []).filter((s): s is DashWriteSignal => (DASHWRITE_SIGNALS as readonly unknown[]).includes(s));
    out.push({ app, appName, because, evidence, signals, score: typeof h.score === "number" && Number.isFinite(h.score) ? h.score : 0 });
    if (out.length >= DASHWRITE_LIMITS.hints) break;
  }
  return out;
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
function nums(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (isObj(v)) for (const [k, n] of Object.entries(v)) { const x = num(n); if (x !== undefined && k.length <= 400 && Object.keys(out).length < 300) out[k] = x; }
  return out;
}

/** What was saved, leniently: anything unreadable is an empty ledger. */
export function parseLedger(v: unknown): DwLedger {
  if (!isObj(v)) return emptyLedger();
  const tiles: Record<string, TileSeen> = {};
  if (isObj(v.tiles)) for (const [k, t] of Object.entries(v.tiles)) {
    if (!isObj(t) || num(t.since) === undefined || Object.keys(tiles).length >= MAX_ITEMS * 2) continue;
    tiles[k] = { since: t.since as number, ...(num(t.press) !== undefined ? { press: t.press as number } : {}) };
  }
  const days = Array.isArray(v.days) ? v.days.filter((d): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(-KEEP_DAYS) : [];
  return { notNow: nums(v.notNow), dismissed: nums(v.dismissed), tiles, days };
}

// ---------------------------------------------------------------- the tally

export const dayOf = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/** The Dashboard was on screen today. */
export function noteDay(l: DwLedger, now: number): DwLedger {
  const d = dayOf(now);
  return l.days.at(-1) === d || l.days.includes(d) ? l : { ...l, days: [...l.days, d].slice(-KEEP_DAYS) };
}

/** The person pressed something in a tile. */
export function notePress(l: DwLedger, inst: string, now: number): DwLedger {
  const t = l.tiles[inst];
  return { ...l, tiles: { ...l.tiles, [inst]: { since: t?.since ?? now, press: now } } };
}

/** New tiles start their count now; tiles gone from the Dashboard are forgotten. Same ledger when nothing changed. */
export function syncTiles(l: DwLedger, doc: Doc | null, now: number): DwLedger {
  if (!doc) return l;
  const ids = new Set(doc.items.map((i) => i.id));
  let changed = false;
  const tiles: Record<string, TileSeen> = {};
  for (const [k, t] of Object.entries(l.tiles)) { if (ids.has(k)) tiles[k] = t; else changed = true; }
  for (const id of ids) if (!tiles[id]) { tiles[id] = { since: now }; changed = true; }
  return changed ? { ...l, tiles } : l;
}

/** "Not now": hidden for two weeks; the second time, for good. Notes older than the hiding are dropped. */
export function notNow(l: DwLedger, id: string, now: number): DwLedger {
  const notNowMap: Record<string, number> = {};
  for (const [k, until] of Object.entries(l.notNow)) if (until > now) notNowMap[k] = until;
  notNowMap[id] = now + NOT_NOW_DAYS * DAY;
  return { ...l, notNow: notNowMap, dismissed: { ...l.dismissed, [id]: (l.dismissed[id] ?? 0) + 1 } };
}

/** "Forget what it noticed": the tally goes; the person's own answers (Not now) stay. */
export const forget = (l: DwLedger): DwLedger => ({ ...l, tiles: {}, days: [] });

// ---------------------------------------------------------------- proposals

const hidden = (l: DwLedger, id: string, now: number) => (l.notNow[id] ?? 0) > now || (l.dismissed[id] ?? 0) >= DISMISSALS_TO_DROP;
export const addId = (app: string, widget: string) => `add:${app}/${widget}`;
export const removeId = (inst: string) => `remove:${inst}`;

const shortDate = (t: number) => new Date(t).toLocaleDateString([], { month: "short", day: "numeric" });

export interface ProposeInput {
  hints: readonly DashWriteHint[];
  doc: Doc | null;
  decls: readonly WidgetDecl[];
  ledger: DwLedger;
  now: number;
  /** `app/widget` of the Suggested shelf's cards: not proposed twice. */
  shelf?: ReadonlySet<string>;
  /** The title the person sees on a tile. */
  titleOf: (inst: Instance) => string;
  /** The organisation fixed this dashboard: nothing is proposed. */
  fixed?: boolean;
}

/** The widget of a hinted app to propose: one that lists the Dashboard (or lists nothing), not on it, not hidden. */
function widgetFor(h: DashWriteHint, i: ProposeInput, have: Set<string>): WidgetDecl | undefined {
  return i.decls.find((d) => d.appId === h.app && !d.library && (!d.placements || d.placements.includes("dashboard"))
    && !have.has(`${d.appId}/${d.id}`) && !i.shelf?.has(`${d.appId}/${d.id}`) && !hidden(i.ledger, addId(d.appId, d.id), i.now));
}

/** The tile to offer for removal, if one has gone unpressed long enough while the Dashboard was in use. */
function staleTile(i: ProposeInput): Proposal | null {
  const doc = i.doc;
  if (!doc) return null;
  const from = i.now - IDLE_DAYS * DAY;
  let best: { inst: Instance; last: number; seen: number; since: number; press?: number } | null = null;
  for (const inst of doc.items) {
    if (inst.ref.t === "builtin") continue;
    const t = i.ledger.tiles[inst.id];
    if (!t || t.since > from || (t.press !== undefined && t.press > from)) continue;
    const last = t.press ?? t.since;
    const fromDay = dayOf(Math.max(last, from));
    const seen = i.ledger.days.filter((d) => d >= fromDay).length;
    if (seen < SEEN_DAYS || hidden(i.ledger, removeId(inst.id), i.now)) continue;
    if (!best || last < best.last) best = { inst, last, seen, since: t.since, press: t.press };
  }
  if (!best) return null;
  const weeks = Math.max(3, Math.floor((i.now - best.last) / (7 * DAY)));
  const title = i.titleOf(best.inst);
  return {
    kind: "remove", id: removeId(best.inst.id), inst: best.inst.id, title,
    because: cleanReason(`Not pressed in ${weeks} weeks, on ${best.seen} days you had the Dashboard open`),
    evidence: [
      best.press !== undefined ? `Last pressed ${shortDate(best.press)}` : `Not pressed since Mini started counting on ${shortDate(best.since)}`,
      `The Dashboard was on screen on ${best.seen} days since ${shortDate(Math.max(best.last, from))}`,
      "Pressing anything in a widget counts; only the day is kept, on this device",
    ],
  };
}

/** What to show now: up to two widgets to add, then at most one to remove. Nothing on a dashboard the organisation fixed. */
export function propose(i: ProposeInput): Proposal[] {
  if (!i.doc || i.fixed) return [];
  const out: Proposal[] = [];
  const have = new Set(i.doc.items.flatMap((x) => (x.ref.t === "app" ? [`${x.ref.app}/${x.ref.widget}`] : [])));
  if (i.doc.items.length < MAX_ITEMS) {
    for (const h of [...i.hints].sort((a, b) => b.score - a.score)) {
      const d = widgetFor(h, i, have);
      if (!d) continue;
      out.push({ kind: "add", id: addId(d.appId, d.id), app: d.appId, widget: d.id, decl: d, because: h.because, evidence: h.evidence, signals: h.signals });
      have.add(`${d.appId}/${d.id}`);
      if (out.length >= MAX_ADDS) break;
    }
  }
  const r = staleTile(i);
  if (r) out.push(r);
  return out;
}
