// Puts a day plan (dayPlan.ts) on the schedule, moves its blocks and takes them off (schedule.day.save.v1). The write needs the open
// screen's room, as "Add an event" does (askedEvent.ts), so App.tsx binds it; what may be written is decided here.
//
// It can only touch what a plan made: an Only me event with `plan` in it, nobody else on it, that does not repeat. Any other id is
// refused, whatever it names. The whole change is checked before anything is written, against the schedule as it is at that moment, and
// it is one change with one Undo on the screen.
import { localStamp } from "./agentEvents";
import type { WayBack } from "./askedChange";
import { projectIn } from "./about";
import { NAMED_MOST, aboutOf, isPlanBlock, minuteIn } from "./dayPlan";
import { write, type BlockRoom, type Change, type Written } from "./fitWrites";
import { overlaps } from "./freeTime";
import { waitForScreen } from "./joinAction";
import { DAY_MINUTES, LIMITS, MINUTE, addDays, atMinute, dayFromKey, dayKey, daysBetween, eventProblem, startOfDay, type Occurrence, type Person, type ScheduleEvent, type Span } from "./model";
import { clean } from "./reminders";
import { isWholeDays } from "./wholeDays";

export const DAY_SAVE_ACTION = "schedule.day.save.v1";

export interface SavedBlock { id: string; task?: string; title: string; date: string; start: string; end: string }
/** `saved: false` always has why in `message`, in plain words. */
export interface SaveAnswer { saved: boolean; message: string; blocks?: SavedBlock[]; removed?: number; /** No card will appear before a block starts: the reminders setting is off. */ reminders?: "off"; undo?: WayBack }

const NO_ROOM = "Your Only me events are not available right now, so nothing was saved.";
const AGAIN = "Nothing was saved. Work out the plan again.";
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

export interface SaveDeps {
  me: Person;
  now: number;
  room: BlockRoom | null;
  /** What takes the person's time in a stretch: events they are on and their Only me events. */
  taking: (range: Span) => Occurrence[];
  /** The project this schedule is open in: the Board of the tasks. */
  project?: string | undefined;
  remindersOn: boolean;
  newId: () => string;
}

interface Asked { id?: string; title: string; task?: string; at: Span }

/** The blocks an ask names, or one sentence for why it cannot be carried out. */
function readBlocks(input: unknown, now: number): { blocks: Asked[]; remove: string[] } | { message: string } {
  const o = isRecord(input) ? input : {}, list = Array.isArray(o.blocks) ? o.blocks : [], remove = (Array.isArray(o.remove) ? o.remove : []).flatMap((x) => (typeof x === "string" && x ? [x] : isRecord(x) && typeof x.id === "string" ? [x.id] : []));
  if (list.length + remove.length === 0) return { message: "Give the blocks to save, as the plan answered them, or the ids to remove." };
  if (list.length > NAMED_MOST * 2 || remove.length > NAMED_MOST * 2) return { message: `Save at most ${NAMED_MOST * 2} blocks at a time.` };
  const today = startOfDay(now), blocks: Asked[] = [];
  for (const x of list) {
    if (!isRecord(x)) return { message: "Each block needs a title, a start and minutes." };
    if (x.change === "keep") continue;
    const day = dayFromKey(typeof x.date === "string" ? x.date : typeof o.date === "string" ? o.date : dayKey(now)), from = minuteIn(x.start), title = clean(x.title, LIMITS.title);
    const { minutes } = x;
    if (day === null) return { message: "Give the day as YYYY-MM-DD, for example 2026-03-14." };
    if (from === null || from === undefined || typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < LIMITS.minMinutes || minutes > DAY_MINUTES) return { message: "Each block needs a start as HH:mm and its length in whole minutes, at least 5." };
    if (daysBetween(today, day) > 366) return { message: "Pick a day within the next year." };
    const start = atMinute(day, from), id = typeof x.id === "string" && x.id ? x.id : undefined;
    if (!id && !title) return { message: "Each block needs a title." };
    if (start < now - (now % MINUTE)) return { message: `${localStamp(start).slice(11)} has passed. ${AGAIN}` };
    if (remove.includes(id ?? "")) return { message: "A block cannot be moved and removed at once." };
    blocks.push({ title, at: { start, end: start + minutes * MINUTE }, ...(id ? { id } : {}), ...(typeof x.task === "string" ? { task: x.task } : {}) });
  }
  return { blocks, remove };
}

export async function saveDay(input: unknown, d: SaveDeps): Promise<{ answer: SaveAnswer; written: Written[]; said: string }> {
  const no = (message: string) => ({ answer: { saved: false, message }, written: [], said: "" });
  const asked = readBlocks(input, d.now);
  if ("message" in asked) return no(asked.message);
  const { room } = d;
  if (!room) return no(NO_ROOM);
  const changes: Change[] = [], there: string[] = [];
  for (const id of new Set(asked.remove)) {
    const entry = room.get(id);
    if (!entry) continue;
    if (!isPlanBlock(entry.value)) return no("One of these is not a block of a day plan, so it was left alone and nothing was saved.");
    changes.push({ id, before: entry.value, after: null, ifSeq: entry.seq });
  }
  const days = asked.blocks.flatMap((b) => [startOfDay(b.at.start), addDays(startOfDay(b.at.end), 1)]);
  const taking = days.length ? d.taking({ start: Math.min(...days), end: Math.max(...days) }).filter((x) => !isWholeDays(x.value)) : [];
  for (const b of asked.blocks) {
    const entry = b.id ? room.get(b.id) : undefined;
    if (b.id && !entry) return no(`“${b.title || "One block"}” is no longer on the schedule. ${AGAIN}`);
    if (entry && !isPlanBlock(entry.value)) return no("One of these is not a block of a day plan, so it was left alone and nothing was saved.");
    if (entry) {
      if (entry.value.start !== b.at.start || entry.value.end !== b.at.end) changes.push({ id: entry.id, before: entry.value, after: { ...entry.value, ...b.at, plan: b.at.start }, ifSeq: entry.seq });
      else there.push(entry.id);
      continue;
    }
    // The same block, asked for twice (a retry), is there already.
    const same = taking.find((x) => isPlanBlock(x.value) && x.value.start === b.at.start && x.value.end === b.at.end && x.value.title === b.title && room.get(x.eventId));
    if (same) { there.push(same.eventId); continue; }
    const about = aboutOf(b.task, b.title);
    if (b.task !== undefined && !about) return no(`“${b.title}” names no task Mini knows. Give its task as the plan answered it, or leave it out.`);
    const value: ScheduleEvent = { title: b.title, kind: "build", ...b.at, host: d.me, attendees: [], plan: b.at.start, ...(about ? { about: { ...about, ...(b.task?.startsWith("board:") && d.project !== undefined ? projectIn(d.project) : {}) } } : {}) };
    const problem = eventProblem(value);
    if (problem) return no(`${problem} Nothing was saved.`);
    changes.push({ id: d.newId(), before: null, after: value, ifSeq: 0 });
  }
  const changed = new Set(changes.map((c) => c.id)), after = changes.flatMap((c) => (c.after ? [c.after] : []));
  for (const [i, value] of after.entries()) {
    if (after.some((x, j) => j < i && overlaps(x, value))) return no(`Two blocks are at ${localStamp(value.start).slice(11)} at once. ${AGAIN}`);
    // What it is stays unsaid: an Only me event may not be the Agent's to know.
    if (taking.some((x) => !changed.has(x.eventId) && overlaps(x.value, value))) return no(`Something else is at ${localStamp(value.start).slice(11)} now. ${AGAIN}`);
  }
  const { written, error } = await write(room, changes);
  const count = (is: (c: Change) => boolean) => written.filter(is).length;
  const [added, moved, removed] = [count((c) => !c.before), count((c) => !!c.before && !!c.after), count((c) => !c.after)];
  const n = (k: number) => `${k} ${k === 1 ? "block" : "blocks"}`;
  const parts = [added ? `${n(added)} added` : "", moved ? `${added ? moved : n(moved)} moved` : "", removed ? `${added || moved ? removed : n(removed)} taken off` : ""].filter(Boolean);
  const said = parts.length ? `Day plan: ${parts.join(", ")}` : "";
  const blocks = [...written.flatMap((w) => (w.after ? [{ id: w.id, value: w.after }] : [])), ...there.flatMap((id) => { const e = room.get(id); return e ? [{ id, value: e.value }] : []; })]
    .sort((a, b) => a.value.start - b.value.start)
    .map(({ id, value }): SavedBlock => ({ id, ...(value.about ? { task: `${value.about.app.endsWith("capital") ? "capital" : "board"}:${value.about.task}` } : {}), title: value.title, date: dayKey(value.start), start: localStamp(value.start).slice(11), end: localStamp(value.end).slice(11) }));
  const failed = changes.length - written.length;
  if (failed > 0 && written.length === 0) return no(`The schedule changed meanwhile${error ? "" : ", or could not be saved"}. ${AGAIN}`);
  return {
    written, said,
    answer: {
      saved: true, message: [parts.length ? `${parts.join(", ")}.` : "That is already on the schedule.", failed ? `${n(failed)} could not be saved.` : "", "Only the person sees these. Undo is in Schedule."].filter(Boolean).join(" "),
      blocks, ...(removed ? { removed } : {}), ...(d.remindersOn ? {} : { reminders: "off" as const }),
    },
  };
}

/** What App binds while an open schedule is on screen: null means it is not ready. */
export type Saver = (input: unknown) => Promise<SaveAnswer | null>;
let bound: Saver | null = null;
export const bindSaver = (fn: Saver | null): void => { bound = fn; };

/** Answers the action, waiting for the screen as "Add an event" does. It never throws. */
export async function runSave(input: unknown, waitMs = 4000, pollMs = 50): Promise<SaveAnswer> {
  const early = readBlocks(input, Date.now());
  if ("message" in early) return { saved: false, message: early.message };
  const waited = await waitForScreen(() => (bound ? bound(input) : Promise.resolve(null)), waitMs, pollMs);
  if ("answer" in waited) return waited.answer;
  return { saved: false, message: "failed" in waited ? "Could not save the plan. Try again." : "Schedule is still opening. Try again in a moment." };
}
