import { describe, expect, it } from "vitest";
import { shortPath, worktreePrompt } from "../src/core/worktree";

describe("folders of a chat's worktree", () => {
  it("are named by their last part, on Windows and elsewhere", () => {
    expect(shortPath("\\\\?\\C:\\Users\\Pat\\mini\\.mini\\worktrees\\mini-fix-login")).toBe("mini-fix-login");
    expect(shortPath("C:\\Users\\Pat\\mini\\")).toBe("mini");
    expect(shortPath("/Users/pat/mini/.mini/worktrees/mini-fix-login/")).toBe("mini-fix-login");
    expect(shortPath("/")).toBe("/");
  });
  it("are told to the model without the long-path prefix", () => {
    expect(worktreePrompt({ path: "\\\\?\\C:\\Users\\Pat\\wt", branch: "mini/x" })).toContain("at C:\\Users\\Pat\\wt on branch");
    expect(worktreePrompt({ path: "/home/pat/wt", branch: "mini/x" })).toContain("at /home/pat/wt on branch");
  });
});
