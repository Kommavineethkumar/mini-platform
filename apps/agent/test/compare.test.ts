// Labs: Compare sources (core/compare.ts): what is asked, how strictly the answer is read, and what a run keeps of it.
import { describe, expect, it } from "vitest";
import { aroundTable, comparable, compareAsk, compareMessage, compareRules, comparisonTable, questionLines, readComparison, textsFromHistory, withoutBlock } from "../src/core/compare";
import { runTurn } from "../src/core/loop";
import { readSettings } from "../src/core/settings";
import { AgentStore } from "../src/core/store";
import type { ContextAttachment, RunOptions } from "../src/core/types";
import { comparisonNote, comparisonTsv, checkedLine } from "../src/ui/compareText";
import { rewindTo } from "../src/ui/rewind";
import { citesOf } from "../../notes/src/sources/parse";
import { FakePlatform, action, done, opts, text } from "./fake";

function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
const page: ContextAttachment = { kind: "page", label: "Tide Pro", text: "Tide Pro costs $12 a month.\nIt works offline.", from: { kind: "page", url: "https://tide.example/pricing", title: "Tide Pro pricing" } };
const pdf: ContextAttachment = { kind: "file", label: "harbour.pdf", text: "[Page 1]\nHarbour guide\n\n[Page 2]\nHarbour is free for small teams.", untrusted: true, from: { kind: "document", path: "papers/harbour.pdf" } };
const list = [page, pdf];
const questions = ["What does it cost?", "Does it work offline?"];
const ask = () => { const a = compareAsk(compareMessage(2, questions), list); if (!a) throw new Error("no ask"); return a; };
const cell = (source: number, answer = "", quote = "") => ({ source, answer, quote });
const good = [
  { question: "cost", cells: [cell(1, "$12 a month", "Tide Pro costs $12 a month."), cell(2, "Nothing for small teams", "Harbour is free for small teams")] },
  { question: "offline", cells: [cell(1, "Yes", "It works without a connection."), cell(2)] },
];
const reply = (rows: unknown, lead = "Tide Pro costs money, Harbour does not.") => `${lead}\n\n\`\`\`mini-compare\n${typeof rows === "string" ? rows : JSON.stringify({ rows })}\n\`\`\``;
const texts = list.map((a) => a.text);

describe("what is asked", () => {
  it("is off until its switch is on", () => {
    expect(readSettings({}).labsCompare).toBe(false);
    expect(readSettings({ labsCompare: "true" }).labsCompare).toBe(false);
    expect(readSettings({ labsCompare: true }).labsCompare).toBe(true);
  });
  it("compares 2 to 6 attachments that have words", () => {
    expect(comparable(list)).toEqual(list);
    expect(comparable([page])).toEqual([]);
    expect(comparable(Array(7).fill(page))).toEqual([]);
    const image: ContextAttachment = { kind: "image", label: "a.png", text: "", mediaType: "image/png", data: "AAAA" };
    const link: ContextAttachment = { kind: "page", label: "Visited", refId: "link:a.example", text: "Visited\nhttps://a.example" };
    expect(comparable([page, image, link, { ...pdf, text: "  " }])).toEqual([]);
  });
  it("reads its questions back from the message, and leaves any other message alone", () => {
    expect(ask().questions).toEqual(questions);
    expect(compareAsk(compareMessage(2, []), list)?.questions).toEqual([]);
    expect(compareAsk("Compare these 2 sources for me", list)).toBeNull();
    expect(compareAsk(compareMessage(2, questions), [page])).toBeNull();
    expect(questionLines("1. Cost?\n\n- Who for?\n  2024 revenue? ")).toEqual(["Cost?", "Who for?", "2024 revenue?"]);
  });
  it("tells the model which blocks to read, and never repeats a source's title there", () => {
    const image: ContextAttachment = { kind: "image", label: "a.png", text: "", mediaType: "image/png", data: "AAAA" };
    const memory: ContextAttachment = { kind: "memory", label: "Mine", text: "likes tea" };
    const rules = compareRules(must(compareAsk(compareMessage(2, []), [image, memory, page, pdf])));
    expect(rules).toContain("source 1 is attached context block 2, source 2 is attached context block 3");
    expect(rules).not.toMatch(/Tide|harbour/i);
  });
  it("knows when only the start of a source was read", () => {
    const cut = compareAsk(compareMessage(2, []), [{ ...page, text: "x".repeat(40_000) }, { ...pdf, text: `${pdf.text}\n\nThe PDF goes on: the text stops on page 2 of 90.` }]);
    expect(cut?.sources.map((s) => s.cut)).toEqual([true, true]);
    expect(ask().sources.map((s) => s.cut)).toEqual([undefined, undefined]);
  });
});

describe("reading the answer", () => {
  it("marks what was found, what was not and what a source does not say", () => {
    const r = readComparison(reply(good), ask(), texts);
    expect(r?.before).toBe("Tide Pro costs money, Harbour does not.");
    expect(r?.comparison.rows.map((x) => x.cells.map((c) => c.state))).toEqual([["found", "found"], ["missing", "silent"]]);
    expect(r?.comparison.rows[0]?.cells[1]?.page).toBe(2);
    expect(r?.comparison.rows[0]?.question).toBe("What does it cost?");
  });
  it("looks for a quote only in its own source", () => {
    const r = readComparison(reply([{ question: "q", cells: [cell(1, "Free", "Harbour is free for small teams"), cell(2, "Free", "Harbour is free for small teams")] }, good[1]]), ask(), texts);
    expect(r?.comparison.rows[0]?.cells.map((c) => c.state)).toEqual(["missing", "found"]);
  });
  it("never backs an answer that came without a quote", () => {
    const r = readComparison(reply([{ question: "q", cells: [cell(1, "Yes"), cell(2)] }, good[1]]), ask(), texts);
    expect(r?.comparison.rows[0]?.cells[0]).toEqual({ state: "missing", answer: "Yes" });
  });
  it("refuses anything that is not as it was asked for", () => {
    const row = must(good[0]);
    for (const bad of [
      "{ rows: ",
      [],
      [row],
      [row, { question: "q", cells: [cell(1)] }],
      [row, { question: "q", cells: [cell(1), cell(1)] }],
      [row, { question: "q", cells: [cell(1), cell(3)] }],
      [row, { question: "q", cells: [cell(1), { source: 2, answer: 4, quote: "" }] }],
      [row, "a row"],
    ]) expect(readComparison(reply(bad), ask(), texts), JSON.stringify(bad)).toBeNull();
  });
  it("keeps the model's own questions when it split one of them in two", () => {
    const r = readComparison(reply([...good, { question: "Per person?", cells: [cell(1), cell(2)] }]), ask(), texts);
    expect(r?.comparison.rows.map((x) => x.question)).toEqual(["cost", "offline", "Per person?"]);
  });
  it("writes a table whose cells cannot break out of it or load anything", () => {
    const hostile = "a | b ![x](https://evil.example/p.png) <img src=x>";
    const t = must(readComparison(reply([{ question: "q", cells: [cell(1, hostile, "Tide Pro costs"), cell(2)] }, good[1]]), ask(), texts)).comparison;
    const row = comparisonTable(t).split("\n")[2];
    expect(row).toContain("a \\| b !\\[x\\](https://evil.example/p.png) \\<img src=x\\>");
    expect(comparisonTable(t)).toContain("Yes (not found in the source)");
    expect(comparisonTable(t)).toContain("This source does not say");
  });
});

describe("a reply while it is written", () => {
  it("shows a line in place of the block", () => {
    expect(withoutBlock("Lead.\n\n```mini-compare\n{\"rows\":[", true)).toBe("Lead.\n\n_Filling in the table…_");
    expect(withoutBlock("Lead.\n\n```mini", true)).toContain("Filling in the table…");
    expect(withoutBlock("Lead.\n\n```mini-compare\n{", false)).toContain("The table was not finished.");
    expect(withoutBlock("Lead only.", true)).toBe("Lead only.");
  });
});

describe("keeping it", () => {
  const t = () => { const r = must(readComparison(reply(good), ask(), texts)); return { t: r.comparison, said: `${r.before}\n\n${comparisonTable(r.comparison)}` }; };
  it("writes quotes Notes can open again, and leaves out one that was not found", () => {
    const { t: table, said } = t();
    const note = comparisonNote(said, table);
    expect(note.startsWith("Tide Pro costs money, Harbour does not.\n\n| Question |")).toBe(true);
    expect(note).not.toContain("without a connection");
    expect(citesOf(note).map((c) => [c.via, c.place, c.quotes.map((q) => q.text)])).toEqual([
      ["Browser", { kind: "page", url: "https://tide.example/pricing", title: "Tide Pro pricing" }, ["Tide Pro costs $12 a month."]],
      ["Reader", { kind: "document", path: "papers/harbour.pdf", page: 2 }, ["Harbour is free for small teams"]],
    ]);
    expect(comparisonNote(said, table, false)).not.toContain("tide.example");
  });
  it("copies rows a spreadsheet takes as cells, never as a formula", () => {
    const { t: table } = t();
    must(table.rows[0]?.cells[0]).answer = "=SUM(A1)";
    expect(comparisonTsv(table).split("\n")).toHaveLength(3);
    expect(comparisonTsv(table)).toContain("\t'=SUM(A1)\t");
  });
  it("counts what was found and claims no more", () => {
    expect(checkedLine(t().t)).toBe("2 of 3 quotes were found in their sources. Mini checked the words, not whether the answers are right.");
  });
});

describe("a run", () => {
  const go = async (script: string, o: Partial<RunOptions> = {}) => {
    const p = new FakePlatform({ actions: [action("a.x.v1")], script: [[text(script), done()]] });
    const r = await runTurn(p, { text: compareMessage(2, questions), attachments: list, options: opts({ labsCompare: true, ...o }) });
    const sent = JSON.stringify(p.requests[0]?.messages);
    return { p, r, sent };
  };
  it("asks for the block, checks it and keeps a plain table with the chat", async () => {
    const { p, r, sent } = await go(reply(good));
    expect(sent).toContain("mini-compare");
    expect(r.run.comparison?.rows[0]?.cells[0]?.state).toBe("found");
    expect(r.run.comparing).toBeUndefined();
    expect(r.text).not.toContain("```");
    expect(aroundTable(r.text, must(r.run.comparison))).toEqual({ before: "Tide Pro costs money, Harbour does not.", after: "" });
    const again = await new AgentStore(p.store).getRun(r.run.id);
    expect(again?.comparison).toEqual(r.run.comparison);
    // The rules went to the model, not into the chat, and the message can still be sent again with what it carried.
    const said = must(r.conversation.items.find((i) => i.kind === "user"));
    expect(said.kind === "user" && said.text).toBe(compareMessage(2, questions));
    const back = rewindTo(r.conversation, said.id, { [r.run.id]: r.run });
    expect(back.ok && back.rewind.attachments.map((a) => a.from)).toEqual(list.map((a) => a.from));
    // And its sources' texts can be read back from the chat for a run that goes on later.
    const kept = textsFromHistory(r.conversation.history, compareMessage(2, questions), ask());
    expect(kept && readComparison(reply(good), ask(), kept)?.comparison).toEqual(r.run.comparison);
  });
  it("shows a malformed table as it was written, and says nothing in it is backed", async () => {
    const { r } = await go(reply([good[0]]));
    expect(r.run.comparison).toBeUndefined();
    expect(r.text).toContain("none of it is shown as backed");
    expect(r.text).toContain("```json");
  });
  it("is an ordinary message with the lab off or in plan mode", async () => {
    expect((await go("Fine.", { labsCompare: false })).sent).not.toContain("mini-compare");
    expect((await go("Fine.", { interactionMode: "plan" })).sent).not.toContain("mini-compare");
  });
});
