// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ChangesPane } from "../src/ui/ChangesPane";
import type { Controller, UiState } from "../src/ui/controller";

it("honors worktree removal cancellation and keeps the branch after the latest unchecked choice", async () => {
  const repo = "/fixture/checkout";
  const removeWorktree = vi.fn(async () => true);
  const c = {
    gitRepo: () => ({ repo }),
    gitChanges: async () => ({ status: { repo, branch: "fixture", ahead: 0, behind: 0, files: [] }, diff: { files: [], patch: null } }),
    removeWorktree,
  } as unknown as Controller;
  const s = { conv: { id: "fixture-chat", worktree: { path: repo, branch: "fixture", base: "main" } }, sessions: {}, runs: {} } as unknown as UiState;
  const root = document.body.appendChild(document.createElement("div"));
  const button = (label: string) => {
    const found = [...root.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
    if (!found) throw new Error(`Missing worktree action: ${label}`);
    return found;
  };
  const branch = () => {
    const input = root.querySelector<HTMLInputElement>('[role="alertdialog"] input[type="checkbox"]');
    if (!input) throw new Error("Missing branch checkbox");
    return input;
  };
  try {
    await act(async () => render(<ChangesPane c={c} s={s} />, root));
    await vi.waitFor(() => expect(button("Remove worktree…")).toBeDefined());
    await act(() => button("Remove worktree…").click());
    await act(() => { const stale = button("Remove"); button("Cancel").click(); stale.click(); });
    expect(removeWorktree).not.toHaveBeenCalled();

    await act(() => button("Remove worktree…").click());
    await act(() => branch().click());
    expect(branch().checked).toBe(true);
    await act(async () => { const confirm = button("Remove"); branch().click(); confirm.click(); confirm.click(); });
    expect(removeWorktree).toHaveBeenCalledExactlyOnceWith("fixture-chat", { deleteBranch: false, force: true });
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
