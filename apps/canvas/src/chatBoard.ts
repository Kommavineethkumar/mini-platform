// A chat's own board: the Agent draws a chat's tasks on a board that belongs to that chat (DECISIONS D82). It is a personal
// room named after the chat, so it lives in this device's storage, whatever workspace the pane is in, and nothing of it goes
// to the Portal. The live board's books for it are a personal room beside it. The Canvas shows it the way it shows a copy
// (duplicate.ts): by the board's name in the view params.
import { sha256Hex } from "@mini/sdk/sha256";

/** Every chat board's room name starts so. */
export const SESSION_PREFIX = "canvas.session.";
/** The longest chat id a board is named after. */
const MAX_CHAT = 200;
/** A chat's id and a bot's, as the Agent makes them, name the board as they are. Any other id does by its hash, so no two chats share one. */
const CHAT_ID = /^(conv|bot)_([a-z0-9-]{6,40})$/;
const CHAT_BOARD = /^canvas\.session\.(?:(?:bot|x)\.)?[a-z0-9-]{6,40}$/;

/** The board of the chat with this id, or null when it is no id. It never names a room of another kind. */
export function chatBoard(conversationId: unknown): string | null {
  if (typeof conversationId !== "string" || !conversationId || conversationId.length > MAX_CHAT) return null;
  const [, kind, id] = CHAT_ID.exec(conversationId) ?? [];
  if (!id) return `${SESSION_PREFIX}x.${sha256Hex(conversationId).slice(0, 40)}`;
  return `${SESSION_PREFIX}${kind === "bot" ? "bot." : ""}${id}`;
}

export const isChatBoard = (board: unknown): board is `canvas.session.${string}` => typeof board === "string" && CHAT_BOARD.test(board);

/** The chat a board belongs to, where the board's name says it. A bot's chat, or one named by its hash: null. */
export function chatOf(board: unknown): string | null {
  const id = isChatBoard(board) ? board.slice(SESSION_PREFIX.length) : "";
  return id && !id.includes(".") ? `conv_${id}` : null;
}

/** The room of the live board's books for a chat's board. */
export const chatBooks = (board: string): string => `canvas-liveboard.${board.slice(SESSION_PREFIX.length)}`;

/** The room of the moments kept of a chat's board (useBoardHistory.tsx). A copy's id has no dot, so it never meets a copy's. */
export const chatPast = (board: string): string => `canvas.past.chat.${board.slice(SESSION_PREFIX.length)}`;

/** The room of the versions of a chat's board that were given a name (savedVersions.ts). */
export const chatSaved = (board: string): string => `canvas.saved.chat.${board.slice(SESSION_PREFIX.length)}`;

/** What the pane says it shows. */
export const CHAT_BOARD_TITLE = "This chat's board, on this device only";
