import { describe, expect, it } from "vitest";
import type { CatalogEntry, ContextsTree, Layout } from "@mini/types";
import { FLOWS, askCount, dashboardId, defaultSelection, localEntries, newAccountId, nextStep, parseProgress, prevStep, sortFirstParty, stepInfo } from "../onboarding/logic";
import { framesOf, layoutSummary, tilesOf } from "../map/logic";

const e = (id: string, o: Partial<CatalogEntry> = {}): CatalogEntry => ({ packageId: `dev.mini.${id}`, version: "1.0.0", name: id[0]!.toUpperCase() + id.slice(1), publisher: "Mini", description: "", category: "other", scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local", ...o });

describe("onboarding", () => {
  it("walks each flow", () => {
    expect(nextStep("me", "welcome")).toBe("workspace");
    expect(nextStep("me", "workspace")).toBe("recovery");
    expect(nextStep("me", "recovery")).toBe("engine");
    expect(nextStep("me", "engine")).toBe("apps");
    expect(nextStep("me", "apps")).toBe("model");
    expect(nextStep("me", "model")).toBe("done");
    expect(nextStep("org", "workspace")).toBe("recovery");
    expect(nextStep("org", "recovery")).toBe("account");
    expect(nextStep("org", "managed")).toBe("engine");
    expect(nextStep("portal", "portal")).toBe("account");
    expect(prevStep("me", "welcome")).toBeUndefined();
    expect(prevStep("me", "model")).toBe("apps");
    expect(prevStep("me", "done")).toBe("model");
    expect(stepInfo("me", "apps")).toEqual({ index: 5, total: 6 });
    expect(stepInfo("me", "done")).toEqual({ index: 6, total: 6 });
    expect(FLOWS.portal).toHaveLength(9);
    for (const f of Object.values(FLOWS)) expect(f.slice(0, 2)).toEqual(["welcome", "workspace"]);
  });
  it("resumes from stored progress and ignores anything stale", () => {
    expect(parseProgress({ v: 1, start: "org", step: "managed", apps: ["dev.mini.notes", 3] })).toEqual({ v: 1, start: "org", step: "managed", apps: ["dev.mini.notes"] });
    expect(parseProgress({ v: 1, start: "me", step: "account" })?.step).toBe("welcome");
    expect(parseProgress({ v: 1, start: "me", step: "done" })?.step).toBe("done");
    expect(parseProgress({ v: 2, start: "me", step: "apps" })).toBeUndefined();
    expect(parseProgress({ v: 1, start: "team", step: "apps" })).toBeUndefined();
    expect(parseProgress(null)).toBeUndefined();
  });
  it("finds the Dashboard and leaves browser engines to their own step", () => {
    expect(dashboardId(["dev.mini.notes", "dev.mini.dashboard"])).toBe("dev.mini.dashboard");
    expect(dashboardId(["dev.mini.notes"])).toBeUndefined();
    expect(localEntries([e("notes"), e("engine.chromium")]).map((x) => x.packageId)).toEqual(["dev.mini.notes"]);
    expect(sortFirstParty([e("notes"), e("dashboard"), e("browser")]).map((x) => x.name)).toEqual(["Dashboard", "Browser", "Notes"]);
    expect(defaultSelection([e("dashboard"), e("calendar")])).toEqual(["dev.mini.dashboard"]);
  });
  it("preselects the five first-party apps that are not installed yet", () => {
    const all = [e("browser"), e("agent"), e("terminal"), e("editor"), e("notes", { installed: true }), e("calendar"), e("board", { source: "portal:a" })];
    const local = localEntries(all);
    expect(local).toHaveLength(6);
    expect(defaultSelection(local)).toEqual(["dev.mini.browser", "dev.mini.agent", "dev.mini.terminal", "dev.mini.editor"]);
  });
  it("sorts first-party apps in sidebar order", () => {
    expect(sortFirstParty([e("notes"), e("calendar"), e("browser"), e("terminal")]).map((x) => x.name)).toEqual(["Browser", "Terminal", "Notes", "Calendar"]);
  });
  it("counts permissions that need a decision", () => {
    expect(askCount([{ reviewId: "1", app: { id: "a", name: "A", version: "1", publisher: "p" }, scope: { kind: "user" }, capabilities: [{ id: "storage.kv", autoGranted: true }, { id: "host.pty", autoGranted: false }] }])).toBe(1);
  });
  it("finds the account that was just connected", () => {
    const after = [{ id: "a1", portalUrl: "https://x.test" }, { id: "a2", portalUrl: "https://acme.test/" }];
    expect(newAccountId(["a1"], after)).toBe("a2");
    expect(newAccountId(["a1", "a2"], after, "https://ACME.test")).toBe("a2");
    expect(newAccountId([], [])).toBeUndefined();
  });
});

describe("map", () => {
  const tree: ContextsTree = {
    local: [{ id: "local:ws_1", name: "Planning" }, { id: "local:ws_2", name: "Home" }],
    accounts: [{ id: "acct_1", portalUrl: "https://acme.test", user: { id: "u", email: "e", name: "n" }, orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces: [{ id: "ws_eng", name: "Engineering", role: "member", projects: [{ id: "p1", name: "Mini 1.4", role: "member" }] }] }] }],
    active: { workspace: "local:ws_1" },
  };
  it("makes a frame per workspace and marks the active one", () => {
    const f = framesOf(tree);
    expect(f.map((x) => x.name)).toEqual(["Planning", "Home", "Engineering"]);
    expect(f.map((x) => x.active)).toEqual([true, false, false]);
    expect(f[2]!.group).toBe("Acme");
    expect(f[2]!.context).toEqual({ account: "acct_1", org: "org_1", workspace: "ws_eng" });
    expect(f[2]!.projects[0]!.context.project).toBe("p1");
    expect(f[0]!.context).toEqual({ workspace: "local:ws_1" });
  });
  it("turns layouts into view tiles with names and counts", () => {
    const layout: Layout = { mode: "2", panes: [{ id: "a", appId: "dev.mini.browser", viewId: "main", slot: "pane" }, { id: "b", appId: "dev.mini.agent", viewId: "chat", slot: "pane" }], dock: { appId: "dev.mini.terminal", viewId: "main" }, sidebarPanel: null };
    const names = { "dev.mini.browser": { name: "Browser", views: { main: "Browser" } }, "dev.mini.agent": { name: "Agent", views: { chat: "Chat" } } };
    const tiles = tilesOf(layout, names);
    expect(tiles.map((t) => [t.app, t.title, t.slot])).toEqual([["Browser", "", "pane"], ["Agent", "Chat", "pane"], ["Terminal", "", "dock"]]);
    expect(layoutSummary(layout, tiles)).toBe("Two panes: Browser, Agent, plus a dock. Saved with the workspace.");
    expect(layoutSummary(undefined, [])).toMatch(/No layout/);
    expect(layoutSummary({ mode: "1", panes: [] }, [])).toMatch(/Empty/);
    expect(tilesOf(undefined, {})).toEqual([]);
  });
});
