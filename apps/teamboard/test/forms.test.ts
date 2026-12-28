import { describe, expect, it } from "vitest";
import {
  MAX_ASKS, NOTES_MAX, STARTS, answerProblems, askedProblem, askedWith, answersText, blankForm, choicesOf, draftOf, draftProblems, formOf, formProblem, formWords, newAsk, newFormId, readForms, requestKey, requestOf, requestProblem,
  refusalOf, refusalsByTask, refusedOf, requestFor, refusedWords, requestTask, requestsByTask, seenBy, tooLong, untouched, type FormAsk, type FormDraft, type FormEntry, type Refusal, type Refusals, type RequestForm,
} from "../src/forms";

const BY = { id: "ana", name: "Ana" }, COLUMNS = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }], PEOPLE = [{ id: "ana", name: "Ana" }, { id: "priya", name: "Priya" }];
const ASKS: FormAsk[] = [
  { id: "q1", kind: "line", label: "What do you need?", need: true }, { id: "q2", kind: "text", label: "What is it *for*?" }, { id: "q3", kind: "choice", label: "How big?", need: true, choices: ["Small", "Large"] },
  { id: "q4", kind: "due", label: "When?" }, { id: "q5", kind: "yes", label: "Is it public?" }, { id: "q6", kind: "date", label: "When did it start?" },
];
const form = (o: Partial<FormEntry> = {}): FormEntry => ({ v: 1, name: "Design request", asks: ASKS, by: BY, at: 5, ...o });
const ID = "form.design-1";
const draft = (o: Partial<FormDraft> = {}): FormDraft => ({ ...blankForm(), name: "Design request", ...o });
const at = { columns: COLUMNS, people: PEOPLE };

describe("what the room holds", () => {
  it("takes a form and gives a reason for anything else", () => {
    expect(formProblem(ID, form())).toBeNull();
    expect(formProblem(newFormId(), form({ about: "For designers", column: COLUMNS[1], give: PEOPLE[1], label: "Request", shut: true }))).toBeNull();
    const bad: [string, unknown][] = [
      ["design", form()], [ID, null], [ID, { ...form(), v: 2 }], [ID, form({ name: "" })], [ID, form({ name: " Design" })], [ID, form({ name: "x".repeat(61) })], [ID, form({ asks: [] })],
      [ID, form({ asks: ASKS.slice(1) })], [ID, form({ asks: [ASKS[0], ASKS[0]] as FormAsk[] })], [ID, form({ asks: [{ id: "q1", kind: "line", label: "What?" }] })],
      [ID, form({ asks: [...ASKS, { id: "q9", kind: "due", label: "And when?" }] })], [ID, form({ asks: [ASKS[0] as FormAsk, { id: "q2", kind: "choice", label: "Which?", choices: [] }] })],
      [ID, form({ asks: [ASKS[0] as FormAsk, { id: "q2", kind: "choice", label: "Which?", choices: ["A", "A"] }] })], [ID, form({ asks: [ASKS[0] as FormAsk, { id: "q2", kind: "line", label: "Which?", choices: ["A"] }] })],
      [ID, form({ asks: Array.from({ length: MAX_ASKS + 1 }, (_, i) => ({ ...(ASKS[0] as FormAsk), id: `q${i}` })) })], [ID, form({ at: Number.NaN })], [ID, { ...form(), by: "ana" }], [ID, { ...form(), shut: false }], [ID, { ...form(), column: "todo" }],
    ];
    for (const [id, value] of bad) expect(formProblem(id, value), JSON.stringify(value)?.slice(0, 80)).toBeTypeOf("string");
  });
  it("reads forms by name, those that take no requests last, and leaves out what is no form", () => {
    expect(readForms([{ id: "form.bbbbbb", value: form({ name: "B" }) }, { id: "form.cccccc", value: form({ name: "A", shut: true }) }, { id: "form.aaaaaa", value: form({ name: "C" }) }, { id: "form.dddddd", value: 4 }]).map((f) => f.name)).toEqual(["B", "C", "A"]);
  });
  it("believes only the person themself about who asked", () => {
    const mine = requestOf("t1", "ana", { id: ID, name: "Design request" }, 7);
    expect(mine && requestProblem(requestKey("t1"), mine)).toBeNull();
    expect(requestProblem(requestKey("t2"), mine)).not.toBeNull();
    expect(requestOf("a b", "ana", { id: ID, name: "x" }, 7)).toBeNull();
    const read = requestsByTask([{ id: "r:t1", value: mine, by: "acct/ana" }, { id: "r:t2", value: { ...mine, task: "t2" }, by: "priya" }]);
    expect([...read.keys()]).toEqual(["t1"]);
    // A teammate's word about somebody else's task is not said in that person's name.
    expect([askedWith(read, { id: "t1", createdBy: { id: "acct/ana" } }), askedWith(read, { id: "t1", createdBy: { id: "priya" } }), askedWith(read, { id: "t2", createdBy: { id: "ana" } })]).toEqual(["Design request", undefined, undefined]);
    expect(requestFor(read, { id: "t1", createdBy: { id: "acct/ana" } })?.person).toBe("ana");
    expect([requestFor(read, { id: "t1", createdBy: { id: "priya" } }), requestFor(read, { id: "t1" })]).toEqual([undefined, undefined]);
  });
});

describe("a request that is turned down", () => {
  const NOW = 90 * 86_400_000, asked = requestsByTask([{ id: "r:t1", value: requestOf("t1", "ana", { id: ID, name: "Design request" }, 5), by: "ana" }]);
  const no = (o: Partial<Refusal> = {}, by = "priya") => refusalsByTask([{ id: "no:t1", value: { ...refusalOf({ id: "t1", title: "A logo" }, "No  budget.\n", { id: "priya", name: "Priya" }, NOW - 1), ...o }, by }]);
  const rows = (r: Refusals, me = "ana", there = false, now = NOW) => refusedOf(asked, r, me, () => there, now);
  it("is read by whoever asked, with the reason, for a month and while the task is gone", () => {
    expect(rows(no())).toMatchObject([{ task: "t1", title: "A logo", form: "Design request", at: 5, no: { why: "No budget." } }]);
    expect(rows(no()).map((r) => refusedWords(r.no))).toEqual(["Priya: “No budget.”"]);
    expect([rows(no(), "ben"), rows(no(), "ana", true), rows(no(), "ana", false, NOW + 31 * 86_400_000)]).toEqual([[], [], []]);
  });
  it("counts only in the hand of the person it names, and is no request of its own", () => {
    expect([no({}, "ben").size, no({ why: "x".repeat(501) }).size, no({ task: "t2" }).size]).toEqual([0, 0, 0]);
    expect(requestsByTask([{ id: "no:t1", value: no().get("t1"), by: "priya" }]).size).toBe(0);
    expect([askedProblem("no:t1", no().get("t1")), askedProblem("r:t1", asked.get("t1")), askedProblem("r:t1", no().get("t1"))]).toEqual([null, null, expect.any(String)]);
    expect(refusalOf({ id: "t1", title: "A" }, "  ", { id: "p", name: "" }, 1)).toEqual({ t: "no", v: 1, task: "t1", title: "A", by: { id: "p", name: "" }, at: 1 });
  });
});

describe("making a form", () => {
  it("starts with one question, the title, and says what is missing where it is missing", () => {
    expect(Object.keys(draftProblems(blankForm(), []))).toEqual(["name"]);
    const pick = { ...newAsk([{ id: "q1" }], "choice"), label: "How soon?", choices: "Today\n\n" };
    expect(draftProblems(draft({ asks: [...blankForm().asks, pick, { ...newAsk([{ id: "q1" }, { id: "q2" }]) }] }), [])).toEqual({ q2: expect.stringContaining("two choices"), q3: expect.stringContaining("Write the question") });
    const there = { ...form(), id: ID } as RequestForm;
    expect(draftProblems(draft({ name: "design  REQUEST" }), [there]).name).toContain("this name");
    expect(draftProblems(draft(), [there], ID)).toEqual({});
  });
  it("makes an entry the room takes, and the same draft again from it", () => {
    const d = draft({ about: " For designers ", asks: [...blankForm().asks, { id: "q2", kind: "choice", label: "How big?", need: true, choices: "Small\nLarge\nSmall", tag: true }, { id: "q3", kind: "yes", label: "Public?", need: true, choices: "x", tag: true }], column: "doing", give: "priya", label: "Request" });
    const f = formOf(d, { ...at, by: BY, at: 9 });
    expect(formProblem(ID, f)).toBeNull();
    expect(f).toMatchObject({ about: "For designers", column: COLUMNS[1], give: PEOPLE[1], label: "Request", asks: [{ kind: "line", need: true }, { choices: ["Small", "Large"], need: true, tag: true }, { kind: "yes" }] });
    expect(f.asks[2]).toEqual({ id: "q3", kind: "yes", label: "Public?" });
    expect(formOf(draftOf(f), { ...at, by: BY, at: 9 })).toEqual(f);
  });
  it("keeps a person who left the board named until somebody changes it, and stays shut while it is edited", () => {
    const was = form({ give: { id: "gone", name: "Omar" }, shut: true });
    expect(formOf(draftOf(was), { ...at, was, by: BY, at: 9 })).toMatchObject({ give: { id: "gone", name: "Omar" }, shut: true });
    expect(formOf({ ...draftOf(was), give: "" }, { ...at, was, by: BY, at: 9 }).give).toBeUndefined();
  });
  it("says which label the board would not take, before a request fails on it", () => {
    const ask = (choices: string, tag = true) => draftProblems(draft({ asks: [...blankForm().asks, { ...newAsk([{ id: "q1" }], "choice"), label: "How bad?", choices, tag }] }), []).q2;
    expect(ask("I cannot work\nIt can wait")).toBeUndefined();
    expect(ask("I cannot do any work at all\nIt can wait")).toContain("24 characters");
    expect(ask("I cannot do any work at all\nIt can wait", false)).toBeUndefined();
    expect([ask("Blocked\nFine"), ask("Now, please\nLater")]).toEqual([expect.stringContaining("a meaning of its own"), expect.stringContaining("a comma")]);
    expect(draftProblems(draft({ label: "Design, brand" }), []).label).toContain("a comma");
  });
  it("never gives two questions one id, and reads choices one a line", () => {
    const asks = [{ id: "q1" }, { id: "q3" }];
    expect(newAsk(asks).id).toBe("q4");
    expect(newAsk([{ id: "q1" }, { id: "q2" }, { id: "q4" }]).id).toBe("q5");
    expect(choicesOf(" A \n\nB\nA")).toEqual(["A", "B"]);
  });
});

describe("filling one in", () => {
  it("asks for what is needed, and for a due date that has not passed", () => {
    expect(Object.keys(answerProblems(form(), {}, "2026-12-24"))).toEqual(["q1", "q3"]);
    expect(answerProblems(form(), { q1: " ", q3: "Huge", q4: "2026-12-23" }, "2026-12-24")).toEqual({ q1: expect.any(String), q3: "Pick one.", q4: expect.stringContaining("passed") });
    expect(answerProblems(form(), { q1: "A logo", q3: "Small", q4: "2026-12-24", q6: "2020-01-01" }, "2026-12-24")).toEqual({});
  });
  it("makes the title of the first answer and the notes of the others", () => {
    const { task, column, give } = requestTask(form({ column: COLUMNS[1], give: PEOPLE[1], label: "Request" }), { q1: " A  logo ", q2: "The launch\npage", q3: "Small", q4: "2027-01-02", q5: "yes", q6: "2026-12-01" }, at);
    expect(task).toMatchObject({ title: "A logo", column: "doing", assignee: "user:priya", due: "2027-01-02", labels: ["Request"] });
    expect(task.notes).toBe("What is it *for*?\nThe launch\npage\n\nHow big?\nSmall\n\nWhen?\n2 January 2027\n\nIs it public?\nYes\n\nWhen did it start?\n1 December 2026\n\nAsked with the form “Design request”.");
    expect([column?.name, give?.name]).toEqual(["Doing", "Priya"]);
  });
  it("puts what was picked on the card when the form says so, once", () => {
    const asks = ASKS.map((a) => (a.id === "q3" ? { ...a, tag: true as const } : a));
    expect(requestTask(form({ asks, label: "Request" }), { q1: "A logo", q3: "Small" }, at).task.labels).toEqual(["Request", "Small"]);
    expect(requestTask(form({ asks, label: "small" }), { q1: "A logo", q3: "Small" }, at).task.labels).toEqual(["small"]);
    expect([formProblem(ID, form({ asks })), formProblem(ID, form({ asks: [{ ...(ASKS[0] as FormAsk), tag: true }] }))]).toEqual([null, "only a list has choices"]);
  });
  it("gives the task a label it can take, also from a form saved when a label could be longer", () => {
    const long = "Marketing and brand requests, 2027", saved = form({ label: long });
    expect(readForms([{ id: ID, value: saved }])[0]?.label).toBe(long);
    expect(requestTask(saved, { q1: "A logo", q3: "Small" }, at).task.labels).toEqual(["Marketing and brand requ"]);
    expect(draftOf(saved).label).toBe("Marketing and brand requ");
    expect(formOf(draft({ label: long }), { ...at, by: BY, at: 6 }).label).toHaveLength(24);
  });
  it("goes to the first column and to nobody when what the form named has gone, and leaves out what was not answered", () => {
    const { task } = requestTask(form({ column: { id: "old", name: "Old" }, give: { id: "gone", name: "Omar" } }), { q1: "A logo", q3: "Large" }, at);
    expect(task).toMatchObject({ column: "todo" });
    expect(task.assignee ?? task.due ?? task.labels).toBeUndefined();
    expect(answersText(form(), { q1: "A logo", q3: "Large" })).toBe("How big?\nLarge\n\nIs it public?\nNo\n\nAsked with the form “Design request”.");
  });
  it("says when the answers are longer than a task can hold", () => {
    expect(tooLong("x".repeat(NOTES_MAX))).toBe("");
    expect(tooLong("x".repeat(NOTES_MAX + 5))).toContain("5 characters");
  });
  it("says where it goes and who reads it", () => {
    expect(formWords(form({ give: PEOPLE[1] }), at)).toBe("6 questions · Goes to To do · Given to Priya");
    expect(seenBy("Launch")).toBe("Everyone who can open the Launch board will see your answers, guests and view-only people included. Nobody else will.");
  });
});

describe("ready-made forms", () => {
  it("can each be saved as they are", () => {
    for (const { draft: d } of STARTS) {
      expect([draftProblems(d, []), formProblem(ID, formOf(d, { ...at, by: BY, at: 5 }))]).toEqual([{}, null]);
      expect([untouched(d), untouched({ ...d, name: `${d.name} two` })]).toEqual([true, false]);
    }
  });
});
