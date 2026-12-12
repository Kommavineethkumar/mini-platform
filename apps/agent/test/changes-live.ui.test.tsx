// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { settledToolCalls } from "../src/ui/changes";
import { ChangesPane } from "../src/ui/ChangesPane";
import { DiffView } from "../src/ui/DiffView";
import type { Controller, UiState } from "../src/ui/controller";
import type { Run, Step } from "../src/core/types";

const repo = "/fixture-repo";
const step = (id: string, status: Step["status"], kind: Step["kind"] = "tool"): Step => ({ id, kind, title: id, status, startedAt: 1 });
const run = (...steps: Step[]) => ({ id: "r1", steps } as unknown as Run);
const state = (running: boolean, r: Run): UiState => ({
  conv: { id: "c1", lastRunId: "r1" }, sessions: { c1: { running, runId: "r1", queue: [] } }, runs: { r1: r },
}) as unknown as UiState;
const controller = (gitChanges: () => Promise<unknown>) => ({
  gitRepo: () => ({ repo }), gitChanges, gitDiscard: async () => {},
}) as unknown as Controller;
const changes = (calls: { n: number }) => async () => {
  calls.n++;
  return { status: { repo, branch: "b", ahead: 0, behind: 0, files: [{ path: "a.txt", index: ".", worktree: "M", unstaged: true }] }, diff: { files: [], patch: null } };
};

it("counts only the calls that have finished, and only while a run goes", () => {
  const r = run(step("a", "ok"), step("b", "running"), step("c", "waiting"), step("d", "error"), step("e", "ok", "agent"), step("f", "ok", "model"));
  expect(settledToolCalls(true, r)).toBe(3);
  expect(settledToolCalls(false, r)).toBe(0);
  expect(settledToolCalls(true, undefined)).toBe(0);
});

it("reads git again soon after a tool call finishes in the run going, once for a burst, not for a call still running", async () => {
  const calls = { n: 0 };
  const c = controller(changes(calls));
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(async () => render(<ChangesPane c={c} s={state(true, run(step("a", "ok")))} />, root));
    await vi.waitFor(() => expect(root.querySelector(".ag-change")).not.toBeNull());
    const first = calls.n;
    await act(async () => render(<ChangesPane c={c} s={state(true, run(step("a", "ok"), step("b", "running")))} />, root));
    await new Promise((r) => setTimeout(r, 450));
    expect(calls.n).toBe(first);
    await act(async () => render(<ChangesPane c={c} s={state(true, run(step("a", "ok"), step("b", "ok")))} />, root));
    await act(async () => render(<ChangesPane c={c} s={state(true, run(step("a", "ok"), step("b", "ok"), step("c", "ok")))} />, root));
    expect(calls.n).toBe(first);
    await vi.waitFor(() => expect(calls.n).toBe(first + 1));
    await new Promise((r) => setTimeout(r, 450));
    expect(calls.n).toBe(first + 1);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("makes no read after the pane is closed with one still waiting", async () => {
  const calls = { n: 0 };
  const c = controller(changes(calls));
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(async () => render(<ChangesPane c={c} s={state(true, run(step("a", "ok")))} />, root));
    await vi.waitFor(() => expect(root.querySelector(".ag-change")).not.toBeNull());
    const first = calls.n;
    await act(async () => render(<ChangesPane c={c} s={state(true, run(step("a", "ok"), step("b", "ok")))} />, root));
    await act(() => render(null, root));
    await new Promise((r) => setTimeout(r, 450));
    expect(calls.n).toBe(first);
  } finally {
    root.remove();
  }
});

it("does not read again for tool calls when no run is going", async () => {
  const calls = { n: 0 };
  const c = controller(changes(calls));
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(async () => render(<ChangesPane c={c} s={state(false, run(step("a", "ok")))} />, root));
    await vi.waitFor(() => expect(root.querySelector(".ag-change")).not.toBeNull());
    const first = calls.n;
    await act(async () => render(<ChangesPane c={c} s={state(false, run(step("a", "ok"), step("b", "ok")))} />, root));
    await new Promise((r) => setTimeout(r, 450));
    expect(calls.n).toBe(first);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("queues the current diff comment once, and never queues one after Cancel", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const onComment = vi.fn();
  const diff = { path: "fixture.ts", unified: "@@ -1 +1 @@\n-old value\n+new value" };
  const field = () => {
    const input = root.querySelector<HTMLTextAreaElement>('[aria-label="Line comment"]');
    if (!input || !input.form) throw new Error("Missing line comment form");
    return { input, form: input.form };
  };
  const type = (input: HTMLTextAreaElement, next: string) => {
    input.value = next;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const submit = (form: HTMLFormElement) => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); };
  const open = () => root.querySelector<HTMLButtonElement>('[aria-label="Comment on new line 1"]')?.click();
  try {
    await act(() => render(<DiffView diff={diff} review={{ repo, patchHash: "fixture-patch" }} onComment={onComment} />, root));
    await act(open);
    const first = field();
    await act(() => type(first.input, "Canceled wording"));
    await act(() => {
      [...first.form.querySelectorAll("button")].find(b => b.textContent === "Cancel")?.click();
      submit(first.form);
    });
    expect(onComment).not.toHaveBeenCalled();
    await act(open);
    const second = field();
    await act(() => type(second.input, "Earlier wording"));
    await act(() => {
      type(second.input, "Final reviewed wording");
      submit(second.form);
      submit(second.form);
    });
    expect(onComment).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      path: "fixture.ts", side: "new", line: 1, patchHash: "fixture-patch", text: "Final reviewed wording",
    }));
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
