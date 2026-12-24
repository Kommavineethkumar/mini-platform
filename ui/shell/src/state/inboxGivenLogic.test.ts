import { expect, it } from "vitest";
import { movedBody, stuckBody, trackBody } from "@mini/briefs/handover";
import { ASK_AGAIN_MS, givenNote, givenOrder, givenTitle, givenView, lookedAt, parseGiven, type GivenTask } from "./inboxGivenLogic";

const NOW = new Date(2026, 11, 23, 10, 30).getTime(), H = 3_600_000, ME = "u1"; // a Wednesday
const c = (id: string, author: string, body: string, createdAt: number, from: string | null = null) => ({ id, author: { id: `acct/${author}`, name: author }, body, createdAt, from });
const raw = (id: string, at: number | null, said: unknown[] = [], due: string | null = null) =>
  ({ id: `acct/${id}`, title: `Task ${id}`, workspaceId: "w1", projectId: null, due, assignee: "user:u2", holder: { id: "acct/u2", name: "Ben Osei" }, given: { at, said } });
const tasks = (...rows: unknown[]): GivenTask[] => parseGiven({ tasks: rows }, "acct", "o1", "Acme");
const status = (said: unknown[], due: string | null = null) => { const v = givenView(null, tasks(raw("t1", NOW - 50 * H, said, due))[0], ME, NOW); return [v.status, v.canAsk]; };

it("reads what the Portal answers and leaves out what is not whole", () => {
  expect(parseGiven(undefined, "a", "o", "O")).toEqual([]);
  expect(tasks(null, {}, { ...raw("x", 1), holder: null }, { ...raw("y", 1), assignee: null })).toEqual([]);
  const [t] = tasks(raw("t1", 5, [c("c1", "u2", "Hello", 6), { body: "no id" }], "soon"));
  expect([t.item.note.taskId, t.item.note.id, t.who, t.due, t.said.map((x) => x.author.id)]).toEqual(["t1", "given:t1", { id: "u2", name: "Ben Osei" }, null, ["u2"]]);
});

it("says whose turn it is, from the newest word between the two", () => {
  expect(status([])).toEqual(["Given to Ben Osei 2 days ago, no answer yet", true]);
  expect(status([c("1", ME, "Handed over to @{u2}.\nWhat is next: Send it", NOW - 49 * H)])).toEqual(["Given to Ben Osei 2 days ago, no answer yet", true]);
  const has = c("2", "u2", "I have this. @{u1}", NOW - 26 * H);
  expect(status([has])).toEqual(["Ben Osei said they have this yesterday", true]);
  expect(status([has, c("3", "u2", "Half way", NOW - 2 * H)])).toEqual(["Ben Osei wrote 2 h ago", true]);
  // Neither a bot of theirs, nor somebody else, nor a word to somebody else is an answer.
  expect(status([has, c("3", "u2", "Report", NOW - H, "bot:u2/b"), c("4", "u3", "Hm", NOW - H), c("5", ME, "@{u3} see this", NOW - H)])[0]).toBe("Ben Osei said they have this yesterday");
  expect(givenView(null, tasks(raw("t1", null))[0], ME, NOW).status).toBe("With Ben Osei");
});
it("says how it goes in the words they picked, until somebody writes again", () => {
  const has = c("1", "u2", "I have this. @{u1}", NOW - 26 * H), how = (body: string, ...more: unknown[]) => status([has, c("2", "u2", body, NOW - 2 * H), ...more]);
  expect(how(trackBody("user:u1", "Doing"))).toEqual(["Ben Osei said it is on track 2 h ago", false]);
  expect(how(stuckBody("user:u1", "The ladder is broken, ask @{u1}", "Doing"))).toEqual(["Ben Osei said they are stuck 2 h ago: The ladder is broken, ask @you", false]);
  expect(how(movedBody("user:u1", "2026-12-23", "2026-12-29", "Doing"))).toEqual(["Ben Osei gave it a new date 2 h ago", false]);
  expect(status([c("2", "u2", trackBody("user:u1"), NOW - ASK_AGAIN_MS)])).toEqual(["Ben Osei said it is on track yesterday", true]); // a day later they can be asked again
  expect(how(stuckBody("user:u1", "x".repeat(200), "Doing"))[0]).toBe(`Ben Osei said they are stuck 2 h ago: ${"x".repeat(119)}…`);
  expect(how(trackBody("user:u1", "Doing"), c("3", ME, "@{user:u2} Great", NOW - H))).toEqual(["You wrote to Ben Osei 1 h ago", false]);
  expect(how(trackBody("user:u1", "Doing"), c("3", "u2", "Sent the draft", NOW - H))[0]).toBe("Ben Osei wrote 1 h ago");
});
it("lets somebody be asked once a day, and again as soon as they answered", () => {
  const ask = (at: number) => c("9", ME, "@{user:u2} How is this going?", at);
  expect(status([ask(NOW - 2 * H)])).toEqual(["You wrote to Ben Osei 2 h ago", false]);
  expect(status([ask(NOW - ASK_AGAIN_MS)])).toEqual(["You wrote to Ben Osei yesterday", true]);
  expect(status([ask(NOW - 2 * H), c("10", "u2", "@{u1} tomorrow", NOW - H)])).toEqual(["Ben Osei wrote 1 h ago", true]);
});

it("does not offer to ask somebody who says it is finished or ready for a look", () => {
  expect(status([c("2", "u2", "Finished. @{u1}\nSent to print", NOW - H)])).toEqual(["Ben Osei finished this 1 h ago", false]);
  expect(status([c("2", "u2", "Ready for review. @{u1}", NOW - H)])).toEqual(["Ben Osei asked for a look 1 h ago", false]);
});

it("says the date in words and puts what is past it first, then what waits longest", () => {
  const list = tasks(raw("new", NOW - H), raw("old", NOW - 90 * H), raw("late", NOW - 2 * H, [], "2026-12-22"), raw("later", NOW - 3 * H, [], "2026-12-20"), raw("today", NOW - 4 * H, [], "2026-12-23"));
  const rows = givenOrder(list, NOW).map((t) => givenView(null, t, ME, NOW));
  expect(rows.map((r) => r.title.slice(5))).toEqual(["later", "late", "old", "today", "new"]);
  expect([rows[1].status, rows[1].late, rows[3].late]).toEqual(["Given to Ben Osei 2 h ago, no answer yet\u00a0· due yesterday", true, false]);
  expect([givenTitle(rows), givenTitle(rows.slice(1)), givenTitle(rows.slice(2))]).toEqual(["Waiting on others · 5, 2 past their date", "Waiting on others · 4, 1 past its date", "Waiting on others · 3"]);
});

it("says that a look was asked for, and lets somebody be asked again a day later", () => {
  const looks = (said: unknown[], at: number, others: unknown[] = []) => parseGiven({ tasks: others, looks: [{ ...raw("t1", at, said), assignee: null }] }, "acct", "o1", "Acme");
  const says = (said: unknown[], at: number) => { const v = givenView(null, looks(said, at)[0], ME, NOW); return [v.status, v.canAsk]; };
  const ask = (at: number) => c("1", ME, "Ready for review. @{u2}\nThe second page", at);
  expect(says([ask(NOW - 2 * H)], NOW - 2 * H)).toEqual(["You asked Ben Osei for a look 2 h ago", false]);
  expect(says([ask(NOW - 50 * H)], NOW - 50 * H)).toEqual(["You asked Ben Osei for a look 2 days ago", true]);
  expect(says([ask(NOW - 50 * H), c("2", ME, "@{u2} Could you take a look?", NOW - 3 * H)], NOW - 50 * H)).toEqual(["You wrote to Ben Osei 3 h ago", false]);
  expect(says([ask(NOW - 3 * H), c("2", "u2", "@{u1} which page?", NOW - H)], NOW - 3 * H)).toEqual(["Ben Osei wrote 1 h ago", true]);
  // One row for a task they have and were asked to look at; another task of theirs keeps its own.
  const both = looks([], NOW - H, [raw("t1", NOW - 9 * H), raw("t2", NOW - 9 * H)]);
  expect(both.map((t) => [t.item.note.id, t.item.note.assignee, !!t.look])).toEqual([["given:t2", "user:u2", false], ["look:t1:u2", "user:u2", true]]);
  expect([lookedAt(both[1].said, "u2", 0), lookedAt(looks([c("3", "u2", "Looks good. @{u1}", 9)], 5)[0].said, "u2", 5), lookedAt(looks([c("3", "u2", "Sent back. @{u1}\nThe date", 9)], 5)[0].said, "u2", 10)]).toEqual([false, true, false]);
});

it("says what is in the list and when a row leaves", () => {
  expect([givenNote(1, 0), givenNote(0, 1), givenNote(0, 0, 1)]).toEqual(["Tasks you gave a teammate. They leave when they are done.", "Questions you asked. They leave when you close them.", "Looks you asked for. They leave when they are done or answered."]);
  expect(givenNote(1, 1)).toBe("Tasks you gave a teammate and questions you asked. They leave when they are done or closed.");
  expect(givenNote(1, 1, 1)).toBe("Tasks you gave a teammate, looks you asked for and questions you asked. They leave when they are done, answered or closed.");
});
