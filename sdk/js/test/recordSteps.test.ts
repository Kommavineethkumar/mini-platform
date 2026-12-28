// What has to be done before a record of a made app is finished (sdk/types/recordSteps.ts), and what becomes of it where two people meet.
import { describe, expect, it } from "vitest";
import { readSteps, STEP_KEY, stepPlanOf, stepRules, stepsTold } from "@mini/types/recordSteps";
import { madeTables } from "../src/madeRecords";
import { asksOf, takeApart } from "../src/teamJoin";

const status = { name: "status", type: "choice", options: ["Planned", "Doing", "Done", "Cancelled"] };
const P = `${STEP_KEY}photos`, C = `${STEP_KEY}client`;
const by = (name: string, at = 1) => ({ t: "Photos taken", by: name, at });

describe("the steps of a table", () => {
  it("are read from a list or from names with their words, and what is none is passed over", () => {
    expect(readSteps(["Photos taken", "  Client\n told ", "", 4, "photos taken"])).toEqual([{ id: "photos-taken", text: "Photos taken" }, { id: "client-told", text: "Client told" }]);
    expect(readSteps({ photos: "Photos taken", none: null })).toEqual([{ id: "photos", text: "Photos taken" }]);
    expect(readSteps(["写真を撮る"])).toEqual([{ id: "写真を撮る", text: "写真を撮る" }]);
    expect([readSteps(null), readSteps("Photos"), readSteps(Array.from({ length: 30 }, (_, i) => `Step ${i}`)).length]).toEqual([[], [], 20]);
  });
  it("need a way to say that one is finished, which is not how a new one starts", () => {
    expect(stepPlanOf([status])).toEqual({ list: [], status: "status", done: ["Done"] });
    expect(stepPlanOf([{ name: "done", type: "yesno" }])?.done).toEqual([true]);
    expect(stepPlanOf([{ name: "name", type: "text" }])).toBeNull();
    expect(stepPlanOf([{ ...status, options: ["Done", "Open"] }])).toBeNull();
  });
  it("stand in the way of the finish alone", () => {
    const plan = stepPlanOf([status], readSteps({ photos: "Photos taken" })), rules = stepRules(() => plan, STEP_KEY);
    expect(rules.left("jobs", { status: "Doing" }, { status: "Done" })).toEqual(["Photos taken"]);
    expect(rules.left("jobs", { status: "Doing" }, { status: "Cancelled" })).toEqual([]);
    expect(rules.left("jobs", { status: "Done" }, { status: "Done", what: "x" })).toEqual([]);
    expect(rules.left("jobs", null, { status: "Done" })).toEqual(["Photos taken"]);
    expect(rules.left("jobs", { status: "Doing", [P]: by("Asha") }, { status: "Done", [P]: by("Asha") })).toEqual([]);
    expect(rules.why("job", ["A", "B", "C", "D", "E", "F", "G"])).toBe("Still to do before this job is finished: A, B, C, D, E, and 2 more.");
  });
  it("are read by Mini's window from what the app says of itself, as plain short lines", () => {
    const [t] = madeTables([{ id: "local.jobs.jobs.list.v1", appId: "local.jobs", appName: "Jobs", sideEffect: "none", input: {}, output: { "x-record": { one: "Job", many: "Jobs", title: "what", fields: { what: "text", status: "choice" }, steps: { photos: "Photos\u202e taken", bad: 3 } }, properties: { items: { items: { properties: { createdAt: { type: "integer" }, updatedAt: { type: "integer" } } } } } } }]);
    expect(t?.steps).toEqual([{ id: "photos", text: "Photos taken" }]);
  });
});

describe("two people at once", () => {
  it("who both did the same step are asked nothing, and whoever was first did it", () => {
    const from = { what: "Boiler" };
    expect(takeApart(from, { ...from, [P]: by("Asha") }, { ...from, [P]: by("Ben", 2) })).toEqual({ fields: [] });
    const other = takeApart(from, { ...from, [P]: by("Asha"), [C]: { t: "Client told", by: "Asha", at: 1 } }, { ...from, [P]: by("Ben", 2) });
    expect(other.fields).toEqual([]);
    expect(other.send).toMatchObject({ [P]: { by: "Ben" }, [C]: { by: "Asha" } });
    expect(takeApart(from, { what: "Boiler A" }, { what: 7 as never }).fields).toEqual(["what"]);
  });
  it("are told of steps by that word, where one removed what the other ticked", () => {
    const clash = { table: "jobs", id: "a", op: "del" as const, mine: { what: "Boiler" }, fields: [], by: "u", name: "Ben", at: 1 };
    expect(asksOf(clash, { what: "Boiler", [P]: by("Ben"), [C]: by("Ben") }, "Ben")[0]?.changed).toEqual(["steps"]);
  });
});

describe("the history of a record", () => {
  it("says which steps were done, undone, added and removed", () => {
    const own = { t: "Keys returned", x: 1 as const };
    expect(stepsTold({}, { [P]: by("Asha") })).toEqual(["Ticked “Photos taken”"]);
    expect(stepsTold({ [P]: by("Asha") }, { [P]: { t: "Photos taken" } })).toEqual(["Took the tick off “Photos taken”"]);
    expect(stepsTold({}, { [P]: own })).toEqual(["Added the step “Keys returned”"]);
    expect(stepsTold({ [P]: own }, { [P]: null })).toEqual(["Removed the step “Keys returned”"]);
    expect(stepsTold({ what: "A", [P]: own }, { what: "B", [P]: own })).toEqual([]);
  });
});
