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
  it("the caret goes behind what changed", () => {
    expect(changedAt("one two", "one big two")).toBe("one big".length);
    expect(changedAt("one big two", "one two")).toBe("one".length);
  });
});
