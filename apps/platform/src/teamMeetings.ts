// The meetings ahead on the Schedule of the place the person is in, with who is coming, and the person's answer to one after they said
// yes, for an agent. Read from the Portal, as an open Schedule reads them, so it holds when Schedule was never opened on this computer
// (schedule.events.list.v1 reads this computer's copy). Who counts as asked and which answer still stands is Schedule's own rule
// (apps/schedule/src/replies.ts).
import type { WorkerCtx } from "@mini/sdk/worker";
import type { CoreEntry } from "@mini/types/coreRoom";
import type { Actor } from "@mini/types/discussionIndex";
import { samePerson } from "../../schedule/src/freeTime";
import { addDays, expandEvents, type Occurrence, type Person, type Stored } from "../../schedule/src/model";
import { NOTE_MAX, REPLIES_ROOM, dayOfReply, noteOf, readReplies, replyId, turnoutOf, type Answer, type Reply, type Said, type Turnout } from "../../schedule/src/replies";
import { bounded, coded } from "./core";
import { TEAM_WORDS, askedPerson, placeOf, portal, type Place, type Untrusted } from "./team";
import { eventsIn, momentOf, readSchedule, scheduleRoom, stamp } from "./teamTimes";
import { agentName, mayNot } from "./teamWrite";

/** What a person says to an invitation, in the words the approval card shows. */
const SAYS: Record<string, Answer> = { Coming: "yes", Maybe: "maybe", "Cannot come": "no" };
const SAID = Object.fromEntries(Object.entries(SAYS).map(([words, a]) => [a, words])) as Record<Answer, string>;
const DAYS = 14, DAYS_MAX = 28, NOTE_SHOWN = 500;

export interface Going { name: string; host?: true; answer?: string; note?: string; via?: string; /** The time changed after they answered. */ beforeItMoved?: true }
export interface Meeting { event: string; title: string; start: string; end: string; repeats?: true; host: string; hosting?: true; people: Going[]; /** What the person said. */ yours?: string; /** They are asked and have not answered this time. */ asks?: true; note?: string }
export interface Meetings { place: { kind: Place["kind"]; name: string }; now: string; asks: number; meetings: Meeting[]; more?: number; gaps: string[]; untrusted: Untrusted }

const about = (o: Occurrence, first: Stored, said: ReadonlyMap<string, readonly Said[]>, at: Place): Turnout =>
  turnoutOf({ event: first.value, day: o.day, start: o.value.start, said: said.get(o.eventId) ?? [], me: at.me });
const repliesOf = (list: readonly CoreEntry[]): Map<string, Said[]> => readReplies(list.map((e) => ({ id: e.id, value: e.value, by: e.by, seq: e.seq })));

/** A meeting with whoever set it up and those on it who have not answered this time, for a list that goes by person. */
export interface Ahead { meeting: Meeting; host: Person; open: Person[] }
/** The meetings of the next days the person is on, or the ones `who` is on, soonest first. */
export async function meetingsAhead(ctx: WorkerCtx, at: Place, o: { who?: Actor | null; days?: number; now: number }): Promise<{ rows: Ahead[]; gaps: string[] }> {
  const gaps: string[] = [], [events, said] = await Promise.all([
    readSchedule(ctx, at, "schedule").then(eventsIn),
    readSchedule(ctx, at, REPLIES_ROOM).then(repliesOf).catch(() => { gaps.push("Who is coming could not be read just now."); return new Map<string, Said[]>(); }),
  ]);
  const by = new Map(events.map((e) => [e.id, e]));
  const rows = expandEvents(events, { start: o.now, end: addDays(o.now, o.days ?? DAYS) }).sort((a, b) => a.value.start - b.value.start).flatMap((row): Ahead[] => {
    const e = row.value, t = about(row, by.get(row.eventId) as Stored, said, at), others = [e.host, ...e.attendees], who = o.who;
    // An event nobody else is on is time of one person, not a meeting. One the person is not on is a colleague's, and is only told when asked about them.
    if (others.length < 2 || !(who ? others.some((p) => samePerson(p, who)) : t.mine)) return [];
    const asks = t.asks && !gaps.length && e.start > o.now, mine = t.mine && !t.mine.assumed ? t.mine.answer : null, note = (e.notes ?? "").trim();
    const meeting: Meeting = {
      event: row.eventId, title: e.title, start: stamp(e.start), end: stamp(e.end), ...(row.repeating ? { repeats: true as const } : {}), host: t.mine?.host ? "You" : e.host.name, ...(t.mine?.host ? { hosting: true as const } : {}),
      people: t.people.filter((p) => !p.me).map((p) => ({ name: p.person.name, ...(p.host ? { host: true as const } : {}), ...(p.answer && !p.assumed ? { answer: SAID[p.answer] } : {}), ...(p.note ? { note: p.note } : {}), ...(p.via ? { via: p.via } : {}), ...(p.changed ? { beforeItMoved: true as const } : {}) })),
      ...(mine ? { yours: SAID[mine] } : {}), ...(asks ? { asks: true as const } : {}), ...(note ? { note: note.length > NOTE_SHOWN ? `${note.slice(0, NOTE_SHOWN)}…` : note } : {}),
    };
    return [{ meeting, host: e.host, open: gaps.length || e.start <= o.now ? [] : t.people.filter((p) => !p.me && !p.host && (!p.answer || p.changed)).map((p) => p.person) }];
  });
  return { rows, gaps };
}

export async function teamMeetings(ctx: WorkerCtx, input: { show?: unknown; person?: unknown; days?: unknown; limit?: unknown }): Promise<Meetings> {
  if (input.show !== undefined && input.show !== "all" && input.show !== "asks") throw coded("invalid_input", "show must be all or asks.");
  const limit = bounded(input.limit, 20, 1, 50), days = bounded(input.days, DAYS, 1, DAYS_MAX), at = await placeOf(ctx), who = await askedPerson(ctx, at, input.person), now = Date.now();
  const { rows: all, gaps } = await meetingsAhead(ctx, at, { who, days, now }), rows = all.map((r) => r.meeting).filter((m) => input.show !== "asks" || m.asks);
  return { place: { kind: at.kind, name: at.name }, now: stamp(now), asks: rows.filter((r) => r.asks).length, meetings: rows.slice(0, limit), ...(rows.length > limit ? { more: rows.length - limit } : {}), gaps, untrusted: TEAM_WORDS };
}

export interface Answered { answered: true; title: string; start: string; answer: string; host: string; /** What the person had said before. */ was?: string; already?: true }

/** Say for the person whether they come to one time of a meeting. The card showed its title and time, so an event that changed since is not answered. */
export async function answerMeeting(ctx: WorkerCtx, input: { event?: unknown; title?: unknown; start?: unknown; answer?: unknown; note?: unknown }): Promise<Answered> {
  const words = typeof input.answer === "string" ? input.answer : "", answer = Object.hasOwn(SAYS, words) ? SAYS[words] : null, now = Date.now();
  if (!answer) throw coded("invalid_input", `answer must be one of ${Object.keys(SAYS).join(", ")}.`);
  if (typeof input.event !== "string" || !input.event || typeof input.title !== "string") throw coded("invalid_input", "Give event, title and start as platform.team.meetings.v1 has them.");
  const note = input.note === undefined ? "" : typeof input.note === "string" ? input.note.replace(/\s+/g, " ").trim() : null;
  if (note === null || note.length > NOTE_MAX) throw coded("invalid_input", `note must be at most ${NOTE_MAX} characters. For more, send the host a message.`);
  const start = momentOf(input.start, now), at = await placeOf(ctx), [events, entries] = await Promise.all([readSchedule(ctx, at, "schedule").then(eventsIn), readSchedule(ctx, at, REPLIES_ROOM)]);
  const event = events.find((e) => e.id === input.event), here = event && expandEvents([event], { start, end: start + 60_000 }).find((o) => stamp(o.value.start) === stamp(start));
  if (!event) throw coded("not_found", "This meeting is not on the Schedule here any more.");
  if (!here || event.value.title !== input.title) throw coded("conflict", "This meeting has changed since. Look at platform.team.meetings.v1 again and ask the person once more.");
  const said = repliesOf(entries), mine = about(here, event, said, at).mine, before = mine && !mine.assumed ? mine : null;
  const done = { answered: true as const, title: event.value.title, start: stamp(start), answer: words, host: event.value.host.id === at.me.id ? "You" : event.value.host.name, ...(before?.answer && before.answer !== answer ? { was: SAID[before.answer] } : {}) };
  if (before && !before.changed && before.answer === answer && (before.note ?? "") === noteOf(note)) return { ...done, already: true };
  const id = replyId(event.id, here.day, at.me.id), via = agentName(ctx.actor);
  const value: Reply = { answer, start: here.value.start, of: event.value.start, name: noteOf(at.me.name), ...(note ? { note: noteOf(note) } : {}), ...(via ? { via: noteOf(via) } : {}) };
  // An answer from before the event moved to another day is replaced, not left beside this one, as Schedule does it.
  const old = (said.get(event.id) ?? []).filter((s) => s.by === at.me.id && s.id !== id && dayOfReply(event.value, s) === here.day);
  let r: { applied?: { i: number }[] } | null;
  try {
    r = await portal<{ applied?: { i: number }[] }>(ctx, "POST", `${scheduleRoom(at, REPLIES_ROOM)}/ops`, { session: `platform-answer-${now.toString(36)}`, ops: [{ op: "set", id, value, ifSeq: entries.find((e) => e.id === id)?.seq ?? 0 }, ...old.map((s) => ({ op: "del", id: s.id }))] });
  } catch (e) { throw mayNot(at, e); }
  if (!r?.applied?.some((a) => a.i === 0)) throw coded("conflict", `${at.me.name} answered in Mini a moment ago. Look at platform.team.meetings.v1 again.`);
  return done;
}
