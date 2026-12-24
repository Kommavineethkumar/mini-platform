import { describe, expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { checkWidgetData } from "@mini/sdk";
import type { GitStatus, GitStatusFile } from "@mini/types";
import { redactWidgetOutput } from "@mini/types/redaction";
import { changesWidget } from "../src/changesWidget";
import worker from "../src/worker";

const file = (path: string, o: Partial<GitStatusFile> = {}): GitStatusFile => ({ path, index: " ", worktree: "M", staged: false, unstaged: true, untracked: false, conflicted: false, ...o });
const status = (files: GitStatusFile[], o: Partial<GitStatus> = {}): GitStatus => ({ repo: "/w", branch: "main", head: "abc", upstream: "origin/main", ahead: 0, behind: 0, files, clean: !files.length, ...o });
const drawn = (s: GitStatus) => { const w = changesWidget(s, 5); expect(checkWidgetData(w)).toBeNull(); expect(w.glance?.text?.length ?? 0).toBeLessThanOrEqual(24); return w; };
const run = (answer: () => unknown) => {
  const calls: unknown[][] = [];
  const ctx = { cap: async (...a: unknown[]) => { calls.push(a); return answer(); } } as unknown as WorkerCtx;
  return { calls, out: worker["editor.widget.changes.v1"]({}, ctx) };
};
const refuse = (o: { code: string; message: string; detail?: unknown }) => () => { throw Object.assign(new Error(o.message), o); };

describe("Changes to commit", () => {
  it("shows a file however deep it lies", () => { drawn(status([file(`${"packages/".repeat(40)}index.ts`)])); });
  it("lists what changed in plain words, what must be settled first, and opens the file or the changes view", () => {
    const w = drawn(status([file("src/old.ts", { worktree: "D" }), file("src/App.tsx"), file("notes/", { untracked: true }), file("z.md", { conflicted: true }), file("new.ts", { untracked: true })], { ahead: 2, behind: 1 }));
    expect(w).toMatchObject({ value: 5, subtitle: "files on main", glance: { text: "5 files to commit" }, footer: { text: "Look and commit · 2 to send, 1 to get", open: { params: { changes: true } } } });
    expect(w.items?.map((i) => [i.title, i.subtitle])).toEqual([["z.md", "Two versions to settle"], ["new.ts", "New"], ["notes", "New folder"], ["App.tsx", "src"], ["old.ts", "src · Deleted"]]);
    expect(w.items?.map((i) => i.open?.params)).toEqual([{ changes: true }, { path: "new.ts" }, { changes: true }, { path: "src/App.tsx" }, { changes: true }]);
  });
  it("says so when there is nothing to commit, and what waits to be sent", () => {
    expect(drawn(status([]))).toMatchObject({ kind: "empty", empty: { text: "Nothing to commit on main." } });
    expect(drawn(status([], { ahead: 1 }))).toMatchObject({ empty: { text: "Nothing to commit on main. 1 commit to send." }, footer: { open: { params: { changes: true } } } });
    expect(drawn(status([], { branch: null, upstream: null, ahead: 3 }))).toMatchObject({ empty: { text: "Nothing to commit." } });
  });
  it("stays small in a folder with thousands of changes, and hides paths and branch from others", () => {
    const w = drawn(status(Array.from({ length: 4000 }, (_, i) => file(`secret/f${i}.ts`)), { branch: "secret-plan" }));
    expect(JSON.stringify(w).length).toBeLessThan(4000);
    for (const ctx of [{ locked: true }, { presenting: true }, { surface: "topbar" as const }]) expect(JSON.stringify(redactWidgetOutput(w, "private", ctx))).not.toContain("secret");
  });
  it("only asks git for its status, and answers a folder without git in words", async () => {
    const { calls, out } = run(() => status([file("a.ts")]));
    expect(await out).toMatchObject({ value: 1, subtitle: "file on main" });
    expect(calls).toEqual([["host.git", "status", {}]]);
    expect(await run(refuse({ code: "invalid_input", message: "not a git repository", detail: { reason: "not_a_repository" } })).out).toMatchObject({ kind: "empty", empty: { text: "This folder is not kept in git, so there is nothing to commit." } });
    expect(await run(refuse({ code: "forbidden", message: "no folder is available" })).out).toMatchObject({ kind: "empty" });
    await expect(run(refuse({ code: "internal", message: "disk on fire" })).out).rejects.toThrow("disk on fire");
  });
});
