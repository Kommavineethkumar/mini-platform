// "Move or copy to another workspace" (docs/design/move-work.md): what Mini's window and an app say to each other when the person takes
// one thing of the app's from one of their workspaces to another. The app names the thing; Mini's window asks where it goes, and then
// asks the app's own worker in each of the two workspaces, always as the person (`release::MINI_WINDOW_ONLY` refuses everyone else).
//
// In this order, so that whatever stops on the way leaves the thing where it was:
//
//   give    here   what it is, what goes along and what stays        nothing changes
//   take    there  keeps it, once for each `token`                   a copy ends here
//   leave   here   puts the first one in the app's own Trash         only a move, and only if it is still as it was given
//
// Undo is the same way back: `back` here first, then `untake` there, which refuses what was changed there since.
//
// A worker cannot read or write a team's rooms, so for a thing the team shares it answers `need`, is asked again with those entries, and
// says in `writes` what to write; Mini's window does that as the person, so the Portal decides what they may do.
import { mayCopyTo } from "./placeCopy";
import type { Context } from "./index";
import * as MINI from "./appIds.ts";
import { parseSharedKey } from "./sharedItem";

/** The apps that can do this, each with the name in front of its actions. */
export const MOVERS: Readonly<Record<string, string>> = { [MINI.canvas]: "canvas", [MINI.notes]: "notes", [MINI.teamboard]: "teamboard" };
export const MOVE_STEPS = ["give", "take", "leave", "back", "untake"] as const;
export type MoveStep = (typeof MOVE_STEPS)[number];
export const moveAction = (app: string, step: MoveStep): string => `${MOVERS[app] ?? "none"}.move.${step}.v1`;

/** The entries of one of the app's team rooms that a step needs: these, or all of them. */
export interface RoomNeed { room: string; ids?: string[] }
export interface RoomRow { id: string; value: unknown; seq: number }
export type RoomRows = Record<string, RoomRow[]>;
export type RoomOp = { op: "set"; id: string; value: unknown; ifSeq?: number } | { op: "del"; id: string; ifSeq?: number }
  /** What a room keeps beside its entries, by its name: a board's says how its shapes are measured. `key` is what the Portal calls that name (`readWrites`). */
  | { op: "arr"; id: string; value: unknown; key?: string };
export interface RoomWrite { room: string; ops: RoomOp[] }
export interface Needs { need: RoomNeed[] }

/** The thing, as its app gives it. Every line is a few plain words that the window shows as they are. */
export interface MoveParcel {
  key: string;
  title: string;
  /** What it is, in a word: "note", "board". */
  kind: string;
  /** The team has it here: a move takes it from all of them. */
  shared: boolean;
  /** Changes when the thing does. */
  mark: string;
  goes: string[];
  stays: string[];
  /** Goes along only where nobody else gets the thing, and stays when it is for everyone in a team. */
  mine?: string[];
  /** Pictures of this workspace's files that it shows, by path. Mini's window copies them with Files, when the thing is only the person's there. */
  pictures?: string[];
  /** Why it can't be for everyone in a team. */
  notTeam?: string;
  /** Links in it that still lead to something in this workspace afterwards. */
  linksHere: number;
  /** Why it can only be copied. */
  copyOnly?: string;
  /** Why it can't be only the person's in a team workspace: there it is for everyone or not at all. */
  onlyTeam?: string;
  /** What becomes of it there, said before the press: when it is only the person's, and when it is for everyone. */
  becomes?: { me?: string; team?: string };
  /** What a move does here, when it does not end in "Recently deleted". */
  away?: string;
  /** Read by the same app's `take` alone. */
  body: unknown;
}
export interface GiveInput { key: string; rooms?: RoomRows }
export interface TakeInput { token: string; from: Context; parcel: Pick<MoveParcel, "key" | "title" | "kind" | "body">; /** Everyone in the team workspace has it there; without it, only the person. */ team?: boolean; /** Where each of its pictures is there, by where it was. */ pictures?: Record<string, string>; /** What the person calls the workspace it comes from. */ fromName?: string; rooms?: RoomRows }
/**
 * `mark`: the thing as it was put there. `project`: the project it became there, as that workspace's contexts name it. `parts`: what is
 * in it kept its own keys, so a link to one of its parts is good there too.
 */
export interface TakeOutput { key: string; title: string; mark: string; project?: string; parts?: true; writes?: RoomWrite[] }
/** `me`: the person as the team knows them, for what the team keeps of a thing somebody took away. */
export interface LeaveInput { key: string; mark: string; token: string; me?: { id: string; name: string }; rooms?: RoomRows }
export interface BackInput { key: string; token: string; rooms?: RoomRows }
/** Without a `mark` it is for a `take` that did not answer a moment ago: whatever it left goes. */
export interface UntakeInput { key: string; token: string; mark?: string; team?: boolean; rooms?: RoomRows }
export interface StepOutput { done: true; writes?: RoomWrite[] }

/** What an app's view asks: whether there is anywhere to go, for the window, or where a thing that is not here went. */
export type WorkAct = "may" | "open" | "follow";
/** `within`: the key of the thing it was a part of, for one that Mini does not know by itself: a task of a board that moved. */
export interface WorkAsk { act: WorkAct; key?: string; title?: string; within?: string }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const TOKEN = /^[a-z0-9]{16,40}$/;
export const isMoveToken = (v: unknown): v is string => typeof v === "string" && TOKEN.test(v);
/** Begins with the time, so that an app whose newest ids sort last can make its new id of it. */
export const newMoveToken = (now = Date.now()): string => now.toString(36) + [...crypto.getRandomValues(new Uint8Array(12))].map((b) => (b % 36).toString(36)).join("");

const ROOM = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 300;
/** A path in the workspace's own files. */
const isPath = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 400 && !v.startsWith("/") && !v.split("/").some((x) => !x || x.startsWith("."));
const line = (v: unknown, most: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, most) : "");
const lines = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => line(x, 160)).filter(Boolean).slice(0, 8) : []);

export function readNeeds(v: unknown): RoomNeed[] | null {
  if (!isObj(v) || !Array.isArray(v.need)) return null;
  return v.need.flatMap((n): RoomNeed[] => (isObj(n) && typeof n.room === "string" && ROOM.test(n.room) ? [{ room: n.room, ...(Array.isArray(n.ids) ? { ids: n.ids.filter(isId) } : {}) }] : [])).slice(0, 12);
}
/** What to write in the app's rooms, or null when any of it is not what it should be: then nothing is written. */
export function readWrites(v: unknown): RoomWrite[] | null {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > 12) return null;
  const out: RoomWrite[] = [];
  for (const w of v as unknown[]) {
    if (!isObj(w) || typeof w.room !== "string" || !ROOM.test(w.room) || !Array.isArray(w.ops)) return null;
    const ops: RoomOp[] = [];
    for (const o of w.ops as unknown[]) {
      if (!isObj(o) || !isId(o.id) || (o.ifSeq !== undefined && typeof o.ifSeq !== "number")) return null;
      const ifSeq = o.ifSeq === undefined ? {} : { ifSeq: o.ifSeq };
      if (o.op === "set" && o.value !== undefined) ops.push({ op: "set", id: o.id, value: o.value, ...ifSeq }); else if (o.op === "del") ops.push({ op: "del", id: o.id, ...ifSeq });
      else if (o.op === "arr" && o.value !== undefined) ops.push({ op: "arr", id: o.id, key: o.id, value: o.value }); else return null;
    }
    out.push({ room: w.room, ops });
  }
  return out;
}
export function readMoveParcel(v: unknown): MoveParcel | null {
  if (!isObj(v)) return null;
  const key = parseSharedKey(v.key), mark = line(v.mark, 200), copyOnly = line(v.copyOnly, 200), notTeam = line(v.notTeam, 200), mine = lines(v.mine);
  const onlyTeam = line(v.onlyTeam, 200), away = line(v.away, 200), became = isObj(v.becomes) ? v.becomes : {}, me = line(became.me, 200), team = line(became.team, 200);
  const pictures = Array.isArray(v.pictures) ? [...new Set(v.pictures.filter(isPath))].slice(0, 60) : [];
  if (!key || !mark || v.body === undefined) return null;
  return {
    key, title: line(v.title, 120) || "Untitled", kind: line(v.kind, 24) || "item", shared: v.shared === true, mark, goes: lines(v.goes), stays: lines(v.stays),
    linksHere: typeof v.linksHere === "number" && v.linksHere > 0 ? Math.floor(v.linksHere) : 0, ...(mine.length ? { mine } : {}), ...(pictures.length ? { pictures } : {}),
    ...(copyOnly ? { copyOnly } : {}), ...(notTeam ? { notTeam } : {}), ...(onlyTeam ? { onlyTeam } : {}), ...(away ? { away } : {}),
    ...(me || team ? { becomes: { ...(me ? { me } : {}), ...(team ? { team } : {}) } } : {}), body: v.body,
  };
}
export function parseWorkAsk(d: Record<string, unknown>): WorkAsk | null {
  if (d.act === "may") return { act: "may" };
  const key = d.key === undefined ? undefined : parseSharedKey(d.key), within = d.within === undefined ? undefined : parseSharedKey(d.within), title = line(d.title, 120);
  if (key === null || within === null) return null;
  if (d.act === "open") return key ? { act: "open", key, ...(title ? { title } : {}) } : null;
  return d.act === "follow" && (key || title) ? { act: "follow", ...(key ? { key } : {}), ...(title ? { title } : {}), ...(key && within ? { within } : {}) } : null;
}

// ---------------------------------------------------------------- the worker's side

const refuse = (code: string, message: string) => Object.assign(new Error(message), { code });
/** Every one of these actions is the person's, from Mini's window. The host refuses the rest first (`release::MINI_WINDOW_ONLY`); this is the app's own check. */
export function moverOnly(ctx: { actor: unknown }): void {
  if (!isObj(ctx.actor) || ctx.actor.kind !== "user") throw refuse("forbidden", "Only you can do this, in Mini's own window.");
}
/** What `take` was handed, read again: a real token, and from a workspace whose things may come here. */
export function readTake(input: unknown, here: Context): TakeInput {
  const from = isObj(input) && isObj(input.from) ? (input.from as unknown as Context) : undefined, p = isObj(input) && isObj(input.parcel) ? input.parcel : undefined;
  if (!isObj(input) || !isMoveToken(input.token) || typeof from?.workspace !== "string" || !p || !parseSharedKey(p.key) || p.body === undefined) throw refuse("invalid_input", "That is not something Mini can bring here.");
  if (mayCopyTo(from, here) !== "yes") throw refuse("forbidden", "That can't come to this workspace.");
  const pictures = isObj(input.pictures) ? Object.fromEntries(Object.entries(input.pictures).filter((e): e is [string, string] => isPath(e[0]) && isPath(e[1]))) : undefined;
  const fromName = line(input.fromName, 120);
  return { token: input.token, from, ...(fromName ? { fromName } : {}), ...(pictures ? { pictures } : {}), parcel: { key: String(p.key), title: line(p.title, 120) || "Untitled", kind: line(p.kind, 24), body: p.body }, ...(input.team === true ? { team: true } : {}), ...(isObj(input.rooms) ? { rooms: input.rooms as RoomRows } : {}) };
}
/** Said by `leave` when the thing was changed after it was given: it stays, and the window says that it is in both places. */
export const changedSince = (what: string): Error => refuse("conflict", `The ${what} was changed while it was being moved, so it stays here too.`);
/** Said by `untake` when the thing was changed there: nothing anybody wrote is thrown away by an Undo. */
export const usedThere = (what: string): Error => refuse("conflict", `The ${what} was changed there, so it stays there too.`);
/** The rows of a room as they were asked for, or null: the step then answers `need`. */
export const rowsIn = (rooms: RoomRows | undefined, room: string): RoomRow[] | null => (rooms && Array.isArray(rooms[room]) ? rooms[room] : null);
