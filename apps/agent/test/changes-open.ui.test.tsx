// @vitest-environment happy-dom
// The Changes pane opens a file in the Editor at its first change, and at each hunk, in the chat's own folder when it has one.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChangesPane } from "../src/ui/ChangesPane";
import type { Controller, UiState } from "../src/ui/controller";
import { firstChangedLine, leavesNothing } from "../src/ui/firstChange";
import { forgetRoots } from "../src/ui/openPlace";

const ROOT = "/home/pat/code";
const COPY = `${ROOT}/.mini/worktrees/fix`;
const PATCH = "@@ -8,4 +8,5 @@\n one\n two\n+new\n three\n four\n@@ -40,2 +41,2 @@\n x\n-y\n+z\n";
let root: HTMLElement;
let opened: { path: string; line?: number }[];
let patch: () => Promise<unknown>;
let on: Record<string, { size: number; mtime: number }>;

const controller = (repo: string, cap = true) => ({
  gitRepo: () => ({ repo }),
  gitChanges: async () => ({ status: { repo, branch: "b", ahead: 0, behind: 0, files: [{ path: "src/a.ts", index: ".", worktree: "M", unstaged: true }] }, diff: { files: [], patch: null } }),
  gitPatch: vi.fn(() => patch()),
  state: { runs: {} },
  mini: {
    context: { workspace: "w1" },
    ...(cap ? { cap: async (_c: string, _o: string, { path }: { path: string }) => { const it = on[path.startsWith("/") ? path : `${ROOT}/${path}`]; return it ? { exists: true, kind: "file", ...it } : { exists: false }; } } : {}),
    ui: { openView: (v: { params: { path: string; line?: number } }) => { opened.push(v.params); } },
  },
}) as unknown as Controller;
const state = (worktree?: string) => ({ conv: { id: "c1", ...(worktree ? { worktree: { path: worktree, repo: ROOT, branch: "fix", createdAt: 1 } } : {}) }, sessions: {}, runs: {} }) as unknown as UiState;
const show = async (c: Controller, s: UiState) => {
  await act(async () => render(<ChangesPane c={c} s={s} />, root));
  await vi.waitFor(() => expect(root.querySelector(".ag-change")).not.toBeNull());
};
const button = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const press = (b: HTMLButtonElement | null) => act(async () => { b?.click(); });

beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  opened = [];
  patch = async () => ({ patch: PATCH, patchHash: "h", additions: 2, deletions: 1, files: [] });
  on = { [`${ROOT}/src/a.ts`]: { size: 5, mtime: 1 }, [`${COPY}/src/a.ts`]: { size: 5, mtime: 2 } };
});
afterEach(() => { act(() => render(null, root)); root.remove(); forgetRoots(); });

describe("opening a changed file", () => {
  it("goes to its first change, named as the workspace names it, before its diff was ever opened", async () => {
    await show(controller(ROOT), state());
    await press(button("Open src/a.ts in Editor"));
    await vi.waitFor(() => expect(opened).toMatchObject([{ path: "src/a.ts", line: 10, kinFrom: "c1" }]));
  });

  it("opens the chat's own copy, and each hunk at its line, with one open button for the file", async () => {
    await show(controller(COPY), state(COPY));
    await press(root.querySelector<HTMLButtonElement>(".ag-change-name"));
    await vi.waitFor(() => expect(root.querySelector(".diff")).not.toBeNull());
    expect(root.querySelectorAll('button[aria-label="Open src/a.ts in Editor"]')).toHaveLength(1);
    // At the start of its row: at the end of a wide one it is out of sight.
    expect(root.querySelector<HTMLElement>(".diff-row.hunk td")?.style.textAlign).toBe("left");
    await press(button("Open src/a.ts in Editor at line 41"));
    await vi.waitFor(() => expect(opened).toMatchObject([{ path: ".mini/worktrees/fix/src/a.ts", line: 41 }]));
  });

  it("opens without a line when the patch cannot be read, and by its whole path when the file cannot be looked up", async () => {
    patch = async () => { throw new Error("no"); };
    await show(controller("/elsewhere", false), state());
    await press(button("Open src/a.ts in Editor"));
    await vi.waitFor(() => expect(opened.map((o) => [o.path, o.line])).toEqual([["/elsewhere/src/a.ts", undefined]]));
  });
});

describe("the first changed line", () => {
  const at = (unified: string) => firstChangedLine({ path: "a", unified });
  it("is the first added line, or where a removed line stood", () => {
    expect(at(PATCH)).toBe(10);
    expect(at("@@ -8,3 +8,2 @@\n one\n-two\n three\n")).toBe(9);
    expect(at("@@ -1 +0,0 @@\n-gone\n")).toBe(1);
    expect(firstChangedLine({ path: "a", unified: "", afterText: "" })).toBeUndefined();
  });
  it("knows a file that is gone", () => {
    expect(leavesNothing("@@ -1,2 +0,0 @@\n-a\n-b\n")).toBe(true);
    expect(leavesNothing(PATCH)).toBe(false);
  });
});
