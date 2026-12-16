// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { settledToolCalls } from "../src/ui/changes";
import { ChangesPane } from "../src/ui/ChangesPane";
import { DiffView } from "../src/ui/DiffView";
import type { Controller, UiState } from "../src/ui/controller";
import type { Run, Step } from "../src/core/types";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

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

it("retries the exact repository read once and replaces its settled error while checking", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  let fail = () => {};
  let settle = () => {};
  const result = await changes({ n: 0 })();
  const heldFailure = new Promise<never>((_, reject) => { fail = () => reject(new Error("Still unavailable")); });
  const heldSuccess = new Promise<typeof result>(resolve => { settle = () => resolve(result); });
  const caughtFailure = heldFailure.catch(() => {});
  const gitChanges = vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => result)
    .mockRejectedValueOnce(new Error("Repository unavailable"))
    .mockReturnValueOnce(heldFailure)
    .mockReturnValueOnce(heldSuccess);
  const gitStage = vi.fn(), gitDiscard = vi.fn(), gitCommit = vi.fn();
  const c = Object.assign(controller(gitChanges), { gitStage, gitDiscard, gitCommit });
  const header = () => root.querySelector<HTMLButtonElement>('[aria-label="Refresh changes"]')!;
  const inline = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry changes");
  try {
    await act(async () => render(<ChangesPane c={c} s={state(false, run())} />, root));
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toContain("Repository unavailable"));
    const first = header();
    await act(() => { first.click(); first.click(); });
    expect(gitChanges).toHaveBeenCalledTimes(2);
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(root.querySelector('[role="status"]')?.textContent).toContain("Reading the repository");
    expect(root.querySelector(".ag-change")).toBeNull();
    await act(async () => { fail(); await caughtFailure; });
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toContain("Still unavailable"));

    const retry = inline();
    expect(retry).toBeDefined();
    await act(() => { retry?.click(); header().click(); });
    expect(gitChanges.mock.calls).toEqual(Array.from({ length: 3 }, () => ["unstaged", { repo, base: undefined }]));
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(root.querySelector('[role="status"]')?.textContent).toContain("Reading the repository");
    await act(async () => { settle(); await heldSuccess; });
    await vi.waitFor(() => expect(root.querySelector(".ag-change")?.textContent).toContain("a.txt"));
    expect(inline()).toBeUndefined();
    expect(gitStage).not.toHaveBeenCalled();
    expect(gitDiscard).not.toHaveBeenCalled();
    expect(gitCommit).not.toHaveBeenCalled();
  } finally {
    fail();
    settle();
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
    if (!input?.form) throw new Error("Missing line comment form");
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

const mountDiffComment = () => {
  const root = document.body.appendChild(document.createElement("div"));
  const onComment = vi.fn();
  return {
    root, onComment,
    show(path = "fixture.txt", diffRepo = repo, patchHash = "fixture-patch") {
      return act(() => render(
        <DiffView diff={{ path, unified: "@@ -1 +1 @@\n-old wording\n+new wording" }} review={{ repo: diffRepo, patchHash }} onComment={onComment} />,
        root,
      ));
    },
    pick(side: "old" | "new") {
      must(root.querySelector<HTMLButtonElement>(`[aria-label="Comment on ${side} line 1"]`), "comment button").click();
    },
    field: () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Line comment"]'),
    notice: () => root.querySelector("form [role=status]")?.textContent,
    async dispose() {
      await act(() => render(null, root));
      root.remove();
    },
  };
};

it.each([
  ["same line", "new", "  Keep this wording  "],
  ["other line", "old", "  Keep this wording  "],
  ["other line during composition", "old", ""],
] as const)("keeps the unsent diff comment when choosing the %s", async (_case, side, words) => {
  const fixture = mountDiffComment();
  try {
    await fixture.show();
    await act(() => fixture.pick("new"));
    const input = must(fixture.field(), "comment field");
    await act(() => {
      if (words) {
        input.value = words;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      } else {
        input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      }
      fixture.pick(side);
    });
    expect(fixture.field()).toBe(input);
    expect(input.value).toBe(words);
    expect(fixture.notice()).toBe("Finish or cancel this line comment before choosing a line.");
    expect(fixture.onComment).not.toHaveBeenCalled();

    const cancel = must([...must(input.form, "comment form").querySelectorAll("button")].find(b => b.textContent === "Cancel"), "cancel button");
    await act(() => cancel.click());
    expect(fixture.field()).toBeNull();
    await act(() => fixture.pick("old"));
    expect(fixture.field()).not.toBe(input);
    expect(fixture.field()?.value).toBe("");
    expect(fixture.notice()).toBeUndefined();
    expect(fixture.onComment).not.toHaveBeenCalled();
  } finally {
    await fixture.dispose();
  }
});

it.each([
  ["different file", "other.txt", repo, "fixture-patch"],
  ["different patch", "fixture.txt", repo, "later-patch"],
  ["different repository", "fixture.txt", "/other-fixture-repo", "fixture-patch"],
] as const)("does not transfer an unsent diff comment to a %s", async (_case, path, diffRepo, patchHash) => {
  const fixture = mountDiffComment();
  try {
    await fixture.show();
    await act(() => fixture.pick("new"));
    const input = must(fixture.field(), "comment field");
    await act(() => {
      input.value = "Only the original diff";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await fixture.show(path, diffRepo, patchHash);
    expect(fixture.field()).toBeNull();
    await act(() => fixture.pick("old"));
    expect(fixture.field()?.value).toBe("");
    expect(fixture.notice()).toBeUndefined();
    expect(fixture.onComment).not.toHaveBeenCalled();
  } finally {
    await fixture.dispose();
  }
});

function patchFixture() {
  const gitChanges = vi.fn(async () => ({
    status: { repo, branch: "b", ahead: 0, behind: 0, files: ["a.txt", "b.txt"].map((path) => ({ path, index: ".", worktree: "M", unstaged: true })) },
    diff: { files: [], patch: null },
  }));
  const gitPatch = vi.fn(async (_scope: string, _path: string) => ({ patch: null }));
  const gitStage = vi.fn();
  const gitDiscard = vi.fn();
  const c = { ...controller(gitChanges), gitPatch, gitStage, gitDiscard } as unknown as Controller;
  return { c, gitChanges, gitPatch, gitStage, gitDiscard };
}

it("reopens a failed file patch without caching its rejection or showing it over an empty result", async () => {
  const { c, gitChanges, gitPatch } = patchFixture();
  gitPatch.mockRejectedValueOnce(new Error("Temporary diff failure"));
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(async () => render(<ChangesPane c={c} s={state(false, run())} />, root));
    await vi.waitFor(() => expect(root.querySelector('button.ag-change-name[title="a.txt"]')).not.toBeNull());
    const row = must(root.querySelector<HTMLButtonElement>('button.ag-change-name[title="a.txt"]'), "row");
    await act(async () => row.click());
    await vi.waitFor(() => expect(root.textContent).toContain("Temporary diff failure"));
    await act(async () => row.click());
    await act(async () => row.click());
    await vi.waitFor(() => expect(gitPatch).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(root.textContent).toContain("No text diff."));
    expect(root.textContent).not.toContain("Temporary diff failure");
    await act(async () => row.click());
    await act(async () => row.click());
    expect(gitPatch).toHaveBeenCalledTimes(2); // A confirmed patch result stays cached.
    expect(gitChanges).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it.each([true, false])("retries only the failed file patch once and keeps keyboard context (Retry owns focus: %s)", async (focusRetry) => {
  const { c, gitChanges, gitPatch, gitStage, gitDiscard } = patchFixture();
  let completeRetry!: () => void;
  const pending = new Promise<{ patch: null }>((resolve) => { completeRetry = () => resolve({ patch: null }); });
  gitPatch
    .mockRejectedValueOnce(new Error("Temporary diff failure"))
    .mockResolvedValueOnce({ patch: null })
    .mockReturnValueOnce(pending);
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(async () => render(<ChangesPane c={c} s={state(false, run())} />, root));
    await vi.waitFor(() => expect(root.querySelector('button.ag-change-name[title="a.txt"]')).not.toBeNull());
    const row = (file: string) => must(root.querySelector<HTMLButtonElement>(`button.ag-change-name[title="${file}"]`), `row ${file}`);
    await act(async () => row("a.txt").click());
    await vi.waitFor(() => expect(root.textContent).toContain("Temporary diff failure"));
    await act(async () => row("b.txt").click());
    await vi.waitFor(() => expect(root.textContent).toContain("No text diff."));
    const a = must(row("a.txt").closest("li"), "a row item");
    const b = must(row("b.txt").closest("li"), "b row item");
    const retry = must([...a.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Retry diff"), "retry button");
    const before = focusRetry ? retry : row("b.txt");
    const after = focusRetry ? row("a.txt") : row("b.txt");
    before.focus();
    expect(document.activeElement).toBe(before);
    await act(async () => { retry.click(); retry.click(); });
    expect(gitPatch.mock.calls).toEqual([
      ["unstaged", "a.txt", { repo, base: undefined }],
      ["unstaged", "b.txt", { repo, base: undefined }],
      ["unstaged", "a.txt", { repo, base: undefined }],
    ]);
    expect(a.textContent).toContain("Loading patch…");
    expect(retry.isConnected).toBe(false);
    expect(document.activeElement).toBe(after);
    await act(async () => completeRetry());
    await vi.waitFor(() => expect(a.textContent).toContain("No text diff."));
    expect(document.activeElement).toBe(after);
    expect(a.textContent).not.toContain("Temporary diff failure");
    expect(b.textContent).toContain("No text diff.");
    expect(row("b.txt").getAttribute("aria-expanded")).toBe("true");
    expect(gitChanges).toHaveBeenCalledTimes(1);
    expect(gitStage).not.toHaveBeenCalled();
    expect(gitDiscard).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
