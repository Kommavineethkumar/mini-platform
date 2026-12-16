// Notification history, as pure functions (no signals, no storage): which of an app's toasts are kept in the inbox, how
// many, what is stored of them, how the rows are worded and what a row opens. `inboxApps.ts` feeds these.
//
// What is a notification here: a `toast` host event, which is what an app's `notify/toast` call becomes (CONTRACT § 7).
// That call is how an app or its worker tells the person something when its own view may not be on screen. Two things
// are left out: a toast with an Undo button (it confirms what the person just did, and its undo does not outlive it),
// and the in-pane `mini.ui.toast` (a bridge message from a view that is on screen, never a host event).

import { whenText } from "./inboxLogic";

/** At most this many notifications are kept for one app; the oldest of that app go first. */
export const APP_NOTES_PER_APP = 20;
/** At most this many are kept in all; the oldest go first. */
export const APP_NOTES_MAX = 100;
/** A notification's words are cut to this many characters. */
export const APP_NOTE_TEXT_MAX = 500;
const ID_MAX = 200;

/** One kept notification: what the toast showed (the app, the words, the time, the tone) and where its button led. */
export interface AppNote {
  id: string;
  appId: string;
  text: string;
  at: number;
  readAt: number | null;
  tone?: "error";
  /** The view of the app the toast's button opened. `params` are kept for this session only: they are never stored. */
  view?: { viewId?: string; slot?: string; params?: unknown };
  /** Read back from storage, and its view needed params that were not stored: the row opens the app itself. */
  bare?: boolean;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const time = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const short = (v: unknown): string | undefined => { const s = str(v); return s && s.length <= 128 ? s : undefined; };

/** A small, stable hash of the words (FNV-1a), so the same event gets the same id in every window. */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

const isUndo = (ev: Record<string, unknown>): boolean => !!obj(ev.undo)?.action || /^undo$/i.test(str(ev.action).trim());

/** The notification a host event is, or `null` when it is not one (see the top of this file). `now` stands in for a missing time. */
export function noteOf(event: unknown, now: number): AppNote | null {
  const ev = obj(event);
  if (ev?.type !== "toast") return null;
  const appId = str(ev.appId);
  const text = str(ev.text).trim().slice(0, APP_NOTE_TEXT_MAX);
  if (!appId || appId.length > ID_MAX || !text || isUndo(ev)) return null;
  const at = time(ev.at) ?? now;
  const note: AppNote = { id: `${appId}|${at}|${hash(text)}`, appId, text, at, readAt: null };
  if (ev.tone === "error") note.tone = "error";
  const v = obj(ev.view);
  // Only a view of the app that sent it (the host refuses any other; this is checked again, not trusted).
  if (v && (v.appId === undefined || v.appId === appId)) {
    const viewId = short(v.viewId);
    const slot = short(v.slot);
    const params = v.params ?? undefined;
    if (viewId || slot || params !== undefined) note.view = { ...(viewId ? { viewId } : {}), ...(slot ? { slot } : {}), ...(params !== undefined ? { params } : {}) };
  }
  return note;
}

/** The part of `GET /api/v1/notifications` the inbox reads: whether the per-app switches exist here, and the choices made. */
export interface KeepPrefs { supported: boolean; apps: Record<string, { enabled?: boolean }> }

/**
 * Whether an app's notifications are kept, by Settings > Notifications > "Notifications from each app": the person's
 * choice when there is one; with none, an app that came with Mini is kept and any other app only once it is allowed
 * (the host's rule, `Prefs::app_enabled`). `firstParty` is the host's word about the installed app (`firstParty` in
 * its app list), never a guess from the id: a sideloaded app can name itself `dev.mini.anything`.
 *
 * Until the switches have been read (`null`: the first read is still on its way, or it failed) nothing is kept: a
 * notification that arrives in that gap is still shown as a toast, it is only not stored. Where the host says the
 * switches are not offered (a Mini without a window), nobody could have allowed an app, so every app is kept.
 */
export function keepsFrom(prefs: KeepPrefs | null, appId: string, firstParty: boolean): boolean {
  if (!prefs) return false;
  const choice = prefs.apps[appId]?.enabled;
  if (choice !== undefined) return choice;
  if (!prefs.supported) return true;
  return firstParty;
}

const newestFirst = (a: AppNote, b: AppNote) => b.at - a.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Newest first, at most `APP_NOTES_PER_APP` for each app and `APP_NOTES_MAX` in all. */
function bounded(notes: readonly AppNote[]): AppNote[] {
  const perApp = new Map<string, number>();
  const out: AppNote[] = [];
  for (const n of [...notes].sort(newestFirst)) {
    const have = perApp.get(n.appId) ?? 0;
    if (have >= APP_NOTES_PER_APP) continue;
    perApp.set(n.appId, have + 1);
    out.push(n);
    if (out.length >= APP_NOTES_MAX) break;
  }
  return out;
}

/**
 * Keep one more. The same event (same id, as two windows both hear it) is not added twice; an app that repeats a line
 * the person has not read yet keeps one row, at the newest time, so a loop cannot fill the list.
 */
export function addNote(notes: readonly AppNote[], note: AppNote): AppNote[] {
  if (notes.some((n) => n.id === note.id)) return notes as AppNote[];
  const rest = notes.filter((n) => !(n.appId === note.appId && n.text === note.text && n.readAt === null && n.at <= note.at));
  return bounded([...rest, note]);
}

export const markNoteRead = (notes: readonly AppNote[], id: string, at: number): AppNote[] =>
  notes.map((n) => (n.id === id && n.readAt === null ? { ...n, readAt: at } : n));

export const clearNote = (notes: readonly AppNote[], id: string): AppNote[] => notes.filter((n) => n.id !== id);

export const appNotesUnread = (notes: readonly AppNote[]): number => notes.filter((n) => n.readAt === null).length;

/** What a row opens: the view the toast's button opened, else the app, as pressing Open on its notice does. */
export interface NoteTarget { appId: string; viewId?: string; slot?: string; params?: unknown }
export function noteTarget(n: AppNote): NoteTarget {
  if (n.bare || !n.view) return { appId: n.appId };
  return { appId: n.appId, ...(n.view.viewId ? { viewId: n.view.viewId } : {}), ...(n.view.slot ? { slot: n.view.slot } : {}), ...(n.view.params !== undefined ? { params: n.view.params } : {}) };
}

// ------------------------------------------------------------------ storage

/** What is written to this device: the words the notification showed, its app and times, and the view's name. Never params. */
export interface StoredNotes { v: 1; notes: Record<string, unknown>[] }

export function serializeNotes(notes: readonly AppNote[]): StoredNotes {
  return {
    v: 1,
    notes: bounded(notes).map((n) => {
      const needsParams = n.bare === true || n.view?.params !== undefined;
      return {
        id: n.id, appId: n.appId, text: n.text, at: n.at, readAt: n.readAt,
        ...(n.tone ? { tone: n.tone } : {}),
        ...(needsParams ? { bare: true } : n.view?.viewId || n.view?.slot ? { view: { ...(n.view.viewId ? { viewId: n.view.viewId } : {}), ...(n.view.slot ? { slot: n.view.slot } : {}) } } : {}),
      };
    }),
  };
}

/** Read what `serializeNotes` wrote. Anything else, and any row that is not whole, is left out; the caps hold here too. */
export function parseNotes(raw: unknown): AppNote[] {
  const o = obj(raw);
  if (o?.v !== 1 || !Array.isArray(o.notes)) return [];
  const out: AppNote[] = [];
  const seen = new Set<string>();
  for (const row of o.notes.slice(0, APP_NOTES_MAX * 4)) {
    const r = obj(row);
    if (!r) continue;
    const id = str(r.id);
    const appId = str(r.appId);
    const text = str(r.text).trim().slice(0, APP_NOTE_TEXT_MAX);
    const at = time(r.at);
    if (!id || id.length > ID_MAX * 2 || !appId || appId.length > ID_MAX || !text || at === null || seen.has(id)) continue;
    seen.add(id);
    const note: AppNote = { id, appId, text, at, readAt: time(r.readAt) };
    if (r.tone === "error") note.tone = "error";
    const v = obj(r.view);
    if (r.bare === true) note.bare = true;
    else if (v) {
      const viewId = short(v.viewId);
      const slot = short(v.slot);
      if (viewId || slot) note.view = { ...(viewId ? { viewId } : {}), ...(slot ? { slot } : {}) };
    }
    out.push(note);
  }
  return bounded(out);
}

// ------------------------------------------------------------------ rows

export interface AppNoteRow { id: string; note: AppNote; who: string; text: string; when: string; unread: boolean; error: boolean; label: string }
export interface AppNoteGroup { id: "new" | "earlier"; label: string; rows: AppNoteRow[] }

/** The name shown for an app that is no longer installed (its id is never a label). */
export const GONE_APP = "An app that was removed";

/** Unread rows first ("New"), then the rest ("Earlier"); each newest first. An empty group is left out. */
export function appGroups(notes: readonly AppNote[], nameOf: (appId: string) => string | null | undefined, now: number): AppNoteGroup[] {
  const rows = [...notes].sort(newestFirst).map((note): AppNoteRow => {
    const who = nameOf(note.appId) || GONE_APP;
    const when = whenText(note.at, now);
    const unread = note.readAt === null;
    return { id: note.id, note, who, text: note.text, when, unread, error: note.tone === "error", label: `${unread ? "Unread. " : ""}${note.tone === "error" ? "Problem. " : ""}${who}: ${note.text}${/[.!?]$/.test(note.text) ? "" : "."} ${when}.` };
  });
  const fresh = rows.filter((r) => r.unread);
  const earlier = rows.filter((r) => !r.unread);
  return [
    ...(fresh.length ? [{ id: "new" as const, label: "New", rows: fresh }] : []),
    ...(earlier.length ? [{ id: "earlier" as const, label: "Earlier", rows: earlier }] : []),
  ];
}
