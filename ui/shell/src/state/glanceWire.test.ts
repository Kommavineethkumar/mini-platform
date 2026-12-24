import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildGlance, type GlanceModel } from "./glanceModel";
import { BUSY_OFF_MS, BUSY_ON_MS, GLANCE_PUBLISH_MS, createGlancePublisher, createSteady, glanceSurface, performGlanceAct, type GlanceEnv } from "./glanceWire";

/** A host card that the Line form shows whole (What, Where and Undo known), at the given risk. */
const card = (risk: "low" | "high") => ({
  v: 1, kind: "edit", risk, title: "Edit the note", who: { kind: "agent", name: "Agent" },
  what: { text: "Edit 3 lines in Q3 plan", source: "mini" }, where: { text: "Notes · Finance", source: "mini" },
  cost: { text: "Free", source: "mini" }, undo: { text: "Rewind restores it", state: "undoable", source: "mini" },
  offers: [{ id: "deny", decision: "deny", label: "Don't allow" }, { id: "once", decision: "allow_once", label: "Allow once" }],
  flags: [], routedTo: "user", expiresAt: 9000,
});
const model = (n: number, over: Partial<Parameters<typeof buildGlance>[0]> = {}): GlanceModel => buildGlance({
  audience: "open", activities: [], status: [], widgets: [], nameOf: (id) => id,
  requests: Array.from({ length: n }, (_, i) => ({
    id: `r${i}`, kind: "action", actor: {} as never, appId: "app", summary: `Do ${i}`, detail: { card: card(i === 0 ? "low" : "high") }, risk: i === 0 ? "low" : "high",
    status: "pending", limits: null, createdAt: 100 - i, expiresAt: 9000, routedTo: "user",
  })),
  actions: [{ appId: "app", id: "new", label: "New" }], ...over,
});
const env = (over: Partial<GlanceEnv> = {}): GlanceEnv => ({
  decide: vi.fn(async () => {}), routeActivity: vi.fn(() => "ok" as const), invokeAction: vi.fn(async () => {}), open: vi.fn(), ...over,
});

describe("the menu bar icon's at work", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("skips work that is over in a moment", () => {
    const set = vi.fn(), steady = createSteady(set);
    steady(true); vi.advanceTimersByTime(BUSY_ON_MS - 1); steady(false); vi.advanceTimersByTime(60_000);
    expect(set).not.toHaveBeenCalled();
  });

  it("shows work that lasts, once, and does not blink between two steps", () => {
    const set = vi.fn(), steady = createSteady(set);
    steady(true); vi.advanceTimersByTime(BUSY_ON_MS / 2); steady(true); vi.advanceTimersByTime(BUSY_ON_MS / 2);
    expect(set.mock.calls).toEqual([[true]]);
    steady(false); vi.advanceTimersByTime(BUSY_OFF_MS - 1); steady(true); vi.advanceTimersByTime(60_000);
    expect(set.mock.calls).toEqual([[true]]);
    steady(false); vi.advanceTimersByTime(BUSY_OFF_MS);
    expect(set.mock.calls).toEqual([[true], [false]]);
  });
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

  it("sends what waits at once when asked to, and only once", () => {
    const post = vi.fn();
    const p = createGlancePublisher(post);
    p.flush();
    p.offer(model(1)); p.flush();
    expect(post).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(GLANCE_PUBLISH_MS * 2);
    expect(post).toHaveBeenCalledTimes(1);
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
    expect(e.decide).toHaveBeenCalledWith("r0", "allow", "menubar");
    expect(await performGlanceAct(model(1), { kind: "action", appId: "app", id: "new" }, e)).toEqual({ ok: true });
    expect(e.invokeAction).toHaveBeenCalledWith("app", "new");
    expect(await performGlanceAct(model(1), { kind: "open", target: "requests" }, e)).toEqual({ ok: true });
    expect(e.open).toHaveBeenCalledWith("requests");
  });

  it("decides via the surface the desktop says the press came from, never a longer yes (safety rule 7)", async () => {
    const e = env();
    await performGlanceAct(model(1), { kind: "decide", id: "r0", decision: "allow" }, e, "island");
    await performGlanceAct(model(1), { kind: "decide", id: "r0", decision: "deny" }, e, "menubar");
    expect(e.decide).toHaveBeenNthCalledWith(1, "r0", "allow", "island");
    expect(e.decide).toHaveBeenNthCalledWith(2, "r0", "deny", "menubar");
    expect(glanceSurface("island")).toBe("island");
    for (const from of ["menubar", "main", "", undefined]) expect(glanceSurface(from)).toBe("menubar");
    for (const decision of ["allow_task", "allow_always", "allow_once"]) {
      expect(await performGlanceAct(model(1), { kind: "decide", id: "r0", decision }, e, "island")).toEqual({ ok: false, message: "No longer available" });
    }
    expect(e.decide).toHaveBeenCalledTimes(2);
  });

  it("a row that offers Review only takes no decision, Don't allow included", async () => {
    const e = env();
    expect(await performGlanceAct(model(2), { kind: "decide", id: "r1", decision: "deny" }, e)).toEqual({ ok: false, message: "No longer available" });
    expect(e.decide).not.toHaveBeenCalled();
    expect(await performGlanceAct(model(2), { kind: "open", target: { request: "r1" } }, e)).toEqual({ ok: true });
    expect(e.open).toHaveBeenCalledWith({ request: "r1" });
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
    expect(await said("once_only_here")).toBe("From here this can be allowed once or not at all. A longer yes is made in Mini's main window.");
  });

  it("tells the main shell what a refusal left, so the row narrows", async () => {
    const refused = vi.fn();
    const no = Object.assign(new Error("invalid_input: blocked"), { detail: { reason: "blocked" } });
    await performGlanceAct(model(1), { kind: "decide", id: "r0", decision: "allow" }, env({ decide: vi.fn(async () => { throw no; }), refused }));
    expect(refused).toHaveBeenCalledWith("r0", ["deny"]);
    await performGlanceAct(model(1), { kind: "decide", id: "r0", decision: "allow" }, env({ decide: vi.fn(async () => { throw new Error("expired"); }), refused }));
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it("reports an activity press the app no longer takes", async () => {
    const m = model(0, { activities: [{ key: "app/a", id: "a", appId: "app", appName: "App", kind: "progress", title: "T", actions: [{ id: "stop", label: "Stop" }] } as never] });
    expect(await performGlanceAct(m, { kind: "activity", key: "app/a", action: "stop" }, env({ routeActivity: () => "ignored" }))).toEqual({ ok: false, message: "No longer available" });
    expect(await performGlanceAct(m, { kind: "activity", key: "app/a", action: "stop" }, env())).toEqual({ ok: true });
  });
});

describe("a widget row's button", () => {
  const m = model(0, { widgets: [{ appId: "app", widget: "w", title: "W", text: "1", button: { id: "a.pause.v1", label: "Pause" } }] });
  const press = { kind: "widget", appId: "app", widget: "w", id: "a.pause.v1", label: "Pause" };

  it("is handed on with what the row showed, and nothing the presenter added", async () => {
    const e = env({ pressWidget: vi.fn(async () => {}) });
    expect(await performGlanceAct(m, { ...press, input: { x: 1 } }, e, "menubar")).toEqual({ ok: true });
    expect(e.pressWidget).toHaveBeenCalledExactlyOnceWith("app", "w", { id: "a.pause.v1", label: "Pause" });
  });

  it("does nothing for a press the row does not offer, or from the island, and says a refusal in its own words", async () => {
    const e = env({ pressWidget: vi.fn(async () => { throw new Error("Focus is not running."); }) });
    expect(await performGlanceAct(m, { ...press, label: "Resume" }, e, "menubar")).toEqual({ ok: false, message: "No longer available" });
    expect(await performGlanceAct(m, press, e, "island")).toEqual({ ok: false, message: "No longer available" });
    expect(e.pressWidget).not.toHaveBeenCalled();
    expect(await performGlanceAct(m, press, e, "menubar")).toEqual({ ok: false, message: "Focus is not running." });
  });
});

describe("the menu bar's box and switches", () => {
  const m = model(0, { ask: ["agent"], switches: { dnd: false, presenting: false }, work: [{ key: "k", appId: "a", appName: "A", title: "T", line: "L", canStop: true }] });

  it("asks, switches and stops for the menu bar", async () => {
    const e = env({ ask: vi.fn(), setSwitch: vi.fn(), stopWork: vi.fn(async () => true) });
    expect(await performGlanceAct(m, { kind: "ask", to: "agent", text: "hi" }, e, "menubar")).toEqual({ ok: true });
    expect(e.ask).toHaveBeenCalledWith("agent", "hi", undefined, undefined);
    const files = [{ name: "Copied picture", mimeType: "image/png", data: "iVBORw0K" }];
    await performGlanceAct(m, { kind: "ask", to: "agent", text: "hi", files }, e, "menubar");
    expect(e.ask).toHaveBeenLastCalledWith("agent", "hi", undefined, files);
    expect(await performGlanceAct(m, { kind: "switch", name: "presenting", on: true }, e, "menubar")).toEqual({ ok: true });
    expect(e.setSwitch).toHaveBeenCalledWith("presenting", true, undefined);
    expect(await performGlanceAct(m, { kind: "stop", key: "k" }, e, "menubar")).toEqual({ ok: true });
  });

  it("the island may do neither, and a run that has gone says so", async () => {
    const e = env({ ask: vi.fn(), setSwitch: vi.fn(), stopWork: vi.fn(async () => false) });
    expect((await performGlanceAct(m, { kind: "ask", to: "agent", text: "hi" }, e, "island")).ok).toBe(false);
    expect((await performGlanceAct(m, { kind: "switch", name: "dnd", on: true }, e, "island")).ok).toBe(false);
    expect(e.ask).not.toHaveBeenCalled();
    expect(e.setSwitch).not.toHaveBeenCalled();
    expect(await performGlanceAct(m, { kind: "stop", key: "k" }, e, "menubar")).toEqual({ ok: false, message: "No longer available" });
  });
});

describe("a talk in the menu bar window", () => {
  const talk = { phase: "listening" as const };
  const on = (over = {}) => model(0, { voice: true, ask: ["agent"], ...over } as never);
  it("begins where Mini can answer and listen, and never twice or over an answer", async () => {
    const e = env({ talk: vi.fn(async () => {}) }), start = { kind: "talk", op: "start" };
    expect((await performGlanceAct(on(), start, e, "menubar")).ok).toBe(true);
    for (const m of [on({ voice: false }), on({ ask: ["notes"] }), on({ talk }), on({ audience: "locked" }), on({ audience: "presenting" }), on({ chat: { at: 1, busy: true, turns: [] } })]) {
      expect((await performGlanceAct(m, start, e, "menubar")).ok).toBe(false);
    }
    expect((await performGlanceAct(on(), { ...start, bot: "nobody" }, e, "menubar")).ok).toBe(false);
    expect(e.talk).toHaveBeenCalledOnce();
  });
  it("is the menu bar window's own, and takes sound only for the recording it asked for", async () => {
    const e = env({ talk: vi.fn(async () => {}), mic: vi.fn() }), m = on({ talk, mic: { id: "m1" } });
    const level = (id: string) => ({ kind: "mic", id, said: { op: "level", v: .2 } });
    expect((await performGlanceAct(m, level("m1"), e, "menubar")).ok).toBe(true);
    expect((await performGlanceAct(m, level("m2"), e, "menubar")).ok).toBe(false);
    expect((await performGlanceAct(m, level("m1"), e, "island")).ok).toBe(false);
    expect((await performGlanceAct(m, { kind: "talk", op: "end" }, e, "island")).ok).toBe(false);
    expect(e.mic).toHaveBeenCalledOnce();
  });
  it("reaches the window at once", () => {
    vi.useFakeTimers();
    const send = vi.fn(), p = createGlancePublisher(send);
    p.offer(on({ talk }), true);
    expect(send).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(GLANCE_PUBLISH_MS * 2);
    expect(send).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });
});

describe("a widget's row that opens in place", () => {
  const w = { appId: "app", widget: "w" };
  const m = model(0, { widgets: [{ ...w, title: "W", text: "1" }], unfolds: ["app/w"], unfolded: { ...w, appName: "App", rows: [{ key: "r", title: "Row", button: { id: "a.done.v1", label: "Done" } }], actions: [], add: { id: "a.add.v1", label: "Add" } } });

  it("opens, ticks and takes a line in the menu bar window, and nothing of it from the notch island", async () => {
    const acts = [{ kind: "unfold", ...w, on: false }, { kind: "widget", ...w, id: "a.done.v1", label: "Done", row: "r" }, { kind: "widgetAdd", ...w, id: "a.add.v1", text: "Milk" }];
    const e = env({ pressWidget: vi.fn(async () => {}), unfold: vi.fn(), addToWidget: vi.fn(async () => {}) });
    for (const act of acts) expect((await performGlanceAct(m, act, e, "island")).ok, act.kind).toBe(false);
    for (const f of [e.unfold, e.pressWidget, e.addToWidget]) expect(f).not.toHaveBeenCalled();
    for (const act of acts) expect(await performGlanceAct(m, act, e, "menubar"), act.kind).toEqual({ ok: true });
    expect(e.unfold).toHaveBeenCalledExactlyOnceWith("app", "w", false);
    expect(e.pressWidget).toHaveBeenCalledExactlyOnceWith("app", "w", { id: "a.done.v1", label: "Done", row: "r" });
    expect(e.addToWidget).toHaveBeenCalledExactlyOnceWith("app", "w", "a.add.v1", "Milk");
  });
});
