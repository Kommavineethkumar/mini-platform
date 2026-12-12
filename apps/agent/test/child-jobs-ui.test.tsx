// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { runTurn } from "../src/core/loop";
import { ChildJobCards } from "../src/ui/parts";
import type { Controller } from "../src/ui/controller";
import { done, FakePlatform, opts, text } from "./fake";

it("shows persisted async states and cancels the selected child run", async () => {
  const p = new FakePlatform({ script: [[text("done"), done()]] });
  const { run } = await runTurn(p, { text: "parent", options: opts() });
  run.childJobs = [
    { id: "child-a", parentRunId: run.id, runId: "run-a", state: "running", startedAt: 1, delivered: false },
    { id: "child-b", parentRunId: run.id, runId: "run-b", state: "done", startedAt: 1, endedAt: 2, delivered: true },
  ];
  const requestStop = vi.fn(async () => {});
  const controller = { requestStop } as unknown as Controller;
  const root = document.createElement("div"); document.body.append(root);
  try {
    act(() => render(<ChildJobCards run={run} c={controller} />, root));
    // Each helper is named and its state said in a word; the raw job id and state are not shown.
    const cards = [...root.querySelectorAll(".sub-card")];
    expect(cards.map((el) => el.querySelector(".sub-name")?.textContent)).toEqual(["Background helper", "Background helper"]);
    expect(cards.map((el) => /Working|Done/.exec(el.textContent ?? "")?.[0])).toEqual(["Working", "Done"]);
    expect(cards.every((el) => el.querySelector(".ag-face"))).toBe(true);
    expect(root.textContent).not.toContain("child-a");
    const cancel = [...root.querySelectorAll("button")].filter((b) => b.textContent === "Cancel child");
    expect(cancel).toHaveLength(1); await act(async () => { cancel[0].click(); });
    expect(requestStop).toHaveBeenCalledWith("run-a");
  } finally { act(() => render(null, root)); root.remove(); }
});
