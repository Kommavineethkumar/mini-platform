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
