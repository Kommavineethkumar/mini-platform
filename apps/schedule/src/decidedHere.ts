// What was decided in a workspace or project, wherever it was: in a meeting, by a poll, in the discussion of a shared item, or on the
// Board. Pure, and the one reading of it: the recap of a week, the Decisions list and Mini's search read it, and so may any app that
// can read these rooms. It lives with Schedule because a meeting's decisions follow their event as Schedule's own rules say (talk.ts,
// cameOfIt.ts): one of an event that is gone, or of a date that was deleted, is not there.
//
// Everything here is shared with the place already. An event that only one person sees is in no room of the team, so nothing that was
// written down in one is ever here. A teammate's Mini wrote all of it: what is malformed is left out, and `who` is the person the
// Portal recorded, by the name they have here where that is known.
import type { CoreEntry } from "@mini/types/coreRoom";
import type { DiscussionEntry } from "@mini/types/discussionIndex";
import { winnerOf } from "@mini/types/itemQuestion";
import { oneLine as line } from "@mini/types/oneLine";
import { pollsOf } from "@mini/types/teamPolls";
import { readLeft } from "./cameOfIt";
import { eventProblem, type Person, type ScheduleEvent } from "./model";
import { homesOf } from "./talk";

export { SCHEDULE_ROOM } from "./model";
export { TALK_ROOM } from "./talk";
/** The app the rooms `SCHEDULE_ROOM` and `TALK_ROOM` belong to. */
export const SCHEDULE_APP = "dev.mini.schedule", BOARD_APP = "dev.mini.teamboard";
/** The label of a task that is a decision (apps/teamboard/src/decisions.ts), as it is compared. */
const DECISION = "decision";
const TITLE = 80, QUESTION = 170;

/** Where a decision opens. `view`: `openView` with this. `item`: a shared item, by its key. `poll`: Mini's own list of polls, at this one. */
export type Opens =
  | { by: "view"; app: string; view: string; params: Record<string, string> }
  | { by: "item"; app: string; view?: string; key: string }
  | { by: "poll"; key: string };
export interface DecidedThing {
  /** The same each time it is read. */
  id: string;
  from: "meeting" | "poll" | "item" | "board";
  at: number;
  /** What was decided: of a poll the answer that won. */
  text: string;
  /** What it is about: the meeting, the poll's question or the item. Empty for a task, whose words are the decision. */
  about: string;
  /** Who wrote it down, or asked the poll; null where that is not known. */
  who: Person | null;
  opens: Opens;
}
/** The people of the place by id, for names as they are now. */
export type Names = ReadonlyMap<string, string>;

/** `events`: the room `SCHEDULE_ROOM`, `talk`: the room `TALK_ROOM`, both of `SCHEDULE_APP`, as the Portal has them. */
export interface Meetings { events: readonly CoreEntry[]; talk: readonly CoreEntry[] }
const NO_NAMES: Names = new Map();

/** What each time of each shared event left behind, with the event itself. */
function meetingsOf({ events, talk }: Meetings, now: number, names: Names) {
  const all = new Map(events.flatMap((e) => (eventProblem(e.value) === null ? [[e.id, e.value as ScheduleEvent] as const] : [])));
  return readLeft(talk, homesOf(talk, all), names, now).all().map((m) => ({ ...m, title: line(all.get(m.event)?.title, TITLE), opens: { by: "view" as const, app: SCHEDULE_APP, view: "main", params: { eventId: m.event, day: m.day } } }));
}
/** What the meetings here decided. */
export const decidedInMeetings = (m: Meetings, now: number, names: Names = NO_NAMES): DecidedThing[] => meetingsOf(m, now, names).flatMap(({ title, opens, left }) =>
  left.outcomes.map((d): DecidedThing => ({ id: `meeting:${d.id}`, from: "meeting", at: d.at, text: line(d.text, 200), about: title, who: { id: d.by, name: line(d.name, TITLE) }, opens })));

/** A next step of a meeting that nobody ticked off and that is no task, so that no board says how it stands. */
export interface OpenStep { id: string; at: number; text: string; about: string; who: Person; due: string | null; opens: Opens }
export const openSteps = (m: Meetings, now: number, names: Names = NO_NAMES): OpenStep[] => meetingsOf(m, now, names).flatMap(({ title, opens, left }) =>
  left.steps.flatMap((s): OpenStep[] => (s.done || s.task ? [] : [{ id: s.id, at: s.at, text: line(s.text, 200), about: title, who: { id: s.who.id, name: line(s.who.name, TITLE) }, due: s.due, opens }])));

/** What polls came to, once they closed. `asked`: the core room of that name. One where two answers are level, or nobody answered, decided nothing. */
export const decidedInPolls = (asked: Iterable<CoreEntry>, now: number, names: Names = NO_NAMES): DecidedThing[] => pollsOf(asked, now).over.flatMap(({ poll, tally, ended }) => {
  const won = winnerOf(tally);
  return won === null || ended === undefined ? [] : [{
    id: `poll:${poll.key}`, from: "poll", at: ended, text: poll.question.answers[won], about: line(poll.question.text, QUESTION), who: { id: poll.by, name: names.get(poll.by) ?? poll.byName }, opens: { by: "poll", key: poll.key },
  }];
});

/** What was marked as decided in the discussions of shared items. */
export const decidedOnItems = (items: Iterable<Pick<DiscussionEntry, "app" | "view" | "key" | "title" | "decided">>, names: Names = NO_NAMES): DecidedThing[] => [...items].flatMap((i) =>
  (i.decided ?? []).map((d): DecidedThing => ({
    id: `item:${i.app}:${i.key}:${d.id}`, from: "item", at: d.at, text: d.text, about: line(i.title, TITLE), who: d.by ? { id: d.by.id, name: names.get(d.by.id) ?? d.by.name } : null, opens: { by: "item", app: i.app, ...(i.view ? { view: i.view } : {}), key: i.key },
  })));

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj) : []);
/** The column of finished work: the one its review rule names, else the last. */
function doneColumn(r: Record<string, unknown>): string | null {
  const board = isObj(r.board) ? r.board : r, flow = isObj(board.reviewWorkflow) ? board.reviewWorkflow : {}, last = list(board.columns).at(-1)?.id;
  return typeof flow.doneColumn === "string" ? flow.doneColumn : typeof last === "string" ? last : null;
}
/**
 * The decisions on the Board, by the task's id, from the Portal's own answer: a task labelled as one, once it says what was decided. That
 * is when it came from a note ("Decided on Dec 24 in …") or a workshop, or is in the last column. One that is still a question stays an
 * open task.
 */
export function decidedOnBoard(raw: unknown): ReadonlyMap<string, DecidedThing> {
  const r = isObj(raw) ? raw : {}, done = doneColumn(r), num = (v: unknown) => (typeof v === "number" ? v : 0);
  return new Map(list(r.tasks).flatMap((t): [string, DecidedThing][] => {
    const labels = Array.isArray(t.labels) ? t.labels.map((l) => line(l, 60).toLowerCase()) : [], text = line(t.title, 200), id = t.id;
    if (typeof id !== "string" || !text || !labels.includes(DECISION)) return [];
    const said = (at: unknown): [string, DecidedThing][] => [[id, { id: `board:${id}`, from: "board", at: num(at), text, about: "", who: null, opens: { by: "view", app: BOARD_APP, view: "main", params: { task: id } } }]];
    if (labels.includes("workshop") || /^Decided\b/m.test(typeof t.notes === "string" ? t.notes : "")) return said(t.createdAt);
    return t.column === done ? said(t.updatedAt) : [];
  }));
}

/** Every place of decisions, each left out where it could not be read. */
export interface DecidedFrom { meetings?: Meetings; asked?: Iterable<CoreEntry>; items?: Parameters<typeof decidedOnItems>[0]; board?: unknown; names?: Names }
/** All of it, the latest first. */
export function decidedHere(o: DecidedFrom, now: number): DecidedThing[] {
  return [
    ...(o.meetings ? decidedInMeetings(o.meetings, now, o.names) : []), ...(o.asked ? decidedInPolls(o.asked, now, o.names) : []),
    ...(o.items ? decidedOnItems(o.items, o.names) : []), ...decidedOnBoard(o.board).values(),
  ].sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
}
/** In one line: "Launch review: We open on a Tuesday", "Poll: Where do we eat? Pizza". */
export const decidedLine = (d: Pick<DecidedThing, "from" | "about" | "text">): string => (d.from === "poll" ? `Poll: ${d.about} ${d.text}` : d.about ? `${d.about}: ${d.text}` : d.text);
