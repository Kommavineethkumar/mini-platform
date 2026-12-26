// Reminders that came and that nobody has answered yet, for the launcher's one row before anything is typed (state/nextUp.ts).
// Kept in this window's memory only and never written down, so the floating launcher, a window of its own, has none. Platform tools keeps
// those that nobody answered beside the reminders themselves, where the words were already: so one that is done in the Reminders widget is
// done here, one that is done here is done there, and a window that was loaded again asks for them (`syncCame`).
import { signal, type ReadonlySignal } from "@preact/signals";
import { readAbout, type ReminderAbout } from "@mini/types/reminderAbout";
import { NOTICE_MS } from "./reminderTimersModel";

/** `id`: what Platform tools keeps it under, once its list has been read. */
export interface Went { text: string; at: number; id?: string; /** It came while Mini was closed. */ missed?: true; /** What it opens, kept when it is set again. */ about?: ReminderAbout }
export const wentOff = signal<readonly Went[]>([]);
/** One from half a day ago is history. */
export const WENT_MS = 12 * 60 * 60_000;
const WENT_MOST = 20;

export const stillWaits = (w: Went, now: number): boolean => w.at <= now && now - w.at < WENT_MS;
const same = (a: Went, b: Went): boolean => a.text === b.text && a.at === b.at;
/** The notice came moments before or after the app wrote it down. */
const NEAR_MS = 90_000;
const alike = (a: Went, b: Went): boolean => a.text === b.text && Math.abs(a.at - b.at) < NEAR_MS;
/** Tells the app (reminderTimers.ts): this one is done, or waits again after all. */
export const answers: { done?: (id: string) => void; again?: (w: Went & { id: string }) => void } = {};
/** Answered here before the app's list was read, or while the app is being told. */
let answered: readonly Went[] = [];

export function dealtWith(w: Went): void {
  const had = wentOff.peek().find((x) => same(x, w)) ?? w;
  wentOff.value = wentOff.peek().filter((x) => !same(x, w));
  answered = [...answered, had].slice(-WENT_MOST);
  if (had.id) answers.done?.(had.id);
}
/** Put off where it waits (the app moved it, and keeps how it was set): it leaves here, and nobody is told that it is done. Its id, when the app's list was read. */
export function putOffHere(text: string): string | undefined {
  const had = wentOff.peek().find((x) => x.text === text);
  if (!had?.id) return undefined;
  wentOff.value = wentOff.peek().filter((x) => x !== had);
  return had.id;
}
export function waitsAgain(w: Went): void {
  const told = answered.find((x) => alike(x, w));
  answered = answered.filter((x) => !alike(x, w));
  if (told?.id) answers.again?.({ ...w, id: told.id });
  put(told?.id && !w.id ? { ...w, id: told.id } : w);
}
/** What waits in the app's list: what was answered elsewhere leaves, and what this window does not know comes. */
export function syncCame(came: unknown, now = Date.now()): void {
  const list = (Array.isArray(came) ? came : []).flatMap((c: { id?: unknown; text?: unknown; at?: unknown; about?: unknown; missed?: unknown } | null) => (c && typeof c.id === "string" && c.id && typeof c.text === "string" && typeof c.at === "number" && now - c.at < WENT_MS ? [{ id: c.id, text: c.text, at: c.at, ...(c.missed === true ? { missed: true as const } : {}), ...(readAbout(c.about) ? { about: readAbout(c.about) } : {}) }] : []));
  // Not in the list any more: the app knows, so a new one of the same words is a new one.
  answered = answered.filter((a) => (a.id ? list.some((c) => c.id === a.id) : now - a.at < NEAR_MS));
  const open: Went[] = [];
  for (const c of list) {
    const mine = answered.find((a) => (a.id ? a.id === c.id : alike(a, c)));
    if (!mine) open.push(c);
    else if (!mine.id) { answered = answered.map((a) => (a === mine ? { ...a, id: c.id } : a)); answers.done?.(c.id); }
  }
  const kept = wentOff.peek().flatMap((w) => { const c = open.find((x) => (w.id ? x.id === w.id : alike(x, w))); return c ? [{ ...w, id: c.id }] : w.id ? [] : [w]; });
  const next = [...kept, ...open.filter((c) => !kept.some((w) => w.id === c.id))].sort((a, b) => a.at - b.at).slice(-WENT_MOST);
  if (JSON.stringify(next) !== JSON.stringify(wentOff.peek())) wentOff.value = next;
}
/** Tests only. */
export const forgetAnswered = (): void => { answered = []; };
function put(w: Went): void { wentOff.value = [...wentOff.peek().filter((x) => x.text !== w.text), w].sort((a, b) => a.at - b.at).slice(-WENT_MOST); }

/**
 * A reminder has just come, shown as notice `id`. Its notice put away, or answered, before its minute is over was read by the
 * person; one that ran out, was pushed off by newer ones, or was never shown (Do not disturb) still waits. `kept`: it is kept until done.
 */
export function noteWentOff(what: Pick<Went, "text" | "about">, id: number, notices: ReadonlySignal<readonly { id: number }[]>, now = Date.now(), putAway?: (id: number) => void, kept = false): void {
  const w: Went = { ...what, at: now }, most = 4;
  put(w);
  if (!notices.peek().some((t) => t.id === id)) return;
  // Done in a widget or in another window: the notice has nothing more to ask.
  const away = wentOff.subscribe((all) => { if (putAway && !all.some((x) => alike(x, w)) && notices.peek().some((t) => t.id === id)) queueMicrotask(() => putAway(id)); });
  const stop = notices.subscribe((all) => {
    if (all.some((t) => t.id === id)) return;
    queueMicrotask(() => away());
    // One that is kept until done is answered only by "Done": put away, it waits and is said again.
    if (!kept && Date.now() - now < NOTICE_MS - 500 && all.length < most) dealtWith(w);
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
