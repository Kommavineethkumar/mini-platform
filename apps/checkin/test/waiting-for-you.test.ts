import { describe, expect, it } from "vitest";
import { readBoardNow, standsWords, type BoardNow } from "../src/boardNow";
import { taskKey, blockersOf, type Thread } from "../src/replies";
import type { Update } from "../src/core";
import { mayWait, namesYou, waitingForYou } from "../src/waitingForYou";

const people = [{ id: "ben", name: "Ben" }, { id: "asha", name: "Asha Rao" }, { id: "bs", name: "Ben Smith" }, { id: "w", name: "Will" }, { id: "k1", name: "Kim Lee" }, { id: "k2", name: "kim lee" }];
const body = (...blockers: string[]) => `## Completed\nNone\n\n## Up next\n- Ship\n\n## Blockers\n${blockers.map(b => `- ${b}`).join("\n") || "None"}`;
const post = (id: string, by: string, at: number, ...blockers: string[]): Update => ({ id, health: "at_risk", body: body(...blockers), createdAt: at, author: { id: by, name: people.find(p => p.id === by)?.name ?? by } as Update["author"] });
const board = (tasks: Record<string, { by?: string; done?: boolean }> = {}): BoardNow => ({ people, gone: new Set(), tasks: new Map(Object.entries(tasks).map(([id, t]) => [id, { title: id, column: "Doing", done: !!t.done, holder: t.by ? { id: t.by, name: t.by } : null }])) });
const none: Thread = { replies: [], tasks: [] };
const ids = (feed: Update[], me: string, b: BoardNow | null | undefined = board(), threads: Record<string, Partial<Thread>> = {}) =>
  waitingForYou({ feed, me, board: b, thread: on => ({ ...none, ...threads[on] }) }).map(w => `${w.update.id}: ${w.blockers.map(x => x.text).join(" | ")}`);
const reply = (mine: boolean): Thread["replies"][number] => ({ id: "r", text: "x", by: "x", name: "x", at: 1, sent: 1, mine, waiting: false });

describe("whether words name one person for certain", () => {
  it.each([
    ["Waiting for Ben: Pick images", "ben", true], ["ask Ben", "ben", true], ["Ben’s review", "ben", true], ["@Ben please", "ben", true], ["cc @{ben}", "ben", true], ["cc @{user:ben}", "ben", true],
    ["Waiting for Ben Smith: keys", "ben", false], ["Waiting for Ben Smith: keys", "bs", true], ["Waiting for Ben Jones", "ben", false], ["Benefits plan", "ben", false], ["Big-Ben tour", "ben", false], ["mail ben@example.com", "ben", false],
    ["Waiting for Asha", "asha", false], ["Rao has the keys", "asha", false], ["Waiting for  asha rao", "asha", true], ["@AshaRao can you", "asha", true], ["Asha Raoul", "asha", false],
    ["Kim Lee has it", "k1", false], ["@KimLee has it", "k2", false], ["Both Ben Smith and Ben", "ben", true], ["Will be late", "w", false], ["The host will restart", "w", false], ["Waiting for Will to sign", "w", true], ["Will: the keys", "w", true],
  ])("%s, for %s: %s", (words, me, yes) => { expect(namesYou(words, me, people)).toBe(yes); });
  it("without the project’s people only a mention by id counts", () => {
    expect(namesYou("Waiting for Ben", "ben", null)).toBe(false);
    expect(namesYou("Waiting for @{ben}", "ben", null)).toBe(true);
  });
});

describe("what waits for you", () => {
  it("looks at each teammate’s newest check-in only, the longest wait first, and never at your own", () => {
    const feed = [post("a2", "asha", 40, "Nothing for them", "Ben has to sign"), post("s1", "bs", 10, "Waiting for Ben"), post("a1", "asha", 20, "Ben: old one"), post("b1", "ben", 50, "Ben needs time")];
    expect(ids(feed, "ben")).toEqual(["s1: Waiting for Ben", "a2: Ben has to sign"]);
    expect([mayWait(feed, "ben"), mayWait([post("a3", "asha", 60), ...feed.filter(u => u.id !== "s1")], "ben")]).toEqual([true, false]);
  });
  it("goes away once you answered, there or under an earlier check-in with the same words, and not when somebody else did", () => {
    const feed = [post("a2", "asha", 40, "Waiting for Ben: keys"), post("a1", "asha", 20, "waiting for Ben: keys.")];
    expect(ids(feed, "ben", board(), { a2: { replies: [reply(false)] } })).toHaveLength(1);
    expect(ids(feed, "ben", board(), { a2: { replies: [reply(true)] } })).toEqual([]);
    expect(ids(feed, "ben", board(), { a1: { replies: [reply(true)] } })).toEqual([]);
    expect(ids([post("a3", "asha", 60, "Waiting for Ben: the logo"), ...feed], "ben", board(), { a1: { replies: [reply(true)] } })).toEqual(["a3: Waiting for Ben: the logo"]);
  });
  it("counts the task a blocker became: whoever holds it is meant, and done is done", () => {
    const u = post("a1", "asha", 20, "Vendor access"), words = blockersOf(u)[0]?.words ?? "";
    const link = { a1: { tasks: [{ state: "made" as const, key: taskKey("a1", words), words, task: "t1", title: "Vendor access" }] } };
    expect(ids([u], "ben", board({ t1: { by: "ben" } }), link)).toEqual(["a1: Vendor access"]);
    expect(ids([u], "ben", board({ t1: { by: "bs" } }), link)).toEqual([]);
    expect(ids([u], "ben", board({ t1: { by: "ben", done: true } }), link)).toEqual([]);
  });
  it("says nothing before the Board was read, and without it goes by mentions only", () => {
    const feed = [post("a1", "asha", 20, "Waiting for Ben", "Keys from @{ben}")];
    expect(waitingForYou({ feed, me: "ben", board: undefined, thread: () => none })).toEqual([]);
    expect(ids(feed, "ben", null)).toEqual(["a1: Keys from @{ben}"]);
    expect(ids([{ ...post("a1", "asha", 20, "Waiting for Ben"), author: { name: "Asha Rao" } }], "ben")).toEqual([]);
  });
});

it("reads the Board’s answer, and says where a task stands in plain words", () => {
  const b = readBoardNow({ board: { columns: [{ id: "c1", name: "Doing" }, { id: "c2", name: "Done" }] }, people: [{ id: "ben", name: "Ben" }], tasks: [
    { id: "1", title: "A", column: "c1", assignee: "user:ben", assigneeLabel: "Benjamin" }, { id: "2", title: "B", column: "c1", assignee: null }, { id: "3", title: "C", column: "c2", assignee: "user:ben" }, { id: "4", title: "D", column: "c1", assignee: "bot:ben/x", assigneeLabel: "A bot" },
  ] }, ["1", "9"]);
  if (!b) throw new Error("not read");
  expect(["1", "2", "3", "4", "9", "8"].map(id => standsWords(b, id, "asha"))).toEqual(["Ben, Doing", "Doing", "Done", "A bot, Doing", "No longer on the Board", ""]);
  expect(standsWords(b, "1", "ben")).toBe("You, Doing");
  expect([readBoardNow(null), readBoardNow({ tasks: [] })]).toEqual([null, null]);
});
