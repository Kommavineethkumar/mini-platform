// A board that is not here may have been moved to another workspace of this person's (docs/design/move-work.md). Mini remembers where it
// went, opens it there and says so; Canvas asks before it says that the board is gone.
import { mini } from "@mini/sdk";
import { mineKey } from "@mini/sdk/linked";
import { isTeamBoard } from "../teamBoards";

/** The board's key for Mini: a team's is its room, one of the person's own says that it is theirs. */
export const keyOf = (board: string): string => (isTeamBoard(board) ? board : mineKey(board));
/** True when Mini knew it and opened it there. */
export const followMoved = async (board: string): Promise<boolean> => {
  try { return await mini.places?.follow?.({ key: keyOf(board) }) === true; } catch { return false; }
};
