// A whole-window change cross-fades where the browser can, and is never lost or delayed where it cannot (state/crossfade.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { must } from "../testSupport";

const level = { value: "full" as "full" | "reduced" | "off" };
vi.mock("@mini/kit", () => ({ motionLevel: () => level.value }));
const { CROSSFADE_ATTR, CROSSFADE_GUARD_MS, crossfade, resetCrossfadeForTests } = await import("./crossfade");

const g = globalThis as unknown as { document?: Record<string, unknown> };
let attrs: Set<string>;
/** The update steps the "browser" was handed, to run when a test says the frame came. */
let updates: (() => unknown)[];
let finish: (() => void)[];

function browser(o: { viewTransitions?: boolean; visible?: boolean } = {}) {
  attrs = new Set();
  updates = [];
  finish = [];
  g.document = {
    visibilityState: o.visible === false ? "hidden" : "visible",
    documentElement: { setAttribute: (k: string) => void attrs.add(k), removeAttribute: (k: string) => void attrs.delete(k) },
    ...(o.viewTransitions === false ? {} : {
      startViewTransition(update: () => unknown) {
        updates.push(update);
        return { finished: new Promise<void>((ok) => finish.push(ok)), ready: Promise.resolve() };
      },
    }),
  };
}

beforeEach(() => { vi.useFakeTimers(); level.value = "full"; resetCrossfadeForTests(); browser(); });
afterEach(() => { vi.useRealTimers(); delete g.document; });

describe("crossfade", () => {
  it("runs the change in the transition's update step and marks the window while it fades", async () => {
    const seen: string[] = [];
    crossfade(() => seen.push("a"));
    expect(seen).toEqual([]);
    expect(attrs.has(CROSSFADE_ATTR)).toBe(true);
    void must(updates[0])();
    expect(seen).toEqual(["a"]);
    must(finish[0])();
    await vi.advanceTimersByTimeAsync(0);
    expect(attrs.has(CROSSFADE_ATTR)).toBe(false);
  });

  it("changes asked for in the same tick share one fade, in order", () => {
    const seen: string[] = [];
    crossfade(() => seen.push("theme"));
    crossfade(() => seen.push("accent"));
    expect(updates.length).toBe(1);
    void must(updates[0])();
    expect(seen).toEqual(["theme", "accent"]);
  });

  it("a change made from inside another runs straight away", () => {
    const seen: string[] = [];
    crossfade(() => { seen.push("look"); crossfade(() => seen.push("theme")); seen.push("after"); });
    void must(updates[0])();
    expect(seen).toEqual(["look", "theme", "after"]);
    expect(updates.length).toBe(1);
  });

  it("one failing change does not stop the others", () => {
    const seen: string[] = [];
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    crossfade(() => { throw new Error("no"); });
    crossfade(() => seen.push("b"));
    void must(updates[0])();
    expect(seen).toEqual(["b"]);
    err.mockRestore();
  });

  it("without View Transitions the change is made at once", () => {
    browser({ viewTransitions: false });
    const seen: string[] = [];
    crossfade(() => seen.push("a"));
    expect(seen).toEqual(["a"]);
    expect(attrs.size).toBe(0);
  });

  it("with motion off the change is made at once, with no fade", () => {
    level.value = "off";
    const seen: string[] = [];
    crossfade(() => seen.push("a"));
    expect(seen).toEqual(["a"]);
    expect(updates.length).toBe(0);
  });

  it("reduced motion still fades: a cross-fade moves nothing", () => {
    level.value = "reduced";
    crossfade(() => {});
    expect(updates.length).toBe(1);
  });

  it("in a hidden window the change is made at once", () => {
    browser({ visible: false });
    const seen: string[] = [];
    crossfade(() => seen.push("a"));
    expect(seen).toEqual(["a"]);
    expect(updates.length).toBe(0);
  });

  it("if the browser never runs the update step, the change still happens", () => {
    const seen: string[] = [];
    crossfade(() => seen.push("a"));
    vi.advanceTimersByTime(CROSSFADE_GUARD_MS);
    expect(seen).toEqual(["a"]);
    void must(updates[0])(); // and a late update step does not make it twice
    expect(seen).toEqual(["a"]);
  });

  it("if starting a transition throws, the change is made at once", () => {
    must(g.document).startViewTransition = () => { throw new Error("InvalidStateError"); };
    const seen: string[] = [];
    crossfade(() => seen.push("a"));
    expect(seen).toEqual(["a"]);
    expect(attrs.has(CROSSFADE_ATTR)).toBe(false);
  });
});
