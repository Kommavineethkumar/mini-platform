import { describe, expect, it } from "vitest";
import { freshChats, markOf, NEWS_MS } from "../src/core/team/fresh";
import type { SharedChat } from "../src/core/team/shared";

const NOW = 1_800_000_000_000, ME = "usr_ben";
const chat = (id: string, o: Partial<SharedChat> & { who?: string } = {}) => ({ id, title: id, by: { id: o.who ?? "usr_amy", name: "Amy" }, at: NOW - 1000, updatedAt: NOW - 1000, version: 1, ...o }) as unknown as SharedChat;
const ids = (rows: SharedChat[], seen = {}, away = {}) => freshChats(rows, seen, away, ME, NOW).map((f) => `${f.chat.id} ${f.mark}`);

describe("what is new from the team", () => {
  it("is what others shared or updated since this device last showed it, in the list's order", () => {
    expect(ids([chat("a", { version: 3 }), chat("b"), chat("c", { version: 2 })], { a: 2, c: 2 })).toEqual(["a Updated", "b New"]);
  });
  it("is never the person's own", () => {
    expect(ids([chat("a", { who: ME })])).toEqual([]);
    expect(markOf(chat("a", { who: ME }), {}, ME)).toBeUndefined();
  });
  it("leaves old chats out, so a newcomer isn't met by all of them", () => {
    expect(ids([chat("a", { updatedAt: NOW - NEWS_MS }), chat("b", { updatedAt: NOW - NEWS_MS - 1 })])).toEqual(["a New"]);
  });
  it("stays put away until the chat is updated", () => {
    expect(ids([chat("a")], {}, { a: 1 })).toEqual([]);
    expect(ids([chat("a", { version: 2 })], {}, { a: 1 })).toEqual(["a New"]);
  });
});
