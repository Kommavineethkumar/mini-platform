// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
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
