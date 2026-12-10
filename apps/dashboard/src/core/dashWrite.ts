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
//
// Toggle what you did this week: every line a proposal rests on (an open, a room entry, an event, a day the Dashboard was on
// screen) is a switch. A line switched off stops counting: the proposal is worked out again from the lines left on (`rework`,
// `staleTile`), and when none is left it is withdrawn. Which lines are off is kept per line in the same tally (`off`), on this
// device, until "Count everything again" (or Forget, since a line names a moment).
import { DASHWRITE_LIMITS, DASHWRITE_SIGNALS, cleanReason, type DashWriteHint, type DashWriteLine, type DashWritePart, type DashWriteSignal } from "@mini/types";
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
/** Switched-off lines kept at most. */
const MAX_OFF = 300;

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
  /** Line id → when the person switched it off. Absent in a tally saved before lines could be switched off. */
  off?: Record<string, number>;
}
export const emptyLedger = (): DwLedger => ({ notNow: {}, dismissed: {}, tiles: {}, days: [], off: {} });

/** A line a proposal rests on, as a switch: on while it counts. */
export interface ShownLine { id: string; text: string; on: boolean }

export type Proposal =
  | { kind: "add"; id: string; app: string; widget: string; decl: WidgetDecl; because: string; evidence: string[]; signals: DashWriteSignal[]; lines: ShownLine[] }
  | { kind: "remove"; id: string; inst: string; title: string; because: string; evidence: string[]; lines: ShownLine[] };

// ---------------------------------------------------------------- reading what came in

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined);

/** A hint's parts, leniently: a part with no usable line is dropped; lines past `DASHWRITE_LIMITS.evidence` in all, or with an id seen before, too. */
function parseParts(v: unknown): DashWritePart[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: DashWritePart[] = [];
  const seen = new Set<string>();
  let budget: number = DASHWRITE_LIMITS.evidence;
  for (const p of v) {
    if (!isObj(p) || !(DASHWRITE_SIGNALS as readonly unknown[]).includes(p.signal) || out.length >= DASHWRITE_SIGNALS.length) continue;
    const because = cleanReason(p.because);
    const partial = isObj(p.partial) ? { one: cleanReason(p.partial.one), many: cleanReason(p.partial.many) } : null;
    if (!because || !partial?.one || !partial.many) continue;
    const lines: DashWriteLine[] = [];
    for (const l of Array.isArray(p.lines) ? p.lines : []) {
      if (budget - lines.length <= 0) break;
      const id = isObj(l) ? str(l.id, DASHWRITE_LIMITS.lineId) : undefined, text = isObj(l) ? cleanReason(l.text) : "";
      if (!id || !text || seen.has(id)) continue;
      seen.add(id);
      lines.push({ id, text });
    }
    if (!lines.length) continue;
    budget -= lines.length;
    out.push({ signal: p.signal as DashWriteSignal, because, partial, score: num(p.score) ?? 0, lines });
  }
  return out;
}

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
    const parts = parseParts(h.parts);
    out.push({ app, appName, because, evidence, signals, score: typeof h.score === "number" && Number.isFinite(h.score) ? h.score : 0, ...(parts?.length ? { parts } : {}) });
    if (out.length >= DASHWRITE_LIMITS.hints) break;
  }
  return out;
}

function nums(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (isObj(v)) for (const [k, n] of Object.entries(v)) { const x = num(n); if (x !== undefined && k.length <= 400 && Object.keys(out).length < MAX_OFF) out[k] = x; }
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
  return { notNow: nums(v.notNow), dismissed: nums(v.dismissed), tiles, days, off: nums(v.off) };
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

/**
 * "Forget what it noticed": the tally goes; the person's own answers (Not now) stay. Switched-off lines go too: each one names a
 * moment (an open, a day the Dashboard was on screen), and those are what Forget is for.
 */
export const forget = (l: DwLedger): DwLedger => ({ ...l, tiles: {}, days: [], off: {} });

// ---------------------------------------------------------------- toggle what you did this week

/** A day the Dashboard was on screen, as a line: the same line for every tile. */
export const dayLineId = (day: string) => `day:${day}`;
const isOff = (l: DwLedger, id: string) => l.off?.[id] !== undefined;

/** Switch lines on or off. Notes older than the tally keeps anything are dropped. Same ledger when nothing changed. */
export function setLines(l: DwLedger, ids: readonly string[], on: boolean, now: number): DwLedger {
  const off: Record<string, number> = {};
  for (const [k, t] of Object.entries(l.off ?? {})) if (t > now - KEEP_DAYS * DAY) off[k] = t;
  let changed = Object.keys(off).length !== Object.keys(l.off ?? {}).length;
  for (const id of ids) {
    if (on && id in off) { delete off[id]; changed = true; }
    else if (!on && !(id in off)) { off[id] = now; changed = true; }
  }
  if (!changed) return l;
  // At most as many as the tally reads back (`nums`), the newest kept.
  const kept = Object.entries(off).sort((a, b) => b[1] - a[1]).slice(0, MAX_OFF);
  return { ...l, off: Object.fromEntries(kept) };
}

/** "Count everything again": every line counts once more (or only `ids`). */
export function countAgain(l: DwLedger, ids?: readonly string[]): DwLedger {
  if (!l.off || !Object.keys(l.off).length) return l;
  if (!ids) return { ...l, off: {} };
  const off = { ...l.off };
  for (const id of ids) delete off[id];
  return { ...l, off };
}

const fill = (t: string, n: number) => t.replaceAll("{n}", String(n));

/**
 * A hint worked out again from the lines still on. Each rule stands while one of its lines is on; its strength is cut to the
 * share of its lines still on, and its because line says how many still count. The strongest rule left gives the because
 * line. No line on, nothing stands: the hint is withdrawn (`null`). A hint with nothing switched off (or no parts, from an older
 * shell) comes back as it was.
 */
export function rework(h: DashWriteHint, l: DwLedger): DashWriteHint | null {
  if (!h.parts?.length || !h.parts.some((p) => p.lines.some((x) => isOff(l, x.id)))) return h;
  const standing = h.parts.flatMap((p) => {
    const on = p.lines.filter((x) => !isOff(l, x.id));
    if (!on.length) return [];
    const all = on.length === p.lines.length;
    return [{ p, on, score: (p.score * on.length) / p.lines.length, because: all ? p.because : fill(on.length === 1 ? p.partial.one : p.partial.many, on.length) }];
  }).sort((a, b) => b.score - a.score);
  const top = standing[0];
  if (!top) return null;
  return {
    ...h,
    because: cleanReason(top.because) || h.because,
    evidence: standing.flatMap((s) => s.on.map((x) => x.text)),
    signals: standing.map((s) => s.p.signal),
    score: standing.reduce((n, s) => n + s.score, 0),
  };
}

/** Every line of a hint as a switch, in the shell's order. */
const linesOf = (h: DashWriteHint, l: DwLedger): ShownLine[] => (h.parts ?? []).flatMap((p) => p.lines.map((x) => ({ id: x.id, text: x.text, on: !isOff(l, x.id) })));

// ---------------------------------------------------------------- proposals

const hidden = (l: DwLedger, id: string, now: number) => (l.notNow[id] ?? 0) > now || (l.dismissed[id] ?? 0) >= DISMISSALS_TO_DROP;
export const addId = (app: string, widget: string) => `add:${app}/${widget}`;
export const removeId = (inst: string) => `remove:${inst}`;

const shortDate = (t: number) => new Date(t).toLocaleDateString([], { month: "short", day: "numeric" });
const dayDate = (d: string) => { const [y, m, dd] = d.split("-").map(Number); return new Date(y ?? 1970, (m ?? 1) - 1, dd ?? 1, 12).getTime(); };
const dayLine = (d: string) => `Dashboard open ${new Date(dayDate(d)).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}`;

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
    // Only the days still switched on count.
    const seen = i.ledger.days.filter((d) => d >= fromDay && !isOff(i.ledger, dayLineId(d))).length;
    if (seen < SEEN_DAYS || hidden(i.ledger, removeId(inst.id), i.now)) continue;
    if (!best || last < best.last) best = { inst, last, seen, since: t.since, press: t.press };
  }
  if (!best) return null;
  const weeks = Math.max(3, Math.floor((i.now - best.last) / (7 * DAY)));
  const title = i.titleOf(best.inst);
  const fromDay = dayOf(Math.max(best.last, from));
  const lines = i.ledger.days.filter((d) => d >= fromDay).reverse().map((d) => ({ id: dayLineId(d), text: dayLine(d), on: !isOff(i.ledger, dayLineId(d)) }));
  return {
    kind: "remove", id: removeId(best.inst.id), inst: best.inst.id, title,
    because: cleanReason(`Not pressed in ${weeks} weeks, on ${best.seen} days you had the Dashboard open`),
    evidence: [
      best.press !== undefined ? `Last pressed ${shortDate(best.press)}` : `Not pressed since Mini started counting on ${shortDate(best.since)}`,
      `The Dashboard was on screen on ${best.seen} days since ${shortDate(Math.max(best.last, from))}`,
      "Pressing anything in a widget counts; only the day is kept, on this device",
    ],
    lines,
  };
}

/** What to show now: up to two widgets to add, then at most one to remove. Nothing on a dashboard the organisation fixed. */
export function propose(i: ProposeInput): Proposal[] {
  if (!i.doc || i.fixed) return [];
  const out: Proposal[] = [];
  const have = new Set(i.doc.items.flatMap((x) => (x.ref.t === "app" ? [`${x.ref.app}/${x.ref.widget}`] : [])));
  if (i.doc.items.length < MAX_ITEMS) {
    const hints = i.hints.flatMap((h) => { const r = rework(h, i.ledger); return r ? [{ h, r }] : []; });
    for (const { h, r } of hints.sort((a, b) => b.r.score - a.r.score)) {
      const d = widgetFor(r, i, have);
      if (!d) continue;
      out.push({ kind: "add", id: addId(d.appId, d.id), app: d.appId, widget: d.id, decl: d, because: r.because, evidence: r.evidence, signals: r.signals, lines: linesOf(h, i.ledger) });
      have.add(`${d.appId}/${d.id}`);
      if (out.length >= MAX_ADDS) break;
    }
  }
  const r = staleTile(i);
  if (r) out.push(r);
  return out;
}

/**
 * How many proposals the switched-off lines set aside: shown with every line on, gone with the lines as they are. The row says
 * so, with "Count everything again", so a suggestion withdrawn this way can always be brought back.
 */
export function setAside(i: ProposeInput): number {
  if (!i.ledger.off || !Object.keys(i.ledger.off).length) return 0;
  const now = new Set(propose(i).map((p) => p.id));
  return propose({ ...i, ledger: { ...i.ledger, off: {} } }).filter((p) => !now.has(p.id)).length;
}
