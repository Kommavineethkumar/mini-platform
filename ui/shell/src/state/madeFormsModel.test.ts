import { describe, expect, it } from "vitest";
import type { MadeField } from "@mini/sdk/madeRecords";
import { YES } from "@mini/types/requestForm";
import {
  aOne, answerFields, askable, askerFieldOf, blankMadeForm, draftNow, draftProblems, isMadeApp, linkFrom, madeAnswerProblems, madeFormOf, madeFormProblem, madeRequest, myRequests, noFormFor, outOfDate,
  placed, readMadeForms, readPlaced, requestId, sameMadeForm, shown, standing, standingMark, toldWords, withTable, type MadeForm, type MadeFormEntry,
} from "./madeFormsModel";
import type { SharedTable } from "./madeRecords";

const APP = "local.desk", KEY = "desk1", ID = "form.abc123", ASHA = { id: "u_asha", name: "Asha" };
const f = (name: string, type: MadeField["type"], more: Partial<MadeField> = {}): MadeField => ({ name, words: name.replace(/([A-Z])/g, " $1").toLowerCase(), type, ...more });
const table = (more: Partial<SharedTable> = {}): SharedTable => ({
  appId: APP, app: "Desk", team: KEY, table: "requests", one: "request", many: "requests", title: "request", list: "desk.requests.v1",
  fields: [f("askedBy", "text"), f("details", "long"), f("due", "date"), f("request", "text"), f("status", "choice", { options: ["New", "In progress", "Done"] }), f("takenBy", "text"), f("urgency", "choice", { options: ["Normal", "Urgent"] })], ...more,
});
const rooms = (more: Partial<SharedTable> = {}): SharedTable => table({ table: "rooms", one: "room", many: "rooms", title: "name", fields: [f("name", "text"), f("floor", "number")], ...more });
const made = (t = table(), all = [t], patch: Partial<MadeFormEntry> = {}): MadeFormEntry => ({ ...madeFormOf({ ...blankMadeForm(t, all), name: "Ask for help" }, t, all, { by: ASHA, at: 5 }), ...patch });
const form = (e = made()): MadeForm => ({ ...e, id: ID, seq: 1 });
const entry = (id: string, value: unknown, by = "u_asha") => ({ id, value, by, seq: 1, at: 1 });
const ok = (v: unknown, id = ID) => madeFormProblem(id, v, APP, KEY);

describe("a form to start from", () => {
  it("names the record first and leaves out what the team fills in, and who asks", () => {
    expect(blankMadeForm(table(), [table()]).asks.map((a) => [a.id, a.label, a.need])).toEqual([["request", "What do you need?", true], ["details", "Details", false], ["due", "Due", false], ["urgency", "Urgency", false]]);
    expect(askerFieldOf(table())?.name).toBe("askedBy");
    expect(askerFieldOf(rooms())).toBeNull();
  });
  it("keeps in what every record needs, wherever it stands, and asks for no list, no empty choice and nothing the app writes", () => {
    const many = [..."abcdefgh"].map((x) => f(x, "text")), t = table({ fields: [f("request", "text"), ...many, f("tags", "list"), f("pick", "choice", { options: [] }), f("addedBy", "text"), f("status", "choice", { options: ["New", "Done"] })], required: ["h", "status"] });
    expect(blankMadeForm(t, [t]).asks.map((a) => a.id)).toEqual(["request", "a", "b", "c", "d", "e", "h", "status"]);
    expect(askable(t, [t]).map((x) => x.name)).not.toEqual(expect.arrayContaining(["tags"]));
    expect(askable(t, [t]).some((x) => ["pick", "addedBy"].includes(x.name))).toBe(false);
  });
  it("does not ask for what names a record of another app, and leaves such a question out of an older form", () => {
    const now = table({ fields: [...table().fields, f("client", "text", { fixed: true })] }), old = table({ fields: [...table().fields, f("client", "text")] });
    expect(askable(old, [old]).map((x) => x.name)).toContain("client");
    expect(askable(now, [now]).map((x) => x.name)).not.toContain("client");
    const form = madeFormOf({ ...blankMadeForm(old, [old]), name: "Ask" }, old, [old], { by: ASHA, at: 1 });
    expect(form.asks.map((a) => a.id)).toContain("client");
    expect(draftNow(form, now, [now]).asks.map((a) => a.id)).not.toContain("client");
    expect([outOfDate(form, [old]), outOfDate(form, [now])]).toEqual([false, true]);
  });
  it("is not made for a table whose records have no name in words, or that needs what only the app can add", () => {
    expect(noFormFor(table(), [table()])).toBeNull();
    const when = table({ title: "due" }), list = table({ fields: [...table().fields, f("parts", "list")], required: ["parts"] });
    expect(noFormFor(when, [when])).toBe("Requests have no name in words, so a form cannot add one.");
    expect(noFormFor(list, [list])).toBe("Every request needs “parts”, which only the app can add.");
  });
  it("picks a link from the table its name says, or the only other one", () => {
    const link = f("room", "link"), t = table({ fields: [...table().fields, link] }), people = rooms({ table: "people", one: "person", many: "people" });
    expect(linkFrom(link, t, [t, rooms(), people])?.table).toBe("rooms");
    expect(linkFrom(f("where", "link"), t, [t, rooms()])?.table).toBe("rooms");
    expect(linkFrom(f("where", "link"), t, [t, rooms(), people])).toBeNull();
    expect(linkFrom(link, t, [t, rooms({ appId: "local.other" })])).toBeNull();
    expect(made(t, [t, rooms()]).asks.find((a) => a.id === "room")?.from).toEqual({ table: "rooms", title: "name", one: "room" });
  });
  it("says what is missing before it is saved", () => {
    const d = blankMadeForm(table(), [table()]), taken = [form()];
    expect(draftProblems(d, [])).toEqual({ name: "Give the form a name." });
    expect(draftProblems({ ...d, name: "ask FOR help" }, taken)).toEqual({ name: "There is a form with this name. Choose another." });
    expect(draftProblems({ ...d, name: "Ask for help" }, taken, ID)).toEqual({});
    expect(draftProblems({ ...d, name: "x", asks: d.asks.map((a) => ({ ...a, label: " " })) }, [])).toHaveProperty("details");
  });
});

describe("what a room holds", () => {
  it("takes a form as this file makes it", () => { expect(ok(made())).toBeNull(); expect(ok(made(table(), [table()], { shut: true, about: "Anything." }))).toBeNull(); });
  it.each<[string, (e: MadeFormEntry) => unknown]>([
    ["a table of another app", (e) => ({ ...e, into: { ...e.into, appId: "local.other" } })],
    ["one of Mini's own apps", (e) => ({ ...e, into: { ...e.into, appId: "dev.mini.notes" } })],
    ["another key in the app", (e) => ({ ...e, into: { ...e.into, team: "desk2" } })],
    ["a table's name that is a path", (e) => ({ ...e, into: { ...e.into, table: "../x" } })],
    ["a question for no field", (e) => ({ ...e, asks: [...e.asks, { id: "salary", label: "Salary" }] })],
    ["a question for what the app writes itself", (e) => ({ ...e, into: { ...e.into, fields: [...e.into.fields, f("addedById", "text")] }, asks: [...e.asks, { id: "addedById", label: "Who" }] })],
    ["one field asked for twice", (e) => ({ ...e, asks: [...e.asks, e.asks[1]] })],
    ["a first question that names nothing", (e) => ({ ...e, asks: e.asks.slice(1) })],
    ["a first question that may be left out", (e) => ({ ...e, asks: [{ id: "request", label: "What" }, ...e.asks.slice(1)] })],
    ["what every record needs left out", (e) => ({ ...e, into: { ...e.into, required: ["takenBy"] } })],
    ["a field of no kind", (e) => ({ ...e, into: { ...e.into, fields: [...e.into.fields, { name: "x", words: "x", type: "script" }] } })],
    ["a choice with no choices", (e) => ({ ...e, into: { ...e.into, fields: e.into.fields.map((x) => (x.name === "urgency" ? { name: "urgency", words: "urgency", type: "choice" } : x)) } })],
    ["a pick from another place", (e) => ({ ...e, asks: e.asks.map((a) => (a.id === "details" ? { ...a, from: { table: "rooms", title: "name", one: "room" } } : a)) })],
    ["words where a list belongs", () => "a form"],
    ["nothing", () => null],
  ])("leaves out %s", (_, bend) => { expect(ok(bend(made()))).not.toBeNull(); expect(readMadeForms([entry(ID, bend(made()))], APP, KEY)).toEqual([]); });
  it("leaves out an id that is no form's, and puts the ones that take no requests last", () => {
    expect(ok(made(), "form.<b>")).not.toBeNull();
    const list = readMadeForms([entry("form.aaaaaa", made(table(), [table()], { shut: true, name: "A" })), entry("form.bbbbbb", made(table(), [table()], { name: "B" }))], APP, KEY);
    expect(list.map((x) => x.name)).toEqual(["B", "A"]);
  });
  it("finds the apps by their ids alone, and only made ones", () => {
    expect(Object.keys(placed(APP, KEY))).toEqual(["v", "app", "key"]);
    expect(readPlaced([entry(APP, placed(APP, KEY)), entry("local.x", placed(APP, KEY)), entry("dev.mini.notes", placed("dev.mini.notes", KEY)), entry("core", placed("core", KEY)), entry("local.y", { v: 1, app: "local.y", key: "../" })])).toEqual([{ app: APP, key: KEY }]);
    expect([isMadeApp(APP), isMadeApp("dev.mini.notes"), isMadeApp("core"), isMadeApp("a/b")]).toEqual([true, false, false, false]);
  });
  it("reads as somebody's request only what they wrote themselves", () => {
    const on = { table: "requests", id: "r1" }, r = madeRequest(on, "My screen", "u_priya", { id: ID, name: "Ask for help" }, 9), id = requestId(on);
    expect(myRequests([entry(id, r, "u_priya")], "u_priya")).toEqual([r]);
    expect(myRequests([entry(id, r, "u_ben")], "u_priya")).toEqual([]);
    expect(myRequests([entry(id, r, "u_priya")], "u_ben")).toEqual([]);
    expect(myRequests([entry("r:requests:other", r, "u_priya"), entry(id, { ...r, title: "" }, "u_priya"), entry(id, null, "u_priya")], "u_priya")).toEqual([]);
  });
});

describe("a form and its app over time", () => {
  it("is out of date when a field went, changed its kind or is needed by now, and changing it brings it up to date", () => {
    const now = form(), gone = table({ fields: table().fields.filter((x) => x.name !== "details") }), other = table({ fields: table().fields.map((x) => (x.name === "due" ? { ...x, type: "text" as const } : x)) }), more = table({ required: ["takenBy"] });
    expect(outOfDate(now, [table()])).toBe(false);
    for (const t of [gone, other, more]) expect(outOfDate(now, [t])).toBe(true);
    expect(outOfDate(now, [])).toBe(true);
    expect(draftNow(now, gone, [gone]).asks.map((a) => a.id)).toEqual(["request", "due", "urgency"]);
    expect(draftNow(now, more, [more]).asks.at(-1)).toMatchObject({ id: "takenBy", need: true });
  });
  it("is filled in with the choices the app has now", () => {
    const t = table({ fields: table().fields.map((x) => (x.name === "urgency" ? { ...x, options: ["Normal", "Urgent", "Can wait"] } : x)) });
    expect(withTable(form(), [t]).into.fields.find((x) => x.name === "urgency")?.options).toHaveLength(3);
    expect(withTable(form(), [])).toEqual(form());
    expect(sameMadeForm(made(), made(table(), [table()], { at: 99 }))).toBe(true);
    expect(sameMadeForm(made(), made(t, [t]))).toBe(false);
  });
});

describe("filling one in", () => {
  it("goes by the app's own checks and starts, also for somebody without the app", () => {
    const says = { count: { checks: [{ op: ">=", to: { number: 1 } }, { op: "<=", to: { number: 5 } }], start: 2 }, back: { checks: [{ op: ">=", to: { field: "day" } }] }, size: { start: "L", was: { Large: "L" } }, tell: { start: true }, gone: { start: "x" }, day: { start: "whenever" } };
    const t = table({ fields: [f("request", "text"), f("count", "number"), f("day", "date"), f("back", "date"), f("size", "choice", { options: ["S", "L"] }), f("tell", "yesno")] });
    const e = madeFormOf({ table: "requests", name: "All", about: "", asks: t.fields.map((x) => ({ id: x.name, label: x.words, need: x.name === "request" })) }, { ...t, says: says as never }, [t], { by: ASHA, at: 1 });
    // As the room gives it to a teammate: what fits no field is left out.
    const [got] = readMadeForms([entry(ID, JSON.parse(JSON.stringify(e)))], APP, KEY) as [MadeForm];
    expect(Object.keys(got.into.says ?? {})).toEqual(["count", "back", "size", "tell"]);
    const wrong = (a: Record<string, string>) => madeAnswerProblems(got, { request: "x", ...a }, "2026-12-28");
    expect(wrong({ count: "9", day: "2027-01-05", back: "2027-01-02" })).toEqual({ count: "The count must be from 1 to 5.", back: "The back cannot be before the day." });
    expect(wrong({ count: "3", day: "2027-01-05", back: "2027-01-07" })).toEqual({});
    // What is left out stays the app's to fill in (madeRecords.ts `freshRecord`); a box that is not ticked says no.
    expect(answerFields(got, { request: "x" }, "Asha")).toEqual({ request: "x", tell: false });
    expect(answerFields(got, { request: "x", count: "4", size: "S" }, "Asha")).toEqual({ request: "x", count: 4, size: "S", tell: false });
  });
  const kinds = table({ fields: [f("request", "text"), f("mail", "email"), f("site", "url"), f("count", "number"), f("start", "datetime"), f("day", "date"), f("agree", "yesno"), f("size", "choice", { options: ["S", "L"] }), f("askedBy", "text")] });
  const all = (): MadeForm => form(madeFormOf({ table: "requests", name: "All", about: "", asks: kinds.fields.slice(0, 8).map((x) => ({ id: x.name, label: x.words, need: x.name === "request" })) }, kinds, [kinds], { by: ASHA, at: 1 }));
  it("says why an answer does not fit its field, and nothing of one left out", () => {
    expect(madeAnswerProblems(all(), {}, "2026-12-28")).toEqual({ request: "This one needs an answer." });
    expect(madeAnswerProblems(all(), { request: "x", mail: "me", site: "javascript:alert(1)", count: "ten", start: "soon" }, "2026-12-28")).toEqual({
      mail: "Write an email address, like name@example.com.", site: "Write a web address that starts with https://.", count: "Write a number.", start: "Pick a day and a time.",
    });
  });
  it("sets each answer as the app keeps it, with the name of whoever asks", () => {
    const answers = { request: "  A   lamp ", mail: "a@b.example", site: "https://x.example/a", count: "2.5", start: "2026-12-30T09:00", day: "2026-12-30", agree: YES, size: "XL", other: "no" };
    expect(answerFields(all(), answers, "Priya")).toEqual({ request: "A lamp", mail: "a@b.example", site: "https://x.example/a", count: 2.5, start: "2026-12-30T09:00", day: "2026-12-30", agree: true, askedBy: "Priya" });
    expect(answerFields(all(), { request: "x" }, "Priya")).toEqual({ request: "x", agree: false, askedBy: "Priya" });
  });
  it("keeps a needed web address whole", () => {
    const t = table({ fields: [f("request", "text"), f("site", "url")], required: ["site"] }), long = `https://x.example/${"a".repeat(600)}`;
    expect(answerFields(form(made(t, [t])), { request: "x", site: long }, "P").site).toBe(long);
  });
  it("says a or an", () => { expect(["item", "loan", "hour", "user", "unit", "idea", "umbrella"].map(aOne)).toEqual(["an item", "a loan", "an hour", "a user", "a unit", "an idea", "an umbrella"]); });
});

describe("how it goes", () => {
  const on = { table: "requests", id: "r1" }, none = () => undefined, at = (v: Record<string, unknown> | null) => standing(table(), v, none, on);
  it("uses the app's own words", () => {
    expect(at({ request: "x", status: "New", takenBy: "" })).toEqual({ words: "New", done: false });
    expect(at({ request: "x", status: "Done", takenBy: "Ben" })).toEqual({ words: "Done", done: true, who: "Ben" });
    expect(at(null)).toEqual({ words: "Removed", done: true, gone: true });
    expect(standing(rooms(), { name: "x" }, none, { table: "rooms", id: "r1" })).toEqual({ words: "Received", done: false });
  });
  it("tells what changed in one line", () => {
    const was = at({ status: "New" }), moved = at({ status: "In progress", takenBy: "Ben" }), taken = at({ status: "New", takenBy: "Ben" });
    expect(toldWords("My screen", was, moved, "Desk")).toBe("“My screen” is now: In progress. Ben has it");
    expect(toldWords("My screen", was, taken, "Desk")).toBe("Ben has “My screen” now");
    expect(toldWords("My screen", was, at(null), "Desk")).toBe("“My screen” was removed from Desk.");
    expect(standingMark(was)).not.toBe(standingMark(taken));
    expect(standingMark(was)).toBe(standingMark(at({ status: "New", details: "more" })));
  });
  it("shows a field as text, and a link by the name of what it links", () => {
    const say = (type: MadeField["type"], v: unknown) => shown(f("x", type), v, (id) => (id === "r9" ? "Blue room" : undefined), (d) => `day ${d}`);
    expect([say("yesno", true), say("number", 1200), say("link", "r9"), say("link", "gone"), say("date", "2026-12-30"), say("text", 4), say("text", "hi")]).toEqual(["Yes", (1200).toLocaleString(), "Blue room", "", "day 2026-12-30", "", "hi"]);
  });
});
