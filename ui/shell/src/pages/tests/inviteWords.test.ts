import { describe, expect, it } from "vitest";
import type { InvitePreview } from "../../state/door";
import { invitedNote, invitedTitle, invitedTo, privateLine, stageOf, usedSub } from "../onboarding/inviteWords";

const AT = "https://team.example.test";
const p = (over: Partial<InvitePreview> = {}): InvitePreview => ({ org: { id: "o", name: "Fernhill" }, inviter: { name: "Priya Raman", email: "priya@example.test" }, email: "sam@example.test", role: "member", workspaces: [{ id: "w", name: "Garden plans" }], projects: [], status: "pending", ...over });

describe("what an invite says before anybody joins", () => {
  it("names who sent it, where to, and as what", () => {
    expect(invitedTitle(p())).toBe("Priya Raman invited you to Fernhill");
    expect(invitedTitle(p({ inviter: undefined }))).toBe("Join Fernhill");
    expect(invitedTo(p())).toBe("You will work in Garden plans, as a member.");
    expect(invitedTo(p({ role: "owner", workspaces: [] }))).toBe("You join as an owner.");
    expect(invitedTo(p({ role: "what", workspaces: [], projects: [{ id: "p", name: "Atlas" }] }))).toBe("You will work in Atlas.");
    expect(invitedTo(p({ workspaces: ["A", "B", "C", "D"].map((name) => ({ id: name, name })) }))).toBe("You will work in A, B and 2 more, as a member.");
  });
  it("draws what others typed on one line of a bounded length", () => {
    expect(invitedNote(p({ message: " hello\n\u202ethere " }))).toBe("hello there");
    expect([...invitedTitle(p({ org: { id: "o", name: "x".repeat(400) } }))].length).toBeLessThan(100);
  });
  it("says why one cannot be used, who to ask, and one next step", () => {
    const at = (status: string) => stageOf({ ok: true, preview: p({ status }) }, AT);
    expect(at("pending").stage).toBe("use");
    expect(at("accepted").stage).toBe("used");
    expect(usedSub(p())).toContain("ask Priya Raman for a new link");
    expect(at("expired")).toMatchObject({ stage: "stop", next: "other", title: "This invite has expired", sub: expect.stringContaining("Ask Priya Raman") });
    expect(at("revoked")).toMatchObject({ stage: "stop", next: "other", title: "This invite was taken back" });
    expect(stageOf({ ok: false, reason: "", why: "unknown" }, AT)).toMatchObject({ next: "other", sub: expect.stringContaining("team.example.test") });
    expect(stageOf({ ok: false, reason: "", why: "busy" }, AT)).toMatchObject({ next: "again" });
    expect(stageOf({ ok: false, reason: "", why: "unreachable" }, AT)).toMatchObject({ next: "again", title: "Mini could not reach team.example.test" });
    expect(stageOf({ ok: false, reason: "", why: "unreachable" }, AT, false)).toMatchObject({ next: "again", title: "You are offline" });
  });
  it("answers the question a person joining a team has", () => { expect(privateLine("Fernhill")).toBe("Your own workspace stays on this computer. Nobody at Fernhill can see it."); });
});
