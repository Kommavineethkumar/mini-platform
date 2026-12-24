import { describe, expect, it } from "vitest";
import { AUDIT_GROUPS, auditGroup, auditGroupCounts, eventMatches, portalTerms } from "./auditFilter";

describe("what the Activity search asks the portal for", () => {
  it("sends recorded actions and record ids", () => {
    expect(portalTerms(" Member.remove ")).toEqual({ action: "member.remove" });
    expect(portalTerms("workspace.access_request.decide")).toEqual({ action: "workspace.access_request.decide" });
    expect(portalTerms("usr_0193c5d2a7be7c3f9d10a1b2c3d4e5f6")).toEqual({ target: "usr_0193c5d2a7be7c3f9d10a1b2c3d4e5f6" });
  });
  it("looks for everything a person would type here, dots and underscores included", () => {
    for (const words of ["", "  ", "removed", "member", "Ana", "ana@acme.test", "ana.lee", "acme.test", "ana_belle", "Q4 launch"]) expect(portalTerms(words)).toEqual({});
  });
  it("matches words from what was done, what it was about and who did it, together", () => {
    const row = { id: "1", at: 1, actorKind: "user", action: "member.remove", targetKind: "user", targetId: "usr_1", detail: { name: "Lena Ito" } };
    const words = "Lena Ito Ana Lee ana@acme.test";
    for (const text of ["", "removed a member", "member.remove", "lena", "ana@acme", "removed lena", "ana removed"]) expect(eventMatches(row, text, words)).toBe(true);
    for (const text of ["invited", "removed kofi"]) expect(eventMatches(row, text, words)).toBe(false);
    // "Auth login" is what the page said before it said "Signed in".
    for (const text of ["Auth login", "signed in", "auth.login"]) expect(eventMatches({ ...row, action: "auth.login" }, text)).toBe(true);
  });
});

describe("kinds of activity", () => {
  it("sorts recorded actions into the kinds on the chips", () => {
    expect(auditGroup("member.remove")).toBe("people");
    expect(auditGroup("task.review.complete")).toBe("work");
    expect(auditGroup("listing.approve")).toBe("apps");
    expect(auditGroup("agent_request.create")).toBe("agents");
    expect(auditGroup("auth.password_changed")).toBe("devices");
    expect(auditGroup("policy.publish")).toBe("settings");
    expect(auditGroup("work_order.submit")).toBe("work");
    expect(auditGroup("playbook.publish")).toBe("agents");
    // An action a newer portal records, or a word every object has, is still counted.
    expect(auditGroup("something.new")).toBe("other");
    expect(auditGroup("constructor")).toBe("other");
  });
  it("counts every row once, under All and under its own kind", () => {
    const counts = auditGroupCounts([{ action: "member.add" }, { action: "invite.create" }, { action: "task.create" }, { action: "x" }]);
    expect(counts).toEqual({ all: 4, people: 2, work: 1, apps: 0, agents: 0, devices: 0, settings: 0, other: 1 });
    expect(Object.keys(counts)).toEqual(AUDIT_GROUPS.map((g) => g.value));
  });
});
