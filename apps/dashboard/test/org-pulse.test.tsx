// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { watchPortal } from "../src/bridge";
import type { HostApi } from "../src/client";
import { Store } from "../src/store";
import { BuiltinView } from "../src/ui/builtins";
import { StoreCtx } from "../src/ui/ctx";

const kv = { async get() { return null; }, async set() {} };
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
function host(over: Partial<HostApi> = {}): HostApi {
  return {
    async widgets() { return { decls: [], source: "widgets" }; }, async actions() { return []; },
    async invokeRead() { return {}; }, async invokePerson() { return {}; }, async activity() { return []; },
    async requests() { return { ok: true, requests: [] }; },
    async summary() { return { count: 2, apps: [], sessions: null, source: "apps" }; },
    appIconUrl: () => "", openView: vi.fn(), async askAgent() { return "intent"; }, toast: vi.fn(), ...over,
  };
}
const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); vi.useRealTimers(); });
function draw(store: Store, data: unknown) {
  render(<StoreCtx.Provider value={store}><BuiltinView inst={{ id: "s", ref: { t: "builtin", id: "summary" }, size: "l" }} id="summary" state={{ status: "ok", data }} /></StoreCtx.Provider>, root);
}

describe("organization summary", () => {
  it("counts open assigned tasks and upcoming or overdue dates, and opens both destinations", async () => {
    const invokeRead = vi.fn(async () => ({ board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [
      { columnId: "todo", due: "2026-11-10" }, { columnId: "todo", due: "2026-11-17" },
      { columnId: "todo", due: "2026-11-18" }, { columnId: "done", due: "2026-11-10" },
    ] }));
    const h = host({ invokeRead });
    const s = new Store({ host: h, kv, inOrg: () => true, now: () => new Date(2026, 10, 11, 12).getTime() });
    const data = await s.loadBuiltin("summary");
    expect(data).toMatchObject({ org: true, tasks: { open: 3, due: 2 } });
    expect(invokeRead).toHaveBeenCalledWith("teamboard.tasks.list.v1", { assignee: "me", limit: 500 });
    draw(s, data);
    expect(root.textContent).toContain("open tasks assigned to me");
    expect(root.textContent).toContain("overdue or due within 7 days");
    for (const name of ["Open Board", "Open Portal"]) [...root.querySelectorAll("button")].find((button) => button.textContent?.trim() === name)!.click();
    expect(h.openView).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.teamboard" }));
    expect(h.openView).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.portal" }));
    s.dispose();
  });

  it.each([
    { label: "excludes the configured completed column", doneColumn: "reviewed", columnId: "reviewed", count: 0 },
    { label: "includes a last column that is still open", doneColumn: "reviewed", columnId: "follow-up", count: 1 },
    { label: "keeps the last-column fallback without a declared completion column", doneColumn: undefined, columnId: "follow-up", count: 0 },
    { label: "keeps the fallback for a column outside the current board", doneColumn: "not-here", columnId: "follow-up", count: 0 },
    { label: "keeps a confirmed empty board at zero", doneColumn: "reviewed", columnId: undefined, count: 0 },
  ])("$label", async ({ doneColumn, columnId, count }) => {
    const invokeRead = vi.fn<HostApi["invokeRead"]>(async () => ({
      board: {
        columns: [{ id: "todo" }, { id: "reviewed" }, { id: "follow-up" }],
        ...(doneColumn === undefined ? {} : { doneColumn }),
      },
      tasks: columnId === undefined ? [] : [{ columnId, due: "2026-11-12" }],
    }));
    const s = new Store({ host: host({ invokeRead }), kv, inOrg: () => true, now: () => new Date(2026, 10, 11, 12).getTime() });
    const data = await s.loadBuiltin("summary");
    expect(data).toMatchObject({ tasks: { open: count, due: count } });
    draw(s, data);
    expect([...root.querySelectorAll(".sum .num")].slice(-2).map((node) => node.textContent)).toEqual([String(count), String(count)]);
    expect(invokeRead.mock.calls).toEqual([["teamboard.tasks.list.v1", { assignee: "me", limit: 500 }]]);
    s.dispose();
  });

  it("says that there may be more tasks when Board gave as many as it can", async () => {
    // As Board answers: 200 when no limit is given, 500 at most.
    const mine = Array.from({ length: 640 }, () => ({ columnId: "todo", due: "2026-11-12" }));
    const invokeRead = vi.fn<HostApi["invokeRead"]>(async (_id, input) => ({ board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: mine.slice(0, (input as { limit?: number }).limit ?? 200) }));
    const s = new Store({ host: host({ invokeRead }), kv, inOrg: () => true, now: () => new Date(2026, 10, 11, 12).getTime() });
    draw(s, await s.loadBuiltin("summary"));
    expect([...root.querySelectorAll(".sum .num")].slice(-2).map((node) => node.textContent)).toEqual(["500+", "500+"]);
    s.dispose();
  });

  it("says there may have been more today only when the whole log it read is of today", async () => {
    const now = new Date(2026, 10, 11, 12).getTime(), done = (i: number, at: number) => ({ id: `a${i}`, at, kind: "app.installed", summary: "Installed Notes", result: "ok", actorKind: "user" });
    const seen = async (today: number) => {
      const log = Array.from({ length: 200 }, (_, i) => done(i, i < today ? now - i * 1000 : now - 48 * 3_600_000));
      const s = new Store({ host: host({ activity: async () => log as never }), kv, now: () => now });
      draw(s, await s.loadBuiltin("summary"));
      s.dispose();
      return [...root.querySelectorAll(".sum .num")].at(-1)?.textContent;
    };
    expect([await seen(12), await seen(200)]).toEqual(["12", "200+"]);
  });

  it("keeps workspace stats and links when Teamboard is unavailable, and skips the query outside an org", async () => {
    const invokeRead = vi.fn(async () => { throw new Error("not installed"); });
    const h = host({ invokeRead });
    const s = new Store({ host: h, kv, inOrg: () => true });
    const data = await s.loadBuiltin("summary");
    expect(data).toMatchObject({ summary: { count: 2 }, tasks: null });
    draw(s, data);
    expect(root.textContent).toContain("apps installed");
    expect(root.textContent).toContain("Open Board");
    const local = new Store({ host: h, kv });
    invokeRead.mockClear();
    expect(await local.loadBuiltin("summary")).toMatchObject({ org: false, tasks: null });
    expect(invokeRead).not.toHaveBeenCalled();
    s.dispose(); local.dispose();
  });
});

describe("Portal refresh", () => {
  it("subscribes only when visible, coalesces events, and cancels pending refreshes when hidden", () => {
    vi.useFakeTimers();
    const listeners = new Map<string, () => void>();
    const refresh = vi.fn();
    const watch = watchPortal((type, fn) => { listeners.set(type, fn); return () => { listeners.delete(type); }; }, refresh);
    watch(true);
    vi.advanceTimersByTime(3_000); // what it opened with is read
    listeners.get("portal.event")!(); listeners.get("portal.invalidate")!();
    vi.advanceTimersByTime(100);
    expect(refresh).toHaveBeenCalledTimes(1);
    listeners.get("portal.invalidate")!(); watch(false);
    vi.advanceTimersByTime(100);
    expect(listeners.size).toBe(0);
    expect(refresh).toHaveBeenCalledTimes(1);
    watch(true); expect(listeners.size).toBe(2); watch(false);
  });

  it("reads the tiles again every few seconds while a team keeps changing things, seldom for shared lists, and never misses the last change", () => {
    vi.useFakeTimers();
    const listeners = new Map<string, (event?: unknown) => void>(), refresh = vi.fn();
    watchPortal((type, fn) => { listeners.set(type, fn); return () => {}; }, refresh)(true);
    vi.advanceTimersByTime(30_000); // open for a while
    const say = (action: string, times: number, apart: number) => { for (let i = 0; i < times; i++) { listeners.get("portal.event")?.({ action }); vi.advanceTimersByTime(apart); } };
    say("task.update", 20, 250); // five seconds of changes
    expect(refresh).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(3_000);
    expect(refresh).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(60_000);
    expect(refresh).toHaveBeenCalledTimes(3);
    say("collab.ops", 80, 250); // twenty seconds of a teammate's typing
    expect(refresh).toHaveBeenCalledTimes(4);
    say("task.update", 1, 200); // a task does not wait for it
    expect(refresh).toHaveBeenCalledTimes(5);
    say("collab.ops", 1, 29_000);
    expect(refresh).toHaveBeenCalledTimes(5);
    vi.advanceTimersByTime(1_000);
    expect(refresh).toHaveBeenCalledTimes(6);
  });

  it("does not read the tiles twice as it opens, and still shows a change made meanwhile", () => {
    vi.useFakeTimers();
    const listeners = new Map<string, (event?: unknown) => void>(), refresh = vi.fn();
    const watch = watchPortal((type, fn) => { listeners.set(type, fn); return () => {}; }, refresh);
    watch(true);
    vi.advanceTimersByTime(300);
    listeners.get("portal.event")?.({ action: "collab.ops" }); // the window's own first word to the team
    vi.advanceTimersByTime(2_000);
    expect(refresh).not.toHaveBeenCalled();
    listeners.get("portal.event")?.({ action: "task.update" });
    vi.advanceTimersByTime(700);
    expect(refresh).toHaveBeenCalledTimes(1);
    watch(false); vi.advanceTimersByTime(60_000); watch(true); // shown again, long after
    listeners.get("portal.event")?.({ action: "task.update" });
    vi.advanceTimersByTime(100);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("refreshes policies, team layout, requests and summary, and stays quiet while hidden", async () => {
    let items = ["builtin:needs-you", "builtin:summary"];
    const config = vi.fn(async () => ({ values: { layoutMode: "fixed", layout: { items } } }));
    const requests = vi.fn(async () => ({ ok: true as const, requests: [] }));
    const summary = vi.fn(async () => ({ count: 2, apps: [], sessions: null, source: "apps" as const }));
    const policy = vi.fn(async () => ({ org: "o", policy: { dashboard: { inlineApprovals: "off" } } }));
    const s = new Store({ host: host({ orgConfig: config, requests, summary, policy }), kv, inOrg: () => true });
    await s.load(); await tick();
    const before = [config.mock.calls.length, requests.mock.calls.length, summary.mock.calls.length];
    items = ["builtin:summary", "builtin:needs-you", "builtin:clock"];
    await s.portalChanged(); await tick();
    expect(config.mock.calls.length).toBeGreaterThan(before[0]);
    expect(requests.mock.calls.length).toBeGreaterThan(before[1]);
    expect(summary.mock.calls.length).toBeGreaterThan(before[2]);
    expect(s.inline.value.on).toBe(false);
    expect(s.doc.value?.items.map((i) => i.ref.t === "builtin" && i.ref.id)).toEqual(["summary", "needs-you", "clock"]);
    s.setHidden("test", true); await tick();
    const hidden = [config.mock.calls.length, requests.mock.calls.length, summary.mock.calls.length];
    await s.portalChanged(); await tick();
    expect([config.mock.calls.length, requests.mock.calls.length, summary.mock.calls.length]).toEqual(hidden);
    s.dispose();
  });

  it("does not lose a refresh requested during an ongoing widget read", async () => {
    let release!: () => void;
    let count = 0;
    const requests = vi.fn(async () => { count++; if (count === 1) await new Promise<void>((r) => { release = r; }); return { ok: true as const, requests: [] }; });
    const s = new Store({ host: host({ requests, orgConfig: async () => ({ values: { layoutMode: "fixed", layout: { items: ["builtin:needs-you"] } } }) }), kv });
    await s.load();
    await s.portalChanged();
    release(); await tick(); await tick();
    expect(count).toBeGreaterThanOrEqual(2);
    s.dispose();
  });
});
