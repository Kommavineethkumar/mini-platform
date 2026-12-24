// Handing work over, as rules: what is with somebody, who left with work still theirs, what is told, and what a teammate can read of it.
import { describe, expect, it } from "vitest";
import { TASKS_MAX, WORDS_MAX, cleanNote, countOf, countWords, goneWith, leftTitle, overId, overTitle, overTo, overValue, parseOver, rowsOf, stayedWords, workOf } from "./handWork";
import type { DiscussionEntry } from "./itemDiscussionsLogic";

const task = (id: string, assignee: string | null, due: string | null = null, column = "todo") => ({ id, title: id.toUpperCase(), column, due, assignee });
const board = { done: "done", tasks: [task("later", "user:me", "2027-02-01"), task("none", "user:me"), task("soon", "user:me", "2027-01-05"), task("over", "user:me", null, "done"), task("bens", "user:ben"), task("free", null), task("label", "Ben")] };
const who = (id: string, name = id) => ({ id, name });
const talk = (id: string, to: string, by: string, o: Partial<DiscussionEntry> = {}) => ({ id, app: "app", key: id, title: id, conversation: "c", count: 1, lastSeq: 1, lastAt: 1, last: who("x"), seq: 1, with: { to: who(to), by: who(by), at: 1 }, ...o }) as DiscussionEntry;
const topics = [{ id: "a", topic: "Billing", note: "Invoices", who: who("me") }, { id: "b", topic: "Access", who: who("ben") }];

describe("what is with somebody", () => {
  it("is their open tasks, what was handed to them and is open, and what they are asked about", () => {
    const got = workOf("me", { board, topics, talks: [talk("old", "me", "asha"), talk("new", "me", "me", { lastAt: 9 }), talk("closed", "me", "asha", { resolved: { by: who("x"), at: 1 } }), talk("theirs", "ben", "me")] }, (d) => d);
    expect(got.map((p) => [p.key, p.sub])).toEqual([
      ["task:soon", "Due 2027-01-05"], ["task:later", "Due 2027-02-01"], ["task:none", "No due date"],
      ["talk:new", "A discussion"], ["talk:old", "A discussion, from asha"], ["topic:a", "Invoices"],
    ]);
    expect(countWords(countOf(got))).toBe("3 tasks, 2 discussions and 1 topic");
    expect([countWords({ tasks: 1, talks: 0, topics: 0 }), countWords({ tasks: 1, talks: 0, topics: 2 }), countWords({ tasks: 0, talks: 0, topics: 0 })]).toEqual(["1 task", "1 task and 2 topics", ""]);
  });
  it("finds who left with work still theirs, the one with the most first", () => {
    const more = { ...board, tasks: [...board.tasks, task("x", "user:cal"), task("y", "user:dee", null, "done")] };
    expect(goneWith({ board: more, topics }, new Set(["me"]))).toEqual([{ id: "ben", n: 2 }, { id: "cal", n: 1 }]);
    expect(goneWith({ board: more, topics }, new Set(["me", "ben", "cal"]))).toEqual([]);
  });
});

describe("what was handed", () => {
  const entry = (value: unknown, by = "asha", id = overId("ben", by)) => ({ id, value, seq: 4, by, at: 7 });
  const now = { words: " The  plan\n\n\n\nis late ", tasks: [{ id: "t1", title: "One" }], talks: [{ app: "dev.mini.canvas", key: "k/1", view: "board", title: "Plan" }], topics: [{ id: "a", title: "Billing" }] };
  it("comes back as it was written, with the name of who handed it", () => {
    const o = parseOver(entry(overValue(now, "Asha", null)));
    expect(o).toMatchObject({ to: "ben", by: { id: "asha", name: "Asha" }, words: "The plan\n\nis late", tasks: now.tasks, talks: now.talks, topics: now.topics, at: 7, seq: 4 });
    expect(o && rowsOf(o).map((r) => [r.kind, r.title])).toEqual([["task", "One"], ["talk", "Plan"], ["topic", "Billing"]]);
    expect(o && overTitle(o)).toBe("Asha handed work over to you");
    expect(o && overTitle({ ...o, of: "Cal" })).toBe("Asha gave you what Cal was doing");
  });
  it("is nobody's word in another person's name, and nothing when it cannot be read", () => {
    const good = overValue(now, "Asha", null);
    expect(parseOver(entry(good, "eve", "over-ben~asha"))).toBeNull();
    expect([parseOver(entry(null)), parseOver(entry({ v: 2 })), parseOver(entry({ v: 1, byName: "Asha", words: " " })), parseOver(entry(good, "asha", "hello-ben~asha"))]).toEqual([null, null, null, null]);
    const odd = parseOver(entry({ v: 1, byName: 4, words: 5, tasks: [{ id: "../x", title: "No" }, { id: "ok", title: " Yes " }, { id: "ok", title: "Twice" }, null], talks: [{ app: "a", key: "", title: "No" }], topics: "no" }));
    expect(odd).toMatchObject({ by: { name: "A teammate" }, words: "", tasks: [{ id: "ok", title: "Yes" }], talks: [], topics: [] });
  });
  it("adds to what was not taken yet, and is one person's work only while all of it is", () => {
    const was = parseOver(entry(overValue({ ...now, of: "Cal", words: "First" }, "Asha", null)));
    expect(overValue({ of: "Cal", words: "Second", tasks: [{ id: "t2", title: "Two" }, { id: "t1", title: "One" }], talks: [], topics: [] }, "Asha", was)).toMatchObject({ of: "Cal", words: "First\n\nSecond", tasks: [{ id: "t2" }, { id: "t1" }], talks: now.talks });
    expect(overValue({ words: "", tasks: [], talks: [], topics: [] }, "Asha", was)).not.toHaveProperty("of");
  });
  it("stays within its size", () => {
    const v = overValue({ words: "x".repeat(WORDS_MAX * 2), tasks: Array.from({ length: 300 }, (_, i) => ({ id: `t${i}`, title: "y".repeat(500) })), talks: [], topics: [] }, "Asha", null) as { words: string; tasks: { title: string }[] };
    expect([v.words.length, v.tasks.length, v.tasks[0].title.length]).toEqual([WORDS_MAX, TASKS_MAX, 160]);
    expect(cleanNote("a\u202e\u0007b\r\n c")).toBe("ab\nc");
  });
  it("is shown to whom it was handed, newest first", () => {
    const v = overValue(now, "Asha", null);
    expect(overTo([entry(v), { ...entry(v, "cal"), at: 9 }, entry(v, "asha", "over-dee~asha"), entry(v, "ben")], "ben").map((o) => o.by.id)).toEqual(["cal", "asha"]);
  });
});

it("says who left, and how much is still theirs", () => {
  expect(leftTitle([{ name: "Cal", n: 1 }], "Atlas")).toBe("Cal left, and 1 thing in Atlas is still theirs");
  expect(leftTitle([{ name: "Cal", n: 1 }, { name: "", n: 2 }], "Atlas")).toBe("2 people left, and 3 things in Atlas are still theirs");
});
it("says what stayed, once for each reason", () => {
  const s = (title: string, why: "moved" | "gone" | "refused" | "lost") => ({ title, why });
  expect(stayedWords([s("A", "moved"), s("B", "gone"), s("C", "moved")])).toBe("“A” and “C” were changed by somebody else a moment ago. “B” is gone.");
  expect(stayedWords([s("A", "lost"), s("B", "lost"), s("C", "lost"), s("D", "lost")])).toBe("“A”, “B” and 2 more did not get through.");
  expect(stayedWords([])).toBe("");
});
