// Reminders that came and that nobody has answered yet, for the launcher's one row before anything is typed (state/nextUp.ts).
// Kept in this window's memory only and never written down, so the floating launcher, a window of its own, has none.
import { signal, type ReadonlySignal } from "@preact/signals";
import type { ReminderAbout } from "@mini/types/reminderAbout";
import { NOTICE_MS } from "./reminderTimersModel";

export interface Went { text: string; at: number; /** What it opens, kept when it is set again. */ about?: ReminderAbout }
export const wentOff = signal<readonly Went[]>([]);
/** One from half a day ago is history. */
export const WENT_MS = 12 * 60 * 60_000;
const WENT_MOST = 20;

export const stillWaits = (w: Went, now: number): boolean => w.at <= now && now - w.at < WENT_MS;
export function dealtWith(w: Went): void { wentOff.value = wentOff.peek().filter((x) => x.text !== w.text || x.at !== w.at); }
export function waitsAgain(w: Went): void { wentOff.value = [...wentOff.peek().filter((x) => x.text !== w.text), w].sort((a, b) => a.at - b.at).slice(-WENT_MOST); }

/**
 * A reminder has just come, shown as notice `id`. Its notice put away, or answered, before its minute is over was read by the
 * person; one that ran out, was pushed off by newer ones, or was never shown (Do not disturb) still waits.
 */
export function noteWentOff(what: Pick<Went, "text" | "about">, id: number, notices: ReadonlySignal<readonly { id: number }[]>, now = Date.now()): void {
  const w: Went = { ...what, at: now }, most = 4;
  waitsAgain(w);
  if (!notices.peek().some((t) => t.id === id)) return;
  const stop = notices.subscribe((all) => {
    if (all.some((t) => t.id === id)) return;
    if (Date.now() - now < NOTICE_MS - 500 && all.length < most) dealtWith(w);
    queueMicrotask(() => stop());
  });
}

/** One that repeats every few minutes or hours is a habit: it comes again by itself, so it never waits. `out`: the app's list of reminders. */
export function dropHabits(out: unknown): void {
  const list = (out as { reminders?: unknown } | null | undefined)?.reminders;
  if (!Array.isArray(list) || !wentOff.peek().length) return;
  const habits = new Set(list.flatMap((r: { text?: unknown; every?: unknown } | null) => (typeof r?.every === "string" && /[mh]$/.test(r.every) ? [r.text] : [])));
  const next = wentOff.peek().filter((w) => !habits.has(w.text));
  if (next.length !== wentOff.peek().length) wentOff.value = next;
}
