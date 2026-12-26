import { describe, expect, it } from "vitest";
import { drawn, withEdit, type Description } from "../src";

const HAD: Description = { goal: "Orders are in ClickHouse", picture: { parts: [{ id: "pg", kind: "store", title: "Postgres" }] }, steps: [{ id: "s1", title: "Copy one day", state: "todo" }, { id: "s2", title: "Copy the rest", state: "todo" }] };
const BY = { by: { name: "Asha" } };

describe("a description between drawings", () => {
  it("takes a person's change to a step, and a step they took away, when it holds the steps", () => {
    expect(withEdit("T", HAD, { ...BY, kind: "change", step: "s1", after: "Copy one hour\n[Not started]" })?.next.steps?.[0]).toMatchObject({ title: "Copy one hour", state: "todo", why: "Asha changed this" });
    expect(withEdit("T", HAD, { ...BY, kind: "remove", step: "s1" })?.next.steps?.map((s) => s.id)).toEqual(["s2"]);
    expect(withEdit("T", HAD, { ...BY, kind: "change", step: "s1", after: "x".repeat(60) })?.wrong.length).toBeGreaterThan(0);
    expect(withEdit("T", HAD, { ...BY, kind: "add", after: "A note" })).toBeUndefined();
  });
  it("marks the cards a change touches, and leaves the marks of the others", () => {
    const one = drawn("T", undefined, HAD, { run: "r1", now: 1 }) as { next: Description };
    const two = drawn("T", one.next, { picture: { parts: [{ id: "ch", kind: "store", title: "ClickHouse" }] } }, { run: "r2", now: 2 }) as { next: Description };
    expect(two.next.picture.parts.map((p) => p.made?.run)).toEqual(["r1", "r2"]);
    expect(drawn("T", one.next, { picture: { parts: [{ id: "x", kind: "nope", title: "X" }] } }, { run: "r3", now: 3 })).toHaveProperty("wrong");
  });
});
