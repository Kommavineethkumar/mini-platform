// @vitest-environment happy-dom
// Two chats running in one folder: the second is told, and offered a worktree thread. A chat on its own worktree, or a
// folder nobody else is working in, is left alone.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { folderRivals } from "../src/core/folder-collision";
import type { Conversation, WorktreeInfo } from "../src/core/types";
import { FolderCollisionNote } from "../src/ui/Chat";
import type { UiState } from "../src/ui/uiState";

const wt = { path: "/w/repo/.mini/worktrees/mini-x", branch: "mini/x", repo: "/w/repo", createdAt: 1 } as unknown as WorktreeInfo;
const me = { id: "a", title: "Mine", projectWorkspace: "w1" };
const convs = [
  { id: "a", title: "Mine", projectWorkspace: "w1" },
  { id: "b", title: "Fix login", projectWorkspace: "w1" },
] as unknown as Conversation[];

describe("folderRivals", () => {
  it("names a running chat in the same folder", () => {
    expect(folderRivals(me, convs, (id) => id === "b")).toEqual([{ id: "b", title: "Fix login" }]);
  });
  it("ignores idle, archived, other-folder and worktree chats", () => {
    const list = [...convs, { id: "c", title: "C", projectWorkspace: "w2" }, { id: "d", title: "D", projectWorkspace: "w1", worktree: wt }, { id: "e", title: "E", projectWorkspace: "w1", archived: true }] as unknown as Conversation[];
    expect(folderRivals(me, list, (id) => id !== "b")).toEqual([]);
  });
  it("never pairs chats that have no workspace folder, whatever their project", () => {
    const a = { id: "a", title: "A", projectId: "p1" };
    const list = [a, { id: "b", title: "B", projectId: "p2" }, { id: "c", title: "C" }] as unknown as Conversation[];
    expect(folderRivals(a, list, () => true)).toEqual([]);
    expect(folderRivals({ id: "c" }, list, () => true)).toEqual([]);
  });
  it("is empty for a chat that has a worktree of its own", () => {
    expect(folderRivals({ ...me, worktree: wt }, convs, () => true)).toEqual([]);
  });
});

describe("FolderCollisionNote", () => {
  const host = document.createElement("div");
  afterEach(() => render(null, host));

  it("warns and opens the worktree dialog", async () => {
    const open = vi.fn();
    await act(async () => { render(<FolderCollisionNote conv={convs[0]} s={{ convs, sessions: { b: { running: true } } } as unknown as UiState} onWorktree={open} />, host); });
    expect(host.querySelector("[data-folder-collision]")?.textContent).toContain("Fix login");
    await act(async () => { host.querySelector("button")?.click(); });
    expect(open).toHaveBeenCalledOnce();
  });

  it("shows nothing when no other chat is running", async () => {
    await act(async () => { render(<FolderCollisionNote conv={convs[0]} s={{ convs, sessions: {} } as unknown as UiState} onWorktree={() => {}} />, host); });
    expect(host.querySelector("[data-folder-collision]")).toBeNull();
  });
});
