import { describe, expect, it, vi } from "vitest";
import { onStartWith, startWithOf } from "../src/startWith";

describe("startWith", () => {
  it("reads the id out of view params, and nothing else", () => {
    expect(startWithOf({ startWith: "first" })).toBe("first");
    for (const params of [undefined, null, "first", {}, { startWith: 1 }, { startWith: "" }]) expect(startWithOf(params)).toBeNull();
  });
  it("answers the first params and every later ask for the same start, until it is stopped", () => {
    let send = (_p: Record<string, unknown>) => {};
    const mini = { view: { params: { startWith: "first" } }, on: (_e: "params", fn: (p: Record<string, unknown>) => void) => { send = fn; return () => { send = () => {}; }; } };
    const fn = vi.fn(), off = onStartWith(mini, "first", fn);
    expect(fn).toHaveBeenCalledTimes(1);
    send({ startWith: "first" }); send({ startWith: "hour" }); send({ habit: "h1" });
    expect(fn).toHaveBeenCalledTimes(2);
    off(); send({ startWith: "first" });
    expect(fn).toHaveBeenCalledTimes(2);
  });
  it("asks for nothing before the app is in Mini", () => {
    const fn = vi.fn();
    onStartWith({ get view(): never { throw new Error("not ready"); }, on: () => () => {} }, "first", fn);
    expect(fn).not.toHaveBeenCalled();
  });
});
