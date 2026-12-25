// The note, the event, the look back or the question for everybody a team's rule makes (teamRulesRun.ts). A note and an event are an entry of
// the app's own shared room, as the person who set the rule off, linked to the task it is about so each is found from the other. Nobody
// is invited: everybody who has the place sees both.
import type { CollabScope } from "@mini/types";
import type { CoreEntry } from "@mini/types/coreRoom";
import { ABOUT_MAX, looksOf } from "@mini/types/lookBacks";
import { goalLine } from "@mini/types/teamGoals";
import { pollsOf } from "@mini/types/teamPolls";
import { EVENT_MINUTES, RULE_VIA, clock, madeTitle, type Back, type RunItem, type Step, type StepDone } from "@mini/types/teamRules";
import { req } from "../api/client";
import { entriesNow } from "./askedRoom";
import { NotKept } from "./firstStepsStore";
import { closeChoices } from "./itemQuestionLogic";
import { dropLook, startLook } from "./lookBackStore";
import { askPoll, dropPoll } from "./pollsStore";
import { readTeamRoom, teamRoomPath } from "./coreRooms";
import { dayKey } from "./starterSets";
import { STARTER_APPS } from "./starterApps";
import { starterAppHere } from "./starters";
import { eventEntry, noteEntry, randomWord } from "./starterValues";
import { linkOf, stored, type Work } from "../../../../apps/teamboard/src/linkedWork";

const NAME_MAX = 120;
const ROOM = { note: "notes", event: "schedule" } as const, LINKS = "board.work";
const session = `rules-${randomWord(12)}`;
type Op = { op: "set"; id: string; value: unknown; ifSeq: number } | { op: "del"; id: string; ifSeq: number };
/** One change to an app's shared room. The number it got, or null when the entry is another one by now. */
async function send(scope: CollabScope, app: string, room: string, op: Op): Promise<number | null> {
  const path = teamRoomPath(scope, app, room, "/ops");
  const r = path ? await req<{ applied?: { seq?: unknown }[] } | null>("POST", path, { session, ops: [op] }) : null, seq = r?.applied?.[0]?.seq;
  return typeof seq === "number" ? seq : null;
}
/** On the task's card: what was made for it. Without it the note or the event is still there. */
async function link(scope: CollabScope, item: RunItem, work: Work): Promise<{ id: string; seq: number } | undefined> {
  const l = item.app === STARTER_APPS.task.id ? linkOf(item.key, work, Date.now()) : null;
  const seq = l && await send(scope, STARTER_APPS.task.id, LINKS, { op: "set", id: l.key, value: stored(l), ifSeq: 0 }).catch(() => null);
  return l && seq ? { id: l.key, seq } : undefined;
}

/** Start a note that has its name and says what it is about. */
export async function startNote(scope: CollabScope, s: Extract<Step, { do: "note" }>, item: RunItem, words: string, tell?: string): Promise<StepDone> {
  if (!starterAppHere(STARTER_APPS.note.id)) return { ok: false, words: "No note was started: Notes is not on in your Mini" };
  const title = madeTitle(s.title, words, NAME_MAX), entry = noteEntry({ kind: "note", id: "rule", title, text: `${title}\n\n${tell ? `${tell}\n\n` : words === item.title ? "" : `About ${item.title}\n\n`}` }, Date.now());
  const seq = await send(scope, STARTER_APPS.note.id, ROOM.note, { op: "set", ...entry, ifSeq: 0 });
  if (seq === null) return { ok: false, words: "No note was started: Notes did not take it" };
  const to = await link(scope, item, { from: "notes", title, back: { noteId: entry.id } });
  return { ok: true, words: `Started the note “${title}”`, back: { kind: "note", id: entry.id, seq, ...(to ? { link: to } : {}) } };
}
/** Put half an hour on the place's Schedule, with whoever set the rule off as its host. */
export async function startEvent(scope: CollabScope, s: Extract<Step, { do: "event" }>, item: RunItem, words: string): Promise<StepDone> {
  if (!starterAppHere(STARTER_APPS.event.id)) return { ok: false, words: "Nothing was put on the Schedule: it is not on in your Mini" };
  const d = new Date(), start = new Date(d.getFullYear(), d.getMonth(), d.getDate() + s.days, Math.floor(s.at / 60), s.at % 60).getTime(), title = madeTitle(s.title, words, NAME_MAX);
  const entry = eventEntry({ kind: "event", id: "rule", title, type: "meeting", start, end: start + EVENT_MINUTES * 60_000 }, { id: scope.self?.id ?? "", name: scope.self?.name || "A teammate" });
  const seq = await send(scope, STARTER_APPS.event.id, ROOM.event, { op: "set", ...entry, ifSeq: 0 });
  if (seq === null) return { ok: false, words: "Nothing was put on the Schedule: it did not take the event" };
  const to = await link(scope, item, { from: "schedule", title, back: { eventId: entry.id, day: dayKey(start) } });
  return { ok: true, words: `Put “${title}” on the Schedule for ${new Date(start).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })} at ${clock(s.at)}`, back: { kind: "event", id: entry.id, seq, ...(to ? { link: to } : {}) } };
}
/** Ask everybody how it went. It is open to them as one a person started, and says that a rule did. */
export async function startLookBack(scope: CollabScope, words: string): Promise<StepDone> {
  const about = goalLine(words, ABOUT_MAX);
  try {
    const id = await startLook(scope, words, scope.self?.name || "A teammate", closeChoices(Date.now()).at(-1)?.until, randomWord(12), RULE_VIA);
    return { ok: true, words: `Started a look back on “${about}”`, back: { kind: "look", id } };
  } catch (e) {
    if (e instanceof NotKept) return { ok: false, words: `No look back was started: ${e.message}` };
    throw e;
  }
}
/** Ask everybody one question. It is a poll as one a person asks, in the name of whoever set the rule off, and says that a rule did. It is over before the rule asks `again`, so that two of the same are not open at once. */
export async function askEverybody(scope: CollabScope, s: Extract<Step, { do: "ask" }>, again = Number.POSITIVE_INFINITY): Promise<StepDone> {
  try {
    const id = await askPoll(scope, { text: s.text, answers: s.answers, several: false }, scope.self?.name || "A teammate", Math.min(Date.now() + s.days * 86_400_000, again), RULE_VIA);
    return { ok: true, words: `Asked everybody “${s.text}”`, back: { kind: "ask", id } };
  } catch (e) {
    if (e instanceof NotKept) return { ok: false, words: `Nobody was asked: ${e.message}` };
    throw e;
  }
}
/** Take one out while nobody has said anything in it, and put it back when somebody did in that very moment. `find`: it, and whether anybody did. False when somebody has. */
async function dropUnused(scope: CollabScope, find: (all: Iterable<CoreEntry>) => { key: string; used: boolean } | undefined, drop: () => Promise<{ undo: () => Promise<void> }>): Promise<boolean> {
  const had = (await entriesNow(scope)) ?? never(), it = find(had.values()), was = it && had.get(it.key);
  if (!it || !was) return true;
  if (it.used) return false;
  const { undo } = await drop(), now = await entriesNow(scope);
  if (!now || !find([...now.values(), was])?.used) return true;
  await undo();
  return false;
}
/** Take a poll back out while nobody has answered. False when somebody has. */
export const dropAsked = (scope: CollabScope, key: string): Promise<boolean> => dropUnused(scope, (entries) => {
  const all = pollsOf(entries, Date.now()), it = [...all.open, ...all.over].find((c) => c.poll.key === key);
  return it && { key, used: !!(it.tally.people || it.made?.length) };
}, () => dropPoll(scope, key));
/** Take a look back out while nobody has written in it. False when somebody has. */
export const dropLookBack = (scope: CollabScope, id: string): Promise<boolean> => dropUnused(scope, (entries) => {
  const all = looksOf(entries, Date.now()), it = [...all.open, ...all.over].find((l) => l.look.id === id);
  return it && { key: it.look.key, used: !!(it.notes.length || it.next.length) };
}, () => dropLook(scope, id));
const never = (): never => { throw new NotKept("Mini cannot reach your team right now."); };
/** Take out what was made while nobody has changed it. False when somebody has. */
export async function dropMade(scope: CollabScope, b: Extract<Back, { kind: "note" | "event" }>): Promise<boolean> {
  const app = STARTER_APPS[b.kind].id, gone = (await send(scope, app, ROOM[b.kind], { op: "del", id: b.id, ifSeq: b.seq })) !== null || !(await readTeamRoom(scope, app, ROOM[b.kind])).some((e) => e.id === b.id);
  if (gone && b.link) await send(scope, STARTER_APPS.task.id, LINKS, { op: "del", id: b.link.id, ifSeq: b.link.seq }).catch(() => null);
  return gone;
}
