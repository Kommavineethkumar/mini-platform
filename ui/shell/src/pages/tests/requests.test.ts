import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { ApprovalRequest } from "@mini/types";
import { answerInPlace, buildLimits, chain, limitsText, DASHBOARD_APP, decidable, decidedGroups, decisionLabel, decisionsFor, detailView, plainRowLabel, splitDetailRows, filterRequests, pendingCountLabel, requestAgent, requestApp, requestChips, requestStatus, routeDecision, rowLead, rowTitle, routeRequestId, siteOf, statusPill, toggleFacet, waiting, decidedByText } from "../requests/logic";

const req = (o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: "req_1", kind: "action", actor: { kind: "agent", runId: "run_42", appId: "dev.mini.agent" }, summary: "Type a comment", detail: {}, risk: "medium", status: "pending", limits: {},
  createdAt: 0, expiresAt: 10 * 60_000, routedTo: "user", ...o,
});

describe("limits in words", () => {
  it("says a decision's limits the way a person would, never as JSON", () => {
    expect(limitsText({})).toBe("");
    expect(limitsText(undefined)).toBe("");
    expect(limitsText({ expiresInMs: 900_000, where: "site" })).toBe("15 minutes · only this site");
    expect(limitsText({ expiresInMs: 86_400_000, where: "any" })).toBe("24 hours · any site");
    expect(limitsText({ whereValue: "~/Projects" })).toBe("only ~/Projects");
    expect(limitsText({ maxCalls: 3 })).toBe("max calls: 3");
  });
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
  it("offers what the host's card offers for one saved key, in its words, and keeps the exact values aside", () => {
    const cell = { text: "x", source: "mini" };
    const card = { v: 1, kind: "credential", risk: "high", title: "Send", who: { kind: "app", name: "Tests" }, what: cell, where: { ...cell, text: "api.stripe.com" }, cost: cell, undo: { ...cell, state: "no" }, flags: [], routedTo: "user", expiresAt: 1,
      offers: [{ id: "deny", decision: "deny", label: "Don't allow" }, { id: "once", decision: "allow_once", label: "Allow once", primary: true }, { id: "always", decision: "allow_always", label: "Always allow" }] };
    const r = req({ kind: "credential", capability: "vault.send", action: "cap:vault.send", detail: { appName: "Tests", where: "api.stripe.com", whereKind: "address", constraints: { itemId: "itm_1", origin: "https://api.stripe.com:443" }, card } });
    expect(decisionsFor("credential", r).map((d) => [d.decision, d.label, !!d.primary])).toEqual([["deny", "Don't allow", false], ["allow_once", "Allow once", true], ["allow_always", "Always allow", false]]);
    const v = detailView(r.detail);
    expect(splitDetailRows(v.rows).plain.map(([k]) => k)).not.toContain("Limits asked for · Item Id");
    expect(v.rows.filter(([k]) => k === "Where")).toEqual([["Where", "api.stripe.com"]]);
    expect(JSON.stringify(v.tech)).toContain("itm_1");
  });
  it("offers the four decisions for actions, in order", () => {
    expect(decisionsFor("action").map((d) => d.decision)).toEqual(["deny", "allow_once", "allow_task", "allow_always"]);
    expect(decisionsFor("credential")[1]!.label).toBe("Allow once");
    expect(decisionsFor("agent_connect").map((d) => [d.decision, d.label])).toEqual([["deny", "Don't connect"], ["allow_once", "Connect"]]);
  });
  it("words the refusal Don't allow, as the approval card does (LIB-04)", () => {
    for (const k of ["action", "capability", "credential", "install", "update"] as const) expect(decisionsFor(k)[0]?.label).toBe("Don't allow");
    expect(decisionsFor("action").map((d) => d.label)).toEqual(["Don't allow", "Allow once", "Allow for this task", "Allow for a while"]);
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
    expect(decisionLabel("allow_always", "allowed")).toBe("Allowed for a while");
    expect(decisionLabel("allow_always", "allowed", false)).toBe("Always allowed");
    expect(decisionLabel(undefined, "expired")).toBe("Expired");
    expect(statusPill(req({ status: "denied", decision: "deny" }))).toEqual({ kind: "danger", text: "Not allowed" });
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
    expect(chain(req({ kind: "agent_connect", actor: { kind: "external", agentId: "a", name: "Claude Code" } }), {}).map((n) => n.label)).toEqual(["You", "Claude Code", "Mini"]);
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

describe("words for the person", () => {
  it("says an agent was connected and an install allowed, not \"once\"", () => {
    expect(statusPill(req({ kind: "agent_connect", status: "allowed", decision: "allow_once" }))).toEqual({ kind: "ok", text: "Connected" });
    expect(statusPill(req({ kind: "agent_connect", status: "denied", decision: "deny" }))).toEqual({ kind: "danger", text: "Not connected" });
    expect(statusPill(req({ kind: "install", status: "allowed", decision: "allow_once" }))).toEqual({ kind: "ok", text: "Allowed" });
    expect(statusPill(req({ status: "allowed", decision: "allow_once" })).text).toBe("Allowed once");
  });
  it("says who decided in words", () => {
    expect(decidedByText({ decidedBy: "user", status: "allowed" })).toBe("You");
    expect(decidedByText({ decidedBy: "org:acme", status: "denied" })).toBe("Your organisation's admins");
    expect(decidedByText({ decidedBy: undefined, status: "expired" })).toBe("No one. It expired.");
    expect(decidedByText({ decidedBy: "sara@acme.test", status: "allowed" })).toBe("sara@acme.test");
  });
});

describe("detailView", () => {
  it("shows the host's card as rows and keeps ids behind Technical details", () => {
    const v = detailView({
      agentId: "ag_01a2a5f2e0e976fc87b3225e5f7f8f47", kind: "claude-code", name: "Claude Code", tokenIssued: false,
      card: { v: 1, kind: "connect", offers: [{ decision: "deny", id: "deny", label: "Don't connect" }], what: { source: "mini", text: "Connect Claude Code as a guest" }, where: { source: "mini", text: "Mini" }, cost: { source: "mini", text: "Free" }, undo: { source: "mini", state: "undoable", text: "Revoke any time" } },
    });
    expect(splitDetailRows(v.rows).plain).toEqual([["Where", "Mini"], ["Undo", "Revoke any time"], ["Cost", "Free"]]);
    expect(splitDetailRows(v.rows).technical.map(([k]) => k)).toEqual(["Card"]);
    expect(v.tech).toEqual([["Agent id", "ag_01a2a5f2e0e976fc87b3225e5f7f8f47"], ["Kind", "claude-code"]]);
  });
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
    expect(page).toContain("<Badge>{pendingCountLabel(pending.length)}<span");
    expect(page).not.toContain("padStart");
  });
});

describe("filters by app, agent and status (NTF-03)", () => {
  const names = { "dev.mini.agent": "Agent", "dev.mini.terminal": "Terminal", "dev.mini.files": "Files" };
  const rs = [
    req({ id: "a", appId: "dev.mini.terminal" }),
    req({ id: "b", appId: "dev.mini.files" }),
    req({ id: "c", actor: { kind: "app", appId: "dev.mini.files" } }),
    req({ id: "d", actor: { kind: "external", agentId: "ag_1", name: "Orla" }, routedTo: "org:acme" }),
  ];
  const at = (i: number): ApprovalRequest => rs[i] ?? req();
  it("reads the app a request is about, the agent that asked and where it stands", () => {
    expect(requestApp(at(0), names)).toEqual({ key: "dev.mini.terminal", label: "Terminal" });
    expect(requestApp(at(2), names)).toEqual({ key: "dev.mini.files", label: "Files" });
    expect(requestApp(at(3), names)).toBeUndefined();
    expect(requestAgent(at(0), names)).toEqual({ key: "agent:dev.mini.agent", label: "Agent" });
    expect(requestAgent(at(3), names)).toEqual({ key: "ext:ag_1", label: "Orla" });
    expect(requestAgent(at(2), names)).toBeUndefined();
    expect(requestStatus(at(0)).label).toBe("Waiting");
    expect(requestStatus(at(3)).label).toBe("With admins");
    expect(requestStatus(req({ status: "allowed", decision: "answer" })).key).toBe("answered");
    expect(requestStatus(req({ status: "expired" })).label).toBe("Expired");
  });
  it("offers a chip per value with counts that add up to what pressing shows, only where it can narrow", () => {
    const chips = requestChips(rs, {}, names);
    expect(chips.map((c) => `${c.kind}:${c.label}:${c.count}`)).toEqual(["app:Files:2", "app:Terminal:1", "agent:Agent:2", "agent:Orla:1", "status:Waiting:3", "status:With admins:1"]);
    // Only one status among these: no Status chips.
    expect(requestChips(rs.slice(0, 3), {}, names).some((c) => c.kind === "status")).toBe(false);
  });
  it("combines the facets chosen, and counts each facet against the others", () => {
    const f = toggleFacet({}, { kind: "app", key: "dev.mini.files" });
    expect(filterRequests(rs, f, names).map((r) => r.id)).toEqual(["b", "c"]);
    const both = toggleFacet(f, { kind: "agent", key: "agent:dev.mini.agent" });
    expect(filterRequests(rs, both, names).map((r) => r.id)).toEqual(["b"]);
    const chips = requestChips(rs, both, names);
    expect(chips.find((c) => c.key === "dev.mini.terminal")?.count).toBe(1); // Agent asked once about Terminal
    expect(chips.find((c) => c.key === "ext:ag_1")).toBeUndefined(); // Orla asked nothing about Files: no chip that shows nothing
    expect(toggleFacet(both, { kind: "app", key: "dev.mini.files" })).toEqual({ agent: "agent:dev.mini.agent" });
  });
  it("keeps a chosen value as a chip even when nothing left has it", () => {
    const chips = requestChips(rs.slice(0, 1), { status: "expired" }, names);
    expect(chips).toEqual([{ kind: "status", key: "waiting", label: "Waiting", count: 1 }, { kind: "status", key: "expired", label: "Expired", count: 0 }]);
  });
  it("leads a row with the app's icon or the agent's avatar, the kind only for Mini or you", () => {
    expect(rowLead(at(2), names)).toEqual({ kind: "app", appId: "dev.mini.files", name: "Files" });
    expect(rowLead(at(0), names)).toEqual({ kind: "agent", seed: "dev.mini.agent", name: "Agent" });
    expect(rowLead(at(3), names)).toEqual({ kind: "agent", seed: "ext:ag_1", name: "Orla" });
    expect(rowLead(req({ actor: { kind: "system" }, kind: "update" }), names)).toEqual({ kind: "kind", icon: "refresh" });
  });
});

describe("answering from the Dashboard (NTF-05)", () => {
  it("reads the decision the Needs you widget sends, and nothing else", () => {
    expect(routeDecision({ request: "r", decision: "approve" })).toBe("approve");
    expect(routeDecision({ request: "r", decision: "deny" })).toBe("deny");
    expect(routeDecision({ request: "r", decision: "allow_always" })).toBeUndefined();
    expect(routeDecision(undefined)).toBeUndefined();
  });
  it("raises Mini's own card only for the Dashboard, with a decision, on a request waiting for the person", () => {
    const pending = [req({ id: "r1" }), req({ id: "q1", kind: "question" }), req({ id: "o1", routedTo: "org:acme" })];
    const p = (o: Record<string, unknown>) => ({ request: "r1", decision: "approve", ...o });
    expect(answerInPlace(DASHBOARD_APP, "requests", p({}), pending, 0)).toBe("r1");
    expect(answerInPlace(DASHBOARD_APP, "requests", p({ decision: "deny" }), pending, 0)).toBe("r1");
    expect(answerInPlace("dev.someone.else", "requests", p({}), pending, 0)).toBeUndefined();
    expect(answerInPlace(DASHBOARD_APP, "settings", p({}), pending, 0)).toBeUndefined();
    expect(answerInPlace(DASHBOARD_APP, "requests", p({ decision: undefined }), pending, 0)).toBeUndefined();
    expect(answerInPlace(DASHBOARD_APP, "requests", p({ request: "q1" }), pending, 0)).toBeUndefined();
    expect(answerInPlace(DASHBOARD_APP, "requests", p({ request: "o1" }), pending, 0)).toBeUndefined();
    expect(answerInPlace(DASHBOARD_APP, "requests", p({ request: "gone" }), pending, 0)).toBeUndefined();
    expect(answerInPlace(DASHBOARD_APP, "requests", p({}), pending, 11 * 60_000)).toBeUndefined();
  });
  it("the shell's openView from an app goes through it before opening the Requests page", () => {
    const src = readFileSync(new URL("../../frame/AppFrame.tsx", import.meta.url), "utf8");
    expect(src).toMatch(/answerInPlace\(a\.id, msg\.view/);
    expect(src).toMatch(/if \(inPlace\) reviewRequestId\.value = inPlace;/);
  });
});

describe("a call whose card says it in plain words", () => {
  const card = (o: object = {}) => ({ v: 1, kind: "send", what: { source: "mini", text: "Send “Plan” to ana@x.example" }, where: { source: "mini", text: "Mail" }, cost: { source: "mini", text: "Free" }, undo: { source: "mini", state: "no", text: "Can't be undone" }, ...o });
  const input = { to: ["ana@x.example"], amount: 40, targetPath: "/a/b.txt", command: "rm -rf /tmp/x", body: "See you at 3.", isPublic: true, format: "rich", threadRef: "abc", options: { track: false } };
  const split = (detail: object) => { const { plain, technical } = splitDetailRows(detailView(detail).rows, detail); return { plain: plain.map(([k]) => plainRowLabel(k, plain)), technical: technical.map(([k]) => k), all: plain.length + technical.length }; };
  it("puts the raw call under Technical details, and keeps who, how much, which file, which command and the words in sight", () => {
    const s = split({ card: card(), input });
    expect(s.plain).toEqual(["Where", "Undo", "Cost", "To", "Amount", "Target path", "Command", "Body", "Is public"]);
    expect(s.technical).toEqual(["Card", "Input · Format", "Input · Thread ref", "Input · Options"]);
    expect(s.all).toBe(detailView({ card: card(), input }).rows.length);
  });
  it("puts a body that is JSON away, whether it comes as an object or as text", () => {
    expect(split({ card: card(), input: { url: "https://x.example", body: { a: 1 } } }).technical).toContain("Input · Body");
    expect(split({ card: card(), input: { url: "https://x.example", body: '{"a":1}' } }).technical).toContain("Input · Body");
  });
  it("puts nothing away without such a card: none, one Mini could not fill in, or one in the agent's words", () => {
    for (const detail of [{ input }, { card: card({ what: { source: "mini", text: "An action", unknown: true } }), input }, { card: card({ what: { source: "agent", text: "Tidy up" } }), input }]) {
      expect(split(detail).technical.filter((k) => k !== "Card")).toEqual([]);
    }
  });
  it("says a cost nobody can see only where money may be involved", () => {
    const unseen = { source: "mini", text: "Not stated", sub: "Mini can't see what this costs", unknown: true };
    expect(split({ card: card({ kind: "other", what: { source: "mini", text: "Start a timer" }, cost: unseen }) }).plain).toEqual(["Where", "Undo"]);
    expect(split({ card: card({ kind: "other", what: { source: "mini", text: "Order lunch" }, cost: unseen }) }).plain).toContain("Cost");
    expect(split({ card: card({ kind: "pay", cost: unseen }) }).plain).toContain("Cost");
  });
});

it("keeps Mini's own ids and its card behind Technical details, and drops nothing", () => {
  const { rows } = detailView({ actionTitle: "Open a page", appName: "Browser", card: { v: 1 }, invocation: "inv_1", input: { url: "http://harbour.test/", runId: "run_1", kinFrom: "conv_1" } });
  const { plain, technical } = splitDetailRows(rows);
  expect(plain.map(([k]) => k)).toEqual(["Action", "App", "Input · Address"]);
  expect(technical.map(([k]) => k)).toEqual(["Card", "Invocation", "Input · Run id", "Input · Kin from"]);
  expect(plain.length + technical.length).toBe(rows.length);
});
