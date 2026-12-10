// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { setupHash } from "../src/core/worktree-config";
import { ChangesPane } from "../src/ui/ChangesPane";
import { Controller, type UiState } from "../src/ui/controller";
import { CONFIG, REPO, WT, config, seedHost, seedInit } from "./worktreeSeedFixture";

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

it("stops a worktree's setup script before removing its folder", async () => {
  const script = "pnpm install --offline";
  const file = config({ setup: script });
  const host = seedHost({ files: { [`${REPO}/${CONFIG}`]: file, [`${WT}/${CONFIG}`]: file } });
  const c = new Controller(host.mini as never, seedInit as never);
  try {
    await c.load();
    const id = await c.newWorktreeThread({ title: "Fix login", seed: { share: [], copy: [], setupHash: setupHash(script) } });
    expect(host.tasks.get("task-1")?.state).toBe("running");
    expect(await c.removeWorktree(id ?? "", { force: true })).toBe(true);
    expect(host.order).toEqual(["worktreeAdd", "start task-1", "kill task-1", "worktreeRemove"]);
    expect(host.removed).toEqual([{ repo: REPO, path: WT, force: true }]);
    expect(c.state.conv?.worktree).toBeUndefined();
  } finally {
    await c.dispose();
  }
});

it("stops a worktree's setup script when its chat is deleted", async () => {
  const script = "pnpm install --offline";
  const file = config({ setup: script });
  const host = seedHost({ files: { [`${REPO}/${CONFIG}`]: file, [`${WT}/${CONFIG}`]: file } });
  const c = new Controller(host.mini as never, seedInit as never);
  try {
    await c.load();
    const id = await c.newWorktreeThread({ title: "Fix login", seed: { share: [], copy: [], setupHash: setupHash(script) } });
    expect(host.tasks.get("task-1")?.state).toBe("running");
    await c.remove(id ?? "");
    expect(host.order).toEqual(["worktreeAdd", "start task-1", "kill task-1"]);
    expect(host.tasks.get("task-1")?.state).not.toBe("running");
  } finally {
    await c.dispose();
  }
});

it("removes a worktree whose setup script the host has forgotten", async () => {
  const script = "pnpm install --offline";
  const file = config({ setup: script });
  const host = seedHost({ files: { [`${REPO}/${CONFIG}`]: file, [`${WT}/${CONFIG}`]: file } });
  const c = new Controller(host.mini as never, seedInit as never);
  try {
    await c.load();
    const id = await c.newWorktreeThread({ title: "Fix login", seed: { share: [], copy: [], setupHash: setupHash(script) } });
    host.restart();
    expect(await c.removeWorktree(id ?? "")).toBe(true);
    expect(host.order).toEqual(["worktreeAdd", "start task-1", "worktreeRemove"]);
  } finally {
    await c.dispose();
  }
});
