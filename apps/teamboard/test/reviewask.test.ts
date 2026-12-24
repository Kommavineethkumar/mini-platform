// Which column means review, and who is offered to be told.
import { describe, expect, it } from "vitest";
import type { FieldDef, Person, Task } from "../src/core";
import { reviewColumnOf, whoReviews } from "../src/reviewAsk";

const cols = (...names: string[]) => names.map((name) => ({ id: name.toLowerCase().replace(/ /g, "-"), name }));
const person = (id: string, name: string): Person => ({ id, name, email: `${id}@x.test`, role: "member" });
const people = [person("me", "Me"), person("ana", "Ana"), person("priya", "Priya"), person("cy", "Cy")];
const task = (o: Partial<Task> = {}) => ({ id: "t", fields: {}, assignedBy: null, createdBy: { id: "ana", name: "Ana" }, ...o }) as unknown as Task;
const reviewer = { id: "f1", name: "Reviewer", type: "person" } as FieldDef;
const rule = (reviewerId: string) => ({ reviewColumn: "check", doneColumn: "done", reviewerId, revision: "r" });

describe("the review column", () => {
  it("is the board's own rule, else the one called Review, never the last step", () => {
    expect(reviewColumnOf({ columns: cols("To do", "Check", "In review", "Done"), reviewWorkflow: rule("ana") }, "done")).toBe("check");
    expect(reviewColumnOf({ columns: cols("To do", "In review", "Done") }, "done")).toBe("in-review");
    expect(reviewColumnOf({ columns: cols("To do", "Reviewed", "Done") }, "done")).toBeUndefined();
    expect(reviewColumnOf({ columns: cols("To do", "Review") }, "review")).toBeUndefined();
    expect(reviewColumnOf(undefined, undefined)).toBeUndefined();
  });
});
describe("who hears that it is ready", () => {
  const who = (t: Task, board: Parameters<typeof whoReviews>[1]) => whoReviews(t, board, people, "me").tell.map((x) => x.id);
  it("is the task's reviewer, then the board's, then whoever assigned it", () => {
    const t = task({ fields: { f1: "priya" }, assignedBy: "user:ana" as Task["assignedBy"] });
    expect(who(t, { fields: [reviewer], reviewWorkflow: rule("cy") })).toEqual(["priya"]);
    expect(who({ ...t, fields: {} }, { fields: [reviewer], reviewWorkflow: rule("cy") })).toEqual(["cy"]);
    expect(who({ ...t, fields: {} }, { fields: [reviewer] })).toEqual(["ana"]);
  });
  it("is never the reader, a bot or somebody who left: then the person picks from the others", () => {
    const t = task({ fields: { f1: "left" }, assignedBy: "bot:ana/b" as Task["assignedBy"] });
    const ask = whoReviews(t, { fields: [reviewer], reviewWorkflow: rule("me") }, people, "me");
    expect(ask.tell).toEqual([]);
    expect(ask.choices.map((c) => c.name)).toEqual(["Ana", "Cy", "Priya"]);
    expect(whoReviews(t, {}, people, "")).toEqual({ tell: [], choices: [] });
    expect(whoReviews(t, {}, [people[0] as Person], "me").choices).toEqual([]);
  });
});
