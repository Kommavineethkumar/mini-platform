// A chat was deleted while its board was still open in a pane: a change made there afterwards writes the board again. So
// the worker that forgets a chat's board leaves a note, and Canvas empties that board once more when it next shows another one.
import type { Kv } from "@mini/sdk";
import { chatBooks, chatPast, chatSaved, isChatBoard } from "./chatBoard";

const GONE = "chat-board-gone/";
export const goneKey = (board: string): string => `${GONE}${board}`;

/** Where this device keeps a chat's board, the live board's books for it and its kept moments, named ones too: the board last, so a stopped sweep can be told. */
export const chatRooms = (board: string): string[] => [chatBooks(board), chatPast(board), chatSaved(board), board].map((room) => `collab/v1/p/${room}/`);

/** Empty the boards of deleted chats that were written again, except the one on screen. The note goes last: a sweep that failed is done again. */
export async function sweepGone(kv: Kv, workspace: string, shown: string | null): Promise<void> {
  for (const note of await kv.list(GONE, workspace)) {
    const board = note.slice(GONE.length);
    if (board === shown) continue;
    if (isChatBoard(board)) for (const prefix of chatRooms(board)) for (const key of await kv.list(prefix, workspace)) await kv.delete(key, workspace);
    await kv.delete(note, workspace);
  }
}
