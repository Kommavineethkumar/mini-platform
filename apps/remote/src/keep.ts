// Keep from the phone: what a person types or pastes on their paired phone becomes a note, a task or an event on the computer in one
// press, with Undo. Pure. The rule for which of them comes first, and what each gets, is the one behind the Dashboard's and Voice's
// "Write it down" (@mini/sdk/write-down). It goes the way every press on the phone goes (`invoke_action`, by a phone paired with full
// access), to an action of Notes, Board or Schedule the phone could run from its list anyway, so nothing new is allowed here and what
// needs a yes is asked for as always. Undo runs the action the answer names (docs/CONTRACT.md "Undo from the bar").
import { dataFor, firstLine, isLong, titled, tooLong, whenIn, type Dest } from "@mini/sdk/write-down";
import { actionProvided, isObj } from "./model";
import type { RemoteAppDescriptor, RemoteSnapshot } from "./protocol";
import { cutAt } from "./tophone";

export type Keep = Exclude<Dest, "ask">;
export const KEEPS: readonly Keep[] = ["note", "task", "event"];
const NOTE = "notes.create.v1", TASK = "teamboard.task.create.v1", EVENT = "schedule.event.create.v1", EVENT_LINE = "schedule.event.type.v1", EVENT_UNDO = "schedule.event.undo.v1";
const BY: Record<Keep, string> = { note: NOTE, task: TASK, event: EVENT };

type Apps = Pick<RemoteSnapshot, "apps">;
const ownerOf = (s: Apps, action: string): RemoteAppDescriptor | undefined => s.apps.find((a) => a.actions?.some((x) => x.id === action));
/** Where this can be kept: only what an app on the computer lists. A computer that has not said yet offers none. */
export const keepsIn = (s: Apps): Keep[] => (s.apps.length ? KEEPS.filter((k) => actionProvided(s, BY[k]) && ownerOf(s, BY[k])) : []);

/** The day and time an event still needs, as the two fields of the phone's own pickers. */
export interface Slot { day: string; time: string }
export const slotOf = (start: string): Slot => ({ day: start.slice(0, 10), time: start.slice(11, 16) });

export type KeepCall = { action: string; input: Record<string, unknown> } | { slot: Slot } | { refused: string };
/**
 * What to run for this text. An event with no time in its words asks for one (`slot`, filled with the day the words name, if any):
 * the computer is not in front of the person, so a form there would wait unseen. `at` is what they then picked.
 */
export function keepCall(to: Keep, text: string, now: number, s: Apps, at?: Slot): KeepCall {
  const long = tooLong(to, text);
  if (long) return { refused: long };
  const line = firstLine(text), when = whenIn(line, now);
  if (to !== "event") return { action: BY[to], input: dataFor(to, text, when) };
  const start = at ? `${at.day}T${at.time}` : when?.start ?? "";
  if (start.length < 16) return { slot: slotOf(start || dayOf(now)) };
  // One line goes as it is typed: Schedule takes the day and the time out of the title and knows "every weekday".
  if (!at && !isLong(text) && line.length <= EVENT_TITLE && actionProvided(s, EVENT_LINE)) return { action: EVENT_LINE, input: { line } };
  const { title, notes } = eventWords(text);
  if (notes && notes.length > EVENT_NOTES) return { refused: "That is too long for an event. Keep it as a note instead." };
  return { action: EVENT, input: { title, date: start.slice(0, 10), time: start.slice(11, 16), ...(notes ? { notes } : {}) } };
}

/** What Schedule takes: a title it can show, and the rest as notes. A longer first line stays whole in the notes. */
const EVENT_TITLE = 120, EVENT_NOTES = 2000;
function eventWords(text: string): { title: string; notes?: string } {
  const { title, notes } = titled(text);
  return title.length <= EVENT_TITLE ? { title, ...(notes ? { notes } : {}) } : { title: `${cutAt(title, EVENT_TITLE - 1).trimEnd()}…`, notes: text.trim() };
}
const two = (n: number) => String(n).padStart(2, "0");
const dayOf = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };

// ---------------------------------------------------------------- what the phone says of it

export interface UndoCall { action: string; input: Record<string, unknown> }
export interface Kept { ok: boolean; said: string; undo?: UndoCall }
const UNDO_INPUT_MAX = 8 * 1024;

/** The undo an answer names, when it is another action of the same app that sends nothing out of Mini; else none. */
export function undoIn(output: unknown, by: RemoteAppDescriptor | undefined): UndoCall | undefined {
  if (!isObj(output) || !by) return undefined;
  const u: unknown = output.undo ?? (typeof output.version === "number" && typeof output.id === "string" ? { action: EVENT_UNDO, input: { id: output.id, version: output.version } } : null);
  if (!isObj(u) || typeof u.action !== "string" || !isObj(u.input) || JSON.stringify(u.input).length > UNDO_INPUT_MAX) return undefined;
  const listed = by.actions?.find((a) => a.id === u.action);
  return listed && listed.sideEffect !== "external" ? { action: u.action, input: u.input } : undefined;
}

/** What became of it, from the app's own answer. `team`: the workspace has one, so a task on its board is everybody's to see. */
export function keptOf(to: Keep, output: unknown, s: Apps, team: boolean, now: number): Kept {
  const by = ownerOf(s, BY[to]), name = by?.name ?? "Mini", out = isObj(output) ? output : {}, undo = undoIn(output, by);
  const kept = (said: string): Kept => ({ ok: true, said, ...(undo ? { undo } : {}) });
  if (to === "note") return kept(`Kept in ${name}.`);
  if (to === "task") return kept(team ? `Added to ${name}, where your team sees it.` : `Added to ${name}.`);
  // Schedule answers in words when it added nothing: the time has passed, or it is there already.
  if (out.created !== true) return { ok: false, said: typeof out.message === "string" && out.message ? out.message.slice(0, 300) : "That could not be added to your schedule." };
  const when = typeof out.start === "string" ? whenIn(out.start, now)?.said : undefined;
  return kept(`Added to ${name}${when ? ` for ${when}` : ""}.`);
}

/** What Undo did: an app may answer that it left the thing alone, and says why. */
export const undoneSaid = (output: unknown): string => (isObj(output) && output.removed === false && typeof output.message === "string" && output.message ? output.message.slice(0, 300) : "Taken back.");
