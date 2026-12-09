import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildGlance, type GlanceModel } from "./glanceModel";
import { GLANCE_PUBLISH_MS, createGlancePublisher, performGlanceAct, type GlanceEnv } from "./glanceWire";

const model = (n: number, over: Partial<Parameters<typeof buildGlance>[0]> = {}): GlanceModel => buildGlance({
  audience: "open", activities: [], status: [], widgets: [], nameOf: (id) => id,
  requests: Array.from({ length: n }, (_, i) => ({
    id: `r${i}`, kind: "action", actor: {} as never, appId: "app", summary: `Do ${i}`, detail: null, risk: i === 0 ? "low" : "high",
    status: "pending", limits: null, createdAt: 100 - i, expiresAt: 9000, routedTo: "user",
  })),
  actions: [{ appId: "app", id: "new", label: "New" }], ...over,
});
const env = (over: Partial<GlanceEnv> = {}): GlanceEnv => ({
  decide: vi.fn(async () => {}), routeActivity: vi.fn(() => "ok" as const), invokeAction: vi.fn(async () => {}), open: vi.fn(), ...over,
});

describe("publishing the glance model", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("publishes once for a burst of changes, with the last one", () => {
    const post = vi.fn();
    const p = createGlancePublisher(post);
    p.offer(model(1)); p.offer(model(2)); p.offer(model(3));
    expect(post).not.toHaveBeenCalled();
    vi.advanceTimersByTime(GLANCE_PUBLISH_MS);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0].counts.requests).toBe(3);
  });

  it("does not republish an identical model", () => {
    const post = vi.fn();
    const p = createGlancePublisher(post);
    p.offer(model(1)); vi.advanceTimersByTime(GLANCE_PUBLISH_MS);
    p.offer(model(1)); vi.advanceTimersByTime(GLANCE_PUBLISH_MS);
    expect(post).toHaveBeenCalledTimes(1);
    p.offer(model(2)); vi.advanceTimersByTime(GLANCE_PUBLISH_MS);
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("publishes while the document is hidden", () => {
    // No animation frames run in a hidden window; the publisher must not depend on them.
    vi.stubGlobal("document", { hidden: true });
    vi.stubGlobal("requestAnimationFrame", () => { throw new Error("no frames while hidden"); });
    const post = vi.fn();
    createGlancePublisher(post).offer(model(1));
    vi.advanceTimersByTime(GLANCE_PUBLISH_MS);
    expect(post).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it("can be asked to send the latest again, and stops cleanly", () => {
    const post = vi.fn();
    const p = createGlancePublisher(post);
    p.offer(model(1)); vi.advanceTimersByTime(GLANCE_PUBLISH_MS);
    p.resend();
    expect(post).toHaveBeenCalledTimes(2);
    p.offer(model(2)); p.stop(); vi.advanceTimersByTime(GLANCE_PUBLISH_MS * 2);
    expect(post).toHaveBeenCalledTimes(2);
  });
});

describe("doing what a presenter asked", () => {
  it("rejects an act that is not in the current model, without touching anything", async () => {
    const e = env();
    expect(await performGlanceAct(model(1), { kind: "decide", id: "gone", decision: "allow" }, e)).toEqual({ ok: false, message: "No longer available" });
    expect(await performGlanceAct(model(2), { kind: "decide", id: "r1", decision: "allow" }, e)).toEqual({ ok: false, message: "No longer available" });
    expect(await performGlanceAct(model(1), { kind: "action", appId: "app", id: "other" }, e)).toMatchObject({ ok: false });
    expect(e.decide).not.toHaveBeenCalled();
    expect(e.invokeAction).not.toHaveBeenCalled();
  });

  it("rejects something that is not an act at all", async () => {
    expect(await performGlanceAct(model(1), { kind: "decide", id: "r0", decision: "allow_always" }, env())).toEqual({ ok: false, message: "No longer available" });
  });

  it("decides, runs an action and opens", async () => {
    const e = env();
    expect(await performGlanceAct(model(1), { kind: "decide", id: "r0", decision: "allow" }, e)).toEqual({ ok: true });
    expect(e.decide).toHaveBeenCalledWith("r0", "allow");
    expect(await performGlanceAct(model(1), { kind: "action", appId: "app", id: "new" }, e)).toEqual({ ok: true });
    expect(e.invokeAction).toHaveBeenCalledWith("app", "new");
    expect(await performGlanceAct(model(1), { kind: "open", target: "requests" }, e)).toEqual({ ok: true });
    expect(e.open).toHaveBeenCalledWith("requests");
  });

  it("reports a failed decide with its message", async () => {
    const e = env({ decide: vi.fn(async () => { throw new Error("Request expired"); }) });
    expect(await performGlanceAct(model(1), { kind: "decide", id: "r0", decision: "deny" }, e)).toEqual({ ok: false, message: "Request expired" });
  });

  it("says a refused decide in plain words, not the host's error text (TRUST-HOST.md Decide)", async () => {
    const refusal = (reason: string) => Object.assign(new Error(`invalid_input: ${reason}`), { detail: { reason } });
    const said = async (reason: string) => (await performGlanceAct(model(1), { kind: "decide", id: "r0", decision: "allow" }, env({ decide: vi.fn(async () => { throw refusal(reason); }) }))).message;
    expect(await said("stained")).toBe("This has text from other sites, so it can only be allowed once.");
    expect(await said("blocked")).toBe("Mini won't let anything spend without a stated amount. This can only be declined.");
    expect(await said("not_a_reason")).toBe("invalid_input: not_a_reason");
  });

  it("reports an activity press the app no longer takes", async () => {
    const m = model(0, { activities: [{ key: "app/a", id: "a", appId: "app", appName: "App", kind: "progress", title: "T", actions: [{ id: "stop", label: "Stop" }] } as never] });
    expect(await performGlanceAct(m, { kind: "activity", key: "app/a", action: "stop" }, env({ routeActivity: () => "ignored" }))).toEqual({ ok: false, message: "No longer available" });
    expect(await performGlanceAct(m, { kind: "activity", key: "app/a", action: "stop" }, env())).toEqual({ ok: true });
  });
});
