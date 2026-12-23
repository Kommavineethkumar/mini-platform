import { describe, expect, it } from "vitest";
import { COLLAB_ROOM_NAME } from "@mini/types";
import { chatBoard, chatBooks, isChatBoard } from "../src/chatBoard";
import { boardOf } from "../src/duplicate";
import { historyRoomName } from "../src/useBoardHistory";

describe("chatBoard", () => {
  it("names a chat's board after the chat, inside the room name rule, with its books and history beside it", () => {
    const long = `conv_${"a".repeat(40)}`;
    for (const chat of ["conv_11111111-aaaa-4bbb-8ccc-000000000001", "conv_0123456789ab", long]) {
      const board = chatBoard(chat) as string;
      expect(board).toBe(`canvas.session.${chat.slice(5)}`);
      const names = [board, chatBooks(board), historyRoomName(board)];
      for (const n of names) expect(n).toMatch(COLLAB_ROOM_NAME);
      expect(new Set(names).size).toBe(3);
      expect(boardOf({ board })).toBe(board);
      expect(isChatBoard(board)).toBe(true);
    }
  });
  it("gives a bot's chat a board of its own, and any other id one that no id of another kind can reach", () => {
    const ids = ["bot_11111111-aaaa-4bbb-8ccc-000000000001", "conv_11111111-aaaa-4bbb-8ccc-000000000001", "conv_bot-1111111", "conv_ABC123456", "conv_../../x", "canvas", "canvas.copy.1", "x y", `conv_${"a".repeat(41)}`];
    const boards = ids.map((i) => chatBoard(i) as string);
    expect(new Set(boards).size).toBe(ids.length);
    for (const b of boards) { for (const n of [b, chatBooks(b), historyRoomName(b)]) expect(n).toMatch(COLLAB_ROOM_NAME); expect(boardOf({ board: b })).toBe(b); }
    expect(boards[0]).toBe("canvas.session.bot.11111111-aaaa-4bbb-8ccc-000000000001");
  });
  it("gives no board for what is no id, and opens no other name as one", () => {
    for (const id of ["", null, 3, "a".repeat(201)]) expect(chatBoard(id)).toBeNull();
    for (const b of [null, "canvas", "canvas.copy.1", "canvas.session.", "canvas.session.A B", "canvas.session.no.such.kind"]) expect(isChatBoard(b)).toBe(false);
  });
});
