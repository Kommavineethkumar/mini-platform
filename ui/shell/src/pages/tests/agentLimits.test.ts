import { describe, expect, it } from "vitest";
import { agentLimits } from "../common/agentLimits";

const org = (agent: Record<string, unknown>, role = "member") => ({ org: "acct_a/org_a", role, policy: { agent } });

describe("what an organisation's policy lets the agent do, in words", () => {
  it("says nothing where the policy limits nothing, or there is no organisation", () => {
    expect(agentLimits(undefined)).toEqual([]);
    expect(agentLimits({ org: null, role: null, policy: { agent: { allowFull: false } } })).toEqual([]);
    expect(agentLimits({ org: "o", role: "member", policy: {} })).toEqual([]);
    expect(agentLimits(org({ allowFull: true, allowAsk: true, allowRead: false, highRisk: [], domains: [], stain: "member", fullModeForGuests: false }))).toEqual([]);
  });

  it("says how far the agent may go, as the host limits it", () => {
    expect(agentLimits(org({ allowFull: false }))).toEqual(["The agent asks before it changes anything."]);
    expect(agentLimits(org({ allowFull: false, allowAsk: false }))).toEqual(["The agent may only look, not change anything."]);
    expect(agentLimits(org({ allowAsk: false }))).toEqual(["An agent set to ask first may only look."]);
    expect(agentLimits(org({ fullModeForGuests: false }, "guest"))).toEqual(["The agent asks before it changes anything."]);
  });

  it("names the websites, and never says any site when none was understood", () => {
    expect(agentLimits(org({ domains: ["shop.example"] }))).toEqual(["On websites it may act only on shop.example."]);
    expect(agentLimits(org({ domains: ["a.example", "b.example", "*.c.example", "d.example", "e.example"] }))).toEqual(["On websites it may act only on a.example, b.example, *.c.example and 2 more sites."]);
    expect(agentLimits(org({ domains: ["not a site"] }))).toEqual(["It may not act on any website."]);
  });

  it("counts the rules on actions that are for this person's role, by who decides", () => {
    const rules = [
      { action: "mail.send.v1", appliesTo: "Everyone", decision: "blocked" },
      { action: "notes.delete.*", decision: "admin", routeTo: "admins" },
      { action: "calendar.*", appliesTo: "Members", decision: "admin" },
      { action: "files.*", appliesTo: "member", decision: "admin", routeTo: "approvers" },
      { action: "tasks.*", appliesTo: "Guests", decision: "blocked" },
      { action: "web.*", decision: "member" }, { action: "  ", decision: "blocked" }, "odd",
    ];
    expect(agentLimits(org({ highRisk: rules }))).toEqual([
      "1 kind of action is blocked.", "2 kinds of action need a yes from an approver.", "1 kind of action needs a yes from an admin.", "It always asks you about 1 kind of action.",
    ]);
  });

  it("says who decides about text from web pages", () => {
    expect(agentLimits(org({ stain: " Blocked " }))).toEqual(["It can’t send text it took from a web page."]);
    expect(agentLimits(org({ stain: { decision: "admin", routeTo: "admins" } }))).toEqual(["Sending text it took from a web page needs a yes from an admin."]);
  });
});
