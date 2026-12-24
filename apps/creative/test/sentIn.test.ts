// What Creative makes of words and pages from any app (sentIn.ts), and what the recap's What next sends (nextJobs.ts).
import { describe, expect, it, vi } from "vitest";
import { parseIntentBack } from "@mini/sdk";
import { readSent, type SentIn } from "@mini/kit";
import { TAKE_LIMITS } from "../src/handoff";
import { boardOf, voteId, type Card, type Entry, type Item } from "../src/model";
import { openSource, readSentOffer, sourceLabel } from "../src/sentIn";
import { followUpShare, NEXT_LIMITS, recapShare, taskCards, tasksShare } from "../src/nextJobs";

const sent = (data: Record<string, unknown>, intent = "share.text", from = "dev.mini.voice"): SentIn => { const r = readSent({ intent, data, from }, parseIntentBack); if (!r?.ok) throw new Error("refused"); return r.value; };
const by = { id: "u1", name: "Rico" }, amy = { id: "u2", name: "Amy" };
const card = (id: string, lane: string, text: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text, lane, by, at: Number(id.slice(1)), ...o } });
const vote = (c: string, who = amy): Entry<Item> => ({ id: voteId(c, who.id), value: { t: "vote", card: c, by: who, at: 99 } });
const S = (kind: "meeting" | "brainstorm" | "build" | "review") => ({ session: "s1", title: "Offsite\nideas", kind });

describe("a session about what was sent", () => {
  it("starts with a card per item and paragraph, inside a card's limits", () => {
    const o = readSentOffer(sent({ text: `# Standup\n- [x] Shipped\n- ${"x".repeat(5000)}\n\nA thought.` }), "s12345678");
    expect(o).toMatchObject({ title: "Standup", kind: "brainstorm", left: 0, sent: { name: "Voice", app: "dev.mini.voice" } });
    expect(o.cards.map((c) => c.length <= TAKE_LIMITS.card)).toEqual([true, true, true]);
    expect([o.cards[0], o.cards[2]]).toEqual(["Done: Shipped", "A thought."]);
  });
  it("counts what did not fit in a huge send", () => {
    const o = readSentOffer(sent({ text: "- a\n".repeat(200_000) }), "s12345678");
    expect(o.cards).toHaveLength(TAKE_LIMITS.cards);
    expect(o.left).toBeGreaterThan(0);
    expect(o.title).toBe("Text from Voice");
  });
  it("reads words that are only an address as a page, and drops an address no card can hold", () => {
    const only = readSentOffer(sent({ text: "https://example.com/a" }), "s12345678");
    expect(only).toMatchObject({ title: "example.com", cards: ["example.com\nhttps://example.com/a"], sent: { url: "https://example.com/a" } });
    expect(sourceLabel(only.sent)).toBe("Open page");
    expect(readSentOffer(sent({ url: `https://example.com/${"a".repeat(1000)}`, title: "Long" }, "share.url"), "s12345678").cards).toEqual(["Long"]);
  });
  it("opens the way back only in the app the host named", async () => {
    const host = { openView: vi.fn(), send: vi.fn(async () => ({ ok: true })) };
    const o = readSentOffer(sent({ text: "a", back: { app: "evil.app", view: "main", params: { id: 1 } } }, "share.text", "acme.crm"), "s12345678");
    expect(sourceLabel(o.sent)).toBe("Open it");
    await openSource(o.sent, host);
    expect(host.openView).toHaveBeenCalledWith({ app: "acme.crm", view: "main", params: { id: 1 } });
    expect(await openSource({ name: null, url: "https://a.example/" }, { ...host, send: async () => { throw new Error("No."); } })).toBe("It could not be opened: No.");
  });
});

describe("What next", () => {
  const entries = [card("c1", "ideas", "Hack week"), card("c2", "ideas", "Lisbon", { label: "question" }), card("c3", "decided", "Book the\nvenue"), card("c4", "decided", "Set a budget"), card("c5", "ideas", "Call Sam", { label: "action" }), vote("c4"), vote("c4", by), vote("c2")];
  const board = boardOf(entries, "brainstorm", "u1");

  it("gives the recap without its title or empty lanes, and with no name", () => {
    const r = recapShare(S("brainstorm"), board, false, "24 December 2026");
    expect(r.data).toEqual({
      title: "Offsite ideas", back: { view: "main", params: { session: "s1" } },
      text: "Brainstorm · 24 December 2026 · 5 cards · 3 votes\n\n## Ideas\n\n- Question: Lisbon (1 vote)\n- Hack week\n- Action: Call Sam\n\n## Decided\n\n- Set a budget (2 votes)\n- Book the venue\n",
    });
  });
  it("veils a board handed to it unveiled", () => {
    const all = [recapShare(S("brainstorm"), board, true, "today"), tasksShare(S("brainstorm"), taskCards("brainstorm", board, true)), followUpShare(S("brainstorm"), board, true)];
    expect(JSON.stringify(all)).not.toMatch(/votes?\b|\(\d|Rico|Amy|u1|u2/);
    expect(taskCards("brainstorm", board, true).map((c) => c.text)).toEqual(["Book the venue", "Set a budget", "Call Sam"]);
    expect(taskCards("brainstorm", board, false).map((c) => c.text)).toEqual(["Set a budget", "Book the venue", "Call Sam"]);
  });
  it("takes each kind's own lane, and nothing that is finished", () => {
    const lanes = { meeting: "actions", build: "todo", review: "change" } as const;
    for (const [kind, lane] of Object.entries(lanes) as ["meeting" | "build" | "review", string][]) {
      const done = kind === "build" ? "done" : kind === "review" ? "good" : "agenda";
      const b = boardOf([card("c1", lane, "Do it"), card("c2", done, "Over", kind === "meeting" ? {} : { label: "action" })], kind, "u1");
      expect(taskCards(kind, b, false).map((c) => c.text)).toEqual(["Do it"]);
      expect(followUpShare(S(kind), b, false).data).toMatchObject({ title: "Follow-up: Offsite ideas", notes: "Still open:\n- Do it" });
    }
    expect(followUpShare(S("meeting"), boardOf([], "meeting", "u1"), false).data).toEqual({ title: "Follow-up: Offsite ideas", back: { view: "main", params: { session: "s1" } } });
  });
  it("stays inside what the host takes for a big session", () => {
    const big = boardOf(Array.from({ length: 300 }, (_, i) => card(`c${i}`, "actions", "é".repeat(500))), "meeting", "u1");
    expect(taskCards("meeting", big, false)).toHaveLength(NEXT_LIMITS.tasks);
    expect(String((followUpShare(S("meeting"), big, false).data as { notes?: string }).notes).length).toBeLessThanOrEqual(NEXT_LIMITS.notes);
    const one = tasksShare(S("meeting"), taskCards("meeting", big, false).slice(0, 1));
    expect(new TextEncoder().encode(String(one?.data.title)).length).toBeLessThanOrEqual(500);
    expect(tasksShare(S("meeting"), [])).toBeNull();
  });
});
