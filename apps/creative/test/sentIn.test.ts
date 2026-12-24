// What Creative makes of words and pages from any app (arrivals.ts), and what the recap's What next sends (nextJobs.ts).
import { describe, expect, it } from "vitest";
import { parseIntentBack, SESSION_CARDS_LIMITS } from "@mini/sdk";
import { readSent } from "@mini/kit";
import { fromLine, sentArrival, sentProblem } from "../src/arrivals";
import { boardOf, LIMITS, voteId, type Card, type Entry, type Item } from "../src/model";
import { followUpShare, NEXT_LIMITS, recapShare, taskCards, tasksShare, weekOn } from "../src/nextJobs";

const sent = (data: Record<string, unknown>) => { const p = { intent: "share.text", data, from: "dev.mini.voice" }, r = readSent(p, parseIntentBack); if (!r?.ok) throw new Error("refused"); return sentArrival(r.value, p); };
const by = { id: "u1", name: "Rico" }, amy = { id: "u2", name: "Amy" };
const card = (id: string, lane: string, text: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text, lane, by, at: Number(id.slice(1)), ...o } });
const vote = (c: string, who = amy): Entry<Item> => ({ id: voteId(c, who.id), value: { t: "vote", card: c, by: who, at: 99 } });
const S = (kind: "meeting" | "brainstorm" | "build" | "review") => ({ session: "s1", title: "Offsite\nideas", kind });

describe("a session's cards from what was sent", () => {
  it("are one per item and paragraph, inside a card's limits", () => {
    const o = sent({ text: `# Standup\n- [x] Shipped\n- ${"x".repeat(5000)}\n\nA thought.` });
    expect(o).toMatchObject({ title: "Standup", left: 0, shortened: 1, from: "Voice", icon: "mic" });
    expect(o.cards.map((c) => c.text.length <= LIMITS.text)).toEqual([true, true, true]);
    expect([o.cards[0]?.text, o.cards[2]?.text]).toEqual(["Done: Shipped", "A thought."]);
  });
  it("count what did not fit in a huge send", () => {
    const o = sent({ text: "- a\n".repeat(200_000) });
    expect(o.cards).toHaveLength(SESSION_CARDS_LIMITS.cards);
    expect(o.left).toBeGreaterThan(0);
    expect(fromLine(o)).toBe("From Voice");
  });
  it("say why a send cannot be used", () => {
    expect(sentProblem("link", "Notes")).toBe("Creative takes web pages only, so what Notes sent was not offered.");
    expect(sentProblem("empty", null)).toBe("There were no words in what the other app sent.");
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
      text: "Brainstorm · 24 December 2026 · 5 cards · 3 votes\n\n## Decided\n\n- Set a budget (2 votes)\n- Book the venue\n\n## Actions\n\n- [ ] Call Sam (Ideas)\n\n## Ideas\n\n- Question: Lisbon (1 vote)\n- Hack week\n",
    });
  });
  it("names the page a card came from, and no other source", () => {
    const b = boardOf([card("c1", "ideas", "Latency", { source: { app: "dev.mini.browser", ref: { kind: "page", url: "https://www.example.com/a" } } }), card("c2", "ideas", "Plan", { source: { app: "dev.mini.notes", back: { view: "main", params: { noteId: "n1" } } } })], "brainstorm", "u1");
    const text = String((recapShare(S("brainstorm"), b, false, "today").data as { text: string }).text);
    expect(text).toContain("- Latency ([example.com](https://www.example.com/a))\n- Plan\n");
    expect(text).not.toContain("n1");
  });
  it("veils a board handed to it unveiled", () => {
    const all = [recapShare(S("brainstorm"), board, true, "today"), tasksShare(S("brainstorm"), taskCards("brainstorm", board, true)), followUpShare(S("brainstorm"), board, true, AT)];
    expect(JSON.stringify(all)).not.toMatch(/\d votes?\b|\(\d|Rico|Amy|u1|u2/);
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
