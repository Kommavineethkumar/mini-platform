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
      await act(() => button("No, do this instead…").click());
      const field = root.querySelector<HTMLInputElement>(".ask-text input");
      if (!field) throw new Error("Missing steering field");
      await act(() => { field.value = "Review the fixture instead"; field.dispatchEvent(new Event("input", { bubbles: true })); });
      const form = field.form;
      if (!form) throw new Error("Missing steering form");
      advanceRun();
      await act(() => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    } else {
      advanceRun();
      await act(() => button("Always say no in this chat").click());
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

it.each(["final text", "composition", "canceled form"] as const)("No, do this instead only submits the current finished form: %s", async (scenario) => {
  const root = document.createElement("div");
  document.body.append(root);
  const send = vi.fn(async () => true);
  const snapshot = { running: true, runId: "ordinary-run" };
  const stop = vi.fn(() => { snapshot.running = false; });
  const fixture = { state: { conv: { id: "origin" }, runs: { "ordinary-run": { status: "waiting", steps: [step] } } },
    session: { snapshot, stop, idle: async () => undefined }, send };
  const field = () => {
    const box = root.querySelector<HTMLInputElement>(".ask-text input");
    if (!box) throw new Error("Missing direction");
    return box;
  };
  const open = () => {
    const button = [...root.querySelectorAll("button")].find(b => b.textContent === "No, do this instead…");
    if (!button) throw new Error("Missing No, do this instead");
    button.click();
  };
  const input = (value: string) => {
    field().value = value;
    field().dispatchEvent(new Event("input", { bubbles: true }));
  };
  const submit = (box: HTMLInputElement = field()) => {
    box.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  };
  const pressEscape = (box: HTMLInputElement = field(), composing = false) => {
    box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: composing, bubbles: true, cancelable: true }));
  };
  try {
    await act(() => render(<RequestCard c={fixture as unknown as Controller} step={step} runId="ordinary-run" />, root));
    await act(open);
    await act(() => input("Use short headings."));
    if (scenario === "final text") {
      await act(async () => { input("Use short paragraphs."); submit(); });
    } else if (scenario === "composition") {
      await act(() => {
        field().dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        input("短");
        submit();
      });
      expect(stop).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
      await act(() => pressEscape(field(), true));
      expect(field().value).toBe("短");
      await act(async () => {
        field().value = "短い段落にする。";
        field().dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
        submit();
      });
    } else {
      await act(() => {
        const old = field();
        pressEscape(old);
        submit(old);
      });
      expect(stop).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
      expect(root.querySelector(".ask-text")).toBeNull();
      await act(open);
      expect(field().value).toBe("Use short headings.");
      await act(async () => { input("Use short paragraphs."); submit(); });
    }
    const final = scenario === "composition" ? "短い段落にする。" : "Use short paragraphs.";
    expect(stop).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledExactlyOnceWith(`Instead, do: ${final}`, { literal: true });
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each([
  ["its app by name, and no line that repeats the title", { id: "n_42" }, [["Where", "Notes"]]],
  ["the words of the input in place of a repeated title", { id: "n_42", text: "Old shopping list" }, [["What", "“Old shopping list”"], ["Where", "Notes"]]],
] as const)("a request without the host's card says %s", async (_name, input, lines) => {
  const root = document.createElement("div");
  const waiting: Step = { ...step, action: "notes.delete.v1", title: "Delete note", input };
  const c = { state: { conv: { id: "origin" }, runs: {}, actions: [{ id: "notes.delete.v1", appName: "Notes" }] } };
  try {
    await act(() => render(<RequestCard c={c as unknown as Controller} step={waiting} />, root));
    const cells = [...root.querySelectorAll(".mini-approval-cell:not([data-undo])")].map((x) => [x.querySelector("dt")?.textContent, x.querySelector("dd")?.textContent]);
    expect(cells).toEqual(lines);
  } finally {
    await act(() => render(null, root));
  }
});
