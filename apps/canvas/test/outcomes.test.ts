// What came of this board, in words (outcomes.ts): what is counted, who is waited for, and the text people share.
import { describe, expect, it } from "vitest";
import { linksOf, madeFrom, readBoard, standing, type LinkEntry } from "../src/boardTasks";
import type { Ask, Author, Reply, ThreadId, ThreadView } from "../src/feedback";
import type { ShapeId } from "../src/model";
import { ALL_DONE, countWords, madeTasks, outcomesText, plainWords, questionsOf, questionWords, taskRows, tooLong, MESSAGE_BYTES } from "../src/outcomes";
import { sessionId, type Session } from "../src/workshop";

const asha: Author = { id: "u_a", name: "Asha" }, ben: Author = { id: "u_b", name: "Ben" }, cleo: Author = { id: "u_c", name: "Cleo" };
const link = (shape: string, task: string, title: string, seq = 1): LinkEntry => ({ id: `canvas:${shape}`, value: { kind: "task", shape, title, name: "Asha", state: "made", task }, seq, by: "u_a", at: 1 } as LinkEntry);
const links = (...e: LinkEntry[]) => linksOf(e, "u_a", 10);
const read = (tasks: object[], asked: string[]) => readBoard({ board: { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] }, tasks }, asked);
const on = (...ids: string[]) => (id: ShapeId) => ids.includes(id);
const ask = (to: Author, o: Partial<Ask> = {}): Ask => ({ to, by: asha, at: 5, note: "note-0001", ...o });
const reply = (n: number, author: Author, text: string, created = 6): ThreadView["replies"][number] => ({ id: `r:aaaaaaaaaaaaaaa${n}`, value: { kind: "reply", thread: "t:aaaaaaaaaaaaaaa1", author, text, created } as Reply });
const thread = (n: number, text: string, o: Partial<ThreadView["value"]> = {}, replies: ThreadView["replies"] = [], orphan = false): ThreadView =>
  ({ id: `t:aaaaaaaaaaaaaaa${n}` as ThreadId, value: { kind: "thread", frame: "f:1" as ShapeId, author: asha, text, created: 1, resolved: null, ...o }, replies, orphan });
const rows = (l: Parameters<typeof madeTasks>[0], r: ReturnType<typeof read>, has = on("s:1", "s:2", "s:3")) => taskRows(madeTasks(l, has, []), (t) => standing(r, t));

describe("the tasks", () => {
  it("counts the done, leaves a deleted task out of the count, and keeps one whose sticky is gone", () => {
    const list = rows(links(link("s:1", "t1", "Write"), link("s:2", "t2", "Check"), link("s:9", "t3", "Invite"), link("s:3", "t4", "Old")),
      read([{ id: "t1", title: "Write the post", columnId: "doing", assignee: "Ben" }, { id: "t2", title: "Check", columnId: "done", assignee: "Asha" }, { id: "t3", title: "Invite", columnId: "todo" }], ["t1", "t2", "t3", "t4"]));
    expect(countWords(list, [], null)).toBe("1 of 3 tasks done.");
    // The open ones first, then the done, then what was deleted; and the title it has now.
    expect(list.map((t) => [t.title, t.standing.is])).toEqual([["Write the post", "known"], ["Invite", "known"], ["Check", "known"], ["Old", "gone"]]);
    expect(list[1]?.from).toEqual({ is: "shape", shape: null });
  });
  it("never says a task is not done when the Board cannot be read, or does not list it", () => {
    const l = links(link("s:1", "t1", "Write"), link("s:2", "t2", "Check"));
    expect(countWords(rows(l, null), [], null)).toBe("2 tasks made here.");
    expect(countWords(rows(l, read([{ id: "t1", title: "Write", columnId: "done" }], ["t1"])), [], null)).toBe("1 of 2 tasks done. Where 1 of them stands is not known.");
  });
  it("says one task, and all of them, as a person would", () => {
    const one = links(link("s:1", "t1", "Write")), two = links(link("s:1", "t1", "Write"), link("s:2", "t2", "Check"));
    const at = (c: string) => read([{ id: "t1", title: "Write", columnId: c }, { id: "t2", title: "Check", columnId: c }], ["t1", "t2"]);
    expect([countWords(rows(one, at("todo")), [], null), countWords(rows(one, at("done")), [], null), countWords(rows(two, at("done")), [], null)])
      .toEqual(["1 task, not done yet.", "Everything that came of this board is done.", "Everything that came of this board is done."]);
  });
  it("has a workshop’s follow-ups too, once each, and only those that were published", () => {
    const s = (by: Author, state: "published" | "publishing"): Session => ({ kind: "workshop", id: state === "published" ? "aaaaaaaaaaaa" : "bbbbbbbbbbbb", title: "Pick one", facilitator: by, stage: state === "published" ? "published" : "decide", opened: { collect: 1, vote: 1, decide: 1, ...(state === "published" ? { published: 1 } : {}) }, voters: 1,
      results: [{ idea: "i1", text: "An idea", author: by, votes: 1 }], decision: { idea: "i1", title: "Decided", rationale: "", review: null, followUps: [{ title: "Tell sales", assignee: ben, due: null }] },
      publication: { state, by, at: 1, ...(state === "published" ? { decisionTask: { id: "d", title: "Decided" }, tasks: [{ id: "w1", title: "Tell sales", assignee: ben }, { id: "t1", title: "Write", assignee: ben }] } : {}) } } as Session);
    const made = madeTasks(links(link("s:1", "t1", "Write")), on("s:1"), [asha, cleo].map((by, i) => ({ id: sessionId(by.id), value: s(by, i ? "publishing" : "published"), seq: 1, by: by.id, at: 1 })));
    expect(made).toEqual([{ task: "t1", title: "Write", from: { is: "shape", shape: "s:1" } }, { task: "w1", title: "Tell sales", from: { is: "workshop", name: "Pick one", was: "Ben" } }]);
  });
});

it("says that everything is done only when nothing waits, nothing is unknown and nothing is missing from the list", () => {
  const done = rows(links(link("s:1", "t1", "Write"), link("s:2", "t2", "Check")), read([{ id: "t1", title: "Write", columnId: "done" }, { id: "t2", title: "Check", columnId: "done" }], ["t1", "t2"]));
  const waits = questionsOf([thread(2, "@Ben is 12 right?", { ask: ask(ben) })]), over = questionsOf([thread(4, "@Cleo when", { ask: ask(cleo) }, [reply(2, cleo, "Monday")])]);
  expect(countWords(done, over, null)).toBe(ALL_DONE);
  expect(countWords(done, waits, null)).toBe("All 2 tasks done. 1 question waits for Ben.");
  expect(countWords(done, over, null, false)).toBe("All 2 tasks done. No question waits for an answer.");
  expect(countWords([], over, null)).toBe("No question waits for an answer.");
  expect(countWords(rows(links(link("s:1", "t1", "Write"), link("s:2", "t2", "Check")), read([{ id: "t1", title: "Write", columnId: "done" }], ["t1"])), [], null)).not.toBe(ALL_DONE);
  expect(outcomesText("Launch", done, over).split("\n")[1]).toBe(ALL_DONE);
});

it("says in the text which frames are agreed, which are open, and what nothing came of", () => {
  const f = (name: string, state: "agreed" | "ready", changed = false) => ({ frame: name as ShapeId, name, state, changed, who: "You", at: 1 });
  expect(outcomesText("Launch", [], [], { frames: [f("Pricing", "agreed"), f("Dates", "ready"), f("Plan", "agreed", true)], leads: [{ key: "s:1" as ShapeId, title: "Yearly discount", votes: 3, workshop: null, input: { title: "" } }] })).toBe([
    "What came of the canvas Launch", "1 of 3 frames agreed.", "", "Nothing came of these yet", "- Yearly discount. 3 votes.",
    "", "Agreed frames", "- Pricing", "", "Frames still open", "- Dates. Ready to look at.", "- Plan. Changed since agreed.",
  ].join("\n"));
});

describe("the questions", () => {
  it("lists only what somebody was asked, by where it stands", () => {
    const q = questionsOf([
      thread(1, "Just a remark"),
      thread(2, "@Ben is 12 right?", { ask: ask(ben) }),
      thread(3, "@Ben who writes it?", { ask: ask(ben, { on: 6 }) }),
      thread(4, "@Cleo when?", { ask: ask(cleo) }, [reply(1, ben, "No idea"), reply(2, cleo, "On\n Monday")]),
      thread(5, "@Ben old?", { ask: ask(ben), resolved: { by: asha, at: 9 } }, [], true),
      thread(6, "@Ben new?", { ask: ask(ben), resolved: { by: asha, at: 9 } }, [reply(3, ben, "Yes")]),
      { ...thread(7, "@Ben not sent yet", { ask: ask(ben) }), pending: true },
    ]);
    expect(q.map((x) => [x.text, x.state, questionWords(x, null)])).toEqual([
      ["Is 12 right?", "waiting", "Waiting for Ben"], ["Who writes it?", "on", "Ben is on it"], ["When?", "answered", "Cleo: On Monday"],
      ["Old?", "closed", "Closed by Asha"], ["New?", "answered", "Ben: Yes"],
    ]);
    expect(q.map((x) => x.orphan)).toEqual([false, false, false, true, false]);
    expect(countWords([], q, null)).toBe("2 questions wait for Ben.");
    expect(countWords([], q, "u_b")).toBe("2 questions wait for you.");
    expect(countWords([], q.slice(2), null)).toBe("No question waits for an answer.");
  });
  it("reads a question asked in a reply there, and what they wrote before it is no answer", () => {
    const [q] = questionsOf([thread(1, "Prices", { ask: ask(ben, { after: "r:aaaaaaaaaaaaaaa2" }) }, [reply(1, ben, "Fine"), reply(2, asha, "@Ben and yearly?")])]);
    expect(q).toMatchObject({ text: "And yearly?", state: "waiting" });
  });
  it("names each person when several are waited for", () => {
    const q = questionsOf([thread(1, "a", { ask: ask(ben) }), thread(2, "b", { ask: ask(ben) }), thread(3, "c", { ask: ask(cleo) })]);
    expect(countWords([], q, "u_c")).toBe("3 questions wait for an answer: 2 for Ben, 1 for you.");
  });
  it("does not take a longer name for the one who is asked", () => {
    expect(questionsOf([thread(1, "@Benjamin said so", { ask: ask(ben) })])[0]?.text).toBe("@Benjamin said so");
  });
});

it("is text with names and no “you”, without what was deleted", () => {
  const list = rows(links(link("s:1", "t1", "Write"), link("s:2", "t2", "Check"), link("s:3", "t4", "Old")),
    read([{ id: "t1", title: "Write the post", columnId: "doing", assignee: "Ben" }, { id: "t2", title: "Check the servers?", columnId: "done" }], ["t1", "t2", "t4"]));
  const q = questionsOf([thread(2, "@Ben is 12 right?", { ask: ask(ben) }), thread(4, "@Cleo when", { ask: ask(cleo) }, [reply(2, cleo, "Monday")])]);
  expect(outcomesText("Launch", list, q)).toBe([
    "What came of the canvas Launch", "1 of 2 tasks done. 1 question waits for Ben.",
    "", "Tasks", "- Write the post. Ben, Doing.", "- Check the servers? Done.",
    "", "Waiting for an answer", "- Is 12 right? Waiting for Ben.",
    "", "Answered", "- When. Cleo: Monday.",
  ].join("\n"));
});

it("calls nobody by name in the chat, and knows what a message holds", () => {
  expect(plainWords("Hi @{user:u_b} and @Ben")).toBe("Hi {user:u_b} and @Ben");
  expect([tooLong("é".repeat(MESSAGE_BYTES / 2)), tooLong("é".repeat(MESSAGE_BYTES / 2 + 1))]).toEqual([false, true]);
});

it("gives the task its way back: one line the Board takes, and the shape alone", () => {
  expect(madeFrom("Launch", "s:1" as ShapeId)).toEqual({ from: "canvas", title: "From the canvas Launch", back: { go: "s:1" } });
  // From another of the team's boards the way back names it, or Open would go to the first board.
  expect(madeFrom("Launch", "s:1" as ShapeId, "canvas").back).toEqual({ go: "s:1" });
  expect(madeFrom("Launch", "s:1" as ShapeId, "canvas.team.ab12cd34").back).toEqual({ go: "s:1", board: "canvas.team.ab12cd34" });
  const long = madeFrom(`Big\n${"x".repeat(300)}`, "s:1" as ShapeId).title;
  expect(long.length).toBeLessThanOrEqual(120);
  expect(long).toMatch(/^From the canvas Big x+…$/);
});
