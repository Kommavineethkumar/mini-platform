// What came in with a board's request forms: what nobody has picked up, for how long, and what somebody has.
import { expect, it } from "vitest";
import type { Column, Task } from "../src/core";
import { requestOf, type StoredRequest } from "../src/forms";
import { cameIn, daysSince, waitWords, waitingWords, withWords } from "../src/incoming";

const HOUR = 3_600_000, DAY = 24 * HOUR, NOW = 100 * DAY;
const columns = [{ id: "todo", name: "To do" }, { id: "next", name: "Next" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] as Column[];
const task = (id: string, o: Partial<Task> = {}): Task => ({ id, title: `Task ${id}`, order: 1, column: "todo", assignee: null, assigneeLabel: null, labels: [], createdBy: { id: "ana", name: "Ana" }, ...o }) as Task;
const requests = (...r: [task: string, daysAgo: number, person?: string][]) =>
  new Map(r.map(([id, days, person = "ana"]) => [id, requestOf(id, person, { id: "form.design-1", name: "Design request" }, NOW - days * DAY) as StoredRequest]));
const ids = (l: readonly { task: Task }[]) => l.map((a) => a.task.id);
const read = (tasks: Task[], asked: ReturnType<typeof requests>) => cameIn({ tasks, requests: asked, columns, doneColumn: "done" });

it("puts what has waited longest first, and leaves out what is done or was not asked for with a form", () => {
  const came = read([task("a"), task("b"), task("c", { column: "done" }), task("d"), task("e", { column: "next" })], requests(["a", 1], ["b", 4], ["c", 9], ["e", 2]));
  expect(ids(came.waiting)).toEqual(["b", "e", "a"]);
  expect(came.taken).toEqual([]);
  expect(came.waiting[0]).toMatchObject({ form: "Design request", by: "Ana" });
});

it("counts a request as picked up once it names somebody, a bot included, or is begun", () => {
  const came = read([task("a", { assignee: "user:ben", assigneeLabel: "Ben" }), task("b", { assigneeLabel: "Claude" }), task("c", { column: "doing" }), task("d")], requests(["a", 1], ["b", 2], ["c", 3], ["d", 4]));
  expect(ids(came.waiting)).toEqual(["d"]);
  expect(ids(came.taken)).toEqual(["c", "b", "a"]);
  expect(came.taken.map((a) => withWords(a.task, "me"))).toEqual(["Begun, with nobody named", "With Claude", "With Ben"]);
  expect(withWords(task("x", { assignee: "user:me", assigneeLabel: "Me" }), "me")).toBe("With you");
});

it("does not count one that somebody else put in the asker's name", () => {
  expect(read([task("a")], requests(["a", 1, "ben"])).waiting).toEqual([]);
});

it("says how long in plain words, and never less than nothing", () => {
  const words = [0, HOUR - 1, HOUR, 5 * HOUR, DAY - 1, DAY, 3.9 * DAY].map((ago) => waitWords(NOW - ago, NOW));
  expect(words).toEqual(["less than an hour", "less than an hour", "1 hour", "5 hours", "23 hours", "1 day", "3 days"]);
  expect([waitWords(NOW + DAY, NOW), daysSince(NOW + DAY, NOW)]).toEqual(["less than an hour", 0]);
});

it("sums up what waits", () => {
  const { waiting } = read([task("a"), task("b")], requests(["a", 1], ["b", 4]));
  expect([waitingWords([], NOW), waitingWords(waiting.slice(1), NOW), waitingWords(waiting, NOW)]).toEqual([
    "Somebody has every request.", "1 request nobody has picked up. It has waited 1 day.", "2 requests nobody has picked up. The longest wait is 4 days."]);
});
