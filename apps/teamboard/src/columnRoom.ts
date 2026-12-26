// Room in a column (Labs, Board's own `labsColumnRoom` setting, off by default): how many cards a person wants a column to
// hold at once. Their own number, kept on this device; it stops nothing and nobody else sees it. Pure: the numbers and the words.
import { bare } from "./core";
import type { Ctx } from "./core";

export const ROOM_MIN = 1;
export const ROOM_MAX = 99;
/** Column id to how many cards it should hold. A column that is not in it has no number. */
export type ColumnRoom = Readonly<Record<string, number>>;
export const NO_ROOM: ColumnRoom = {};

/** Kept per board: the workspace's own, or one project's (the store is the workspace's already). */
export const columnRoomKey = (ctx: Pick<Ctx, "project">): string => `teamboard.columnroom.${bare(ctx.project) || "workspace"}`;

export const validRoom = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= ROOM_MIN && n <= ROOM_MAX;

/** What was stored, without anything that is not a column's number. */
export function parseColumnRoom(raw: unknown): ColumnRoom {
  const columns = raw && typeof raw === "object" ? (raw as { columns?: unknown }).columns : undefined;
  if (!columns || typeof columns !== "object" || Array.isArray(columns)) return NO_ROOM;
  return Object.fromEntries(Object.entries(columns).filter((e): e is [string, number] => validRoom(e[1])).slice(0, 100));
}
export function withRoom(room: ColumnRoom, column: string, n: number | null): ColumnRoom {
  const { [column]: _was, ...others } = room;
  return n === null ? others : { ...others, [column]: n };
}

export const overBy = (count: number, room: number | null): number => (room === null ? 0 : Math.max(0, count - room));

/** What a column's header reads: "4 of 3"; without a number the plain count; while filtered also how many of them show. */
export function roomCount(count: number, room: number | null, shown: number): string {
  if (room === null) return shown === count ? String(count) : `${shown} of ${count}`;
  return `${shown === count ? "" : `${shown} shown, `}${count} of ${room}`;
}
const cards = (n: number): string => `${n} ${n === 1 ? "card" : "cards"}`;
/** The header's button in full, for a screen reader and its tooltip. */
export function roomLabel(name: string, count: number, room: number | null): string {
  if (room === null) return `${name}: ${cards(count)}. Set how many it should hold`;
  const over = overBy(count, room);
  return `${name}: ${cards(count)}, and you want at most ${room}${over ? `. ${over} over` : ""}. Change how many it should hold`;
}
/** After a card went into a column that then holds too many. */
export const overNote = (name: string, count: number, room: number | null): string => {
  const over = overBy(count, room);
  return over ? `${name} now holds ${count}, ${over} over the ${room} you set.` : "";
};
