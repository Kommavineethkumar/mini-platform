// "Ask the Agent about this" (askAgent.ts) and Agent session arrivals (handoff.ts):
// verifies privacy/veiling guarantees, payload limits, and graceful degradation when Agent is not installed.
import { describe, expect, it, vi } from "vitest";
import { AGENT_NOT_INSTALLED, ASK_AGENT_LIMITS, cardAskAgent, pickedAskAgent, sendAskAgent, sessionAskAgent } from "../src/askAgent";
import { readSessionArrival } from "../src/handoff";
import { boardOf, veil, voteId, type Card, type Entry, type Item, type Vote } from "../src/model";

const rico = { id: "u1", name: "Rico" };
const nova = { id: "u2", name: "Nova" };
const T0 = 1_700_000_000_000;
const card = (id: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "ideas", by: rico, at: T0, ...o } });
const vote = (cardId: string, by = rico, at = T0): Entry<Item> => ({ id: voteId(cardId, by.id), value: { t: "vote", card: cardId, by, at } satisfies Vote });
const S = { session: "s-offsite", title: "Offsite ideas", kind: "brainstorm" as const };
const entries = [
  card("a", { text: "Walk and talk", at: T0 + 1, label: "idea" }),
  card("b", { text: "Lunch out?", at: T0 + 2, label: "question" }),
  card("c", { text: "Book the room", lane: "decided", at: T0 + 3, label: "action" }),
  vote("b", rico),
  vote("b", nova),
  vote("a", nova),
];

describe("Ask the Agent about a Creative session", () => {
  it("attaches the recap with a back-link and strips people's names and task owners", () => {
    const board = boardOf(entries, "brainstorm", "u1");
    const req = sessionAskAgent(S, board, false, "12 March 2026", {
      tasks: (id) => (id === "c" ? { done: false, column: "To do", owner: "Rico" } : undefined),
    });
    expect(req.intent).toBe("ask.agent");
    expect(req.data.prompt).toContain("Offsite ideas");
    expect(req.data.back).toEqual({ view: "main", params: { session: "s-offsite" } });
    expect(req.data.attachments).toHaveLength(1);
    expect(req.data.attachments?.[0]?.text).toContain("Book the room");
    expect(req.data.attachments?.[0]?.text).toContain("Lunch out?");
    const raw = JSON.stringify(req);
    for (const secret of ["Rico", "Nova", "u1", "u2"]) expect(raw).not.toContain(secret);
  });

  it("omits vote counts and vote order while votes are veiled", () => {
    const leakyBoard = boardOf(entries, "brainstorm", "u1");
    const req = sessionAskAgent(S, leakyBoard, true, "12 March 2026");
    const text = req.data.attachments?.[0]?.text ?? "";
    expect(text).not.toMatch(/\d+ votes?\b/);
    expect(text.indexOf("Walk and talk")).toBeLessThan(text.indexOf("Lunch out?"));
  });

  it("builds a clean attachment for picked cards and single cards, and returns null when empty", () => {
    const board = veil(boardOf(entries, "brainstorm", "u1"));
    const picked = pickedAskAgent(S, board, new Set(["a", "c"]), true);
    expect(picked?.intent).toBe("ask.agent");
    expect(picked?.data.prompt).toContain("2 cards");
    expect(picked?.data.attachments?.[0]?.text).toContain("## Ideas");
    expect(picked?.data.attachments?.[0]?.text).toContain("## Decided");
    expect(pickedAskAgent(S, board, new Set(), true)).toBeNull();

    const first = board.lanes[0]?.cards[0];
    if (!first) throw new Error("missing card");
    const single = cardAskAgent(S, "Ideas", first, "Extra note");
    expect(single?.data.back).toEqual({ view: "main", params: { session: "s-offsite", card: first.id } });
    expect(single?.data.attachments?.[0]?.text).toContain("Extra note");
    expect((single?.data.attachments?.[0]?.text ?? "").length).toBeLessThanOrEqual(ASK_AGENT_LIMITS.text);
  });

  it("handles Agent installed, missing, cancelled, and errors without throwing", async () => {
    const req = sessionAskAgent(S, boardOf(entries, "brainstorm", "u1"), false, "12 March 2026");
    expect(await sendAskAgent(req, { send: vi.fn(async () => ({ ok: true, handler: "dev.mini.agent/view:main", status: "opened" as const })) })).toEqual({ ok: true, handler: "dev.mini.agent/view:main" });
    expect(await sendAskAgent(req, { send: vi.fn(async () => ({ ok: false, handler: null, status: "none" as const })) })).toEqual({ ok: false, message: AGENT_NOT_INSTALLED });
    expect(await sendAskAgent(req, { send: vi.fn(async () => ({ ok: false, handler: null, status: "cancelled" as const })) })).toEqual({ ok: false, cancelled: true, message: "" });
    expect(await sendAskAgent(req, { send: vi.fn(async () => { throw new Error("offline"); }) })).toEqual({ ok: false, message: "Agent could not be opened: offline" });
    expect(await sendAskAgent(null, { send: vi.fn() })).toEqual({ ok: false, cancelled: true, message: "" });
  });
});

describe("Agent session arrival handoff", () => {
  it("accepts a session proposed by Agent with a validated chat back-link", () => {
    const r = readSessionArrival(
      {
        handoff: {
          v: 1,
          id: "abc12345def",
          at: T0,
          from: "agent",
          title: "Launch ideas",
          kind: "brainstorm",
          cards: ["Check onboarding", "Write release notes"],
          back: { conversationId: "conv_42" },
        },
      },
      T0 + 1000,
    );
    expect(r).toEqual({
      ok: true,
      value: {
        id: "abc12345def",
        from: "agent",
        title: "Launch ideas",
        kind: "brainstorm",
        cards: ["Check onboarding", "Write release notes"],
        back: { app: "agent", params: { conversationId: "conv_42" } },
      },
    });
  });

  it("drops an invalid Agent back-link rather than failing the whole handoff", () => {
    const r = readSessionArrival(
      { handoff: { v: 1, id: "abc12345def", at: T0, from: "agent", title: "Launch ideas", cards: [], back: { conversationId: "bad id!" } } },
      T0 + 1000,
    );
    expect(r).toEqual({ ok: true, value: { id: "abc12345def", from: "agent", title: "Launch ideas", kind: "brainstorm", cards: [] } });
  });
});
