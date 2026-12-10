// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ChangesPane } from "../src/ui/ChangesPane";
import type { Controller, UiState } from "../src/ui/controller";

it.each(["cancel", "change scope"] as const)("keeps repository changes after %s retires the discard review", async action => {
  const repo = "/fixture-repo";
  const discard = vi.fn(async () => {});
  const c = {
    gitRepo: () => ({ repo }),
    gitChanges: async () => ({
      status: { repo, branch: "fixture", ahead: 0, behind: 0, files: [
        { path: "alpha.txt", index: ".", worktree: "M", unstaged: true },
        { path: "beta.txt", index: ".", worktree: "M", unstaged: true },
      ] },
      diff: { files: [], patch: null },
    }),
    gitDiscard: discard,
  } as unknown as Controller;
  const s = { conv: null, sessions: {}, runs: {} } as unknown as UiState;
  const root = document.body.appendChild(document.createElement("div"));
  const button = (label: string | RegExp) => {
    const found = [...root.querySelectorAll("button")].find(el => {
      const text = el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "";
      return typeof label === "string" ? text === label : label.test(text);
    });
    if (!found) throw new Error(`Missing Changes action: ${label}`);
    return found;
  };
  try {
    await act(async () => render(<ChangesPane c={c} s={s} />, root));
    await vi.waitFor(() => expect(button("Discard changes to alpha.txt")).toBeDefined());
    await act(() => button("Discard changes to alpha.txt").click());
    await act(() => {
      const old = button("Discard");
      button(action === "cancel" ? "Cancel" : /^Staged/).click();
      old.click();
    });
    expect(discard).not.toHaveBeenCalled();

    if (action === "change scope") await act(() => button(/^Unstaged/).click());
    await vi.waitFor(() => expect(button("Discard changes to beta.txt")).toBeDefined());
    await act(() => button("Discard changes to beta.txt").click());
    await act(async () => { const confirm = button("Discard"); confirm.click(); confirm.click(); });
    expect(discard).toHaveBeenCalledExactlyOnceWith(["beta.txt"], false, { repo });
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});


it("does not stage from the old Agent Changes scope before its replacement paints", async () => {
  const repo = "/fixture-repo";
  const stage = vi.fn(async () => {});
  const c = {
    gitRepo: () => ({ repo }),
    gitChanges: async () => ({
      status: { repo, branch: "fixture", ahead: 0, behind: 0, files: [
        { path: "alpha.txt", index: ".", worktree: "M", unstaged: true },
      ] },
      diff: { files: [], patch: null },
    }),
    gitStage: stage,
  } as unknown as Controller;
  const s = { conv: null, sessions: {}, runs: {} } as unknown as UiState;
  const root = document.body.appendChild(document.createElement("div"));
  const button = (label: RegExp) => {
    const found = [...root.querySelectorAll("button")].find(el => label.test(el.getAttribute("aria-label") ?? el.textContent?.trim() ?? ""));
    if (!found) throw new Error(`Missing Changes action: ${label}`);
    return found;
  };
  try {
    await act(async () => render(<ChangesPane c={c} s={s} />, root));
    await vi.waitFor(() => expect(button(/^Stage all$/)).toBeDefined());
    await act(() => {
      const oldAll = button(/^Stage all$/), oldFile = button(/^Stage alpha.txt$/);
      button(/^Staged/).click();
      oldAll.click();
      oldFile.click();
    });
    expect(stage).not.toHaveBeenCalled();
    await act(() => button(/^Unstaged/).click());
    await vi.waitFor(() => expect(button(/^Stage alpha.txt$/)).toBeDefined());
    await act(async () => { button(/^Stage alpha.txt$/).click(); });
    expect(stage).toHaveBeenCalledExactlyOnceWith(["alpha.txt"], true, { repo });
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});


it("keeps Agent Changes staging actions from racing before repaint", async () => {
  const repo = "/fixture-repo";
  let release!: () => void;
  const held = new Promise<void>(done => { release = done; });
  const stage = vi.fn(async () => {}).mockImplementationOnce(async () => { await held; });
  const c = {
    gitRepo: () => ({ repo }),
    gitChanges: async () => ({
      status: { repo, branch: "fixture", ahead: 0, behind: 0, files: [
        { path: "alpha.txt", index: ".", worktree: "M", unstaged: true },
      ] },
      diff: { files: [], patch: null },
    }),
    gitStage: stage,
  } as unknown as Controller;
  const s = { conv: null, sessions: {}, runs: {} } as unknown as UiState;
  const root = document.body.appendChild(document.createElement("div"));
  const button = (label: string) => {
    const found = [...root.querySelectorAll("button")].find(el => (el.getAttribute("aria-label") ?? el.textContent?.trim()) === label);
    if (!found) throw new Error(`Missing Changes action: ${label}`);
    return found;
  };
  try {
    await act(async () => render(<ChangesPane c={c} s={s} />, root));
    await vi.waitFor(() => expect(button("Stage alpha.txt").disabled).toBe(false));
    await act(() => { button("Stage alpha.txt").click(); button("Stage all").click(); });
    expect(stage).toHaveBeenCalledExactlyOnceWith(["alpha.txt"], true, { repo });
    await act(async () => { release(); await held; });
    await vi.waitFor(() => expect(button("Stage all").disabled).toBe(false));
    await act(async () => { button("Stage all").click(); });
    expect(stage.mock.calls).toEqual([[["alpha.txt"], true, { repo }], [[], true, { repo }]]);
  } finally {
    release();
    await act(() => render(null, root));
    root.remove();
  }
});
