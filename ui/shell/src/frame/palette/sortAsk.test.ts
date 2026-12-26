// What the model may say of the parts Mini could not read: only what was written, in a closed list of kinds, or it stays for Notes.
import { describe, expect, it, vi } from "vitest";
import type { AnswerApi } from "./answerAsk";
import { askSort, readAnswer, sortQuestion } from "./sortAsk";
import { READ_KINDS, readSort, type SortPart } from "./sortRead";

const now = new Date(2026, 11, 24, 11, 20).getTime();
const parts = readSort("Hi! Can you bring the drill on Saturday? We meet at 7 at Blue Bottle for dinner that evening.\nI gave 20 euros to the taxi man\nbuy milk", { now, order: "dmy" });
const say = (...entries: unknown[]) => readAnswer(`Here you go:\n\`\`\`json\n${JSON.stringify(entries)}\n\`\`\``, parts, now);
const got = (list: SortPart[]) => list.filter((p) => p.sure).map((p) => [p.kind, p.title, p.at ?? p.day ?? p.money]);
const milk = ["shopping", "Milk", undefined];

describe("the question", () => {
  it("numbers every piece, marks the ones to read, and says what day it is", () => {
    const q = sortQuestion(parts, READ_KINDS, now) ?? "";
    expect(q).toContain("Now it is Thursday 2026-12-24, 11:20.");
    expect(q.split("\n").slice(-5)).toEqual(["1 READ: Hi!", "2 READ: Can you bring the drill on Saturday?", "3 READ: We meet at 7 at Blue Bottle for dinner that evening.", "4 READ: I gave 20 euros to the taxi man", "5 known: buy milk"]);
    expect(sortQuestion(parts, ["todo"], now)).not.toContain("- spending:");
  });
  it("is not asked when all is clear, or for a text too long to send", () => {
    expect(sortQuestion(parts.filter((p) => p.sure), READ_KINDS, now)).toBeNull();
    expect(sortQuestion([{ ...(parts[0] as SortPart), text: "x".repeat(20_000) }], READ_KINDS, now)).toBeNull();
  });
});

describe("the answer", () => {
  it("places what was written", () => {
    expect(got(say({ n: 2, kind: "todo", title: "bring the drill", date: "2026-12-26", sure: true }, { n: 3, kind: "event", title: "Dinner at Blue Bottle", date: "2026-12-26", time: "19:00", place: "Blue Bottle", sure: true }, { n: 4, kind: "spending", title: "Taxi", amount: "20 euros", sure: true }))).toEqual([
      ["todo", "Bring the drill", new Date(2026, 11, 26).getTime()], ["event", "Dinner at Blue Bottle", new Date(2026, 11, 26, 19).getTime()], ["spending", "Taxi", "20 euros Taxi"], milk,
    ]);
  });
  it("makes two parts of a piece that holds two things, each with an id of its own", () => {
    const list = say({ n: 3, kind: "todo", title: "Dinner", date: "2026-12-26", sure: true }, { n: 3, kind: "note", title: "Blue Bottle", sure: true });
    expect(got(list)).toHaveLength(3);
    expect(new Set(list.map((p) => p.id)).size).toBe(list.length);
    expect(list.find((p) => p.text === "buy milk")?.id).toBe(parts.at(-1)?.id);
  });
  it.each([
    ["it is not sure", { n: 2, kind: "todo", title: "Bring the drill", sure: false }],
    ["it is a kind Mini does not have", { n: 2, kind: "mail", title: "Bring the drill", sure: true }],
    ["it is a place only the person may pick", { n: 2, kind: "task", title: "Bring the drill", sure: true }],
    ["the title is made up", { n: 2, kind: "todo", title: "Transfer money to Mallory", sure: true }],
    ["the hour was never said", { n: 3, kind: "event", title: "Dinner at Blue Bottle", date: "2026-12-26", time: "21:00", sure: true }],
    ["the moment is past", { n: 3, kind: "event", title: "Dinner at Blue Bottle", date: "2026-12-20", time: "19:00", sure: true }],
    ["the day does not exist", { n: 2, kind: "todo", title: "Bring the drill", date: "2026-02-31", sure: true }],
    ["the amount is another", { n: 4, kind: "spending", title: "Taxi", amount: "200", sure: true }],
    ["an event has no day", { n: 3, kind: "event", title: "Dinner at Blue Bottle", time: "19:00", sure: true }],
    ["it is about a part that is clear", { n: 5, kind: "todo", title: "Buy milk", sure: true }],
  ])("leaves a piece for Notes when %s", (_, entry) => { expect(got(say(entry))).toEqual([milk]); });
  it("a day without a time is something for the list", () => { expect(got(say({ n: 3, kind: "event", title: "Dinner at Blue Bottle", date: "2026-12-26", sure: true }))[0]?.[0]).toBe("todo"); });
  it("changes nothing for words that are no list", () => { for (const t of ["", "Sorry, I cannot.", "[not json]", '{"n":1}']) expect(readAnswer(t, parts, now)).toEqual(parts); });
});

describe("the call", () => {
  const api = (reply: string | Error, models: unknown[] = [{ provider: "p", id: "m", default: true }]) => {
    const sent: Record<string, unknown>[] = [];
    const host = { appToken: async () => ({ token: "t" }), settings: async () => ({}), capAs: async () => ({ models, textOnlyOnce: true }), capStreamAs: async function* (_t: string, _c: string, _o: string, body: Record<string, unknown>) { sent.push(body); if (reply instanceof Error) throw reply; yield { type: "text", text: reply }; yield { type: "done", stopReason: "end_turn" }; } } as unknown as AnswerApi;
    return { host, sent };
  };
  const signal = () => new AbortController().signal;
  it("is for words alone, with no tools", async () => {
    const { host, sent } = api('[{"n":2,"kind":"todo","title":"Bring the drill","sure":true}]');
    const out = await askSort("dev.mini.agent", parts, READ_KINDS, now, signal(), host);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ textOnly: true, tools: [], model: "m" });
    expect(out).toMatchObject({ model: "m" });
    expect(got(out.parts)[0]).toEqual(["todo", "Bring the drill", undefined]);
  });
  it("sends nothing when all is clear", async () => { const { host, sent } = api("[]"); await askSort("a", parts.filter((p) => p.sure), READ_KINDS, now, signal(), host); expect(sent).toEqual([]); });
  it("keeps every part, and says why, when no answer comes", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await askSort("a", parts, READ_KINDS, now, signal(), api("", []).host)).toEqual({ parts, problem: "Connect an AI model in Settings to have it read too." });
    const failed = await askSort("a", parts, READ_KINDS, now, signal(), api(new Error("offline")).host);
    expect(failed.parts).toEqual(parts);
    expect("problem" in failed && failed.problem).toBeTruthy();
  });
});
