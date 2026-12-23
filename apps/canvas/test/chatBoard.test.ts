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
  it("gives no board for an id that could name another room or two chats", () => {
    for (const id of ["", "conv_", "canvas", "conv_ABC123456", "conv_a.b.c.d.e", "conv_../../x", `conv_${"a".repeat(41)}`, null, 3]) expect(chatBoard(id)).toBeNull();
    for (const b of [null, "canvas", "canvas.copy.1", "canvas.session.", "canvas.session.A B"]) expect(isChatBoard(b)).toBe(false);
  });
});
