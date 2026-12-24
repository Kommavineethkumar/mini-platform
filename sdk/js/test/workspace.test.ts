// The kinds of workspace (docs/design/workspaces.md). The cases are shared: crates/mini-contract/src/workspace.rs runs the
// same sdk/js/contract/workspace.cases.json.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isPersonalWorkspaceId, isTeamWorkspace, workspaceKind, workspaceName, type WorkspaceAt, type WorkspaceKind } from "@mini/types/workspace";

interface Cases {
  kinds: { name: string; context: WorkspaceAt; kind: WorkspaceKind }[];
  ids: { id: string; personal: boolean }[];
  names: { name: string; repeat?: number; ok: string | true | null }[];
}
const cases = JSON.parse(readFileSync(new URL("../contract/workspace.cases.json", import.meta.url), "utf8")) as Cases;

describe("workspace kinds shared with the host", () => {
  it.each(cases.kinds)("$name", (c) => {
    expect(workspaceKind(c.context)).toBe(c.kind);
    expect(isTeamWorkspace(c.context)).toBe(c.kind === "team");
  });
  it("no context at all is personal", () => {
    expect(workspaceKind(undefined)).toBe("personal");
    expect(workspaceKind(null)).toBe("personal");
  });
  it.each(cases.ids)("the id $id", (c) => expect(isPersonalWorkspaceId(c.id)).toBe(c.personal));
  it("names", () => {
    for (const c of cases.names) {
      const given = c.name.repeat(c.repeat ?? 1);
      expect(workspaceName(given), `${c.name} x${c.repeat ?? 1}`).toBe(c.ok === true ? given : c.ok);
    }
  });
});
