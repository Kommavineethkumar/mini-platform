// What Creative makes of words and pages from any app (sentIn.ts), and what the recap's What next sends (nextJobs.ts).
import { describe, expect, it, vi } from "vitest";
import { parseIntentBack } from "@mini/sdk";
import { readSent, type SentIn } from "@mini/kit";
import { TAKE_LIMITS } from "../src/handoff";
import { boardOf, voteId, type Card, type Entry, type Item } from "../src/model";
import { openSource, readSentOffer, sourceLabel } from "../src/sentIn";
import { followUpShare, NEXT_LIMITS, recapShare, taskCards, tasksShare, weekOn } from "../src/nextJobs";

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
    expect(sourceLabel(only.sent)).toBe("Open example.com");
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

const AT = "2026-12-31T10:00";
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
    const all = [recapShare(S("brainstorm"), board, true, "today"), tasksShare(S("brainstorm"), taskCards("brainstorm", board, true)), followUpShare(S("brainstorm"), board, true, AT)];
    expect(JSON.stringify(all)).not.toMatch(/votes?\b|\(\d|Rico|Amy|u1|u2/);
    const said = (veiled: boolean) => taskCards("brainstorm", board, veiled).map((c) => (c.on ? c.text : `(${c.text})`));
    expect(said(true)).toEqual(["Book the venue", "Set a budget", "Call Sam", "(Hack week)", "(Lisbon)"]);
    expect(said(false)).toEqual(["Set a budget", "Book the venue", "Call Sam", "(Lisbon)", "(Hack week)"]);
  });
  it("takes each kind's own lane, and nothing that is finished", () => {
    const lanes = { meeting: "actions", build: "todo", review: "change" } as const;
    for (const [kind, lane] of Object.entries(lanes) as ["meeting" | "build" | "review", string][]) {
      const done = kind === "build" ? "done" : kind === "review" ? "good" : "agenda";
      const b = boardOf([card("c1", lane, "Do it"), card("c2", done, "Over", kind === "meeting" ? {} : { label: "action" })], kind, "u1");
      expect(taskCards(kind, b, false).filter((c) => c.on || kind !== "meeting").map((c) => c.text)).toEqual(["Do it"]);
      expect(followUpShare(S(kind), b, false, AT).data).toMatchObject({ title: "Follow-up: Offsite ideas", notes: `${{ meeting: "Actions", build: "To build", review: "To change" }[kind]}:\n- Do it`, start: AT });
    }
    expect(taskCards("review", boardOf([card("c1", "good", "The wording")], "review", "u1"), false)).toEqual([]);
    expect(followUpShare(S("meeting"), boardOf([], "meeting", "u1"), false, AT).data).toEqual({ title: "Follow-up: Offsite ideas", start: AT, back: { view: "main", params: { session: "s1" } } });
  });
  it("says in a follow-up what was decided, then what else is open, under the lanes' own names", () => {
    expect((followUpShare(S("brainstorm"), board, false, AT).data as { notes?: string }).notes).toBe("Decided:\n- Set a budget\n- Book the venue\n\nAlso open:\n- Question: Lisbon\n- Call Sam");
  });
  it("offers the follow-up for the same time a week on, and never in the past", () => {
    const at = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).getTime();
    expect(weekOn(at(24, 10, 47), at(24, 10, 47))).toBe("2026-12-31T10:30");
    expect(weekOn(at(24, 14, 0), at(24, 9, 0))).toBe("2026-12-31T14:00");
    expect(weekOn(at(1, 9, 10), at(24, 10, 0))).toBe("2026-12-29T09:00");
    expect(weekOn(at(3, 9, 0), at(24, 10, 0))).toBe("2026-12-31T09:00");
  });
  it("stays inside what the host takes for a big session", () => {
    const big = boardOf(Array.from({ length: 300 }, (_, i) => card(`c${i}`, "actions", "é".repeat(500))), "meeting", "u1");
    expect(taskCards("meeting", big, false)).toHaveLength(NEXT_LIMITS.tasks);
    expect(String((followUpShare(S("meeting"), big, false, AT).data as { notes?: string }).notes).length).toBeLessThanOrEqual(NEXT_LIMITS.notes);
    const one = tasksShare(S("meeting"), taskCards("meeting", big, false).slice(0, 1));
    expect(new TextEncoder().encode(String(one?.data.title)).length).toBeLessThanOrEqual(500);
    expect(tasksShare(S("meeting"), [])).toBeNull();
  });
});
