// "Ask how it's going": the lines it writes, who may be asked, when a question or an answer stops counting, and what is kept.
import { expect, it } from "vitest";
import type { Comment, Task } from "../src/core";
import { answerBody, answerWords, askBody, askOnce, askedWords, goingOf, packRows, parseRows, saidOf } from "../src/howGoing";
import { helpLine } from "../src/StuckHelp";

const HOUR = 3_600_000, DAY = 24 * HOUR, NOW = new Date(2026, 11, 24, 15).getTime();
const people = [["u-asha", "Asha"], ["u-ben", "Ben"], ["u-priya", "Priya"]].map(([id = "", name = ""]) => ({ id, name, email: "", role: "member" }));
const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const facts = (meId: string) => ({ people, columns, doneColumn: "done", meId });
const task = (o: Partial<Task> = {}) => ({ assignee: "user:u-ben", assigneeLabel: "Ben", column: "doing", ...o }) as Task;
let n = 0;
const by = (who: string, body: string, ago = 0, o: Partial<Comment> = {}): Comment => ({ id: `c${++n}`, taskId: "t", author: { id: `u-${who}`, name: who }, via: null, body, createdAt: NOW - ago, ...o });
const ask = askBody("u-ben"), fine = answerBody({ to: ["u-asha"], say: "ok", place: "Doing" });
const going = (rows: Comment[], me = "u-asha", t = task(), now = NOW) => goingOf(t, saidOf(rows), facts(me), now);

it("writes plain sentences that name who is told", () => {
  expect(ask).toBe("@{u-ben} How is this going?");
  expect(answerBody({ to: ["u-asha", "u-priya"], say: "ok", words: " copy is\n with legal ", place: "Doing" })).toBe("@{u-asha} @{u-priya} On track: copy is with legal\nStatus: Doing");
  expect(answerBody({ to: ["u-asha"], say: "slow", due: "2027-03-04", place: "In  @{u-priya} hands" })).toBe("@{u-asha} Slower than planned.\nNew due date: 4 March 2027\nStatus: In @\u2060{u-priya} hands");
});

it("reads back every answer it writes, with its words, and nothing else", () => {
  for (const say of ["ok", "slow", "stuck"] as const) for (const words of ["", "with legal: see @{u-priya}"]) for (const due of ["", "2027-03-04"]) {
    expect(saidOf([by("ben", answerBody({ to: ["u-asha"], say, words, due, place: "Doing" }))]).last, `${say} ${words} ${due}`).toMatchObject({ by: "u-ben", say, place: "Doing", ...(words ? { words } : {}) });
  }
  for (const body of ["On track.", "@{u-asha} On track", `${fine}\nand more`, `Hello\n${fine}`, "@{u-asha} On track.\nSomething\nStatus: Doing", ""]) expect(saidOf([by("ben", body)]).last, body).toBeUndefined();
  for (const body of [`${ask} Please`, "How is this going?", `Hi ${ask}`, "@{bot:x/y} How is this going?"]) expect(saidOf([by("asha", body)]).open, body).toEqual([]);
  expect(saidOf([by("asha", ask, 0, { from: "bot:u-asha/x" } as Partial<Comment>), by("ben", fine, 0, { from: "bot:u-ben/x" } as Partial<Comment>), by("ben", ask)])).toEqual({ open: [] });
});

it("keeps one question for everybody, for a day, and prefers to show a person their own", () => {
  const rows = [by("priya", ask, 3 * HOUR), by("asha", ask, 2 * HOUR)];
  const asha = going(rows), cy = going(rows.slice(0, 1));
  expect(asha?.asked && askedWords(asha.asked, facts("u-asha"), "2 h ago")).toBe("Asked, 2 h ago");
  expect(cy?.asked && askedWords(cy.asked, facts("u-asha"), "3 h ago")).toBe("Priya asked 3 h ago");
  expect(going([by("asha", ask, DAY + 1)])?.asked).toBeUndefined(); // may be asked again
  expect(going([by("asha", ask, DAY + 1)], "u-ben")?.asks).toHaveLength(1); // and still waits for Ben
  expect(going([by("asha", ask, 8 * DAY)], "u-ben")?.asks).toEqual([]);
});

it("is answered for everybody by one answer, a reply or a comment that names who asked, from the person asked", () => {
  const first = by("asha", ask, HOUR), second = by("priya", ask, HOUR);
  expect(going([first, second, by("ben", fine)], "u-ben")?.asks).toEqual([]);
  expect(going([first, second, by("ben", "Soon", 0, { thread: { parentId: first.id, reactions: [] } })], "u-ben")?.asks.map((a) => a.by)).toEqual(["u-priya"]);
  expect(going([first, second, by("ben", "@{u-priya} soon")], "u-ben")?.asks.map((a) => a.by)).toEqual(["u-asha"]);
  expect(going([first, by("ben", "Working on it")], "u-ben")?.asks).toHaveLength(1);
  // Somebody else cannot answer for him, however they word it.
  const forged = going([first, by("priya", fine)], "u-ben");
  expect(forged?.asks).toHaveLength(1);
  expect(forged?.answer).toBeUndefined();
});

it("shows the newest answer for a week, while the task stays where it was and with who said it", () => {
  const said = by("ben", fine, 2 * DAY), rows = [said];
  const answer = going(rows)?.answer;
  expect(answer && answerWords(answer, facts("u-asha"), NOW)).toBe("On track, Ben, 2 days ago");
  expect(answer && answerWords({ ...answer, at: NOW - HOUR }, facts("u-ben"), NOW)).toBe("On track, you, today");
  expect(answer && answerWords({ ...answer, at: NOW - 20 * HOUR }, facts("u-asha"), NOW)).toBe("On track, Ben, yesterday");
  expect(going([...rows, by("ben", answerBody({ to: ["u-asha"], say: "stuck", place: "Doing" }), HOUR)])?.answer?.say).toBe("stuck");
  expect(going(rows, "u-asha", task(), NOW + 5 * DAY)?.answer).toBeUndefined();
  expect(going(rows, "u-asha", task({ column: "todo" }))?.answer).toBeUndefined();
  expect(going(rows, "u-asha", task({ assignee: "user:u-priya" as Task["assignee"] }))?.answer).toBeUndefined();
});

it("has nobody to ask on a task that is done, unassigned, a bot's or somebody's who left", () => {
  for (const o of [{ column: "done" }, { assignee: null, assigneeLabel: null }, { assignee: "bot:u-ben/helper" }, { assignee: null, assigneeLabel: "Agent" }, { assignee: "user:u-gone" }]) expect(going([by("asha", ask)], "u-asha", task(o as Partial<Task>)), JSON.stringify(o)).toBeNull();
  expect(going([], "u-ben")?.mine).toBe(true);
});

it("does not ask when a teammate did a moment before, nor when the comments cannot be read", async () => {
  const posts: string[] = [];
  const api = (rows: () => Promise<Comment[]>) => ({ comments: rows, addComment: async (_: string, body: string) => { posts.push(body); return by("asha", body); } }) as never;
  const there = by("priya", ask, 0, { createdAt: Date.now() });
  expect(await askOnce(api(async () => [there]), { taskId: "t", to: "u-ben", meId: "u-asha" })).toEqual({ ok: true, rows: [there], sent: false });
  expect((await askOnce(api(async () => { throw new Error("offline"); }), { taskId: "t", to: "u-ben", meId: "u-asha" })).ok).toBe(false);
  expect(posts).toEqual([]);
});

it("keeps what was read without anybody's words, and drops what it did not write", () => {
  const said = saidOf([by("asha", ask), by("ben", answerBody({ to: ["u-priya"], say: "slow", words: "private words", place: "Doing" })), by("asha", ask)]);
  const packed = JSON.parse(JSON.stringify(packRows(new Map([["t", { n: 3, said }], ["gone", { n: 1, said }]]), new Set(["t"]))));
  expect(JSON.stringify(packed)).not.toContain("private words");
  expect(Object.keys(parseRows(packed))).toEqual(["t"]);
  expect(parseRows(packed).t?.said.open).toHaveLength(1);
  for (const bad of [null, 1, { v: 2, rows: packed.rows }, { v: 1, rows: { t: null, u: { n: 1, said: { open: [{}] } }, w: { n: "3", said: { open: [] } } } }]) expect(parseRows(bad)).toEqual({});
});

it("says who is stuck on the card with who helps, wherever the card goes but to a review, until something else is said", () => {
  const stuck = by("ben", answerBody({ to: [], say: "stuck", words: "no key", place: "Doing" }), 9 * DAY), offer = by("priya", "I can help. @{u-ben}", DAY);
  expect(stuck.body).toBe("I'm stuck: no key\nStatus: Doing");
  const rows = [stuck, offer], cols = [...columns.slice(0, 2), { id: "review", name: "Review" }, { id: "done", name: "Done" }];
  const answer = going(rows)?.answer;
  expect(answer).toMatchObject({ say: "stuck", words: "no key", help: ["u-priya"] });
  expect(answer && answerWords(answer, facts("u-asha"), NOW)).toBe("Stuck, Ben, 9 days ago");
  expect([answer && helpLine(answer, facts("u-asha")), answer && helpLine(answer, facts("u-ben")), answer && helpLine(answer, facts("u-priya"))]).toEqual(["Priya is helping", "Priya can help", "You are helping"]);
  expect(going(rows, "u-asha", task({ column: "todo" }))?.answer?.say).toBe("stuck");
  expect(goingOf(task({ column: "review" }), saidOf(rows), { ...facts("u-asha"), columns: cols }, NOW)?.answer).toBeUndefined();
  expect(going(rows, "u-asha", task({ assignee: "user:u-priya" as Task["assignee"] }))?.answer).toBeUndefined();
  expect(going([...rows, by("ben", fine)])?.answer).toMatchObject({ say: "ok" });
  expect(going([...rows, by("ben", "Ready for review. @{u-asha}")])?.answer).toBeUndefined();
  // Kept on this device with who helps and without the words.
  const kept = parseRows(JSON.parse(JSON.stringify(packRows(new Map([["t", { n: 2, said: saidOf(rows) }]]), new Set(["t"])))));
  expect(kept.t?.said.last).toMatchObject({ say: "stuck", help: ["u-priya"] });
  expect(JSON.stringify(kept)).not.toContain("no key");
});
