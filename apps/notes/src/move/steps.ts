// "Move or copy to another workspace" (docs/design/move-work.md), Notes' five steps (sdk/types/moveWork.ts says when each is asked).
// The person's own notes are read and written here; a team's are named in `need` and `writes`, and Mini's window does that as the person.
// Every step can be asked twice: the note there is named after the move's token, and what is already so is left as it is.
import type { WorkerCtx } from "@mini/sdk/worker";
import { mineId, mineKey } from "@mini/sdk/linked";
import { type BackInput, changedSince, type GiveInput, isMoveToken, type LeaveInput, type MoveParcel, moverOnly, type Needs, readTake, type RoomRow, rowsIn, type StepOutput, type TakeInput, type TakeOutput, type UntakeInput, usedThere } from "@mini/types/moveWork";
import { NOTES_ROOM, validNote } from "../collab";
import { isTrashed, KEY_PREFIX, type Note, REV_PREFIX, requireId, type Revision, titleOf } from "../core";
import { bodyOf, fitsTeam, linksTo, noteThere, parcelOf, revsThere, stateOf, type Way } from "./model";

export interface MoveActions {
  "notes.move.give.v1": { input: GiveInput; output: MoveParcel | Needs };
  "notes.move.take.v1": { input: TakeInput; output: TakeOutput | Needs };
  "notes.move.leave.v1": { input: LeaveInput; output: StepOutput | Needs };
  "notes.move.back.v1": { input: BackInput; output: StepOutput | Needs };
  "notes.move.untake.v1": { input: UntakeInput; output: StepOutput | Needs };
}
/** What a team's deleted notes are kept in (@mini/past). */
const PAST_ROOM = `${NOTES_ROOM}-past`;
const DONE: StepOutput = { done: true };
const refuse = (code: string, message: string) => Object.assign(new Error(message), { code });
const gone = () => refuse("not_found", "That note is no longer here.");
const noToken = () => refuse("invalid_input", "That is not something Mini can bring back.");

export interface MoveParts {
  note(ctx: WorkerCtx, id: string): Promise<Note | null>;
  revs(ctx: WorkerCtx, id: string): Promise<Revision[]>;
  /** Every live note of this person's here, a few at a time. */
  each(ctx: WorkerCtx, see: (n: Note) => void): Promise<void>;
  /** The list beside the notes and what is kept about one, after it came or went. */
  after(ctx: WorkerCtx, goneId?: string): Promise<void>;
}

/** Writes only while what is stored is still as it was read, all of it or nothing. */
async function swap(ctx: WorkerCtx, id: string, was: Note | null, to: { note?: Note; revs?: Revision[]; remove?: true }): Promise<boolean> {
  const key = KEY_PREFIX + id, rev = REV_PREFIX + id;
  const r = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchangeMany", {
    expectedWorkspace: ctx.context.workspace, checks: { [key]: was ? { present: true, value: was } : { present: false } },
    ...(to.remove ? { deleteKeys: [key, rev] } : { entries: { ...(to.note ? { [key]: to.note } : {}), ...(to.revs?.length ? { [rev]: to.revs } : {}) } }),
  });
  return r?.swapped === true;
}
const row = (rows: readonly RoomRow[], id: string): (RoomRow & { value: Note }) | undefined => rows.find((r): r is RoomRow & { value: Note } => r.id === id && validNote(r.id, r.value) === null);
/** Its id there: one for each move, and sorted by when that was, as every note's is. */
const idFor = (token: string) => `n_${token}`;
const keyOf = (id: string) => id.toLowerCase();

export function moveActions(at: MoveParts): { [K in keyof MoveActions]: (input: MoveActions[K]["input"], ctx: WorkerCtx) => Promise<MoveActions[K]["output"]> } {
  return {
    async "notes.move.give.v1"(input, ctx) {
      moverOnly(ctx);
      const own = mineId(input.key), names = new Map<string, string>();
      if (own) {
        const n = await at.note(ctx, requireId(own));
        if (!n || isTrashed(n)) throw gone();
        // The one edited last has the name, as when a link is pressed.
        const newest = new Map<string, number>();
        if (n.text.includes("[[")) await at.each(ctx, (x) => { const t = keyOf(titleOf(x.text)); if ((newest.get(t) ?? -1) < x.updatedAt) { newest.set(t, x.updatedAt); names.set(t, mineKey(x.id)); } });
        return parcelOf({ v: 1, note: n, revs: await at.revs(ctx, own), links: linksTo(n, names), team: false }, input.key);
      }
      const rows = rowsIn(input.rooms, NOTES_ROOM), n = rows && row(rows, input.key)?.value;
      if (!rows) return { need: [{ room: NOTES_ROOM }] };
      if (!n || isTrashed(n)) throw gone();
      const notes = rows.map((r) => r.value as Note).filter((x) => validNote(x?.id, x) === null && !isTrashed(x)).sort((a, b) => a.updatedAt - b.updatedAt);
      for (const x of notes) names.set(keyOf(titleOf(x.text)), x.id);
      return parcelOf({ v: 1, note: n, revs: [], links: linksTo(n, names), team: true }, input.key);
    },

    async "notes.move.take.v1"(input, ctx) {
      moverOnly(ctx);
      const ask = readTake(input, ctx.context), body = bodyOf(ask.parcel.body), id = idFor(ask.token), team = ask.team === true;
      if (!body) throw refuse("invalid_input", "That is not a note.");
      // For everyone in a team, a link to a note that only this person has leads nowhere.
      const way: Way = { from: ask.from, links: body.links, words: team && !ask.from.account, pictures: team ? {} : ask.pictures ?? {} };
      const note = noteThere(body, id, way, team), out = { key: team ? id : mineKey(id), title: titleOf(note.text), mark: stateOf(note) };
      if (team) {
        const rows = rowsIn(ask.rooms, NOTES_ROOM);
        if (!rows) return { need: [{ room: NOTES_ROOM, ids: [id] }] };
        if (!fitsTeam(note, 0)) throw refuse("too_large", "It is too long to share with everyone.");
        return { ...out, writes: rows.some((r) => r.id === id) ? [] : [{ room: NOTES_ROOM, ops: [{ op: "set", id, value: note }] }] };
      }
      if (await at.note(ctx, id)) return out;
      if (!await swap(ctx, id, null, { note, revs: revsThere(body, way) }) && !await at.note(ctx, id)) throw refuse("conflict", "Notes was busy. Try again.");
      await at.after(ctx);
      return out;
    },

    async "notes.move.leave.v1"(input, ctx) {
      moverOnly(ctx);
      if (!isMoveToken(input.token)) throw noToken();
      const own = mineId(input.key);
      if (own) {
        const n = await at.note(ctx, requireId(own));
        if (!n || isTrashed(n)) return DONE;
        if (stateOf(n) !== input.mark || !await swap(ctx, own, n, { note: { ...n, trashedAt: Date.now() } })) throw changedSince("note");
        await at.after(ctx, own);
        return DONE;
      }
      const rows = rowsIn(input.rooms, NOTES_ROOM), n = rows && row(rows, input.key);
      if (!rows) return { need: [{ room: NOTES_ROOM, ids: [input.key] }] };
      if (!n) return DONE;
      if (stateOf(n.value) !== input.mark) throw changedSince("note");
      if (typeof input.me?.id !== "string" || !input.me.id) throw refuse("forbidden", "Mini couldn’t tell the team who took it, so it stays.");
      // Kept for everyone first, in "Recently deleted", then taken out: what stops in between leaves it where it was.
      const by = { id: input.me.id, name: String(input.me.name ?? "").slice(0, 80) };
      return { done: true, writes: [
        { room: PAST_ROOM, ops: [{ op: "set", id: `g.${input.token}`, value: { v: 1, kind: "gone", of: n.id, value: n.value, by, at: Date.now() } }] },
        { room: NOTES_ROOM, ops: [{ op: "del", id: n.id, ifSeq: n.seq }] },
      ] };
    },

    async "notes.move.back.v1"(input, ctx) {
      moverOnly(ctx);
      if (!isMoveToken(input.token)) throw noToken();
      const own = mineId(input.key);
      if (own) {
        const n = await at.note(ctx, requireId(own));
        if (!n) throw refuse("not_found", "It was deleted for good here.");
        if (!isTrashed(n)) return DONE;
        const { trashedAt: _, ...note } = n;
        if (!await swap(ctx, own, n, { note })) throw refuse("conflict", "Notes was busy. Try again.");
        await at.after(ctx);
        return DONE;
      }
      const rows = rowsIn(input.rooms, NOTES_ROOM), past = rowsIn(input.rooms, PAST_ROOM), kept = `g.${input.token}`;
      if (!rows || !past) return { need: [{ room: NOTES_ROOM, ids: [input.key] }, { room: PAST_ROOM, ids: [kept] }] };
      const was = past.find((r) => r.id === kept), note = (was?.value as { value?: unknown } | undefined)?.value, there = rows.some((r) => r.id === input.key);
      if (!there && validNote(input.key, note) !== null) throw refuse("not_found", "It was deleted for good here.");
      return { done: true, writes: [
        ...(there ? [] : [{ room: NOTES_ROOM, ops: [{ op: "set" as const, id: input.key, value: note }] }]),
        ...(was ? [{ room: PAST_ROOM, ops: [{ op: "del" as const, id: kept }] }] : []),
      ] };
    },

    async "notes.move.untake.v1"(input, ctx) {
      moverOnly(ctx);
      if (!isMoveToken(input.token)) throw noToken();
      const id = idFor(input.token), asPut = (n: Note) => input.mark === undefined || stateOf(n) === input.mark;
      if (input.team === true) {
        const rows = rowsIn(input.rooms, NOTES_ROOM), n = rows && row(rows, id);
        if (!rows) return { need: [{ room: NOTES_ROOM, ids: [id] }] };
        if (!n) return DONE;
        if (!asPut(n.value)) throw usedThere("note");
        return { done: true, writes: [{ room: NOTES_ROOM, ops: [{ op: "del", id, ifSeq: n.seq }] }] };
      }
      const n = await at.note(ctx, id);
      // One they deleted there stays in Trash: that was their own doing.
      if (!n || isTrashed(n)) return DONE;
      if (!asPut(n) || !await swap(ctx, id, n, { remove: true })) throw usedThere("note");
      await at.after(ctx, id);
      return DONE;
    },
  };
}
