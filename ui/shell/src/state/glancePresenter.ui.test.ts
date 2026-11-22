// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as pop from "./popWindows";
import { GLANCE_ACT_TIMEOUT_MS, glance, receiveGlance, receiveGlanceResult, sendGlanceAct } from "./glancePresenter";

const model = (over: Record<string, unknown> = {}) => ({
  v: 1, audience: "open", requests: [], requestsMore: 0, activities: [], status: [], widgets: [], actions: [],
  counts: { requests: 0, urgent: 0, activities: 0 }, ...over,
});
let post: ReturnType<typeof vi.fn>;
const sentId = () => (post.mock.calls.at(-1)![0] as { id: string }).id;

beforeEach(() => { vi.useFakeTimers(); post = vi.fn(); vi.spyOn(pop, "postDesktop").mockImplementation(post); glance.value = null; });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("the glance presenter", () => {
  it("keeps the last model and ignores one it cannot read", () => {
    expect(receiveGlance(model({ audience: "dnd" }))).toBe(true);
    expect(glance.value?.audience).toBe("dnd");
    for (const bad of [null, "x", { v: 2 }, model({ v: 2 }), model({ audience: "everyone" }), model({ requests: "no" }), model({ counts: null })]) {
      expect(receiveGlance(bad)).toBe(false);
    }
    expect(glance.value?.audience).toBe("dnd");
  });

  it("posts a press and resolves with the answer", async () => {
    const p = sendGlanceAct({ kind: "decide", id: "r1", decision: "allow" });
    expect(post).toHaveBeenCalledWith({ type: "glance.act", id: sentId(), act: { kind: "decide", id: "r1", decision: "allow" } });
    expect(sentId().length).toBeLessThanOrEqual(64);
    expect(sentId()).toMatch(/^[a-z0-9][a-z0-9._-]*$/i);
    expect(receiveGlanceResult({ id: sentId(), ok: false, message: "No longer available" })).toBe(true);
    expect(await p).toEqual({ ok: false, message: "No longer available" });
  });

  it("gives each press its own id and pairs answers with them", async () => {
    const a = sendGlanceAct({ kind: "open", target: "mini" }); const ida = sentId();
    const b = sendGlanceAct({ kind: "open", target: "requests" }); const idb = sentId();
    expect(ida).not.toBe(idb);
    receiveGlanceResult({ id: idb, ok: true });
    receiveGlanceResult({ id: ida, ok: false });
    expect(await a).toEqual({ ok: false });
    expect(await b).toEqual({ ok: true });
  });

  it("sendGlanceAct times out", async () => {
    const p = sendGlanceAct({ kind: "open", target: "mini" });
    const id = sentId();
    vi.advanceTimersByTime(GLANCE_ACT_TIMEOUT_MS - 1);
    let done = false; void p.then(() => { done = true; });
    await Promise.resolve();
    expect(done).toBe(false);
    vi.advanceTimersByTime(1);
    expect(await p).toEqual({ ok: false, message: "Mini did not answer" });
    expect(receiveGlanceResult({ id, ok: true })).toBe(false);
  });

  it("drops an answer nobody is waiting on, and one that is not an answer", () => {
    expect(receiveGlanceResult({ id: "nope", ok: true })).toBe(false);
    for (const bad of [null, 1, {}, { id: 1, ok: true }, { id: "a" }]) expect(receiveGlanceResult(bad)).toBe(false);
  });
});
