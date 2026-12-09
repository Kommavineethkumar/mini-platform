import { describe, expect, it } from "vitest";
import { PORTAL_DECISION, allowedFor, decidedWords, looksLikeSecret, noLineSentence, portalCard, redactedJson } from "./approvalCard";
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

  it("offers Allow for this task only where the Mac's card offers a task yes, in its words (plan row 12)", () => {
    const task = { id: "task", decision: "allow_task_where", label: "Allow for this task, ops@acme.test only", bound: "ops@acme.test" };
    const once = { id: "once", decision: "allow_once", label: "Allow once" };
    const c = portalCard(req({ card: { offers: [once, task] } }), "Ada");
    expect(c.offers).toEqual(["deny", "task", "once"]);
    expect(c.taskLabel).toBe("Allow for this task, ops@acme.test only");
    expect(portalCard(req({ card: { offers: [once, { id: "task", decision: "allow_task", label: "" }] } }), "Ada").taskLabel).toBe("Allow for this task");
    // No task offer, a blocked card, a flagged card, or no card: Allow once and Don't allow only (or Don't allow).
    expect(portalCard(req({ card: { offers: [once] } }), "Ada").offers).toEqual(["deny", "once"]);
    expect(portalCard(req({ card: { offers: [once, task], blocked: "No amount" } }), "Ada").offers).toEqual(["deny"]);
    expect(portalCard(req({ card: { offers: [once, task], flags: ["stained"] } }), "Ada").offers).toEqual(["deny", "once"]);
    expect(portalCard(req({ card: { offers: [once, task], flags: ["injection"] } }), "Ada").offers).toEqual(["deny", "once"]);
    expect(portalCard(req({}), "Ada").taskLabel).toBeUndefined();
    // Never a lasting yes: there is no Always to send.
    expect(Object.values(PORTAL_DECISION)).toEqual(["deny", "allow", "allow_task"]);
  });

  it("says what an allowed request covered", () => {
    const decided = (o: Partial<AgentRequest>) => ({ ...req({}), ...o }) as AgentRequest;
    expect(allowedFor(decided({ status: "allowed", allowedFor: "task" } as never))).toBe("task");
    expect(allowedFor(decided({ status: "allowed" }))).toBe("once");
    expect(decidedWords(decided({ status: "allowed", allowedFor: "task" } as never))).toBe("Allowed for this task");
    expect(decidedWords(decided({ status: "allowed", allowedFor: "once" } as never))).toBe("Allowed once");
    expect(decidedWords(decided({ status: "denied" }))).toBe("Not allowed");
    expect(decidedWords(decided({ status: "expired" }))).toBe("Expired");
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
    expect(noLineSentence("Ada", true)).toBe("Your answer covers this one request, or the rest of this task if you allow it for the task. It makes no lasting rule on Ada's Mac. To allow this every time, change a policy.");
  });
});
