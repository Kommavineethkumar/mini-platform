// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ChangesPane } from "../src/ui/ChangesPane";
import type { Controller, UiState } from "../src/ui/controller";

const repo = "/fixture/wt";
const merged = { merged: "mini/fix", into: "main", sha: "1234567890" };

async function mount(applyWorktree: Controller["applyWorktree"], running = false) {
  const c = {
    gitRepo: () => ({ repo }),
    gitChanges: async () => ({ status: { repo, branch: "mini/fix", ahead: 0, behind: 0, files: [] }, diff: { files: [], patch: null } }),
    applyWorktree,
    removeWorktree: vi.fn(async () => true),
  } as unknown as Controller;
  const s = { conv: { id: "chat-1", worktree: { path: repo, branch: "mini/fix", base: "main" } }, sessions: running ? { "chat-1": { running: true } } : {}, runs: {} } as unknown as UiState;
  const root = document.body.appendChild(document.createElement("div"));
  await act(async () => render(<ChangesPane c={c} s={s} />, root));
  const button = () => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Apply to main") as HTMLButtonElement;
  await vi.waitFor(() => expect(button()).toBeDefined());
  return { root, button, done: async () => { await act(() => render(null, root)); root.remove(); } };
}

it("applies the worktree to its base and says what was merged", async () => {
  const apply = vi.fn(async () => ({ merged, committed: true, removed: false }));
  const { root, button, done } = await mount(apply as never);
  try {
    await act(async () => button().click());
    expect(apply).toHaveBeenCalledExactlyOnceWith("chat-1", { cleanup: false });
    await vi.waitFor(() => expect(root.textContent).toContain("Applied mini/fix to main (1234567)."));
  } finally { await done(); }
});

it("asks for the worktree to be removed afterwards when the box is ticked", async () => {
  const apply = vi.fn(async () => ({ merged, committed: false, removed: false }));
  const { root, button, done } = await mount(apply as never);
  try {
    const box = [...root.querySelectorAll<HTMLInputElement>("input[type=checkbox]")].find((i) => i.closest("label")?.textContent?.includes("Remove the worktree and branch afterwards"));
    await act(async () => box?.click());
    await act(async () => button().click());
    expect(apply).toHaveBeenCalledExactlyOnceWith("chat-1", { cleanup: true });
    await vi.waitFor(() => expect(root.textContent).toContain("The worktree was kept."));
  } finally { await done(); }
});

it("shows the conflict message when the merge clashes", async () => {
  const apply = vi.fn(async () => { throw Object.assign(new Error("Could not merge mini/fix into main: it clashes in a.txt"), { code: "conflict" }); });
  const { root, button, done } = await mount(apply as never);
  try {
    await act(async () => button().click());
    await vi.waitFor(() => expect(root.textContent).toContain("it clashes in a.txt"));
  } finally { await done(); }
});

it("cannot be pressed while a run is active", async () => {
  const apply = vi.fn();
  const { button, done } = await mount(apply as never, true);
  try {
    expect(button().disabled).toBe(true);
    await act(async () => button().click());
    expect(apply).not.toHaveBeenCalled();
  } finally { await done(); }
});

it.each([true, false])("applies the latest cleanup selection before the Changes pane repaints (%s)", async cleanup => {
  const apply = vi.fn(async () => ({ merged, committed: true, removed: cleanup }));
  const { root, button, done } = await mount(apply as never);
  try {
    const box = [...root.querySelectorAll<HTMLInputElement>("input[type=checkbox]")].find(i => i.closest("label")?.textContent?.includes("Remove the worktree and branch afterwards"));
    if (!box) throw new Error("Missing cleanup checkbox");
    if (!cleanup) await act(() => box.click());
    await act(async () => {
      box.click();
      button().click();
    });
    expect(apply).toHaveBeenCalledExactlyOnceWith("chat-1", { cleanup });
  } finally { await done(); }
});
