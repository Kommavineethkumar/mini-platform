// "Shared notes were begun": Notes can only say so once its own copy of the team's notes is on this computer, which it is not for
// somebody who has not opened Notes since. So whoever presses "Start shared notes" also leaves a mark beside what to talk about,
// in the room every Schedule of the team has open, and the others are offered those notes and not a page of their own.
//
//   sn~<meeting key>   its value: who pressed, by name, and when
//
// The id has two letters: every single one is taken by what else is kept there (talk.ts, cameOfIt.ts, turns.ts).
// Only a mark: what is in the notes, and whether they are still there, is Notes' to say when they are opened. Pure.
import { DAY, KEEP_DAYS, NAME_MAX, cut, isRecord, type TalkEntry } from "./talk";

export interface Begun { name: string; at: number }
const KEY_MAX = 300;

export const begunId = (key: string): string => `sn~${key}`;
export const isBegunId = (id: string): boolean => id.startsWith("sn~");
export const begunProblem = (id: string, value: unknown): string | null =>
  id.length > 3 && id.length <= KEY_MAX && isRecord(value) && typeof value.name === "string" && value.name.length <= NAME_MAX && Number.isFinite(value.at) ? null : "This mark is not valid.";
export const begunNow = (name: string, now: number): Begun => ({ name: cut(name, NAME_MAX), at: now });

/** Whether somebody here began the shared notes of that meeting. */
export const isBegun = (entries: readonly TalkEntry[], key: string): boolean => entries.some((e) => e.id === begunId(key) && begunProblem(e.id, e.value) === null);

/** This person's marks that are of no use any more: the event is gone, or it was long ago. */
export const staleBegun = (entries: readonly TalkEntry[], me: string, now: number, exists: (event: string) => boolean): string[] =>
  entries.filter((e) => isBegunId(e.id) && !e.pending && e.by === me && begunProblem(e.id, e.value) === null
    && (!exists(e.id.slice(3).split("@")[0] ?? "") || (e.value as Begun).at + KEEP_DAYS * DAY < now)).map((e) => e.id);
