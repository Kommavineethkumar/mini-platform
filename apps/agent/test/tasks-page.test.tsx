// @vitest-environment happy-dom
// AGT-11, the Tasks page: the header's 7-day use, Remove (with Undo) on a queued row, opening a run in a pane with the
// shell's "Opened … in a pane · Undo" toast, and the flow's section titles.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { K, runSummary } from "../src/core/store";
import type { Conversation, Run } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { Tasks } from "../src/ui/Tasks";
import { sevenDayUse, type DayUsage, type QueuedTask } from "../src/ui/uiState";

type KvCapArg = { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } };

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}
const rowWith = (text: string) => need([...root.querySelectorAll<HTMLElement>(".trow")].find((r) => r.textContent?.includes(text)), `row with ${text}`);

/** A stub Mini whose model answers only when `release()` is called, one turn per call. */
function stub(settings: Record<string, unknown> = {}) {
  const data = new Map<string, unknown>();
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const views: unknown[] = [];
  const gates: (() => void)[] = [];
  let streams = 0;
  const mini = {
    context: { workspace: "test" }, settings,
    on(ev: string, cb: (v: unknown) => void) {
      const set = listeners.get(ev) ?? new Set();
      listeners.set(ev, set);
      set.add(cb);
      return () => set.delete(cb);
    },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: KvCapArg): Promise<unknown> => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      if (cap === "actions.invoke" && op === "skills") return { skills: [] };
      return { actions: [] };
    },
    capStream: async function* () {
      streams++;
      await new Promise<void>((r) => gates.push(r));
      yield { type: "text", text: "Done." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView(v: unknown) { views.push(v); } },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, views, release: () => gates.shift()?.(), streams: () => streams };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

async function setup(settings: Record<string, unknown> = {}) {
  const s = stub(settings);
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  return { c, ...s };
}
const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
/** Wait for a condition outside `act`, so the page renders while it waits (inside `act` nothing is drawn until it ends). */
const until = async (check: () => void | Promise<void>) => { await vi.waitFor(check, { timeout: 5000, interval: 5 }); await settle(); };
const btn = (text: string, within: ParentNode = document) => [...within.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const click = async (el: Element | null | undefined) => { if (!el) throw new Error("nothing to click"); await act(async () => { (el as HTMLElement).click(); }); };
const day = (d: string, runs: number): DayUsage => ({ day: d, runs, tokens: runs * 10 });
const run = (id: string, o: Partial<Run> = {}): Run => ({ id, conversationId: "conv_1", title: "Tidy Downloads", prompt: "Tidy Downloads", status: "done", startedAt: Date.now(), endedAt: Date.now() + 1, mode: "ask", research: false, maxSteps: 25, steps: [], tokens: { inputTokens: 1, outputTokens: 1 }, ...o } as Run);

/** One chat running (it holds the only slot) and a second one waiting for it. */
async function oneRunningOneQueued() {
  const f = await setup({ maxConcurrentRuns: 1 });
  const { c } = f;
  await act(async () => { void c.send("Tidy Downloads"); });
  await until(() => expect(f.streams()).toBe(1));
  c.newChat();
  await act(async () => { void c.send("Archive old chats"); });
  await until(() => expect(c.state.slots.queued).toBe(1));
  await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
  // The waiting chat is published to the shared queued list a moment later; the page reads it on its next load.
  await until(async () => {
    await act(() => c.loadTasks());
    expect(root.textContent).toContain("Archive old chats");
  });
  return f;
}

it("labels interrupted Tasks timing as a recorded observation, never a finished duration", async () => {
  const { c, mini, streams } = await setup();
  const watch = vi.spyOn(c, "watchTasks").mockReturnValue(() => {});
  const resume = vi.spyOn(c, "resumeInterrupted");
  const discard = vi.spyOn(c, "discardInterrupted");
  const storage = vi.spyOn(mini.kv, "get");
  const startedAt = Date.now() - 120 * 60_000;
  const known = run("known", { title: "Recorded interrupted run", status: "interrupted", startedAt, endedAt: startedAt + 30 * 60_000 });
  const untimed = run("untimed", { title: "Untimed interrupted run", status: "interrupted", startedAt, endedAt: undefined });
  const invalid = run("backward", { title: "Backward interrupted run", status: "interrupted", startedAt, endedAt: startedAt - 1 });
  const complete = run("complete", { title: "Confirmed finished run", status: "done", startedAt, endedAt: startedAt + 30 * 60_000 });
  const live = run("live", { title: "Live run still going", status: "running", startedAt, endedAt: undefined });
  c.set({ tasks: { ...c.state.tasks, loaded: true, runs: [known, untimed, invalid, complete, live].map(runSummary) } });
  await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
  const timing = (name: string) => rowWith(name).querySelector(".s")?.textContent ?? "";
  expect(timing(known.title)).toContain("last recorded");
  for (const incomplete of [known, untimed, invalid]) expect(timing(incomplete.title)).not.toContain("took");
  for (const uncertain of [untimed, invalid]) {
    expect(timing(uncertain.title)).toContain("started");
    expect(timing(uncertain.title)).not.toContain("last recorded");
  }
  expect(timing(complete.title)).toContain("took");
  expect(timing(live.title)).toContain("started");
  expect(timing(live.title)).not.toContain("last recorded");
  expect(watch).toHaveBeenCalledTimes(1);
  expect(storage).not.toHaveBeenCalled();
  expect(resume).not.toHaveBeenCalled();
  expect(discard).not.toHaveBeenCalled();
  expect(streams()).toBe(0);
});

it.each([
  { choice: "Resume", mode: "same row", progress: "Resuming…", result: "resumed" },
  { choice: "Discard", mode: "same row", progress: "Discarding…", result: "was discarded" },
  { choice: "Resume", mode: "replacement row", progress: "Resuming…", result: "resumed" },
  { choice: "Discard", mode: "new project", progress: "Discarding…", result: "was discarded" },
] as const)("keeps an unconfirmed Tasks $choice on its exact interrupted row ($mode)", async ({ choice, mode, progress, result }) => {
  const { c, mini, streams } = await setup();
  vi.spyOn(c, "watchTasks").mockReturnValue(() => {});
  const original = run("fixture-interrupted", { status: "interrupted", conversationId: "original-chat", title: "One saved run", endedAt: undefined });
  const neighbor = run("fixture-neighbor", { status: "interrupted", conversationId: "neighbor-chat", title: original.title, endedAt: undefined });
  const setRuns = (...runs: Run[]) => c.set({ tasks: { ...c.state.tasks, loaded: true, runs: runs.map(runSummary) } });
  let release = () => {};
  const held = new Promise<"unconfirmed">(resolve => { release = () => resolve("unconfirmed"); });
  const resume = vi.spyOn(c, "resumeInterrupted").mockReturnValue(held);
  const discard = vi.spyOn(c, "discardInterrupted").mockReturnValue(held);
  const rows = () => [...root.querySelectorAll<HTMLElement>('[aria-labelledby="tasks-needs-attention"] .trow')];
  const first = () => need(rows()[0], "original interrupted row");
  setRuns(original, neighbor);
  try {
    await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
    expect(rows()).toHaveLength(2);
    const primary = need(btn(choice, first()), "chosen action");
    const secondary = need(btn(choice === "Resume" ? "Discard" : "Resume", first()), "opposite action");
    await act(() => { primary.click(); secondary.click(); primary.click(); });
    expect(btn(progress, first())?.disabled).toBe(true);
    expect(secondary.disabled).toBe(true);
    expect(btn("Resume", rows()[1])?.disabled).toBe(false);
    expect(choice === "Resume" ? resume : discard).toHaveBeenCalledExactlyOnceWith(original.id);
    expect(choice === "Resume" ? discard : resume).not.toHaveBeenCalled();

    if (mode === "replacement row") {
      await act(() => setRuns({ ...original, conversationId: "replacement-chat" }, neighbor));
    } else if (mode === "new project") {
      await act(() => { Object.assign(mini.context, { project: "another-project" }); setRuns(original, neighbor); });
    }
    await act(async () => { release(); await held; });
    const error = first().querySelector('[role="alert"]')?.textContent;
    if (mode === "same row") expect(error ?? "").toContain(`Could not confirm that this run ${result}.`);
    else expect(error).toBeUndefined();
    expect(btn("Resume", first())?.disabled).toBe(false);
    expect(btn("Discard", first())?.disabled).toBe(false);
    expect(rows()[1]?.querySelector('[role="alert"]')).toBeNull();
    expect(resume.mock.calls.length + discard.mock.calls.length).toBe(1);
    expect(streams()).toBe(0);
  } finally { release(); }
});

describe("AGT-11 · 7-day use", () => {
  it("is how full the 7-day bars are: each day's runs against the busiest day's, averaged", () => {
    expect(sevenDayUse([])).toBe(0);
    expect(sevenDayUse([day("a", 0), day("b", 0)])).toBe(0);
    expect(sevenDayUse([day("a", 4), day("b", 4)])).toBe(100);
    // 30 55 40 80 62 90 45 (the flow's bars): mean 57.4 of 90.
    expect(sevenDayUse([30, 55, 40, 80, 62, 90, 45].map((n, i) => day(String(i), n)))).toBe(64);
    expect(sevenDayUse([1, 0, 0, 0, 0, 0, 3].map((n, i) => day(String(i), n)))).toBe(19);
  });

  it("shows in the header with running and queued, from the data the bars draw", async () => {
    const { c } = await setup();
    await c.store.saveRun(run("r1"));
    await c.store.saveRun(run("r2"));
    await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
    await until(() => expect(c.state.tasks.loaded).toBe(true));
    const head = need(root.querySelector(".tasks-head"), "header");
    expect(head.textContent).toContain(`Running 0 · queued 0 · 7-day use ${sevenDayUse(c.state.tasks.days)}%`);
    // Two runs today and nothing on the other six days: today's bar is the only full one.
    expect(head.textContent).toContain("7-day use 14%");
  });
});

describe("Tasks count read evidence", () => {
  const head = () => root.querySelector(".tasks-head")?.textContent;
  const usage = () => root.querySelector('[aria-labelledby="tasks-last-7"]');
  const expectNoCurrentTotals = () => {
    expect(head()).not.toMatch(/Running \d|queued \d|7-day use \d/);
    expect(root.textContent).not.toContain("Nothing is running");
  };

  it("shows checking rather than zero before the first exact Tasks read settles", async () => {
    const { c, mini, streams } = await setup();
    const invoked = vi.spyOn(mini, "invoke");
    let complete!: (result: Awaited<ReturnType<typeof c.store.listRuns>>) => void;
    const pending = new Promise<Awaited<ReturnType<typeof c.store.listRuns>>>(resolve => { complete = resolve; });
    const read = vi.spyOn(c.store, "listRuns").mockReturnValueOnce(pending);
    try {
      await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
      expect(read).toHaveBeenCalledTimes(1);
      expect(head()).toContain("Checking task totals");
      expectNoCurrentTotals();
      expect(usage()).toBeNull();
      await act(async () => { complete([]); await pending; });
      await until(() => expect(c.state.tasks.loaded).toBe(true));
      expect(head()).toContain("Running 0 · queued 0 · 7-day use 0%");
      expect(root.textContent).toContain("Nothing is running");
      expect(read).toHaveBeenCalledTimes(1);
      expect(invoked).not.toHaveBeenCalled();
      expect(streams()).toBe(0);
    } finally { complete([]); }
  });

  it("does not show cold failed task totals until the existing Retry confirms them", async () => {
    const { c, mini, streams } = await setup();
    const invoked = vi.spyOn(mini, "invoke");
    let finish!: (rows: Awaited<ReturnType<typeof c.store.listRuns>>) => void;
    const pending = new Promise<Awaited<ReturnType<typeof c.store.listRuns>>>(resolve => { finish = resolve; });
    const read = vi.spyOn(c.store, "listRuns").mockRejectedValueOnce(new Error("Fixture read unavailable")).mockReturnValueOnce(pending);
    await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
    await until(() => expect(c.state.tasks.readError).toBe(true));
    expect(head()).toContain("Current task totals unavailable");
    expectNoCurrentTotals();
    expect(usage()).toBeNull();

    const retry = need(btn("Retry", root), "task retry");
    const refresh = vi.spyOn(c, "refreshTasks");
    try {
      await act(() => { retry.click(); retry.click(); });
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(retry.disabled).toBe(true);
      expect(head()).toContain("Checking task totals");
      expect(root.textContent).not.toContain("Couldn’t load tasks");
      expectNoCurrentTotals();
    } finally { await act(async () => { finish([]); await pending; }); }
    await until(() => expect(c.state.tasks.loaded).toBe(true));
    expect(head()).toContain("Running 0 · queued 0 · 7-day use 0%");
    expect(root.textContent).toContain("Nothing is running");
    expect(root.textContent).not.toContain("Couldn’t load tasks");
    expect(read).toHaveBeenCalledTimes(2);
    expect(invoked).not.toHaveBeenCalled();
    expect(streams()).toBe(0);
  });

  it("keeps cached task rows and usage without certifying current active totals after failure", async () => {
    const { c, mini, streams } = await setup();
    const invoked = vi.spyOn(mini, "invoke");
    const saved = run("last-confirmed-task", { title: "Last confirmed task", tokens: { inputTokens: 6, outputTokens: 4 } });
    const read = vi.spyOn(c.store, "listRuns").mockResolvedValueOnce([runSummary(saved)]);
    await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
    await until(() => expect(root.textContent).toContain(saved.title));
    const row = rowWith(saved.title);
    const trace = need(btn("Trace", row), "existing Trace control");
    expect(root.textContent).toContain("Nothing is running");
    expect(usage()?.textContent).toContain("Last 7 days");
    expect(usage()?.textContent).toContain("1 run · 10 tokens");

    read.mockRejectedValueOnce(new Error("Fixture refresh unavailable"));
    await act(async () => { await c.loadTasks(); });
    expect(head()).toContain("Current task totals unavailable");
    expectNoCurrentTotals();
    expect(rowWith(saved.title)).toBe(row);
    expect(btn("Trace", row)).toBe(trace);
    expect(usage()?.querySelector("h2")?.textContent).toBe("Last loaded 7-day usage");
    expect(usage()?.textContent).toContain("1 run · 10 tokens");
    expect(root.textContent).toContain("Showing the last loaded list.");

    read.mockResolvedValueOnce([]);
    await click(btn("Retry", root));
    await until(() => expect(root.textContent).not.toContain(saved.title));
    expect(usage()?.querySelector("h2")?.textContent).toBe("Last 7 days");
    expect(head()).toContain("Running 0 · queued 0 · 7-day use 0%");
    expect(root.textContent).toContain("Nothing is running");
    expect(read).toHaveBeenCalledTimes(3);
    expect(invoked).not.toHaveBeenCalled();
    expect(streams()).toBe(0);
  });
});

describe("AGT-11 · section titles", () => {
  it("are the flow's: In progress, Queued for a slot, Last 7 days (then Recent), as small capitals headings", async () => {
    const f = await oneRunningOneQueued();
    await f.c.store.saveRun(run("r_old", { conversationId: "other" }));
    await act(async () => { await f.c.loadTasks(); });
    await settle(5);
    const heads = [...root.querySelectorAll<HTMLElement>(".tasks-group h2")];
    expect(heads.map((h) => h.textContent)).toEqual(["In progress", "Queued for a slot", "Last 7 days", "Recent"]);
    expect(heads.every((h) => h.classList.contains("cap"))).toBe(true);
    expect(root.textContent).not.toContain("Waiting for a free slot");
    f.release(); f.release();
  });
});

describe("reading the shared Tasks queue", () => {
  const peer = (id: string, title: string) => ({ id, owner: "peer", at: Date.now(), title });

  it("keeps runs visible, reports an unavailable shared count, and retries without starting work", async () => {
    const { c, mini, streams } = await setup();
    await c.store.saveRun(run("r_done", { title: "Completed in this pane" }));
    const waiting = peer("waiting", "Teammate’s waiting report");
    await mini.kv.set(K.queued, [waiting]);
    const get = mini.kv.get.bind(mini.kv);
    let unavailable = true;
    vi.spyOn(mini.kv, "get").mockImplementation(async key => {
      if (unavailable && key === K.queued) throw new Error("Shared queue temporarily unavailable");
      return get(key);
    });
    await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
    await until(() => expect(root.textContent).toContain("Completed in this pane"));
    expect(root.querySelector(".tasks-head")?.textContent).toContain("queued 0 here, shared count unavailable");
    expect(root.textContent).toContain("Couldn’t read the shared queue.");
    expect(root.textContent).not.toContain("Showing its last loaded entries.");
    const inProgress = root.querySelector('[aria-labelledby="tasks-in-progress"]');
    expect(inProgress?.textContent).not.toContain("Nothing is running");
    expect(inProgress?.textContent).toContain("No active runs are listed. The shared queue couldn’t be checked.");

    unavailable = false;
    await click(btn("Retry shared queue", root));
    await until(() => expect(root.textContent).toContain("Teammate’s waiting report"));
    expect(root.querySelector(".tasks-head")?.textContent).toContain("queued 1 ·");
    expect(root.textContent).not.toContain("Couldn’t read the shared queue.");
    expect(inProgress?.textContent).not.toContain("The shared queue couldn’t be checked.");
    expect(inProgress?.textContent).not.toContain("Nothing is running");
    expect(await get(K.queued)).toEqual([waiting]);
    expect(streams()).toBe(0);
  });

  it("keeps the last confirmed peer entries through an outage, then removes them after a confirmed empty read", async () => {
    const { c, mini, streams } = await setup();
    const waiting = peer("waiting", "Last confirmed peer run");
    await mini.kv.set(K.queued, [waiting]);
    await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
    await until(() => expect(root.textContent).toContain("Last confirmed peer run"));
    const get = mini.kv.get.bind(mini.kv);
    let unavailable = true;
    vi.spyOn(mini.kv, "get").mockImplementation(async key => {
      if (unavailable && key === K.queued) throw new Error("Shared queue temporarily unavailable");
      return get(key);
    });
    await mini.kv.delete(K.queued);
    await act(async () => { await c.loadTasks(); });
    expect(root.textContent).toContain("Last confirmed peer run");
    expect(root.textContent).toContain("Showing its last loaded entries.");
    expect(root.querySelector(".tasks-head")?.textContent).toContain("shared count unavailable");

    unavailable = false;
    const retry = need(btn("Retry shared queue", root), "shared queue retry");
    const refresh = vi.spyOn(c, "refreshTasks");
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    vi.mocked(mini.kv.get).mockImplementationOnce(async key => {
      if (key === K.queued) await pending;
      return get(key);
    });
    try {
      await act(() => { retry.click(); retry.click(); });
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(retry.disabled).toBe(true);
      expect(root.textContent).toContain("Checking the shared queue");
      expect(root.textContent).not.toContain("Couldn’t read the shared queue");
      expect(root.textContent).toContain("Last confirmed peer run");
      expect(root.textContent).toContain("Showing its last loaded entries.");
      expect(root.textContent).not.toContain("Nothing is running");
      expect(root.querySelector(".tasks-head")?.textContent).not.toContain("queued 0 ·");
    } finally { await act(async () => { finish(); await pending; }); }
    await until(() => expect(root.textContent).not.toContain("Last confirmed peer run"));
    expect(root.querySelector(".tasks-head")?.textContent).toContain("queued 0 ·");
    expect(root.textContent).not.toContain("Couldn’t read the shared queue.");
    expect(await get(K.queued)).toBeUndefined();
    expect(streams()).toBe(0);
  });
});

describe("publishing the shared Tasks queue", () => {
  // This pane's previously queued run just stopped waiting. Publishing now must retire only its own stale row.
  async function seed() {
    const { c, mini, streams } = await setup();
    // TypeScript allows bracket access to private members so the fixture can drive publication without a model turn.
    const pending = "lastQueued";
    const owner = "owner";
    const publish = "publishQueued";
    c[pending] = "previously waiting";
    const own = { id: "mine:waiting", owner: c[owner], at: Date.now(), title: "Just stopped waiting" };
    const other = { id: "peer:waiting", owner: "peer", at: Date.now(), title: "Peer’s waiting report" };
    return { c, publishQueued: () => c[publish](), mini, own, other, streams };
  }

  it.each(["read failure", "concurrent publication"] as const)("keeps another pane's waiting run after a %s", async issue => {
    const { c, publishQueued, mini, own, other, streams } = await seed();
    const get = mini.kv.get.bind(mini.kv);
    await mini.kv.set(K.queued, issue === "read failure" ? [own, other] : [own]);
    let observed = false;
    const read = vi.spyOn(mini.kv, "get").mockImplementation(async key => {
      const value = await get(key);
      if (key !== K.queued || observed) return value;
      observed = true;
      if (issue === "read failure") throw new Error("Fixture queue read unavailable");
      await mini.kv.set(key, [...(value as QueuedTask[]), other]);
      return value;
    });
    try {
      await publishQueued();
      read.mockRestore();
      expect(observed).toBe(true);
      expect(await get(K.queued)).toEqual(issue === "read failure" ? [own, other] : [other]);
      await c.loadTasks();
      expect(c.state.tasks.queued).toContainEqual(other);
      expect(streams()).toBe(0);
    } finally { read.mockRestore(); }
  });

  it("retries stale own-row cleanup without dropping another pane’s queue", async () => {
    const { publishQueued, mini, own, other, streams } = await seed();
    const get = mini.kv.get.bind(mini.kv);
    const set = mini.kv.set.bind(mini.kv);
    const cap = mini.cap.bind(mini);
    await set(K.queued, [own, other]);
    const fail = () => { throw new Error("Fixture queue write unavailable"); };
    const setAttempt = vi.spyOn(mini.kv, "set").mockImplementation(async (key, value) => {
      if (key === K.queued) fail();
      return set(key, value);
    });
    const capAttempt = vi.spyOn(mini, "cap").mockImplementation(async (name, op, args) => {
      if (name === "storage.kv" && op === "compareExchange" && args.key === K.queued) fail();
      return cap(name, op, args);
    });
    try {
      await publishQueued();
      expect(await get(K.queued)).toEqual([own, other]);
      setAttempt.mockRestore();
      capAttempt.mockRestore();
      await publishQueued();
      expect(await get(K.queued)).toEqual([other]);
      expect(streams()).toBe(0);
    } finally { setAttempt.mockRestore(); capAttempt.mockRestore(); }
  });
});

describe("AGT-11 · Remove a queued run", () => {
  it("takes a run that has not started out of the queue, never touching the running one, and Undo puts it back in line", async () => {
    const f = await oneRunningOneQueued();
    const { c } = f;
    const queuedRow = rowWith("Archive old chats");
    expect(queuedRow.textContent).toContain("Queued");
    const remove = need(btn("Remove", queuedRow), "Remove");
    expect(remove.getAttribute("aria-label")).toBe("Remove Archive old chats from the queue");
    await click(remove);
    await until(() => expect(c.state.queueRemoved?.length).toBe(1));
    // It left the line: nothing waits for the slot, the running run still runs and no second model call was made.
    expect(c.state.slots.queued).toBe(0);
    expect(c.state.slots.running).toBe(1);
    expect(f.streams()).toBe(1);
    const held = c.session.snapshot;
    expect(held.running).toBe(false);
    expect(held.queue.map((q) => q.text)).toEqual(["Archive old chats"]);
    await settle(5);
    const removedRow = rowWith("Removed from the queue");
    expect(removedRow.textContent).toContain("Archive old chats");
    expect(btn("Remove", root)).toBeUndefined();

    await click(btn("Undo", removedRow));
    await until(() => expect(c.state.slots.queued).toBe(1));
    expect(c.session.snapshot.waiting).toBe(true);
    expect(c.state.queueRemoved).toEqual([]);
    await until(() => expect(root.textContent).not.toContain("Removed from the queue"));

    // The first run ends: the put-back run takes the slot and starts.
    f.release();
    await until(() => expect(f.streams()).toBe(2));
    f.release();
  });

  it("Dismiss drops the Undo and leaves the message held in its chat; closing the page drops them all", async () => {
    const f = await oneRunningOneQueued();
    const { c } = f;
    await click(btn("Remove", root));
    await until(() => expect(root.textContent).toContain("Removed from the queue"));
    await click([...root.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Dismiss Archive old chats"));
    await until(() => expect(root.textContent).not.toContain("Removed from the queue"));
    expect(c.session.snapshot.queue.map((q) => q.text)).toEqual(["Archive old chats"]);
    expect(c.state.slots.queued).toBe(0);
    // Removed again after Undo, then the page closes: its Undo goes with it, the message stays held.
    c.session.resume();
    await until(() => expect(c.state.slots.queued).toBe(1));
    await until(async () => {
      await act(() => c.loadTasks());
      expect(btn("Remove", root)).toBeTruthy();
    });
    await click(btn("Remove", root));
    await until(() => expect(c.state.queueRemoved?.length).toBe(1));
    await act(() => render(null, root));
    expect(c.state.queueRemoved).toEqual([]);
    expect(c.session.snapshot.queue.map((q) => q.text)).toEqual(["Archive old chats"]);
    f.release();
  });

  it("does not carry a late removal receipt into a reopened Tasks view", async () => {
    const f = await oneRunningOneQueued();
    const { c } = f;
    let finish!: () => void;
    const held = new Promise<void>(resolve => { finish = resolve; });
    const idle = c.session.idle.bind(c.session);
    const wait = vi.spyOn(c.session, "idle").mockImplementationOnce(async () => { await idle(); await held; });
    try {
      await click(btn("Remove", root));
      expect(wait).toHaveBeenCalledTimes(1);
      await act(() => render(null, root));
      await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
      await act(async () => { finish(); await held; });
      await until(() => expect(c.state.slots.queued).toBe(0));
      expect(c.session.snapshot.queue.map(q => q.text)).toEqual(["Archive old chats"]);
      expect(root.textContent).not.toContain("Removed from the queue");
      expect(btn("Undo", root)).toBeUndefined();
      expect(f.streams()).toBe(1);
    } finally {
      finish();
      f.release();
    }
  });

  it("offers no Undo once the held message is gone", async () => {
    const f = await oneRunningOneQueued();
    const { c } = f;
    const q = c.state.tasks.queued.find((x) => x.title === "Archive old chats") ?? { id: "", title: "", at: 0, owner: "" };
    expect(c.canRemoveWaiting(q)).toBe(true);
    await act(async () => { await c.removeWaiting(q); });
    expect(c.canUndoRemoveWaiting(q.id)).toBe(true);
    // The person drops the held message from the chat's queue: there is nothing left to put back.
    const id = need(c.session.snapshot.queue[0], "held message").id;
    await act(async () => { await c.removeQueued(id); });
    expect(c.canUndoRemoveWaiting(q.id)).toBe(false);
    expect(c.undoRemoveWaiting(q.id)).toBe(false);
    await settle(5);
    expect(root.textContent).not.toContain("Removed from the queue");
    expect(c.state.slots.queued).toBe(0);
    f.release();
  });

  it("never removes a run that has started, nor one queued in another Agent pane", async () => {
    const f = await oneRunningOneQueued();
    const { c } = f;
    const mine = need(c.state.tasks.queued.find((x) => x.title === "Archive old chats"), "queued entry");
    const other = { id: "vzzz:conv_9", title: "Weekly report", at: Date.now(), owner: "vzzz", conversationId: "conv_9" };
    expect(c.canRemoveWaiting(other)).toBe(false);
    expect(await c.removeWaiting(other)).toBe(false);
    // The running chat's own entry would name a session that is running, not waiting.
    f.release();
    await until(() => expect(c.state.slots.queued).toBe(0));
    expect(c.canRemoveWaiting(mine)).toBe(false);
    expect(await c.removeWaiting(mine)).toBe(false);
    await until(() => expect(f.streams()).toBe(2));
    f.release();
  });

  it("a row queued in another Agent pane says so and has no Remove", async () => {
    const { c } = await setup();
    await c.mini.kv.set("agent.queued", []);
    const other = { id: "vzzz:conv_9", title: "Weekly report", at: Date.now(), owner: "vzzz", conversationId: "conv_9" };
    c.set({ tasks: { ...c.state.tasks, loaded: true, queued: [other] } });
    vi.spyOn(c, "watchTasks").mockReturnValue(() => {});
    await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
    const row = rowWith("Weekly report");
    expect(row.textContent).toContain("in another Agent pane");
    expect(btn("Remove", row)).toBeUndefined();
    expect(need(root.querySelector(".tasks-head"), "header").textContent).toContain("queued 1");
  });
});

describe("Open chat from Agent Tasks", () => {
  const conversation = (id: string, title: string): Conversation => ({
    id, title, createdAt: 1, updatedAt: 2, items: [], history: [],
  });
  const task = "Finished task to open";
  const openButton = () => need(btn("Open chat", rowWith(task)), "Open chat");
  async function show(c: Controller, onOpenChat: () => void) {
    await act(() => render(<Tasks c={c} onOpenChat={onOpenChat} />, root));
    await until(() => expect(root.textContent).toContain(task));
  }

  it("does not change the selected chat after a delayed Tasks open is abandoned", async () => {
    const { c, streams } = await setup();
    const selected = conversation("conv_here", "Current chat");
    const target = conversation("conv_target", "Finished task chat");
    await c.store.saveConversation(selected);
    await c.store.saveConversation(target);
    await c.store.saveRun(run("r_done", { title: task, conversationId: target.id }));
    await act(async () => { await c.open(selected.id); });
    const read = c.store.getConversation.bind(c.store);
    let finish!: (value: Conversation) => void;
    const pending = new Promise<Conversation>((resolve) => { finish = resolve; });
    const get = vi.spyOn(c.store, "getConversation").mockImplementation((id) => id === target.id ? pending : read(id));
    const opened = vi.spyOn(c, "open");
    const onOpenChat = vi.fn();
    try {
      await show(c, onOpenChat);
      await click(openButton());
      expect(get.mock.calls).toContainEqual([target.id]);
      await act(() => render(<p>Another Agent surface</p>, root));
      await act(async () => { finish(target); await opened.mock.results[0]?.value; });
      expect(c.state.conv?.id).toBe(selected.id);
      expect(onOpenChat).not.toHaveBeenCalled();
      expect(root.textContent).toContain("Another Agent surface");
      expect(streams()).toBe(0);
    } finally { finish(target); }
  });

  it("keeps Tasks open when the chat cannot be loaded, then allows a deliberate retry", async () => {
    const { c, streams } = await setup();
    const target = conversation("conv_target", "Finished task chat");
    await c.store.saveRun(run("r_done", { title: task, conversationId: target.id }));
    const opened = vi.spyOn(c, "open");
    const onOpenChat = vi.fn();
    await show(c, onOpenChat);
    await click(openButton());
    await act(async () => { await opened.mock.results[0]?.value; });
    expect(onOpenChat).not.toHaveBeenCalled();
    expect(rowWith(task).querySelector('[role="alert"]')?.textContent).toContain("Could not open this run’s chat");
    expect(openButton().disabled).toBe(false);

    await c.store.saveConversation(target);
    const retry = openButton();
    await act(async () => { retry.click(); retry.click(); });
    await until(() => expect(onOpenChat).toHaveBeenCalledTimes(1));
    expect(opened.mock.calls.map(([id]) => id)).toEqual([target.id, target.id]);
    expect(rowWith(task).querySelector('[role="alert"]')).toBeNull();
    expect(c.state.conv?.id).toBe(target.id);
    expect(streams()).toBe(0);
  });
});


describe("Follow the exact live run after taking it over from Tasks", () => {
  it.each(["closed Tasks", "newer chat", "missing chat", "current Tasks"] as const)(
    "keeps live takeover separate from follow-on navigation (%s)", async (change) => {
      const { c, mini, views, streams } = await setup();
      const task = "Live worker report";
      const selected: Conversation = { id: "conv_selected", title: "Current chat", createdAt: 1, updatedAt: 2, items: [], history: [] };
      const target: Conversation = { ...selected, id: "conv_live", title: "Live report chat" };
      const liveRun = run("r_live", { title: task, status: "running", conversationId: target.id, tabId: "tab_live", endedAt: undefined });
      await c.store.saveConversation(selected);
      if (change !== "missing chat") await c.store.saveConversation(target);
      await c.store.saveRun(liveRun);
      await act(async () => { await c.open(selected.id); });

      let release!: () => void;
      let reading = false;
      const hold = new Promise<void>(resolve => { release = resolve; });
      const readChat = c.store.getConversation.bind(c.store);
      vi.spyOn(c.store, "getConversation").mockImplementation(async id => {
        if (id === target.id && change === "closed Tasks") { reading = true; await hold; }
        return readChat(id);
      });
      const readRun = c.store.getRun.bind(c.store);
      vi.spyOn(c.store, "getRun").mockImplementation(async id => {
        if (id === liveRun.id && change === "newer chat") { reading = true; await hold; }
        return readRun(id);
      });
      const cap = vi.spyOn(mini, "cap");
      const take = vi.spyOn(c, "takeOver");
      const onOpenChat = vi.fn();
      try {
        await act(() => render(<Tasks c={c} onOpenChat={onOpenChat} />, root));
        await until(() => expect(rowWith(task).textContent).toContain("Control"));
        await click(btn("Control", rowWith(task)));
        const takeButton = need([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
          .find(item => item.querySelector(".run-menu-label")?.textContent === "Take over"), "Take over");
        await click(takeButton);
        if (change === "closed Tasks" || change === "newer chat") {
          await until(() => expect(reading).toBe(true));
          if (change === "closed Tasks") await act(() => render(<p>Another Agent surface</p>, root));
          else {
            expect(c.state.conv?.id).toBe(target.id);
            await act(async () => { await c.open(selected.id); });
          }
        }
        await act(async () => { release(); await take.mock.results[0]?.value; });

        expect(take).toHaveBeenCalledTimes(1);
        const writes = cap.mock.calls.filter(([kind, op, arg]) => kind === "storage.kv" && op === "compareExchange" && arg.key === K.ctl(liveRun.id));
        expect(writes).toHaveLength(1);
        expect(writes[0][2].replacement.value).toMatchObject({ cmd: "takeover" });
        expect(streams()).toBe(0);
        if (change === "current Tasks") {
          expect(c.state.conv?.id).toBe(target.id);
          expect(views).toEqual([{ app: "dev.mini.browser", view: "main", slot: "pane", params: { tabId: liveRun.tabId } }]);
          expect(onOpenChat).toHaveBeenCalledTimes(1);
        } else {
          expect(c.state.conv?.id).toBe(selected.id);
          expect(views).toEqual([]);
          expect(onOpenChat).not.toHaveBeenCalled();
        }
      } finally { release(); }
    },
  );
});

it.each([
  { race: "left workspace", choice: "Resume" },
  { race: "left and returned", choice: "Resume" },
  { race: "already running", choice: "Resume" },
  { race: "now paused", choice: "Cancel pause" },
  { race: "closed menu", choice: "Resume" },
] as const)("P3838 retires live Tasks $choice after $race before repaint", async ({ race, choice }) => {
  const { c, mini, views, streams } = await setup();
  vi.spyOn(c, "watchTasks").mockReturnValue(() => {});
  const previous = mini.context.workspace;
  let contextListener: ((event: unknown) => void) | undefined;
  const listen = mini.on.bind(mini);
  vi.spyOn(mini, "on").mockImplementation((key, callback) => {
    if (key !== "context") return listen(key, callback);
    contextListener = callback;
    return () => {
      if (contextListener !== callback) return false;
      contextListener = undefined;
      return true;
    };
  });
  const switchTo = (workspace: string) => {
    mini.context.workspace = workspace;
    contextListener?.({ context: { ...mini.context } });
  };
  const paused = choice === "Resume";
  const name = "Live report";
  const summary = { ...runSummary(run("r_resume", { title: name, status: "running", endedAt: undefined })), paused };
  const showRun = (nextPaused = paused, pausing = !paused) => c.set({ tasks: {
    ...c.state.tasks, loaded: true, runs: [{ ...summary, paused: nextPaused }], pausing: pausing ? [summary.id] : [],
  } });
  const cap = vi.spyOn(mini, "cap");
  const resume = vi.spyOn(c, "requestResume");
  const writes = () => cap.mock.calls.filter(([kind, op, data]) => kind === "storage.kv" && op === "compareExchange" && data.key === K.ctl(summary.id));
  const trigger = () => need(btn(paused ? "Resume…" : "Control", rowWith(name)), "live run menu");
  const menuItem = () => need([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    .find(item => item.querySelector(".run-menu-label")?.textContent === choice), choice);

  showRun();
  await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
  await click(trigger());
  const stale = menuItem();
  await act(() => {
    if (race === "left workspace" || race === "left and returned") switchTo("other-workspace");
    if (race === "left and returned") switchTo(previous);
    if (race === "already running") showRun(false, false);
    if (race === "now paused") showRun(true, false);
    if (race === "closed menu") trigger().click();
    expect(stale.isConnected).toBe(true);
    stale.click();
  });
  expect(resume, "a retired Tasks menu must not request resume").not.toHaveBeenCalled();
  expect(writes()).toEqual([]);

  await act(() => {
    if (race === "left workspace") switchTo(previous);
    showRun();
  });
  await click(trigger());
  const current = menuItem();
  await act(async () => { current.click(); current.click(); await resume.mock.results[0]?.value; });
  expect(resume).toHaveBeenCalledExactlyOnceWith(summary.id);
  expect(writes()).toHaveLength(1);
  expect(writes()[0][2].replacement.value).toMatchObject({ cmd: "resume" });
  expect(streams()).toBe(0);
  expect(views).toEqual([]);
});

describe("AGT-11 · open a task's run in a pane", () => {
  it("asks the shell to open the run in a pane and to say so with Undo (the task's title names it)", async () => {
    const { c, views } = await setup();
    await c.store.saveRun(run("r_done", { title: "Tidy Downloads" }));
    await act(() => render(<Tasks c={c} onOpenChat={() => {}} />, root));
    await until(() => expect(root.textContent).toContain("Tidy Downloads"));
    const row = rowWith("Tidy Downloads");
    await click(btn("Trace", row));
    expect(views.at(-1)).toEqual({ view: "run", params: { runId: "r_done" }, slot: "pane", undoName: "Tidy Downloads" });
  });
});
