// A task typed in one line, the pure part: what is read from the end, what stays in the title, and what completes a word.
import { describe, expect, it } from "vitest";
import type { FieldDef, Person } from "../src/core";
import { boardLabels, complete, completionAt, keepKey, partsSaid, priorityField, readQuick, stillKept, withoutPart } from "../src/quickLine";
import type { LineContext } from "../src/quickLine";

const today = "2026-03-11"; // a Wednesday
const person = (id: string, name: string): Person => ({ id, name, email: `${id}@x.test`, role: "member" });
const people = [person("ana", "Ana Silva"), person("asha", "Asha Rao"), person("jo1", "Jo Park"), person("jo2", "Jo Lee"), person("s1", "Sam Hill"), person("s2", "Sam Hill")];
const priority = { id: "priority", name: "Priority", options: [{ id: "low", label: "Low" }, { id: "high", label: "High" }, { id: "p0", label: "Drop everything" }] };
const c: LineContext = { today, people, meId: "ana", labels: ["launch", "Getting started", "ops"], priority };
const read = (text: string, kept?: ReadonlySet<string>, ctx = c) => { const q = readQuick(text, ctx, kept); return [q.title, ...q.parts.map((p) => `${p.kind}:${p.value}`)]; };

describe("reading a line", () => {
  it.each<[string, string[]]>([
    ["Send the slides Fri", ["Send the slides", "due:2026-03-13"]],
    ["Send the slides on friday", ["Send the slides", "due:2026-03-13"]],
    ["Call mum tomorrow", ["Call mum", "due:2026-03-12"]],
    ["Book the venue Jan 12", ["Book the venue", "due:2027-01-12"]],
    ["Book the venue 5 May 2026", ["Book the venue", "due:2026-05-05"]],
    ["Pay the rent due next Monday", ["Pay the rent", "due:2026-03-16"]],
    ["Pay the rent next Monday", ["Pay the rent", "due:2026-03-16"]],
    ["Pay the rent Fri 13 Mar", ["Pay the rent", "due:2026-03-13"]],
    ["Send the slides @Asha", ["Send the slides", "who:asha"]],
    ["Send the slides @me !high", ["Send the slides", "who:ana", "priority:high"]],
    ["Send the slides @Asha Rao #launch !high Fri", ["Send the slides", "who:asha", "label:launch", "priority:high", "due:2026-03-13"]],
    ["Send the slides Fri !High #Launch @asha", ["Send the slides", "due:2026-03-13", "priority:high", "label:launch", "who:asha"]],
    ["Read this #getting-started #ops", ["Read this", "label:Getting started", "label:ops"]],
    ["Read this #Getting started", ["Read this", "label:Getting started"]],
    ["Read this #ops #OPS", ["Read this", "label:ops"]],
    ["Fix the door #office", ["Fix the door", "label:office"]],
    ["Fix the door !drop everything", ["Fix the door", "priority:p0"]],
    ["  Plan   the  day  Fri ", ["Plan   the  day", "due:2026-03-13"]],
  ])("reads %s", (text, want) => { expect(read(text)).toEqual(want); });

  it.each([
    "Read 1984", "Email a@b.com", "Fix #3", "Fix issue #3d", "Learn C#", "Look, wow!", "Ship it !", "Be #1", "#launch", "@Asha", "Fri", "tomorrow", "!high",
    "Ask @Asha about the budget", "Post it in #general", "Water the plants every Friday", "Plan Black Friday", "Plan for Friday", "Work until Fri", "Mum's birthday is today", "Notes from last Monday",
    "Update to 1.2.24", "Release 1.2.24", "Support rota 24/7", "Cut the cake 3/4", "Say hello !loudly", "Agree on Friday or Monday", "Book the 12 March room", "Fri standup notes",
  ])("leaves %s alone", (text) => { expect(read(text)).toEqual([text]); });

  it("leaves two days in the title, since it cannot tell which one it is due", () => {
    for (const text of ["Trip Fri - Sun", "Trip Jan 12 - Jan 14", "Trip 12 - 14 Jan", "Party Mon, Tue"]) {
      expect(read(text)).toEqual([text]);
      expect(readQuick(text, c).hint).toMatch(/^Two dates/);
    }
    expect(read("Trip Fri - Sun due Thu")).toEqual(["Trip Fri - Sun", "due:2026-03-12"]);
  });
  it("says why a name or a priority stays in the title, and nothing about a number that is not a date", () => {
    expect(readQuick("Call @bob", c).hint).toBe("Nobody on this board is called “bob”, so it stays in the title.");
    expect(readQuick("Call @Jo", c).hint).toBe("More than one person here is called “Jo”, so it stays in the title.");
    expect(readQuick("Call due 5/3", c).hint).toBe("“5/3” could be two dates, so it stays in the title.");
    expect(readQuick("Call !high", { ...c, priority: null }).hint).toBe("This board has no Priority field, so “!high” stays in the title.");
    expect([readQuick("Cover, 24/7", c).hint, readQuick("Update TypeScript, 5.9", c).hint, readQuick("Call @bob Fri", c).hint]).toEqual([null, null, null]);
  });
  it("tells people who share a name apart by the one that was picked", () => {
    expect(read("Call @Sam Hill")).toEqual(["Call @Sam Hill"]);
    const ctx = { ...c, picked: new Map([["sam hill", "s2"]]) };
    expect(read("Call @Sam Hill !high", undefined, ctx)).toEqual(["Call", "who:s2", "priority:high"]);
    expect(readQuick("Call @Sam Hill", ctx).parts[0]?.label).toBe("Sam Hill · s2@x.test");
  });
});

describe("putting words back", () => {
  it("leaves them in the title where they stood, and what is beside them stays read", () => {
    const text = "Read The Friday @Asha Fri #ops", q = readQuick(text, c);
    const due = q.parts.find((p) => p.kind === "due");
    if (!due) throw new Error("no date");
    const kept = new Set([keepKey(due)]);
    expect(read(text, kept)).toEqual(["Read The Friday Fri", "who:asha", "label:ops"]);
    expect(read("Read The Friday @Asha Fri", kept)).toEqual(["Read The Friday Fri", "who:asha"]);
  });
  it("is forgotten when the words are gone, so they are read again when they come back", () => {
    const kept = new Set(["due:fri"]);
    expect(stillKept("Read Fri now", kept)).toBe(kept);
    expect([...stillKept("Read", kept)]).toEqual([]);
  });
  it("takes a part out of the line for a value chosen another way", () => {
    const text = "Send it !high Fri", p = readQuick(text, c).parts[0];
    expect(p && withoutPart(text, p)).toBe("Send it Fri");
  });
});

describe("completing a word", () => {
  const at = (text: string, ctx = c) => { const x = completionAt(text, text.length, ctx); return x && [x.active, ...x.options.map((o) => (o.fresh ? `+${o.label}` : o.label))]; };
  it("offers people, labels and priorities, and Enter takes the first only once a letter was typed", () => {
    expect(at("Call @")).toEqual([-1, "Ana Silva (you)", "Asha Rao", "Jo Lee", "Jo Park", "Sam Hill · s1@x.test", "Sam Hill · s2@x.test"]);
    expect(at("Call @j")).toEqual([0, "Jo Lee", "Jo Park"]);
    expect(at("Call @m")).toEqual([0, "Ana Silva (you)"]);
    expect(at("Call #")).toEqual([-1, "launch", "Getting started", "ops"]);
    expect(at("Call #st")).toEqual([0, "Getting started", "+st"]);
    expect(at("Call !")).toEqual([-1, "Low", "High", "Drop everything"]);
    expect(at("Call !h")).toEqual([0, "High"]);
  });
  it("offers nothing once the word says it for certain, inside a word, or when nothing fits", () => {
    for (const text of ["Call @Asha", "Call @Asha ", "Call #ops", "Call !high", "Call a@b", "C#", "Call #new", "Call @zz", "Call !", "Call"]) if (text !== "Call !") expect([text, at(text)]).toEqual([text, null]);
    expect(completionAt("Call @As now", 7, c)).toBeNull(); // the caret is inside the word
    expect(at("Call @", { ...c, people: people.slice(0, 1) })).toBeNull(); // a board of one
  });
  it("writes the choice in place of what was typed", () => {
    const text = "Call @as about it", x = completionAt(text, 8, c), o = x?.options[0];
    if (!x || !o) throw new Error("no option");
    expect(complete(text, 8, x, o)).toEqual({ text: "Call @Asha Rao about it", caret: 15 });
  });
});

it("knows the board's labels, the most used first, and its Priority field", () => {
  expect(boardLabels([{ labels: ["b", "a"] }, { labels: ["A ", "c"] }, { labels: ["B", "a"] }])).toEqual(["a", "b", "c"]);
  const def = (id: string, name: string, o: Partial<FieldDef> = {}): FieldDef => ({ id, name, type: "select", options: [{ id: "x", label: "X", color: "gray" }], ...o });
  expect(priorityField([def("size", "Size"), def("f1", "Priority")])?.id).toBe("f1");
  expect(priorityField([def("f1", "Priority", { hidden: true }), def("f2", "Priority", { type: "text" })])).toBeNull();
});
it("says what was read", () => { expect(partsSaid(readQuick("Send it @Asha #ops !high Fri", c).parts)).toBe("For Asha Rao. Label ops. Priority High. Due Fri, Mar 13."); });
