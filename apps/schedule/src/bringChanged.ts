// What changed since last time, on the list of what to have ready (bring.ts, same switch): a note or a file that was written in after
// the last time of a repeating meeting, or after it was added, says so. The apps are asked through their own read-only actions, only
// about what the person put on the list, only while the list is on screen, and only when they are installed. Nothing is kept. Pure
// apart from the client it is given.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Brought } from "./bring";
import { ANSWER_MS, canAsk, type FindClient } from "./bringFind";
import { occurrenceOn } from "./meetingNotes";
import { addDays, dayFromKey, dayKey, indexOfDay, nthDay, type ScheduleEvent } from "./model";

const NOTE = "notes.get.v1", FOLDER = "files.list.v1";
/** Folders and notes asked about for one list. */
const ASK_MAX = 20;
const rec = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const time = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : null);
const folderOf = (path: string): string => path.replace(/\\/g, "/").split("/").slice(0, -1).join("/");
const noteOf = (b: Brought): string | null => (b.what.kind === "view" && b.what.app === "dev.mini.notes" && typeof b.what.params.noteId === "string" ? b.what.params.noteId : null);

const soon = <T,>(work: Promise<T>): Promise<T | null> => new Promise((done) => {
  const timer = setTimeout(() => done(null), ANSWER_MS);
  work.then((x) => { clearTimeout(timer); done(x); }, () => { clearTimeout(timer); done(null); });
});

/** When each of these was last written in, by its id; one that nobody can say it of is left out. */
export async function changedTimes(client: FindClient, items: readonly Brought[]): Promise<ReadonlyMap<string, number>> {
  const at = new Map<string, number>();
  const notes = items.filter((b) => noteOf(b) !== null).slice(0, ASK_MAX), files = items.filter((b) => b.what.kind === "file");
  if (notes.length + files.length === 0) return at;
  const can = await canAsk(client), folders = new Map<string, Brought[]>();
  for (const b of files) if (b.what.kind === "file") { const f = folderOf(b.what.path); folders.set(f, [...(folders.get(f) ?? []), b]); }
  await Promise.all([
    ...(can.has(NOTE) ? notes.map(async (b) => {
      const note = rec(rec(await soon(client.invoke(NOTE, { id: noteOf(b) })))?.note), t = note?.id === noteOf(b) ? time(note?.updatedAt) : null;
      if (t) at.set(b.id, t);
    }) : []),
    // A folder once, however many files of it are on the list.
    ...(can.has(FOLDER) ? [...folders].slice(0, ASK_MAX).map(async ([path, of]) => {
      const list = rec(await soon(client.invoke(FOLDER, { ...(path ? { path } : {}), includeHidden: true })))?.entries;
      if (!Array.isArray(list)) return;
      const times = new Map(list.flatMap((e): [string, number][] => { const r = rec(e), t = time(r?.mtime); return typeof r?.path === "string" && t ? [[r.path.replace(/\\/g, "/"), t]] : []; }));
      for (const b of of) { const t = b.what.kind === "file" ? times.get(b.what.path.replace(/\\/g, "/")) : undefined; if (t) at.set(b.id, t); }
    }) : []),
  ]);
  return at;
}

/** When the time before this one ended, for a repeating event; null for the first, and for an event that happens once. */
export function lastEnded(e: ScheduleEvent, day: string): number | null {
  const on = dayFromKey(day), n = (e.repeat ?? "none") === "none" || on === null ? null : indexOfDay(e, on);
  if (n === null) return null;
  // Skipped dates did not happen. Nobody skips more than a season in a row.
  for (let k = n - 1; k >= Math.max(0, n - 60); k--) { const at = occurrenceOn(e, dayKey(nthDay(e, k))); if (at) return at.end; }
  return null;
}

/** "Changed since Feb 5", or null: nothing is said of what is as it was. `last`: when the time before this one ended. */
export function changedSaid(b: Pick<Brought, "at">, changed: number | undefined, last: number | null, now: number): string | null {
  // What was added since last time is new here anyway, so only what happened to it after that counts.
  const added = last === null || b.at > last, since = added ? b.at + 60_000 : last;
  if (changed === undefined || changed <= since || changed > now + 60_000) return null;
  if (!added) return "Changed since last time";
  const today = dayFromKey(dayKey(now)) ?? now;
  return changed >= today ? "Changed today" : changed >= addDays(today, -1) ? "Changed yesterday" : `Changed ${new Date(changed).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
}

/** The times for a list on screen. Asked when the list changes and when the window is back in view (`again` counts up). */
export function useChanged(client: FindClient, items: readonly Brought[], again: number): ReadonlyMap<string, number> {
  const [times, setTimes] = useState<ReadonlyMap<string, number>>(new Map()), asked = useRef(0);
  const which = items.map((b) => b.id).join(" ");
  // The list is told apart by what is on it, not by the array it comes in.
  useEffect(() => {
    const mine = ++asked.current;
    if (items.length > 0) void changedTimes(client, items).then((t) => { if (asked.current === mine) setTimes(t); }, () => { /* nothing is said then */ });
    return () => { asked.current++; };
  }, [which, again]);
  return times;
}
