import { describe, expect, it } from "vitest";
import { lately, latelyTitle } from "../src/lately";
import { doneId, factsId, type FactsValue, readShared, type SharedEntry } from "../src/shared";

const TODAY = "2026-12-24";
const chore = (id: string, name: string, more: Partial<FactsValue> = {}): SharedEntry => ({ id: factsId(id), value: { v: 1, name, every: 1, unit: "week", log: [], ...more }, by: "asha", at: 0 });
const did = (id: string, who: string, day: string): SharedEntry => ({ id: doneId(id, day, who), value: { name: who }, by: who, at: 0 });
const read = (...e: SharedEntry[]) => lately(readShared(e, "ben", TODAY), TODAY).map((d) => [d.day, ...d.done.map((x) => `${x.chore.row.name}: ${x.done.by?.name}`)]);

describe("what got done lately", () => {
  it("is told day by day, the newest first, with everyone who did it", () => {
    expect(read(chore("bins1", "Take out the bins"), chore("sink1", "Clean the sink"), did("bins1", "asha", TODAY), did("bins1", "ben", TODAY), did("sink1", "cara", TODAY), did("sink1", "ben", "2026-12-20")))
      .toEqual([[TODAY, "Clean the sink: cara", "Take out the bins: asha", "Take out the bins: ben"], ["2026-12-20", "Clean the sink: ben"]]);
  });
  it("goes back two weeks, takes a teammate's tomorrow as today, and leaves out days nobody is named for", () => {
    expect(read(chore("bins1", "Bins", { log: ["2026-12-22"] }), did("bins1", "asha", "2026-12-25"), did("bins1", "asha", "2026-12-11"), did("bins1", "asha", "2026-12-10"))).toEqual([[TODAY, "Bins: asha"], ["2026-12-11", "Bins: asha"]]);
  });
  it("leaves out a chore that was taken off the list", () => expect(read(chore("bins1", "Bins", { gone: "2026-12-23" }), did("bins1", "asha", TODAY))).toEqual([]));
  it("names the days as people do", () => expect([TODAY, "2026-12-23", "2026-12-20", "2026-12-15"].map((d) => latelyTitle(d, TODAY))).toEqual(["Today", "Yesterday", "Sunday", "Tuesday, 9 days ago"]));
});
