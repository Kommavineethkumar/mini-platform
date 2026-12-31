import { describe, expect, it } from "vitest";
import { changedAt, EditLog } from "../src/editLog";

const log = () => { const l = new EditLog(); l.at("n1", "one\ntwo"); return l; };

describe("undo in a note others write in", () => {
  it("takes out my edit and leaves theirs, and redo puts mine back", () => {
    const l = log();
    l.typed("one\ntwo", "one mine\ntwo", 0);
    expect(l.undo("one mine\ntwo theirs")).toEqual({ ok: true, text: "one\ntwo theirs" });
    expect(l.redo("one\ntwo theirs")).toEqual({ ok: true, text: "one mine\ntwo theirs" });
  });
  it("one burst of typing is one step, a pause starts another", () => {
    const l = log();
    l.typed("one\ntwo", "one a\ntwo", 0);
    l.typed("one a\ntwo", "one ab\ntwo", 100);
    l.typed("one ab\ntwo", "one ab\ntwo c", 5_000);
    expect(l.undo("one ab\ntwo c")).toEqual({ ok: true, text: "one ab\ntwo" });
    expect(l.undo("one ab\ntwo")).toEqual({ ok: true, text: "one\ntwo" });
    expect(l.undo("one\ntwo")).toEqual({ ok: false, why: "nothing" });
  });
  it("never writes over words they changed since", () => {
    const l = log();
    l.typed("one\ntwo", "one\ntwenty", 0);
    expect(l.undo("one\nthirty")).toEqual({ ok: false, why: "changed" });
  });
  it("another note starts afresh; a new note keeps its steps as it gets its id", () => {
    const l = log();
    l.typed("one\ntwo", "one\ntwo x", 0);
    l.at("n2", "other");
    expect(l.undo("other")).toEqual({ ok: false, why: "nothing" });
    const fresh = new EditLog();
    fresh.at("new", "");
    fresh.typed("", "hello", 0);
    fresh.at("n3", "hello");
    expect(fresh.undo("hello")).toEqual({ ok: true, text: "" });
  });
  it("each note has its own steps, there again when the person comes back, until other notes are read", () => {
    const l = log();
    l.typed("one\ntwo", "one\ntwo three", 0);
    l.at("n2", "other");
    expect([l.any, l.undo("other")]).toEqual([false, { ok: false, why: "nothing" }]);
    l.typed("other", "other words", 10);
    l.at("n1", "one\ntwo three\ntheirs");
    expect(l.undo("one\ntwo three\ntheirs")).toEqual({ ok: true, text: "one\ntwo\ntheirs" });
    l.forget(); l.at("n2", "other words");
    expect(l.any).toBe(false);
  });
  it("a paste, a format or a line added is a step of its own, however quickly it follows the typing", () => {
    const l = log();
    l.typed("one\ntwo", "one\ntwoa", 0); l.typed("one\ntwoa", "one\ntwoab", 50);
    l.typed("one\ntwoab", "**one**\ntwoab", 100); l.typed("**one**\ntwoab", "**one**\ntwoabc", 150);
    expect(["**one**\ntwoabc", "**one**\ntwoab", "one\ntwoab"].map((t) => { const u = l.undo(t); return u.ok && u.text; })).toEqual(["**one**\ntwoab", "one\ntwoab", "one\ntwo"]);
  });
  it("a word put together with an input method is one step, whatever it was on the way", () => {
    const l = log();
    l.typed("one\ntwo", "one\ntwo\u306b", 0, "begins"); l.typed("one\ntwo\u306b", "one\ntwo\u306b\u307b\u3093\u3054", 2_000, "goes on"); l.typed("one\ntwo\u306b\u307b\u3093\u3054", "one\ntwo\u65e5\u672c\u8a9e", 5_000, "goes on");
    l.typed("one\ntwo\u65e5\u672c\u8a9e", "one\ntwo\u65e5\u672c\u8a9e\u306f", 5_100, "begins");
    expect(l.undo("one\ntwo\u65e5\u672c\u8a9e\u306f")).toEqual({ ok: true, text: "one\ntwo\u65e5\u672c\u8a9e" });
    expect(l.undo("one\ntwo\u65e5\u672c\u8a9e")).toEqual({ ok: true, text: "one\ntwo" });
  });
  it("follows the text box where that took a step back or forward by itself", () => {
    const l = log();
    l.typed("one\ntwo", "one\ntwo pasted", 0);
    l.stepped("one\ntwo pasted", "one\ntwo", false, 10);
    expect(l.undo("one\ntwo")).toEqual({ ok: false, why: "nothing" });
    l.stepped("one\ntwo", "one\ntwo pasted", true, 20);
    expect(l.undo("one\ntwo pasted")).toEqual({ ok: true, text: "one\ntwo" });
    expect(l.redo("one\ntwo")).toEqual({ ok: true, text: "one\ntwo pasted" });
    // A step the box makes smaller than mine is an edit like any other.
    l.stepped("one\ntwo pasted", "one\ntwo pas", false, 5_000);
    expect(l.undo("one\ntwo pas")).toEqual({ ok: true, text: "one\ntwo pasted" });
  });
  it("keeps fewer steps of a very long note, and always the last", () => {
    const l = log(), long = (n: number) => `${"x".repeat(3_000_000)}\n${n} words`;
    for (let n = 1; n < 6; n++) l.typed(long(n - 1), long(n), n * 1_000);
    expect(l.undo(long(5))).toEqual({ ok: true, text: long(4) });
    expect(l.undo(long(4)).ok).toBe(true);
    expect([l.undo(long(3)).ok, l.undo(long(2)).ok, l.undo(long(1)).ok]).toContain(false);
  });
  it("the caret goes behind what changed", () => {
    expect(changedAt("one two", "one big two")).toBe("one big".length);
    expect(changedAt("one big two", "one two")).toBe("one".length);
  });
});
