// Design § 8, specs 1-3: roles, capabilities, room policy.
import { describe, expect, it } from "vitest";
import { COLLAB_ROLES, COLLAB_SCOPE_KINDS, capabilitiesFor, collabScopeKey, effectiveRole, narrowCapabilities, personalCollabScope, rolesInPlace, type CollabRole } from "@mini/types";

describe("effectiveRole (§ 2.1)", () => {
  it.each([
    ["personal is always owner", { org: "guest", workspace: "member" }, "personal", "owner"],
    ["personal with no roles", {}, "personal", "owner"],
    ["org owner", { org: "owner", workspace: "member" }, "workspace", "owner"],
    ["org owner in a project", { org: "owner", project: "member" }, "project", "owner"],
    ["org admin", { org: "admin", workspace: "member", project: "member" }, "project", "admin"],
    ["workspace admin in the workspace", { org: "member", workspace: "admin" }, "workspace", "admin"],
    ["workspace admin is an implicit manager in a project", { org: "member", workspace: "admin", project: "member" }, "project", "manager"],
    ["workspace admin outranks an org guest", { org: "guest", workspace: "admin" }, "workspace", "admin"],
    ["project manager", { org: "member", workspace: "member", project: "manager" }, "project", "manager"],
    ["a project role does not count in a workspace scope", { org: "member", workspace: "member", project: "manager" }, "workspace", "member"],
    ["viewer at org level", { org: "viewer" }, "workspace", "viewer"],
    ["viewer at workspace level", { org: "member", workspace: "viewer" }, "workspace", "viewer"],
    ["viewer at project level", { org: "developer", workspace: "member", project: "viewer" }, "project", "viewer"],
    ["a higher scoped role beats viewer", { org: "member", workspace: "admin", project: "viewer" }, "project", "manager"],
    ["org guest", { org: "guest", workspace: "member" }, "workspace", "guest"],
    ["developer", { org: "developer", workspace: "member" }, "workspace", "developer"],
    ["approver", { org: "approver", workspace: "member", project: "member" }, "project", "approver"],
    ["member", { org: "member", workspace: "member" }, "workspace", "member"],
    ["member through the workspace only", { workspace: "member" }, "workspace", "member"],
    ["unknown org role fails closed", { org: "superuser" }, "workspace", "viewer"],
    ["unknown project role fails closed", { org: "member", project: "root" }, "project", "viewer"],
    ["no role at all fails closed", {}, "project", "viewer"],
  ] as const)("%s", (_n, roles, kind, want) => {
    expect(effectiveRole(roles, kind)).toBe(want);
  });
});

describe("rolesInPlace", () => {
  const role = (ws: string, project: { role?: string | null; sharedFrom?: string }) => effectiveRole(rolesInPlace("member", ws, project), "project");
  it("goes by the project's own role alone where another workspace owns the project", () => {
    expect(role("admin", { role: "viewer", sharedFrom: "Studio" })).toBe("viewer");
    expect(role("viewer", { role: "member", sharedFrom: "Studio" })).toBe("member");
    expect(effectiveRole(rolesInPlace("admin", "member", { role: "viewer", sharedFrom: "Studio" }), "project")).toBe("admin");
  });
  it("counts the workspace's role in its own projects, and takes no role in the project for none", () => {
    expect(role("admin", { role: "viewer" })).toBe("manager");
    expect(role("member", { role: null })).toBe("member");
  });
});

describe("capabilitiesFor (§ 2.1 table)", () => {
  const editors: CollabRole[] = ["owner", "admin", "manager", "developer", "approver", "member"];
  it("covers every role × kind", () => {
    for (const kind of COLLAB_SCOPE_KINDS) for (const role of COLLAB_ROLES) {
      const c = capabilitiesFor(role, kind);
      const edit = kind === "personal" || editors.includes(role);
      expect(c, `${role} in ${kind}`).toEqual({ canRead: true, canWrite: edit, canArrange: edit, isPersonal: kind === "personal" });
    }
  });
  it("guest and viewer are read-only in a team scope", () => {
    for (const role of ["guest", "viewer"] as const) expect(capabilitiesFor(role, "project")).toEqual({ canRead: true, canWrite: false, canArrange: false, isPersonal: false });
  });
  it("an unknown role string gets nothing but read", () => {
    expect(capabilitiesFor("superuser" as CollabRole, "workspace")).toMatchObject({ canWrite: false, canArrange: false });
  });
  it("a personal scope is an owner with full access under a p: key", () => {
    const s = personalCollabScope("local:ws_9");
    expect(s).toMatchObject({ kind: "personal", key: "p:local:ws_9", role: "owner", capabilities: { canRead: true, canWrite: true, canArrange: true, isPersonal: true } });
    expect(collabScopeKey("workspace", { account: "a", orgId: "o", workspaceId: "w" })).toBe("w:a/o/w");
    expect(collabScopeKey("project", { account: "a", orgId: "o", workspaceId: "w", projectId: "p" })).toBe("j:a/o/w/p");
  });
});

describe("CollabRoomPolicy", () => {
  it("narrows: write limited to managers makes a member read-only", () => {
    const c = narrowCapabilities(capabilitiesFor("member", "project"), "member", { write: ["manager"] });
    expect(c).toMatchObject({ canRead: true, canWrite: false, canArrange: true });
    expect(narrowCapabilities(capabilitiesFor("manager", "project"), "manager", { write: ["manager"] }).canWrite).toBe(true);
  });
  it("splits write from arrange", () => {
    expect(narrowCapabilities(capabilitiesFor("member", "project"), "member", { arrange: ["manager"] })).toMatchObject({ canWrite: true, canArrange: false });
  });
  it("never widens: listing guest or viewer grants nothing", () => {
    for (const role of ["guest", "viewer"] as const) {
      expect(narrowCapabilities(capabilitiesFor(role, "project"), role, { write: [role], arrange: [role] })).toMatchObject({ canWrite: false, canArrange: false });
    }
  });
  it("leaves a personal scope alone", () => {
    expect(narrowCapabilities(capabilitiesFor("owner", "personal"), "owner", { write: [], arrange: [] })).toMatchObject({ canWrite: true, canArrange: true });
  });
});
