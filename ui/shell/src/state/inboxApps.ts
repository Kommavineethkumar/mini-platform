// Notification history: the notifications apps sent, kept in the inbox until they are read or cleared. The shell hears
// them as the host's `toast` events (an app's `notify/toast` call); nothing new is asked of the host or of any app. The
// rules (which toasts count, the caps, what is stored) are in `inboxAppsLogic.ts`.
//
// Kept on this device only (localStorage), so the list is there after a restart: the words the notification showed, its
// app and its times. What its button carried (a view's params) stays in memory for this session and is never written.
// With Do Not Disturb on, a kept notification is not raised as a toast; a quiet hour or a focus block holds the toast
// through the same gate it always did, and the notification is kept here all the same.

import { computed, signal } from "@preact/signals";
import type { MiniEvent } from "@mini/types";
import { api } from "../api/client";
import { inboxOpen } from "./inbox";
import { addNote, appNotesUnread, clearNote, keepsFrom, markNoteRead, noteOf, noteTarget, parseNotes, serializeNotes, type AppNote, type KeepPrefs } from "./inboxAppsLogic";
import { notificationsOf } from "./notificationsLogic";
import { dnd, dndNow, wireProactive } from "./proactive";
import { apps, eventTaps, openView, setToastGate, type OpenRequest } from "./store";

/** Where the list is kept on this device. */
export const APP_NOTES_KEY = "mini.inbox.apps.v1";

export const appNotes = signal<AppNote[]>([]);
/** How many are unread: added to the bell's count. */
export const appNotesCount = computed(() => appNotesUnread(appNotes.value));

const local = (): Storage | undefined => { try { return typeof localStorage === "undefined" ? undefined : localStorage; } catch { return undefined; } };

/** Where each of this session's notifications opens (a view and its params), by id: never stored. */
const views = new Map<string, NonNullable<AppNote["view"]>>();
const withViews = (notes: AppNote[]): AppNote[] => notes.map((n) => {
  const v = views.get(n.id);
  if (!v) return n;
  const { bare: _bare, ...rest } = n;
  return { ...rest, view: v };
});

/** The last write did not take (private mode, or storage is full): the list in memory is the one to go on from. */
let unsaved = false;

/** The list as storage has it (another window may have changed it), or the one in memory when storage cannot be used. */
function current(): AppNote[] {
  if (unsaved) return appNotes.peek();
  let raw: string | null;
  try { raw = local()?.getItem(APP_NOTES_KEY) ?? null; } catch { return appNotes.peek(); }
  if (raw === null) return local() ? [] : appNotes.peek();
  try { return withViews(parseNotes(JSON.parse(raw))); } catch { return []; }
}

function change(fn: (notes: AppNote[]) => AppNote[]): void {
  const before = wired ? current() : appNotes.peek();
  const next = fn(before);
  appNotes.value = next;
  // nothing changed (the same event heard twice, a row already read): the list is only brought up to date
  if (next === before) return;
  for (const id of views.keys()) if (!next.some((n) => n.id === id)) views.delete(id);
  try {
    if (next.length) local()?.setItem(APP_NOTES_KEY, JSON.stringify(serializeNotes(next)));
    else local()?.removeItem(APP_NOTES_KEY);
    unsaved = false;
  } catch { unsaved = true; /* private mode or full: kept for this session */ }
}

let prefs: KeepPrefs | null = null;
/** Did this app come with Mini? The host says so in its app list; an app that is not in the list did not. */
const cameWithMini = (appId: string): boolean => apps.peek().some((a) => a.id === appId && a.firstParty === true);
/**
 * Read the per-app switches (Settings > Notifications). A host that cannot say leaves what was last read; before the
 * first good read there is nothing to go on, and nothing is kept (`keepsFrom`).
 */
export async function loadAppNotePrefs(): Promise<void> {
  try {
    const info = notificationsOf(await api.notifications());
    prefs = { supported: info.supported, apps: info.apps };
  } catch { /* offline or an older host: keep what we know */ }
}

/** The toast of the notification being kept quietly right now (Do Not Disturb): the gate below takes exactly that one. */
let quietly: { app: string; text: string } | null = null;

function hear(ev: MiniEvent): void {
  if (ev.type === "settings.changed") {
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.some((k) => typeof k === "string" && k.startsWith("notifications."))) void loadAppNotePrefs();
    return;
  }
  if (ev.type !== "toast") return;
  const now = Date.now();
  const note = noteOf(ev, now);
  if (!note || !keepsFrom(prefs, note.appId, cameWithMini(note.appId))) return;
  if (note.view) views.set(note.id, note.view);
  change((notes) => addNote(notes, note));
  dndNow.value = now;
  if (dnd.peek() && typeof ev.text === "string") {
    const mark = { app: note.appId, text: ev.text };
    quietly = mark;
    queueMicrotask(() => { if (quietly === mark) quietly = null; });
  }
}

const onStorage = (e: StorageEvent) => { if (e.key === APP_NOTES_KEY || e.key === null) appNotes.value = current(); };

let wired = false;
/** Start keeping notifications: read what this device has, then listen. Safe to call twice. */
export function wireAppNotes(): void {
  if (wired) return;
  wired = true;
  appNotes.value = current();
  wireProactive();
  void loadAppNotePrefs();
  eventTaps.add(hear);
  // Event taps run before the store raises the toast, so the mark is set by the time the gate is asked.
  setToastGate({
    notice: (item) => {
      const q = quietly;
      if (!q || item.source?.app !== q.app || item.source.item || item.text !== q.text) return false;
      quietly = null;
      return true;
    },
    missed: () => false,
  }, "inbox");
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
}

export function markAppNoteRead(id: string): void { change((notes) => markNoteRead(notes, id, Date.now())); }
export function clearAppNote(id: string): void { change((notes) => clearNote(notes, id)); }
/** "Clear all": every kept notification goes, read or not, from the list and from this device. */
export function clearAppNotes(): void { change(() => []); }

/** Open what the notification's toast would have opened (its view, else the app), mark it read and close the inbox. */
export function openAppNote(id: string): void {
  const note = appNotes.peek().find((n) => n.id === id);
  if (!note) return;
  // no id: the app or its view is not there, and `openView` has said so; the row stays as it is
  if (openView(noteTarget(note) as OpenRequest) === null) return;
  inboxOpen.value = false;
  markAppNoteRead(id);
}

/** Tests only: forget everything in memory and stop listening (storage is left as it is). */
export function resetAppNotesForTest(): void {
  eventTaps.delete(hear);
  setToastGate(null, "inbox");
  if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  wired = false;
  unsaved = false;
  prefs = null;
  quietly = null;
  views.clear();
  appNotes.value = [];
}
