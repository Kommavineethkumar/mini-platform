import { describe, expect, it } from "vitest";
import { asTab, failureLine, personSub, plainReason } from "./Members";
import { inviteDates, splitInvites } from "./Invited";

describe("plainReason", () => {
  it("turns a transport failure into a next step", () => {
    expect(plainReason(new Error("Could not reach the portal: io: Connection refused (os error 61)"))).toBe("Mini cannot reach the portal right now. Check your connection and try again.");
  });
  it("keeps the portal's own sentence", () => {
    expect(plainReason(new Error("That person is already a member."))).toBe("That person is already a member.");
  });
  it("never returns an empty message", () => {
    expect(plainReason(new Error(""))).toBe("Something went wrong. Try again.");
  });
});

describe("asTab", () => {
  it("returns the tab the page location names, and Members for anything else", () => {
    for (const t of ["invited", "removed", "reviews"]) expect(asTab(t)).toBe(t);
    for (const t of ["active", "", "nope", undefined, 3]) expect(asTab(t)).toBe("active");
  });
});

describe("failureLine", () => {
  it("does not say the address twice", () => {
    expect(failureLine({ email: "una@x.test", reason: "una@x.test is already a member." })).toBe("una@x.test is already a member.");
    expect(failureLine({ email: "una@x.test", reason: "Mini cannot reach the portal." })).toBe("una@x.test: Mini cannot reach the portal.");
  });
});

describe("personSub", () => {
  it("puts the dated fact after the email, and leaves a missing or zeroed date out", () => {
    const at = Date.UTC(2026, 2, 3, 12);
    expect(personSub("una@x.test", "Joined", at)).toMatch(/^una@x\.test · Joined \S/);
    expect(personSub("una@x.test", "Joined", undefined)).toBe("una@x.test");
    expect(personSub("una@x.test", "Removed", 0)).toBe("una@x.test");
  });
});

describe("inviteDates", () => {
  it("says when an invitation was sent and when it expires, the way a sentence is written", () => {
    const now = Date.UTC(2026, 2, 10, 12);
    const [sent, ends] = inviteDates({ id: "i", email: "a@x.test", role: "member", workspaceIds: [], state: "pending", createdAt: now - 2 * 86_400_000, expiresAt: now + 5 * 86_400_000 }, now);
    expect(sent).toMatch(/^Sent \S/);
    expect(ends).toMatch(/^Expires \S/);
    expect(inviteDates({ id: "i", email: "a@x.test", role: "member", workspaceIds: [], state: "pending", createdAt: now - 1000, expiresAt: now + 5 * 86_400_000 }, now)[0]).toBe("Sent just now");
    expect(inviteDates({ id: "i", email: "a@x.test", role: "member", workspaceIds: [], state: "expired", expiresAt: 1 }, now)).toEqual(["Expired"]);
  });
});

describe("splitInvites", () => {
  const inv = (id: string, state: string, createdAt?: number) => ({ id, email: `${id}@x.test`, role: "member", workspaceIds: [], state, createdAt });
  it("keeps the open ones apart from the used and ended ones, newest first", () => {
    const { open, ended } = splitInvites([inv("a", "pending", 1), inv("b", "accepted", 5), inv("c", "pending", 9), inv("d", "revoked", 7), inv("e", "expired")]);
    expect(open.map((i) => i.id)).toEqual(["c", "a"]);
    expect(ended.map((i) => i.id)).toEqual(["d", "b", "e"]);
  });
});
