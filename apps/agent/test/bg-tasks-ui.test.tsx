// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { MemoryKv } from "../src/core/store";
import { Controller } from "../src/ui/controller";
import { useCtl } from "../src/ui/common";
import { BackgroundTasks } from "../src/ui/Inspector";
import { runTurn } from "../src/core/loop";
import { FakePlatform, done, opts } from "./fake";

it("shows background state and output and wires the Kill button", async () => {
  const { run } = await runTurn(new FakePlatform({ script: [[done()]] }), { text: "go", options: opts() });
  run.bgTasks = [{ taskId: "bg-1", runId: run.id, command: "sh build", state: "running", outputCursor: 5, tail: "building" }];
  const c = { set: vi.fn(), refreshBackgroundTasks: vi.fn(async () => {}) };
  const root = document.createElement("div");
  await act(() => render(<BackgroundTasks c={c} run={run} />, root));
  expect(root.textContent).toContain("Background tasks");
  expect(root.textContent).toContain("running");
  expect(root.textContent).toContain("building");
  const output = root.querySelector<HTMLElement>('[role="region"][aria-label="Output of sh build"]');
  expect(output?.textContent).toBe("building");
  expect(output?.tabIndex).toBe(0); // it scrolls, so the keyboard can reach it
  await act(() => root.querySelector<HTMLButtonElement>("button")!.click());
  expect(c.refreshBackgroundTasks).toHaveBeenCalledWith(run, "bg-1");
  await act(() => render(null, root));
});
it.each(["end", "switch"] as const)("does not refresh obsolete background tasks after %s", async action => {
  const { run } = await runTurn(new FakePlatform({ script: [[done()]] }), { text: "fixture", options: opts() });
  const task = { taskId: "fixture-job", runId: run.id, command: "fixture", state: "running" as const, outputCursor: 0, tail: "" };
  const first = { ...run, bgTasks: [task] };
  const next = { ...first, id: action === "switch" ? "next-run" : first.id,
    bgTasks: [{ ...task, state: "exited" as const }] };
  let finish!: (error?: Error) => void;
  const held = new Promise<void>((resolve, reject) => { finish = error => error ? reject(error) : resolve(); });
  const c = { set: vi.fn(), refreshBackgroundTasks: vi.fn(async () => {}).mockReturnValueOnce(held) };
  const root = document.body.appendChild(document.createElement("div"));
  vi.useFakeTimers();
  try {
    await act(() => render(<BackgroundTasks c={c} run={first} />, root));
    expect(c.refreshBackgroundTasks).toHaveBeenCalledExactlyOnceWith(first);
    await act(() => render(<BackgroundTasks c={c} run={next} />, root));
    await act(async () => {
      finish(action === "switch" ? new Error("An obsolete refresh failed") : undefined);
      await held.catch(() => {});
      await vi.advanceTimersByTimeAsync(3200);
    });
    expect(c.set).not.toHaveBeenCalled();
    expect(c.refreshBackgroundTasks).toHaveBeenCalledExactlyOnceWith(first);
  } finally {
    finish();
    await held.catch(() => {});
    await act(() => render(null, root));
    root.remove();
    vi.useRealTimers();
  }
});
it("reopens the exact Agent background result without running it again", async () => {
  const fake = new FakePlatform({ script: [[done()]] });
  const { run, conversation } = await runTurn(fake, { text: "Inspect fixture status", options: opts() });
  const job = { taskId: "recorded-fixture-job", runId: run.id, command: "fixture only", state: "running" as const, outputCursor: 0, tail: "" };
  const stored = Object.assign(run, { bgTasks: [job] });
  const kv = new MemoryKv();
  let finished = false;
  type Cell = { present: boolean; value?: unknown };
  const cap = vi.fn(async (kind: string, op: string, input?: { taskId?: string; cursor?: number; key?: string; expected?: Cell; replacement?: Cell }) => {
    if (kind === "storage.kv" && op === "compareExchange" && input?.key && input.expected && input.replacement) {
      const { key, expected, replacement } = input;
      return { swapped: await kv.compareExchange(key, expected.present ? expected.value : undefined, replacement.present ? replacement.value : undefined) };
    }
    if (kind !== "host.process") return {};
    expect(input?.taskId).toBe(job.taskId);
    if (op === "status") return { state: finished ? "exited" : "running", ...(finished ? { exitCode: 0 } : {}), startedAt: 1 };
    if (op === "read") return { data: finished && input?.cursor === 0 ? "Exact fixture result recorded while away" : "", cursor: finished ? 32 : 0, truncatedBefore: false };
    throw new Error(`Unexpected process operation: ${op}`);
  });
  const capStream = vi.fn();
  const mini = {
    context: { workspace: "local:fixture" }, settings: {}, kv, cap, capStream, on: () => () => {}, ui: {},
    actions: { list: async () => [] }, model: { models: async () => [] },
  };
  const c = new Controller(mini as never, { settings: {}, token: "fixture", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "fixture" },
    view: { id: "main", instance: "fixture", slot: "pane" }, context: mini.context, theme: "light" } as never);
  const root = document.body.appendChild(document.createElement("div"));
  const Status = () => {
    const state = useCtl(c);
    const selected = state.conv?.id === conversation.id ? state.runs[run.id] : undefined;
    return selected ? <BackgroundTasks c={c} run={selected} /> : null;
  };
  const statusChecks = () => cap.mock.calls.filter(([kind, op]) => kind === "host.process" && op === "status").length;
  vi.useFakeTimers();
  try {
    await c.store.saveConversation(conversation);
    await c.store.saveRun(stored);
    await act(async () => { expect(await c.open(conversation.id)).toBe(true); render(<Status />, root); });
    expect(root.textContent).toContain("running");
    const initial = statusChecks();
    await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
    expect(statusChecks()).toBeGreaterThan(initial);
    await act(() => render(null, root));
    const beforeReopen = statusChecks();
    finished = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(statusChecks()).toBe(beforeReopen);

    await act(async () => { expect(await c.open(conversation.id)).toBe(true); render(<Status />, root); });
    expect(statusChecks()).toBe(beforeReopen + 1);
    expect(root.textContent).toContain("exited");
    expect(root.textContent).toContain("Exact fixture result recorded while away");
    expect((await c.store.getRun(run.id))?.bgTasks).toMatchObject([{ taskId: job.taskId, state: "exited", exitCode: 0, tail: "Exact fixture result recorded while away" }]);
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(statusChecks()).toBe(beforeReopen + 1);
    expect(capStream).not.toHaveBeenCalled();
    expect(cap.mock.calls.filter(([kind]) => kind === "host.process").every(([, op]) => op === "status" || op === "read")).toBe(true);
  } finally {
    await act(() => render(null, root));
    c.dispose();
    root.remove();
    vi.useRealTimers();
  }
});

it("stops a background task once and ignores its late error after switching runs", async () => {
  const { run } = await runTurn(new FakePlatform({ script: [[done()]] }), { text: "fixture", options: opts() });
  const first = { ...run, bgTasks: [{ taskId: "first", runId: run.id, command: "first fixture", state: "running" as const, outputCursor: 0, tail: "" }] };
  const second = { ...run, id: "other-run", bgTasks: [{ taskId: "second", runId: "other-run", command: "second fixture", state: "running" as const, outputCursor: 0, tail: "" }] };
  let fail = (_error: Error) => {};
  const held = new Promise<void>((_resolve, reject) => { fail = reject; });
  const stop = vi.fn(async (id: string) => { if (id === "first") await held; });
  const c = { set: vi.fn(), refreshBackgroundTasks: vi.fn(async (_run, id?: string) => { if (id) await stop(id); }) };
  const root = document.body.appendChild(document.createElement("div"));
  const button = () => {
    const item = root.querySelector("button");
    if (!item) throw new Error("Missing background task control");
    return item;
  };
  try {
    await act(() => render(<BackgroundTasks c={c} run={first} />, root));
    const old = button();
    await act(() => { old.click(); old.click(); });
    expect(stop).toHaveBeenCalledExactlyOnceWith("first");
    expect(button().disabled).toBe(true);
    await act(() => render(<BackgroundTasks c={c} run={second} />, root));
    expect(button().disabled).toBe(false);
    await act(async () => { fail(new Error("First run no longer active")); await held.catch(() => {}); });
    expect(c.set).not.toHaveBeenCalled();
    await act(async () => button().click());
    expect(stop.mock.calls).toEqual([["first"], ["second"]]);
  } finally {
    fail(new Error("Fixture closed"));
    await held.catch(() => {});
    await act(() => render(null, root));
    root.remove();
  }
});
