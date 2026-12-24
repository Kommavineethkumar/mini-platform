// The Portal's widgets: the pure shaping, the worker handlers against a fake portal.api, and the manifest declaration.
import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import { redactWidgetOutput } from "@mini/types";
import manifest from "../manifest.json";
import worker from "./worker";
import { approvalsWidget, notConnected, oneLine, organisationWidget, requestParam, spotParams } from "./widgets";

const NOW = 1_700_000_000_000;
const req = (o: Record<string, unknown> = {}) => ({ id: "ar_1", summary: "Run a build", risk: "low", status: "pending", createdAt: NOW - 1000, expiresAt: 4_000_000_000_000, user: { name: "Priya" }, ...o });
const valid = (w: unknown) => expect(checkWidgetData(w)).toBeNull();

describe("oneLine", () => {
  it("flattens control characters and spaces and ends long text with an ellipsis", () => {
    expect(oneLine("  a\n\tb \u0000 c  ", 20)).toBe("a b c");
    expect(oneLine("x".repeat(200), 10)).toBe("xxxxxxxxx…");
    expect([...oneLine("é".repeat(30), 5)]).toHaveLength(5);
    expect(oneLine(42, 5)).toBe("");
    expect(oneLine(undefined, 5)).toBe("");
  });
});

describe("approvalsWidget", () => {
  it("is empty with a plain sentence when nothing waits, and ignores decided and expired requests", () => {
    for (const rows of [[], [req({ status: "allowed" }), req({ status: "denied" }), req({ expiresAt: NOW - 1 })], null as never, "x" as never]) {
      const w = approvalsWidget(rows, "Acme", NOW);
      expect(w.kind).toBe("empty");
      expect(w.empty?.text).toBe("Nothing is waiting for your approval.");
      expect(w.glance).toMatchObject({ text: "None waiting", tint: "ok" });
      valid(w);
    }
  });
  it("lists the most serious first, then the oldest, marks every item private and says how many wait", () => {
    const w = approvalsWidget([req({ id: "a", risk: "low", createdAt: 1 }), req({ id: "b", risk: "high", createdAt: 9 }), req({ id: "c", risk: "high", createdAt: 5 }), req({ id: "d", risk: "medium", createdAt: 2 })], "Acme", NOW);
    expect(w.items!.map((i) => i.id)).toEqual(["c", "b", "d", "a"]);
    expect(w.items!.every((i) => i.private === true && i.icon === "hand")).toBe(true);
    expect(w.items![0]).toMatchObject({ tint: "danger", subtitle: "High risk · waiting 19675 days · Priya", open: { params: { section: "approvals", request: "c" } } });
    expect(w.items![3]!.tint).toBeUndefined();
    expect(w.glance).toEqual({ text: "4 waiting", icon: "hand", tint: "danger" });
    expect(w.footer!.text).toBe("Open approvals · Acme");
    expect([w.value, w.subtitle]).toEqual([4, "waiting"]);
    valid(w);
  });
  it("shows six at most and counts the rest", () => {
    const w = approvalsWidget(Array.from({ length: 11 }, (_, i) => req({ id: `r${i}` })), undefined, NOW);
    expect(w.items).toHaveLength(6);
    expect(w.footer!.text).toBe("5 more");
    expect(w.glance!.text).toBe("11 waiting");
    expect(w.glance!.text.length).toBeLessThanOrEqual(24);
    expect(w.glance!.tint).toBe("accent");
  });
  it("copes with one item, missing fields and hostile text", () => {
    const w = approvalsWidget([{ status: "pending", summary: "<img src=x onerror=alert(1)>\n" + "y".repeat(500), user: null, risk: 7, createdAt: "soon", id: 12 } as never], "O\u0000rg", NOW);
    expect(w.items).toHaveLength(1);
    const it = w.items![0]!;
    expect([...it.title].length).toBeLessThanOrEqual(90);
    expect(it.title).not.toContain("\n");
    expect(it.subtitle).toBeUndefined();
    expect(it.open.params).toEqual({ section: "approvals" });
    expect(it.id).toBe("r0");
    expect(w.footer?.text).toBe("Open approvals · O rg");
    valid(w);
  });
  it("says how long each has waited, or when it runs out once that is soon", () => {
    const w = approvalsWidget([req({ id: "a", risk: "high", createdAt: NOW - 3 * 3_600_000, expiresAt: NOW + 12 * 60_000 }), req({ id: "b", risk: "low", createdAt: NOW - 25 * 60_000, expiresAt: NOW + 86_400_000 })], "Acme", NOW);
    expect(w.items?.map((i) => i.subtitle)).toEqual(["High risk · runs out in 12 min · Priya", "Low risk · waiting 25 min · Priya"]);
  });
  it("leads a member, who decides none, to their own requests, and offers no buttons to anyone", () => {
    const w = approvalsWidget([req({ id: "a" })], "Acme", NOW, "member");
    expect(w.items?.[0]?.open.params).toEqual({ section: "requests", tab: "agent" });
    expect([w.subtitle, w.footer]).toEqual(["with an admin", { text: "Open your requests · Acme", open: { app: "dev.mini.portal", view: "main", params: { section: "requests", tab: "agent" } } }]);
    for (const role of ["member", "approver", undefined]) expect(JSON.stringify(approvalsWidget([req({ id: "a" })], "Acme", NOW, role))).not.toContain('"action');
  });
  it("reads only a well-formed request id from the view's params", () => {
    expect(requestParam({ section: "approvals", request: "req_1" })).toBe("req_1");
    for (const bad of [undefined, null, "x", {}, { section: "devices", request: "req_1" }, { section: "approvals", request: "a/b" }, { section: "approvals", request: 4 }]) expect(requestParam(bad)).toBeUndefined();
    expect(spotParams({ section: "approvals", request: "req_1" })).toEqual({ id: "req_1" });
    expect(spotParams({ section: "requests", tab: "agent" })).toEqual({ tab: "agent" });
    expect(spotParams({ section: "approvals" })).toBeUndefined();
  });
  it("shows only the headline when redacted: no summary or name leaves the widget", () => {
    const w = approvalsWidget([req({ summary: "Wire the secret budget", user: { name: "Priya" } })], "Acme", NOW);
    const out = redactWidgetOutput(w, "private", { presenting: true });
    expect(JSON.stringify(out)).not.toContain("secret budget");
    expect(JSON.stringify(out)).not.toContain("Priya");
    const glance = redactWidgetOutput(w, "private", { surface: "topbar" });
    expect(glance.glance?.text).toBe("1 waiting");
  });
});

describe("organisationWidget", () => {
  const overview = { members: { active: 24 }, invited: 2, devices: { total: 9, byStatus: { pending: 1 } }, pendingApprovals: { total: 3 } };
  it("shows the counts an administrator can read and the teams", () => {
    const w = organisationWidget({ name: "Acme", role: "admin", overview, teams: [{ name: "Design" }, { name: "Build" }] }, NOW);
    expect(w.items!.map((i) => [i.id, i.badge])).toEqual([["members", "24"], ["invited", "2"], ["devices", "1"], ["approvals", "3"], ["teams", "2"]]);
    expect([w.value, w.subtitle, w.footer?.text]).toEqual([6, "to review", "Open the Portal · Acme"]);
    expect(w.glance).toEqual({ text: "6 to review", icon: "org", tint: "warn" });
    valid(w);
  });
  it("leaves the admin rows out for a member and glances at the org name", () => {
    const w = organisationWidget({ name: "Acme", role: "member", overview: null, teams: [{}] }, NOW);
    expect(w.items!.map((i) => i.id)).toEqual(["teams"]);
    expect(w.glance).toEqual({ text: "Acme", icon: "org" });
    // A card leads with a figure: it has to say of what, not how many rows there are.
    expect([w.value, w.subtitle]).toEqual([1, "team"]);
    valid(w);
  });
  it("reads a numeric overview, no teams at all and an unknown role", () => {
    const w = organisationWidget({ name: "Acme", role: "wizard", overview: { members: 5, pendingApprovals: 0 }, teams: null }, NOW);
    expect(w.items!.map((i) => [i.id, i.badge])).toEqual([["members", "5"], ["approvals", "0"]]);
    expect(w.items!.find((i) => i.id === "approvals")!.tint).toBeUndefined();
    expect([w.value, w.subtitle]).toEqual([5, "members"]);
    valid(w);
  });
  it("is empty without a name, truncates a long one and ignores nonsense counts", () => {
    expect(organisationWidget({}, NOW).kind).toBe("empty");
    const w = organisationWidget({ name: "N".repeat(100), overview: { members: { active: -3 }, invited: "x" as never }, teams: [] }, NOW);
    expect(w.items!.map((i) => i.id)).toEqual(["teams"]);
    expect(w.glance!.text.length).toBeLessThanOrEqual(24);
    valid(w);
  });
});

/** A fake host: `portal.api/request` answers from a table of path -> {status, body}; every call is recorded. */
function fake(table: Record<string, { status?: number; body?: unknown }>, context: Record<string, unknown> = { account: "acct_1", org: "acct_1/org_9", workspace: "acct_1/ws_1" }) {
  const calls: { cap: string; op: string; args: any }[] = [];
  const ctx: any = {
    actor: { kind: "user" }, context, settings: {}, log() {}, invoke: async () => { throw new Error("no"); },
    async cap(cap: string, op: string, args: any) {
      calls.push({ cap, op, args });
      const hit = table[args.path];
      return hit ? { status: hit.status ?? 200, body: hit.body } : { status: 404, body: { error: { message: "No such route" } } };
    },
  };
  return { ctx, calls };
}

describe("worker: portal.widget.approvals.v1", () => {
  const run = worker["portal.widget.approvals.v1"];
  it("reads the pending requests of the bare org id with GET only, through portal.api", async () => {
    const f = fake({ "orgs/org_9": { body: { org: { name: "Acme" } } }, "orgs/org_9/agent-requests?status=pending": { body: { requests: [req()] } } });
    const w = await run({}, f.ctx);
    expect(w.kind).toBe("list");
    expect(w.footer?.text).toBe("Open approvals · Acme");
    expect(f.calls.every((c) => c.cap === "portal.api" && c.op === "request" && c.args.method === "GET" && c.args.account === "acct_1")).toBe(true);
    expect(f.calls.map((c) => c.args.path).sort()).toEqual(["orgs/org_9", "orgs/org_9/agent-requests?status=pending"]);
    valid(w);
  });
  it("says to connect an account in a local workspace or with no account, and calls nothing", async () => {
    for (const context of [{ workspace: "local:one" }, { account: "a", workspace: "local:x", org: "a/o" }]) {
      const f = fake({}, context);
      const w = await run({}, f.ctx);
      expect(w.empty?.text).toBe("Open a team workspace to see this, or connect an account.");
      expect(f.calls).toEqual([]);
    }
  });
  it("asks for an organisation workspace when the account has no org in the context", async () => {
    const f = fake({}, { account: "a", workspace: "a/ws" });
    expect((await run({}, f.ctx)).empty?.text).toMatch(/team workspace/);
    expect(f.calls).toEqual([]);
  });
  it("still answers when the org name cannot be read, and fails honestly when the requests cannot", async () => {
    const ok = fake({ "orgs/org_9/agent-requests?status=pending": { body: { requests: [] } } });
    expect((await run({}, ok.ctx)).kind).toBe("empty");
    const bad = fake({ "orgs/org_9": { body: { org: { name: "Acme" } } }, "orgs/org_9/agent-requests?status=pending": { status: 500, body: { error: { message: "The portal is down." } } } });
    await expect(run({}, bad.ctx)).rejects.toThrow("The portal is down.");
  });
  it("accepts a bare array from an older portal", async () => {
    const f = fake({ "orgs/org_9": { body: { name: "Acme" } }, "orgs/org_9/agent-requests?status=pending": { body: [req(), req({ id: "x" })] } });
    expect((await run({}, f.ctx)).items).toHaveLength(2);
  });
});

describe("worker: portal.widget.organisation.v1", () => {
  const run = worker["portal.widget.organisation.v1"];
  const org = (role: string) => ({ body: { org: { name: "Acme", role } } });
  it("an administrator also reads the overview", async () => {
    const f = fake({ "orgs/org_9": org("owner"), "orgs/org_9/overview": { body: { members: { active: 4 }, invited: 1 } }, "orgs/org_9/workspaces": { body: { workspaces: [{ name: "A" }, { name: "B" }] } } });
    const w = await run({}, f.ctx);
    expect(w.items!.map((i) => i.id)).toEqual(["members", "invited", "teams"]);
    expect(f.calls.every((c) => c.args.method === "GET")).toBe(true);
    valid(w);
  });
  it("a member never asks for the overview, and a refused read only drops its rows", async () => {
    const m = fake({ "orgs/org_9": org("member"), "orgs/org_9/workspaces": { body: [{ name: "A" }] } });
    const w = await run({}, m.ctx);
    expect(m.calls.map((c) => c.args.path)).not.toContain("orgs/org_9/overview");
    expect(w.items!.map((i) => i.id)).toEqual(["teams"]);
    const a = fake({ "orgs/org_9": org("admin"), "orgs/org_9/overview": { status: 403, body: { error: { message: "no" } } }, "orgs/org_9/workspaces": { status: 403 } });
    expect((await run({}, a.ctx)).kind).toBe("list");
  });
  it("is the connect message with no account and an error when the org itself cannot be read", async () => {
    expect((await run({}, fake({}, { workspace: "local:x" }).ctx)).empty?.text).toBe("Open a team workspace to see this, or connect an account.");
    await expect(run({}, fake({ "orgs/org_9": { status: 500 } }).ctx)).rejects.toThrow();
  });
});

describe("manifest", () => {
  const widgets = manifest.widgets as any[];
  const caps = new Set(manifest.capabilities.map((c) => c.id));
  it("passes the same checks as the host's install", () => expect(checkManifest(manifest)).toEqual([]));
  it("declares a worker and exactly the worker's widget actions, all with side effect none", () => {
    expect(manifest.entry.worker).toBe("worker.js");
    const declared = manifest.actions.filter((a) => a.id.startsWith("portal.widget."));
    expect(declared.map((a) => a.id).sort()).toEqual(Object.keys(worker).filter((k) => k.startsWith("portal.widget.")).sort());
    for (const a of declared) expect([a.sideEffect, a.handler]).toEqual(["none", "worker"]);
    expect(manifest.actions.find((a) => a.id === "portal.open.v1")).toMatchObject({ handler: "ui", sideEffect: "none" });
  });
  it("each widget is private, refreshes at least every 30 s, needs only what the app has and points at real sections", () => {
    expect(widgets.map((w) => w.id)).toEqual(["approvals", "organisation", "projects"]);
    for (const w of widgets) {
      expect(w.privacy).toBe("private");
      expect(w.refreshSec).toBeGreaterThanOrEqual(30);
      expect(w.sizes).toContain(w.defaultSize);
      expect(w.placements).toEqual(["sidebar", "dashboard"]);
      expect(w.needs).toEqual(["portal.api"]);
      for (const n of w.needs) expect(caps.has(n)).toBe(true);
      expect(manifest.actions.find((a) => a.id === w.action)?.sideEffect).toBe("none");
    }
  });
  it("every preview is valid WidgetData under 8 KB, and the redacted form of a private one keeps no names", () => {
    for (const w of widgets) {
      valid(w.preview);
      expect(JSON.stringify(w.preview).length).toBeLessThanOrEqual(8192);
      expect(["metric", "list", "progress", "timeline", "chart"]).toContain(w.preview.kind);
    }
    const red = redactWidgetOutput(widgets[0].preview, "private", { presenting: true });
    expect(JSON.stringify(red)).not.toContain("Priya");
  });
});

describe("notConnected", () => {
  it("is a valid empty widget for each reason", () => {
    for (const r of ["account", "org"] as const) valid(notConnected("T", r, NOW));
  });
});
