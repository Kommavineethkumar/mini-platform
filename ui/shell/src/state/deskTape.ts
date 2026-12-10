// Desk Tape (labs.tape; docs/design/mini-vision/shell.html#rewind-desk and sidebar.html#tape): the moments of the desk on a
// timeline, so Rewind the desk can scrub back through them and Tape can show them as a film. Pure: the store
// (state/deskTapeStore.ts) keeps the record in a signal and localStorage and passes it through these.
//
// A moment is structure, never pixels (PRODUCT.md decision 7, CRITIQUE.md §5 "Time travel"): how the columns were split,
// which app and view stood in each column and the dock, and each pane's address (scheme, host and path only). The shell
// does not know how far down a page was or what was selected, so neither is on the tape. It builds on Half-remembered's
// layout record (state/layoutRecall.ts): the same capture, the same privacy rules for params, the same restore path.
//
// Retention: 30 days, at most 600 moments, oldest first. Redaction: a private pane is a blank (its column, nothing else);
// while Mini is locked or Presenting every pane is a blank and the room and workspace names are left off; an address
// keeps no sign-in, query or fragment; "Forget this hour" and "Forget today" drop every moment that stood in that time.
import { columnSlots, dockOf, type Mode, type ShellLayout, type ViewItem } from "./layout";
import {
  captureRecall, isPrivateView, parseRecallView, recallSig, recallWhen,
  type RecallDock, type RecallEntry, type RecallParams, type RecallPane, type RecallWhere,
} from "./layoutRecall";
import { normalizeWeights, type SavedLayout } from "./savedLayouts";

/** A desk has to stand this long before it is a moment, so a drag or a quick swap leaves nothing. */
export const TAPE_DWELL_MS = 5_000;
/** Moments older than this (counted from when they were last on screen) are dropped. */
export const TAPE_DAYS = 30;
/** The most moments kept; the oldest go first. */
export const TAPE_MAX = 600;
/** The same moment seen again within this gap extends the newest one instead of adding one. */
export const TAPE_MERGE_GAP_MS = 30 * 60_000;
/** How far back Rewind the desk scrubs (the design's "a day of arrangements"). */
export const REWIND_SPAN_MS = 24 * 3_600_000;
export const TAPE_KEY = "mini.deskTape.v1";
const DAY = 86_400_000;
const HOUR = 3_600_000;
const MAX_ADDRESS = 300;

/** What a pane adds to Half-remembered's view: its address, or that it was left blank. */
export interface TapeExtra { address?: string; blank?: true }
export type TapePane = RecallPane & TapeExtra;
export type TapeDock = RecallDock & TapeExtra;
export interface TapeMoment extends Omit<RecallEntry, "panes" | "dock"> { panes: TapePane[]; dock?: TapeDock }
export interface TapeRecord { readonly moments: readonly TapeMoment[] }
export const emptyTape: TapeRecord = { moments: [] };

// ------------------------------------------------------------------ redaction

/**
 * The address a moment keeps: scheme, host and path of a web page. No sign-in (user:pass@), no query and no fragment,
 * since those carry searches, tokens and positions in what was read. Anything that is not http or https keeps nothing.
 */
export function tapeAddress(url: unknown): string | undefined {
  if (typeof url !== "string" || !url || url.length > 4096) return undefined;
  let u: URL;
  try { u = new URL(url); } catch { return undefined; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
  const out = `${u.protocol}//${u.host}${u.pathname === "/" ? "" : u.pathname}`;
  return out.length <= MAX_ADDRESS ? out : out.slice(0, MAX_ADDRESS);
}

/** "github.com/mini/pull/12": an address as a frame shows it. */
export const addressLabel = (a: string): string => a.replace(/^https?:\/\//, "").replace(/^www\./, "");

/**
 * Params as the tape keeps them: Half-remembered's rules, and any string in them cut like an address. A value with a scheme
 * is cut by `tapeAddress` (and dropped when it is not a web page); one without ("www.x.com/a?token=1", "/p?x=1") loses
 * everything from its first "?" or "#", so a query or fragment never reaches the tape by way of a param.
 */
function tapeParams(p: RecallParams | undefined): RecallParams | undefined {
  if (!p) return undefined;
  const out: RecallParams = {};
  for (const [k, v] of Object.entries(p)) {
    if (typeof v === "string" && /^[a-z][a-z0-9+.-]*:/i.test(v)) { const a = tapeAddress(v); if (a) out[k] = a; continue; }
    if (typeof v === "string") { const cut = v.replace(/[?#].*$/s, ""); if (cut) out[k] = cut; continue; }
    out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

const BLANK = { appId: "", viewId: "", app: "", blank: true as const };

// ------------------------------------------------------------------ capturing

/** What the shell knows of a pane beyond its view: the address it shows, and whether it is private. */
export interface PaneFacts { address?: string; private?: boolean }

/** What makes two moments the same: Half-remembered's layout signature, plus each pane's address and blanks. */
export function tapeSig(m: Pick<TapeMoment, "mode" | "weights" | "panes" | "dock" | "workspace" | "room">): string {
  const extra = [...m.panes.map((p) => `${p.col}=${p.blank ? "-" : p.address ?? ""}`), m.dock ? `d=${m.dock.blank ? "-" : m.dock.address ?? ""}` : ""].join(",");
  return `${recallSig({ ...m, panes: m.panes as RecallPane[], dock: m.dock as RecallDock | undefined })}|${extra}`;
}

/**
 * The moment a desk makes, or null when there is nothing on it (no column and no docked view). `facts` gives each pane's
 * address and privacy (from the sidebar rows the apps publish); `blankAll` is true while Mini is locked or Presenting.
 */
export function captureMoment(l: ShellLayout, o: { maxCols: Mode; now: number; where: RecallWhere; name: (i: ViewItem) => string; id: string; facts: (i: ViewItem) => PaneFacts; blankAll?: boolean }): TapeMoment | null {
  const where: RecallWhere = o.blankAll ? { workspace: o.where.workspace } : o.where;
  const base = captureRecall(l, { maxCols: o.maxCols, now: o.now, where, name: o.name, id: o.id });
  if (!base) return null;
  const slots = columnSlots(l, base.mode);
  const extra = (item: ViewItem | null | undefined): TapeExtra | null => {
    if (o.blankAll || !item || isPrivateView(item)) return null;
    const f = o.facts(item);
    if (f.private) return null;
    const address = tapeAddress(f.address);
    return address ? { address } : {};
  };
  const panes: TapePane[] = base.panes.map((p) => {
    const x = extra(slots[p.col]);
    if (!x) return { col: p.col, ...BLANK };
    const params = tapeParams(p.params);
    const { params: _drop, ...rest } = p;
    return { ...rest, ...(params ? { params } : {}), ...x };
  });
  let dock: TapeDock | undefined;
  if (base.dock) {
    const x = extra(dockOf(l));
    if (!x) dock = { size: base.dock.size, span: base.dock.span, ...BLANK };
    else {
      const params = tapeParams(base.dock.params);
      const { params: _drop, ...rest } = base.dock;
      dock = { ...rest, ...(params ? { params } : {}), ...x };
    }
  }
  const { sig: _s, panes: _p, dock: _d, ...head } = base;
  const m = { ...head, panes, ...(dock ? { dock } : {}) };
  return { ...m, sig: tapeSig(m) };
}

// ------------------------------------------------------------------ keeping

/** Drop moments past the 30 days (counted from when they were last seen) and anything over the cap. Oldest first. */
export function pruneTape(t: TapeRecord, now: number): TapeRecord {
  const cutoff = now - TAPE_DAYS * DAY;
  const kept = t.moments.filter((m) => m.until >= cutoff);
  const capped = kept.length > TAPE_MAX ? kept.slice(-TAPE_MAX) : kept;
  return capped.length === t.moments.length ? t : { moments: capped };
}

/**
 * Note that `m` is on screen now. The same moment as the newest, seen again within `TAPE_MERGE_GAP_MS`, extends it (its
 * time and latest params) instead of adding one; anything else is a new moment. Then prunes.
 */
export function noteMoment(t: TapeRecord, m: TapeMoment, now: number): TapeRecord {
  const last = t.moments[t.moments.length - 1];
  if (last && last.sig === m.sig && now - last.until <= TAPE_MERGE_GAP_MS) {
    const merged: TapeMoment = { ...m, id: last.id, at: last.at, until: Math.max(last.until, now) };
    return pruneTape({ moments: [...t.moments.slice(0, -1), merged] }, now);
  }
  return pruneTape({ moments: [...t.moments, { ...m, until: Math.max(m.until, now) }] }, now);
}

/** Extend the newest moment to `now` when it is still the one with signature `sig` (it has just left the screen). */
export function touchMoment(t: TapeRecord, sig: string, now: number): TapeRecord {
  const last = t.moments[t.moments.length - 1];
  if (!last || last.sig !== sig || now <= last.until) return t;
  return { moments: [...t.moments.slice(0, -1), { ...last, until: now }] };
}

/** Forget every moment that stood on screen at any time in [from, to). */
export function forgetBetween(t: TapeRecord, from: number, to: number): TapeRecord {
  const kept = t.moments.filter((m) => !(m.at < to && m.until >= from));
  return kept.length === t.moments.length ? t : { moments: kept };
}

export const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** The span "Forget this hour" (the last 60 minutes) and "Forget today" (since midnight) clear. */
export function forgetSpan(kind: "hour" | "today", now: number): [number, number] {
  return [kind === "hour" ? now - HOUR : startOfDay(now), now + 1];
}

const SAFE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const str = (v: unknown, max = 200) => (typeof v === "string" && v.length <= max ? v : undefined);
function parseExtra<T extends RecallPane | RecallDock>(v: T, raw: Record<string, unknown>): T & TapeExtra {
  const params = tapeParams(v.params);
  const { params: _p, ...rest } = v;
  const address = tapeAddress(raw.address);
  return { ...(rest as T), ...(params ? { params } : {}), ...(address ? { address } : {}) };
}
/** Read a stored tape defensively: anything malformed is dropped, the rest re-checked (privacy rules included). */
export function parseTape(raw: unknown): TapeRecord {
  const list = raw && typeof raw === "object" && Array.isArray((raw as { moments?: unknown }).moments) ? (raw as { moments: unknown[] }).moments : [];
  const out: TapeMoment[] = [];
  for (const x of list) {
    if (!x || typeof x !== "object") continue;
    const o = x as Record<string, unknown>;
    const id = str(o.id, 64), at = o.at, until = o.until, mode = o.mode;
    if (!id || typeof at !== "number" || typeof until !== "number" || !Number.isFinite(at) || !(mode === 1 || mode === 2 || mode === 3)) continue;
    const weights = Array.isArray(o.weights) && o.weights.length === mode && o.weights.every((w) => typeof w === "number" && w > 0) ? (o.weights as number[]) : normalizeWeights(Array.from({ length: mode }, () => 1));
    const panes: TapePane[] = (Array.isArray(o.panes) ? o.panes : []).flatMap((p) => {
      const r = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
      const col = r.col;
      if (typeof col !== "number" || !Number.isInteger(col) || col < 0 || col >= mode) return [];
      if (r.blank === true) return [{ col, ...BLANK }];
      const v = parseRecallView(r);
      return v ? [parseExtra({ col, ...v }, r)] : [];
    });
    const d = (o.dock && typeof o.dock === "object" ? o.dock : null) as Record<string, unknown> | null;
    let dock: TapeDock | undefined;
    if (d) {
      const size = typeof d.size === "number" && d.size > 0 ? d.size : 220, span = d.span === "all" ? "all" as const : "first" as const;
      if (d.blank === true) dock = { size, span, ...BLANK };
      else { const v = parseRecallView(d); if (v) dock = parseExtra({ ...v, size, span }, d); }
    }
    if (!panes.length && !dock) continue;
    if (panes.some((p) => !p.blank && !SAFE.test(p.appId))) continue;
    const m = {
      id, at, until: Math.max(at, until), workspace: str(o.workspace, 128) ?? "",
      ...(str(o.workspaceName) ? { workspaceName: str(o.workspaceName)! } : {}),
      ...(str(o.room) ? { room: str(o.room)! } : {}),
      mode, weights, panes, ...(dock ? { dock } : {}),
    } as Omit<TapeMoment, "sig">;
    out.push({ ...m, sig: tapeSig(m) });
  }
  out.sort((a, b) => a.at - b.at);
  return { moments: out };
}

// ------------------------------------------------------------------ restoring

/** The moment as a bundle the saved-layout code can apply (`savedLayoutFor`): blanks stay empty, so nothing private returns. */
export function momentToSaved(m: TapeMoment): SavedLayout {
  const open = m.panes.filter((p) => !p.blank);
  return {
    id: m.id, name: "Desk from the tape", kind: "bundle", pinned: false, mode: m.mode, weights: [...m.weights],
    panes: open.map((p) => ({ col: p.col, appId: p.appId, viewId: p.viewId, size: m.weights[p.col], ...(p.params ? { params: { ...p.params } } : {}) })),
    ...(m.dock && !m.dock.blank ? { dock: { size: m.dock.size, span: m.dock.span, appId: m.dock.appId, viewId: m.dock.viewId, ...(m.dock.params ? { params: { ...m.dock.params } } : {}) } } : {}),
    createdAt: m.at, updatedAt: m.until,
  };
}

/** Can anything of the moment be put back (it has a pane or dock that is not a blank)? */
export const restorable = (m: TapeMoment) => m.panes.some((p) => !p.blank) || (!!m.dock && !m.dock.blank);

// ------------------------------------------------------------------ describing

type AppName = (appId: string, recorded: string) => string;
const ownName: AppName = (_a, r) => r;

/** "Browser" or "A private pane" for one pane. */
export const paneName = (p: TapeExtra & { appId: string; app: string }, appName: AppName = ownName): string =>
  p.blank ? "A private pane" : appName(p.appId, p.app) || p.appId;

/** "Browser at github.com/mini, Notes": the moment in words, columns left to right then the dock (for frames and screen readers). */
export function momentWords(m: TapeMoment, appName: AppName = ownName): string {
  const one = (p: TapePane | TapeDock) => (p.blank ? "a private pane" : `${paneName(p, appName)}${p.address ? ` at ${addressLabel(p.address)}` : ""}`);
  const cols = [...m.panes].sort((a, b) => a.col - b.col).map(one);
  const all = [...cols, ...(m.dock ? [`${one(m.dock)} in the dock`] : [])];
  const s = all.join(", ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "Browser, Notes": the apps only, short enough for a scrubber's label. */
export function momentApps(m: TapeMoment, appName: AppName = ownName): string {
  return [...[...m.panes].sort((a, b) => a.col - b.col), ...(m.dock ? [m.dock] : [])].map((p) => paneName(p, appName)).join(", ");
}

export { recallWhen as momentWhen };

/** One step of the Rewind the desk scrubber (the kit's RewindScrubber item). */
export interface RewindStep { id: string; label: string; ts: number; summary?: string }
export const NOW_STEP = "now";

/**
 * The scrubber's steps: the moments of the last day, oldest first, and the desk on screen now as the newest step. The
 * newest moment is left out when it is the desk on screen now (`currentSig`), so "Now" is not listed twice.
 */
export function rewindSteps(t: TapeRecord, now: number, o: { currentSig?: string | null; appName?: AppName } = {}): RewindStep[] {
  const since = now - REWIND_SPAN_MS;
  const list = t.moments.filter((m) => m.until >= since && m.at <= now);
  const last = list[list.length - 1];
  const past = last && o.currentSig && last.sig === o.currentSig ? list.slice(0, -1) : list;
  return [
    ...past.map((m) => ({ id: m.id, label: momentApps(m, o.appName), ts: m.at, summary: momentWords(m, o.appName) })),
    { id: NOW_STEP, label: "The desk now", ts: now },
  ];
}

/** The step the scrubber opens on: the last moment before now, so one press of Put back undoes the latest change. */
export function rewindStart(steps: readonly RewindStep[]): string {
  return steps.length > 1 ? steps[steps.length - 2]!.id : NOW_STEP;
}

// ------------------------------------------------------------------ the time ribbon

export interface RibbonMark { id: string; at: number; /** 0 to 1 along the ribbon. */ pos: number }
export interface Ribbon { from: number; to: number; hours: number[]; marks: RibbonMark[] }

/**
 * Today on the time ribbon: from the hour of the first moment today (or the hour before now when there is none) to the
 * end of this hour, a tick on each hour and a mark where each of today's moments starts.
 */
export function ribbonToday(t: TapeRecord, now: number): Ribbon {
  const day = startOfDay(now);
  const today = t.moments.filter((m) => m.until >= day && m.at <= now);
  const hourOf = (x: number) => { const d = new Date(x); d.setMinutes(0, 0, 0); return d.getTime(); };
  const first = today.length ? Math.max(day, hourOf(today[0]!.at)) : Math.max(day, hourOf(now) - HOUR);
  const to = hourOf(now) + HOUR;
  const from = Math.min(first, to - HOUR);
  const span = to - from;
  const hours: number[] = [];
  for (let h = from; h <= to; h += HOUR) hours.push(h);
  const marks = today.map((m) => ({ id: m.id, at: m.at, pos: Math.max(0, Math.min(1, (Math.max(m.at, from) - from) / span)) }));
  return { from, to, hours, marks };
}
