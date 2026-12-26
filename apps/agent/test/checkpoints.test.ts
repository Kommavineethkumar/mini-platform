// AGT-22 Checkpoint and rewind, the model (core/checkpoints.ts): the chat's turns as a picker, with the files each turn's
// runs wrote and the checkpoints the person named; adding, renaming and forgetting a named checkpoint; and the timeline
// listing them. Pure: nothing here touches a file.
import { describe, expect, it } from "vitest";
import { addMark, checkpointPicker, cleanMarkLabel, defaultMarkLabel, MARK_LABEL_MAX, MAX_MARKS, removeMark, visibleMarks } from "../src/core/checkpoints";
import type { ChatMark, Conversation, ConvItem, FileSnapshot, Run, Step } from "../src/core/types";
import { chatTimeline } from "../src/ui/timeline";

const user = (id: string, text: string, at = 1): ConvItem => ({ kind: "user", id, text, at });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const tool = (id: string, action: string, o: Partial<Step> = {}): Step => ({ id, kind: "tool", action, title: `Step ${id}`, status: "ok", startedAt: 1, endedAt: 2, ...o });
const run = (id: string, steps: Step[] = []): Run => ({
  id, conversationId: "conv_1", title: id, prompt: id, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps, segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
});
const snap = (path: string, at: number, o: Partial<FileSnapshot> = {}): FileSnapshot => ({ action: "editor.write.v1", app: "dev.mini.editor", path, existed: true, beforeContent: "a", afterContent: "b", at, ...o });
const mark = (id: string, afterItemId: string, at: number, label = id): ChatMark => ({ id, label, afterItemId, at });

const chat = (o: Partial<Conversation> = {}): Conversation => ({
  id: "conv_1", title: "Q3", createdAt: 1, updatedAt: 1, history: [],
  items: [user("m1", "Check the Q3 invoices"), runItem("i1", "r1"), user("m2", "Fix the budget rows"), runItem("i2", "r2"), user("m3", "Move the old files"), runItem("i3", "r3"), runItem("i3b", "r3b")],
  checkpoints: [
    { id: "cp2", runId: "r2", label: "r2", itemCount: 3, historyLength: 0, createdAt: 2, files: [snap("finance/q3.csv", 5), snap("budgets.md", 6), snap("finance/q3.csv", 7)] },
    { id: "cp3", runId: "r3", label: "r3", itemCount: 5, historyLength: 0, createdAt: 3, files: [snap("archive/a.csv", 8, { existed: false }), { action: "notes.update.v1", app: "dev.mini.notes", id: "n1", existed: true, beforeContent: "x", at: 9 }, { action: "notes.update.v1", app: "dev.mini.notes", existed: true, at: 10 }] },
  ],
  ...o,
});
const runs: Record<string, Run> = {
  r1: run("r1"),
  r2: run("r2", [tool("w", "editor.write.v1", { risk: "write_local" })]),
  r3: run("r3", [tool("w", "editor.write.v1", { risk: "write_local" })]),
  // A second run in turn 3 wrote a file, but no checkpoint of it is kept.
  r3b: run("r3b", [tool("w", "editor.write.v1", { risk: "write_local" })]),
};

describe("checkpoint picker: the turns", () => {
  it("lists each turn with the files its runs wrote, once each, and where going back to after it goes", () => {
    const p = checkpointPicker(chat(), runs);
    expect(p.turns.map((t) => [t.turn, t.itemId, t.text, t.files, t.untracked, t.rewindItemId])).toEqual([
      [1, "m1", "Check the Q3 invoices", [], false, "m2"],
      [2, "m2", "Fix the budget rows", ["finance/q3.csv", "budgets.md"], false, "m3"],
      // The newest turn is where the chat is now: nothing after it to rewind to.
      [3, "m3", "Move the old files", ["archive/a.csv", "a note"], true, undefined],
    ]);
    expect(p.firstItemId).toBe("m1");
    expect(p.before).toEqual([]);
  });

  it("is empty for a chat with no message yet", () => {
    const p = checkpointPicker(chat({ items: [], checkpoints: [] }), {});
    expect(p).toEqual({ turns: [], before: [] });
  });

  it("puts each named checkpoint in the turn it was added in, and one before the first message before the turns", () => {
    const greeting: ConvItem = { kind: "note", id: "hello", text: "Hi, I'm the finance bot.", at: 0 };
    const c = chat({ items: [greeting, ...chat().items], marks: [mark("k3", "i3b", 30), mark("k1", "i1", 10), mark("k0", "hello", 1), mark("k2", "m2", 20)] });
    const p = checkpointPicker(c, runs);
    expect(p.before.map((m) => m.id)).toEqual(["k0"]);
    expect(p.turns.map((t) => t.marks.map((m) => m.id))).toEqual([["k1"], ["k2"], ["k3"]]);
  });

  it("hides a checkpoint whose point is not in the thread shown now (another branch), without dropping it", () => {
    const c = chat({ marks: [mark("gone", "elsewhere", 5), mark("k1", "i1", 10)] });
    expect(visibleMarks(c).map((m) => m.id)).toEqual(["k1"]);
    expect(checkpointPicker(c, runs).turns[0]?.marks.map((m) => m.id)).toEqual(["k1"]);
    expect(c.marks?.map((m) => m.id)).toEqual(["gone", "k1"]);
  });
});

describe("checkpoint picker: Add a checkpoint", () => {
  it("marks the end of the thread, with the person's name folded and cut, or a default name", () => {
    const c = chat();
    const r = addMark(c, "  Before   the agent\nedits ", { id: "k1", now: 100 });
    expect(r).toEqual({ ok: true, renamed: false, mark: { id: "k1", label: "Before the agent edits", afterItemId: "i3b", at: 100 } });
    expect(c.marks).toEqual([{ id: "k1", label: "Before the agent edits", afterItemId: "i3b", at: 100 }]);
    expect(defaultMarkLabel(c)).toBe("After: Move the old files");
    expect(cleanMarkLabel("x".repeat(MARK_LABEL_MAX + 10))).toHaveLength(MARK_LABEL_MAX);
    expect(cleanMarkLabel("   ")).toBe("");
    const other = chat({ items: chat().items.slice(0, 2) });
    expect(addMark(other, "   ", { id: "k2", now: 1 })).toMatchObject({ ok: true, mark: { label: "After: Check the Q3 invoices", afterItemId: "i1" } });
  });

  it("renames the checkpoint already at this point instead of adding a second one", () => {
    const c = chat();
    addMark(c, "First", { id: "k1", now: 1 });
    const again = addMark(c, "Second", { id: "k2", now: 2 });
    expect(again).toMatchObject({ ok: true, renamed: true, mark: { id: "k1", label: "Second" } });
    expect(c.marks).toHaveLength(1);
  });

  it("refuses an empty chat, and keeps at most MAX_MARKS, dropping the oldest", () => {
    const empty = chat({ items: [] });
    expect(addMark(empty, "x", { id: "k", now: 1 })).toEqual({ ok: false, reason: "empty" });
    expect(empty.marks).toBeUndefined();
    expect(defaultMarkLabel(empty)).toBe("Start of the chat");
    const c = chat({ marks: Array.from({ length: MAX_MARKS }, (_, i) => mark(`old${i}`, `gone${i}`, i)) });
    addMark(c, "New", { id: "new", now: 999 });
    expect(c.marks).toHaveLength(MAX_MARKS);
    expect(c.marks?.[0]?.id).toBe("old1");
    expect(c.marks?.[MAX_MARKS - 1]?.id).toBe("new");
  });

  it("forgets one checkpoint and nothing else", () => {
    const c = chat({ marks: [mark("k1", "i1", 1), mark("k2", "i2", 2)] });
    expect(removeMark(c, "nope")).toBe(false);
    expect(removeMark(c, "k1")).toBe(true);
    expect(c.marks?.map((m) => m.id)).toEqual(["k2"]);
    expect(removeMark(c, "k2")).toBe(true);
    expect(c.marks).toBeUndefined();
    expect(c.items).toHaveLength(7);
    expect(c.checkpoints).toHaveLength(2);
  });
});

describe("checkpoint picker: the timeline", () => {
  it("lists the named checkpoints shown in the thread, at their item", () => {
    const events = chatTimeline(chat({ marks: [mark("k1", "i1", 1.5, "Asked"), mark("gone", "elsewhere", 2)] }), runs);
    const named = events.filter((e) => e.id === "k1" || e.id === "gone");
    expect(named).toEqual([{ id: "k1", kind: "checkpoint", at: 1.5, label: "Saved point: Asked", detail: "Saved by you", itemId: "i1" }]);
  });
});
