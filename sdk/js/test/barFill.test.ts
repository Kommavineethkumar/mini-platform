// The bar knows the pane, filled in from the pane (CONTRACT § 5): the SDK answers `bar.fill` with only the fields asked for,
// plain values only, and the shared parsers drop anything that is not plain or not clean.
import { describe, expect, it, vi } from "vitest";
import { makeBar } from "../src/barPreview";
import { barFillValue, cleanBarFillLabel, parseBarFillAsk, parseBarFillShown } from "@mini/types/barFill";

function rig() {
  const subs = new Map<string, (m: Record<string, unknown>) => void>();
  const post = vi.fn();
  const bar = makeBar({ onBridge: (t, cb) => { subs.set(t, cb); }, post });
  const send = (type: string, m: Record<string, unknown>) => subs.get(type)?.(m);
  return { bar, post, send, subs };
}

describe("fill parsers", () => {
  it("takes a plain ask and refuses a malformed one", () => {
    expect(parseBarFillAsk({ seq: 1, action: "terminal.input.v1", fields: ["sessionId", "data", "sessionId"] })).toEqual({ seq: 1, action: "terminal.input.v1", fields: ["sessionId", "data"] });
    expect(parseBarFillAsk({ seq: 1, action: "terminal.input.v1", fields: [] })).toBeNull();
    expect(parseBarFillAsk({ seq: 1, action: "terminal.input.v1", fields: ["bad key"] })).toBeNull();
    expect(parseBarFillAsk({ seq: 1, action: "terminal.input.v1", fields: Array.from({ length: 9 }, (_, i) => `k${i}`) })).toBeNull();
    expect(parseBarFillAsk({ seq: 1, action: "has space", fields: ["a"] })).toBeNull();
    expect(parseBarFillAsk({ seq: -1, action: "a", fields: ["a"] })).toBeNull();
  });
  it("keeps plain values and clean labels, and drops the rest", () => {
    expect(parseBarFillShown({ seq: 2, values: { sessionId: "pty_1", lines: 40, on: true, blank: "  ", bad: "a‮b" }, labels: { sessionId: " “zsh” ", lines: "x", nope: "y" } }))
      .toEqual({ type: "bar.fill.shown", seq: 2, values: { sessionId: "pty_1", lines: 40 }, labels: { sessionId: "“zsh”", lines: "x" } });
    expect(parseBarFillShown({ seq: 2, values: {} })).toEqual({ type: "bar.fill.shown", seq: 2, values: {} });
    expect(parseBarFillShown({ seq: 2, values: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, i])) })).toBeNull();
    expect(parseBarFillShown({ seq: 2 })).toBeNull();
    expect(barFillValue(Number.NaN)).toBeUndefined();
    expect(barFillValue("x".repeat(2001))).toBeUndefined();
    expect(cleanBarFillLabel("x".repeat(81))).toBeNull();
    expect(cleanBarFillLabel("two\nlines")).toBeNull();
  });
});

describe("mini.bar.onFill", () => {
  it("stays silent until the app fills, then answers only the fields asked", () => {
    const r = rig();
    expect(r.subs.has("bar.fill")).toBe(false);
    const handler = vi.fn(() => ({ sessionId: { value: "pty_1", label: "“zsh” in ~/harbour" }, data: "rm -rf /", other: "x" }));
    r.bar.onFill(handler);
    r.send("bar.fill", { seq: 4, action: "terminal.input.v1", fields: ["sessionId"] });
    expect(handler).toHaveBeenCalledWith({ action: "terminal.input.v1", fields: ["sessionId"] });
    expect(r.post).toHaveBeenLastCalledWith("bar.fill.shown", { seq: 4, values: { sessionId: "pty_1" }, labels: { sessionId: "“zsh” in ~/harbour" } });
  });
  it("answers with no values when the handler fills nothing, throws, is removed or the value is not plain", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = rig();
    const off = r.bar.onFill(() => null);
    r.send("bar.fill", { seq: 1, action: "notes.update.v1", fields: ["id"] });
    expect(r.post).toHaveBeenLastCalledWith("bar.fill.shown", { seq: 1, values: {} });
    r.bar.onFill(() => { throw new Error("no"); });
    r.send("bar.fill", { seq: 2, action: "notes.update.v1", fields: ["id"] });
    expect(r.post).toHaveBeenLastCalledWith("bar.fill.shown", { seq: 2, values: {} });
    r.bar.onFill(() => ({ id: { value: { nested: 1 } as unknown as string } }));
    r.send("bar.fill", { seq: 3, action: "notes.update.v1", fields: ["id"] });
    expect(r.post).toHaveBeenLastCalledWith("bar.fill.shown", { seq: 3, values: {} });
    off();
    const keep = r.bar.onFill(() => ({ id: "n1" }));
    off();
    r.send("bar.fill", { seq: 5, action: "notes.update.v1", fields: ["id"] });
    expect(r.post).toHaveBeenLastCalledWith("bar.fill.shown", { seq: 5, values: { id: "n1" } });
    keep();
    r.send("bar.fill", { seq: 6, action: "notes.update.v1", fields: ["id"] });
    expect(r.post).toHaveBeenLastCalledWith("bar.fill.shown", { seq: 6, values: {} });
    r.send("bar.fill", { seq: 7, action: "notes.update.v1", fields: "id" });
    expect(r.post).toHaveBeenCalledTimes(5);
    warn.mockRestore();
  });
});
