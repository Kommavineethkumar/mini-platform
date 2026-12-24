// The way back from a note to what it was made of in another app: a task, a chat, a check-in ("Send to…", CONTRACT § 3.8 `back`).
// The note's own text says where it came from in words, for anyone who reads it; how to open that thing again is kept beside the
// note on this device, never in the text or in a note a team shares, since it only means something here.
import { mini, parseIntentBack } from "@mini/sdk";
import { wayKey } from "./board/send";
import { MEETING_KEY, meetingBook, meetingDay } from "./meeting/record";

const MOST = 12;

/** `app` is the sender's id as Mini said it, `name` what a person calls it. */
export interface Way { app: string; name: string; title: string; view: string; params: Record<string, unknown> }

const words = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
export function waysOf(raw: unknown): Way[] {
  const list = (raw as { list?: unknown } | null)?.list;
  return (Array.isArray(list) ? list : []).flatMap((v): Way[] => {
    const w = (typeof v === "object" && v !== null ? v : {}) as Record<string, unknown>, back = parseIntentBack({ view: w.view, params: w.params });
    const app = typeof w.app === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(w.app) ? w.app : "", name = words(w.name, 40);
    return app && name && back ? [{ app, name, title: words(w.title, 160), view: back.view, params: back.params }] : [];
  });
}
const same = (a: Way, b: Way) => a.app === b.app && a.view === b.view && JSON.stringify(a.params) === JSON.stringify(b.params);

/** The event a note was made for with "Take notes" in Schedule, from the ids kept of it (meeting/record.ts): Schedule opens it on that day. */
export function eventWay(meetings: unknown, noteId: string): Way | null {
  const m = meetingBook(meetings).filter((r) => r.noteId === noteId).pop(), eventId = (m?.series ?? m?.key ?? "").replace(/^me:/, "");
  return m && eventId ? { app: "dev.mini.schedule", name: "Schedule", title: "", view: "main", params: { eventId, day: meetingDay(m) } } : null;
}

export async function readWays(noteId: string, workspace?: string): Promise<Way[]> {
  const read = (key: string) => mini.kv.get(key, workspace).catch(() => null);
  try {
    const [kept, meetings] = await Promise.all([read(wayKey(noteId)), read(MEETING_KEY)]), event = eventWay(meetings, noteId);
    return [...(event ? [event] : []), ...waysOf(kept)];
  } catch { return []; }
}
/** Keep it, newest first, or (`false`) take back the one that was just kept. Never a reason for a save to fail. */
export async function keepWay(noteId: string, way: Way, keep: boolean, workspace?: string): Promise<void> {
  try {
    const others = waysOf(await mini.kv.get(wayKey(noteId), workspace)).filter((w) => !same(w, way));
    await mini.kv.set(wayKey(noteId), { v: 1, list: (keep ? [way, ...others] : others).slice(0, MOST) }, workspace);
  } catch { /* the note says where it came from; only the press that opens it is not there */ }
}
