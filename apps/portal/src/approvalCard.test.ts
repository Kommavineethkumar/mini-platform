import { describe, expect, it } from "vitest";
import { looksLikeSecret, noLineSentence, portalCard, redactedJson } from "./approvalCard";
import type { AgentRequest } from "./types";

const req = (detail: unknown): AgentRequest => ({ id: "ar1", userId: "u1", summary: "Delete 3 notes", detail, risk: "high", status: "pending", createdAt: 1, expiresAt: 2 });

describe("the Portal card (TRUST-SPEC.md 5.11)", () => {
  it("uses the Mac's four cells and says who asked on which Mac", () => {
    const c = portalCard(req({ device: "studio-mac", card: { title: "Delete 3 notes in Groceries", what: { text: "Delete 3 notes" }, where: { text: "Groceries" }, cost: { text: "Free" }, undo: { text: "Can be undone for 30 days" } } }), "Ada");
    expect(c.title).toBe("Delete 3 notes in Groceries");
    expect(c.askedBy).toBe("Asked by Ada on studio-mac");
    expect(c.cells.map((x) => [x.label, x.text])).toEqual([["What", "Delete 3 notes"], ["Where", "Groceries"], ["Cost", "Free"], ["Undo", "Can be undone for 30 days"]]);
  });

  it("offers Don't allow and Allow once, never a lasting yes; only Don't allow when blocked", () => {
    expect(portalCard(req({}), "Ada").offers).toEqual(["deny", "once"]);
    expect(portalCard(req({ card: { blocked: "Mini won't let anything spend without a stated amount." } }), "Ada").offers).toEqual(["deny"]);
  });

  it("is pessimistic without a card from the Mac", () => {
    const c = portalCard(req({ where: "/notes/groceries" }), "Ada");
    expect(c.askedBy).toBe("Asked by Ada");
    expect(c.cells.map((x) => x.text)).toEqual(["Delete 3 notes", "/notes/groceries", "Not known", "Can't be undone"]);
  });

  it("never shows a secret in the preview", () => {
    const c = portalCard(req({ input: { to: "ops@example.com", password: "hunter2", note: "key ghp_abcdefghijklmnopqrstuvwxyz0123" } }), "Ada");
    expect(c.preview).toContain("ops@example.com");
    expect(c.preview).not.toContain("hunter2");
    expect(c.preview).not.toContain("ghp_");
    expect(portalCard(req({ card: { preview: { text: "token=abcdef123" } } }), "Ada").preview).toBe("[hidden]");
    expect(looksLikeSecret("-----BEGIN RSA PRIVATE KEY-----")).toBe(true);
    expect(redactedJson({})).toBe("");
  });

  it("says that an admin's answer makes no lasting rule", () => {
    expect(noLineSentence("Ada")).toBe("Your answer covers this one request. It makes no lasting rule on Ada's Mac. To allow this every time, change a policy.");
  });
});
