import { describe, expect, it } from "vitest";
import { lifecycleState, onLifecycle, withLifecycle, type LifecycleWindow } from "../src/lifecycle";

function fakeWindow() {
  const parent = {};
  const subs = new Set<(e: { data: unknown; source: unknown }) => void>();
  const win: LifecycleWindow & { send(data: unknown, source?: unknown): void; subs: typeof subs } = {
    parent,
    subs,
    addEventListener: (_t, cb) => void subs.add(cb),
    removeEventListener: (_t, cb) => void subs.delete(cb),
    send(data, source = parent) { for (const s of subs) s({ data, source }); },
  };
  return win;
}

describe("lifecycle", () => {
  it("delivers valid states from the parent only", () => {
    const w = fakeWindow();
    const got: string[] = [];
    const off = onLifecycle((i) => got.push(i.state), w);
    w.send({ mini: 1, type: "lifecycle", state: "hidden" });
    w.send({ mini: 1, type: "lifecycle", state: "hidden" }, {}); // not the shell
    w.send({ mini: 1, type: "lifecycle", state: "asleep" }); // unknown state
    w.send({ mini: 1, type: "visibility", visible: false });
    w.send({ mini: 1, type: "lifecycle", state: "discarding" });
    expect(got).toEqual(["hidden", "discarding"]);
    expect(lifecycleState()).toBe("discarding");
    off();
    expect(w.subs.size).toBe(0);
  });

  it("adds on('lifecycle') to a mini instance and leaves other events alone", () => {
    const w = fakeWindow();
    const other: string[] = [];
    const m = withLifecycle({ on: (ev: string) => { other.push(ev); return () => {}; } }, w);
    const got: string[] = [];
    m.on("lifecycle", (i) => got.push(i.state));
    m.on("theme" as never, () => {});
    w.send({ mini: 1, type: "lifecycle", state: "active" });
    expect(got).toEqual(["active"]);
    expect(other).toEqual(["theme"]);
  });

  it("is a no-op outside a frame", () => {
    const w = fakeWindow();
    (w as { parent: unknown }).parent = w;
    expect(onLifecycle(() => {}, w)).toBeTypeOf("function");
    expect(w.subs.size).toBe(0);
  });
});
