// What an app made in Builder says of its shared records, and what one of them holds, read as somebody else's words.
import { describe, expect, it } from "vitest";
import type { CoreEntry } from "./coreRooms";
import { alongside, checkedFields, declaredKinds, movedOn, readSharing, rememberedKey, settled, toRecord, type Declared } from "./appRecordsModel";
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
  expect(readSharing([entry({ on: true }, "sharing"), entry({ name: " Asha " }, "p-1"), entry({ name: "" }, "p-2"), entry("x", "p-3")])).toEqual({ on: true, people: ["Asha"], who: [{ id: "1", name: "Asha" }] });
  expect(readSharing([entry({ on: false }, "sharing")]).on).toBe(false);
  expect(readSharing([entry({ on: "yes" }, "sharing")]).on).toBe(false);
  expect(readSharing([]).on).toBe(false);
});

describe("a record", () => {
  it("carries the fields a list shows, and the first choice where the app added the field later", () => {
    expect(toRecord(kind, entry({ name: "Printer", takenBy: "", due: null, photo: { name: "a.png" }, secret: "x", urgent: true }))).toEqual({ id: "r1", fields: { name: "Printer", status: "New", takenBy: "", urgent: true } });
  });
  it("shows a record of another app by its name, and leaves choosing another to the app", () => {
    const actions = made(), says = (actions[0] as { output: Record<string, unknown> }).output;
    says["x-record"] = { ...(says["x-record"] as object), elsewhere: ["takenBy"] };
    const k = declaredKinds("local.repairs", "Repair desk", actions)[0]?.kind as AppRecordKind;
    expect(k.fields.find((f) => f.name === "takenBy")).toEqual({ name: "takenBy", words: "taken by", type: "text", fixed: true });
    expect(toRecord(k, entry({ name: "Printer", takenBy: { ref: "local.clients/clients/c1", name: "Acme" } }))?.fields.takenBy).toBe("Acme");
    expect(toRecord(k, entry({ name: "Printer", takenBy: { ref: "local.clients/clients/c1" } }))?.fields.takenBy).toBe("");
    expect(checkedFields(k, { takenBy: "Bolt" })).toEqual({ ok: false, says: "Change the taken by in Repair desk." });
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

describe("a field with another name than before", () => {
  const said = { table: "repairs", one: "repair", many: "repairs", title: "name", fields: { name: "text", status: "choice", takenBy: "text", cost: "number" } };
  const d = declaredKinds("local.repairs", "Repair desk", made({ "x-record": { ...said, moved: { takenBy: ["owner", "who"], cost: [], "no field": ["x"], status: ["__proto__"] } } }))[0] as Declared;
  const shows = (value: unknown) => toRecord(d.kind, settled(entry(value), d))?.fields.takenBy;
  /** As the list changes a record: what the app keeps then. */
  const change = (value: Record<string, unknown>, takenBy: string) => ({ ...(settled(entry(value), d).value as object), takenBy, ...alongside({ takenBy }, d.moved) });

  it("shows what was put in under the names it had", () => {
    expect(shows({ name: "Printer", owner: "Asha" })).toBe("Asha");
    expect(shows({ name: "Printer", who: "Omar" })).toBe("Omar");
    expect(shows({ name: "Printer", owner: "Asha", takenBy: "" })).toBe("Asha");
    expect(shows({ name: "Printer", owner: "Asha", takenBy: "Ravi" })).toBe("Ravi");
    expect(shows({ name: "Printer" })).toBeUndefined();
  });
  it("changes it for every version of the app, and lets the later change stand, whichever version made it", () => {
    const now = change({ name: "Printer", owner: "Asha", who: "Omar" }, "Mina");
    expect(now).toMatchObject({ takenBy: "Mina", owner: "Mina", who: "Mina" });
    expect(shows(now)).toBe("Mina");
    expect(shows({ ...now, owner: "Ravi" })).toBe("Ravi");
    expect(shows(change({ ...now, owner: "Ravi" }, "Lee"))).toBe("Lee");
    expect(shows(change(now, ""))).toBe("");
    // Another field changed: nothing is said about this one.
    expect(alongside({ status: "Done" }, { takenBy: ["owner"] })).toEqual({});
  });
  it("leaves one that was of another kind to the app", () => {
    expect(d.kind.fields.find((f) => f.name === "cost")).toMatchObject({ type: "other", fixed: true });
    expect(toRecord(d.kind, settled(entry({ name: "Printer", price: "12 kg" }), d))?.fields).not.toHaveProperty("cost");
    expect(d.moved).toEqual({ takenBy: ["owner", "who"], cost: [], status: [] });
  });
});
