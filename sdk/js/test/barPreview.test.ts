// The bar knows the pane, a dry run in the pane (CONTRACT § 5): the SDK answers `bar.preview`, takes the drawing away on
// `bar.preview.end`, on the next ask and when the handler goes, and the shared parsers drop anything that is not plain.
import { describe, expect, it, vi } from "vitest";
import { makeBar } from "../src/barPreview";
import { cleanBarPreviewLabel, parseBarPreviewAsk, parseBarPreviewEnd, parseBarPreviewShown } from "@mini/types/barPreview";

function rig() {
  const subs = new Map<string, (m: Record<string, unknown>) => void>();
  const post = vi.fn();
  const bar = makeBar({ onBridge: (t, cb) => { subs.set(t, cb); }, post });
  const send = (type: string, m: Record<string, unknown>) => subs.get(type)?.(m);
  return { bar, post, send, subs };
}

describe("parsers", () => {
  it("takes a plain ask and refuses anything structured or too big", () => {
    expect(parseBarPreviewAsk({ seq: 1, action: "notes.create.v1", input: { text: "Ring buffers", pinned: true, limit: 3 } }))
      .toEqual({ seq: 1, action: "notes.create.v1", input: { text: "Ring buffers", pinned: true, limit: 3 } });
    expect(parseBarPreviewAsk({ seq: 1, action: "notes.create.v1", input: { text: { nested: 1 } } })).toBeNull();
    expect(parseBarPreviewAsk({ seq: 1, action: "notes.create.v1", input: { text: "x".repeat(2001) } })).toBeNull();
    expect(parseBarPreviewAsk({ seq: 1, action: "notes.create.v1", input: { "bad key": "x" } })).toBeNull();
    expect(parseBarPreviewAsk({ seq: 1, action: "notes.create.v1", input: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, i])) })).toBeNull();
    expect(parseBarPreviewAsk({ seq: -1, action: "a", input: {} })).toBeNull();
    expect(parseBarPreviewAsk({ seq: 1, action: "has space", input: {} })).toBeNull();
    expect(parseBarPreviewEnd({ seq: 4 })).toEqual({ seq: 4 });
    expect(parseBarPreviewEnd({ seq: "4" })).toBeNull();
  });
  it("keeps an answer but drops a label that is not one clean line", () => {
    expect(parseBarPreviewShown({ seq: 2, shown: true, label: " 2 notes match " })).toEqual({ type: "bar.preview.shown", seq: 2, shown: true, label: "2 notes match" });
    expect(parseBarPreviewShown({ seq: 2, shown: true, label: "two\nlines" })).toEqual({ type: "bar.preview.shown", seq: 2, shown: true });
    expect(parseBarPreviewShown({ seq: 2, shown: false, label: "ignored" })).toEqual({ type: "bar.preview.shown", seq: 2, shown: false });
    expect(parseBarPreviewShown({ seq: 2 })).toBeNull();
    expect(cleanBarPreviewLabel("x".repeat(121))).toBeNull();
    expect(cleanBarPreviewLabel("a‮b")).toBeNull();
  });
});

describe("mini.bar.onPreview", () => {
  it("stays silent until an app asks to draw, then answers each ask", () => {
    const r = rig();
    expect(r.subs.size).toBe(0);
    const end = vi.fn();
    const handler = vi.fn(() => ({ end, label: "A new note at the top" }));
    r.bar.onPreview(handler);
    r.send("bar.preview", { seq: 3, action: "notes.create.v1", input: { text: "Ring" } });
    expect(handler).toHaveBeenCalledWith({ action: "notes.create.v1", input: { text: "Ring" } });
    expect(r.post).toHaveBeenLastCalledWith("bar.preview.shown", { seq: 3, shown: true, label: "A new note at the top" });
    r.send("bar.preview.end", { seq: 3 });
    expect(end).toHaveBeenCalledTimes(1);
    r.send("bar.preview.end", { seq: 3 });
    expect(end).toHaveBeenCalledTimes(1);
  });
  it("answers not shown when the handler draws nothing, throws, or the ask is malformed", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = rig();
    r.bar.onPreview(() => null);
    r.send("bar.preview", { seq: 1, action: "notes.search.v1", input: {} });
    expect(r.post).toHaveBeenLastCalledWith("bar.preview.shown", { seq: 1, shown: false });
    r.bar.onPreview(() => { throw new Error("no"); });
    r.send("bar.preview", { seq: 2, action: "notes.search.v1", input: {} });
    expect(r.post).toHaveBeenLastCalledWith("bar.preview.shown", { seq: 2, shown: false });
    r.post.mockClear();
    r.send("bar.preview", { seq: 3, action: "notes.search.v1", input: { q: [1] } });
    expect(r.post).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
  it("takes the old drawing away on the next ask, ignores an older end and ends when the handler goes", () => {
    const r = rig();
    const ends: string[] = [];
    const off = r.bar.onPreview(({ input }) => () => { ends.push(String(input.text)); });
    r.send("bar.preview", { seq: 1, action: "a.b", input: { text: "one" } });
    r.send("bar.preview", { seq: 2, action: "a.b", input: { text: "two" } });
    expect(ends).toEqual(["one"]);
    r.send("bar.preview.end", { seq: 1 });
    expect(ends).toEqual(["one"]);
    off();
    expect(ends).toEqual(["one", "two"]);
    r.send("bar.preview", { seq: 3, action: "a.b", input: { text: "three" } });
    expect(r.post).toHaveBeenLastCalledWith("bar.preview.shown", { seq: 3, shown: false });
  });
  it("hands the handler a frozen copy, so it cannot change what the shell sent", () => {
    const r = rig();
    let seen: Record<string, unknown> | null = null;
    r.bar.onPreview(({ input }) => { seen = input as Record<string, unknown>; return null; });
    r.send("bar.preview", { seq: 1, action: "a.b", input: { text: "x" } });
    expect(Object.isFrozen(seen)).toBe(true);
  });
});
