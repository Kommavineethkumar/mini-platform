import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { ApprovalRequest } from "@mini/types";
import { buildLimits, chain, decidable, decidedGroups, decisionLabel, decisionsFor, detailView, pendingCountLabel, rowTitle, routeRequestId, siteOf, statusPill, waiting } from "../requests/logic";

const req = (o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: "req_1", kind: "action", actor: { kind: "agent", runId: "run_42", appId: "dev.mini.agent" }, summary: "Type a comment", detail: {}, risk: "medium", status: "pending", limits: {},
  createdAt: 0, expiresAt: 10 * 60_000, routedTo: "user", ...o,
});

describe("decisions", () => {
  it("never makes Deny the primary button", () => {
    for (const k of ["action", "capability", "credential", "agent_connect", "install", "update"] as const) {
      const d = decisionsFor(k);
      expect(d[0]!.decision).toBe("deny");
      expect(d.find((x) => x.decision === "deny")!.primary).toBeUndefined();
      expect(d.filter((x) => x.primary)).toHaveLength(1);
    }
  });
  it("offers the four decisions for actions, in order", () => {
    expect(decisionsFor("action").map((d) => d.decision)).toEqual(["deny", "allow_once", "allow_task", "allow_always"]);
    expect(decisionsFor("credential")[1]!.label).toBe("Fill once");
    expect(decisionsFor("agent_connect").map((d) => [d.decision, d.label])).toEqual([["deny", "Don't connect"], ["allow_once", "Connect"]]);
  });
  it("builds limits only from what was chosen", () => {
    expect(buildLimits({ for: "default", where: "default" })).toBeUndefined();
    expect(buildLimits({ for: "15m", where: "default" })).toEqual({ expiresInMs: 900_000 });
    expect(buildLimits({ for: "day", where: "site" })).toEqual({ expiresInMs: 86_400_000, where: "site" });
  });
  it("only lets the person decide waiting, unexpired requests routed to them", () => {
    expect(decidable(req(), 0)).toBe(true);
    expect(decidable(req(), 11 * 60_000)).toBe(false);
    expect(decidable(req({ routedTo: "org:org_1" }), 0)).toBe(false);
    expect(decidable(req({ status: "allowed" }), 0)).toBe(false);
  });
  it("labels outcomes", () => {
    expect(decisionLabel("allow_once", "allowed")).toBe("Allowed once");
    expect(decisionLabel("allow_always", "allowed")).toBe("Always allowed");
    expect(decisionLabel(undefined, "expired")).toBe("Expired");
    expect(statusPill(req({ status: "denied", decision: "deny" }))).toEqual({ kind: "danger", text: "Denied" });
    expect(statusPill(req())).toEqual({ kind: "warn", text: "Waiting" });
  });
});

describe("chain and titles", () => {
  it("shows you -> agent -> resource", () => {
    const c = chain(req({ kind: "credential", detail: { item: { title: "github.com · vinny" } } }), {});
    expect(c.map((n) => n.label)).toEqual(["You", "Agent", "Vault · github.com · vinny"]);
  });
  it("skips the middle for the person and names the app for actions", () => {
    const c = chain(req({ actor: { kind: "user" }, action: "notes.create.v1", appId: "dev.mini.notes" }), { "dev.mini.notes": "Notes" });
    expect(c.map((n) => n.label)).toEqual(["You", "notes.create.v1"]);
    expect(c[1]!.sub).toBe("Notes");
  });
  it("describes capability and connect requests", () => {
    expect(chain(req({ kind: "capability", capability: "host.fs", appId: "x.y" }), {}).pop()!.label).toBe("host.fs");
    expect(chain(req({ kind: "agent_connect", actor: { kind: "external", agentId: "a", name: "Claude Code" } }), {}).map((n) => n.label)).toEqual(["You", "Claude Code", "Mini host"]);
  });
  it("titles rows by actor and task, ignoring raw run ids", () => {
    expect(rowTitle(req({ detail: { taskTitle: "Post the summary" } }), {})).toBe("Agent · Post the summary");
    expect(rowTitle(req({ task: "run_42" }), {})).toBe("Agent");
    expect(rowTitle(req({ actor: { kind: "external", agentId: "a", name: "Linear (MCP)" } }), {})).toBe("Linear (MCP)");
  });
  it("finds the site a request is about", () => {
    expect(siteOf(req({ detail: { site: "github.com" } }))).toBe("github.com");
    expect(siteOf(req({ detail: { input: { url: "https://github.com/mini/pull/18" } } }))).toBe("github.com");
    expect(siteOf(req())).toBeUndefined();
  });
});

describe("detailView", () => {
  it("renders a sentence, rows and checks, and flattens nested input", () => {
    const v = detailView({
      explanation: "Mini fills the sign-in form.", item: { title: "github.com", username: "vinny" }, input: { text: "hi", count: 2 },
      checks: [{ ok: true, text: "Page is github.com" }, { ok: "warn", text: "First use" }, "Same site"],
    });
    expect(v.text).toBe("Mini fills the sign-in form.");
    expect(v.rows).toEqual([["Item · Title", "github.com"], ["Item · Username", "vinny"], ["Input · Text", "hi"], ["Input · Count", "2"]]);
    expect(v.checks).toEqual([{ ok: true, text: "Page is github.com" }, { ok: "warn", text: "First use" }, { ok: true, text: "Same site" }]);
  });
  it("never shows secret-looking fields", () => {
    const v = detailView({ item: { title: "x", password: "hunter2" }, apiKey: "sk-123", args: { token: "t", path: "/a" }, note: { secret: "s", ok: 1 } });
    const all = JSON.stringify(v);
    expect(all).not.toMatch(/hunter2|sk-123|"t"/);
    expect(v.rows.some(([k]) => k.includes("Path"))).toBe(true);
    expect(v.rows.find(([k]) => k === "Note")![1]).toBe("ok: 1");
  });
  it("copes with strings, nulls and odd values", () => {
    expect(detailView("Just text").text).toBe("Just text");
    expect(detailView(null)).toEqual({ rows: [], checks: [] });
    expect(detailView(5).rows).toEqual([["Detail", "5"]]);
    expect(detailView({ list: ["a", "b"], empty: "", nothing: null }).rows).toEqual([["List", "a, b"]]);
  });
});

describe("lists", () => {
  it("sorts waiting by expiry and groups decided by day", () => {
    const rs = [
      req({ id: "a", expiresAt: 300 }), req({ id: "b", expiresAt: 100 }),
      req({ id: "c", status: "allowed", decidedAt: Date.now() - 1000 }), req({ id: "d", status: "denied", decidedAt: Date.now() - 86_400_000 * 3 }),
    ];
    expect(waiting(rs).map((r) => r.id)).toEqual(["b", "a"]);
    const g = decidedGroups(rs);
    expect(g[0]!.heading).toBe("Today");
    expect(g[0]!.items.map((r) => r.id)).toEqual(["c"]);
    expect(g).toHaveLength(2);
  });
});

describe("routeRequestId", () => {
  it("prefers the request param the Dashboard sends, then id, then sub", () => {
    expect(routeRequestId({ request: "req_9", decision: "allow" })).toBe("req_9");
    expect(routeRequestId({ id: "req_2" })).toBe("req_2");
    expect(routeRequestId({ sub: "req_3" })).toBe("req_3");
    expect(routeRequestId({ request: "", id: "req_4" })).toBe("req_4");
    expect(routeRequestId({ request: 5 })).toBeUndefined();
    expect(routeRequestId(undefined)).toBeUndefined();
  });
});

describe("the count beside the Requests heading", () => {
  it("reads as the number: 0 for none (not 00), 7, 12", () => {
    expect([0, 1, 7, 12, 120].map(pendingCountLabel)).toEqual(["0", "1", "7", "12", "120"]);
    expect(pendingCountLabel(Number.NaN)).toBe("0");
  });
  it("is what the page draws, with no zero padding of its own", () => {
    const page = readFileSync(new URL("../requests/index.tsx", import.meta.url), "utf8");
    expect(page).toContain("<Badge>{pendingCountLabel(pending.length)}</Badge>");
    expect(page).not.toContain("padStart");
  });
});
