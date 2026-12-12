// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { Step } from "../src/core/types";
import { RequestCard } from "../src/ui/AskCard";
import type { Controller } from "../src/ui/controller";

const step: Step = { id: "fixture-step", request: "fixture-request", kind: "tool", action: "fixture.read.v1", title: "Read fixture", status: "waiting", startedAt: 1 };

it.each([
  ["steer", "switch chat"], ["block", "switch chat"], ["steer", "current"], ["block", "current"],
  ["steer", "resolved request"], ["block", "resolved request"], ["steer", "replaced request"], ["block", "replaced request"],
] as const)("handles %s from a Request Card: %s", async (action, context) => {
  const root = document.createElement("div");
  const send = vi.fn(async () => true);
  const addPermissionRule = vi.fn(async () => {});
  let release!: () => void;
  const snapshot = { running: true, runId: "origin-run" };
  const stop = vi.fn(() => { snapshot.running = false; });
  const idle = new Promise<void>(resolve => { release = resolve; });
  const run = { status: "waiting", steps: [step] };
  const fixture = { state: { conv: { id: "origin", bot: false }, runs: { "origin-run": run } },
    session: { snapshot, stop, idle: () => idle }, send, addPermissionRule };
  const retired = context === "resolved request" || context === "replaced request";
  const advanceRun = () => {
    // The controller's new run is already visible to handlers, but the old card has not repainted.
    if (context === "resolved request") {
      run.status = "running";
      run.steps = [{ ...step, status: "ok" }];
    } else if (context === "replaced request") run.steps = [{ ...step, request: "replacement-request" }];
  };
  const button = (name: string) => {
    const found = [...root.querySelectorAll("button")].find(b => b.textContent === name);
    if (!found) throw new Error(`Missing button: ${name}`);
    return found;
  };
  try {
    await act(() => render(<RequestCard c={fixture as unknown as Controller} step={step} runId="origin-run" />, root));
    if (action === "steer") {
      await act(() => button("Deny & steer…").click());
      const field = root.querySelector<HTMLInputElement>(".ask-text input");
      if (!field) throw new Error("Missing steering field");
      await act(() => { field.value = "Review the fixture instead"; field.dispatchEvent(new Event("input", { bubbles: true })); });
      const form = field.form;
      if (!form) throw new Error("Missing steering form");
      advanceRun();
      await act(() => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    } else {
      advanceRun();
      await act(() => button("Block in this chat").click());
    }
    if (retired) {
      await act(async () => release());
      expect(stop).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
      expect(addPermissionRule).not.toHaveBeenCalled();
      return;
    }
    expect(stop).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    expect(addPermissionRule).not.toHaveBeenCalled();
    if (context === "switch chat") fixture.state.conv = { id: "replacement", bot: true };
    await act(async () => release());
    expect(send).toHaveBeenCalledTimes(context === "current" && action === "steer" ? 1 : 0);
    expect(addPermissionRule).toHaveBeenCalledTimes(context === "current" && action === "block" ? 1 : 0);
    if (context === "current" && action === "steer") expect(send).toHaveBeenCalledWith("Instead, do: Review the fixture instead", { literal: true });
    if (context === "current" && action === "block") expect(addPermissionRule).toHaveBeenCalledWith(expect.objectContaining({ scope: "chat" }));
  } finally {
    release();
    await act(() => render(null, root));
  }
});
