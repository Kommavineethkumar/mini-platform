// Which column of the Board and which status of a made app's record say the same, and what is read out of the room of links.
import { describe, expect, it } from "vitest";
import { agree, approvalValue, columnFor, keptLink, linkEntryOf, linksOf, readRecordApproval, readRecordTask, recordKeyOf, recordOfKey, saysDone, saysDropped, statusFieldOf, statusFor, taskEntry, type BoardColumns } from "@mini/types/recordLinks";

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
