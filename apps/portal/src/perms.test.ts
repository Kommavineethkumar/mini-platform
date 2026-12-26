import { describe, expect, it } from "vitest";
import { ORG_ROLES, PERMISSIONS, SECTIONS, can, canOpenSection, cellFor, isSectionId, mayTry, permissionGroups, roleChangeReview, sectionsFor } from "./perms";

const ids = (role: string, op = false) => sectionsFor(role, op).map((s) => s.id);

describe("sections by role", () => {
  it("members and guests only see the org group", () => {
    for (const r of ["member", "developer", "guest"]) expect(ids(r)).toEqual(["home", "messages", "projects", "shared", "announcements", "knowledge", "rollouts", "people", "workspaces", "thanks", "teambots", "compute", "requests", "controlroom", "jointruns"]);
  });
  it("owner and admin see every admin section but not Server", () => {
    for (const r of ["owner", "admin"]) {
      expect(ids(r)).toEqual(SECTIONS.filter((s) => s.group !== "operator").map((s) => s.id));
      expect(ids(r)).not.toContain("server");
    }
  });
  it("approvers see only what they can act on", () => {
    expect(ids("approver")).toEqual(["home", "messages", "projects", "shared", "announcements", "knowledge", "rollouts", "people", "workspaces", "thanks", "teambots", "compute", "requests", "controlroom", "jointruns", "overview", "catalog", "approvals", "audit"]);
  });
  it("Knowledge is offered to every role", () => {
    for (const r of ["owner", "admin", "approver", "developer", "member", "guest"]) expect(ids(r)).toContain("knowledge");
    expect(isSectionId("knowledge")).toBe(true);
  });
  it("Server is for the operator, whatever the org role", () => {
    expect(ids("member", true)).toContain("server");
    expect(ids("owner", true).at(-1)).toBe("server");
    expect(ids("owner")).not.toContain("server");
  });
  it("App settings is for owners and admins, not approvers or members", () => {
    for (const r of ["owner", "admin"]) expect(ids(r)).toContain("appsettings");
    for (const r of ["approver", "developer", "member", "guest"]) expect(ids(r)).not.toContain("appsettings");
    expect(canOpenSection("appsettings", "admin")).toBe(true);
    expect(canOpenSection("appsettings", "approver")).toBe(false);
  });
  it("Team bots is for everyone, the AI Gateway for owners and admins", () => {
    for (const r of ["owner", "admin", "approver", "developer", "member", "guest"]) expect(ids(r)).toContain("teambots");
    for (const r of ["owner", "admin"]) expect(ids(r)).toContain("gateway");
    for (const r of ["approver", "developer", "member", "guest"]) expect(ids(r)).not.toContain("gateway");
    expect(canOpenSection("gateway", "admin")).toBe(true);
    expect(canOpenSection("gateway", "developer")).toBe(false);
  });
  it("unknown role gets the member view", () => {
    expect(ids("")).toEqual(["home", "messages", "projects", "shared", "announcements", "knowledge", "rollouts", "people", "workspaces", "thanks", "teambots", "compute", "requests", "controlroom", "jointruns"]);
    expect(canOpenSection("members", undefined)).toBe(false);
    expect(canOpenSection("members", "admin")).toBe(true);
  });
  it("section ids are unique", () => {
    expect(new Set(SECTIONS.map((s) => s.id)).size).toBe(SECTIONS.length);
  });
});

describe("collaboration sections and permissions", () => {
  it("Projects and Shared are open to every org role, guests included", () => {
    for (const r of ORG_ROLES) {
      expect(canOpenSection("projects", r)).toBe(true);
      expect(canOpenSection("shared", r)).toBe(true);
      expect(sectionsFor(r).find((s) => s.id === "projects")?.group).toBe("org");
    }
  });
  it("skills follow PORTAL_API.md § Team skills", () => {
    for (const r of ORG_ROLES) expect(can(r, "skills.read")).toBe(true);
    expect(ORG_ROLES.filter((r) => can(r, "skills.publish"))).toEqual(["owner", "admin", "developer"]);
    expect(ORG_ROLES.filter((r) => can(r, "skills.retract"))).toEqual(["owner", "admin"]);
  });
  it("snapshot delete is unconditional only for owners and admins", () => {
    expect(ORG_ROLES.filter((r) => can(r, "snapshots.delete"))).toEqual(["owner", "admin"]);
    for (const r of ["approver", "developer", "member", "guest"]) expect(cellFor(r, "snapshots.delete")).toBe("scoped");
  });
});

describe("permission matrix", () => {
  it("has a cell for every role in every row", () => {
    for (const p of PERMISSIONS) for (const r of ORG_ROLES) expect(["yes", "no", "scoped", "policy"]).toContain(p.who[r]);
  });
  it("follows PORTAL_API.md", () => {
    expect(can("owner", "members.manage")).toBe(true);
    expect(can("admin", "members.manage")).toBe(true);
    expect(can("approver", "members.manage")).toBe(false);
    expect(can("admin", "workspaces.create")).toBe(true);
    expect(can("member", "workspaces.create")).toBe(false);
    expect(cellFor("member", "projects.create")).toBe("scoped");
    expect(cellFor("approver", "listing.org")).toBe("policy");
    expect(can("approver", "audit.read")).toBe(true);
    expect(can("developer", "audit.read")).toBe(false);
    expect(can("owner", "policies.edit")).toBe(true);
    expect(can("approver", "policies.edit")).toBe(false);
    expect(cellFor("guest", "publish")).toBe("no");
    expect(cellFor("developer", "publish")).toBe("yes");
    expect(cellFor("member", "publish")).toBe("policy");
    for (const r of ORG_ROLES) expect(cellFor(r, "listing.public")).toBe("no");
  });
  it("mayTry is true for scoped and policy cells", () => {
    expect(mayTry("member", "projects.create")).toBe(true);
    expect(mayTry("guest", "projects.create")).toBe(false);
    expect(mayTry("nobody", "publish")).toBe(false);
  });
  it("unknown permission or role denies", () => {
    expect(cellFor("owner", "nope")).toBe("no");
    expect(cellFor("root", "audit.read")).toBe("no");
  });
  it("groups keep order", () => {
    const g = permissionGroups();
    expect(g.map((x) => x.group)).toEqual(["People", "Workspaces", "Catalog", "Agent and policy", "Activity", "Collaboration"]);
    expect(g.reduce((n, x) => n + x.items.length, 0)).toBe(PERMISSIONS.length);
  });
});

describe("role change review (PTL-26)", () => {
  it("names the person and the new role, and says what it lets them do", () => {
    expect(roleChangeReview("Dana Okafor", "member", "approver")).toEqual({
      title: "Make Dana Okafor an approver?",
      body: "They will decide high-risk agent requests and review catalog items.",
    });
    expect(roleChangeReview("Kofi", "guest", "developer").title).toBe("Make Kofi a developer?");
  });
  it("says what is lost when the change takes something away", () => {
    expect(roleChangeReview("Lena", "owner", "admin").body).toBe("They will manage members, workspaces, policies and the catalog. They stop being an owner straight away, and lose owner rights.");
    expect(roleChangeReview("Ines", "admin", "member").body).toBe("They will use org apps and request new ones. They stop being an admin straight away.");
    expect(roleChangeReview("Ines", "member", "admin").body).not.toContain("stop being");
  });
  it("gives a line for every role", () => {
    for (const from of ORG_ROLES) for (const to of ORG_ROLES) {
      const r = roleChangeReview("X", from, to);
      expect(r.title).toMatch(/^Make X an? [a-z]+\?$/);
      expect(r.body).toMatch(/^They will /);
    }
  });
  it("keeps an unknown role readable", () => {
    expect(roleChangeReview("X", "member", "auditor")).toEqual({ title: "Make X auditor?", body: "Their role becomes auditor." });
  });
});
