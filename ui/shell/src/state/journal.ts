// Journal (docs/design/mini-vision/sidebar.html#journal): Mini drafts the sidebar as a short diary of your day, on this
// device only, from rooms, titles and times. Template sentences, no model and never page text.
//
// This file is the pure part: types, the snapshot of what is on screen, the drafting rules (one entry per room visit or
// arrangement, private windows leave a gap, rooms you said Not this to stay silent), the sentences, dissolving drafts at
// midnight, the keep ladder (1, 7 or 30 days), Not this and Draft again, and parsing. No signals and no storage here
// (state/journalStore.ts owns those).
import { columnSlots, dockOf, type Mode, type ShellLayout, type ViewItem } from "./layout";
import { arrangementSig, cleanUrl, isPrivate, paneEntries, paneKeyOf, type PaneKey } from "./rooms";
import { captureLayout, parseSavedLayout, type SavedLayout } from "./savedLayouts";
import type { SbEntry } from "./sidebarModel";

// ---------------------------------------------------------------- types

/** How long a kept entry stays, in days: the undo ladder. */
export type KeepDays = 1 | 7 | 30;
export const KEEP_LADDER: readonly KeepDays[] = [1, 7, 30];
export const DEFAULT_KEEP: KeepDays = 7;

export type JournalKind = "room" | "split" | "open" | "gap";

/** What one pane showed. */
export interface JournalPane {
  /** The app id. */
  app: string;
  view: string;
  /** The app's name when the entry was drafted. */
  appName: string;
  /** The pane's active tab or page title, trimmed. Empty when the pane had none. */
  title: string;
  /** Origin and path only; never a query or fragment. */
  address?: string;
  /** Had the focus. */
  focus?: boolean;
  /** The dock rather than a column. */
  dock?: boolean;
}

export interface JournalEntry {
  /** "jr_" and 8 base36 characters. */
  id: string;
  /** When the moment began (epoch ms). */
  at: number;
  /** The last time it was seen on screen. */
  until: number;
  kind: JournalKind;
  roomId?: string;
  roomName?: string;
  panes: JournalPane[];
  /** The arrangement signature (`arrangementSig`), for coalescing and Not this on loose arrangements. */
  sig: string;
  /** The arrangement without params, so Reopen can rebuild a loose split. Rooms reopen through the room. */
  layout?: SavedLayout;
  /** The template sentence, without the time. */
  sentence: string;
  state: "draft" | "kept";
  keptAt?: number;
  keepFor?: KeepDays;
  /** "you" pressed Keep, or "auto" (Keep my entries). Turning Keep my entries off takes back only the automatic ones. */
  keptBy?: "you" | "auto";
}

/** A room, or a loose arrangement, Mini does not draft about until Draft again. */
export interface QuietRule { key: string; name: string; at: number }

export interface JournalState {
  v: 1;
  entries: JournalEntry[];
  quiet: QuietRule[];
}

/** Device preferences: Keep my entries (off by default) and how long kept entries last. */
export interface JournalPrefs { keepAll: boolean; keepFor: KeepDays }

/** What is on screen at one moment. */
export interface Snapshot {
  at: number;
  roomId?: string;
  roomName?: string;
  panes: JournalPane[];
  sig: string;
  /** A pane shows something private (a private window or tab, or a row the shell redacted). */
  private: boolean;
  layout?: SavedLayout;
}

export const JOURNAL_VERSION = 1 as const;
export const MAX_ENTRIES = 160;
export const MAX_QUIET = 40;
export const MAX_TITLE = 120;
export const MAX_STORED = 300_000;
/** A draft on screen for less than this is replaced by the next one instead of staying a line. */
export const SHORT_MS = 20_000;
export const DAY_MS = 24 * 3_600_000;

export const emptyJournal = (): JournalState => ({ v: JOURNAL_VERSION, entries: [], quiet: [] });
export const defaultPrefs = (): JournalPrefs => ({ keepAll: false, keepFor: DEFAULT_KEEP });
export const newEntryId = (rand: () => number = Math.random) => `jr_${Array.from({ length: 8 }, () => Math.floor(rand() * 36).toString(36)).join("")}`;

// ---------------------------------------------------------------- snapshots

export interface SnapshotEnv {
  maxCols: Mode;
  now: number;
  /** The name a pane's app or core page goes by. */
  appName: (appId: string, viewId: string) => string;
  /** The pane's own title (the view's live title) when no row says what it shows. */
  paneTitle?: (item: ViewItem) => string;
  focusedId?: string | null;
  room?: { id: string; name: string } | null;
}

const clip = (s: string | undefined, n: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/** Strip params from a captured layout: a journal keeps which apps sat where, never what they were given. */
function bareLayout(s: SavedLayout): SavedLayout {
  const strip = <T extends { params?: unknown }>(p: T): T => { const { params: _p, ...rest } = p; return rest as T; };
  const out: SavedLayout = { ...s, ...(s.panes ? { panes: s.panes.map(strip) } : {}) };
  if (s.dock) out.dock = strip(s.dock);
  delete out.sidePanel;
  return out;
}

/**
 * What the screen shows now, for the journal: each column and the dock, its app, its active tab's title and address. A
 * pane whose active row is private (or any pane showing only private rows) makes the whole snapshot private, so it leaves
 * a gap and stores nothing about the panes.
 */
export function snapshotOf(l: ShellLayout, entries: readonly SbEntry[], env: SnapshotEnv): Snapshot {
  const n = Math.min(l.mode, env.maxCols) as Mode;
  const keys: PaneKey[] = [];
  columnSlots(l, n).forEach((c, k) => { if (c) keys.push(`c${k}` as PaneKey); });
  if (dockOf(l)) keys.push("dock");
  const focusKey = env.focusedId ? paneKeyOf(l, env.focusedId, env.maxCols) : null;
  let priv = false;
  const panes: JournalPane[] = [];
  for (const key of keys) {
    const item = key === "dock" ? dockOf(l)! : columnSlots(l, n)[Number(key.slice(1))]!;
    const list = paneEntries(l, key, entries, env.maxCols);
    const act = list.find((e) => e.state?.active) ?? (list.length === 1 ? list[0] : undefined);
    if ((act && isPrivate(act)) || (list.length > 0 && list.every(isPrivate))) priv = true;
    const title = clip(act && !isPrivate(act) ? act.title : env.paneTitle?.(item), MAX_TITLE);
    const p: JournalPane = { app: item.appId, view: item.viewId, appName: clip(env.appName(item.appId, item.viewId), 60) || item.appId, title };
    const address = act && !isPrivate(act) ? cleanUrl(act.url) : undefined;
    if (address) p.address = address;
    if (focusKey === key) p.focus = true;
    if (key === "dock") p.dock = true;
    panes.push(p);
  }
  if (priv) return { at: env.now, panes: [], sig: "", private: true };
  const snap: Snapshot = { at: env.now, panes, sig: arrangementSig(l, env.maxCols), private: false };
  if (env.room) { snap.roomId = env.room.id; snap.roomName = clip(env.room.name, 60); }
  if (panes.length) snap.layout = bareLayout(captureLayout(l, env.maxCols, { id: "journal", name: snap.roomName || "Journal", kind: "bundle", pinned: false, now: env.now }));
  return snap;
}

// ---------------------------------------------------------------- sentences

/** "A", "A and B", "A, B and C". */
export function listWords(xs: readonly string[]): string {
  if (xs.length <= 1) return xs[0] ?? "";
  return `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
}
const label = (p: JournalPane) => (p.title && p.title !== p.appName ? clip(p.title, 60) : p.appName);

/**
 * The template sentence for a moment, without its time: "Weekly plan with Docs and Mail side by side", "Pull request 212
 * in Browser", "Docs beside Mail". Built from names and titles only.
 */
export function sentenceOf(s: Pick<Snapshot, "roomName" | "panes">): string {
  const cols = s.panes.filter((p) => !p.dock);
  const dock = s.panes.find((p) => p.dock);
  const below = dock ? `, ${s.roomName ? dock.appName : label(dock)} below` : "";
  if (s.roomName) {
    const names = [...new Set(cols.map((p) => p.appName))];
    if (!cols.length) return dock ? `${s.roomName} with ${dock.appName}` : s.roomName;
    const what = names.length === 1 && cols.length > 1 ? `${cols.length} ${names[0]} panes` : listWords(names);
    return `${s.roomName} with ${what}${cols.length > 1 ? " side by side" : ""}${below}`;
  }
  if (cols.length === 1) {
    const p = cols[0]!;
    return `${p.title && p.title !== p.appName ? `${clip(p.title, 80)} in ${p.appName}` : `Opened ${p.appName}`}${below}`;
  }
  if (cols.length === 2) return `${label(cols[0]!)} beside ${label(cols[1]!)}${below}`;
  if (cols.length > 2) return `${listWords(cols.map(label))} side by side${below}`;
  return dock ? `Opened ${dock.appName} below` : "";
}

/** "11:25 · Weekly plan with Docs and Mail side by side". */
export const entryLine = (e: Pick<JournalEntry, "at" | "sentence">, clock: (t: number) => string) => `${clock(e.at)} · ${e.sentence}`;

// ---------------------------------------------------------------- drafting

/** The key Not this silences: the room, or the loose arrangement. */
export const quietKeyOf = (x: { roomId?: string; sig: string }) => (x.roomId ? `room:${x.roomId}` : `sig:${x.sig}`);
export const isQuiet = (s: JournalState, x: { roomId?: string; sig: string }) => s.quiet.some((q) => q.key === quietKeyOf(x));

const kindOf = (s: Snapshot): JournalKind => (s.roomId ? "room" : s.panes.length > 1 ? "split" : "open");
const sameMoment = (e: JournalEntry, s: Snapshot) => e.kind !== "gap" && e.sig === s.sig && (e.roomId ?? "") === (s.roomId ?? "");

/** Keep the newest entries, letting drafts and gaps go first. */
function cap(entries: JournalEntry[]): JournalEntry[] {
  if (entries.length <= MAX_ENTRIES) return entries;
  const out = [...entries];
  while (out.length > MAX_ENTRIES) {
    // Entries are newest first: drop the oldest draft or gap, else the oldest kept one.
    let at = -1;
    for (let k = out.length - 1; k >= 0; k--) if (out[k]!.state === "draft") { at = k; break; }
    out.splice(at >= 0 ? at : out.length - 1, 1);
  }
  return out;
}

/**
 * Draft from what is on screen. Entries are newest first. Rules:
 * - A private snapshot leaves a gap (one gap for a run of private moments) and nothing about the panes.
 * - A room or arrangement you said Not this to drafts nothing, and an empty screen drafts nothing.
 * - The same room and arrangement as the newest entry is the same moment: a draft takes the new titles and addresses, a
 *   kept entry stays as it was kept; both are seen until now.
 * - Otherwise a new entry. A draft that was on screen for less than SHORT_MS is replaced instead of left as a line.
 * With Keep my entries on, a new entry is kept at once for the chosen time.
 */
export function draft(s: JournalState, snap: Snapshot, prefs: JournalPrefs, newId: () => string = newEntryId): JournalState {
  const top = s.entries[0];
  if (snap.private) {
    if (top?.kind === "gap") return { ...s, entries: [{ ...top, until: snap.at }, ...s.entries.slice(1)] };
    const gap: JournalEntry = { id: newId(), at: snap.at, until: snap.at, kind: "gap", panes: [], sig: "", sentence: "", state: "draft" };
    return { ...s, entries: cap([gap, ...dropShort(s.entries, snap.at)]) };
  }
  if (!snap.panes.length || isQuiet(s, snap)) return s;
  if (top && sameMoment(top, snap)) {
    const next: JournalEntry = top.state === "kept"
      ? { ...top, until: snap.at }
      : { ...top, until: snap.at, panes: snap.panes, sentence: sentenceOf(snap), ...(snap.roomName ? { roomName: snap.roomName } : {}), ...(snap.layout ? { layout: snap.layout } : {}) };
    return { ...s, entries: [next, ...s.entries.slice(1)] };
  }
  const e: JournalEntry = { id: newId(), at: snap.at, until: snap.at, kind: kindOf(snap), panes: snap.panes, sig: snap.sig, sentence: sentenceOf(snap), state: "draft" };
  if (snap.roomId) { e.roomId = snap.roomId; e.roomName = snap.roomName; }
  if (snap.layout) e.layout = snap.layout;
  if (prefs.keepAll) Object.assign(e, { state: "kept", keptAt: snap.at, keepFor: prefs.keepFor, keptBy: "auto" });
  return { ...s, entries: cap([e, ...dropShort(s.entries, snap.at)]) };
}
/** The newest entry goes when it is a draft that was on screen only briefly (a room passed through on the way). */
function dropShort(entries: readonly JournalEntry[], now: number): JournalEntry[] {
  const top = entries[0];
  return top && top.kind !== "gap" && top.state === "draft" && now - top.at < SHORT_MS ? entries.slice(1) : [...entries];
}

// ---------------------------------------------------------------- dissolving and keeping

/** Local midnight at the start of the day `t` falls in. */
export const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** When a kept entry dissolves. */
export const keptUntil = (e: Pick<JournalEntry, "keptAt" | "keepFor" | "at">) => (e.keptAt ?? e.at) + (e.keepFor ?? DEFAULT_KEEP) * DAY_MS;

/** Drafts and gaps from before today's midnight dissolve; kept entries dissolve when their time on the ladder is up. */
export function dissolve(s: JournalState, now: number): JournalState {
  const midnight = startOfDay(now);
  const entries = s.entries.filter((e) => (e.state === "kept" ? keptUntil(e) > now : e.at >= midnight));
  return entries.length === s.entries.length ? s : { ...s, entries };
}

const edit = (s: JournalState, id: string, f: (e: JournalEntry) => JournalEntry): JournalState =>
  s.entries.some((e) => e.id === id) ? { ...s, entries: s.entries.map((e) => (e.id === id ? f(e) : e)) } : s;

/** Keep an entry on this device for the chosen time. Gaps cannot be kept. */
export const keepEntry = (s: JournalState, id: string, prefs: JournalPrefs, now: number): JournalState =>
  edit(s, id, (e) => (e.kind === "gap" ? e : { ...e, state: "kept", keptAt: now, keepFor: prefs.keepFor, keptBy: "you" }));

/** Back to a draft (the Undo of Keep): it dissolves at midnight again. */
export const unkeepEntry = (s: JournalState, id: string): JournalState =>
  edit(s, id, (e) => { const { keptAt: _a, keepFor: _f, keptBy: _b, ...rest } = e; return { ...rest, state: "draft" }; });

/** A new time on the ladder applies to every kept entry. */
export function setKeepFor(s: JournalState, days: KeepDays): JournalState {
  if (!s.entries.some((e) => e.state === "kept" && e.keepFor !== days)) return s;
  return { ...s, entries: s.entries.map((e) => (e.state === "kept" ? { ...e, keepFor: days } : e)) };
}

/** Keep my entries: on keeps every draft of today; off turns the automatic ones back into drafts. */
export function setKeepAll(s: JournalState, on: boolean, prefs: JournalPrefs, now: number): JournalState {
  const entries = s.entries.map((e): JournalEntry => {
    if (e.kind === "gap") return e;
    if (on && e.state === "draft") return { ...e, state: "kept", keptAt: now, keepFor: prefs.keepFor, keptBy: "auto" };
    if (!on && e.state === "kept" && e.keptBy === "auto") { const { keptAt: _a, keepFor: _f, keptBy: _b, ...rest } = e; return { ...rest, state: "draft" }; }
    return e;
  });
  return entries.every((e, k) => e === s.entries[k]) ? s : { ...s, entries };
}

/** A quiet rule's words: the room's name, or the arrangement's apps. */
export const quietName = (e: Pick<JournalEntry, "roomName" | "panes">) => e.roomName || listWords([...new Set(e.panes.map((p) => p.appName))]) || "This arrangement";

/**
 * Not this: the entry goes, and Mini stops drafting about its room (or, for a loose arrangement, that arrangement) until
 * Draft again. Returns what is needed for an Undo.
 */
export function notThis(s: JournalState, id: string, now: number): { state: JournalState; removed: JournalEntry | null; index: number; rule: QuietRule | null } {
  const index = s.entries.findIndex((e) => e.id === id);
  if (index < 0) return { state: s, removed: null, index: -1, rule: null };
  const removed = s.entries[index]!;
  const entries = s.entries.filter((e) => e.id !== id);
  if (removed.kind === "gap") return { state: { ...s, entries }, removed, index, rule: null };
  const key = quietKeyOf(removed);
  const had = s.quiet.some((q) => q.key === key);
  const rule: QuietRule = { key, name: quietName(removed), at: now };
  const quiet = had ? s.quiet : [rule, ...s.quiet].slice(0, MAX_QUIET);
  return { state: { ...s, entries, quiet }, removed, index, rule: had ? null : rule };
}

/** Undo Not this: the entry back in its place, and the rule it added taken away. */
export function undoNotThis(s: JournalState, removed: JournalEntry, index: number, rule: QuietRule | null): JournalState {
  const entries = s.entries.some((e) => e.id === removed.id) ? s.entries : [...s.entries.slice(0, Math.max(0, index)), removed, ...s.entries.slice(Math.max(0, index))];
  const quiet = rule ? s.quiet.filter((q) => q.key !== rule.key) : s.quiet;
  return { ...s, entries: cap(entries), quiet };
}

/** Draft again about a room or arrangement. */
export const draftAgain = (s: JournalState, key: string): JournalState =>
  s.quiet.some((q) => q.key === key) ? { ...s, quiet: s.quiet.filter((q) => q.key !== key) } : s;

/** Forget everything in the journal (drafts, kept lines and rules). */
export const clearJournal = (): JournalState => emptyJournal();

// ---------------------------------------------------------------- actions an entry offers

/** The pane Redo repeats: the focused one with an address, else any with an address, else the focused one. */
export function redoPane(e: Pick<JournalEntry, "panes">): JournalPane | null {
  const withAddr = e.panes.filter((p) => p.address);
  return withAddr.find((p) => p.focus) ?? withAddr[0] ?? e.panes.find((p) => p.focus) ?? e.panes[0] ?? null;
}

/** Into a note: the entry as a quote with its links. "> 11:25 · Weekly plan with …" then "- Title: https://…". */
export function noteText(e: JournalEntry, clock: (t: number) => string): string {
  const lines = [`> ${entryLine(e, clock)}`];
  const links = e.panes.filter((p) => p.address);
  if (links.length) lines.push("", ...links.map((p) => `- ${p.title || p.appName}: ${p.address}`));
  return lines.join("\n");
}

/** Today's entries and the earlier kept ones, newest first. */
export function splitByDay(entries: readonly JournalEntry[], now: number): { today: JournalEntry[]; earlier: JournalEntry[] } {
  const midnight = startOfDay(now);
  return { today: entries.filter((e) => e.at >= midnight), earlier: entries.filter((e) => e.at < midnight) };
}

// ---------------------------------------------------------------- parsing

const str = (v: unknown, n: number): string | undefined => (typeof v === "string" ? v.slice(0, n) : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const isKeep = (v: unknown): v is KeepDays => v === 1 || v === 7 || v === 30;
const KINDS: readonly JournalKind[] = ["room", "split", "open", "gap"];

function parsePane(v: unknown): JournalPane | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const app = str(o.app, 200), view = str(o.view, 200);
  if (!app || !view) return null;
  const p: JournalPane = { app, view, appName: str(o.appName, 60) || app, title: str(o.title, MAX_TITLE) ?? "" };
  const address = cleanUrl(str(o.address, 2048));
  if (address) p.address = address;
  if (o.focus === true) p.focus = true;
  if (o.dock === true) p.dock = true;
  return p;
}

function parseEntry(v: unknown): JournalEntry | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const id = str(o.id, 40), at = num(o.at);
  const kind = KINDS.find((k) => k === o.kind);
  if (!id || at === undefined || !kind) return null;
  if (kind === "gap") return { id, at, until: num(o.until) ?? at, kind, panes: [], sig: "", sentence: "", state: "draft" };
  const panes = Array.isArray(o.panes) ? o.panes.slice(0, 5).flatMap((p) => { const x = parsePane(p); return x ? [x] : []; }) : [];
  if (!panes.length) return null;
  const e: JournalEntry = { id, at, until: num(o.until) ?? at, kind, panes, sig: str(o.sig, 400) ?? "", sentence: str(o.sentence, 400) ?? "", state: o.state === "kept" ? "kept" : "draft" };
  const roomId = str(o.roomId, 40);
  if (roomId) { e.roomId = roomId; e.roomName = str(o.roomName, 60) ?? ""; }
  const layout = o.layout ? parseSavedLayout(o.layout) : null;
  if (layout) e.layout = bareLayout(layout);
  if (!e.sentence) e.sentence = sentenceOf(e);
  if (e.state === "kept") {
    e.keptAt = num(o.keptAt) ?? at;
    e.keepFor = isKeep(o.keepFor) ? o.keepFor : DEFAULT_KEEP;
    e.keptBy = o.keptBy === "auto" ? "auto" : "you";
  }
  return e;
}

/** The stored journal: valid entries only, unique ids, newest first, at most MAX_ENTRIES. Anything else reads as empty. */
export function parseJournal(raw: unknown): JournalState {
  let v: unknown = raw;
  if (typeof raw === "string") { try { v = JSON.parse(raw); } catch { return emptyJournal(); } }
  if (!v || typeof v !== "object" || (v as { v?: unknown }).v !== JOURNAL_VERSION) return emptyJournal();
  const o = v as Record<string, unknown>;
  const seen = new Set<string>();
  const entries = (Array.isArray(o.entries) ? o.entries : []).flatMap((x) => {
    const e = parseEntry(x);
    if (!e || seen.has(e.id)) return [];
    seen.add(e.id);
    return [e];
  }).sort((a, b) => b.at - a.at);
  const quiet = (Array.isArray(o.quiet) ? o.quiet : []).flatMap((x) => {
    if (!x || typeof x !== "object") return [];
    const q = x as Record<string, unknown>;
    const key = str(q.key, 440), name = str(q.name, 120);
    return key && /^(room|sig):/.test(key) ? [{ key, name: name || "This arrangement", at: num(q.at) ?? 0 }] : [];
  }).slice(0, MAX_QUIET);
  return { v: JOURNAL_VERSION, entries: cap(entries), quiet };
}

/** JSON for storage, dropping the oldest entries while it is longer than `max` characters. */
export function serializeJournal(s: JournalState, max = MAX_STORED): string {
  let out = JSON.stringify(s);
  let entries = s.entries;
  while (out.length > max && entries.length) { entries = entries.slice(0, -1); out = JSON.stringify({ ...s, entries }); }
  return out;
}

export function parsePrefs(raw: unknown): JournalPrefs {
  let v: unknown = raw;
  if (typeof raw === "string") { try { v = JSON.parse(raw); } catch { return defaultPrefs(); } }
  if (!v || typeof v !== "object") return defaultPrefs();
  const o = v as Record<string, unknown>;
  return { keepAll: o.keepAll === true, keepFor: isKeep(o.keepFor) ? o.keepFor : DEFAULT_KEEP };
}
