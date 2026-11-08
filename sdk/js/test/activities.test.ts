import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ACTIVITY_KINDS, MAX_PER_APP, MAX_TOTAL, applyActivityEvent, compactText, dismissActivity, dropApp, emptyActivities, formatRemaining, isStale, legacyActivity,
  makeActivities, orderActivities, parseActivityCall, selectVisible, sweepActivities, toLegacyIsland, type ActivityEventBody, type ActivityState,
} from "../src/activities";
import { MiniApiError } from "../src/errors";

const cases = JSON.parse(readFileSync(new URL("../contract/island-activities.cases.json", import.meta.url), "utf8")) as { cases: { name: string; call: unknown; ok: boolean; event?: unknown; ignored?: string[] }[] };

describe("parseActivityCall: the cases the Rust host is checked against too", () => {
  for (const c of cases.cases) {
    it(c.name, () => {
      const r = parseActivityCall(c.call);
      expect(r.ok, r.ok ? "" : r.error).toBe(c.ok);
      if (r.ok) { expect(r.event).toEqual(c.event); expect(r.ignored).toEqual(c.ignored ?? []); }
    });
  }
  it("knows every kind the contract lists", () => { expect([...ACTIVITY_KINDS]).toEqual(["progress", "timer", "recording", "media", "agent", "download", "call", "generic"]); });
});

const start = (id: string, o: Record<string, unknown> = {}): ActivityEventBody => {
  const p = parseActivityCall({ op: "start", id, kind: "generic", title: id, ...o });
  if (!p.ok) throw new Error(p.error);
  return p.event;
};
const upd = (id: string, o: Record<string, unknown>): ActivityEventBody => { const p = parseActivityCall({ op: "update", id, ...o }); if (!p.ok) throw new Error(p.error); return p.event; };
const end = (id: string, o: Record<string, unknown> = {}): ActivityEventBody => { const p = parseActivityCall({ op: "end", id, ...o }); if (!p.ok) throw new Error(p.error); return p.event; };
const run = (st: ActivityState, app: string, evs: ActivityEventBody[], now = 1000) => evs.reduce((s, e) => applyActivityEvent(s, app, e, now), st);

describe("registry: ordering", () => {
  it("orders by priority, then running before ended, then the one that started first", () => {
    let st = run(emptyActivities(), "a", [start("n1"), start("hi", { priority: "high" }), start("n2"), start("lo", { priority: "low" }), start("ur", { priority: "urgent" })]);
    expect(orderActivities(Object.values(st.items)).map((a) => a.id)).toEqual(["ur", "hi", "n1", "n2", "lo"]);
    st = run(st, "a", [end("n1", { final: { title: "Done" } })]);
    expect(orderActivities(Object.values(st.items)).map((a) => a.id)).toEqual(["ur", "hi", "n2", "n1", "lo"]);
  });
  it("an update keeps the place; a priority update moves it", () => {
    let st = run(emptyActivities(), "a", [start("x"), start("y")]);
    st = run(st, "a", [upd("x", { progress: 0.5 })], 2000);
    expect(orderActivities(Object.values(st.items)).map((a) => a.id)).toEqual(["x", "y"]);
    st = run(st, "a", [upd("y", { priority: "urgent" })], 3000);
    expect(orderActivities(Object.values(st.items)).map((a) => a.id)).toEqual(["y", "x"]);
  });
  it("ties across apps keep start order, so the band does not jump", () => {
    let st = run(emptyActivities(), "a", [start("1")]);
    st = run(st, "b", [start("1")]);
    st = run(st, "a", [upd("1", { progress: 0.3 })]);
    expect(orderActivities(Object.values(st.items)).map((a) => a.appId)).toEqual(["a", "b"]);
  });
  it("starting an id again replaces it and keeps its place", () => {
    let st = run(emptyActivities(), "a", [start("x"), start("y")]);
    st = run(st, "a", [start("x", { title: "New title" })]);
    expect(st.items["a/x"]!.title).toBe("New title");
    expect(orderActivities(Object.values(st.items)).map((a) => a.id)).toEqual(["x", "y"]);
  });
  it("selectVisible shows at most N and counts the rest", () => {
    const st = run(emptyActivities(), "a", ["1", "2", "3", "4", "5"].map((i) => start(i)));
    const v = selectVisible(Object.values(st.items), 3);
    expect(v.shown.map((a) => a.id)).toEqual(["1", "2", "3"]);
    expect(v.more).toBe(2);
    expect(selectVisible(Object.values(st.items), 0).shown).toHaveLength(1); // never an empty band
    expect(selectVisible([], 3)).toEqual({ shown: [], more: 0 });
  });
});

describe("registry: updates, ending and limits", () => {
  it("update patches fields and null clears them", () => {
    let st = run(emptyActivities(), "a", [start("x", { progress: 0.2, subtitle: "one", endsAt: 5000 })]);
    st = run(st, "a", [upd("x", { progress: null, subtitle: null })]);
    const a = st.items["a/x"]!;
    expect(a.progress).toBeUndefined(); expect(a.subtitle).toBeUndefined(); expect(a.endsAt).toBe(5000);
  });
  it("update or end for an unknown id changes nothing", () => {
    const st = run(emptyActivities(), "a", [start("x")]);
    expect(run(st, "a", [upd("nope", { progress: 1 }), end("nope")])).toBe(st);
    expect(run(st, "b", [upd("x", { progress: 1 })])).toBe(st); // another app's id space
  });
  it("end shows the final state until dismissAfterMs, drops the actions, and a late update is ignored", () => {
    let st = run(emptyActivities(), "a", [start("x", { actions: [{ id: "stop", label: "Stop" }], progress: 0.4 })], 1000);
    st = run(st, "a", [end("x", { final: { title: "Finished", progress: 1 }, dismissAfterMs: 2000 })], 5000);
    const a = st.items["a/x"]!;
    expect(a).toMatchObject({ title: "Finished", progress: 1, endedAt: 5000, dismissAt: 7000 });
    expect(a.actions).toBeUndefined();
    expect(run(st, "a", [upd("x", { title: "zombie" })])).toBe(st);
    expect(sweepActivities(st, 6999).items["a/x"]).toBeDefined();
    expect(sweepActivities(st, 7000).items["a/x"]).toBeUndefined();
  });
  it("dismissAfterMs 0 removes it at once", () => {
    const st = run(emptyActivities(), "a", [start("x"), end("x", { dismissAfterMs: 0 })]);
    expect(st.items).toEqual({});
  });
  it("an activity that is never ended goes away after eight hours", () => {
    const st = run(emptyActivities(), "a", [start("x")], 0);
    expect(sweepActivities(st, 8 * 3600_000).items["a/x"]).toBeDefined();
    expect(sweepActivities(st, 8 * 3600_000 + 1).items["a/x"]).toBeUndefined();
  });
  it(`an app keeps at most ${MAX_PER_APP} activities: the lowest priority, oldest one makes room, never the new one`, () => {
    let st = run(emptyActivities(), "a", Array.from({ length: MAX_PER_APP }, (_, i) => start(`n${i}`)));
    st = run(st, "a", [upd("n3", { priority: "high" })]);
    st = run(st, "a", [start("new", { priority: "low" })]);
    const ids = Object.values(st.items).map((a) => a.id);
    expect(ids).toHaveLength(MAX_PER_APP);
    expect(ids).toContain("new");
    expect(ids).not.toContain("n0"); // the oldest of the normal ones
    expect(ids).toContain("n3");
  });
  it(`${MAX_TOTAL} in all; another app's entries are not touched while the app is under its own limit`, () => {
    let st = emptyActivities();
    for (let a = 0; a < 5; a++) st = run(st, `app${a}`, Array.from({ length: MAX_PER_APP }, (_, i) => start(`i${i}`)));
    expect(Object.keys(st.items).length).toBe(MAX_TOTAL);
    st = run(st, "late", [start("only", { priority: "urgent" })]);
    expect(Object.keys(st.items).length).toBe(MAX_TOTAL);
    expect(st.items["late/only"]).toBeDefined();
  });
  it("dismissing hides it until its app ends or restarts it; the app's updates are ignored meanwhile", () => {
    let st = run(emptyActivities(), "a", [start("x")]);
    st = dismissActivity(st, "a/x");
    expect(st.items["a/x"]).toBeUndefined();
    expect(run(st, "a", [upd("x", { progress: 0.5 })]).items["a/x"]).toBeUndefined();
    expect(run(st, "a", [start("x")]).items["a/x"]).toBeDefined();
    expect(run(st, "a", [end("x")]).dismissed["a/x"]).toBeUndefined();
    expect(dismissActivity(st, "a/never")).toBe(st);
  });
  it("dropApp removes everything of an app that stopped", () => {
    let st = run(emptyActivities(), "a", [start("x"), start("y")]);
    st = run(st, "b", [start("x")]);
    st = dropApp(st, "a");
    expect(Object.keys(st.items)).toEqual(["b/x"]);
    expect(dropApp(st, "zzz")).toBe(st);
  });
});

describe("presentation helpers", () => {
  it("formats countdowns", () => {
    expect(formatRemaining(0)).toBe("0:00"); expect(formatRemaining(-5)).toBe("0:00"); expect(formatRemaining(61_000)).toBe("1:01"); expect(formatRemaining(3_661_000)).toBe("1:01:01");
  });
  it("compact text: the app's own, else a timer, else a percentage", () => {
    const a = (o: Record<string, unknown>) => Object.values(run(emptyActivities(), "a", [start("x", o)], 0).items)[0]!;
    expect(compactText(a({ compact: { text: "3 left" }, progress: 0.5 }), 0)).toBe("3 left");
    expect(compactText(a({ kind: "timer", endsAt: 90_000 }), 30_000)).toBe("1:00");
    expect(compactText(a({ kind: "recording", startedAt: 10_000 }), 75_000)).toBe("1:05");
    expect(compactText(a({ progress: 0.256 }), 0)).toBe("26%");
    expect(compactText(a({}), 0)).toBe("");
  });
  it("stale after staleAt, not once ended", () => {
    expect(isStale({ staleAt: 100 }, 99)).toBe(false); expect(isStale({ staleAt: 100 }, 100)).toBe(true); expect(isStale({ staleAt: 100, endedAt: 1 }, 200)).toBe(false);
  });
});

describe("old notify/island entries are basic activities", () => {
  it("map by state: priority, kind, done fades, needs is urgent", () => {
    const e = (kind: string, extra = {}) => legacyActivity({ appId: "a", kind, text: "T", at: 1000, ...extra }, 1, "App");
    expect(e("needs")).toMatchObject({ priority: "urgent", kind: "generic", tint: "agent", source: "legacy" });
    expect(e("listening")).toMatchObject({ priority: "high", kind: "recording" });
    expect(e("working", { progress: 0.5 })).toMatchObject({ priority: "normal", kind: "progress", progress: 0.5 });
    expect(e("done")).toMatchObject({ priority: "low", endedAt: 1000, dismissAt: 11_000 });
    expect(legacyActivity({ appId: "a", kind: "working", text: "", at: 1 }, 1, "Notes").title).toBe("Notes");
    expect(legacyActivity({ appId: "a", kind: "needs", text: "x", at: 1, requestId: "r1" }, 1, "A").legacy).toEqual({ state: "needs", requestId: "r1" });
  });
  it("legacy and api entries of one app sit side by side in the same order rules", () => {
    const api = run(emptyActivities(), "a", [start("job", { priority: "normal" })]);
    const list = [...Object.values(api.items), legacyActivity({ appId: "a", kind: "needs", text: "Approve", at: 1 }, 99, "A")];
    expect(orderActivities(list).map((x) => x.id)).toEqual(["@island", "job"]);
  });
});

function fakeCaps(opts: { missingOp?: boolean } = {}) {
  const calls: { capability: string; op: string; args: any }[] = [];
  const handlers = new Map<string, (a: unknown) => unknown>();
  const c = {
    async cap(capability: string, op: string, args?: unknown) {
      calls.push({ capability, op, args });
      if (opts.missingOp && op === "activity") throw new MiniApiError("invalid_input", "notify has no operation `activity`", 400);
      return { ok: true };
    },
    capStream() { throw new Error("no"); }, request() { throw new Error("no"); },
  } as never;
  const a = makeActivities(c, (name, fn) => { handlers.set(name, fn); return () => handlers.delete(name); });
  return { a, calls, handlers };
}

describe("proactive activities (AK18)", () => {
  it("an activity with an expiresAt goes away at that time, ended ones keep their own dismissal time", () => {
    const st = applyActivityEvent(emptyActivities(), "a", { v: 1, op: "start", id: "p", activity: { id: "p", kind: "generic", title: "t", priority: "high", expiresAt: 5000 } }, 1000);
    expect(Object.keys(sweepActivities(st, 4999).items)).toEqual(["a/p"]);
    expect(sweepActivities(st, 5000).items).toEqual({});
  });
  it("trigger() rejects a name the host would refuse before any call", async () => {
    const calls: unknown[] = [];
    const a = makeActivities({ async cap() { calls.push(1); return {}; }, capStream() { throw 1; }, async request() { calls.push(2); return {}; } } as never, () => () => {});
    await expect(a.trigger("has space")).rejects.toMatchObject({ code: "invalid_input" });
    await expect(a.trigger("")).rejects.toMatchObject({ code: "invalid_input" });
    expect(calls).toEqual([]);
  });
  it("an urgent fallback is the old `needs` entry, anything else the old `done` line", async () => {
    const calls: unknown[] = [];
    const c = { async cap(_c: string, _o: string, args: unknown) { calls.push(args); return {}; }, capStream() { throw 1; }, async request() { throw new MiniApiError("not_found", "x", 404); } } as never;
    const a = makeActivities(c, () => () => {});
    await a.trigger("x", undefined, { title: "Build broke", priority: "urgent" });
    await a.trigger("x", undefined, { title: "Build ok" });
    expect(calls).toEqual([{ state: "needs", text: "Build broke" }, { state: "done", text: "Build ok" }]);
  });
});

describe("client", () => {
  it("validates before the call and sends the notify/activity op", async () => {
    const { a, calls } = fakeCaps();
    await expect(a.start({ id: "x", kind: "nope" as never, title: "t" })).rejects.toMatchObject({ code: "invalid_input" });
    expect(calls).toHaveLength(0);
    const h = await a.start({ id: "x", kind: "progress", title: "Syncing" });
    await h.update({ progress: 0.5 });
    await h.end({ final: { title: "Done" } });
    expect(calls.map((c) => [c.op, c.args.op])).toEqual([["activity", "start"], ["activity", "update"], ["activity", "end"]]);
    expect(a.support).toBe("full");
  });
  it("falls back to the single notify/island entry on a host without the activity op", async () => {
    const { a, calls } = fakeCaps({ missingOp: true });
    const h = await a.start({ id: "x", kind: "progress", title: "Syncing", progress: 0.1, priority: "normal" });
    expect(a.support).toBe("basic");
    await h.update({ progress: 0.6 });
    await h.end({ final: { title: "Synced" } });
    const island = calls.filter((c) => c.op === "island").map((c) => c.args);
    expect(island).toEqual([{ state: "working", text: "Syncing", progress: 0.1 }, { state: "working", text: "Syncing", progress: 0.6 }, { state: "done", text: "Synced" }]);
    expect(calls.filter((c) => c.op === "activity")).toHaveLength(1); // not retried every time
  });
  it("a recording becomes `listening`, an urgent one `needs`; a dismissAfterMs of 0 clears", async () => {
    expect(toLegacyIsland({ kind: "recording", title: "Rec" }).state).toBe("listening");
    expect(toLegacyIsland({ kind: "generic", title: "Look", priority: "urgent" }).state).toBe("needs");
    const { a, calls } = fakeCaps({ missingOp: true });
    await a.start({ id: "x", kind: "generic", title: "t" });
    await a.end("x", { dismissAfterMs: 0 });
    expect(calls.at(-1)!.args).toEqual({ state: "rest", text: "" });
  });
  it("other errors are not mistaken for an old host", async () => {
    const c = { async cap() { throw new MiniApiError("capability_not_declared", "notify not declared", 403); }, capStream() { throw 1; }, request() { throw 1; } } as never;
    const a = makeActivities(c, () => () => {});
    await expect(a.start({ id: "x", kind: "generic", title: "t" })).rejects.toMatchObject({ code: "capability_not_declared" });
    expect(a.support).toBe("unknown");
  });
  it("routes the shell's commands to onAction / onOpen / onDismiss and removes the handler with the last listener", () => {
    const { a, handlers } = fakeCaps();
    const seen: unknown[] = [];
    const off = a.onAction((e) => { seen.push(e); return { handled: true }; });
    expect(handlers.get("activity.action")!({ id: "x", action: "pause" })).toEqual({ handled: true });
    expect(seen).toEqual([{ id: "x", action: "pause" }]);
    off();
    expect(handlers.has("activity.action")).toBe(false);
    const offOpen = a.onOpen(() => undefined);
    expect(handlers.get("activity.open")!({ id: "x" })).toEqual({ ok: true });
    offOpen();
  });
});
