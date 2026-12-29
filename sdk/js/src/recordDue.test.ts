import { describe, expect, it } from "vitest";
import { type DueTable, dueFieldsOf, duesOf, dueTitle, dueWords, isFinished, markOf, tellTimes, usualLead, whoHears, whoNamed } from "./recordDue";

const fields = (o: Record<string, string>): DueTable["fields"] => Object.entries(o).map(([name, t]) => { const [type = "", options] = t.split(": "); return { name, type, ...(options ? { options: options.split(" | ") } : {}) }; });
const table = (o: Record<string, string>, one = "task", title = "name"): DueTable => ({ one, title, fields: fields(o) });
const PEOPLE = [{ id: "u1", name: "Sara Lind" }, { id: "u2", name: "Ben Ode" }, { id: "u3", name: "Priya Shah" }, { id: "u4", name: "Ben Park" }];
const ids = (l: { id: string }[]) => l.map((p) => p.id).join(" ");
const at = (d: string, h = 0, m = 0) => { const [y = 0, mo = 0, day = 0] = d.split("-").map(Number); return new Date(y, mo - 1, day, h, m); };

describe("which dates somebody has to do something by", () => {
  it("knows the ones Mini's own ready-made apps have", () => {
    const sure = ["due", "dueBack", "nextStep", "nextDate", "contactNext", "lookAgain", "goesOut", "deliverOn", "renewsOn", "deadline", "expiry_date", "replyBy", "neededBy", "followUp", "validUntil", "endDate", "dueDate"];
    expect(dueFieldsOf({ fields: sure.map((name) => ({ name, type: "date" })) }).filter((f) => !f.sure)).toEqual([]);
  });
  it("leaves what has happened, and offers a plain date only to who asks", () => {
    const past = ["createdOn", "lastWatered", "since", "appliedOn", "returned", "finished", "from", "starts", "birthday", "boughtOn", "lastContact", "signed"];
    expect(dueFieldsOf({ fields: past.map((name) => ({ name, type: "date" })) })).toEqual([]);
    expect(dueFieldsOf(table({ date: "date", name: "text", due: "text" }))).toEqual([{ name: "date", words: "", sure: false }]);
    expect(dueFieldsOf(table({ ends: "datetime" }))).toEqual([{ name: "ends", words: "ends", sure: false }]);
    expect(dueFieldsOf(table({ from: "date", until: "date" }))).toEqual([{ name: "until", words: "until", sure: false }]);
  });
});

describe("a record that is still open", () => {
  const t = table({ name: "text", status: "choice: Planned | In progress | Waiting | Done", due: "date" });
  it("is due by its date, and not once it is finished, called off or a sample", () => {
    const due = [{ field: "due", words: "due", value: "2027-01-08", sure: true }];
    expect(duesOf(t, { name: "A", status: "Waiting", due: "2027-01-08" })).toEqual(due);
    expect(duesOf(t, { name: "A", status: "Done", due: "2027-01-08" })).toEqual([]);
    expect(duesOf(t, { name: "A", status: "Cancelled", due: "2027-01-08" })).toEqual([]);
    expect(duesOf(t, { name: "A", status: "Waiting", due: "2027-01-08", demo: true })).toEqual([]);
    // One that was archived is out of the way.
    expect(duesOf(t, { name: "A", status: "Waiting", due: "2027-01-08", "~:old": { at: 1, by: "Ben" } })).toEqual([]);
  });
  it("has no date when what is there is not one", () => {
    for (const due of ["", null, 5, "soon", "2027-02-31", "2027-1-8", "2027-01-08T25:00"]) expect(duesOf(t, { name: "A", due })).toEqual([]);
    for (const v of [null, "x", [], 3]) expect(duesOf(t, v)).toEqual([]);
  });
  it("is finished by a tick, by the day it was, and by its status where the page knows no options", () => {
    expect(isFinished(table({ fixed: "yesno" }), { fixed: true })).toBe(true);
    expect(isFinished(table({ fixed: "yesno" }), { fixed: false })).toBe(false);
    expect(isFinished(table({ dueBack: "date", returned: "date" }), { returned: "2027-01-02" })).toBe(true);
    expect(isFinished(table({ dueBack: "date", returned: "date" }), { returned: "" })).toBe(false);
    expect(isFinished(table({ stage: "choice" }), { stage: "Hired" })).toBe(true);
    expect(isFinished(table({ stage: "choice" }), { stage: "Not done" })).toBe(false);
  });
  it("is not finished because it was paid, when it has a status of its own", () => {
    const order = table({ status: "choice: New | On its way | Delivered", paid: "yesno", deliverOn: "date", payment: "choice: Not paid | Paid" });
    expect(isFinished(order, { status: "New", paid: true, payment: "Paid" })).toBe(false);
    expect(isFinished(order, { status: "Delivered", paid: false })).toBe(true);
  });
});

describe("who hears", () => {
  const t = table({ name: "text", owner: "text", helpers: "list", reviewer: "text", addedBy: "text" });
  it("is whoever has it, then whoever else it names, then who added it, each of them once", () => {
    expect(ids(whoHears(t, { owner: "Ben Ode", reviewer: "Priya Shah", addedById: "u1" }, PEOPLE))).toBe("u2");
    expect(ids(whoHears(t, { owner: "", reviewer: "Priya Shah", addedById: "u1" }, PEOPLE))).toBe("u3");
    expect(ids(whoHears(t, { owner: "somebody else", addedById: "u1" }, PEOPLE))).toBe("u1");
    expect(ids(whoHears(table({ owner: "text", assignedTo: "text", who: "list" }), { owner: "Ben Ode", assignedTo: " ben  ode", who: ["Ben Ode"] }, PEOPLE))).toBe("u2");
    expect(whoHears(t, { owner: "", addedById: "gone" }, PEOPLE)).toEqual([]);
  });
  it("reads several names in one field, and a first name only one person has", () => {
    expect(ids(whoHears(t, { owner: "Priya Shah, Ben Park and Sara Lind" }, PEOPLE))).toBe("u1 u3 u4");
    expect(ids(whoHears(t, { owner: "priya" }, PEOPLE))).toBe("u3");
    expect(ids(whoHears(t, { owner: "Ben", addedById: "u1" }, PEOPLE))).toBe("u1");
  });
  it("tells both of two people with the same name", () => {
    expect(ids(whoHears(t, { owner: "Ben Ode" }, [...PEOPLE, { id: "u9", name: "Ben Ode" }]))).toBe("u2 u9");
  });
});

describe("when, and in which words", () => {
  it("says a day at nine and a time an hour before, for three days after it at most", () => {
    expect(tellTimes({ value: "2027-01-08" }, 0)).toEqual({ from: at("2027-01-08", 9).getTime(), until: at("2027-01-12").getTime() });
    expect(tellTimes({ value: "2027-01-08" }, 7)?.from).toBe(at("2027-01-01", 9).getTime());
    expect(tellTimes({ value: "2027-01-08T15:30" }, 0)?.from).toBe(at("2027-01-08", 14, 30).getTime());
    expect(tellTimes({ value: "2027-01-08T15:30" }, 1)?.from).toBe(at("2027-01-07", 9).getTime());
    expect(tellTimes({ value: "2027-01-08" }, -1)).toBeNull();
    expect([usualLead({ sure: true }), usualLead({ sure: false })]).toEqual([0, -1]);
  });
  it("reads as a person would say it", () => {
    const now = at("2027-01-08", 10), say = (words: string, value: string) => dueWords({ words, value }, now);
    expect(say("due", "2027-01-08")).toBe("due today");
    expect(say("due back", "2027-01-09")).toBe("due back tomorrow");
    expect(say("due", "2027-01-07")).toBe("was due yesterday");
    expect(say("expires", "2027-01-07")).toBe("expired yesterday");
    expect(say("", "2027-01-08")).toBe("today");
    expect(say("needed by", "2027-01-12")).toMatch(/^needed by \S/);
    expect(say("needed by", "2027-01-12")).not.toContain("by on");
    expect(say("due", "2027-01-08T15:30")).toMatch(/^due today at .*30/);
    expect(dueTitle(table({ name: "text" }), { name: "  Fix\nthe {sink}  " })).toBe("Fix the {sink}");
    expect(dueTitle(table({ name: "text" }), {})).toBe("Task without a name");
  });
});

it("marks tell things apart, whatever they are made of", () => {
  expect(markOf("a", "bc")).not.toBe(markOf("ab", "c"));
  expect(markOf("app", "record:leads:r1", "due", "2027-01-08", 0)).toMatch(/^[0-9a-z]{5,12}$/);
  expect(new Set(Array.from({ length: 5000 }, (_, i) => markOf("app", i))).size).toBe(5000);
});

describe("an app in another language, and one whose words a person changed", () => {
  it("knows what is due, what runs out and what to come back to, with or without its accents, and says it in the words Mini has", () => {
    const say = (...names: string[]) => dueFieldsOf({ fields: names.map((name) => ({ name, type: "date" })) }).map((f) => (f.sure ? f.words : "?"));
    expect(say("vencimiento", "fechaLimite", "faellig", "Fällig am", "échéance", "dateLimite", "vencimento", "scadenza", "vervaldatum", "forfallodatum", "son_tarih", "срок", "hạn chót", "jatuhTempo", "नियत तारीख", "கடைசி தேதி", "الموعد النهائي", "締切", "마감일", "截止日期")).toEqual(Array(20).fill("due"));
    expect(say("gueltigBis", "läuft ab am", "caducidad", "validade", "geldigTot")).toEqual(Array(5).fill("expires"));
    expect(say("wiedervorlage", "relance", "seguimiento", "提醒")).toEqual(Array(4).fill("follow up"));
    // Its label says it where the name can't.
    expect(dueFieldsOf({ fields: [{ name: "d1", type: "date", words: "Fällig am" }] })).toEqual([{ name: "d1", words: "due", sure: true }]);
    // What was, and a day of a visit, stay what they are.
    expect(say("nacimiento", "erstelltAm", "besuch", "compra").filter((w) => w !== "?")).toEqual([]);
  });
  it("tells nothing of work that is over: called off in any language, or finished in the words a person gave that option", () => {
    const t = table({ nombre: "text", estado: "choice: Nuevo | En curso | Listo | Cancelado", vencimiento: "date", responsable: "text" }, "tarea", "nombre");
    const on = (estado: string) => duesOf(t, { nombre: "A", estado, vencimiento: "2027-01-08" }).length;
    expect(["Nuevo", "En curso", "Listo", "Cancelado"].map(on)).toEqual([1, 1, 0, 0]);
    expect(whoNamed(t, { responsable: "Priya Shah" }, PEOPLE).map((p) => p.id)).toEqual(["u3"]);
    const renamed: DueTable = { ...table({ name: "text", due: "date" }), fields: [...fields({ name: "text", due: "date" }), { name: "status", type: "choice", options: ["Open", "Wrapped up"], was: { Done: "Wrapped up" } }] };
    expect(["Open", "Wrapped up"].map((status) => duesOf(renamed, { name: "A", status, due: "2027-01-08" }).length)).toEqual([1, 0]);
    // As the app's own page has it: no options, only what they were called.
    const page = { ...renamed, fields: renamed.fields.map(({ options: _, ...f }) => f) };
    expect(["Open", "Wrapped up"].map((status) => duesOf(page, { name: "A", status, due: "2027-01-08" }).length)).toEqual([1, 0]);
  });
});
