// Half-remembered (labs.recall; docs/design/mini-vision/command.html#recall): a dated, on-device record of the pane
// layouts that stood on screen, so search can find "the Browser and Notes split, yesterday morning" and bring it back.
// Pure: the store (state/layoutRecallStore.ts) keeps the record in a signal and localStorage and passes it through these.
//
// The undo history (state/layoutHistory.ts) is a separate, unchanged 20-step list. This record sits beside it and is
// only written while the lab is on.
//
// What an entry keeps: which app and view stood in each column and the dock, how the columns were split, the workspace
// and room it was in, and when. Never page text. A view's title only when the person turned on "Keep titles too" in
// Settings › Privacy (`recallTitle`), and never for a private view, the Vault, or a mail, sign-in, bank or health page.
// A private view keeps nothing but its app and view ids. Who: the id of the app that sent or handed a view over, when the
// host or the shell stamped it (state/recallWho.ts), never a person or what was handed over.
import { CORE, type Mode, type ShellLayout, type ViewItem } from "./layout";
import { captureLayout, normalizeWeights, type SavedLayout } from "./savedLayouts";
import { senderOf } from "./recallWho";

/** A layout has to stand this long before it is recorded, so passing arrangements (a drag, a quick swap) leave nothing. */
export const RECALL_DWELL_MS = 10_000;
/** Entries older than this are dropped. */
export const RECALL_DAYS = 90;
const DAY = 86_400_000;
/** The most entries kept; the oldest go first. */
export const RECALL_MAX = 400;
/** The same layout seen again within this gap extends its entry instead of adding one. */
export const RECALL_MERGE_GAP_MS = 30 * 60_000;
export const RECALL_KEY = "mini.layoutRecall.v1";

export type RecallParams = Record<string, string | number | boolean>;
export interface RecallView {
  appId: string; viewId: string; /** The app's name when it was recorded (never a page title). */ app: string; params?: RecallParams;
  /** The title the view showed, kept only with "Keep titles too" on (`recallTitle` decides what may be kept). */
  title?: string;
  /**
   * The app that put the view on screen, when the host or the shell stamped it (an intent's sender, a hand-off's caller):
   * an app id only, never for a private view (state/recallWho.ts `senderOf`).
   */
  by?: string;
}
export interface RecallPane extends RecallView { col: number }
export interface RecallDock extends RecallView { size: number; span: "first" | "all" }
export interface RecallEntry {
  id: string;
  /** When it started standing, and when it was last seen on screen (ms since epoch). */
  at: number;
  until: number;
  workspace: string;
  workspaceName?: string;
  room?: string;
  mode: Mode;
  weights: number[];
  panes: RecallPane[];
  dock?: RecallDock;
  /** Recorded since who is kept: a view here with no `by` was opened by the person (state/recallWho.ts). */
  who?: true;
  /** What makes two layouts "the same" for de-duplication: shape, apps and views, workspace and room (not sizes to the pixel, not params). */
  sig: string;
}
export interface RecallRecord { readonly entries: readonly RecallEntry[] }
export const emptyRecall: RecallRecord = { entries: [] };

// ------------------------------------------------------------------ capturing

/** Where a layout stood: the workspace (id and name) and the room, if any. */
export interface RecallWhere { workspace: string; workspaceName?: string; room?: string }

/** Keys that can hold page content, a title or a search: never kept, whatever the view. */
const CONTENT_KEY = /text|content|body|html|selection|draft|prompt|title|query|search|^q$|snippet|message/i;
const MAX_STRING = 2048;

/** A view the person opened privately (a private window, an incognito tab). Such a view keeps no params at all. */
export function isPrivateView(i: { viewId: string; params?: unknown }): boolean {
  if (/private|incognito/i.test(i.viewId)) return true;
  const p = i.params;
  if (!p || typeof p !== "object") return false;
  const o = p as Record<string, unknown>;
  return o.private === true || o.incognito === true || o.privateWindow === true || o.ephemeral === true;
}

/** The params worth keeping to reopen a view: flat, short values only, no content keys, nothing for a private view. */
export function recallParams(i: { viewId: string; params?: unknown }): RecallParams | undefined {
  if (isPrivateView(i) || !i.params || typeof i.params !== "object" || Array.isArray(i.params)) return undefined;
  const out: RecallParams = {};
  for (const [k, v] of Object.entries(i.params as Record<string, unknown>)) {
    if (CONTENT_KEY.test(k)) continue;
    if (typeof v === "string" ? v.length <= MAX_STRING : typeof v === "number" ? Number.isFinite(v) : typeof v === "boolean") out[k] = v as string | number | boolean;
  }
  return Object.keys(out).length ? out : undefined;
}

// ------------------------------------------------------------------ titles ("Keep titles too")

/** The longest title kept; longer ones are cut. */
export const RECALL_TITLE_MAX = 120;
/** localStorage key of the "Keep titles too" choice (this device only, off until the person turns it on). */
export const RECALL_TITLES_KEY = "mini.layoutRecall.titles.v1";
/** Titles that name a mailbox, a sign-in, money or health, or that a private tab shows in place of its page: never kept. */
const TITLE_NEVER = /\b(private (tab|window|browsing)|incognito|accounts?|statements?|inbox|e-?mail|gmail|outlook|webmail|sign[ -]?in|sign[ -]?up|log[ -]?in|password|passcode|passkey|2fa|one[ -]time|verification|verify|bank|banking|account number|checkout|payment|billing|invoice|card|wallet|patient|mychart|prescription|diagnosis)\b/i;
/** Sites whose pages never give a title: mail, sign-in, banks and health (the Browser's never-store list keeps the rest). */
const HOST_NEVER = /(^|[.-])((online|net|e|web|mobile|my|secure|private)?bank(ing)?|mychart|patient-?portal|myhealth|health-?portal|e?mail|webmail|accounts|login|signin|auth|sso|paypal|stripe)([.-]|$)/i;
/** Apps whose titles are never kept, by the last part of the app id: the password manager. */
const APP_NEVER = new Set(["vault"]);

/**
 * The title a view may keep, or undefined: whitespace closed up, cut to `RECALL_TITLE_MAX`. Never for a core page, a
 * private view, the Vault, a page on a mail, sign-in, bank or health site, a title that names one of those, or one
 * holding a long run of digits (an account number or a code). A title that only repeats the app's name says nothing.
 */
export function recallTitle(i: { appId: string; viewId: string; params?: unknown }, raw: unknown, appName = ""): string | undefined {
  if (typeof raw !== "string" || i.appId === CORE || isPrivateView(i)) return undefined;
  if (APP_NEVER.has(i.appId.toLowerCase().split(".").pop() ?? "")) return undefined;
  const t = raw.replace(/\s+/g, " ").trim();
  if (t.length < 2 || t.toLowerCase() === appName.toLowerCase()) return undefined;
  if (TITLE_NEVER.test(t) || /\d[\d -]{5,}\d/.test(t)) return undefined;
  const p = i.params && typeof i.params === "object" ? Object.values(i.params as Record<string, unknown>) : [];
  for (const v of p) {
    const host = typeof v === "string" ? /^https?:\/\/([^/?#]+)/i.exec(v)?.[1] : undefined;
    if (host && HOST_NEVER.test(host.toLowerCase().replace(/:\d+$/, ""))) return undefined;
  }
  return t.length > RECALL_TITLE_MAX ? `${t.slice(0, RECALL_TITLE_MAX - 1)}…` : t;
}

/** The record with every kept title taken out ("Keep titles too" turned off). The same record when it held none. */
export function stripRecallTitles(r: RecallRecord): RecallRecord {
  const has = (v: RecallView | undefined) => v?.title !== undefined;
  if (!r.entries.some((e) => e.panes.some(has) || has(e.dock))) return r;
  const bare = <T extends RecallView>(v: T): T => { if (v.title === undefined) return v; const { title: _t, ...rest } = v; return rest as T; };
  return { entries: r.entries.map((e) => ({ ...e, panes: e.panes.map(bare), ...(e.dock ? { dock: bare(e.dock) } : {}) })) };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Two layouts are near-identical when this matches: sizes are compared to a tenth of a column, params not at all. */
export function recallSig(e: Pick<RecallEntry, "mode" | "weights" | "panes" | "dock" | "workspace" | "room">): string {
  const panes = e.panes.map((p) => `${p.col}:${p.appId}/${p.viewId}`).join(",");
  const dock = e.dock ? `${e.dock.appId}/${e.dock.viewId}@${e.dock.span}` : "";
  return [e.workspace, e.room ?? "", e.mode, e.weights.map(round1).join("/"), panes, dock].join("|");
}

/**
 * The entry a layout makes, or null when it has nothing worth recalling (no column and no docked view). `name` gives
 * an app's name for a view (the shell passes the manifest name; never a live page title).
 */
export function captureRecall(l: ShellLayout, o: { maxCols: Mode; now: number; where: RecallWhere; name: (i: ViewItem) => string; id: string; /** With "Keep titles too" on: the title a view shows now. */ title?: (i: ViewItem) => string | undefined;
  /** Keep who put each view on screen (`by`, and the entry's `who`): the layout record does, Desk Tape does not. */ who?: boolean }): RecallEntry | null {
  const s = captureLayout(l, o.maxCols, { id: o.id, name: "recall", kind: "bundle", pinned: false, now: o.now });
  const byView = (appId: string, viewId: string, slot: ViewItem["slot"]) => l.items.find((i) => i.slot === slot && i.appId === appId && i.viewId === viewId);
  const view = (appId: string, viewId: string, slot: ViewItem["slot"]): RecallView => {
    const item = byView(appId, viewId, slot) ?? { id: "", appId, viewId, slot };
    const params = recallParams(item);
    const app = o.name(item);
    const title = o.title ? recallTitle(item, o.title(item), app) : undefined;
    const by = !o.who || isPrivateView(item) ? undefined : senderOf(item);
    return { appId, viewId, app, ...(params ? { params } : {}), ...(title ? { title } : {}), ...(by ? { by } : {}) };
  };
  const panes = (s.panes ?? []).map((p) => ({ col: p.col, ...view(p.appId, p.viewId, "pane") }));
  const dock = s.dock?.appId && s.dock.viewId ? { ...view(s.dock.appId, s.dock.viewId, "dock"), size: s.dock.size, span: s.dock.span } : undefined;
  if (!panes.length && !dock) return null;
  const base = {
    id: o.id, at: o.now, until: o.now, workspace: o.where.workspace,
    ...(o.where.workspaceName ? { workspaceName: o.where.workspaceName } : {}),
    ...(o.where.room ? { room: o.where.room } : {}),
    mode: s.mode, weights: s.weights.map((w) => Math.round(w * 1000) / 1000), panes, ...(dock ? { dock } : {}), ...(o.who ? { who: true as const } : {}),
  };
  return { ...base, sig: recallSig(base) };
}

// ------------------------------------------------------------------ keeping

/** Drop entries past the 90 days (counted from when they were last seen) and anything over the cap. Oldest first. */
export function pruneRecall(r: RecallRecord, now: number): RecallRecord {
  const cutoff = now - RECALL_DAYS * DAY;
  // An entry dated more than a day ahead (a clock that was wrong, or a hand-edited store) would never age out: dropped too.
  const kept = r.entries.filter((e) => e.until >= cutoff && e.at <= now + DAY);
  const capped = kept.length > RECALL_MAX ? kept.slice(-RECALL_MAX) : kept;
  return capped.length === r.entries.length ? r : { entries: capped };
}

/**
 * Note that `e` is on screen now. The same layout as the newest entry, seen again within `RECALL_MERGE_GAP_MS`, extends
 * that entry (its time and its latest params) instead of adding one; anything else is a new entry. Then prunes.
 */
export function noteRecall(r: RecallRecord, e: RecallEntry, now: number): RecallRecord {
  const last = r.entries[r.entries.length - 1];
  if (last && last.sig === e.sig && now - last.until <= RECALL_MERGE_GAP_MS) {
    const merged: RecallEntry = { ...e, id: last.id, at: last.at, until: Math.max(last.until, now) };
    return pruneRecall({ entries: [...r.entries.slice(0, -1), merged] }, now);
  }
  return pruneRecall({ entries: [...r.entries, { ...e, until: Math.max(e.until, now) }] }, now);
}

/** Extend the newest entry to `now` when it is still the layout with signature `sig` (it has just left the screen). */
export function touchRecall(r: RecallRecord, sig: string, now: number): RecallRecord {
  const last = r.entries[r.entries.length - 1];
  if (!last || last.sig !== sig || now <= last.until) return r;
  return { entries: [...r.entries.slice(0, -1), { ...last, until: now }] };
}

const SAFE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const str = (v: unknown, max = 200) => (typeof v === "string" && v.length <= max ? v : undefined);
/** One stored view, re-checked (ids, the app's name, params through the same privacy rules). Desk Tape reads its record with it too. */
export function parseRecallView(v: unknown, keep: { titles?: boolean; who?: boolean } = {}): RecallView | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const appId = str(o.appId, 128), viewId = str(o.viewId, 128), app = str(o.app) ?? "";
  if (!appId || !viewId || !SAFE.test(appId) || !SAFE.test(viewId)) return null;
  const params = recallParams({ viewId, params: o.params });
  // Only the layout record keeps titles (Desk Tape never does), and a stored one is checked again by the same rules.
  const title = keep.titles ? recallTitle({ appId, viewId, params: o.params }, str(o.title, RECALL_TITLE_MAX + 1), app) : undefined;
  // Who (the layout record only): an app id other than the view's own, never kept for a private view.
  const by = keep.who ? str(o.by, 128) : undefined;
  const who = by && SAFE.test(by) && by !== appId && by !== CORE && !isPrivateView({ viewId, params: o.params }) ? by : undefined;
  return { appId, viewId, app, ...(params ? { params } : {}), ...(title ? { title } : {}), ...(who ? { by: who } : {}) };
}
/** Read a stored record defensively: anything malformed is dropped, the rest re-checked (privacy rules included). */
export function parseRecall(raw: unknown): RecallRecord {
  const list = raw && typeof raw === "object" && Array.isArray((raw as { entries?: unknown }).entries) ? (raw as { entries: unknown[] }).entries : [];
  const out: RecallEntry[] = [];
  for (const x of list) {
    if (!x || typeof x !== "object") continue;
    const o = x as Record<string, unknown>;
    const id = str(o.id, 64), at = o.at, until = o.until, mode = o.mode;
    if (!id || typeof at !== "number" || typeof until !== "number" || !(mode === 1 || mode === 2 || mode === 3)) continue;
    const weights = Array.isArray(o.weights) && o.weights.every((w) => typeof w === "number" && w > 0) ? (o.weights as number[]) : [];
    const panes = (Array.isArray(o.panes) ? o.panes : []).flatMap((p) => {
      const v = parseRecallView(p, { titles: true, who: true }); const col = (p as { col?: unknown })?.col;
      return v && typeof col === "number" && col >= 0 && col < 3 ? [{ col, ...v }] : [];
    });
    const dv = o.dock ? parseRecallView(o.dock, { titles: true, who: true }) : null;
    const d = o.dock as { size?: unknown; span?: unknown } | undefined;
    const dock = dv ? { ...dv, size: typeof d?.size === "number" ? d.size : 220, span: d?.span === "all" ? "all" as const : "first" as const } : undefined;
    if (!panes.length && !dock) continue;
    const base = {
      id, at, until: Math.max(at, until), workspace: str(o.workspace, 128) ?? "",
      ...(str(o.workspaceName) ? { workspaceName: str(o.workspaceName)! } : {}),
      ...(str(o.room) ? { room: str(o.room)! } : {}),
      mode, weights: weights.length === mode ? weights : normalizeWeights(Array.from({ length: mode }, () => 1)), panes, ...(dock ? { dock } : {}),
      ...(o.who === true ? { who: true as const } : {}),
    } as Omit<RecallEntry, "sig">;
    out.push({ ...base, sig: recallSig(base) });
  }
  out.sort((a, b) => a.at - b.at);
  return { entries: out };
}

// ------------------------------------------------------------------ searching

/** A stretch of time a query names: an absolute window and/or a part of the day (local hours, [from, to)). */
export interface TimeClue { word: string; from?: number; to?: number; hours?: [number, number] }

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const PARTS: Record<string, [number, number]> = { morning: [5, 12], afternoon: [12, 17], evening: [17, 22], night: [22, 5], tonight: [17, 29] };
const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const addDays = (t: number, n: number) => { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); };
/** Monday 00:00 of the week holding `t` (local time). */
const startOfWeek = (t: number) => { const s = startOfDay(t); const wd = (new Date(s).getDay() + 6) % 7; return addDays(s, -wd); };

/**
 * The time words in `query` that are cheap to read: today, yesterday, this week, last week, a weekday ("tuesday", "tue",
 * "last tuesday": the most recent one before today), and a part of the day (morning, afternoon, evening, night).
 * Returns the clues and the words left over.
 */
export function parseTimeWords(query: string, now: number): { clues: TimeClue[]; rest: string[] } {
  const words = query.toLowerCase().split(/[\s,]+/).filter(Boolean);
  const clues: TimeClue[] = [];
  const rest: string[] = [];
  const today = startOfDay(now);
  for (let k = 0; k < words.length; k++) {
    const w = words[k]!;
    const next = words[k + 1];
    if (w === "last" && next === "week") { const s = startOfWeek(now); clues.push({ word: "last week", from: addDays(s, -7), to: s }); k++; continue; }
    if (w === "this" && next === "week") { clues.push({ word: "this week", from: startOfWeek(now), to: addDays(today, 1) }); k++; continue; }
    if (w === "last" && next && weekdayOf(next) >= 0) continue; // "last tuesday": the weekday below reads it
    if (w === "today") { clues.push({ word: w, from: today, to: addDays(today, 1) }); continue; }
    if (w === "yesterday") { clues.push({ word: w, from: addDays(today, -1), to: today }); continue; }
    const wd = weekdayOf(w);
    if (wd >= 0) {
      const back = ((new Date(today).getDay() - wd + 7) % 7) || 7;
      const s = addDays(today, -back);
      clues.push({ word: WEEKDAYS[wd]!, from: s, to: addDays(s, 1) });
      continue;
    }
    const part = PARTS[w];
    if (part) { clues.push({ word: w, hours: part }); continue; }
    rest.push(w);
  }
  return { clues, rest };
}
function weekdayOf(w: string): number {
  if (w.length < 3) return -1;
  const plural = w.endsWith("s") && w.length > 4 ? w.slice(0, -1) : w; // "tuesdays"
  return WEEKDAYS.findIndex((d) => d === plural || (plural.length >= 3 && plural.length <= 4 && d.startsWith(plural)));
}

const inHours = (t: number, [a, b]: [number, number]) => {
  const h = new Date(t).getHours();
  return a < b ? h >= a && h < b : h >= a || h < b % 24;
};
/** Did the entry stand on screen during the clue's time? */
export function entryInTime(e: RecallEntry, c: TimeClue): boolean {
  if (c.from !== undefined && c.to !== undefined && !(e.at < c.to && e.until >= c.from)) return false;
  if (c.hours) {
    if (inHours(e.at, c.hours) || inHours(e.until, c.hours)) return true;
    // A layout that stood across the whole part of the day (e.g. 8:00 to 18:00 covers the afternoon).
    for (let t = e.at; t <= e.until; t += 3_600_000) if (inHours(t, c.hours)) return true;
    return false;
  }
  return true;
}

/** Words that say "a layout" and match every entry, so "layouts I had yesterday" reads like the time clue alone. */
const LAYOUT_WORDS = new Set(["layout", "layouts", "i", "had", "my", "setup", "split", "panes", "pane", "the", "with", "and", "in", "on", "from", "+", "beside", "next", "to", "bring", "back", "last", "arrangement", "room", "workspace"]);

/** Letters and digits of any script, so a title like "Müller 会議メモ" can be found by its own words. */
const wordsOf = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** The words an entry can be found by: its apps, its room, its workspace. */
export function entryWords(e: RecallEntry, appName: (appId: string, recorded: string) => string = (_a, r) => r): string[] {
  const names = [...e.panes, ...(e.dock ? [e.dock] : [])].flatMap((v) => [...wordsOf(appName(v.appId, v.app)), ...wordsOf(v.app)]);
  return [...new Set([...names, ...wordsOf(e.room ?? ""), ...wordsOf(e.workspaceName ?? "")])];
}
const wordHit = (q: string, words: readonly string[]) => words.some((w) => w.startsWith(q));

export interface RecallHit { entry: RecallEntry; /** What matched, for the result's line: "Browser, yesterday". */ matched: string[] }

/**
 * The recorded layouts a query finds, newest first, one per distinct layout (the newest time it stood that fits the
 * clues), at most `limit`. Every word must be read: a time word, an app, the room or workspace name, or a word like
 * "layout". A query with no time word and no app/room/workspace hit finds nothing, so "layouts" alone lists nothing.
 */
export function searchRecall(r: RecallRecord, query: string, now: number, o: { limit?: number; appName?: (appId: string, recorded: string) => string } = {}): RecallHit[] {
  const { clues, rest } = parseTimeWords(query, now);
  const named = rest.filter((w) => !LAYOUT_WORDS.has(w));
  if (!clues.length && !named.length) return [];
  const out: RecallHit[] = [];
  const seen = new Set<string>();
  for (let k = r.entries.length - 1; k >= 0 && out.length < (o.limit ?? 5); k--) {
    const e = r.entries[k]!;
    if (seen.has(e.sig)) continue;
    if (!clues.every((c) => entryInTime(e, c))) continue;
    const words = entryWords(e, o.appName);
    const toks = named.flatMap(wordsOf);
    if (!toks.every((t) => wordHit(t, words))) continue;
    seen.add(e.sig);
    out.push({ entry: e, matched: [...named, ...clues.map((c) => c.word)] });
  }
  return out;
}

// ------------------------------------------------------------------ restoring and describing

/** The entry as a bundle the saved-layout code can apply (`savedLayoutFor` / `bundleLayout`), so restore reuses that path. */
export function recallToSaved(e: RecallEntry): SavedLayout {
  return {
    id: e.id, name: "Layout I had", kind: "bundle", pinned: false, mode: e.mode, weights: [...e.weights],
    panes: e.panes.map((p) => ({ col: p.col, appId: p.appId, viewId: p.viewId, size: e.weights[p.col], ...(p.params ? { params: { ...p.params } } : {}) })),
    ...(e.dock ? { dock: { size: e.dock.size, span: e.dock.span, appId: e.dock.appId, viewId: e.dock.viewId, ...(e.dock.params ? { params: { ...e.dock.params } } : {}) } } : {}),
    createdAt: e.at, updatedAt: e.until,
  };
}

/** "Browser, Notes" (columns left to right, then the dock). */
export function recallApps(e: RecallEntry, appName: (appId: string, recorded: string) => string = (_a, r) => r): string {
  return [...e.panes, ...(e.dock ? [e.dock] : [])].map((v) => appName(v.appId, v.app) || (v.appId === CORE ? "Mini" : v.appId)).join(", ");
}

/** "Yesterday, 9:40 AM", "Tuesday, 14:05", "3 Nov, 9:40 AM": when the layout started standing, in local time. */
export function recallWhen(t: number, now: number, locale?: string): string {
  const clock = new Date(t).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  const day = startOfDay(t), today = startOfDay(now);
  if (day === today) return `Today, ${clock}`;
  if (day === addDays(today, -1)) return `Yesterday, ${clock}`;
  if (day > addDays(today, -7)) return `${new Date(t).toLocaleDateString(locale, { weekday: "long" })}, ${clock}`;
  return `${new Date(t).toLocaleDateString(locale, { day: "numeric", month: "short" })}, ${clock}`;
}

// ------------------------------------------------------------------ the clue form ("Layouts I had…")
//
// The second step of Half-remembered: instead of words, a few chips — which apps were open, roughly when, which room —
// that narrow the list live. Ranking is fuzzy (a layout with one of two apps, or seen a day outside the window, still
// shows, lower down) and explainable (each result says which clues fit and which did not). "Not it" hides a result for
// this search and is remembered on this device so the same layout ranks lower next time.
//
// Round ten, how sure: each picked clue is "maybe" (it only changes the order) until the person marks it "sure" (then it
// filters, so a layout that misses it leaves the list). Each result says which clues were sure and which maybe.

/** Roughly when: today, yesterday, the last 7 days, or before that. */
export type RecallWhenChip = "today" | "yesterday" | "week" | "earlier";
export const RECALL_WHEN_CHIPS: readonly { id: RecallWhenChip; label: string }[] = [
  { id: "today", label: "Today" }, { id: "yesterday", label: "Yesterday" }, { id: "week", label: "This week" }, { id: "earlier", label: "Earlier" },
];
/**
 * The chips picked, and (round ten) how sure the person is of each: a clue named in `sure` filters (a layout that misses it
 * leaves the list), every other picked clue is a maybe and only changes the order. Keys are `clueKey` values.
 */
export interface RecallClues { apps: readonly string[]; when?: RecallWhenChip; room?: string; workspace?: RecallWorkspaceClue; sure?: readonly string[] }
/**
 * The workspace a layout stood in, as a clue (SRC-20, "Search this workspace"): its id (an empty id is the default
 * workspace, never "every workspace") and the name the form shows. Like the others, a maybe only ranks; marked sure it
 * leaves out layouts recorded in any other workspace, so the clue form reads one workspace only until it is loosened.
 */
export interface RecallWorkspaceClue { id: string; name: string }
export const noClues: RecallClues = { apps: [] };

/** How sure the person is of one clue. */
export type ClueLevel = "sure" | "maybe";
/** The key a clue's level is kept under: `app:<id>`, `when`, `room` or `workspace`. */
export const clueKey = {
  app: (id: string) => `app:${id}`,
  when: "when",
  room: "room",
  workspace: "workspace",
} as const;
/** How sure the person is of the clue under `key` (maybe unless marked sure). */
export const clueLevel = (c: RecallClues, key: string): ClueLevel => (c.sure?.includes(key) ? "sure" : "maybe");
/** The clues with the one under `key` set to `level`. */
export function setClueLevel(c: RecallClues, key: string, level: ClueLevel): RecallClues {
  const rest = (c.sure ?? []).filter((k) => k !== key);
  const sure = level === "sure" ? [...rest, key] : rest;
  const { sure: _s, ...base } = c;
  return sure.length ? { ...base, sure } : base;
}
/** Drop levels kept for clues no longer picked (a chip that was unpicked forgets that it was sure). */
export function pruneClueLevels(c: RecallClues): RecallClues {
  if (!c.sure?.length) return c;
  const live = new Set(pickedClueKeys(c));
  const sure = c.sure.filter((k) => live.has(k));
  if (sure.length === c.sure.length) return c;
  const { sure: _s, ...base } = c;
  return sure.length ? { ...base, sure } : base;
}

/** "Not it" marks, by layout signature: how many times and when last. Kept on this device, capped. */
export interface NotItMark { n: number; at: number }
export type NotItMarks = Readonly<Record<string, NotItMark>>;
export const NOT_IT_KEY = "mini.layoutRecall.notIt.v1";
export const NOT_IT_MAX = 200;
/** Each "Not it" multiplies a layout's fit by this (so twice is 0.36): lower, never gone for good. */
export const NOT_IT_FACTOR = 0.6;

/** The window a "when" chip names, [from, to) in ms (local days; "This week" is the last 7 days including today). */
export function whenWindow(c: RecallWhenChip, now: number): [number, number] {
  const today = startOfDay(now), tomorrow = addDays(today, 1);
  switch (c) {
    case "today": return [today, tomorrow];
    case "yesterday": return [addDays(today, -1), today];
    case "week": return [addDays(today, -6), tomorrow];
    case "earlier": return [Number.NEGATIVE_INFINITY, addDays(today, -6)];
  }
}
/** 1 when the entry stood in the window, 0.5 when it stood within a day of it (the fuzzy edge), else 0. */
export function whenFit(e: RecallEntry, c: RecallWhenChip, now: number): number {
  const [from, to] = whenWindow(c, now);
  if (e.at < to && e.until >= from) return 1;
  const gap = e.until < from ? from - e.until : e.at - to;
  return gap <= DAY ? 0.5 : 0;
}

/**
 * The apps (id and current name), rooms and named workspaces seen in the record, most recently seen first: the chips the
 * form offers. A workspace is offered only under a name it was recorded with (its newest), so an unnamed one has no chip.
 */
export function recallChoices(r: RecallRecord, appName: (appId: string, recorded: string) => string = (_a, x) => x): { apps: { id: string; name: string }[]; rooms: string[]; workspaces: RecallWorkspaceClue[] } {
  const apps = new Map<string, string>();
  const rooms = new Set<string>();
  const workspaces = new Map<string, string>();
  for (let k = r.entries.length - 1; k >= 0; k--) {
    const e = r.entries[k]!;
    for (const v of [...e.panes, ...(e.dock ? [e.dock] : [])]) if (!apps.has(v.appId)) apps.set(v.appId, appName(v.appId, v.app) || v.appId);
    if (e.room) rooms.add(e.room);
    const ws = e.workspaceName?.trim();
    if (ws && !workspaces.has(e.workspace)) workspaces.set(e.workspace, ws);
  }
  return { apps: [...apps].map(([id, name]) => ({ id, name })), rooms: [...rooms], workspaces: [...workspaces].map(([id, name]) => ({ id, name })) };
}

/** Start the form from what was typed: time words set "when", app and room names set those chips. */
export function cluesFromQuery(query: string, r: RecallRecord, now: number, appName?: (appId: string, recorded: string) => string): RecallClues {
  const { clues, rest } = parseTimeWords(query, now);
  const ch = recallChoices(r, appName);
  const words = rest.filter((w) => !LAYOUT_WORDS.has(w)).flatMap(wordsOf);
  const apps = ch.apps.filter((a) => words.some((w) => wordsOf(a.name).some((n) => n.startsWith(w)))).map((a) => a.id);
  const room = ch.rooms.find((rm) => words.some((w) => wordsOf(rm).some((n) => n.startsWith(w))));
  let when: RecallWhenChip | undefined;
  for (const c of clues) {
    if (c.word === "today") when = "today";
    else if (c.word === "yesterday") when = "yesterday";
    else if (c.word === "this week") when = "week";
    else if (c.word === "last week") when = "earlier";
    else if (c.from !== undefined && when === undefined) when = c.from >= addDays(startOfDay(now), -6) ? (c.from === addDays(startOfDay(now), -1) ? "yesterday" : "week") : "earlier";
  }
  return { apps, ...(when ? { when } : {}), ...(room ? { room } : {}) };
}

export interface RankedRecall {
  entry: RecallEntry;
  /** 0..1 after any "Not it" down-ranking. */
  fit: number;
  /** Clue phrases that fit ("Browser and Notes", "yesterday", "room Write") and that did not. */
  fits: string[];
  misses: string[];
  /** The clues marked sure, all of which this layout fits (a layout that misses one is not listed). */
  sure: string[];
  /** The maybe clues it fits and the ones it misses: they only decide the order. */
  maybeFits: string[];
  maybeMisses: string[];
  notIt: number;
}

const and = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const WHEN_WORD: Record<RecallWhenChip, string> = { today: "today", yesterday: "yesterday", week: "this week", earlier: "earlier" };

/** A result's line saying which clues it fits and how sure each was: "Sure: Browser. Maybe, fits: yesterday. Maybe, missed: no Notes." */
export function clueLine(r: Pick<RankedRecall, "sure" | "maybeFits" | "maybeMisses">): string {
  return [
    r.sure.length ? `Sure: ${r.sure.join(", ")}.` : "",
    r.maybeFits.length ? `Maybe, fits: ${r.maybeFits.join(", ")}.` : "",
    r.maybeMisses.length ? `Maybe, missed: ${r.maybeMisses.join(", ")}.` : "",
  ].filter(Boolean).join(" ");
}

/**
 * The layouts the clues point to, best first, one per distinct layout (its newest time that fits best). With no clue set,
 * the newest distinct layouts. A clue marked sure filters: a layout that misses it is left out (a sure time needs the
 * layout inside the window, not a day off it; sure apps must all have been open). A maybe clue never leaves a layout out;
 * it only ranks: each counts the same, an app clue by the share of the maybe apps the layout had, a time a day off by half.
 * `hidden` (signatures marked "Not it" in this search) never shows; `notIt` (marks from earlier searches) lowers the fit
 * by `NOT_IT_FACTOR` per mark. Ties go to the more recent.
 */
export function rankRecall(r: RecallRecord, clues: RecallClues, now: number, o: { limit?: number; appName?: (appId: string, recorded: string) => string; hidden?: ReadonlySet<string>; notIt?: NotItMarks } = {}): RankedRecall[] {
  const name = (id: string) => {
    for (let k = r.entries.length - 1; k >= 0; k--) {
      const v = [...r.entries[k]!.panes, ...(r.entries[k]!.dock ? [r.entries[k]!.dock!] : [])].find((x) => x.appId === id);
      if (v) return (o.appName ? o.appName(v.appId, v.app) : v.app) || id;
    }
    return id;
  };
  const sureApps = clues.apps.filter((a) => clueLevel(clues, clueKey.app(a)) === "sure");
  const maybeApps = clues.apps.filter((a) => clueLevel(clues, clueKey.app(a)) === "maybe");
  const whenSure = !!clues.when && clueLevel(clues, clueKey.when) === "sure";
  const roomSure = !!clues.room && clueLevel(clues, clueKey.room) === "sure";
  const ws = clues.workspace;
  const wsSure = !!ws && clueLevel(clues, clueKey.workspace) === "sure";
  const best = new Map<string, RankedRecall>();
  for (let k = r.entries.length - 1; k >= 0; k--) {
    const e = r.entries[k]!;
    if (o.hidden?.has(e.sig)) continue;
    let sum = 0, weight = 0;
    const sure: string[] = [], maybeFits: string[] = [], maybeMisses: string[] = [];
    const have = new Set([...e.panes, ...(e.dock ? [e.dock] : [])].map((v) => v.appId));
    if (sureApps.length) {
      if (!sureApps.every((a) => have.has(a))) continue;
      sum += 1; weight += 1;
      sure.push(and(sureApps.map(name)));
    }
    if (maybeApps.length) {
      const hit = maybeApps.filter((a) => have.has(a)), miss = maybeApps.filter((a) => !have.has(a));
      sum += hit.length / maybeApps.length; weight += 1;
      if (hit.length) maybeFits.push(and(hit.map(name)));
      if (miss.length) maybeMisses.push(`no ${and(miss.map(name))}`);
    }
    if (clues.when) {
      const f = whenFit(e, clues.when, now);
      if (whenSure && f < 1) continue;
      sum += f; weight += 1;
      if (whenSure) sure.push(WHEN_WORD[clues.when]);
      else if (f === 1) maybeFits.push(WHEN_WORD[clues.when]);
      else maybeMisses.push(f > 0 ? `a day off ${WHEN_WORD[clues.when]}` : `not ${WHEN_WORD[clues.when]}`);
    }
    if (clues.room) {
      const f = e.room === clues.room ? 1 : 0;
      if (roomSure && !f) continue;
      sum += f; weight += 1;
      if (roomSure) sure.push(`room ${clues.room}`);
      else if (f) maybeFits.push(`room ${clues.room}`);
      else maybeMisses.push(e.room ? `room ${e.room}, not ${clues.room}` : "no room");
    }
    if (ws) {
      const f = e.workspace === ws.id ? 1 : 0;
      if (wsSure && !f) continue;
      sum += f; weight += 1;
      if (wsSure) sure.push(workspacePhrase(ws.name));
      else if (f) maybeFits.push(workspacePhrase(ws.name));
      else maybeMisses.push(`${workspacePhrase(e.workspaceName?.trim() || "another workspace")}, not ${ws.name}`);
    }
    const raw = weight ? sum / weight : 1;
    const marks = o.notIt?.[e.sig]?.n ?? 0;
    const fit = raw * NOT_IT_FACTOR ** marks;
    const prev = best.get(e.sig);
    if (prev && prev.fit >= fit) continue;
    best.set(e.sig, { entry: e, fit, fits: [...sure, ...maybeFits], misses: maybeMisses, sure, maybeFits, maybeMisses, notIt: marks });
  }
  return [...best.values()]
    .sort((a, b) => b.fit - a.fit || b.entry.at - a.entry.at)
    .slice(0, o.limit ?? 8);
}

// ------------------------------------------------------------------ loosening the weakest clue (round thirteen)
//
// When "Not it" has hidden every result shown, or the clues leave nothing, the form offers one line: "Nothing left.
// Loosen “yesterday”?". Loosening turns a sure clue into a maybe, or drops a maybe clue. Only on the person's press, and
// one more press puts it back. Layouts hidden by "Not it" stay hidden for this search either way.

/** The clues picked, in the form's order: apps, then when, then the room, then the workspace. */
export function pickedClueKeys(c: RecallClues): string[] {
  return [...c.apps.map(clueKey.app), ...(c.when ? [clueKey.when] : []), ...(c.room ? [clueKey.room] : []), ...(c.workspace ? [clueKey.workspace] : [])];
}

/** How a result's line names a workspace clue: "in Design". */
export const workspacePhrase = (name: string): string => `in ${name}`;

/** How a loosening line names a clue: the app's name, "yesterday", "room Write", "workspace Design". */
export function clueName(c: RecallClues, key: string, appName: (appId: string) => string = (id) => id): string {
  if (key === clueKey.when) return c.when ? WHEN_WORD[c.when] : "";
  if (key === clueKey.room) return c.room ? `room ${c.room}` : "";
  if (key === clueKey.workspace) return c.workspace ? `workspace ${c.workspace.name}` : "";
  return appName(key.slice("app:".length));
}

/** The clues with the one under `key` loosened: a sure clue becomes a maybe, a maybe clue is dropped. */
export function loosenClue(c: RecallClues, key: string): RecallClues {
  if (clueLevel(c, key) === "sure") return setClueLevel(c, key, "maybe");
  if (key === clueKey.when) { const { when: _w, ...rest } = c; return pruneClueLevels(rest); }
  if (key === clueKey.room) { const { room: _r, ...rest } = c; return pruneClueLevels(rest); }
  if (key === clueKey.workspace) { const { workspace: _ws, ...rest } = c; return pruneClueLevels(rest); }
  const id = key.slice("app:".length);
  return pruneClueLevels({ ...c, apps: c.apps.filter((a) => a !== id) });
}

/** The clue a loosening would change, what it becomes, the clues after, and how many layouts that brings back. */
export interface Loosening { key: string; to: "maybe" | "drop"; clues: RecallClues; /** Layouts this clue alone left out (0 for a maybe). */ ruledOut: number; back: number }

/** Only the clue under `key`, at its level: what it alone lets through. */
function onlyClue(c: RecallClues, key: string): RecallClues {
  const sure = clueLevel(c, key) === "sure" ? { sure: [key] } : {};
  if (key === clueKey.when) return { apps: [], ...(c.when ? { when: c.when } : {}), ...sure };
  if (key === clueKey.room) return { apps: [], ...(c.room ? { room: c.room } : {}), ...sure };
  if (key === clueKey.workspace) return { apps: [], ...(c.workspace ? { workspace: c.workspace } : {}), ...sure };
  return { apps: [key.slice("app:".length)], ...sure };
}

/**
 * The weakest clue to loosen when nothing is left to show: a maybe first (dropped), then the sure clue that ruled out the
 * most layouts (made a maybe). Only a loosening that brings at least one layout back is offered: a maybe never leaves a
 * layout out, so dropping one helps only once ranking can change what is listed. Layouts in `hidden` ("Not it" in this
 * search) stay hidden and are not counted. Null when nothing can be loosened or no loosening brings anything back.
 */
export function weakestClue(r: RecallRecord, clues: RecallClues, now: number, o: { hidden?: ReadonlySet<string>; notIt?: NotItMarks; appName?: (appId: string, recorded: string) => string } = {}): Loosening | null {
  const opts = { hidden: o.hidden, notIt: o.notIt, appName: o.appName, limit: Number.POSITIVE_INFINITY };
  const count = (c: RecallClues) => rankRecall(r, c, now, opts).length;
  const keys = pickedClueKeys(clues);
  const tryKey = (key: string, ruledOut: number): Loosening | null => {
    const next = loosenClue(clues, key);
    const back = count(next);
    return back > 0 ? { key, to: clueLevel(clues, key) === "sure" ? "maybe" : "drop", clues: next, ruledOut, back } : null;
  };
  for (const key of keys.filter((k) => clueLevel(clues, k) === "maybe")) { const l = tryKey(key, 0); if (l) return l; }
  const total = count(noClues);
  const sure = keys.filter((k) => clueLevel(clues, k) === "sure")
    .map((key) => ({ key, ruledOut: total - count(onlyClue(clues, key)) }))
    .sort((a, b) => b.ruledOut - a.ruledOut);
  for (const s of sure) { const l = tryKey(s.key, s.ruledOut); if (l) return l; }
  return null;
}

/**
 * After "Not it" in the clue form, while layouts are still left (command.html#recall: "Not it loosens your weakest clue
 * instead of starting over"; the sketch's `notItLoosening` in state/recallSketch.ts does the same for one thing): the one
 * sure clue whose loosening, made a maybe, adds the most layouts that do not fit now. A maybe only ranks, so it is never
 * offered, and nothing is dropped this way. `back` counts only layouts new to the list: ones already fitting, and ones in
 * `hidden` (said "Not it" in this search), are not counted. On a tie, the clue picked first. Null when no sure clue adds
 * any. It only offers; the clues change on the person's press (frame/RecallClue.tsx).
 */
export function notItClueLoosening(r: RecallRecord, clues: RecallClues, now: number, o: { hidden?: ReadonlySet<string>; notIt?: NotItMarks; appName?: (appId: string, recorded: string) => string } = {}): Loosening | null {
  const sure = pickedClueKeys(clues).filter((k) => clueLevel(clues, k) === "sure");
  if (!sure.length) return null;
  const opts = { hidden: o.hidden, notIt: o.notIt, appName: o.appName, limit: Number.POSITIVE_INFINITY };
  const fitting = new Set(rankRecall(r, clues, now, opts).map((x) => x.entry.sig));
  const total = rankRecall(r, noClues, now, opts).length;
  let best: Loosening | null = null;
  for (const key of sure) {
    const next = setClueLevel(clues, key, "maybe");
    const back = rankRecall(r, next, now, opts).filter((x) => !fitting.has(x.entry.sig)).length;
    if (back && (!best || back > best.back)) best = { key, to: "maybe", clues: next, ruledOut: total - rankRecall(r, onlyClue(clues, key), now, opts).length, back };
  }
  return best;
}
/** The offer after "Not it": "Not that one? Make “yesterday” a maybe and 2 more layouts fit." */
export const notItClueOffer = (name: string, back: number): string => `Not that one? Make “${name}” a maybe and ${back} more layout${back === 1 ? " fits" : "s fit"}.`;

/** The offer: "Nothing left. Loosen “yesterday”?" */
export const loosenOffer = (name: string): string => `Nothing left. Loosen “${name}”?`;
/** What a loosening did, said after the press: "Made “yesterday” a maybe." or "Dropped “Notes”." */
export const loosenedLine = (name: string, to: Loosening["to"]): string => (to === "maybe" ? `Made “${name}” a maybe.` : `Dropped “${name}”.`);

/** Add one "Not it" mark for layout `sig`. Keeps the newest `NOT_IT_MAX` marks. */
export function markNotIt(m: NotItMarks, sig: string, now: number): NotItMarks {
  const next: Record<string, NotItMark> = { ...m, [sig]: { n: (m[sig]?.n ?? 0) + 1, at: now } };
  const keys = Object.keys(next);
  if (keys.length <= NOT_IT_MAX) return next;
  const keep = keys.sort((a, b) => next[b]!.at - next[a]!.at).slice(0, NOT_IT_MAX);
  return Object.fromEntries(keep.map((k) => [k, next[k]!]));
}
/** Read stored marks defensively; marks for layouts no longer in the record are dropped. */
export function parseNotIt(raw: unknown, r?: RecallRecord): NotItMarks {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const sigs = r ? new Set(r.entries.map((e) => e.sig)) : null;
  const out: Record<string, NotItMark> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const o = v as { n?: unknown; at?: unknown } | null;
    if (k.length > 2048 || !o || typeof o.n !== "number" || typeof o.at !== "number" || !(o.n >= 1)) continue;
    if (sigs && !sigs.has(k)) continue;
    out[k] = { n: Math.min(10, Math.floor(o.n)), at: o.at };
  }
  return out;
}

// ------------------------------------------------------------------ forget this layout (round fifty-one)
//
// The hub's "a visible switch and a clear-all", one layout at a time: "Forget" on a result in Layouts I had takes every
// kept time of that layout (the same signature, since the list shows one row per signature) out of the record on this
// device, with its "Not it" mark. Only on the person's press. While the form stays open the taken entries are held in
// memory only, so Undo can put them back; once it closes they are gone.

/** The record without every kept time of the layout with signature `sig`, and the entries taken out (oldest first). */
export function forgetRecallSig(r: RecallRecord, sig: string): { record: RecallRecord; gone: RecallEntry[] } {
  const gone = r.entries.filter((e) => e.sig === sig);
  if (!gone.length) return { record: r, gone };
  return { record: { entries: r.entries.filter((e) => e.sig !== sig) }, gone };
}

/** Undo a forget: put `gone` back in time order, skipping any id the record holds again, then prune as usual. */
export function unforgetRecall(r: RecallRecord, gone: readonly RecallEntry[], now: number): RecallRecord {
  const ids = new Set(r.entries.map((e) => e.id));
  const back = gone.filter((e) => !ids.has(e.id));
  if (!back.length) return r;
  const entries = [...r.entries, ...back].sort((a, b) => a.at - b.at);
  return pruneRecall({ entries }, now);
}

/** Said after the press: "Forgot Browser, Notes from your layout history (kept 3 times)." */
export const forgotLine = (apps: string, n: number): string => `Forgot ${apps} from your layout history${n > 1 ? ` (kept ${n} times)` : ""}.`;
