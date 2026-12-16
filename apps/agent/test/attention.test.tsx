// @vitest-environment happy-dom
// Attention in the chat list: chats waiting on the person have their own filter (a narrower
// one than Running, which still holds them), and the counts leave out archived chats and the chat that is open.
import { describe, expect, it } from "vitest";
import type { ConversationSummary } from "../src/core/types";
import { attention, matchesFilter } from "../src/ui/Chat";

const conv = (id: string, over: Partial<ConversationSummary> = {}) => ({ id, title: id, updatedAt: 0, ...over }) as ConversationSummary;

describe("attention in the chat list", () => {
  const convs = [
    conv("ask", { lastStatus: "waiting" }),
    conv("busy", { lastStatus: "running" }),
    conv("done", { unread: true }),
    conv("open", { unread: true }),
    conv("old", { lastStatus: "waiting", unread: true, archived: true }),
  ];
  const s = { convs, conv: { id: "open" }, sessions: {} } as never;

  it("counts waiting and unread chats, without archived ones or the open chat", () => {
    expect(attention(s)).toEqual({ needs: 1, unread: 1 });
  });

  it("leaves the open chat out of the waiting count when asked: its own approval card already asks", () => {
    const waitingOpen = { convs: [...convs, conv("open2", { lastStatus: "waiting" })], conv: { id: "open2" }, sessions: {} } as never;
    expect(attention(waitingOpen)).toEqual({ needs: 2, unread: 2 });
    expect(attention(waitingOpen, { openChat: false })).toEqual({ needs: 1, unread: 2 });
  });

  it("lists only chats that wait on the person under Needs you, and keeps them under Running", () => {
    const pass = (f: "running" | "needs" | "unread") => convs.filter((x) => matchesFilter(s, x, f)).map((x) => x.id);
    expect(pass("needs")).toEqual(["ask"]);
    expect(pass("running")).toEqual(["ask", "busy", "old"]);
    expect(pass("unread")).toEqual(["done", "old"]);
  });
});
