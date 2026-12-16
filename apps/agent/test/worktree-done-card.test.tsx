// @vitest-environment happy-dom
// AGT-25: the "Done in the worktree" card at the end of a worktree thread.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DONE_FILES_SHOWN, WorktreeDoneCard, showsWorktreeDone, worktreeDone, type WorktreeDoneCardProps } from "../src/ui/WorktreeDoneCard";

const WT = { path: "/repo/.mini/worktrees/fix-login", branch: "mini/fix-login", base: "main", baseCommit: "abc123", repo: "/repo", createdAt: 1 };
const file = (path: string, extra: Record<string, unknown> = {}) => ({ path, index: " ", worktree: "M", staged: false, unstaged: true, untracked: false, conflicted: false, ...extra });
const dfile = (path: string) => ({ path, additions: 1, deletions: 0, binary: false });

function ctl(opts: { statusFiles?: ReturnType<typeof file>[]; diffFiles?: ReturnType<typeof dfile>[] } = {}) {
  return {
    gitChanges: vi.fn(async () => ({
      status: { repo: WT.path, branch: WT.branch, head: "def", upstream: null, ahead: 0, behind: 0, files: opts.statusFiles ?? [], clean: !(opts.statusFiles ?? []).length },
      diff: { files: opts.diffFiles ?? [], patch: null, truncated: false, additions: 0, deletions: 0, staged: false, base: "abc123" },
    })),
    gitCreatePR: vi.fn(async () => "https://example.test/compare/mini%2Ffix-login?expand=1"),
    removeWorktree: vi.fn(async () => true),
    toggleInspector: vi.fn(),
  };
}

const conv = { id: "chat-1", title: "Fix login", worktree: WT } as unknown as WorktreeDoneCardProps["conv"];
const run = { id: "run-1", status: "done", segments: [{ type: "text", text: "Fixed the login check." }] } as unknown as WorktreeDoneCardProps["run"];

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const button = (label: string) => {
  const hit = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
  if (!hit) throw new Error(`Missing ${label}`);
  return hit;
};
const show = async (c: ReturnType<typeof ctl>, running = false) => {
  await act(async () => render(<WorktreeDoneCard c={c as never} conv={conv} run={run} running={running} />, root));
  await act(async () => { await Promise.resolve(); });
};

describe("worktreeDone", () => {
  it("lists every changed path once: commits since the base, then edits not committed", () => {
    const d = worktreeDone({ repo: "/w", files: [file("b.ts"), file("c.ts", { untracked: true })] }, { files: [dfile("a.ts"), dfile("b.ts")] });
    expect(d).toEqual({ files: ["a.ts", "b.ts", "c.ts"], uncommitted: 2, repo: "/w" });
    expect(worktreeDone({ repo: "/w", files: [] }, null).files).toEqual([]);
  });

  it("shows only after a finished run of a worktree chat, while nothing runs", () => {
    expect(showsWorktreeDone({ worktree: WT }, { status: "done" }, false)).toBe(true);
    expect(showsWorktreeDone({ worktree: WT }, { status: "done" }, true)).toBe(false);
    expect(showsWorktreeDone({ worktree: WT }, { status: "running" }, false)).toBe(false);
    expect(showsWorktreeDone({ worktree: WT }, { status: "error" }, false)).toBe(false);
    expect(showsWorktreeDone({}, { status: "done" }, false)).toBe(false);
    expect(showsWorktreeDone({ worktree: WT }, undefined, false)).toBe(false);
  });
});

describe("WorktreeDoneCard", () => {
  it("names the branch and the changed files, compared with the base commit", async () => {
    const c = ctl({ diffFiles: [dfile("src/login.ts"), dfile("test/login.test.ts")] });
    await show(c);
    expect(c.gitChanges).toHaveBeenCalledWith("base", { repo: WT.path, base: "abc123" });
    const card = root.querySelector("section.ag-wt-done");
    expect(card?.getAttribute("aria-label")).toBe("Done in the worktree · 2 files changed");
    expect(card?.querySelector(".ag-wt-done-branch")?.textContent).toBe("mini/fix-login");
    expect([...root.querySelectorAll('[aria-label="Changed files"] li')].map((li) => li.textContent)).toEqual(["src/login.ts", "test/login.test.ts"]);
  });

  it("shows nothing when the worktree has no changes", async () => {
    await show(ctl());
    expect(root.querySelector(".ag-wt-done")).toBeNull();
  });

  it("distinguishes an unreadable change summary from no changes and retries only the exact read", async () => {
    const c = ctl({ diffFiles: [dfile("src/login.ts")] });
    c.gitChanges.mockRejectedValueOnce(new Error("offline"));
    await show(c);
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Could not read the worktree changes.");
    expect(root.querySelector('[aria-label="Changed files"]')).toBeNull();
    expect([...root.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(["Retry changes"]);
    await act(async () => {
      const retry = button("Retry changes");
      retry.click();
      retry.click();
    });
    expect(c.gitChanges.mock.calls).toEqual([
      ["base", { repo: WT.path, base: "abc123" }],
      ["base", { repo: WT.path, base: "abc123" }],
    ]);
    expect(root.querySelector('[aria-label="Changed files"]')?.textContent).toBe("src/login.ts");
    expect(c.gitCreatePR).not.toHaveBeenCalled();
    expect(c.removeWorktree).not.toHaveBeenCalled();
    expect(c.toggleInspector).not.toHaveBeenCalled();
  });

  it("confirms no changes after a deliberate retry of the exact worktree read", async () => {
    const c = ctl();
    let finish!: () => void;
    const confirmed = await c.gitChanges.getMockImplementation()!();
    c.gitChanges.mockRejectedValueOnce(new Error("offline")).mockImplementationOnce(() =>
      new Promise((resolve) => { finish = () => resolve(confirmed); }),
    );
    await show(c);
    await act(() => { const retry = button("Retry changes"); retry.click(); retry.click(); });
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Checking worktree changes…");
    await act(async () => finish());
    expect(root.querySelector('[role="status"]')?.textContent).toBe("No file changes reported in this worktree.");
    expect(root.querySelector('[aria-label="Changed files"]')).toBeNull();
    expect(root.querySelector("button")).toBeNull();
    expect(c.gitChanges.mock.calls).toEqual([
      ["base", { repo: WT.path, base: "abc123" }],
      ["base", { repo: WT.path, base: "abc123" }],
    ]);
    expect(c.gitCreatePR).not.toHaveBeenCalled();
    expect(c.removeWorktree).not.toHaveBeenCalled();
    expect(c.toggleInspector).not.toHaveBeenCalled();
  });

  it("ignores a retry outcome after switching worktrees", async () => {
    const c = ctl({ diffFiles: [dfile("src/old.ts")] });
    let finish!: () => void;
    const original = c.gitChanges.getMockImplementation();
    if (!original) throw new Error("Missing git changes mock");
    c.gitChanges.mockRejectedValueOnce(new Error("offline")).mockImplementationOnce(() =>
      new Promise((resolve) => { finish = () => { void original().then(resolve); }; }),
    );
    await show(c);
    await act(() => button("Retry changes").click());
    expect(button("Checking changes…").disabled).toBe(true);
    const next = { ...conv, worktree: { ...WT, path: "/repo/.mini/worktrees/next", branch: "mini/next" } };
    const replacement = ctl({ diffFiles: [dfile("src/current.ts")] });
    await act(() => render(<WorktreeDoneCard c={replacement as never} conv={next} run={run} running={false} />, root));
    await act(async () => finish());
    expect(root.querySelector('[aria-label="Changed files"]')?.textContent).toBe("src/current.ts");
    expect(c.gitChanges).toHaveBeenCalledTimes(2);
    expect(replacement.gitChanges).toHaveBeenCalledExactlyOnceWith("base", { repo: next.worktree.path, base: "abc123" });
  });

  it("counts the files past the first few", async () => {
    await show(ctl({ diffFiles: Array.from({ length: DONE_FILES_SHOWN + 3 }, (_, i) => dfile(`f${i}.ts`)) }));
    const items = [...root.querySelectorAll('[aria-label="Changed files"] li')];
    expect(items).toHaveLength(DONE_FILES_SHOWN + 1);
    expect(items.at(-1)?.textContent).toBe("+3 more");
  });

  it("holds Create PR until the changes are committed, and offers Review changes", async () => {
    const c = ctl({ statusFiles: [file("src/login.ts")] });
    await show(c);
    expect(root.textContent).toContain("1 file is not committed yet");
    expect(button("Create PR").disabled).toBe(true);
    await act(() => button("Review changes").click());
    expect(c.toggleInspector).toHaveBeenCalledWith(true, "files");
  });

  it("Create PR pushes through the existing controller call, once, with the run's summary", async () => {
    const c = ctl({ diffFiles: [dfile("src/login.ts")] });
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await show(c);
    await act(async () => { button("Create PR").click(); button("Create PR").click(); });
    expect(c.gitCreatePR).toHaveBeenCalledTimes(1);
    const [repo, prefill] = c.gitCreatePR.mock.calls[0] as unknown as [string, { title: string; body: string }];
    expect(repo).toBe(WT.path);
    expect(prefill.title).toBe("Fixed the login check.");
    expect(prefill.body).toContain("Fixed the login check.");
    expect(open).toHaveBeenCalledOnce();
    expect(root.querySelector('a[href^="https://example.test/"]')?.textContent).toBe("Open pull request form");
  });

  it("Remove worktree asks first, and removes with the branch only when ticked", async () => {
    const c = ctl({ diffFiles: [dfile("src/login.ts")] });
    await show(c);
    await act(() => button("Remove worktree…").click());
    expect(root.querySelector('[role="alertdialog"]')?.textContent).toContain("Uncommitted changes there are lost");
    await act(() => button("Cancel").click());
    expect(c.removeWorktree).not.toHaveBeenCalled();

    await act(() => button("Remove worktree…").click());
    await act(() => root.querySelector<HTMLInputElement>('[role="alertdialog"] input[type="checkbox"]')?.click());
    await act(async () => { button("Remove").click(); });
    expect(c.removeWorktree).toHaveBeenCalledExactlyOnceWith("chat-1", { deleteBranch: true, force: true });
  });

  it("does not remove a worktree when Cancel wins before the confirmation repaints", async () => {
    const c = ctl({ diffFiles: [dfile("src/login.ts")] });
    await show(c);
    await act(() => button("Remove worktree…").click());
    await act(() => {
      const confirmation = button("Remove");
      button("Cancel").click();
      confirmation.click();
    });
    expect(c.removeWorktree).not.toHaveBeenCalled();
  });

  it("does not carry a removal confirmation over to a replacement worktree", async () => {
    const c = ctl({ diffFiles: [dfile("src/login.ts")] });
    await show(c);
    await act(() => button("Remove worktree…").click());
    const previous = button("Remove");
    const next = { ...conv, id: "chat-next", worktree: { ...WT, path: "/repo/.mini/worktrees/next", branch: "mini/next" } };
    await act(async () => {
      render(<WorktreeDoneCard c={c as never} conv={next} run={run} running={false} />, root);
      const stale = [...root.querySelectorAll("button")].find(b => b.textContent === "Remove");
      stale?.click();
      if (stale !== previous) previous.click();
    });
    expect(c.removeWorktree).not.toHaveBeenCalled();
  });

  it("offers no merge (host.git has none) and keeps actions off while a run goes", async () => {
    const c = ctl({ diffFiles: [dfile("src/login.ts")] });
    await show(c, true);
    expect([...root.querySelectorAll("button")].some((b) => /merge|discard/i.test(b.textContent ?? ""))).toBe(false);
    expect(button("Create PR").disabled).toBe(true);
    expect(button("Remove worktree…").disabled).toBe(true);
  });

  it("without a base it reads the status alone", async () => {
    const c = ctl({ statusFiles: [file("new.ts", { untracked: true })] });
    await act(async () => render(<WorktreeDoneCard c={c as never} conv={{ ...conv, worktree: { ...WT, base: undefined, baseCommit: undefined } } as never} run={run} running={false} />, root));
    await act(async () => { await Promise.resolve(); });
    expect(c.gitChanges).toHaveBeenCalledWith("unstaged", { repo: WT.path, base: undefined });
    expect(root.querySelector("section.ag-wt-done")?.getAttribute("aria-label")).toBe("Done in the worktree · 1 file changed");
  });
});
