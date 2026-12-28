// What an app made in Builder says of its shared records, and what one of them holds, read as somebody else's words.
import { describe, expect, it } from "vitest";
import type { CoreEntry } from "./coreRooms";
import { checkedFields, declaredKinds, movedOn, readSharing, rememberedKey, toRecord } from "./appRecordsModel";
import { made } from "./appRecordsFixture";
import type { AppRecordKind } from "@mini/types/appRecords";

const kind = declaredKinds("local.repairs", "Repair desk", made())[0]?.kind as AppRecordKind;
const entry = (value: unknown, id = "r1"): CoreEntry => ({ id, value, seq: 1, by: "u", at: 1 });

describe("the kinds an app declares", () => {
  it("are its tables, with their fields in the app's own words, their choices, and what nobody sets by hand", () => {
    const [d] = declaredKinds("local.repairs", "Repair desk", made());
    expect(d).toEqual({ key: "k3y1", kind: { app: "local.repairs", appName: "Repair desk", table: "repairs", one: "repair", many: "repairs", title: "name", fields: [
      { name: "name", words: "what", type: "text", required: true }, { name: "status", words: "status", type: "choice", options: ["New", "Doing", "Done"] }, { name: "takenBy", words: "taken by", type: "text" },
      { name: "due", words: "due", type: "date" }, { name: "at", words: "at", type: "datetime" }, { name: "urgent", words: "urgent", type: "yesno" }, { name: "cost", words: "cost", type: "number" },
      { name: "code", words: "code", type: "text", fixed: true }, { name: "total", words: "total", type: "number", fixed: true }, { name: "photo", words: "photo", type: "other", fixed: true },
    ] } });
  });
  it("leave out a table with no way to change it for everyone, and one that does not say itself", () => {
    expect(declaredKinds("local.repairs", "Repair desk", made().filter((a) => !a.id.endsWith("change-shared.v1")))).toEqual([]);
    expect(declaredKinds("local.repairs", "Repair desk", made({ "x-record": { table: "../x", one: "a", many: "b", title: "name", fields: {} } }))).toEqual([]);
    expect(declaredKinds("local.repairs", "Repair desk", made({ "x-record": undefined }))).toEqual([]);
    expect(declaredKinds("../etc", "Repair desk", made())).toEqual([]);
    expect(declaredKinds("local.repairs", "Repair desk", null)).toEqual([]);
  });
  it("say no key when the app was built before, or says something else", () => {
    for (const key of [null, "", "K3Y1", "a/b", "a".repeat(17), 5]) expect(declaredKinds("local.repairs", "Repair desk", made({}, key)).map((d) => d.key)).toEqual([undefined]);
  });
});

it("finds the key in what the app's page remembers on this device", () => {
  expect(rememberedKey({ at: "collab/v1/t/workspace:w/k3y1.t-" }, ["team/v1/older/s"])).toBe("k3y1");
  expect(rememberedKey(null, ["team/v1/in-use", "team/v1/k3y1/workspace:w"])).toBe("k3y1");
  expect(rememberedKey({ at: "collab/../x" }, ["team/v1/in-use", "other"])).toBeUndefined();
});

it("reads whether the records are shared and who uses them", () => {
  expect(readSharing([entry({ on: true }, "sharing"), entry({ name: " Asha " }, "p-1"), entry({ name: "" }, "p-2"), entry("x", "p-3")])).toEqual({ on: true, people: ["Asha"] });
  expect(readSharing([entry({ on: false }, "sharing")]).on).toBe(false);
  expect(readSharing([entry({ on: "yes" }, "sharing")]).on).toBe(false);
  expect(readSharing([]).on).toBe(false);
});

describe("a record", () => {
  it("carries the fields a list shows, and the first choice where the app added the field later", () => {
    expect(toRecord(kind, entry({ name: "Printer", takenBy: "", due: null, photo: { name: "a.png" }, secret: "x", urgent: true }))).toEqual({ id: "r1", fields: { name: "Printer", status: "New", takenBy: "", urgent: true } });
  });
  it("is none for the app's examples, or for what is no record", () => {
    expect(toRecord(kind, entry({ name: "Example", demo: true }))).toBeNull();
    expect(toRecord(kind, entry("x"))).toBeNull();
    expect(toRecord(kind, entry({ name: "x" }, "__proto__"))).toBeNull();
  });
});

describe("a change", () => {
  const says = (fields: Record<string, string | number | boolean>) => { const r = checkedFields(kind, fields); return r.ok ? r.fields : r.says; };
  it("is kept as the app keeps it", () => {
    expect(says({ status: "Done", takenBy: " Asha ", due: "2026-12-31", at: "2026-12-31T09:30", urgent: false, cost: 5 })).toEqual({ status: "Done", takenBy: "Asha", due: "2026-12-31", at: "2026-12-31T09:30", urgent: false, cost: 5 });
    expect(says({ takenBy: "", due: "" })).toEqual({ takenBy: "", due: null });
  });
  it("is refused in words when the app could not keep it", () => {
    expect(says({ status: "Lost" })).toBe("Repair desk can't keep that as the status.");
    for (const due of ["2026-02-31", "tomorrow", 5]) expect(says({ due })).toBe("Repair desk can't keep that as the due.");
    for (const at of ["2026-12-31", "2026-12-31T25:00", "2026-12-31T09:30<"]) expect(says({ at })).toBe("Repair desk can't keep that as the at.");
    expect(says({ name: " " })).toBe("A repair needs a what.");
    expect(says({ status: "" })).toBe("A repair needs a status.");
    expect(says({ code: "7" })).toBe("Change the code in Repair desk.");
    expect(says({ total: 9 })).toBe("Change the total in Repair desk.");
    expect(says({ gone: "x" })).toBe("Repair desk does not keep that any more. Open the repair there.");
  });
  it("knows when the record is not what the person saw", () => {
    const now = entry({ name: "Printer", status: "Doing", due: null });
    expect(movedOn(kind, now, { status: "New" })?.name).toBe("status");
    expect(movedOn(kind, now, { status: "Doing", due: "" })).toBeUndefined();
    expect(movedOn(kind, now, undefined)).toBeUndefined();
  });
});
