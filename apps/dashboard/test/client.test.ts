import { describe, expect, it } from "vitest";
import { NO_AGENT_ID, activityTitle, asDashError, explain, hasApp, parseActions, parseActivity, parseAgentId, parseDecl, parseRequests, parseWidgets, widgetsFromApps } from "../src/client";

describe("widget declarations", () => {
  it("reads GET /api/v1/widgets", () => {
    const w = parseWidgets({ widgets: [
      { key: "dev.mini.notes/pinned", appId: "dev.mini.notes", appName: "Notes", icon: "/api/v1/apps/dev.mini.notes/icon", id: "pinned", title: "Pinned", description: "d", action: "notes.widget.pinned.v1", sizes: ["m", "s", "bogus"], defaultSize: "m", refreshSec: 60, input: { type: "object" } },
      { appId: "x" }, null,
    ] });
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ appId: "dev.mini.notes", appName: "Notes", sizes: ["s", "m"], defaultSize: "m", refreshSec: 60 });
  });
  it("clamps refresh to 30 s and fixes a default size that is not allowed", () => {
    const d = parseDecl({ appId: "a", id: "w", title: "W", action: "a.w.v1", sizes: ["s"], defaultSize: "xl", refreshSec: 5 })!;
    expect(d).toMatchObject({ sizes: ["s"], defaultSize: "s", refreshSec: 30 });
    expect(parseDecl({ appId: "a", id: "w", title: "W", action: "a.w.v1" })).toMatchObject({ sizes: ["m"], refreshSec: 300 });
  });
  it("falls back to the apps' manifests", () => {
    const w = widgetsFromApps([
      { id: "dev.mini.notes", name: "Notes", enabled: true, manifest: { widgets: [{ id: "pinned", title: "Pinned", action: "notes.widget.pinned.v1", sizes: ["s", "m"] }] } },
      { id: "dev.off", name: "Off", enabled: false, manifest: { widgets: [{ id: "x", title: "X", action: "x.v1" }] } },
      { id: "dev.none", name: "None", manifest: {} },
    ]);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ appId: "dev.mini.notes", appName: "Notes", icon: "/api/v1/apps/dev.mini.notes/icon" });
  });
});

describe("other host data", () => {
  it("actions", () => {
    const a = parseActions([{ id: "a.b.v1", appId: "a", title: "T", sideEffect: "none", input: { type: "object" } }, { id: "c.v1", sideEffect: "weird" }, { nope: 1 }]);
    expect(a.map((x) => [x.id, x.sideEffect])).toEqual([["a.b.v1", "none"], ["c.v1", "external"]]);
  });
  it("pending requests only", () => {
    const r = parseRequests([{ id: "r1", kind: "action", summary: "Run it", risk: "high", status: "pending", actor: { kind: "agent" }, createdAt: 5 }, { id: "r2", status: "allowed" }, { nope: 1 }]);
    expect(r).toEqual([{ id: "r1", kind: "action", summary: "Run it", risk: "high", appId: undefined, actorName: "Agent", createdAt: 5 }]);
  });
  it("names an app that asks by its name, never by its id", () => {
    const [mine, theirs] = parseRequests([
      { id: "r1", summary: "dev.mini.checkin wants to create a team board task (Board)", actor: { kind: "app", appId: "dev.mini.checkin" }, createdAt: 5 },
      { id: "r2", summary: "com.acme.notes wants to create a note (Notes)", actor: { kind: "app", appId: "com.acme.notes" }, createdAt: 5 },
    ]);
    expect([mine?.summary, mine?.actorName]).toEqual(["Check-ins wants to create a team board task (Board)", "Check-ins"]);
    expect(theirs?.summary).toBe("Notes (not from Mini) wants to create a note (Notes)");
  });
  it("reads the host card's Agent ID (Labs) and drops a malformed one", () => {
    const SIGNS_IN = "Signs in to tickets with its own agent ID (agent/dev.mini.agent)";
    const row = (agentId?: unknown) => ({ id: "r1", kind: "action", summary: "Create a ticket", risk: "medium", status: "pending", actor: { kind: "agent" }, createdAt: 5,
      detail: { card: { risk: "medium", ...(agentId === undefined ? {} : { agentId }) } } });
    const [withId] = parseRequests([row({ text: SIGNS_IN, server: "tickets", agent: "agent/dev.mini.agent" })]);
    expect(withId.agentId).toEqual({ short: "agent/dev.mini.agent", text: SIGNS_IN });
    expect(parseRequests([row()])[0]).not.toHaveProperty("agentId");
    const OUTSIDE = "Gets no agent ID for tickets in this workspace: it takes agents from workspace Work only";
    expect(parseAgentId({ text: OUTSIDE, server: "tickets", agent: "agent/dev.mini.agent", outside: true })).toEqual({ short: NO_AGENT_ID, text: OUTSIDE, outside: true });
    for (const bad of ["agent/x", { text: SIGNS_IN, server: "tickets" }, { text: SIGNS_IN, server: 1, agent: "agent/x" }, { text: "", server: "tickets", agent: "agent/x" }]) {
      expect(parseRequests([row(bad)])[0]).not.toHaveProperty("agentId");
    }
    // The risk and everything else read as before.
    const { agentId: _id, ...rest } = withId;
    expect(rest).toEqual(parseRequests([row()])[0]);
  });
  it("activity leaves out another app's reads of the Dashboard's own widgets, and Focus's of its timer", () => {
    const rows = parseActivity([{ id: "r", at: 1, kind: "action", action: "dashboard.widgets.read.v1", summary: "dev.mini.browser: Read Dashboard widgets" }, { id: "t", at: 1, kind: "action", action: "focus.session.status.v1", summary: "dev.mini.focus: Session Status" }, { id: "e", at: 2, kind: "action", action: "notes.create.v1", summary: "x" }]);
    expect(rows.map((r) => r.id)).toEqual(["e"]);
  });
  it("activity leaves out one app reading from another, and names an app as people do", () => {
    const row = (id: string, sideEffect: string, result = "ok", kind = "app") => ({ id, at: 1, kind: "action.invoke", summary: "dev.mini.notes: Tasks", result, actor: { kind, appId: "dev.mini.notes" }, appId: "dev.mini.teamboard", detail: { sideEffect } });
    const rows = parseActivity([row("read", "none"), row("wrote", "write"), row("broke", "none", "error"), row("mine", "none", "ok", "agent")]);
    expect(rows.map((r) => r.id)).toEqual(["wrote", "broke", "mine"]);
    expect(rows.map((r) => [r.actorKind, r.byApp])).toEqual([["app", "dev.mini.notes"], ["app", "dev.mini.notes"], ["agent", "dev.mini.notes"]]);
  });
  it("activity leaves out what the Agent looks for as it opens, so opening it is not taken for a question asked", () => {
    const row = (id: string, runId: string) => ({ id, at: 1, kind: "capability.call", action: "cap:host.fs.stat", summary: "Agent used host.fs.stat", result: "ok", actor: { kind: "agent", appId: "dev.mini.agent", runId } });
    expect(parseActivity([row("opened", "Load slash commands"), row("asked", "run_1")]).map((r) => r.id)).toEqual(["asked"]);
  });
  it("activity rows read well", () => {
    const [a] = parseActivity({ events: [{ id: "e1", at: 9, kind: "action", summary: "dev.mini.notes: Create a note", result: "ok", actor: { kind: "agent" }, appId: "dev.mini.notes" }] });
    expect(a).toMatchObject({ id: "e1", at: 9, actorKind: "agent" });
    expect(activityTitle(a)).toBe("Create a note");
    expect(activityTitle({ summary: "Dashboard sent create.task to Board (Add to the team board)" })).toBe("Dashboard sent a task to Board");
    expect(activityTitle({ summary: "Ama sent 3 links to Board" })).toBe("Ama sent 3 links to Board");
  });
  it("activity says each thing once, without who did it, and drops what a worker logged", () => {
    const row = (summary: string, kind = "action", result = "ok", actor = "user") => ({ id: summary, at: 1, kind, summary, result, actor: { kind: actor } });
    const rows = parseActivity([row("You: Create a note"), row("Notes worker logged 1 line", "worker.log"), row("You: Add an event to my schedule failed", "action", "error"), row("Sync notes", "action", "error"), row("You: Send mail", "action", "denied"), row("Installed Notes 1.17.0 (user)", "app.install"), row("You: a quote", "action", "ok", "agent")]);
    expect(rows.map((r) => activityTitle(r))).toEqual([
      "Create a note", "Add an event to my schedule failed", "Sync notes", "Send mail", "Installed Notes 1.17.0", "You: a quote",
    ]);
  });
});

describe("errors in plain words", () => {
  it("explains codes", () => {
    expect(explain({ code: "network_error" })).toContain("Can't reach Mini");
    expect(explain({ code: "request_denied" })).toBe("You said no to that.");
    expect(explain({ code: "capability_not_granted" })).toContain("not allowed");
    expect(explain({ code: "worker_error", message: "Disk full" })).toBe("Disk full");
    expect(explain(new Error("boom"))).toBe("boom");
    expect(asDashError({ code: "timeout" }).message).toContain("too long");
  });
});

describe("hasApp", () => {
  it("finds an installed, enabled app and treats anything unreadable as absent", () => {
    const rows = [{ id: "dev.mini.agent" }, { id: "dev.mini.notes", enabled: false }];
    expect(hasApp(rows, "dev.mini.agent")).toBe(true);
    expect(hasApp(rows, "dev.mini.notes")).toBe(false);
    expect(hasApp(rows, "dev.mini.canvas")).toBe(false);
    expect(hasApp(null, "dev.mini.agent")).toBe(false);
    expect(hasApp({ apps: rows }, "dev.mini.agent")).toBe(false);
  });
});
