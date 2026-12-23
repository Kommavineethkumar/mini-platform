// A chat's own board: the Agent draws a chat's tasks on a board that belongs to that chat (DECISIONS D82). It is a personal
// room named after the chat, so it lives in this device's storage, whatever workspace the pane is in, and nothing of it goes
// to the Portal. The live board's books for it are a personal room beside it. The Canvas shows it the way it shows a copy
// (duplicate.ts): by the board's name in the view params.

/** Every chat board's room name starts so. */
export const SESSION_PREFIX = "canvas.session.";
/** A chat's id as the Agent makes them. Nothing else names a board: two chats never share one, and no other room is reached. */
const CHAT_ID = /^conv_([a-z0-9-]{6,40})$/;
const CHAT_BOARD = /^canvas\.session\.([a-z0-9-]{6,40})$/;

/** The board of the chat with this id, or null when the id is not a chat's. */
export function chatBoard(conversationId: unknown): string | null {
  const id = typeof conversationId === "string" ? CHAT_ID.exec(conversationId)?.[1] : undefined;
  return id ? `${SESSION_PREFIX}${id}` : null;
}

export const isChatBoard = (board: unknown): board is `canvas.session.${string}` => typeof board === "string" && CHAT_BOARD.test(board);

/** The room of the live board's books for a chat's board. */
export const chatBooks = (board: string): string => `canvas-liveboard.${board.slice(SESSION_PREFIX.length)}`;

/** What the pane says it shows. */
export const CHAT_BOARD_TITLE = "This chat's board, on this device only";
