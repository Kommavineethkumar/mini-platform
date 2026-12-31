// The team's boards (docs/design/open-apps.md): besides its first board, the room "canvas", a workspace or project can have more, which
// everyone there sees, opens and edits together. Each is a room `canvas.team.<id>` in the workspace or project, with that place's own
// permissions. One more room there, "canvas.boards", is the list: one entry per board, whose id is the board's room.
//
// Removing a board only marks its entry `gone`. Nothing in its rooms is touched, so Undo is taking the mark back, and somebody who has
// it open loses nothing. Entries are edited by field (`patch`), so a rename and a removal at the same moment both stand.
//
// What Canvas keeps beside a board (comments, versions, tasks, history, the workshop) is a room of its own per board: `besideBoard`.
// Pure: no DOM, no host.
import type { CollabEntry } from "@mini/sdk";
import { TEAM_PREFIX, TITLE_MAX, cleanTitle } from "./boards";

export { TEAM_PREFIX };
/** The room with the list of the team's boards. An older Canvas never opens it, and shows the first board as it always did. */
export const TEAM_LIST_ROOM = "canvas.boards";
/** Boards a team keeps on its list, besides the first one. */
export const MAX_TEAM_BOARDS = 50;
const TEAM_BOARD = /^canvas\.team\.[a-z0-9][a-z0-9-]{5,39}$/;
const MAX_NAME = 120, MAX_ID = 200;

export const isTeamBoard = (board: unknown): board is `canvas.team.${string}` => typeof board === "string" && TEAM_BOARD.test(board);
export const newTeamBoard = (random: () => string = () => crypto.randomUUID()): string => `${TEAM_PREFIX}${random().toLowerCase()}`;

/** The room `base` (the first board's comments, its history…) as this board has it: its own for another team board. */
export const besideBoard = (base: string, board: string): string => (isTeamBoard(board) ? `${base}.team.${board.slice(TEAM_PREFIX.length)}` : base);
/** Is this room `base`, of whichever of the team's boards? */
export const isBeside = (base: string, room: string): boolean => room === base || (room.startsWith(`${base}.team.`) && isTeamBoard(`${TEAM_PREFIX}${room.slice(base.length + 6)}`));

export interface TeamPerson { id: string; name: string }
export interface TeamBoardEntry {
  title: string;
  by: TeamPerson;
  /** When it was made (ms). */
  at: number;
  /** Off the list: who took it off, and when. Null once it was put back. */
  gone?: (TeamPerson & { at: number; /** It went to another workspace of theirs, by this move (move/steps.ts). */ moved?: string }) | null;
}
export interface TeamBoard extends TeamBoardEntry { id: string }

const time = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
const person = (v: unknown): boolean => {
  const p = v as Partial<TeamPerson> | null | undefined;
  return !!p && typeof p === "object" && !Array.isArray(p) && typeof p.id === "string" && p.id.length > 0 && p.id.length <= MAX_ID && typeof p.name === "string" && p.name.length <= MAX_NAME;
};

/** Why this is not an entry of the list, or null. */
export function teamBoardProblem(id: string, value: unknown): string | null {
  if (!isTeamBoard(id)) return "an entry's id is the room of a team board";
  const v = value as Partial<TeamBoardEntry> | null | undefined;
  if (!v || typeof v !== "object" || Array.isArray(v)) return "a team board is an object";
  if (typeof v.title !== "string" || !v.title || v.title.length > TITLE_MAX || cleanTitle(v.title) !== v.title) return `a title is 1 to ${TITLE_MAX} characters on one line`;
  if (!person(v.by)) return "by is who made it: {id, name}";
  if (!time(v.at)) return "at is a time in milliseconds";
  if (v.gone !== undefined && v.gone !== null && (!person(v.gone) || !time(v.gone.at))) return "gone is who took it off and when: {id, name, at}";
  return null;
}

/** Every board the list knows, the oldest first; those taken off it too. */
export const readTeamBoards = (entries: readonly Pick<CollabEntry<TeamBoardEntry>, "id" | "value">[]): TeamBoard[] =>
  entries.filter((e) => !teamBoardProblem(e.id, e.value)).map((e) => ({ ...e.value, id: e.id })).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
export const onList = (boards: readonly TeamBoard[]): TeamBoard[] => boards.filter((b) => !b.gone);

/** The boards taken off the list that can be put back, the last one first. One that moved to another workspace is there, with Undo of its own. */
export const offList = (boards: readonly TeamBoard[]): TeamBoard[] => boards.filter((b) => b.gone && !b.gone.moved).sort((a, b) => (b.gone?.at ?? 0) - (a.gone?.at ?? 0));

/** What someone who has a removed board open is told. */
export const goneWords = (gone: TeamPerson & { moved?: string }, me: string | undefined): string => {
  const who = gone.id === me ? "You" : gone.name.trim() || "Someone";
  return gone.moved ? `${who} moved this board to another workspace, so it is off the team’s list. Nothing on it was deleted.` : `${who} removed this board from the team’s list. Nothing on it was deleted.`;
};

export const TEAM_FULL = `Your team has ${MAX_TEAM_BOARDS} boards, as many as Canvas keeps. Remove one first.`;
export const TEAM_OFFLINE = "You are offline. Make a team board when you are back online.";
export const TEAM_BOARD_MISSING = "That team board is not in this workspace, so the team’s first board is open.";
export const TEAM_BOARD_ELSEWHERE = "That board is in a shared workspace. Switch to that workspace, then open it again.";
