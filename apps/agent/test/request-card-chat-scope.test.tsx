// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { Step } from "../src/core/types";
import { RequestCard } from "../src/ui/AskCard";
import type { Controller } from "../src/ui/controller";

const step: Step = { id: "fixture-step", kind: "tool", action: "fixture.read.v1", title: "Read fixture", status: "waiting", startedAt: 1 };

it.each([
  ["steer", true], ["block", true], ["steer", false], ["block", false],
] as const)("handles %s safely when switching chats during stop is %s", async (action, switchChat) => {
  const root = document.createElement("div");
  const send = vi.fn(async () => true);
  const addPermissionRule = vi.fn(async () => {});
  let release!: () => void;
  const snapshot = { running: true, runId: "origin-run" };
  const stop = vi.fn(() => { snapshot.running = false; });
  const idle = new Promise<void>(resolve => { release = resolve; });
  const fixture = { state: { conv: { id: "origin", bot: false } },
    session: { snapshot, stop, idle: () => idle }, send, addPermissionRule };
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
      await act(() => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    } else await act(() => button("Block in this chat").click());
    expect(stop).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    expect(addPermissionRule).not.toHaveBeenCalled();
    if (switchChat) fixture.state.conv = { id: "replacement", bot: true };
    await act(async () => release());
    expect(send).toHaveBeenCalledTimes(!switchChat && action === "steer" ? 1 : 0);
    expect(addPermissionRule).toHaveBeenCalledTimes(!switchChat && action === "block" ? 1 : 0);
    if (!switchChat && action === "steer") expect(send).toHaveBeenCalledWith("Instead, do: Review the fixture instead", { literal: true });
    if (!switchChat && action === "block") expect(addPermissionRule).toHaveBeenCalledWith(expect.objectContaining({ scope: "chat" }));
  } finally {
    await act(() => render(null, root));
  }
});
