import { describe, expect, it } from "vitest";
import { ASK_ID, NOTE_MAX, TOPICS_MAX, TOPIC_MAX, aboutWords, askValue, cleanTopics, findTopics, inOrder, parseAsk, sameTopics, topicsOf, unfinished, type Topic } from "./whoToAsk";

const ben = { id: "u_ben", name: "Ben" }, asha = { id: "u_asha", name: "Asha Rao" };
const T: Topic[] = [{ id: "a", topic: "Billing", note: "Invoices, the company card", who: ben }, { id: "b", topic: "Design", who: asha }, { id: "c", topic: "Access", who: ben }];
const entry = (value: unknown, id = ASK_ID) => ({ id, value, seq: 4, by: "u_asha", at: 9 });

describe("what is kept", () => {
  it("reads back what was written, with who wrote it as the Portal knows it", () => {
    expect(parseAsk(entry(askValue(T, "Asha Rao")))).toMatchObject({ topics: T, by: { id: "u_asha", name: "Asha Rao" }, seq: 4, at: 9 });
  });
  it("is nothing for another entry, another version, or a list with nobody in it", () => {
    expect(parseAsk(entry(askValue(T, "Asha"), "first-steps"))).toBeNull();
    expect(parseAsk(entry({ ...askValue(T, "Asha"), v: 2 }))).toBeNull();
    for (const v of [null, "x", { v: 1 }, { v: 1, topics: {} }, { v: 1, topics: [{ id: "a", topic: "Billing" }] }]) expect(parseAsk(entry(v))).toBeNull();
  });
  it("cuts and cleans what a teammate's Mini sent", () => {
    const [t, ...rest] = cleanTopics([
      { id: "a", topic: `  Bil\n\u202eling ${"x".repeat(200)}`, note: "n".repeat(500), who: { id: "u", name: "  " } },
      { id: "a", topic: "Twice", who: ben }, { id: "../x", topic: "Bad id", who: ben }, { id: "d", topic: "Bad person", who: { id: "a/b", name: "X" } }, { id: "e", topic: " ", who: ben }, 7, null,
    ]);
    expect(rest).toEqual([]);
    expect(t.topic.startsWith("Bil ling x")).toBe(true);
    expect([t.topic.length, t.note?.length, t.who.name]).toEqual([TOPIC_MAX, NOTE_MAX, "A teammate"]);
    expect(cleanTopics(Array.from({ length: 99 }, (_, i) => ({ id: `t${i}`, topic: "T", who: ben }))).length).toBe(TOPICS_MAX);
  });
});

describe("writing it", () => {
  it("names the first row that is half written, and leaves empty rows alone", () => {
    expect(unfinished([...T, { id: "n", topic: "" }])).toBeNull();
    expect(unfinished([...T, { id: "n", topic: "Travel" }])).toEqual({ id: "n", says: "Choose who to ask about Travel." });
    expect(unfinished([{ id: "n", topic: " ", who: ben }])).toEqual({ id: "n", says: "Say what to ask Ben about." });
    expect(unfinished([{ id: "n", topic: "", note: "Keys" }])).toEqual({ id: "n", says: "Say what this is about." });
  });
  it("knows when nothing changed", () => {
    expect(sameTopics(T, [...T.slice(0, 1).map((t) => ({ ...t, topic: " Billing " })), ...T.slice(1)])).toBe(true);
    expect(sameTopics(T, T.slice(1))).toBe(false);
  });
});

describe("finding and telling", () => {
  it("finds by the start of any word, in any order, without accents", () => {
    const ids = (q: string) => findTopics([...T, { id: "d", topic: "Café", who: asha }, { id: "e", topic: "கணக்கு", who: asha }], q).map((t) => t.id);
    expect(ids("inv")).toEqual(["a"]);
    expect(ids("card ben")).toEqual(["a"]);
    expect(ids("rao")).toEqual(["b", "d", "e"]);
    expect(ids("cafe")).toEqual(["d"]);
    expect(ids("கண")).toEqual(["e"]);
    expect(ids("voices")).toEqual([]);
    expect(ids("  ").length).toBe(5);
  });
  it("says what somebody can be asked about in a few words", () => {
    expect(inOrder(T).map((t) => t.topic)).toEqual(["Access", "Billing", "Design"]);
    expect(aboutWords(topicsOf(T, "u_ben"))).toBe("Access and Billing");
    expect(aboutWords(topicsOf(T, "u_asha"))).toBe("Design");
    expect(aboutWords([])).toBe("");
    expect(aboutWords([...T, { id: "z", topic: "Travel", who: ben }])).toBe("Access, Billing and 2 more");
  });
});
