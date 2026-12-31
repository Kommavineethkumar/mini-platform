import { describe, expect, it } from "vitest";
import { PORTAL_DECISION, agentIdOf, allowedFor, decidedWords, looksLikeSecret, noLineSentence, portalCard, redactedJson } from "./approvalCard";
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
    expect(allowedFor(decided({ status: "allowed", allowedFor: "task" }))).toBe("task");
    expect(allowedFor(decided({ status: "allowed" }))).toBe("once");
    expect(decidedWords(decided({ status: "allowed", allowedFor: "task" }))).toBe("Allowed for this task");
    expect(decidedWords(decided({ status: "allowed", allowedFor: "once" }))).toBe("Allowed once");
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
    const mix = "a1B2c3D4e5F6g7H8".repeat(3);
    for (const s of [`github${"_pat_"}${mix}`, `gl${"pat-"}${mix}`, `AI${"za"}${mix.slice(0, 35)}`, "postgres://app:sunshine@db.example/main"]) expect(looksLikeSecret(`with ${s} there`), s).toBe(true);
    expect(redactedJson({ headers: { Cookie: "sid=1" }, url: "https://a.example:8443/@ada" })).toBe(JSON.stringify({ headers: { Cookie: "[hidden]" }, url: "https://a.example:8443/@ada" }, null, 2));
    expect(redactedJson({})).toBe("");
  });

  it("says that an admin's answer makes no lasting rule", () => {
    expect(noLineSentence("Ada")).toBe("Your answer covers this one request. It makes no lasting rule on Ada's Mac. To allow this every time, change a policy.");
    expect(noLineSentence("Ada", true)).toBe("Your answer covers this one request, or the rest of this task if you allow it for the task. It makes no lasting rule on Ada's Mac. To allow this every time, change a policy.");
  });
});

describe("Agent IDs on the Portal card (Labs)", () => {
  const SIGNS_IN = "Signs in to tickets with its own agent ID (agent/dev.mini.agent)";
  const OUTSIDE = "Gets no agent ID for tickets in this workspace: it takes agents from workspace Work only";
  const once = { id: "once", decision: "allow_once", label: "Allow once" };
  const task = { id: "task", decision: "allow_task", label: "Allow for this task" };
  const mcp = (agentId?: unknown, over: Record<string, unknown> = {}) =>
    req({ card: { title: "Create a ticket", what: { text: "Create a ticket" }, offers: [once], ...(agentId === undefined ? {} : { agentId }), ...over } });

  it("shows the Mac's sentence and the agent when the card has an Agent ID, and nothing when it has none", () => {
    expect(portalCard(mcp({ text: SIGNS_IN, server: "tickets", agent: "agent/dev.mini.agent", subject: "wimse://i/agent/dev.mini.agent" }), "Ada").agentId)
      .toEqual({ text: SIGNS_IN, agent: "agent/dev.mini.agent" });
    expect(portalCard(mcp(), "Ada")).not.toHaveProperty("agentId");
  });

  it("marks an agent outside the server's workspace fence", () => {
    expect(portalCard(mcp({ text: OUTSIDE, server: "tickets", agent: "agent/dev.mini.agent", outside: true }), "Ada").agentId).toEqual({ text: OUTSIDE, agent: "agent/dev.mini.agent", outside: true });
  });

  it("drops a malformed Agent ID, and one that looks like a secret", () => {
    for (const bad of ["agent/x", { text: SIGNS_IN, server: "tickets" }, { text: SIGNS_IN, server: 1, agent: "agent/x" }, { text: "", server: "tickets", agent: "agent/x" },
      { text: "token=abcdef", server: "tickets", agent: "agent/x" }]) {
      expect(agentIdOf(bad)).toBeUndefined();
      expect(portalCard(mcp(bad), "Ada")).not.toHaveProperty("agentId");
    }
  });

  it("never changes the offers", () => {
    const id = { text: SIGNS_IN, server: "tickets", agent: "agent/dev.mini.agent" };
    expect(portalCard(mcp(id), "Ada").offers).toEqual(portalCard(mcp(), "Ada").offers);
    expect(portalCard(mcp(id, { offers: [once, task] }), "Ada").offers).toEqual(["deny", "task", "once"]);
    expect(portalCard(mcp(id, { blocked: "No amount" }), "Ada").offers).toEqual(["deny"]);
  });
});
