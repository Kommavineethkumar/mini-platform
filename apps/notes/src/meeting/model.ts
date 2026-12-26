// Notes for a meeting (`notes.meeting.find.v1`, `notes.meeting.start.v1`): what may be asked, and the words a new note starts
// with. Pure. The headings are ones "Write a follow-up" reads (followup/model.ts): Decisions gathers decisions, a checkbox
// anywhere is a to-do.
import { MONTHS, sayDate } from "@mini/sdk/days";
import { MAX_TEXT, titleOf } from "../core";
import { dateOf, takeTodos, type Moved } from "../today/model";
import { isMeetingKey, isTime, meetingDay, type Meeting } from "./record";

/** Another app asks about one meeting: `key` is its event, with `@YYYY-MM-DD` for one time of a repeating event (`series`). */
export interface MeetingFindInput {
  key: string;
  series?: string;
  /** When this meeting starts (ms): an earlier note is one of a meeting before this. */
  before?: number;
}
/** Ids, a day and counts. Never a note's words. */
export interface MeetingFindOutput {
  /** This meeting's own note, when it has one that is not in Trash. */
  note?: { noteId: string; openTodos: number; /** What the note says was decided, as "Add to Board" lists it. */ decisions: number };
  /** The newest earlier note of the same repeating event. `stays`: its to-dos can't be moved (the person marked it read only for agents and apps). */
  last?: { noteId: string; day: string; openTodos: number; stays?: true };
  /** How many things are to be brought up: those in the note's list, and those waiting for a note. Left out when there are none. */
  bring?: number;
}
export interface MeetingStartInput {
  key: string;
  series?: string;
  title: string;
  start: number;
  end: number;
  /** The other people's names. */
  people?: string[];
  /** The event's own notes: what the person wanted to bring up. */
  agenda?: string;
  /** The day and the times as the person reads them. The worker writes English only, so the app that shows them says them. */
  dayText?: string;
  timeText?: string;
  /** false: leave the to-dos of last time where they are. */
  carry?: boolean;
  expectedWorkspace?: string;
}
export interface MeetingStartOutput { noteId: string; created: boolean; /** To-dos moved here from last time. */ moved: number; /** Things that were waiting to be brought up and are in the note now. Left out when there were none. */ brought?: number }

/** `todos`: its open to-dos are asked for too, to be offered as the meeting's next steps. */
export interface TeamMeetingInput { key: string; todos?: boolean }
/** No word of the note but the open to-dos, and those only when asked. `noteId`: left out while nobody has started it, or this device has not heard of it. */
export interface TeamMeetingOutput { /** The place in front is a team's, so its members can share notes. */ team: boolean; noteId?: string; todos?: { text: string; due?: string }[] }

const PEOPLE_MOST = 70, NAME_MOST = 80, AGENDA_MOST = 4000, AGENDA_LINES = 80, WORDS_MOST = 80, TITLE_MOST = 300;
/** `titleOf` cuts a longer one, and a link to the note goes by its title. */
const NOTE_TITLE = 80;

const oneLine = (v: unknown, most: number): string => {
  const s = typeof v === "string" ? v.slice(0, most * 4).replace(/\s+/g, " ").trim() : "";
  return s.length > most ? `${s.slice(0, most - 1).trimEnd()}…` : s;
};

export function meetingOf(input: { key?: unknown; series?: unknown } | null | undefined, start: unknown): Meeting {
  if (!isMeetingKey(input?.key)) throw Object.assign(new Error('"key" must name the event'), { code: "invalid_input" });
  if (input.series !== undefined && !isMeetingKey(input.series)) throw Object.assign(new Error('"series" must name the repeating event'), { code: "invalid_input" });
  if (!isTime(start)) throw Object.assign(new Error("Say when the meeting starts, in ms"), { code: "invalid_input" });
  return { key: input.key, ...(input.series !== undefined ? { series: input.series } : {}), start };
}

/** What a new note is made from, checked and cut. */
export interface MeetingFacts { title: string; day: string; time: string; people: string[]; agenda: string[] }

const two = (n: number) => String(n).padStart(2, "0");
const clock = (ms: number) => { const d = new Date(ms); return `${two(d.getHours())}:${two(d.getMinutes())}`; };

/** The event's notes as plain lines: no headings, boxes, fences or rules, so they read as things to bring up and nothing else. */
export function agendaLines(text: unknown): string[] {
  if (typeof text !== "string") return [];
  const out: string[] = [];
  let step = 0;
  for (const raw of text.slice(0, AGENDA_MOST).split(/\r?\n/)) {
    if (/^\s*(?:`{3,}|~{3,})/.test(raw) || /^\s*(?:[-*_=]\s*){3,}$/.test(raw)) continue;
    const indent = (raw.match(/^\s*/)?.[0] ?? "").replace(/\t/g, "    ").length;
    const words = oneLine(raw.replace(/^\s*(?:#{1,6}\s+|>\s*)*(?:(?:[-*+•]|\d{1,3}[.)])\s+)?(?:\[[ xX]\]\s+)?/, ""), 500);
    if (!words) continue;
    step = out.length ? Math.min(step + 1, indent >> 1, 3) : 0;
    out.push(`${"  ".repeat(step)}- ${words}`);
    if (out.length >= AGENDA_LINES) break;
  }
  return out;
}

export function meetingFacts(input: MeetingStartInput, m: Meeting): MeetingFacts {
  if (typeof input.title !== "string") throw Object.assign(new Error('"title" must be the event\'s title'), { code: "invalid_input" });
  if (!isTime(input.end) || input.end <= m.start) throw Object.assign(new Error('"end" must be a time after "start"'), { code: "invalid_input" });
  // A title written as a list line or a box would make the note's first line a to-do.
  const title = oneLine(input.title.replace(/^\s*(?:(?:#{1,6}|>|[-*+])\s+)*(?:\[[ xX]\]\s+)?/, ""), TITLE_MOST) || "Meeting";
  const people = (Array.isArray(input.people) ? input.people.slice(0, PEOPLE_MOST) : []).map((p) => oneLine(p, NAME_MOST)).filter(Boolean);
  return {
    title,
    day: oneLine(input.dayText, 40) || ((d) => sayDate(d.getDate(), MONTHS[d.getMonth()] ?? "", d.getFullYear()))(dateOf(meetingDay(m))),
    time: oneLine(input.timeText, WORDS_MOST) || `${clock(m.start)} – ${clock(input.end)}`,
    people: [...new Set(people)],
    agenda: agendaLines(input.agenda),
  };
}

/** "Asha", "Asha and Ben", "Asha, Ben and Lena". */
const together = (names: readonly string[]): string =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** The note's first line: the event and the day, short enough that the note's title is the whole of it. */
export function noteTitle({ title, day }: Pick<MeetingFacts, "title" | "day">): string {
  const room = NOTE_TITLE - day.length - 2;
  if (title.length <= room) return `${title}, ${day}`;
  const cut = title.slice(0, room - 1), word = cut.lastIndexOf(" ");
  return `${(word > room / 2 ? cut.slice(0, word) : cut).replace(/[\s,;:.–-]+$/, "")}…, ${day}`;
}

/** The whole note. `open`: the to-dos that come along from last time, as checkbox lines. */
export function meetingNote(f: MeetingFacts, open: readonly string[] = []): string {
  const title = noteTitle(f), whole = title.startsWith(`${f.title}, `) ? [] : [f.title, ""];
  const part = (head: string, lines: readonly string[]) => (lines.length ? [`## ${head}`, "", ...lines, ""] : []);
  return [
    title, "",
    ...whole,
    `${f.time}${f.people.length ? ` with ${together(f.people)}` : ""}`, "",
    ...part("To bring up", f.agenda),
    ...part("Still open from last time", open),
    // Two empty lines: one to write on, one before the next heading.
    "## Notes", "", "", "## Decisions", "", "", "## To-dos", "", "",
  ].join("\n");
}

/** The new note and, when to-dos come along, last time's note with each left as words that say where it went. */
export interface Started { text: string; moved: Moved[]; last?: string }
export function startNote(f: MeetingFacts, last?: string): Started {
  const alone: Started = { text: meetingNote(f), moved: [] };
  if (last === undefined) return alone;
  const taken = takeTodos(last, titleOf(noteTitle(f)));
  const text = meetingNote(f, taken.moved.map((m) => m.added));
  // No room for them in either note: they stay where they are, whole.
  if (!taken.moved.length || text.length > MAX_TEXT || taken.text.length > MAX_TEXT) return alone;
  return { text, moved: taken.moved, last: taken.text };
}

/** Where the writing goes on in a meeting's note: under its Notes heading, on the empty line there or after what is written. A note without one goes on at its end. */
export function placeToWrite(text: string): number {
  const head = /^#{1,6} +Notes *$/m.exec(text);
  if (!head) return text.length;
  const from = head.index + head[0].length, next = /^#{1,6} /m.exec(text.slice(from + 1));
  const said = text.slice(from, next ? from + 1 + next.index : text.length).trimEnd().length;
  // Nothing there yet: the first of the two empty lines, so that one is left before the next heading.
  return from + (said || Math.min(1, text.length - from));
}
