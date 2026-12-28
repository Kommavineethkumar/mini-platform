// Which events in a team's Schedule wait for this person's answer, for the inbox (inboxInvites.ts). It goes by Schedule's own rules for
// what an event is, who is asked and what an answer writes. Pure, and read only once a place has a Schedule to look at.
import type { CoreEntry, CoreOp } from "@mini/types/coreRoom";
import { slotLabel } from "../../../../apps/schedule/src/findTime";
import { addDays, eventProblem, expandEvents, repeatSaid, startOfDay, type Occurrence, type Person, type ScheduleEvent, type Stored } from "../../../../apps/schedule/src/model";
import { dayOfReply, readReplies, replyId, turnoutOf, type Answer, type Reply, type Said } from "../../../../apps/schedule/src/replies";
import { hour12 } from "./firstDayTimes";

/** How far ahead one is asked about, and the most rows for one place. The rest are asked in Schedule, and here once their turn comes. */
export const DAYS_AHEAD = 60;
export const ROWS = 8;

export interface Invite {
  eventId: string;
  day: string;
  title: string;
  host: Person;
  /** The time this is about, and the event's own: a series has its first. */
  start: number;
  end: number;
  of: number;
  /** "Tomorrow, 6 – 7 PM", "Repeats every week", and where it is. */
  when: string;
  repeats: string | null;
  where: string;
  /** They answered, and then the time changed. */
  changed: boolean;
}
type Me = { id: string; name: string };
type Entries = Iterable<CoreEntry>;

const storedOf = (entries: Entries): Stored[] => [...entries].flatMap((e) => (eventProblem(e.value) === null ? [{ id: e.id, value: e.value as ScheduleEvent, private: false, readOnly: true }] : []));
const saidIn = (replies: Entries): Map<string, Said[]> => readReplies([...replies].map((e) => ({ id: e.id, value: e.value, by: e.by, seq: e.seq })));

/** The next times that wait, the soonest first. Of a series only the next one is asked about, and none once the person answered any of its times. */
export function invitesIn(events: Entries, replies: Entries, me: Me, now: number): Invite[] {
  const said = saidIn(replies), stored = new Map(storedOf(events).map((s) => [s.id, s])), next = new Map<string, Occurrence>();
  // An event that has begun is not asked about any more: whoever is late to it is in the room, or not coming.
  for (const o of expandEvents([...stored.values()], { start: now, end: addDays(startOfDay(now), DAYS_AHEAD) })) {
    const has = next.get(o.eventId);
    if (o.value.start > now && (!has || o.value.start < has.value.start)) next.set(o.eventId, o);
  }
  const out: Invite[] = [];
  for (const o of next.values()) {
    const event = stored.get(o.eventId)?.value;
    if (!event) continue;
    const all = said.get(o.eventId) ?? [], t = turnoutOf({ event, day: o.day, start: o.value.start, said: all, me });
    if (!t.asks || (o.repeating && !t.mine?.changed && all.some((s) => s.by === me.id && s.of === event.start))) continue;
    out.push({
      eventId: o.eventId, day: o.day, title: event.title, host: event.host, start: o.value.start, end: o.value.end, of: event.start,
      when: slotLabel({ start: o.value.start, end: o.value.end }, now, hour12()), repeats: repeatSaid(event), where: event.where ?? "", changed: !!t.mine?.changed,
    });
  }
  return out.sort((a, b) => a.start - b.start || (a.eventId < b.eventId ? -1 : 1)).slice(0, ROWS);
}

/** What answering writes: the person's own entry, in place of what they said before about the same time. Null when the event has gone or moved meanwhile. */
export function answerOps(events: Entries, replies: Entries, i: Invite, answer: Answer, me: Me): { ops: CoreOp[]; back: CoreOp[] } | null {
  const event = storedOf(events).find((s) => s.id === i.eventId)?.value;
  if (!event || event.start !== i.of) return null;
  const id = replyId(i.eventId, i.day, me.id), all = [...replies], value: Reply = { answer, start: i.start, of: event.start, name: me.name.replace(/\s+/g, " ").trim().slice(0, 80) };
  const own = (saidIn(all).get(i.eventId) ?? []).filter((s) => s.by === me.id && (s.id === id || dayOfReply(event, s) === i.day)), was = (at: string) => all.find((e) => e.id === at);
  return {
    ops: [{ op: "set", id, value, ifSeq: was(id)?.seq ?? 0 }, ...own.filter((s) => s.id !== id).map((s): CoreOp => ({ op: "del", id: s.id }))],
    back: [...(was(id) ? [] : [{ op: "del" as const, id }]), ...own.flatMap((s): CoreOp[] => { const e = was(s.id); return e ? [{ op: "set", id: s.id, value: e.value }] : []; })],
  };
}
