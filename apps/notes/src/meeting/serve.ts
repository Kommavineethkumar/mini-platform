// The two actions behind "Take notes" on an event (Schedule): is there a note for this meeting and what did last time leave
// open, and make the note once. And the two behind "Bring up in a meeting…" (Board, Check-ins): put a line on a meeting's
// list, and take it back (bring.ts). worker.ts gives them its own way to read, keep an earlier version and publish the sidebar.
//
// Making the note, moving last time's open to-dos into it and remembering which meeting it is for are one conditional write:
// two presses at once make one note, a to-do is never in two notes or in none, and a note changed meanwhile is read again.
// Lines waiting to be brought up go into the note in that same write.
import type { WorkerCtx } from "@mini/sdk/worker";
import { KEY_PREFIX, MAX_TEXT, agentsOnlyRead, byAgent, extractActionItemLines, fromPerson, isTrashed, newId, stampWriter, type Note } from "../core";
import { decisionLines } from "../board/decided";
import { BRING_KEY, PER_MEETING, STAYS, bringCount, bringList, bringOf, forMeeting, hasLine, keptLines, putLines, storedBring, takeLine, type Bring, type MeetingAddInput, type MeetingAddOutput, type MeetingUndoInput, type MeetingUndoOutput } from "./bring";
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

const readKey = async (ctx: WorkerCtx, key: string): Promise<unknown> => (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value ?? null;
async function book(ctx: WorkerCtx): Promise<{ raw: unknown; meetings: MeetingBook; rawBring: unknown; bring: Bring[] }> {
  const [raw, rawBring] = await Promise.all([readKey(ctx, MEETING_KEY), readKey(ctx, BRING_KEY)]);
  return { raw, meetings: meetingBook(raw), rawBring, bring: bringList(rawBring) };
}
/** A key as it was read, for a write that only goes through while it still is so. */
const asRead = (raw: unknown) => (raw === null ? { present: false } : { present: true, value: raw });
/** Writes only what nobody changed since it was read; false when somebody did. */
async function writeAsRead(ctx: WorkerCtx, checks: Record<string, unknown>, entries: Record<string, unknown>, update: string): Promise<boolean> {
  const wrote = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", { expectedWorkspace: ctx.context.workspace, checks, entries }).catch((e) => {
    if (/has no operation|unknown op/i.test(String((e as Error)?.message ?? e))) throw new Error(update);
    throw e;
  });
  return wrote?.swapped === true;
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
  const { meetings, bring } = await book(ctx), { note, last } = await look(store, meetings, m);
  const things = (note ? bringCount(note.text) : 0) + forMeeting(bring, m).filter((b) => !b.noteId).length;
  return {
    ...(note ? { note: { noteId: note.id, openTodos: openIn(note), decisions: decisionLines(note.text).length } } : {}),
    ...(last ? { last: { noteId: last.note.id, day: meetingDay(last.at), openTodos: openIn(last.note), ...(stays(last.note, ctx) ? { stays: true as const } : {}) } } : {}),
    ...(things ? { bring: things } : {}),
  };
}

/** The list with these lines noted as being in a note; the first of them made the heading when it was not there for something else. */
const inNote = (all: readonly Bring[], put: readonly Bring[], noteId: string, head: boolean): Bring[] =>
  all.map((b) => (put.some((p) => p.id === b.id) ? { ...b, noteId, ...(head && b.id === put[0]?.id ? { head: true as const } : {}) } : b));

export async function startMeeting(input: MeetingStartInput, ctx: WorkerCtx, store: MeetingStore): Promise<MeetingStartOutput> {
  const workspace = ctx.context.workspace;
  if (input?.expectedWorkspace !== undefined && input.expectedWorkspace !== workspace) throw Object.assign(new Error("Workspace changed; return to the original workspace to take notes."), { code: "conflict" });
  const m = meetingOf(input, input?.start), asked = meetingFacts(input, m);
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const { raw, meetings, rawBring, bring } = await book(ctx);
    const waiting = forMeeting(bring, m).filter((b) => !b.noteId);
    const facts = { ...asked, agenda: [...asked.agenda, ...waiting.map((b) => b.line)] };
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
    const checks: Record<string, unknown> = { [MEETING_KEY]: asRead(raw), [BRING_KEY]: asRead(rawBring), [key]: { present: false } };
    const entries: Record<string, unknown> = { [MEETING_KEY]: stored(remember(meetings, { ...m, noteId: id, at: now }), raw), [key]: made };
    if (waiting.length) entries[BRING_KEY] = storedBring(keptLines(inNote(bring, waiting, id, !asked.agenda.length), now), rawBring, now);
    if (from && begun.last !== undefined) {
      checks[KEY_PREFIX + from.id] = { present: true, value: from };
      entries[KEY_PREFIX + from.id] = stampWriter(from, { ...from, text: begun.last, updatedAt: now }, byAgent(ctx.actor));
    }
    if (!await writeAsRead(ctx, checks, entries, "Update Mini to take notes for a meeting.")) continue;
    ctx.log("meeting note", id, "moved", begun.moved.length);
    await store.publish();
    return { noteId: id, created: true, moved: begun.moved.length, ...(waiting.length ? { brought: waiting.length } : {}) };
  }
  throw Object.assign(new Error("Your notes kept changing while this one was being made, so nothing was changed. Try again."), { code: "conflict" });
}

const changing = () => new Error("Your notes kept changing meanwhile, so nothing was changed. Try again.");
const moved = (input: { expectedWorkspace?: string } | undefined, ctx: WorkerCtx) => {
  if (input?.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw Object.assign(new Error("Workspace changed; return to the original workspace and try again."), { code: "conflict" });
};

/** Puts one line on a meeting's list: into its note when there is one, else it waits for the note. The same line twice is one. */
export async function addToMeeting(input: MeetingAddInput, ctx: WorkerCtx, store: MeetingStore): Promise<MeetingAddOutput> {
  moved(input, ctx);
  const now = Date.now(), { actor } = ctx, mine = bringOf(input, actor.kind === "app" ? actor.appId : undefined, now);
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const { raw, meetings, rawBring, bring } = await book(ctx);
    const { note } = await look(store, meetings, mine);
    const was = bring.find((b) => b.id === mine.id);
    // On the list already: still waiting for a note, or still in this one as it was put there.
    if (was && (note ? was.noteId === note.id && hasLine(note.text, was.line) : !was.noteId)) return { id: mine.id, added: false, waiting: !note, ...(note ? { noteId: note.id } : {}) };
    const others = bring.filter((b) => b.id !== mine.id), waiting = forMeeting(others, mine).filter((b) => !b.noteId);
    if ((note ? bringCount(note.text) : 0) + waiting.length >= PER_MEETING) throw Object.assign(new Error(STAYS.full), { code: "conflict" });
    const checks: Record<string, unknown> = { [MEETING_KEY]: asRead(raw), [BRING_KEY]: asRead(rawBring) }, entries: Record<string, unknown> = {};
    let lines = [...others, mine];
    if (note) {
      if (stays(note, ctx)) throw Object.assign(new Error(STAYS.readOnly), { code: "conflict" });
      // Anything that waited while this note was in Trash goes in with it.
      const put = [...waiting, mine], next = putLines(note.text, put.map((b) => b.line));
      if (next.text.length > MAX_TEXT) throw Object.assign(new Error("The notes of this meeting have no room for another line."), { code: "conflict" });
      lines = inNote(lines, put, note.id, next.head);
      await store.keep(note, next.text).catch(() => { /* a line more is easy to take out again */ });
      checks[KEY_PREFIX + note.id] = { present: true, value: note };
      entries[KEY_PREFIX + note.id] = stampWriter(note, { ...note, text: next.text, updatedAt: now }, byAgent(actor));
    }
    entries[BRING_KEY] = storedBring(keptLines(lines, now), rawBring, now);
    if (!await writeAsRead(ctx, checks, entries, "Update Mini to bring something up in a meeting.")) continue;
    ctx.log("to bring up", mine.id, note ? "in the note" : "waiting");
    if (note) await store.publish();
    return { id: mine.id, added: true, waiting: !note, ...(note ? { noteId: note.id } : {}) };
  }
  throw changing();
}

/** Takes a line that was added back, only while it still reads as it was put there, and only for the app that added it or the person. */
export async function undoAdd(input: MeetingUndoInput, ctx: WorkerCtx, store: MeetingStore): Promise<MeetingUndoOutput> {
  moved(input, ctx);
  if (typeof input?.id !== "string") throw Object.assign(new Error('"id" must be the one the line was added with'), { code: "invalid_input" });
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const { rawBring, bring } = await book(ctx);
    const was = bring.find((b) => b.id === input.id && (ctx.actor.kind !== "app" || fromPerson(ctx.actor) || b.by === ctx.actor.appId));
    if (!was) return { removed: false, message: STAYS.gone };
    const checks: Record<string, unknown> = { [BRING_KEY]: asRead(rawBring) }, entries: Record<string, unknown> = {}, now = Date.now();
    let left = bring.filter((b) => b !== was);
    const found = was.noteId ? (await store.read([was.noteId])).get(was.noteId) : undefined;
    if (was.noteId) {
      if (!live(found)) return { removed: false, message: STAYS.gone };
      if (stays(found, ctx)) return { removed: false, message: STAYS.readOnly };
      const text = takeLine(found.text, was.line, was.head === true);
      if (text === null) return { removed: false, message: STAYS.changed };
      // The heading made for it goes with the last line that was put under it.
      const next = was.head ? left.find((b) => b.noteId === was.noteId) : undefined;
      if (next) left = left.map((b) => (b === next ? { ...b, head: true as const } : b));
      await store.keep(found, text).catch(() => { /* the line is one this app put there */ });
      checks[KEY_PREFIX + found.id] = { present: true, value: found };
      entries[KEY_PREFIX + found.id] = stampWriter(found, { ...found, text, updatedAt: now }, byAgent(ctx.actor));
    }
    entries[BRING_KEY] = storedBring(left, rawBring, now);
    if (!await writeAsRead(ctx, checks, entries, "Update Mini to undo this.")) continue;
    if (was.noteId) await store.publish();
    return { removed: true };
  }
  throw changing();
}
