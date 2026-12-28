// Which column of the Board and which status of a made app's record say the same, and what is read out of the room of links.
import { describe, expect, it } from "vitest";
import { MOVED_ON, agree, approvalValue, asOne, changedSince, columnFor, keptLink, linkEntryOf, linksOf, markOf, readRecordApproval, readRecordTask, recordKeyOf, recordOfKey, saysDone, saysDropped, statusFieldOf, statusFor, taskEntry, type BoardColumns, type RecordApproval } from "@mini/types/recordLinks";
import { approvalInShort, approvalLines, askWords, askedBy, pageApproval, waitsFor } from "../src/approvalView";

const board: BoardColumns = { columns: [{ id: "a", name: "To do" }, { id: "b", name: "In progress" }, { id: "c", name: "In review" }, { id: "d", name: "Done" }], done: "d" };
const status = { name: "status", type: "choice", options: ["New", "Doing", "Waiting", "Fixed"] };

describe("the status of a record", () => {
  it("is a choice with a finished option, the one called status first", () => {
    expect(statusFieldOf([{ name: "outcome", type: "choice", options: ["Open", "Closed"] }, status])).toMatchObject({ name: "status", kind: "choice" });
    expect(statusFieldOf([{ name: "outcome", type: "choice", options: ["Open", "Closed"] }])).toMatchObject({ name: "outcome" });
    expect(statusFieldOf([{ name: "size", type: "choice", options: ["S", "M"] }, { name: "done", type: "yesno" }])).toEqual({ name: "done", kind: "yesno" });
    expect(statusFieldOf([{ name: "size", type: "choice", options: ["S", "M"] }, { name: "urgent", type: "yesno" }])).toBeNull();
    expect(saysDone("Not done")).toBe(false);
    expect(saysDone("In_Progress")).toBe(false);
    expect(saysDone("Renewed")).toBe(true);
    expect(saysDone("Bought")).toBe(true);
    expect(saysDone("To buy")).toBe(false);
    expect(saysDone("Not renewing")).toBe(false);
  });
  it("follows the task: the same name first, then finished, new and in work", () => {
    const f = statusFieldOf([status]);
    if (!f) throw new Error("no field");
    expect(["a", "b", "c", "d"].map((c) => statusFor(f, board, c))).toEqual(["New", "Doing", "Doing", "Fixed"]);
    expect(statusFor(f, board, "gone")).toBeNull();
    expect(["New", "Doing", "Waiting", "Fixed", "Other"].map((v) => columnFor(f, board, v))).toEqual(["a", "b", "b", "d", null]);
    const named = statusFieldOf([{ name: "stage", type: "choice", options: ["To do", "In review", "Done"] }]);
    if (!named) throw new Error("no field");
    expect(statusFor(named, board, "c")).toBe("In review");
    expect(columnFor(named, board, "In review")).toBe("c");
  });
  it("never answers what somebody was asked: a request in work still waits for its yes", () => {
    for (const [options, begun] of [[["Waiting", "Approved", "Sent back", "Done"], "Waiting"], [["Open", "Offer", "Closed"], "Open"], [["New", "Interview", "Offer", "Hired"], "Interview"]] as const) {
      const f = statusFieldOf([{ name: "status", type: "choice", options: [...options] }]);
      if (!f) throw new Error("no field");
      expect(statusFor(f, board, "b")).toBe(begun);
      expect(statusFor(f, board, "d")).toBe(options.at(-1));
      // Said in the app, it moves the task all the same, and neither pulls the other back.
      for (const v of options) { const to = columnFor(f, board, v); if (to) expect(agree(f, board, v, to)).toBe(true); }
      expect(agree(f, board, begun, "b")).toBe(true);
    }
  });
  it("is left alone where both already say the same, so neither side pulls the other back", () => {
    const f = statusFieldOf([status]);
    if (!f) throw new Error("no field");
    // "Waiting" went to In progress: the task moving there must not make it "Doing", and In review must not send it back.
    expect(agree(f, board, "Waiting", "b")).toBe(true);
    expect(agree(f, board, "Doing", "c")).toBe(true);
    expect(agree(f, board, "Waiting", "d")).toBe(false);
    // Whatever moves, one step brings them together.
    for (const c of board.columns) for (const v of ["New", "Doing", "Waiting", "Fixed"]) {
      const next = statusFor(f, board, c.id), to = columnFor(f, board, v);
      if (next !== null) expect(agree(f, board, next, c.id)).toBe(true);
      if (to !== null) expect(agree(f, board, v, to)).toBe(true);
    }
  });
  it("goes to a board without a finished column only while it is open", () => {
    const f = { name: "done", kind: "yesno" } as const, open: BoardColumns = { columns: [{ id: "a", name: "Ideas" }], done: "" };
    expect(columnFor(f, open, false)).toBe("a");
    expect(columnFor(f, open, true)).toBeNull();
  });
});

describe("the room of links", () => {
  const on = { table: "issues", id: "r1:x" };
  it("reads a record's key both ways and nothing else as one", () => {
    expect(recordOfKey(recordKeyOf(on))).toEqual(on);
    for (const bad of ["task:1", "record:", "record:issues:", "record:Is Sues:1", "record:issues:a b", 3]) expect(recordOfKey(bad)).toBeNull();
    expect(linkEntryOf(taskEntry(on))).toEqual({ ...on, what: "task" });
    expect(linkEntryOf("sharing")).toBeNull();
  });
  it("takes a teammate's word only in the expected shape", () => {
    const task = { task: "t1", title: "Fix the lamp", column: "To do", done: false, who: "Ben" };
    expect(readRecordTask(keptLink(task))).toEqual(task);
    expect(readRecordTask({ ...task })).toBeNull();
    for (const says of ["New", true]) expect(readRecordTask({ ...keptLink(task), says })).toEqual({ ...task, says });
    for (const says of [3, null, "x".repeat(201)]) expect(readRecordTask({ ...keptLink(task), says })).toEqual(task);
    expect(readRecordTask({ ...keptLink(task), task: "a b" })).toBeNull();
    expect(readRecordTask({ ...keptLink(task), title: "a\u202eb\n", project: 4 })).toEqual({ ...task, title: "a b" });
    expect(readRecordApproval({ v: 1, state: "maybe", by: "Ben" })).toBeNull();
    expect(readRecordApproval({ v: 1, state: "approved", by: "Ben", to: ["Asha", 3, ""] })).toEqual({ state: "approved", by: "Ben", to: ["Asha"] });
    const room: Record<string, unknown> = { [taskEntry(on)]: keptLink(task) };
    expect(linksOf((id) => room[id], on)).toEqual({ task, approval: null });
  });
});

it("an approval goes to a choice that has the words for it", () => {
  const f = [{ name: "decision", type: "choice", options: ["Waiting", "Approved", "Needs changes"] }];
  expect(approvalValue(f, "approved")).toEqual({ field: "decision", value: "Approved" });
  expect(approvalValue(f, "changes")).toEqual({ field: "decision", value: "Needs changes" });
  expect(approvalValue([{ name: "decision", type: "choice", options: ["Waiting", "Approved"] }], "changes")).toBeNull();
  expect(approvalValue([status], "approved")).toBeNull();
});

describe("a status whose finished option has a person's own word", () => {
  const f = statusFieldOf([{ name: "status", type: "choice", options: ["New", "Doing", "Wrapped up"], was: { Done: "Wrapped up" } }]);
  it("still ends with it, and the Board's Done column and it stay one", () => {
    if (!f) throw new Error("no field");
    expect(["a", "b", "d"].map((c) => statusFor(f, board, c))).toEqual(["New", "Doing", "Wrapped up"]);
    expect(columnFor(f, board, "Wrapped up")).toBe("d");
    expect(agree(f, board, "Wrapped up", "b")).toBe(false);
  });
  it("knows what was called off in other languages, and never takes it for open or for something it is not", () => {
    for (const w of ["Cancelled", "Storniert", "Annulée", "Cancelada", "Geannuleerd", "İptal", "Отменено", "रद्द", "キャンセル", "已取消", "Not needed"]) expect([w, saysDropped(w)]).toEqual([w, true]);
    for (const w of ["Open", "Offen", "En cours", "Lost property", "Pendiente", "进行中"]) expect([w, saysDropped(w)]).toEqual([w, false]);
  });
});

it("asked again, a field that says how it was answered waits again", () => {
  const f = [{ name: "decision", type: "choice", options: ["Draft", "Waiting for approval", "Approved", "Needs changes"] }], none = [{ name: "stage", type: "choice", options: ["New", "Approved"] }];
  expect(approvalValue(f, "asked", "Draft")).toEqual({ field: "decision", value: "Waiting for approval" });
  expect(approvalValue(f, "asked", "Waiting for approval")).toBeNull();
  // Without such an option only an old answer is taken away.
  expect(approvalValue(none, "asked", "New")).toBeNull();
  expect(approvalValue(none, "asked", "Approved")).toEqual({ field: "stage", value: "New" });
});

it("an approval finds its option in the app's own language, and under the word a person gave it", () => {
  for (const options of [["Entwurf", "Zur Freigabe", "Genehmigt", "Änderungen nötig"], ["Borrador", "Pendiente", "Aprobado", "Requiere cambios"], ["Черновик", "На согласовании", "Согласовано", "На доработку"], ["ड्राफ़्ट", "लंबित", "स्वीकृत", "बदलाव चाहिए"], ["下書き", "承認待ち", "承認済み", "差し戻し"], ["草稿", "待审批", "已批准", "需修改"]]) {
    const f = [{ name: "status", type: "choice", options }];
    expect([approvalValue(f, "asked", options[0]), approvalValue(f, "approved"), approvalValue(f, "changes")].map((v) => v?.value)).toEqual(options.slice(1));
  }
  const named = [{ name: "stage", type: "choice", options: ["Draft", "With Sara", "Good to go", "Once more"], was: { Pending: "With Sara", Approved: "Good to go", "Needs changes": "Once more" } }];
  expect((["asked", "approved", "changes"] as const).map((s) => approvalValue(named, s, "Draft")?.value)).toEqual(["With Sara", "Good to go", "Once more"]);
  // Turned down is no yes, and a word that only holds one is neither.
  for (const no of ["Abgelehnt", "Nicht genehmigt", "Rechazado", "Отклонено", "却下", "不批准"]) expect(approvalValue([{ name: "status", type: "choice", options: ["Neu", no] }], "approved")).toBeNull();
});

describe("an approval, person by person", () => {
  const value = { name: "Acme", total: 3 }, me = { id: "ben" }, sara = { id: "sara" };
  const kept = { v: 1, state: "asked", by: "Sara Lind", to: ["Ben Ode"], note: "Is the price right?", from: "sara", ask: "m1", people: [{ id: "priya", name: "Priya Shah", said: "good", at: 5, mark: markOf(value) }, { id: "ben", name: "Ben Ode" }] };
  const a = (over: object = {}) => { const r = readRecordApproval({ ...kept, ...over }); if (!r) throw new Error("not read"); return r; };

  it("is read only in the expected shape, and one of an older Mini as it always was", () => {
    expect(a()).toEqual({ ...kept, v: undefined });
    expect(a({ people: [{ id: "a b", name: "x" }, { id: "c", name: "", said: "maybe", note: "n", mark: "m" }, 3], from: 7, any: "yes", but: ["stage", "__proto__ x"] })).toMatchObject({ people: [{ id: "c", name: "A teammate" }], but: ["stage"] });
    const old = a({ people: undefined, from: undefined, ask: undefined });
    expect([approvalLines(old, me, value), waitsFor(old, me), askedBy(old, sara), pageApproval(old, me, value)]).toEqual([[], false, false, { state: "asked", by: "Sara Lind", to: ["Ben Ode"], note: "Is the price right?" }]);
  });
  it("says who approved it and whom it waits for, to each in their own words", () => {
    expect(approvalLines(a(), me, value).map((l) => [l.text, l.yours])).toEqual([["Priya approved it", undefined], ["It waits for your answer", true]]);
    expect(approvalInShort(a(), sara, value)).toBe("Priya approved it. Ben has not answered yet.");
    expect([askWords(a(), me), askWords(a({ any: true }), sara)]).toEqual(["Sara asked for approval: Is the price right?", "You asked for approval: Is the price right? One yes is enough."]);
    expect([waitsFor(a(), me), waitsFor(a(), sara), askedBy(a(), sara), askedBy(a(), me)]).toEqual([true, false, true, false]);
    expect(approvalLines(a({ people: [{ id: "x", name: "Kim Lee" }, { id: "y", name: "Kim Ray", said: "changes", note: "Too high", via: "Helper" }] }), me, value).map((l) => [l.text, l.more])).toEqual([["Kim Lee has not answered yet", undefined], ["Kim Ray asked for changes with Helper", "Too high"]]);
  });
  it("once it is settled nobody is waited for", () => {
    const done = a({ state: "approved" });
    expect([waitsFor(done, me), approvalInShort(done, me, value)]).toEqual([false, "Priya approved it. You did not answer."]);
    expect(approvalInShort(a({ state: "approved", any: true }), me, value)).toBe("Priya approved it.");
  });
  it("says that the record was changed since, by what it says and not by how it is written down", () => {
    expect(changedSince(a(), { total: 3, name: "Acme", updatedAt: 9, extra: "" })).toEqual([]);
    expect(changedSince(a(), { name: "Acme", total: 4 }).map((p) => p.id)).toEqual(["priya"]);
    expect(changedSince(a({ but: ["stage"] }), { ...value, stage: "Approved" })).toEqual([]);
    expect(changedSince(a(), { ...value, "~:s.photos": { t: "Photos", by: "Ben Ode", at: 5 } })).toEqual([]);
    expect(approvalInShort(a(), sara, { name: "Acme", total: 4 })).toBe("Priya approved it. It was changed since. Ben has not answered yet.");
    expect(changedSince(a({ people: [{ id: "p", name: "P", said: "good", mark: MOVED_ON }] }), value)).toHaveLength(1);
  });
  it("gives an app names and words, and nothing of how Mini keeps it", () => {
    const p = pageApproval(a(), me, { name: "Acme" });
    expect(p).toEqual({ state: "asked", by: "Sara Lind", to: ["Ben Ode"], note: "Is the price right?", people: [{ name: "Priya Shah", said: "approved" }, { name: "Ben Ode" }], lines: ["Sara asked for approval: Is the price right?", "Priya approved it: It was changed since.", "It waits for your answer"], yours: true, changed: true });
    expect(JSON.stringify(p)).not.toMatch(/priya"|m1|mark/);
  });
});

describe("what was asked of records that are one now", () => {
  const ask = (o: Partial<RecordApproval>): RecordApproval => ({ state: "asked", by: "Sara Lind", from: "sara", ask: "m1", people: [{ id: "ben", name: "Ben Ode" }], to: ["Ben Ode"], ...o });
  const yes = ask({ state: "approved", by: "Ben Ode", ask: "m2", people: [{ id: "ben", name: "Ben Ode", said: "good", at: 5 }, { id: "kim", name: "Kim Lee" }], any: true });
  it("one that is open comes before one that wants changes, and that before a yes", () => {
    const no = ask({ state: "changes", by: "Kim Lee", note: "Too high", ask: "m3", people: [{ id: "kim", name: "Kim Lee", said: "changes", note: "Too high", at: 9 }], to: [] });
    expect(asOne([yes, no])).toMatchObject({ state: "changes", note: "Too high" });
    const all = asOne([yes, no, ask({})]);
    expect(all).toMatchObject({ state: "asked", ask: "m1", to: ["Ben Ode"] });
    // Ben said yes to the other one, and still has to answer this one.
    expect(all?.people?.map((p) => `${p.name}: ${p.said ?? "waits"}`)).toEqual(["Ben Ode: waits", "Kim Lee: changes"]);
    expect(waitsFor(all, { id: "ben" })).toBe(true);
  });
  it("one alone reads as it did, the same ask twice is one, and none is none", () => {
    expect(asOne([])).toBeNull(); expect(asOne([yes])).toBe(yes); expect(asOne([ask({}), ask({ note: "again" })])).toEqual(ask({}));
  });
  it("of two that are open, the one that waits for the person reading comes first, and one yes is not enough for both", () => {
    const other = ask({ by: "Priya Shah", from: "priya", ask: "m4", note: "And this?", people: [{ id: "kim", name: "Kim Lee" }], to: ["Kim Lee"], any: true });
    expect(asOne([ask({}), other], "kim")).toMatchObject({ ask: "m4", note: "And this?", to: ["Kim Lee", "Ben Ode"] });
    expect(asOne([ask({}), other], "priya")).toMatchObject({ ask: "m4" }); expect(asOne([ask({}), other], "ben")).toMatchObject({ ask: "m1" });
    expect(asOne([other, ask({})], "kim")).not.toHaveProperty("any");
  });
});

it("a record has the task of one that was joined into it, and its own first", () => {
  const task = (id: string) => keptLink({ task: id, title: "Call Acme", column: "To do", done: false });
  const room: Record<string, unknown> = { [taskEntry({ table: "leads", id: "a" })]: task("t1") }, now = (was?: string[]) => linksOf((k) => room[k], { table: "leads", id: "b" }, was).task?.task;
  expect([now(), now(["gone", "a"])]).toEqual([undefined, "t1"]);
  room[taskEntry({ table: "leads", id: "b" })] = task("t2");
  expect(now(["a"])).toBe("t2");
});
