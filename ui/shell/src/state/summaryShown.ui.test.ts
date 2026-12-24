// @vitest-environment happy-dom
// Round two hundred and twenty-seven: every line the shell builds to name a waiting or answered request by its summary (the
// island's "Needs you" entry, Focus dim's and the Agent attention's rows, the menu bar's and notch island's line, the answered
// and lapsed notices, Activity's lines for requests) reads it through `summaryShown`, so a card or routing number in it is
// masked before the line joins other words or is cut. The request itself, and what is sent (Tell the agent's line), are as
// written.
import { describe, expect, it } from "vitest";
import type { ActivityEvent, ApprovalRequest } from "@mini/types";
import { summaryShown } from "./summaryShown";
import { numbersMasked } from "./stainNumber";
import { requestEntry as islandRequestEntry } from "./island";
import { requestEntry as focusRequestEntry } from "./focusDimModel";
import { agentGroups, type AgentRequest } from "./agentAttentionLogic";
import { buildGlance, GLANCE_TEXT_MAX, type GlanceInput } from "./glanceModel";
import { answeredText } from "./requestAnswered";
import { lapsedText, tellAgentText } from "./requestLapsed";
import { glanceRequest } from "./glanceSafe";
import { eventSummaryShown } from "../pages/activity/logic";

/** Full digits that must never show: a card number written several ways, and a routing number. */
const FULL = ["4242 4242", "4242.4242", "4242/4242", "4242-4242", "4242424242424242", "5555 5555", "021000021"];
const noDigits = (text: string, what: string) => { for (const full of FULL) expect(text, `${what}: ${full}`).not.toContain(full); };

const SUMMARY = "Pay card 4242 4242 4242 4242 and routing 021000021 for the ferry";
const SHOWN = "Pay card •••• 4242 and routing •••••• 021 for the ferry";
const AGENT = { kind: "agent", runId: "run_1", appId: "dev.mini.agent" } as const;
const req = (o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: "req_s", kind: "action", actor: AGENT, appId: "dev.mini.agent", summary: SUMMARY, detail: null,
  risk: "medium", status: "pending", limits: {}, createdAt: 1, expiresAt: 600_000, routedTo: "user", ...o,
} as ApprovalRequest);
const names = (id: string) => (id === "dev.mini.agent" ? "Agent" : undefined);

describe("summaryShown", () => {
  it("masks a card or routing number in a summary or a request's, and leaves everything else as written", () => {
    expect(summaryShown(SUMMARY)).toBe(SHOWN);
    expect(summaryShown(req())).toBe(SHOWN);
    expect(summaryShown("4242-4242-4242-4242")).toBe("•••• 4242");
    expect(summaryShown("021/000/021")).toBe("•••••• 021");
    expect(summaryShown("Pay 4242 - 4242 - 4242 - 4242 by 10.12.2026")).toBe("Pay •••• 4242 by 10.12.2026");
    for (const v of ["Edit the note Q3 plan", "Call +44 20 7946 0958", "order 021000021", "EUR 4242.42", "Version 1.2.3.4"]) expect(summaryShown(v), v).toBe(v);
  });

  it("is the shell's `numbersMasked`, gives \"\" for none and changes nothing when read twice", () => {
    expect(summaryShown(SUMMARY)).toBe(numbersMasked(SUMMARY));
    expect(summaryShown(summaryShown(SUMMARY))).toBe(SHOWN);
    for (const none of [undefined, null, "", { summary: null }, {}, { summary: 42 as unknown as string }]) expect(summaryShown(none), String(none)).toBe("");
  });

  it("leaves the request as it is", () => {
    const r = req();
    const before = structuredClone(r);
    summaryShown(r);
    expect(r).toEqual(before);
  });
});

describe("the shell's lines that name a request", () => {
  it("the island's Needs you entry", () => {
    const r = req();
    expect(islandRequestEntry([r])?.text).toBe(SHOWN);
    expect(islandRequestEntry([r])?.requestId).toBe("req_s");
    expect(islandRequestEntry([r, req({ id: "b", createdAt: 0 })])?.text).toBe("2 requests need you");
    expect(r.summary).toBe(SUMMARY);
  });

  it("Focus dim's entry", () => {
    const e = focusRequestEntry(req(), "Agent", 5);
    expect(e.text).toBe(SHOWN);
    expect(e.requestId).toBe("req_s");
  });

  it("the Agent attention's row, its text and its accessible label", () => {
    const r: AgentRequest = { id: "r1", kind: "action", actor: AGENT, summary: SUMMARY, createdAt: 1, status: "pending" };
    const g = agentGroups({ requests: [r], entries: [], finished: [], isAgent: () => true, nameOf: () => "Agent" });
    const row = g[0]?.rows[0];
    expect(row?.text).toBe(SHOWN);
    expect(row?.label).toBe(`Agent needs you: ${SHOWN}`);
    expect(row?.requestId).toBe("r1");
  });

  it("the menu bar's and the notch island's line, for a question and a request with no card, masked before the cut", () => {
    const input = (requests: ApprovalRequest[]): GlanceInput => ({
      audience: "open", requests, activities: [], status: [], widgets: [], actions: [], nameOf: () => "Agent",
    });
    const q = req({ id: "q", kind: "question", summary: "Which card, 4242.4242.4242.4242 or 5555 5555 5555 4444?" });
    expect(buildGlance(input([q])).requests[0]?.summary).toBe("Which card, •••• 4242 or •••• 4444?");
    // A card number that a cut would split: the cut comes after the mask, so no part of it shows.
    const long = `${"x".repeat(GLANCE_TEXT_MAX - 10)} 4242 4242 4242 4242`;
    const s = buildGlance(input([req({ summary: long })])).requests[0]?.summary ?? "";
    expect(s.length).toBeLessThanOrEqual(GLANCE_TEXT_MAX);
    noDigits(s, "cut line");
    expect(s).not.toMatch(/4242 4/);
  });

  it("the notices for a request answered elsewhere or lapsed", () => {
    const r = req({ status: "denied", decision: "deny" });
    for (const t of [answeredText(r, "phone", names), answeredText(r, "lock", names), answeredText(r, "org", names)]) {
      expect(t).toMatch(/^(You|An admin of your organisation) did not allow a request from /);
      expect(t.endsWith(`: ${SHOWN}.`), t).toBe(true);
      noDigits(t, "answered");
    }
    const l = lapsedText(req(), names);
    expect(l).toContain(`expired: ${SHOWN}. Nobody answered in time, so it was not allowed.`);
    noDigits(l, "lapsed");
  });

  it("but Tell the agent's line, which is sent, keeps the summary as written", () => {
    expect(tellAgentText(req())).toContain(SUMMARY);
  });

  it("the toast's and island's line through Glance-safe", () => {
    expect(glanceRequest({ summary: SUMMARY, actor: "Agent", kindLabel: "Pay" }, "you").text).toBe(SHOWN);
    expect(glanceRequest({ summary: "", actor: "Agent", kindLabel: "Pay" }, "you").text).toBe("");
  });

  // Round two hundred and thirty-three: every event's line is masked now, not only a request's (this case expected an
  // action's line as written, the gap that round closed).
  it("Activity's line for a request and for any other event", () => {
    const ev = (kind: string): ActivityEvent => ({ id: kind, at: 1, actor: AGENT, kind, summary: SUMMARY, result: "ok", detail: {} });
    for (const k of ["request.created", "request.decided", "request.review", "request.updated"]) expect(eventSummaryShown(ev(k)), k).toBe(SHOWN);
    expect(eventSummaryShown(ev("action.invoke"))).toBe(SHOWN);
    expect(eventSummaryShown({ kind: "request.created", summary: undefined as unknown as string })).toBe("");
  });
});
