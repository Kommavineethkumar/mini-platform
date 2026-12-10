import { describe, expect, it } from "vitest";
import type { ContextsTree } from "@mini/types";
import { adjacentWorkspace, backCommand, orderedWorkspaces, switchedWords } from "./workspaceStepModel";

const TREE: ContextsTree = {
  active: { workspace: "local:main" },
  local: [
    { id: "local:main", name: "Personal" },
    { id: "local:side", name: "Side Project" },
  ],
  accounts: [
    {
      id: "acct-1",
      user: { id: "u1", email: "a@acme.test", name: "Ada" },
      orgs: [
        {
          id: "org-1",
          name: "Acme",
          role: "owner",
          workspaces: [{ id: "ws-eng", name: "Engineering", projects: [] }],
        },
      ],
    },
  ],
} as unknown as ContextsTree;

describe("workspaceStep", () => {
  it("lists local and org workspaces in menu order", () => {
    expect(orderedWorkspaces(TREE).map((w) => w.label)).toEqual(["Personal", "Side Project", "Engineering"]);
  });

  it("steps forward and backward with wrap-around", () => {
    expect(adjacentWorkspace(TREE, 1)?.label).toBe("Side Project");
    expect(adjacentWorkspace(TREE, -1)?.label).toBe("Engineering");
    expect(adjacentWorkspace({ ...TREE, active: { workspace: "ws-eng" } }, 1)?.label).toBe("Personal");
  });

  it("returns null when zero or one workspace exists", () => {
    const single: ContextsTree = { active: { workspace: "local:main" }, local: [{ id: "local:main", name: "Personal" }], accounts: [] } as unknown as ContextsTree;
    expect(adjacentWorkspace(single, 1)).toBeNull();
    expect(adjacentWorkspace(null, 1)).toBeNull();
  });
});

describe("the toast after a step (flow ACC-10)", () => {
  it("names the workspace now open, the way it went and the key back, as the mock writes it", () => {
    expect(switchedWords("Atlas", 1, "Ctrl+Shift+[")).toBe("Atlas · Next workspace. Press Ctrl+Shift+[ to go back.");
    expect(switchedWords("Personal", -1, "⌃⇧]")).toBe("Personal · Previous workspace. Press ⌃⇧] to go back.");
  });
  it("leaves the key out when going back has none, and never shows an empty name", () => {
    expect(switchedWords("Atlas", 1, null)).toBe("Atlas · Next workspace.");
    expect(switchedWords("  ", -1, null)).toBe("Workspace · Previous workspace.");
  });
  it("goes back with the other command", () => {
    expect(backCommand(1)).toBe("workspacePrev");
    expect(backCommand(-1)).toBe("workspaceNext");
  });
});
