// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ChangesPane } from "../src/ui/ChangesPane";
import type { Controller, UiState } from "../src/ui/controller";

function need<T>(value: T | undefined | null, label: string): T {
  if (value == null) throw new Error(`Missing ${label}`);
  return value;
}

function defer<T>() {
  let finish = (_value: T): void => {};
  const result = new Promise<T>((resolve) => { finish = resolve; });
  return { result, finish };
}

it("keeps keyboard focus on setup status when a passive poll retires Stop", async () => {
  const root = document.createElement("div");
  const outside = document.createElement("button");
  outside.type = "button";
  outside.textContent = "Independent keyboard target";
  document.body.append(root, outside);
  const unexpected = vi.fn((): never => { throw new Error("A passive setup-status fixture must not call an action, Git operation, or fetch"); });
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(unexpected);
  const landed: Record<string, boolean> = {};
  const stopButton = () => [...root.querySelectorAll<HTMLButtonElement>(".ag-wt-setup button")].find((button) => button.textContent?.trim() === "Stop");
  const statusLine = () => need(root.querySelector<HTMLElement>('.ag-wt-setup [role="status"]'), "setup status");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    for (const owner of ["outside", "stop"] as const) {
      const id = `fictional-${owner}`;
      const repo = `fictional-metadata-${owner}`;
      const gitRepo = vi.fn((context?: { id?: string }) => {
        if (context && context.id !== id) return unexpected();
        return { repo };
      });
      const gitChanges = vi.fn(async (scope: string, target: { repo: string }) => {
        if (scope !== "unstaged" || target.repo !== repo) return unexpected();
        return { status: { repo, branch: "fictional", ahead: 0, behind: 0, files: [] }, diff: { files: [], patch: null } };
      });
      type SetupStatus = Awaited<ReturnType<Controller["worktreeSetupStatus"]>>;
      const initial = defer<SetupStatus>();
      const terminal = defer<SetupStatus>();
      const replies = [initial.result, terminal.result];
      const worktreeSetupStatus = vi.fn((chat: string): Promise<SetupStatus> => {
        if (chat !== id) return unexpected();
        return replies.shift() ?? unexpected();
      });
      const c = {
        gitRepo, gitChanges, worktreeSetupStatus,
        gitPatch: unexpected, gitCreatePR: unexpected, gitCommit: unexpected, removeWorktree: unexpected,
        worktreeSetupOutput: unexpected, stopWorktreeSetup: unexpected,
      } as unknown as Controller;
      const s = {
        conv: { id, worktree: { path: repo, repo, branch: "fictional", base: "fictional-base", setup: { hash: "fixture", startedAt: 1, taskId: id } } },
        sessions: {}, runs: {},
      } as unknown as UiState;
      await act(async () => { render(<ChangesPane c={c} s={s} />, root); for (let turn = 0; turn < 10; turn++) await Promise.resolve(); });
      expect(worktreeSetupStatus).toHaveBeenCalledExactlyOnceWith(id);
      expect(gitChanges).toHaveBeenCalledTimes(1);
      expect(statusLine().textContent).toBe("Checking setup status…");
      expect(stopButton()).toBeUndefined();
      expect(unexpected).not.toHaveBeenCalled();

      await act(async () => { initial.finish({ state: "running" }); await initial.result; });
      const metadataLocatorCount = gitRepo.mock.calls.length;
      expect(metadataLocatorCount).toBeGreaterThan(0);
      const status = statusLine();
      expect(status.textContent).toBe("Setup is running…");
      const stop = need(stopButton(), "running setup Stop");
      const from = owner === "outside" ? outside : stop;
      await act(() => from.focus());
      expect(document.activeElement).toBe(from);

      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(worktreeSetupStatus.mock.calls).toEqual([[id], [id]]);
      await act(async () => { terminal.finish({ state: "exited", exitCode: 0 }); await terminal.result; });
      expect(gitChanges).toHaveBeenCalledTimes(1);
      expect(gitRepo).toHaveBeenCalledTimes(metadataLocatorCount);
      expect(statusLine()).toBe(status);
      expect(status.textContent).toBe("Setup finished.");
      expect(stopButton()).toBeUndefined();
      expect(stop.isConnected).toBe(false);
      expect(outside.isConnected).toBe(true);
      expect(unexpected).not.toHaveBeenCalled();
      landed[owner] = document.activeElement === (owner === "outside" ? outside : status);
      await act(() => render(null, root));
    }
    expect(landed).toEqual({ outside: true, stop: true });
  } finally {
    await act(() => render(null, root));
    vi.clearAllTimers();
    vi.useRealTimers();
    root.remove();
    outside.remove();
    fetch.mockRestore();
  }
});
