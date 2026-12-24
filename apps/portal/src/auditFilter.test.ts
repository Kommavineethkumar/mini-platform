import { describe, expect, it } from "vitest";
import { matchesAction, serverAction, serverTarget } from "./auditFilter";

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
  });
});
