import { describe, expect, it } from "vitest";
import { mayStart, mayWriteIn } from "./answerHere";

const me = (role: string, workspace = "member", project = "member", isOperator = false) => ({ role, isOperator, workspaces: [{ id: "acct/w1", role: workspace, projects: [{ id: "acct/p1", role: project }] }] });
const org = { kind: "org" as const, id: "o" }, ws = { kind: "workspace" as const, id: "w1" }, project = { kind: "project" as const, id: "p1", workspaceId: "w1" };

describe("who is offered a place to write", () => {
  it("is everybody in the organisation but a guest", () => {
    for (const role of ["owner", "admin", "approver", "developer", "member"]) expect(mayStart(me(role))).toBe(true);
    expect(mayStart(me("guest"))).toBe(false);
    for (const scope of [org, ws, project]) expect(mayWriteIn(me("guest"), scope)).toBe(false);
    expect(mayStart(me("guest", "", "", true))).toBe(true);
  });
  it("is not a viewer in what the workspace or project keeps, though they may write to a person", () => {
    const viewer = me("member", "viewer", "");
    expect(mayWriteIn(viewer, org)).toBe(true);
    expect(mayWriteIn(viewer, ws)).toBe(false);
    expect(mayWriteIn(viewer, project)).toBe(false);
    expect(mayWriteIn(me("member", "member", "viewer"), project)).toBe(false);
    expect(mayWriteIn(me("member", "viewer", "manager"), project)).toBe(true);
    expect(mayWriteIn(me("admin", "viewer", "viewer"), project)).toBe(true);
  });
  it("leaves the box where the place is not in the person's list", () => {
    expect(mayWriteIn(me("admin"), { kind: "project", id: "p9", workspaceId: "w9" })).toBe(true);
    expect(mayWriteIn(me("member"), { kind: "workspace", id: "w9" })).toBe(true);
  });
});
