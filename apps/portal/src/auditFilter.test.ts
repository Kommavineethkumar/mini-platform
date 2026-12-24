import { describe, expect, it } from "vitest";
import { AUDIT_GROUPS, auditGroup, auditGroupCounts, matchesAction, serverAction, serverTarget } from "./auditFilter";

describe("what the Activity filters ask the portal for", () => {
  it("sends recorded action names, and looks for the page's own words here", () => {
    expect(serverAction(" Member ")).toBe("member");
    expect(serverAction("member.remove")).toBe("member.remove");
    expect(serverAction("workspace.access_request.decide")).toBe("workspace.access_request.decide");
    for (const words of ["", "  ", "removed", "Removed a member", "mem"]) expect(serverAction(words)).toBeUndefined();
  });
  it("sends kinds and record ids, and looks for names and emails here", () => {
    expect(serverTarget("Device")).toBe("device");
    expect(serverTarget("usr_0193c5d2a7be7c3f9d10a1b2c3d4e5f6")).toBe("usr_0193c5d2a7be7c3f9d10a1b2c3d4e5f6");
    for (const words of ["", "Ana", "ana@acme.test", "ana_belle", "Q4 launch"]) expect(serverTarget(words)).toBeUndefined();
  });
  it("sends what a link asked for as it stands", () => {
    expect(serverAction("custom", "custom")).toBe("custom");
    expect(serverTarget("dev-linux", "dev-linux")).toBe("dev-linux");
    expect(serverTarget("dev-linux 2", "dev-linux")).toBeUndefined();
  });
  it("matches an action by the words the page shows or by its recorded name", () => {
    expect(matchesAction("member.remove", "removed a member")).toBe(true);
    expect(matchesAction("member.remove", "remove")).toBe(true);
    expect(matchesAction("invite.create", "invited")).toBe(true);
    expect(matchesAction("invite.create", "removed")).toBe(false);
    expect(matchesAction("invite.create", "")).toBe(true);
    // "Auth login" is what the page said before it said "Signed in".
    for (const words of ["Auth login", "signed in", "auth.login"]) expect(matchesAction("auth.login", words)).toBe(true);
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
