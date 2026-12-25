// A debrief that ends as one note and as tasks: what is made of a draft, each once, and what is said when a part of it does not work.
import { describe, expect, it } from "vitest";
import { buildDraft, editLine, moveLine, sentences } from "../src/core/debrief";
import { dueIn, dueOf, isAllKept, keepAll, keepLabel, keepPlan, keptSaid, nothingKept, type KeepApps } from "../src/core/debriefKeep";

const NOW = new Date(2026, 11, 24, 9, 30).getTime();
const TEXT = "We met the supplier. The price is 40 a box. They deliver twice a week. The driver starts at seven. The old one stays until March. Payment is thirty days. Who tells the shop? I will send the contract by Friday. Marco needs to clear the shelf. The first delivery will be on Monday.";
const draft = (transcript = TEXT) => buildDraft({ id: "d1", transcript, today: "24 December 2026" });
let ids = 0;
const next = () => `u${++ids}`;
const plan = (d = draft()) => { const p = keepPlan(d, NOW); if (!p) throw new Error("no plan"); return p; };
function apps(fail?: string) {
  const made: string[] = [], down = { on: fail };
  const go = (what: string) => { if (down.on && what.includes(down.on)) throw Object.assign(new Error("no"), { code: "request_denied" }); made.push(what); return Promise.resolve(`id${made.length}`); };
  return { made, down, apps: { note: async (t) => go(`note ${t}`), task: async (t) => go(`task ${t.title} ${t.due ?? "-"}`) } satisfies KeepApps };
}

describe("sorting what was said", () => {
  it("keeps every sentence, however many there are", () => {
    const d = draft();
    expect(d.summary.length + d.questions.length + d.tasks.length).toBe(sentences(TEXT).length);
    expect(d.summary.map((l) => l.text)).toContain("Payment is thirty days.");
  });
  it("reads a list typed without full stops as a list", () => {
    expect(sentences("Met the supplier\n- Price agreed\n[ ] Send the contract")).toEqual(["Met the supplier", "Price agreed", "Send the contract"]);
  });
  it("moves a line sorted wrong, with its words and its tick, and the secret it came from still counts", () => {
    let d = editLine(draft(), "tasks", "t3", { included: false });
    d = moveLine(d, "tasks", "t3", "summary", next);
    expect(d.tasks.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(d.summary.at(-1)).toMatchObject({ text: "The first delivery will be on Monday", included: false, from: "x10" });
    const back = moveLine(d, "questions", "q1", "tasks", next);
    expect(back.tasks.at(-1)).toMatchObject({ text: "Who tells the shop?", assignee: { member: null } });
    expect(moveLine(d, "summary", "nope", "tasks", next)).toBe(d);
  });
});

describe("a thing to do, said to oneself", () => {
  const sorted = (text: string) => { const d = draft(text); return { tasks: d.tasks.map((t) => t.text), summary: d.summary.length, heard: d.tasks[0]?.assignee.heard ?? null }; };
  it("is a task, and is for nobody else", () => {
    for (const s of ["Call the van driver tomorrow", "Buy milk", "Book a table for six", "Email Priya the contract", "Ask Ravi to send the bill", "Get 3 boxes of tiles", "Pay the deposit by Friday", "Also reply to Meena"]) {
      expect(sorted(s), s).toMatchObject({ tasks: [expect.anything()], summary: 0, heard: null });
    }
    expect(sorted("We met the van company. Call the van driver tomorrow.")).toEqual({ tasks: ["Call the van driver tomorrow"], summary: 1, heard: null });
  });
  it("is not what only begins with the same word", () => {
    for (const s of ["Call with Ravi went well", "Order arrived today", "Book club was fun", "Plan is agreed", "Email from Priya came late", "Call Monday went well", "Payment is thirty days", "Asked Ravi for the bill", "Text was too long"]) expect(sorted(s), s).toMatchObject({ tasks: [], summary: 1 });
  });
});

describe("a note and the tasks", () => {
  it("is what is ticked, with the day a task names", () => {
    const p = plan(editLine(draft(), "summary", "s1", { included: false }));
    expect(p.note).toContain("Debrief 24 December 2026\n\n## Summary\n\n- The price is 40 a box.");
    expect(p.note).not.toContain("met the supplier"); expect(p.note).not.toContain("[ ]");
    expect(p.tasks.map((t) => [t.title, t.due])).toEqual([["Send the contract by Friday", "2026-12-25"], ["Marco needs to clear the shelf", undefined], ["The first delivery will be on Monday", "2026-12-28"]]);
    expect(keepPlan(draft("We met the supplier."), NOW)).toBeNull();
  });
  it("goes by the day it was said when it is finished on a later one, and by today for a line written then", () => {
    const later = NOW + 26 * 3_600_000, said = (at?: number) => buildDraft({ id: "d1", transcript: "I will call the driver tomorrow. Marco needs to clear the shelf.", today: "24 December 2026", said: at });
    expect(keepPlan(said(NOW), later)?.tasks.map((t) => t.due)).toEqual(["2026-12-25", undefined]);
    // A draft from before this was noted down.
    expect(keepPlan(said(), later)?.tasks[0]?.due).toBe("2026-12-26");
    const d = said(NOW);
    expect(dueIn(d, { text: "Pay the driver tomorrow", from: null }, later)?.start).toBe("2026-12-26");
  });
  it("gives no day to a task that names only a time", () => {
    expect(dueOf("Call the shop at 4pm", NOW)).toBeUndefined();
    expect(dueOf("Call the shop tomorrow at 4pm", NOW)?.start).toBe("2026-12-25");
  });
  it("makes each part once, also when one was refused and it is pressed again", async () => {
    const p = plan(), a = apps("task Marco");
    const one = await keepAll(p, nothingKept("d1"), a.apps);
    expect(one.why).toBe("“Marco needs to clear the shelf” was not allowed, so it was not made.");
    expect(keptSaid(one.kept)).toBe("Kept as a note and one task."); expect(keepLabel(p, one.kept)).toBe("Make the other 2 tasks");
    a.down.on = undefined;
    const two = await keepAll(p, one.kept, a.apps);
    expect(two.why).toBe(""); expect(isAllKept(p, two.kept)).toBe(true);
    expect(a.made.filter((m) => m.startsWith("note"))).toHaveLength(1); expect(a.made.filter((m) => m.startsWith("task"))).toHaveLength(3);
  });
  it("makes no task when the note was refused", async () => {
    const a = apps("note"), r = await keepAll(plan(), nothingKept("d1"), a.apps);
    expect(a.made).toEqual([]); expect(r.why).toBe("The note was not allowed, so it was not made.");
  });
});
