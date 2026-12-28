// What a pin shows, from the records alone (projectPinsModel.ts).
import { describe, expect, it } from "vitest";
import type { AppRecordKind } from "@mini/types/appRecords";
import { pinId, pinLabel, pinNow, pinOffers, pinSays, pinValue, readPin, type PinRecord } from "./projectPinsModel";

const field = (name: string, type: string, more: object = {}) => ({ name, type, words: name.toLowerCase(), ...more });
const kind = (fields: object[], over: Partial<AppRecordKind> = {}) => ({ app: "local.desk", appName: "Desk", table: "visits", one: "visit", many: "visits", title: "who", fields: [field("who", "text"), ...fields], ...over }) as unknown as AppRecordKind;
const VISITS = kind([field("status", "choice", { options: ["Planned", "Here", "Done"] }), field("startsAt", "datetime"), field("dueBy", "date", { words: "due by" }), field("guests", "number")]);
const NOW = new Date(2027, 0, 14, 10, 30);
const rec = (id: string, fields: Record<string, unknown>, at = 1) => ({ id, fields, at }) as unknown as PinRecord;
const what = (show: string, more: object = {}) => ({ app: "local.desk", table: "visits", show, ...more }) as never;
const says = (show: string, records: PinRecord[], k = VISITS, more: object = {}) => pinSays(what(show, more), k, records, NOW);

describe("offers", () => {
  it("are the lists an app can fill and the numbers it can count, in its own words", () => {
    expect(pinOffers(VISITS).map((o) => o.label)).toEqual(["Open visits", "Upcoming visits", "Visits by status", "Newest visits", "Open visits", "All visits", "Visits: Planned", "Visits: Here", "Visits: Done", "Total guests"]);
    // Nothing that says when something is done, no dates, no numbers: the newest, and how many.
    expect(pinOffers(kind([field("notes", "text")])).map((o) => o.label)).toEqual(["Newest visits", "All visits"]);
  });
  it("leave out what is about a person's pay, health or how to reach them", () => {
    const said = pinOffers(kind([field("dateOfBirth", "date", { words: "birth date" }), field("salary", "number"), field("bankAccount", "number", { words: "bank account" }), field("allergies", "choice", { options: ["Nuts", "None"] })])).map((o) => `${o.field ?? ""} ${o.label}`).join();
    expect(said).not.toMatch(/birth|salary|bank|allerg|upcoming/i);
  });
  it("say total once", () => { expect(pinLabel({ show: "sum", field: "total" }, kind([field("total", "number", { words: "total cost" })]))).toBe("Total cost"); });
});

describe("a list", () => {
  it("puts late ones first, then by date, then the newest, and leaves out what is done", () => {
    const r = says("open", [rec("a", { who: "A", status: "Planned" }, 1), rec("b", { who: "B", status: "Planned" }, 2), rec("c", { who: "C", startsAt: "2027-01-20T09:00" }), rec("d", { who: "D", dueBy: "2027-01-13" }), rec("e", { who: "E", dueBy: "2027-01-02", status: "Done" }), rec("f", { who: "F", startsAt: "2027-01-14T11:00" })]);
    expect(r).toMatchObject({ value: 5, late: 1 });
    expect(r.rows?.map((x) => [x.title, x.when ?? "", x.late ?? false])).toEqual([["D", "2027-01-13", true], ["F", "2027-01-14T11:00", false], ["C", "2027-01-20T09:00", false], ["B", "", false], ["A", "", false]]);
  });
  it("calls only a deadline late: a start that went by just went by, and today is not over", () => {
    expect(says("open", [rec("a", { who: "A", startsAt: "2027-01-14T09:00" }), rec("b", { who: "B", dueBy: "2027-01-14" })]).late).toBeUndefined();
    expect(says("next", [rec("a", { who: "A", startsAt: "2027-01-14T09:00" }), rec("b", { who: "B", startsAt: "2027-01-14T10:30" })]).rows?.map((x) => x.id)).toEqual(["b"]);
  });
  it("shows five and says how many there are", () => { expect(says("new", Array.from({ length: 12 }, (_, i) => rec(`r${i}`, { who: `W${i}` }, i)))).toMatchObject({ value: 12, rows: [{ title: "W11" }, {}, {}, {}, { title: "W7" }] }); });
  it("gives a record without a name one", () => { expect(says("new", [rec("a", { who: "  " })]).rows?.[0]?.title).toBe("Visit without a name"); });
});

describe("numbers and stages", () => {
  const some = [rec("a", { who: "A", status: "Planned", guests: 0.1 }), rec("b", { who: "B", status: "Here", guests: 0.2 }), rec("c", { who: "C", status: "Done", guests: "x" }), rec("d", { who: "D", status: "Gone" })];
  it("add up", () => {
    expect(says("all", some).value).toBe(4);
    expect(says("left", some).value).toBe(3);
    expect(says("is", some, VISITS, { field: "status", choice: "Here" }).value).toBe(1);
    expect(says("sum", some, VISITS, { field: "guests" }).value).toBe(0.3);
    expect(says("by", some, VISITS, { field: "status" }).stages).toEqual([{ name: "Planned", count: 1 }, { name: "Here", count: 1 }, { name: "Done", count: 1 }]);
  });
});

describe("how it is kept", () => {
  it("reads back what was written, for its own project, under its own id", () => {
    const w = { app: "local.desk", table: "visits", show: "is", field: "status", choice: "Here" } as const, value = pinValue("acc/p1", w), e = { id: pinId("acc/p1", w), value, seq: 1, by: "u", at: 1 } as never;
    expect(value).toEqual({ v: 1, project: "p1", table: "visits", show: "is", field: "status", choice: "Here" });
    expect(readPin("local.desk", "p1", e)).toEqual(w);
    expect(readPin("local.desk", "p2", e)).toBeNull();
    expect(readPin("local.desk", "p1", { ...(e as object), id: "pin~other" } as never)).toBeNull();
  });
  it("follows a field the app has renamed, and is gone with one it dropped", () => {
    const w = { app: "local.desk", table: "visits", show: "sum", field: "people" } as const;
    expect(pinNow(w, { kind: VISITS, moved: { guests: ["people"] } } as never)).toEqual({ ...w, field: "guests" });
    expect(pinNow(w, { kind: VISITS } as never)).toBeNull();
  });
});
