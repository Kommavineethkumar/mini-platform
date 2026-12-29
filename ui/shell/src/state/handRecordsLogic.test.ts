// Records of the team's own apps that are with somebody, as rules: which fields say who has the work, whose a name is, and what a record
// says once somebody else has it.
import { describe, expect, it } from "vitest";
import type { AppField, AppRecordKind } from "@mini/types/appRecords";
import { canTakeOn, heldIn, holderFields, isOver, namesThem, swapped, type TableOf } from "./handRecordsLogic";

const f = (name: string, o: Partial<AppField> = {}): AppField => ({ name, words: name, type: "text", ...o });
const kind = (fields: AppField[]): AppRecordKind => ({ app: "local.x", appName: "Orders", table: "orders", one: "order", many: "orders", title: "name", fields: [f("name"), ...fields] });
const STATUS = f("status", { type: "choice", options: ["New", "Doing", "Done"] });
const of = (fields: AppField[], roles: TableOf["roles"] = null): TableOf => ({ kind: kind(fields), key: "k3y1", roles });
const entry = (id: string, value: unknown, by = "v") => ({ id, value, seq: 1, by, at: 1 });
const isCal = namesThem(["Cal Diaz"], ["Ben Ode", "Asha"]);

describe("the fields that say who has the work", () => {
  const names = (fields: AppField[]) => holderFields(kind(fields)).map((x) => x.name);
  it("are the ones for an owner or whoever does it, not what somebody did or where a person is what it is about", () => {
    expect(names(["owner", "assignedTo", "reviewer", "takenBy", "teamLead", "inCharge", "with", "handled_by"].map((n) => f(n)))).toHaveLength(8);
    expect(names(["addedBy", "answeredBy", "doneBy", "approvedBy", "author", "customer", "requester", "previousOwner", "lastDriver", "agreedWith", "city"].map((n) => f(n)))).toEqual([]);
    expect(names([f("owner", { fixed: true }), f("lead", { type: "number" }), f("host", { type: "long" })])).toEqual([]);
    expect(holderFields({ ...kind([]), title: "owner", fields: [f("owner")] })).toEqual([]);
  });
  it("are also who and person, but only where something waits for them", () => {
    expect(names([f("who"), f("person")])).toEqual([]);
    expect(names([f("who"), STATUS])).toEqual(["who"]);
    expect(names([f("person"), f("done", { type: "yesno" })])).toEqual(["person"]);
    expect([names([f("who"), f("dueDate", { type: "date" })]), names([f("who"), f("at", { type: "datetime" })]), names([f("who"), f("dueBack", { type: "date" })])]).toEqual([["who"], ["who"], []]);
    // Somebody asked for it: "who" may be whom it is for.
    expect(names([f("who"), f("askedBy"), STATUS])).toEqual([]);
  });
  it("say nothing of what has been", () => {
    const at = kind([f("who"), f("at", { type: "datetime" })]), now = Date.parse("2027-01-05T10:00");
    expect([isOver(at, { at: "2027-01-05T09:00" }, now), isOver(at, { at: "2027-01-05T11:00" }, now), isOver(at, {}, now)]).toEqual([true, false, false]);
  });
  it("say nothing of a record that is finished", () => {
    expect([isOver(kind([STATUS]), { status: "Done" }), isOver(kind([STATUS]), { status: "New" }), isOver(kind([STATUS]), {})]).toEqual([true, false, false]);
    expect([isOver(kind([f("done", { type: "yesno" })]), { done: true }), isOver(kind([]), { done: true })]).toEqual([true, false]);
  });
});

describe("whose a name is", () => {
  it("is theirs in any case and spacing, and by the first name when nobody else has it", () => {
    expect([isCal("Cal Diaz"), isCal(" cal  DIAZ "), isCal("Cal"), isCal("Calvin"), isCal("Ben Ode"), isCal("")]).toEqual([true, true, true, false, false, false]);
    expect(namesThem(["Cal Diaz"], ["Cal Moss"])("Cal")).toBe(false);
    expect(namesThem(["Cal Diaz"], ["Cal"])("Cal")).toBe(false);
  });
  it("is nobody's when somebody else is called the same", () => {
    const same = namesThem(["Cal Diaz", "C. Diaz"], ["cal diaz"]);
    expect([same("Cal Diaz"), same("C. Diaz")]).toEqual([false, false]);
    expect(namesThem([], [])("x")).toBe(false);
  });
  it("gives way to the new one, and leaves the others who are named", () => {
    expect(swapped("Cal", isCal, "Ben Ode")).toBe("Ben Ode");
    expect(swapped("Asha, Cal Diaz; Vi", isCal, "Ben Ode")).toBe("Asha, Ben Ode; Vi");
    expect(swapped("Cal Diaz and Asha", isCal, "Ben Ode")).toBe("Ben Ode and Asha");
    // Named already: once is enough.
    expect(swapped("Ben Ode, Cal, Asha", isCal, "Ben Ode")).toBe("Ben Ode, Asha");
    expect(swapped("Cal, Cal Diaz", isCal, "Ben Ode")).toBe("Ben Ode");
    expect(swapped(["Asha", "Cal"], isCal, "Ben Ode")).toEqual(["Asha", "Ben Ode"]);
    expect([swapped("Ask Cal Diaz about it", isCal, "Ben Ode"), swapped("", isCal, "B"), swapped(undefined, isCal, "B"), swapped([1, "Cal"], isCal, "B"), swapped({ name: "Cal" }, isCal, "B")]).toEqual([null, null, null, null, null]);
  });
});

describe("what is with somebody", () => {
  const t = of([f("owner"), f("reviewer"), STATUS]);
  const rows = [
    entry("a", { name: "Order 10", owner: "Cal Diaz", reviewer: "Cal" }), entry("b", { name: "Order 9", owner: "Ben Ode", reviewer: "cal diaz", status: "Doing" }),
    entry("done", { name: "Old", owner: "Cal Diaz", status: "Done" }), entry("demo", { name: "Example", owner: "Cal Diaz", demo: true }), entry("bens", { name: "Bens", owner: "Ben Ode" }), entry("odd", null), entry("no", { owner: "Cal" }),
  ];
  it("is open records that name them, with the fields that do", () => {
    expect(heldIn({ of: t, entries: rows }, isCal, "me").map((r) => [r.id, r.title, r.fields])).toEqual([["b", "Order 9", ["reviewer"]], ["a", "Order 10", ["owner", "reviewer"]], ["no", "Order without a name", ["owner"]]]);
  });
  it("is only what the person who looks may change", () => {
    const can = (level: "none" | "view" | "add" | "edit" | "manage") => heldIn({ of: t, entries: [entry("mine", { name: "Mine", owner: "Cal", addedById: "me" }), entry("not", { name: "Not", owner: "Cal", addedById: "v" })], can: level }, isCal, "me").map((r) => r.id);
    expect([can("none"), can("view"), can("add"), can("edit"), can("manage")]).toEqual([[], [], ["mine"], ["mine", "not"], ["mine", "not"]]);
  });
  it("reads a field that had another name before", () => {
    const moved = { ...of([f("owner")]), moved: { owner: ["holder"] } };
    expect(heldIn({ of: moved, entries: [entry("a", { name: "A", holder: "Cal" }), entry("b", { name: "B", holder: "Cal", "~:old": { at: 1, by: "" } })] }, isCal, "me").map((r) => r.id)).toEqual(["a"]);
  });
  it("can go to whoever may change records there", () => {
    const roles = { all: "view" as const, owner: { id: "o", name: "O" }, people: { ben: { can: "edit" as const, name: "Ben" }, vi: { can: "add" as const, name: "Vi" } } };
    expect([canTakeOn({ roles: null }, { id: "x" }), canTakeOn({ roles }, { id: "x" }), canTakeOn({ roles }, { id: "ben" }), canTakeOn({ roles }, { id: "vi" }), canTakeOn({ roles }, { id: "o" }), canTakeOn({ roles }, { id: "x", runs: true })]).toEqual([true, false, true, false, true, true]);
  });
});
