// One view over several apps: what is a view, which field says what, and how the records stand in it.
import { describe, expect, it } from "vitest";
import { badView, dayAfter, dayValue, dayWords, fieldsFor, fromKind, type FromApp, groupsOf, guess, isWork, itemKey, LOOK, type MadeKind, namesFor, newView, rolesOf, type Row, shownRows, statusChoices, suggestName, toRow } from "../src/appsModel";

const repairs: MadeKind = { app: "local.repairs", appName: "Repairs", table: "repairs", one: "repair", many: "repairs", title: "name", fields: [
  { name: "name", words: "name", type: "text", required: true }, { name: "status", words: "status", type: "choice", options: ["New", "In progress", "Fixed"] },
  { name: "room", words: "room", type: "choice", options: ["Kitchen", "Hall"] }, { name: "reportedBy", words: "reported by", type: "text" }, { name: "takenBy", words: "taken by", type: "text" },
  { name: "madeOn", words: "made on", type: "date" }, { name: "due", words: "due", type: "date" }, { name: "cost", words: "cost", type: "number" }] };
const tools: MadeKind = { app: "local.tools", appName: "Tool library", table: "loans", one: "loan", many: "loans", title: "tool", fields: [
  { name: "tool", words: "tool", type: "text" }, { name: "returned", words: "returned", type: "yesno" }, { name: "who", words: "who", type: "text" }, { name: "back", words: "back until", type: "datetime" }] };
const plain: MadeKind = { app: "local.links", appName: "Links", table: "links", one: "link", many: "links", title: "name", fields: [{ name: "name", words: "name", type: "text" }] };
const row = (k: MadeKind, id: string, fields: Record<string, string | boolean | number>, from: FromApp = fromKind(k)): Row => toRow(k, rolesOf(from, k), { id, fields });
const by = { id: "u1", name: "Asha" }, DAY = "2026-12-28";

describe("what is kept", () => {
  it("is a name, who made it, and which records: anything else in the room is no view", () => {
    const v = newView("  Our   work ", [fromKind(repairs), fromKind(tools)], by, 5), { id, ...value } = v;
    expect(value).toEqual({ name: "Our work", by, at: 5, from: [{ app: "local.repairs", table: "repairs", appName: "Repairs", many: "repairs" }, { app: "local.tools", table: "loans", appName: "Tool library", many: "loans" }] });
    expect(badView(`v:${id}`, value)).toBeNull();
    const no = (to: object, key = `v:${id}`) => badView(key, { ...value, ...to });
    expect([no({}, "t:x"), no({ name: " " }), no({ by: null }), no({ at: "now" }), no({ from: [] }), no({ from: [value.from[0], value.from[0]] }), no({ from: [{ ...value.from[0], app: "../x" }] }), no({ from: [{ ...value.from[0], who: "a b" }] })].every((s) => typeof s === "string")).toBe(true);
    expect(no({ from: [{ ...value.from[0], who: "" }] })).toBeNull();
    expect(badView(`v:${id}`, null)).not.toBeNull();
  });
  it("has a name to begin with, from what is in it", () => {
    expect([suggestName([repairs, tools]), suggestName([repairs]), suggestName([repairs, tools, plain]), suggestName([])]).toEqual(["Repairs and loans", "Repairs", "Our apps", "Our apps"]);
  });
});

describe("which field says what", () => {
  it("is found by its name and its kind: who does it before who asked, when it is due before when it was made", () => {
    expect([guess("status", repairs), guess("who", repairs), guess("date", repairs)]).toEqual(["status", "takenBy", "due"]);
    expect([guess("status", tools), guess("who", tools), guess("date", tools)]).toEqual(["returned", "who", "back"]);
    expect([guess("status", plain), guess("who", plain), guess("date", plain)]).toEqual(["", "", ""]);
  });
  it("takes the day something came back for its end, and a record called by a person for theirs", () => {
    const loans: MadeKind = { ...tools, app: "local.log", title: "who", fields: [{ name: "who", words: "who", type: "text", required: true }, { name: "since", words: "since", type: "date" }, { name: "dueBack", words: "due back", type: "date" }, { name: "returned", words: "returned", type: "date" }] };
    expect([guess("status", loans), guess("who", loans), guess("date", loans)]).toEqual(["returned", "", "dueBack"]);
    const out = row(loans, "a", { who: "Asha", dueBack: "2026-12-30", returned: "" }), back = row(loans, "b", { who: "Ben", returned: "2026-12-20" });
    expect([out.status, out.who, back.status.done, back.status.label]).toEqual([{ label: "Not returned", key: "not returned", done: false }, "Asha", true, "Returned"]);
    expect(statusChoices(loans.fields[3], DAY)).toEqual([{ label: "Not returned", value: "" }, { label: "Returned", value: DAY }]);
    expect(shownRows([out, back], { ...LOOK, mine: true }, "asha").map((r) => r.id)).toEqual(["a"]);
    const notes: MadeKind = { ...plain, table: "notes", fields: [{ name: "name", words: "text", type: "text" }, { name: "date", words: "date", type: "date" }] };
    expect([repairs, tools, loans, notes, plain].map(isWork)).toEqual([true, true, true, false, false]);
  });
  it("can be said by a person, also that there is none, and is found anew when the app has it no more", () => {
    const from = fromKind(repairs), names = (f: FromApp) => { const r = rolesOf(f, repairs); return [r.status?.name, r.who?.name, r.date?.name]; };
    expect(names({ ...from, who: "reportedBy", date: "", status: "room" })).toEqual(["room", "reportedBy", undefined]);
    expect(names({ ...from, status: "stage" })).toEqual(["status", "takenBy", "due"]);
    expect(fieldsFor("status", repairs).map((f) => f.name)).toEqual(["status", "room"]);
  });
  it("offers the steps the app itself has, with what it keeps for each", () => {
    expect(statusChoices(tools.fields[1])).toEqual([{ label: "Not returned", value: false }, { label: "Returned", value: true }]);
    expect(statusChoices(repairs.fields[1]).map((c) => c.value)).toEqual(["New", "In progress", "Fixed"]);
  });
});

const tap = row(repairs, "r1", { name: "Tap drips", status: "New", due: "2026-12-26", takenBy: "Asha" });
const lamp = row(repairs, "r2", { name: "Lamp", status: "Fixed", due: "2026-12-20", takenBy: "Ben" });
const door = row(repairs, "r3", { name: "Door", status: "In progress", due: DAY, takenBy: "" });
const drill = row(tools, "t1", { tool: "Drill", returned: false, who: "asha ", back: "2026-12-30T14:30" });
const saw = row(tools, "t2", { tool: "", returned: true, who: "Ben", back: "" });
const all = [tap, lamp, door, drill, saw];

describe("the list", () => {
  it("reads each record by its own app's fields, and names the one it is opened by", () => {
    expect([drill.title, drill.who, drill.day, drill.time, drill.status.label, itemKey(drill)]).toEqual(["Drill", "asha", "2026-12-30", "14:30", "Not returned", "record:loans:t1"]);
    expect([saw.title, saw.status.done, lamp.status.done, tap.status.done]).toEqual(["Loan without a name", true, true, false]);
  });
  it("leaves out what is finished until it is asked for, and shows one's own by name, however it is written", () => {
    const ids = (look: Partial<typeof LOOK>, me = "Asha") => shownRows(all, { ...LOOK, ...look }, me).map((r) => r.id);
    expect(ids({})).toEqual(["r1", "r3", "t1"]);
    expect(ids({ done: true })).toHaveLength(5);
    expect(ids({ mine: true })).toEqual(["r1", "t1"]);
    expect(ids({ words: "repairs  door" })).toEqual(["r3"]);
    expect(ids({ words: "nothing" })).toEqual([]);
  });
  it("stands in groups: steps in the apps' order with the finished last, people with nobody last, days with the late first", () => {
    const g = (by: Parameters<typeof groupsOf>[1]) => groupsOf(all, by, DAY).map((x) => `${x.name}: ${x.rows.map((r) => r.id).join(" ")}`);
    expect(g("status")).toEqual(["New: r1", "Not returned: t1", "In progress: r3", "Returned: t2", "Fixed: r2"]);
    expect(g("status").slice(-2).sort()).toEqual(["Fixed: r2", "Returned: t2"]);
    expect(g("status").indexOf("New: r1")).toBeLessThan(g("status").indexOf("In progress: r3"));
    expect(g("who")).toEqual(["Asha: r1 t1", "Ben: r2 t2", "Nobody yet: r3"]);
    expect(g("date")).toEqual(["Late: r1", "Today: r3", "Next 7 days: t1", "No date: t2", "Earlier: r2"]);
    expect(groupsOf(all, "date", DAY)[0]?.late).toBe(true);
    expect(g("app")).toEqual(["Loans: t1 t2", "Repairs: r2 r1 r3"]);
  });
  it("puts the same step of two apps in one group", () => {
    const other: MadeKind = { ...repairs, app: "local.jobs", appName: "Jobs" };
    expect(groupsOf([tap, row(other, "j1", { name: "Bolt", status: "new" })], "status", DAY).map((g) => g.rows.length)).toEqual([2]);
  });
  it("offers the team's names and those on the records, each once", () => { expect(namesFor(["Asha", "Vic"], all)).toEqual(["Asha", "Ben", "Vic"]); });
});

it("says a day as a person would, and keeps the time an app had with it", () => {
  expect([dayWords(DAY, DAY), dayWords("2026-12-29", DAY), dayWords("2026-12-27", DAY)]).toEqual(["Today", "Tomorrow", "Yesterday"]);
  expect(dayWords("2027-01-02", DAY, "en-GB")).toMatch(/2 Jan.* 2027/);
  expect(dayAfter("2026-12-31", 1)).toBe("2027-01-01");
  const [, , , back] = tools.fields, due = repairs.fields[6];
  if (!back || !due) throw new Error("no field");
  expect([dayValue(back, DAY, "14:30"), dayValue(back, DAY, ""), dayValue(due, DAY, "14:30"), dayValue(back, "", "")]).toEqual(["2026-12-28T14:30", "2026-12-28T09:00", DAY, ""]);
});
