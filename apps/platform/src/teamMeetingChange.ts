// Moving or calling off a meeting the person hosts, for an agent, after the person said yes. The card shows which meeting, both times and
// everybody on it, so all of that is part of the input, and a meeting that changed since is left alone. Schedule itself lets everyone
// here change an event; an agent only touches the ones its person set up.
import type { WorkerCtx } from "@mini/sdk/worker";
import { crewClashes } from "../../schedule/src/crewTimes";
import { LIMITS, MINUTE, eventProblem, expandEvents, skipDay, type ScheduleEvent } from "../../schedule/src/model";
import { coded } from "./core";
import { placeOf, portal, type Place } from "./team";
import { awayThen, eventsIn, known, minutesOf, momentOf, readSchedule, scheduleRoom, stamp } from "./teamTimes";
import { agentName, mayNot } from "./teamWrite";

const LOOK = "Look at platform.team.meetings.v1 again and ask the person once more.";
type Named = { event?: unknown; title?: unknown; to?: unknown };
interface Hosted { id: string; seq: number; value: ScheduleEvent; start: number; day: string; repeats: boolean; people: string[] }

/** The meeting the person was shown, at the time they were shown, when they host it and the same people are on it. */
async function hosted(ctx: WorkerCtx, at: Place, input: Named, start: number): Promise<Hosted> {
  if (typeof input.event !== "string" || !input.event || typeof input.title !== "string" || !Array.isArray(input.to) || !input.to.every((n) => typeof n === "string"))
    throw coded("invalid_input", "Give event, title, the start and everybody on it (to) as platform.team.meetings.v1 has them.");
  const entries = await readSchedule(ctx, at, "schedule"), event = eventsIn(entries).find((e) => e.id === input.event);
  if (!event) throw coded("not_found", "This meeting is not on the Schedule here any more.");
  const { value } = event, here = expandEvents([event], { start, end: start + MINUTE }).find((o) => stamp(o.value.start) === stamp(start));
  if (value.host.id !== at.me.id) throw coded("invalid_input", `${value.host.name} set this meeting up. Send them a message, or say that ${at.me.name} cannot come with platform.team.meeting.answer.v1.`);
  const people = value.attendees.filter((p) => p.id !== at.me.id).map((p) => p.name), same = [...people].sort().join("\n") === (input.to as string[]).map((n) => n.trim()).sort().join("\n");
  if (!people.length) throw coded("invalid_input", "Nobody else is on this event. Use Schedule's own actions for it.");
  if (!here || value.title !== input.title) throw coded("conflict", `This meeting has changed since. ${LOOK}`);
  if (!same) throw coded("conflict", `${people.join(", ")} ${people.length === 1 ? "is" : "are"} on this meeting. Name all of them in to, and ask the person once more.`);
  return { id: event.id, seq: entries.find((e) => e.id === event.id)?.seq ?? 0, value, start: here.value.start, day: here.day, repeats: here.repeating, people };
}

async function write(ctx: WorkerCtx, at: Place, op: { op: "set"; id: string; value: ScheduleEvent; ifSeq: number } | { op: "del"; id: string; ifSeq: number }): Promise<void> {
  let r: { applied?: unknown[] } | null;
  try { r = await portal<{ applied?: unknown[] }>(ctx, "POST", `${scheduleRoom(at, "schedule")}/ops`, { session: `platform-meeting-${Date.now().toString(36)}`, ops: [op] }); }
  catch (e) { throw mayNot(at, e); }
  if (!r?.applied?.length) throw coded("conflict", `Somebody changed this meeting a moment ago, so nothing was done. ${LOOK}`);
}

export interface Moved { moved: true; title: string; was: string; start: string; end: string; to: string[]; note?: string }

/** Give a meeting another time or length. Everybody on it is asked again by Schedule whether they come. */
export async function moveMeeting(ctx: WorkerCtx, input: Named & { was?: unknown; start?: unknown; minutes?: unknown; anyway?: unknown }): Promise<Moved> {
  const now = Date.now(), was = momentOf(input.was, now, "was"), start = momentOf(input.start, now), end = start + minutesOf(input.minutes) * MINUTE, at = await placeOf(ctx), m = await hosted(ctx, at, input, was);
  if (m.repeats) throw coded("invalid_input", "This meeting repeats. Its times are moved in Schedule, where the person says whether it is this one or all of them.");
  if (m.value.start === start && m.value.end === end) throw coded("invalid_input", "It is at that time already.");
  const them = m.value.attendees.filter((p) => p.id !== at.me.id), k = await known(ctx, at, them, now);
  // The meeting itself is not in its own way.
  const clashes = [...awayThen(k.gone, them, start), ...crewClashes({ ...k, events: k.events.filter((e) => e.id !== m.id), now }, { start, end })];
  if (clashes.length && input.anyway !== true) throw coded("conflict", `${clashes.join(". ")}. Nothing was moved. Offer another time from platform.team.times.v1, or ask the person whether to move it anyway.`);
  const via = agentName(ctx.actor), line = via ? `Moved by ${via} for ${at.me.name}.` : "", old = m.value.notes ?? "", notes = line && !old.endsWith(line) ? [old, line].filter(Boolean).join("\n\n") : old;
  const value: ScheduleEvent = { ...m.value, start, end, ...(notes && notes.length <= LIMITS.notes ? { notes } : {}) }, wrong = eventProblem(value);
  if (wrong) throw coded("invalid_input", wrong);
  await write(ctx, at, { op: "set", id: m.id, value, ifSeq: m.seq });
  return { moved: true, title: m.value.title, was: stamp(m.start), start: stamp(start), end: stamp(end), to: m.people, ...(clashes.length ? { note: `${clashes.join(". ")}.` } : {}) };
}

export interface CalledOff { calledOff: true; title: string; start: string; to: string[]; /** One time of a meeting that repeats. */ onlyThisTime?: true }

/** Take a meeting off the Schedule, or one time of a meeting that repeats. */
export async function callOffMeeting(ctx: WorkerCtx, input: Named & { start?: unknown; onlyThisTime?: unknown }): Promise<CalledOff> {
  const start = momentOf(input.start, Date.now()), at = await placeOf(ctx), m = await hosted(ctx, at, input, start), done = { calledOff: true as const, title: m.value.title, start: stamp(m.start), to: m.people };
  if (m.repeats !== (input.onlyThisTime === true))
    throw coded("invalid_input", m.repeats ? "This meeting repeats, and an agent calls off one time of it. Say so with onlyThisTime. The person ends the whole series in Schedule." : "This meeting does not repeat. Leave out onlyThisTime.");
  if (!m.repeats) { await write(ctx, at, { op: "del", id: m.id, ifSeq: m.seq }); return done; }
  const value = skipDay(m.value, m.day);
  if (!value) throw coded("conflict", "Too many times of this meeting were called off one by one. The person can end it in Schedule.");
  await write(ctx, at, { op: "set", id: m.id, value, ifSeq: m.seq });
  return { ...done, onlyThisTime: true };
}
