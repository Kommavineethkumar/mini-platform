// The two actions behind "Take notes" on an event (Schedule): is there a note for this meeting and what did last time leave
// open, and make the note once. worker.ts gives them its own way to read, keep an earlier version and publish the sidebar.
//
// Making the note, moving last time's open to-dos into it and remembering which meeting it is for are one conditional write:
// two presses at once make one note, a to-do is never in two notes or in none, and a note changed meanwhile is read again.
import type { WorkerCtx } from "@mini/sdk/worker";
import { KEY_PREFIX, agentsOnlyRead, byAgent, extractActionItemLines, fromPerson, isTrashed, newId, stampWriter, type Note } from "../core";
import { readFollowUp } from "../followup/model";
import { meetingFacts, meetingOf, startNote, type MeetingFindInput, type MeetingFindOutput, type MeetingStartInput, type MeetingStartOutput } from "./model";
import { MEETING_KEY, earlierOf, meetingBook, meetingDay, recordOf, remember, stored, type Meeting, type MeetingBook, type MeetingRecord } from "./record";

export interface MeetingStore {
  /** The notes of these ids that are stored, Trash included. */
  read: (ids: string[]) => Promise<Map<string, Note>>;
  /** Keep a note's text as an earlier version before it is changed; rejects when it cannot. */
  keep: (note: Note, nextText: string) => Promise<void>;
  /** After a change: Mini's sidebar rows. */
  publish: () => Promise<void>;
}

/** Earlier notes looked at for one that is not in Trash. */
const LOOK_BACK = 8;
const ATTEMPTS = 5;

async function book(ctx: WorkerCtx): Promise<{ raw: unknown; meetings: MeetingBook }> {
  const raw = (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: MEETING_KEY }))?.value ?? null;
  return { raw, meetings: meetingBook(raw) };
}

const live = (n: Note | undefined): n is Note => !!n && typeof n.text === "string" && !isTrashed(n);

/** This meeting's note and the last one before it, as stored now. */
async function look(store: MeetingStore, meetings: MeetingBook, m: Meeting): Promise<{ note?: Note; last?: { note: Note; at: MeetingRecord } }> {
  const own = recordOf(meetings, m), before = earlierOf(meetings, m).slice(0, LOOK_BACK);
  const ids = [...new Set([...(own ? [own.noteId] : []), ...before.map((r) => r.noteId)])];
  if (!ids.length) return {};
  const notes = await store.read(ids);
  const note = own && notes.get(own.noteId);
  const at = before.find((r) => r.noteId !== own?.noteId && live(notes.get(r.noteId)));
  const last = at && notes.get(at.noteId);
  return { ...(live(note) ? { note } : {}), ...(at && last ? { last: { note: last, at } } : {}) };
}

const openIn = (n: Note): number => extractActionItemLines(n.text).length;
/** A note the person marked read only is changed by the person in Notes alone, so nothing is taken out of it from elsewhere. */
const stays = (n: Note, ctx: WorkerCtx): boolean => agentsOnlyRead(n) && !fromPerson(ctx.actor);

export async function findMeeting(input: MeetingFindInput, ctx: WorkerCtx, store: MeetingStore): Promise<MeetingFindOutput> {
  const m = meetingOf(input, input?.before ?? Date.now());
  const { note, last } = await look(store, (await book(ctx)).meetings, m);
  return {
    ...(note ? { note: { noteId: note.id, openTodos: openIn(note), decisions: readFollowUp(note.text).lines.decided.length } } : {}),
    ...(last ? { last: { noteId: last.note.id, day: meetingDay(last.at), openTodos: openIn(last.note), ...(stays(last.note, ctx) ? { stays: true as const } : {}) } } : {}),
  };
}

export async function startMeeting(input: MeetingStartInput, ctx: WorkerCtx, store: MeetingStore): Promise<MeetingStartOutput> {
  const workspace = ctx.context.workspace;
  if (input?.expectedWorkspace !== undefined && input.expectedWorkspace !== workspace) throw new Error("Workspace changed; return to the original workspace to take notes.");
  const m = meetingOf(input, input?.start), facts = meetingFacts(input, m);
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const { raw, meetings } = await book(ctx);
    const { note, last } = await look(store, meetings, m);
    if (note) return { noteId: note.id, created: false, moved: 0 };
    const from = input.carry !== false && last && !stays(last.note, ctx) ? last.note : undefined;
    let begun = startNote(facts, from?.text);
    if (from && begun.last !== undefined) {
      // Without an earlier version to go back to, the to-dos stay where they are.
      try { await store.keep(from, begun.last); } catch { begun = startNote(facts); }
    }
    const now = Date.now(), id = newId(now), key = KEY_PREFIX + id;
    const made: Note = { id, text: begun.text, pinned: false, createdAt: now, updatedAt: now };
    const checks: Record<string, unknown> = { [MEETING_KEY]: raw === null ? { present: false } : { present: true, value: raw }, [key]: { present: false } };
    const entries: Record<string, unknown> = { [MEETING_KEY]: stored(remember(meetings, { ...m, noteId: id, at: now })), [key]: made };
    if (from && begun.last !== undefined) {
      checks[KEY_PREFIX + from.id] = { present: true, value: from };
      entries[KEY_PREFIX + from.id] = stampWriter(from, { ...from, text: begun.last, updatedAt: now }, byAgent(ctx.actor));
    }
    const wrote = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", { expectedWorkspace: workspace, checks, entries }).catch((e) => {
      if (/has no operation|unknown op/i.test(String((e as Error)?.message ?? e))) throw new Error("Update Mini to take notes for a meeting.");
      throw e;
    });
    if (wrote?.swapped !== true) continue;
    ctx.log("meeting note", id, "moved", begun.moved.length);
    await store.publish();
    return { noteId: id, created: true, moved: begun.moved.length };
  }
  throw new Error("Your notes kept changing while this one was being made, so nothing was changed. Try again.");
}
