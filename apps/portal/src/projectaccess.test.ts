import { describe, expect, it } from "vitest";
import {
  allowedText, buildChange, changeChoices, changeConfirmLabel, changeTitle, isAccessRemoved, isStalePreview, projectRoleOf, reasonLabel, roleChoices,
} from "./projectaccess";
import type { AccessPerson, AccessReason } from "./types";

const person = (reasons: AccessReason[]) => ({ user: { id: "u_cal", name: "Cal", email: "cal@acme.test" }, orgRole: "member", canOpen: true, reasons, surfaces: [], agents: [] }) as unknown as AccessPerson;
const projectMember = { kind: "project", role: "viewer" } as AccessReason;
const wsMember = { kind: "workspace", role: "member", scopeName: "Engineering" } as AccessReason;
const apiError = (code: string) => ({ detail: { code } });

describe("why someone can use the project", () => {
  it("names each reason in plain words", () => {
    expect(reasonLabel({ kind: "org", role: "admin" } as AccessReason)).toBe("Org admin");
    expect(reasonLabel(wsMember)).toBe("Workspace member (Engineering)");
    expect(reasonLabel(projectMember)).toBe("Project viewer");
  });
  it("reads the project role only from a project reason", () => {
    expect(projectRoleOf(person([wsMember, projectMember]))).toBe("viewer");
    expect(projectRoleOf(person([wsMember]))).toBeNull();
  });
});

describe("what can be changed", () => {
  it("offers only what the reasons say the person has", () => {
    expect(changeChoices(person([projectMember, wsMember])).map((c) => c.kind)).toEqual(["removeProjectMember", "setProjectRole", "removeWorkspaceMember"]);
    expect(changeChoices(person([wsMember])).map((c) => c.kind)).toEqual(["removeWorkspaceMember"]);
    expect(changeChoices(person([{ kind: "org", role: "admin" } as AccessReason]))).toEqual([]);
  });
  it("offers every project role but the current one", () => {
    expect(roleChoices(person([projectMember]))).not.toContain("viewer");
    expect(roleChoices(person([projectMember])).length).toBeGreaterThan(0);
  });
  it("builds a change that carries a role only when the role changes", () => {
    expect(buildChange("setProjectRole", "u_cal", "manager")).toEqual({ kind: "setProjectRole", userId: "u_cal", role: "manager" });
    expect(buildChange("removeProjectMember", "u_cal", "manager")).toEqual({ kind: "removeProjectMember", userId: "u_cal" });
  });
  it("asks a question and labels the confirmation for each change", () => {
    const remove = buildChange("removeWorkspaceMember", "u_cal", "viewer");
    expect(changeTitle(remove, "Cal")).toBe("Remove Cal from the workspace?");
    expect(changeConfirmLabel(buildChange("setProjectRole", "u_cal", "viewer"))).toBe("Change role");
    expect(changeConfirmLabel(buildChange("removeProjectMember", "u_cal", "viewer"))).toBe("Remove from project");
  });
});

describe("the verification and errors", () => {
  it("says can use or no access", () => {
    expect(allowedText(true)).toBe("Can use");
    expect(allowedText(false)).toBe("No access");
  });
  it("tells a stale preview and a removed teammate apart from other errors", () => {
    expect(isStalePreview(apiError("stale_preview"))).toBe(true);
    expect(isStalePreview(apiError("access_removed"))).toBe(false);
    expect(isAccessRemoved(apiError("access_removed"))).toBe(true);
    expect(isAccessRemoved(new Error("boom"))).toBe(false);
  });
});
