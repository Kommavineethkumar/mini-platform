// A team going through its shared records together, in an app that shares them (docs/design/builder-app-meetings.md): one person
// leads from record to record, everyone who joined sees the same one, and what is decided stays on the record it is about.
//
// This file keeps the rules; teamMeetView.ts draws them. A meeting is one entry in a room beside the records: which records, in
// which order, where it is, and what is for next time. It never holds a record or a word from one. A decision is not in it either:
// it is a comment on the record with the meeting's id (`TeamRecords.decide`), so it is read by whoever may see the record, and an
// older Mini shows it as the comment it is.
import type { CollabRoom } from "./collab";
import type { KeptThing, TeamKept } from "./teamKept";

/** `records`: how many one meeting goes through. `kept`: how many meetings stay. */
export const MEET_LIMITS = { records: 200, name: 60, kept: 120, bytes: 16 * 1024 } as const;
/** A meeting nobody moved on or ended for this long is over: people close the app and go. */
const OVER_MS = 4 * 60 * 60_000;

export interface Meeting {
  id: string; name: string; table: string;
  /** The records, in the order they are gone through. */
  ids: readonly string[];
  /** Where it is: a place in `ids`. */
  at: number;
  lead: { id: string; name: string };
  began: number; /** Its last change. */ moved: number; ended?: number;
  /** The places somebody led to, and those that wait for next time. */
  seen: readonly number[]; later: readonly number[];
  /** Which version of it this is, to change it from. */
  rev: number;
}

export interface TeamMeets extends TeamKept {
  /** The teammates who are in this meeting now, by name. */
  there(id: string): { id: string; name: string }[];
  /** This person is in this meeting, or in none. */
  be(id: string | null): void;
  /** Somebody came or went, or the records are open again. */
  came(): void;
  reset(): void;
}

/** `room`: the one where the app says who has it open. That somebody is in a meeting is said there too, so it costs no heartbeat of its own. */
export function teamMeets(kept: TeamKept & { reset(): void }, room: () => Pick<CollabRoom<Record<string, unknown>, unknown>, "presence" | "setPresence"> | undefined, me: () => string): TeamMeets {
  const subs = new Set<() => void>();
  let mine: string | null = null, told: string | null = null, last = "", at: unknown;
  const names = (id: string) => {
    const by = new Map<string, string>();
    for (const p of room()?.presence() ?? []) if (p.live?.meet === id && p.id !== me() && p.name.trim()) by.set(p.id, p.name.trim().slice(0, 80));
    return [...by].map(([who, name]) => ({ id: who, name })).sort((a, b) => a.name.localeCompare(b.name));
  };
  const say = () => {
    const now = room();
    if (now !== at) { at = now; told = null; }
    if (!now || told === mine) return;
    told = mine;
    now.setPresence({ live: mine ? { meet: mine } : null });
  };
  return {
    ...kept,
    there: names,
    be(id) { mine = id; say(); },
    came() {
      say();
      const now = JSON.stringify((room()?.presence() ?? []).flatMap((p) => (typeof p.live?.meet === "string" ? [[p.live.meet, p.id]] : [])).sort());
      if (now === last) return;
      last = now;
      for (const cb of [...subs]) cb();
    },
    onChange(cb) { const off = kept.onChange(cb); subs.add(cb); return () => { off(); subs.delete(cb); }; },
  };
}

const text = (v: unknown, most: number) => (typeof v === "string" ? v.replace(/[\p{Cc}\s]+/gu, " ").trim().slice(0, most) : "");
const time = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
/** A meeting as it can be trusted: a teammate's device, or a newer Mini, may have written anything. */
export function readMeeting(k: KeptThing, tables: readonly string[]): Meeting | null {
  const v = (k.value && typeof k.value === "object" ? k.value : {}) as Record<string, unknown>, lead = (v.lead && typeof v.lead === "object" ? v.lead : {}) as Record<string, unknown>;
  const ids = Array.isArray(v.ids) ? [...new Set(v.ids.filter((x): x is string => typeof x === "string" && x !== "" && x.length <= 200))].slice(0, MEET_LIMITS.records) : [];
  const began = time(v.began), table = text(v.table, 100);
  if (!ids.length || !began || !tables.includes(table)) return null;
  const places = (x: unknown) => (Array.isArray(x) ? [...new Set(x.filter((i): i is number => Number.isInteger(i) && i >= 0 && i < ids.length))].sort((a, b) => a - b) : []);
  const ended = time(v.ended);
  return {
    id: k.id, name: text(v.name, MEET_LIMITS.name) || "Meeting", table, ids, at: Number.isInteger(v.at) ? Math.min(Math.max(v.at as number, 0), ids.length - 1) : 0,
    lead: { id: text(lead.id, 200), name: text(lead.name, 80) || "Someone" }, began, moved: Math.max(time(v.moved), began), ...(ended ? { ended } : {}), seen: places(v.seen), later: places(v.later), rev: k.rev,
  };
}
/** As it is kept: what `readMeeting` reads again. */
export const meetingValue = ({ id: _id, rev: _rev, ...m }: Meeting): object => ({ v: 1, ...m });

/**
 * The meeting as its records are now: one that was joined into another is that one, so what was decided about both stands together
 * and it is gone through once. What is saved keeps the ids it began with (`meetingValue` of what was read), so when the joining is
 * taken back each has its own place again.
 */
export function asJoined(m: Meeting, home: (id: string) => string | undefined): Meeting {
  const ids = m.ids.map((id) => home(id) ?? id);
  return ids.every((id, i) => id === m.ids[i]) ? m : { ...m, ids };
}
/** Every place of the record that stands at this one: more than one after a joining. */
const placesOf = (m: Meeting, i: number): number[] => m.ids.flatMap((id, k) => (id === m.ids[i] ? [k] : []));
/** One of these places is among them, as with what was talked about or put off. */
export const isAt = (m: Meeting, i: number, among: readonly number[]): boolean => among.includes(i) || placesOf(m, i).some((k) => among.includes(k));
/** The record at this place has none before it. */
export const isFirst = (m: Meeting, i: number): boolean => m.ids.indexOf(m.ids[i] ?? "") === i;

export const isRunning = (m: Meeting, now: number): boolean => !m.ended && now - m.moved < OVER_MS;

/** A meeting that starts now, at its first record. */
export function newMeeting(o: { name: string; table: string; ids: readonly string[]; me: { id: string; name: string }; now: number }): Meeting {
  return {
    id: `m-${o.now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`, name: text(o.name, MEET_LIMITS.name) || "Meeting", table: o.table, ids: [...new Set(o.ids)].slice(0, MEET_LIMITS.records), at: 0,
    lead: o.me, began: o.now, moved: o.now, seen: [0], later: [], rev: 0,
  };
}
const withPlace = (all: readonly number[], i: number) => [...new Set([...all, i])].sort((a, b) => a - b);
export const movedTo = (m: Meeting, at: number, now: number): Meeting => ({ ...m, at, seen: withPlace(m.seen, at), moved: now });
export const markedLater = (m: Meeting, at: number, on: boolean, now: number): Meeting => ({ ...m, later: on ? withPlace(m.later, at) : m.later.filter((i) => i !== at), moved: now });
/** The next record that is still there, on this side of the place. None: this is the last one. One with two places is stepped to at its first. */
export function stepFrom(m: Meeting, at: number, by: 1 | -1, there: (id: string) => boolean): number | null {
  for (let i = at + by; i >= 0 && i < m.ids.length; i += by) if (there(m.ids[i] ?? "") && isFirst(m, i) && m.ids[i] !== m.ids[at]) return i;
  return null;
}
/** What the next meeting starts with: what was put off, and what nobody got to. */
export const leftOf = (m: Meeting): string[] => m.ids.filter((_id, i) => isFirst(m, i) && (isAt(m, i, m.later) || !isAt(m, i, m.seen)));

/** What came of a meeting, record by record. */
export interface MeetSum { decided: { id: string; said: { text: string; by: string }[] }[]; later: string[]; none: string[]; /** Nobody got to these. */ missed: string[] }
export function sumOf(m: Meeting, decisions: readonly { id: string; text: string; by: string }[], there: (id: string) => boolean): MeetSum {
  const sum: MeetSum = { decided: [], later: [], none: [], missed: [] };
  m.ids.forEach((id, i) => {
    if (!there(id) || !isFirst(m, i)) return;
    const said = decisions.filter((d) => d.id === id).map(({ text: what, by }) => ({ text: what, by }));
    if (said.length) sum.decided.push({ id, said });
    // Something can be decided and still be on for next time.
    if (isAt(m, i, m.later)) sum.later.push(id);
    else if (!isAt(m, i, m.seen) && !said.length) sum.missed.push(id);
    else if (!said.length) sum.none.push(id);
  });
  return sum;
}
/** The same in words, to paste somewhere else. */
export function sumText(m: Meeting, sum: MeetSum, title: (id: string) => string, day: string): string {
  const part = (head: string, rows: readonly string[]) => (rows.length ? [`\n${head}`, ...rows.map((x) => `- ${x}`)] : []);
  return [
    m.name, `${day}, led by ${m.lead.name}`,
    ...part("Decided", sum.decided.flatMap((d) => d.said.map((s) => `${title(d.id)}: ${s.text.replace(/\s*\n\s*/g, " ")}${s.by ? ` (${s.by})` : ""}`))),
    ...part("For next time", [...sum.later, ...sum.missed].map(title)), ...part("Talked about, nothing decided", sum.none.map(title)),
  ].join("\n");
}
