import { describe, expect, it } from "vitest";
import type { ContextsTree } from "@mini/types";
import { adjacentWorkspace, orderedWorkspaces } from "./workspaceStepModel";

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
