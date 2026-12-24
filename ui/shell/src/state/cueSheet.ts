// Cue sheet (labs.cuesheet; apps.html#cue-sheet), the pure model. A meeting is a run of cues, and each cue is an
// arrangement: which panes (a bundle captured from the desk, the same kind of saved layout a Room keeps), which app objects
// (a Team board card, a Canvas sticky, Check-ins, a note) and what the Agent is told for that cue (its brief). Next cue and
// Previous cue arrange the desk; every cue reached is kept as a stop, a copy of the desk, objects and brief as they were
// then, so a scrub can show an earlier cue without moving the live desk. Minutes are a plain list written per cue; a line
// may point at the card, sticky or note it came from. Lines the Agent drafts wait apart, as drafts, until the person
// keeps, edits or drops each one.
//
// Kept on this device per Room (`localStorage["mini.cuesheet.v1." + workspace]`, keyed by room id). Nothing here reads the
// network, runs the Agent or sends anything: state/cueSheetStore.ts does the pressing, and only on a press.
import type { ViewItem } from "./layout";
import { parseSavedLayout, type SavedLayout } from "./savedLayouts";

export const CUESHEET_KEY = "mini.cuesheet.v1";
export const bookKey = (ws: string) => `${CUESHEET_KEY}.${ws || "default"}`;

export const TEAMBOARD_APP = "dev.mini.teamboard";
export const CANVAS_APP = "dev.mini.canvas";
export const CHECKIN_APP = "dev.mini.checkin";
export const NOTES_APP = "dev.mini.notes";

export const MAX_CUES = 24;
export const MAX_OBJECTS = 8;
export const MAX_MINUTES = 200;
export const MAX_DRAFTS = 8;
export const MAX_STOPS = 60;
export const MAX_SHEETS = 60;
export const MAX_TITLE = 80;
export const MAX_BRIEF = 1000;
export const MAX_LINE = 400;
export const MAX_LABEL = 120;

/** What a cue can point at, and what a minute can come from. */
export type ObjectKind = "card" | "sticky" | "note" | "checkins";
export interface CueObject {
  kind: ObjectKind;
  app: string;
  /** The card's, sticky's or note's id in its app; "" for Check-ins, which has no deep link to one check-in. */
  ref: string;
  label: string;
}
export interface Cue {
  id: string;
  title: string;
  /** Always a bundle: captured from the desk with `captureLayout`, set with `bundleLayout`. */
  desk: SavedLayout;
  objects: CueObject[];
  /** What the Agent is told for this cue. Handed to it only when the person presses, as a draft in its message box. */
  brief: string;
}
export interface Minute {
  id: string;
  /** The cue it was written under. */
  cue: string;
  text: string;
  source?: CueObject;
  at: number;
  /** Kept from a line the Agent drafted (the person pressed Keep). */
  agent?: true;
}
/** A cue as it was when it was reached: what the scrub shows. */
export interface Stop { cue: string; title: string; desk: SavedLayout; objects: CueObject[]; brief: string; at: number }
export interface Sheet {
  title: string;
  cues: Cue[];
  /** The live cue's index, or null when the meeting is not running. */
  live: number | null;
  /** Every cue reached since the meeting started, oldest first. */
  stops: Stop[];
  minutes: Minute[];
  /** Lines the Agent drafted, waiting for Keep, Edit or Drop. Never minutes until kept. */
  drafts: Minute[];
  /** The desk before the meeting started, for "Put my desk back". */
  before?: SavedLayout;
  updatedAt: number;
}
/** Sheets by room id. */
export type Book = Record<string, Sheet>;

// ------------------------------------------------------------------ helpers

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const clean = (s: unknown, max: number): string => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max) : "");
const cleanBlock = (s: unknown, max: number): string => (typeof s === "string" ? s.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, max) : "");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const ID = /^[A-Za-z0-9_-]{1,40}$/;
/** A card or note id as the apps make them: never a URL, a path or anything long. */
const REF = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;
/** Canvas shape ids (apps/canvas/src/surface.ts). */
const SHAPE = /^[a-z0-9]{1,16}:\d{1,9}$/;

const APP_OF: Record<ObjectKind, string> = { card: TEAMBOARD_APP, sticky: CANVAS_APP, note: NOTES_APP, checkins: CHECKIN_APP };
export const KIND_NAME: Record<ObjectKind, string> = { card: "Team board card", sticky: "Canvas sticky", note: "Note", checkins: "Check-ins" };

/** An object, checked: its app follows its kind and its id is one the app could have made. */
export function cleanObject(v: unknown): CueObject | null {
  if (!isObj(v)) return null;
  const kind = v.kind;
  if (kind !== "card" && kind !== "sticky" && kind !== "note" && kind !== "checkins") return null;
  const ref = typeof v.ref === "string" ? v.ref : "";
  if (kind === "checkins" ? ref !== "" : kind === "sticky" ? !SHAPE.test(ref) : !REF.test(ref)) return null;
  const label = clean(v.label, MAX_LABEL) || KIND_NAME[kind];
  return { kind, app: APP_OF[kind], ref, label };
}

export const sameObject = (a: CueObject, b: CueObject) => a.kind === b.kind && a.ref === b.ref;

/** The view params that open the object in its app (Team board reads `task`/`taskId`, Canvas `surfaceShape`, Notes `noteId`). */
export function objectParams(o: CueObject): Record<string, string> | undefined {
  switch (o.kind) {
    case "card": return { task: o.ref, taskId: o.ref };
    case "sticky": return { surfaceShape: o.ref };
    case "note": return { noteId: o.ref };
    default: return undefined;
  }
}

/** Does this open view already show the object (the same app, and for a card, sticky or note, its id in the params)? */
export function viewShows(item: Pick<ViewItem, "appId" | "params">, o: CueObject): boolean {
  if (item.appId !== o.app) return false;
  const want = objectParams(o);
  if (!want) return true;
  const p = isObj(item.params) ? item.params : {};
  return Object.entries(want).some(([k, v]) => p[k] === v);
}

/** The object a view on the desk is showing, from its params, or null (a plain board, canvas or note list is no object). */
export function objectOfView(item: Pick<ViewItem, "appId" | "params">, label: string): CueObject | null {
  const p = isObj(item.params) ? item.params : {};
  const s = (k: string) => (typeof p[k] === "string" ? (p[k] as string) : "");
  if (item.appId === TEAMBOARD_APP) { const ref = s("taskId") || s("task"); return ref ? cleanObject({ kind: "card", ref, label }) : null; }
  if (item.appId === CANVAS_APP) { const ref = s("surfaceShape"); return ref ? cleanObject({ kind: "sticky", ref, label }) : null; }
  if (item.appId === NOTES_APP) { const ref = s("noteId"); return ref ? cleanObject({ kind: "note", ref, label }) : null; }
  if (item.appId === CHECKIN_APP) return cleanObject({ kind: "checkins", ref: "", label: label || "Check-ins" });
  return null;
}

/** The objects the views on the desk show, each once, at most MAX_OBJECTS. The sidebar panel counts too. */
export function objectsOnDesk(items: readonly ViewItem[], label: (i: ViewItem) => string): CueObject[] {
  const out: CueObject[] = [];
  for (const i of items) {
    const o = objectOfView(i, label(i));
    if (o && !out.some((x) => sameObject(x, o))) out.push(o);
    if (out.length >= MAX_OBJECTS) break;
  }
  return out;
}

/** A palette search hit (state/crossSearch.ts) as an object: a board task is a card, a note a note. */
export function objectOfHit(h: { kind: string; ref?: string; title: string }): CueObject | null {
  if (h.kind === "task") return cleanObject({ kind: "card", ref: h.ref, label: h.title });
  if (h.kind === "note") return cleanObject({ kind: "note", ref: h.ref, label: h.title });
  return null;
}

// ------------------------------------------------------------------ parsing

function parseCue(v: unknown): Cue | null {
  if (!isObj(v) || typeof v.id !== "string" || !ID.test(v.id)) return null;
  const desk = parseSavedLayout(v.desk);
  if (desk?.kind !== "bundle") return null;
  const objects = (Array.isArray(v.objects) ? v.objects : []).map(cleanObject).filter((o): o is CueObject => !!o).slice(0, MAX_OBJECTS);
  return { id: v.id, title: clean(v.title, MAX_TITLE) || "Step", desk, objects, brief: cleanBlock(v.brief, MAX_BRIEF) };
}

function parseMinute(v: unknown): Minute | null {
  if (!isObj(v) || typeof v.id !== "string" || !ID.test(v.id) || typeof v.cue !== "string" || !ID.test(v.cue)) return null;
  const text = clean(v.text, MAX_LINE);
  if (!text) return null;
  const source = v.source === undefined ? null : cleanObject(v.source);
  return { id: v.id, cue: v.cue, text, at: num(v.at) ?? 0, ...(source ? { source } : {}), ...(v.agent === true ? { agent: true as const } : {}) };
}

function parseStop(v: unknown): Stop | null {
  if (!isObj(v) || typeof v.cue !== "string" || !ID.test(v.cue)) return null;
  const desk = parseSavedLayout(v.desk);
  if (!desk) return null;
  const objects = (Array.isArray(v.objects) ? v.objects : []).map(cleanObject).filter((o): o is CueObject => !!o).slice(0, MAX_OBJECTS);
  return { cue: v.cue, title: clean(v.title, MAX_TITLE) || "Step", desk, objects, brief: cleanBlock(v.brief, MAX_BRIEF), at: num(v.at) ?? 0 };
}

const list = <T>(v: unknown, f: (x: unknown) => T | null, max: number): T[] => (Array.isArray(v) ? v.map(f).filter((x): x is T => !!x).slice(-max) : []);

export function parseSheet(v: unknown): Sheet | null {
  if (!isObj(v)) return null;
  const ids = new Set<string>();
  const cues = list(v.cues, parseCue, MAX_CUES).filter((c) => !ids.has(c.id) && !!ids.add(c.id));
  const live = num(v.live);
  const before = v.before === undefined ? null : parseSavedLayout(v.before);
  const mids = new Set<string>();
  const uniq = (m: Minute) => !mids.has(m.id) && !!mids.add(m.id);
  return {
    title: clean(v.title, MAX_TITLE) || "Meeting plan",
    cues,
    live: live !== null && Number.isInteger(live) && live >= 0 && live < cues.length ? live : null,
    stops: list(v.stops, parseStop, MAX_STOPS),
    minutes: list(v.minutes, parseMinute, MAX_MINUTES).filter(uniq),
    drafts: list(v.drafts, parseMinute, MAX_DRAFTS).filter(uniq),
    ...(before ? { before } : {}),
    updatedAt: num(v.updatedAt) ?? 0,
  };
}

/** The stored book: valid sheets only, by room id, at most MAX_SHEETS (the most recently changed). */
export function parseBook(raw: string | null): Book {
  if (!raw) return {};
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return {}; }
  if (!isObj(v)) return {};
  const out: [string, Sheet][] = [];
  for (const [room, s] of Object.entries(v)) {
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(room)) continue;
    const sheet = parseSheet(s);
    if (sheet) out.push([room, sheet]);
  }
  out.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
  return Object.fromEntries(out.slice(0, MAX_SHEETS));
}

// ------------------------------------------------------------------ editing

export function emptySheet(title: string, now: number): Sheet {
  return { title: clean(title, MAX_TITLE) || "Meeting plan", cues: [], live: null, stops: [], minutes: [], drafts: [], updatedAt: now };
}

const touch = (s: Sheet, now: number, patch: Partial<Sheet>): Sheet => ({ ...s, ...patch, updatedAt: now });

/** Add a cue at the end. The same sheet when it is full. */
export function addCue(s: Sheet, c: { id: string; title: string; desk: SavedLayout; objects?: readonly CueObject[]; brief?: string }, now: number): Sheet {
  if (s.cues.length >= MAX_CUES || s.cues.some((x) => x.id === c.id) || c.desk.kind !== "bundle") return s;
  const cue: Cue = {
    id: c.id, title: clean(c.title, MAX_TITLE) || `Step ${s.cues.length + 1}`, desk: c.desk,
    objects: (c.objects ?? []).slice(0, MAX_OBJECTS), brief: cleanBlock(c.brief ?? "", MAX_BRIEF),
  };
  return touch(s, now, { cues: [...s.cues, cue] });
}

/** Change a cue's title, brief, desk or objects. */
export function editCue(s: Sheet, id: string, patch: Partial<Pick<Cue, "title" | "brief" | "desk" | "objects">>, now: number): Sheet {
  const i = s.cues.findIndex((c) => c.id === id);
  const c = s.cues[i];
  if (!c) return s;
  const next: Cue = {
    ...c,
    ...(patch.title !== undefined ? { title: clean(patch.title, MAX_TITLE) || c.title } : {}),
    ...(patch.brief !== undefined ? { brief: cleanBlock(patch.brief, MAX_BRIEF) } : {}),
    ...(patch.desk && patch.desk.kind === "bundle" ? { desk: patch.desk } : {}),
    ...(patch.objects ? { objects: patch.objects.slice(0, MAX_OBJECTS) } : {}),
  };
  return touch(s, now, { cues: s.cues.map((x, k) => (k === i ? next : x)) });
}

/** Put an object on a cue (once). */
export function addObject(s: Sheet, id: string, o: CueObject, now: number): Sheet {
  const c = s.cues.find((x) => x.id === id);
  if (!c || c.objects.some((x) => sameObject(x, o)) || c.objects.length >= MAX_OBJECTS) return s;
  return editCue(s, id, { objects: [...c.objects, o] }, now);
}
export function removeObject(s: Sheet, id: string, o: CueObject, now: number): Sheet {
  const c = s.cues.find((x) => x.id === id);
  if (!c?.objects.some((x) => sameObject(x, o))) return s;
  return editCue(s, id, { objects: c.objects.filter((x) => !sameObject(x, o)) }, now);
}

/** Take a cue out. The live cue stays the same cue (or the meeting stops when the live one goes). Its minutes stay. */
export function removeCue(s: Sheet, id: string, now: number): Sheet {
  const i = s.cues.findIndex((c) => c.id === id);
  if (i < 0) return s;
  const live = s.live === null ? null : s.live === i ? null : s.live > i ? s.live - 1 : s.live;
  return touch(s, now, { cues: s.cues.filter((_, k) => k !== i), live, drafts: s.drafts.filter((d) => d.cue !== id) });
}

/** Move a cue one place up (-1) or down (1). The live cue stays the same cue. */
export function moveCue(s: Sheet, id: string, by: -1 | 1, now: number): Sheet {
  const i = s.cues.findIndex((c) => c.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= s.cues.length) return s;
  const a = s.cues[i];
  const b = s.cues[j];
  if (!a || !b) return s;
  const cues = [...s.cues];
  cues[i] = b;
  cues[j] = a;
  const live = s.live === i ? j : s.live === j ? i : s.live;
  return touch(s, now, { cues, live });
}

// ------------------------------------------------------------------ running

/** The cue Next goes to: the first when the meeting is not running, else the one after the live one; null at the end. */
export function nextIndex(s: Sheet): number | null {
  if (!s.cues.length) return null;
  if (s.live === null) return 0;
  return s.live + 1 < s.cues.length ? s.live + 1 : null;
}
/** The cue Previous goes to, or null. */
export function prevIndex(s: Sheet): number | null {
  return s.live !== null && s.live > 0 ? s.live - 1 : null;
}

/**
 * Make cue `i` the live one and keep a stop for it: its desk, objects and brief as they are now. Starting a meeting (no
 * live cue) begins a new run of stops and keeps `before`, the desk the person had, for Put my desk back.
 */
export function reachCue(s: Sheet, i: number, now: number, before?: SavedLayout): Sheet {
  const c = s.cues[i];
  if (!c) return s;
  const starting = s.live === null;
  const stop: Stop = { cue: c.id, title: c.title, desk: c.desk, objects: c.objects, brief: c.brief, at: now };
  const stops = [...(starting ? [] : s.stops), stop].slice(-MAX_STOPS);
  const keep = starting ? (before ? { before } : {}) : {};
  const { before: _old, ...rest } = s;
  return touch(starting ? rest : s, now, { live: i, stops, ...keep });
}

/** Close the sheet: no live cue. The stops, minutes and the desk from before stay. */
export function closeSheet(s: Sheet, now: number): Sheet {
  return s.live === null ? s : touch(s, now, { live: null });
}

/** Forget the desk from before (once it was put back, or the person kept the meeting's desk). */
export function forgetBefore(s: Sheet, now: number): Sheet {
  if (!s.before) return s;
  const { before: _b, ...rest } = s;
  return touch(rest as Sheet, now, {});
}

/** What a scrub to stop `k` shows: that stop, the cue's number when it still exists, and the minutes written under it. */
export function replayAt(s: Sheet, k: number): { stop: Stop; number: number | null; minutes: Minute[] } | null {
  const stop = s.stops[k];
  if (!stop) return null;
  const i = s.cues.findIndex((c) => c.id === stop.cue);
  // Minutes written under that cue up to the moment the meeting left it (the next stop), so a later edit is not replayed.
  const until = s.stops[k + 1]?.at ?? Number.POSITIVE_INFINITY;
  return { stop, number: i < 0 ? null : i + 1, minutes: s.minutes.filter((m) => m.cue === stop.cue && m.at < until) };
}

// ------------------------------------------------------------------ looking ahead

/** What going to a cue would do to one of its panes: open it, keep the one already on the desk, or leave it out (not installed). */
export type PaneFate = "opens" | "stays" | "missing";
export interface PanePreview { where: number | "dock"; appId: string; name: string; fate: PaneFate }
/** What going to a cue would do to the desk: its panes, and the views on the desk now that it would park. */
export interface CuePreview { panes: PanePreview[]; parks: string[] }

/**
 * Which panes a cue would open before you go to it, read the way going there arranges the desk (savedLayouts.ts
 * `bundleLayout`): its columns up to `maxCols`, then its dock; a view already on the desk with the same app and view stays
 * (it is moved, not reopened); a view whose app is not here is left out; what is on the desk now and not in the cue is
 * parked. Pure: it moves nothing. `onScreen` is the desk's columns and dock now; `core` names a shell page's app id.
 */
export function cuePreview(
  desk: SavedLayout,
  onScreen: readonly { id: string; appId: string; viewId: string }[],
  o: { available: (appId: string, viewId: string) => boolean; name: (appId: string, viewId: string) => string; maxCols: number; core: string },
): CuePreview {
  const used = new Set<string>();
  const panes: PanePreview[] = [];
  const mode = Math.max(1, Math.min(desk.mode, o.maxCols));
  const taken = new Set<number>();
  const fate = (appId: string, viewId: string): PaneFate => {
    if (appId !== o.core && !o.available(appId, viewId)) return "missing";
    const same = onScreen.find((i) => i.appId === appId && i.viewId === viewId && !used.has(i.id));
    if (same) { used.add(same.id); return "stays"; }
    return "opens";
  };
  for (const p of [...(desk.panes ?? [])].sort((a, b) => a.col - b.col)) {
    if (p.col >= mode || taken.has(p.col)) continue;
    taken.add(p.col);
    panes.push({ where: p.col, appId: p.appId, name: o.name(p.appId, p.viewId), fate: fate(p.appId, p.viewId) });
  }
  const d = desk.dock;
  if (d?.appId && d.viewId) panes.push({ where: "dock", appId: d.appId, name: o.name(d.appId, d.viewId), fate: fate(d.appId, d.viewId) });
  const parks = onScreen.filter((i) => !used.has(i.id)).map((i) => o.name(i.appId, i.viewId));
  return { panes, parks };
}

/** "a", "a and b", "a, b and c". */
const andList = (xs: readonly string[]): string => (xs.length <= 1 ? xs[0] ?? "" : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** The preview in a sentence: "Opens Canvas and Notes, keeps Team board, parks Browser. Not installed here: Check-ins." */
export function previewWords(p: CuePreview): string {
  const of = (f: PaneFate) => p.panes.filter((x) => x.fate === f).map((x) => x.name);
  const opens = of("opens"), stays = of("stays"), missing = of("missing");
  const parts = [opens.length ? `opens ${andList(opens)}` : "", stays.length ? `keeps ${andList(stays)}` : "", p.parks.length ? `parks ${andList(p.parks)}` : ""].filter(Boolean).join(", ");
  // Nothing of the cue can open: going there leaves the desk as it is (as `bundleLayout` does).
  const said = !opens.length && !stays.length ? "Nothing in this step can open here; the desk would stay as it is." : `${parts.charAt(0).toUpperCase()}${parts.slice(1)}.`;
  return missing.length ? `${said} Not installed here: ${andList(missing)}.` : said;
}

// ------------------------------------------------------------------ minutes

export function addMinute(s: Sheet, m: { id: string; cue: string; text: string; source?: CueObject | null; agent?: boolean }, now: number): Sheet {
  const text = clean(m.text, MAX_LINE);
  if (!text || !ID.test(m.id) || s.minutes.some((x) => x.id === m.id) || !s.cues.some((c) => c.id === m.cue)) return s;
  const minute: Minute = { id: m.id, cue: m.cue, text, at: now, ...(m.source ? { source: m.source } : {}), ...(m.agent ? { agent: true as const } : {}) };
  return touch(s, now, { minutes: [...s.minutes, minute].slice(-MAX_MINUTES) });
}

export function editMinute(s: Sheet, id: string, patch: { text?: string; source?: CueObject | null }, now: number): Sheet {
  const m = s.minutes.find((x) => x.id === id);
  if (!m) return s;
  const text = patch.text === undefined ? m.text : clean(patch.text, MAX_LINE);
  if (!text) return s;
  const { source: _s, ...rest } = m;
  const source = patch.source === undefined ? m.source : patch.source;
  const next: Minute = { ...rest, text, ...(source ? { source } : {}) };
  return touch(s, now, { minutes: s.minutes.map((x) => (x.id === id ? next : x)) });
}

export function dropMinute(s: Sheet, id: string, now: number): Sheet {
  return s.minutes.some((m) => m.id === id) ? touch(s, now, { minutes: s.minutes.filter((m) => m.id !== id) }) : s;
}

// ------------------------------------------------------------------ the Agent's drafts

/** Most lines one draft brings. */
export const DRAFT_LINES = 5;

/**
 * The Agent's answer as lines to keep, edit or drop: one per line, list marks taken off, at most DRAFT_LINES. A line that
 * ends with `[n]` points at the cue's object n, and only at one of those: nothing else in the answer becomes a link.
 */
export function draftLines(text: string, objects: readonly CueObject[]): { text: string; source?: CueObject }[] {
  const out: { text: string; source?: CueObject }[] = [];
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    let line = raw.trim().replace(/^(?:[-*•]\s+|\d{1,2}[.)]\s+)/, "").trim();
    if (!line || /^```/.test(line)) continue;
    let source: CueObject | undefined;
    const ref = /\s*\[(\d{1,2})\]\s*$/.exec(line);
    if (ref) {
      source = objects[Number(ref[1]) - 1];
      line = line.slice(0, ref.index).trim();
    }
    line = clean(line, MAX_LINE);
    if (!line) continue;
    out.push(source ? { text: line, source } : { text: line });
    if (out.length >= DRAFT_LINES) break;
  }
  return out;
}

/** Put the Agent's lines for a cue in the drafts (they replace that cue's earlier drafts). */
export function addDrafts(s: Sheet, cue: string, lines: readonly { text: string; source?: CueObject }[], now: number, makeId: () => string): Sheet {
  if (!s.cues.some((c) => c.id === cue) || !lines.length) return s;
  const fresh: Minute[] = lines.map((l) => ({ id: makeId(), cue, text: clean(l.text, MAX_LINE), at: now, ...(l.source ? { source: l.source } : {}) })).filter((m) => m.text);
  return touch(s, now, { drafts: [...s.drafts.filter((d) => d.cue !== cue), ...fresh].slice(-MAX_DRAFTS) });
}

/** Keep a draft: it becomes a minute (marked as the Agent's draft), with the words the person left in it. */
export function keepDraft(s: Sheet, id: string, now: number): Sheet {
  const d = s.drafts.find((x) => x.id === id);
  if (!d || !s.cues.some((c) => c.id === d.cue)) return s;
  const withMinute = addMinute({ ...s, drafts: s.drafts.filter((x) => x.id !== id) }, { id: d.id, cue: d.cue, text: d.text, source: d.source ?? null, agent: true }, now);
  return withMinute.minutes.some((m) => m.id === id) ? withMinute : s;
}

export function editDraft(s: Sheet, id: string, text: string, now: number): Sheet {
  const t = clean(text, MAX_LINE);
  if (!t || !s.drafts.some((d) => d.id === id)) return s;
  return touch(s, now, { drafts: s.drafts.map((d) => (d.id === id ? { ...d, text: t } : d)) });
}

export function dropDraft(s: Sheet, id: string, now: number): Sheet {
  return s.drafts.some((d) => d.id === id) ? touch(s, now, { drafts: s.drafts.filter((d) => d.id !== id) }) : s;
}

// ------------------------------------------------------------------ words for the Agent

const objectLine = (o: CueObject, n: number) => `[${n}] ${KIND_NAME[o.kind]}: ${o.label}`;

/** The draft the Agent's message box gets on "Hand the brief to the Agent". The person reads it and sends it, or not. */
export function briefPrompt(sheet: Pick<Sheet, "title">, c: Cue, number: number): string {
  const lines = [
    `We are at step ${number} of the meeting “${sheet.title}”: ${c.title}.`,
    c.brief ? `For this step: ${c.brief}` : "There is no brief for this step yet.",
  ];
  if (c.objects.length) lines.push("", "What is on the desk for it:", ...c.objects.map((o, k) => objectLine(o, k + 1)));
  return lines.join("\n");
}

/**
 * The question for "Draft minutes with the Agent": read only, change nothing, answer with lines. Run with the Agent in read
 * mode and review (state/cueSheetStore.ts), so it cannot do more than read even if the words asked it to.
 */
export function draftPrompt(sheet: Pick<Sheet, "title">, c: Cue, number: number, minutes: readonly Minute[]): string {
  const lines = [
    `Draft up to ${DRAFT_LINES} short lines of meeting minutes for step ${number} of “${sheet.title}”: ${c.title}.`,
    "Only read. Do not create, change, send or post anything.",
    `Answer with the lines only, one per line, no heading. End a line with [n] when it comes from source n below.`,
  ];
  if (c.brief) lines.push("", `What you were told for this step: ${c.brief}`);
  if (c.objects.length) lines.push("", "Sources:", ...c.objects.map((o, k) => objectLine(o, k + 1)));
  const mine = minutes.filter((m) => m.cue === c.id);
  if (mine.length) lines.push("", "Minutes written so far (do not repeat them):", ...mine.map((m) => `- ${m.text}`));
  return lines.join("\n");
}
