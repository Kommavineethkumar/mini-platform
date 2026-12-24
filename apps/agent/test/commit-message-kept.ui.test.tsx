// @vitest-environment happy-dom
// A commit message half written stays with its chat when the Changes pane is closed, until it is committed or cleared.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChangesPane } from "../src/ui/ChangesPane";
import type { Controller, UiState } from "../src/ui/controller";
import { button, must, type } from "./chatView";

const repo = "/fixture-repo";
let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

function fixture(gitCommit: (message: string) => Promise<unknown> = async () => ({ short: "abc1234", subject: "Fix" })) {
  const c = {
    gitRepo: () => ({ repo }),
    gitChanges: async () => ({
      status: { repo, branch: "main", ahead: 0, behind: 0, files: [{ path: "a.txt", index: ".", worktree: "M", unstaged: true }] },
      diff: { files: [], patch: null },
    }),
    gitCommit: vi.fn(gitCommit),
  };
  const box = () => root.querySelector<HTMLTextAreaElement>('[aria-label="Commit message"]');
  const close = () => act(() => render(null, root));
  const open = async (chat = "conv_1") => {
    await close();
    await act(async () => render(<ChangesPane c={c as unknown as Controller} s={{ conv: { id: chat }, sessions: {}, runs: {} } as unknown as UiState} />, root));
    await vi.waitFor(() => expect(box()).not.toBeNull());
    return must(box(), "commit message");
  };
  const commit = async () => {
    await act(() => must(root.querySelector<HTMLInputElement>(".ag-commit input[type=checkbox]"), "include unstaged").click());
    await act(async () => button("Commit all", root).click());
  };
  return { c, open, close, commit, box };
}

it("is there again when the pane is opened again, in its own chat only, until it is cleared", async () => {
  const { open } = fixture();
  await type(await open(), "Fix the total when");
  expect((await open()).value).toBe("Fix the total when");
  expect((await open("conv_2")).value).toBe("");
  await type(await open(), "");
  expect((await open()).value).toBe("");
});

it("goes once it is committed, and stays when the commit fails", async () => {
  const { c, open, commit, box } = fixture();
  c.gitCommit.mockRejectedValueOnce(new Error("A hook refused it"));
  await type(await open(), "Fix the total");
  await commit();
  await vi.waitFor(() => expect(root.textContent).toContain("A hook refused it"));
  expect((await open()).value).toBe("Fix the total");
  await commit();
  await vi.waitFor(() => expect(box()?.value).toBe(""));
  expect(c.gitCommit).toHaveBeenLastCalledWith("Fix the total", { all: true }, { repo });
  expect((await open()).value).toBe("");
});

it("does not come back when the pane was closed while git was still committing it", async () => {
  let done = (_: unknown) => {};
  const { open, close, commit } = fixture(() => new Promise((resolve) => { done = resolve; }));
  await type(await open(), "Fix the total");
  await commit();
  await close();
  await act(async () => done({ short: "abc1234", subject: "Fix the total" }));
  expect((await open()).value).toBe("");
});
