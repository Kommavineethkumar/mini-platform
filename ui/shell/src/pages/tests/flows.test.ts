import { describe, expect, it } from "vitest";
import type { CatalogEntry, ContextsTree, Layout } from "@mini/types";
import type { ProviderDiscovery } from "../../api/client";
import {
  WELCOME_PATHS, moveChoice,
  DEFAULT_APPS, DEFAULT_LISTEN, DEFAULT_WORKSPACE, EXPRESS, FLOWS, INVITED, MAX_NAME, NO_MODEL_APPS, ROW_TEXT, askCount, autoConnectName, dashboardId, defaultSelection,
  flowOf, isConnected, listenProblem, localEntries, nameProblem, newAccountId, nextStep, parseProgress, pendingApps, pickAutoConnect, portalCommand, portalUrlOf, prevStep, runtimeLabel,
  settledCount, sortFirstParty, stepInfo, workspacePlan,
} from "../onboarding/logic";
import { framesOf, layoutSummary, pictureOf, slotWord, tilesOf } from "../map/logic";

const e = (id: string, o: Partial<CatalogEntry> = {}): CatalogEntry => ({ packageId: `dev.mini.${id}`, version: "1.0.0", name: id[0]!.toUpperCase() + id.slice(1), publisher: "Mini", description: "", category: "other", scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local", ...o });

describe("onboarding", () => {
  it("walks one flow; the card picked on Welcome says what sits in the middle and the recovery key is no longer a wall", () => {
    expect(nextStep("me", "welcome")).toBe("workspace");
    expect(nextStep("me", "workspace")).toBe("engine");
    expect(nextStep("me", "engine")).toBe("apps");
    expect(nextStep("me", "apps")).toBe("model");
    expect(nextStep("me", "model")).toBe("done");
    expect(nextStep("org", "workspace")).toBe("account");
    expect(nextStep("org", "managed")).toBe("engine");
    expect(nextStep("portal", "workspace")).toBe("portal");
    expect(nextStep("portal", "portal")).toBe("account");
    expect(prevStep("me", "welcome")).toBeUndefined();
    expect(prevStep("org", "account")).toBe("workspace");
    expect(prevStep("portal", "portal")).toBe("workspace");
    expect(prevStep("me", "model")).toBe("apps");
    expect(prevStep("me", "done")).toBe("model");
    expect(stepInfo("me", "apps")).toEqual({ index: 4, total: 5 });
    expect(stepInfo("me", "done")).toEqual({ index: 5, total: 5 });
    expect(FLOWS.portal).toHaveLength(8);
    for (const f of Object.values(FLOWS)) {
      expect(f.slice(0, 2)).toEqual(["welcome", "workspace"]);
      expect(f).not.toContain("recovery");
      expect(f.slice(-3)).toEqual(["engine", "apps", "model"]);
    }
  });
  it("lists what setup picked but the app list does not hold yet", () => {
    const cat = [e("notes"), e("browser"), e("files", { installed: true }), e("engine.chromium"), e("zeta", { source: "portal" as CatalogEntry["source"] })];
    const ids = (wanted?: string[], installed: string[] = [], rows = {}) => pendingApps(cat, wanted, installed, rows).map((p) => `${p.entry.packageId}:${p.state}`);
    // Nothing picked yet: nothing listed.
    expect(ids(undefined)).toEqual([]);
    // Sidebar order, and only local apps that are wanted and not installed.
    expect(ids(["dev.mini.notes", "dev.mini.browser", "dev.mini.files", "dev.mini.zeta"])).toEqual(["dev.mini.browser:queued", "dev.mini.notes:queued"]);
    // Downloading, and downloaded but not in the app list yet, both read as installing; once listed, the row leaves.
    expect(ids(["dev.mini.notes", "dev.mini.browser"], [], { "dev.mini.browser": "installed", "dev.mini.notes": "installing" })).toEqual(["dev.mini.browser:installing", "dev.mini.notes:installing"]);
    expect(ids(["dev.mini.notes", "dev.mini.browser"], ["dev.mini.browser"], { "dev.mini.browser": "installed", "dev.mini.notes": "review" })).toEqual(["dev.mini.notes:queued"]);
    // Failed and skipped apps are not coming.
    expect(ids(["dev.mini.notes", "dev.mini.browser"], [], { "dev.mini.browser": "failed", "dev.mini.notes": "skipped" })).toEqual([]);
  });
  it("Quick start goes from Welcome straight to done, and an invite goes from Welcome to the join", () => {
    expect(EXPRESS).toEqual(["welcome"]);
    expect(flowOf("me", true)).toBe(EXPRESS);
    expect(flowOf("org", true)).toBe(INVITED);
    expect(nextStep("org", "welcome", true)).toBe("account");
    expect(parseProgress({ v: 1, start: "org", step: "engine", express: true })?.step).toBe("welcome");
    expect(nextStep("me", "welcome", true)).toBe("done");
    expect(prevStep("me", "done", true)).toBe("welcome");
    expect(stepInfo("me", "done", true)).toEqual({ index: 1, total: 1 });
    expect(nextStep("portal", "welcome", true)).toBe("workspace");
  });
  it("resumes from stored progress and ignores anything stale", () => {
    expect(parseProgress({ v: 1, start: "org", step: "managed", apps: ["dev.mini.notes", 3] })).toEqual({ v: 1, start: "org", step: "managed", apps: ["dev.mini.notes"] });
    expect(parseProgress({ v: 1, start: "me", step: "account" })?.step).toBe("welcome");
    expect(parseProgress({ v: 1, start: "me", step: "done" })?.step).toBe("done");
    expect(parseProgress({ v: 2, start: "me", step: "apps" })).toBeUndefined();
    expect(parseProgress({ v: 1, start: "team", step: "apps" })).toBeUndefined();
    expect(parseProgress(null)).toBeUndefined();
  });
  it("resumes a run saved by an older build at the first step instead of starting over", () => {
    expect(parseProgress({ v: 1, start: "me", step: "recovery" })?.step).toBe("workspace");
    expect(parseProgress({ v: 1, start: "org", step: "recovery" })?.step).toBe("workspace");
    // Naming the workspace is part of every path now, and a team path saved mid-way resumes where it was.
    expect(parseProgress({ v: 1, start: "portal", step: "workspace" })?.step).toBe("workspace");
    expect(parseProgress({ v: 1, start: "org", step: "account" })?.step).toBe("account");
    // The step that asked again about a team is gone: Welcome asks it.
    expect(parseProgress({ v: 1, start: "org", step: "team" })?.step).toBe("workspace");
    expect(parseProgress({ v: 1, start: "portal", step: "portal" })?.step).toBe("portal");
  });
  it("keeps Quick start and the workspace name across a quit", () => {
    expect(parseProgress({ v: 1, start: "me", step: "done", express: true, name: "Home" })).toEqual({ v: 1, start: "me", step: "done", apps: undefined, express: true, name: "Home" });
    // A stale express flag on another path, or a step that Quick start does not have, is dropped.
    expect(parseProgress({ v: 1, start: "portal", step: "account", express: true })?.express).toBeUndefined();
    expect(parseProgress({ v: 1, start: "org", step: "account", express: true })).toMatchObject({ step: "account", express: true });
    expect(parseProgress({ v: 1, start: "me", step: "apps", express: true })?.step).toBe("welcome");
    expect(parseProgress({ v: 1, start: "me", step: "welcome", name: 42 })?.name).toBeUndefined();
    expect(parseProgress({ v: 1, start: "me", step: "welcome", name: "x".repeat(200) })?.name).toHaveLength(MAX_NAME);
  });
  it("checks the workspace name and decides whether to rename or create", () => {
    expect(DEFAULT_WORKSPACE).toBe("Personal");
    expect(nameProblem("  ")).toMatch(/name/);
    expect(nameProblem("x".repeat(61))).toMatch(/under 60/);
    expect(nameProblem("Personal")).toBeUndefined();
    const local = [{ id: "local:ws_1", name: "Personal" }, { id: "local:ws_2", name: "Home" }];
    expect(workspacePlan("Personal", local, "local:ws_1")).toEqual({ kind: "keep" });
    expect(workspacePlan(" Studio ", local, "local:ws_2")).toEqual({ kind: "rename", id: "local:ws_2" });
    expect(workspacePlan("Studio", local, "acct:ws")).toEqual({ kind: "rename", id: "local:ws_1" });
    expect(workspacePlan("Studio", [])).toEqual({ kind: "create" });
  });
  it("finds the Dashboard and leaves browser engines to their own step", () => {
    expect(dashboardId(["dev.mini.notes", "dev.mini.dashboard"])).toBe("dev.mini.dashboard");
    expect(dashboardId(["dev.mini.notes"])).toBeUndefined();
    expect(localEntries([e("notes"), e("engine.chromium")]).map((x) => x.packageId)).toEqual(["dev.mini.notes"]);
    expect(sortFirstParty([e("notes"), e("dashboard"), e("browser")]).map((x) => x.name)).toEqual(["Dashboard", "Browser", "Notes"]);
    expect(defaultSelection([e("dashboard"), e("calendar")])).toEqual(["dev.mini.dashboard"]);
  });
  it("preselects the whole first-party starter pack that is not installed yet, in sidebar order", () => {
    expect(DEFAULT_APPS).toEqual(["dashboard", "browser", "agent", "notes", "editor", "terminal", "files", "sysmon", "recipes", "teamboard", "vault", "builder", "platform"]);
    const all = [...DEFAULT_APPS].reverse().map((id) => e(id, { installed: id === "notes" })).concat([e("calendar"), e("board", { source: "portal:a" })]);
    const local = localEntries(all);
    expect(local).toHaveLength(14);
    expect(defaultSelection(local)).toEqual(DEFAULT_APPS.filter((x) => x !== "notes").map((x) => `dev.mini.${x}`));
  });
  it("sorts first-party apps in sidebar order", () => {
    expect(sortFirstParty([e("notes"), e("calendar"), e("browser"), e("terminal")]).map((x) => x.name)).toEqual(["Browser", "Notes", "Terminal", "Calendar"]);
  });
  it("counts settled rows", () => {
    expect(settledCount({ a: "waiting", b: "installing", c: "installed", d: "failed", e: "review" })).toBe(3);
    expect(ROW_TEXT.installed).toBe("Ready");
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

describe("onboarding: Welcome's path cards (ONB-02)", () => {
  it("has the three paths, For me first and the only lead card", () => {
    expect(WELCOME_PATHS.map((p) => p.v)).toEqual(["me", "org", "portal"]);
    expect(WELCOME_PATHS.filter((p) => p.lead).map((p) => p.v)).toEqual(["me"]);
    for (const p of WELCOME_PATHS) expect(p.detail.length).toBeGreaterThan(0);
  });

  it("moves the choice with arrows (wrapping), Home and End, and ignores other keys", () => {
    expect(moveChoice("ArrowDown", 0, 3)).toBe(1);
    expect(moveChoice("ArrowRight", 2, 3)).toBe(0);
    expect(moveChoice("ArrowUp", 0, 3)).toBe(2);
    expect(moveChoice("ArrowLeft", 1, 3)).toBe(0);
    expect(moveChoice("Home", 2, 3)).toBe(0);
    expect(moveChoice("End", 0, 3)).toBe(2);
    expect(moveChoice("Enter", 0, 3)).toBeUndefined();
    expect(moveChoice("a", 0, 3)).toBeUndefined();
    expect(moveChoice("ArrowDown", 0, 0)).toBeUndefined();
  });
});

describe("onboarding: zero-config models", () => {
  const rt = (kind: string, o: Partial<ProviderDiscovery["runtimes"][number]> = {}) => ({ kind, label: kind === "ollama" ? "Ollama" : "LM Studio", baseUrl: "http://localhost", reachable: true, models: ["m1"], ...o });
  it("connects nothing when a provider is already set up", () => {
    expect(pickAutoConnect({ runtimes: [rt("ollama")] }, [{ kind: "anthropic" }])).toBeUndefined();
  });
  it("prefers a local runtime with models, then a bare runtime, and never an env key", () => {
    expect(pickAutoConnect({ runtimes: [rt("lmstudio", { models: [] }), rt("ollama")] }, [])).toEqual({ kind: "ollama" });
    expect(pickAutoConnect({ runtimes: [rt("ollama", { reachable: false })] }, [])).toBeUndefined();
    expect(pickAutoConnect({ runtimes: [rt("lmstudio", { models: [] })] }, [])).toEqual({ kind: "lmstudio" });
    expect(pickAutoConnect({ runtimes: [] }, [])).toBeUndefined();
  });
  it("labels what it found in plain words", () => {
    expect(runtimeLabel(rt("ollama", { models: ["a", "b", "c"] }))).toBe("Ollama · 3 models on this computer");
    expect(runtimeLabel(rt("ollama", { models: ["a"] }))).toBe("Ollama · 1 model on this computer");
    expect(runtimeLabel(rt("ollama", { models: [] }))).toMatch(/no models yet/);
    expect(runtimeLabel(rt("ollama", { reachable: false }))).toMatch(/not running/);
    expect(autoConnectName({ runtimes: [rt("ollama")] }, { kind: "ollama" })).toBe("Ollama");
    expect(isConnected("ollama", [{ kind: "ollama" }])).toBe(true);
    expect(NO_MODEL_APPS).toContain("Board");
  });
});

describe("onboarding: 1-click team portal", () => {
  it("checks the listen address", () => {
    expect(DEFAULT_LISTEN).toBe("127.0.0.1:7420");
    expect(listenProblem("127.0.0.1:7420")).toBeUndefined();
    expect(listenProblem("0.0.0.0:80")).toBeUndefined();
    expect(listenProblem("portal.local:7420")).toBeUndefined();
    expect(listenProblem("127.0.0.1")).toMatch(/host:port/);
    expect(listenProblem("127.0.0.1:99999")).toMatch(/host:port/);
    expect(listenProblem("http://x:1")).toMatch(/host:port/);
  });
  it("connects to the host's address, else the listen address on this computer", () => {
    expect(portalUrlOf({ listenUrl: "http://127.0.0.1:7420/" }, "x:1")).toBe("http://127.0.0.1:7420");
    expect(portalUrlOf(undefined, "0.0.0.0:7420")).toBe("http://127.0.0.1:7420");
    expect(portalUrlOf({ listenUrl: null }, " 10.0.0.2:9000 ")).toBe("http://10.0.0.2:9000");
  });
  it("keeps the command for operators hosting elsewhere", () => {
    expect(portalCommand("127.0.0.1:7420", false)).toBe("mini portal --data ~/mini-portal --listen 127.0.0.1:7420");
    expect(portalCommand("", true)).toBe("mini portal --data ~/mini-portal --listen 127.0.0.1:7420 --seed-demo");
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
  it("draws a workspace as it stands on screen: panes in their widths, the dock under the first, the side panel on the left", () => {
    const layout: Layout = { mode: "2", panes: [{ id: "a", appId: "dev.mini.browser", viewId: "main", slot: "pane", size: 3 }, { id: "b", appId: "dev.mini.agent", viewId: "chat", slot: "pane", size: 1 }], dock: { appId: "dev.mini.terminal", viewId: "main" }, sidebarPanel: null };
    const draw = (l: Layout | undefined) => pictureOf(l, tilesOf(l, {})).map((b) => [b.tile.appId.split(".").at(-1), ...[b.x, b.y, b.w, b.h].map((n) => Math.round(n * 100))]);
    expect(draw(layout)).toEqual([["browser", 0, 0, 75, 74], ["agent", 75, 0, 25, 100], ["terminal", 0, 74, 75, 26]]);
    expect(draw({ ...layout, dock: { ...layout.dock!, span: "all" } as Layout["dock"], sidebarPanel: { appId: "dev.mini.notes", viewId: "main" } }))
      .toEqual([["browser", 24, 0, 57, 74], ["agent", 81, 0, 19, 74], ["notes", 0, 0, 24, 100], ["terminal", 24, 74, 76, 26]]);
    expect(draw({ mode: "1", panes: [], dock: null, sidebarPanel: null })).toEqual([]);
    expect(draw(undefined)).toEqual([]);
  });
  it("names this computer and Mini's own pages in plain words, never by an id", () => {
    const tree = { local: [{ id: "w1", name: "Personal" }], accounts: [], active: { workspace: "w1" } } as unknown as Parameters<typeof framesOf>[0];
    expect(framesOf(tree)[0]!.group).toBe("On this computer");
    expect(framesOf(tree, "this computer")[0]!.group).toBe("On this computer");
    const layout: Layout = { mode: "1", panes: [{ id: "a", appId: "core", viewId: "relay", slot: "pane" }], dock: null, sidebarPanel: null };
    expect(tilesOf(layout, {}, (id) => (id === "relay" ? "Use Mini remotely" : id)).map((t) => [t.app, t.title])).toEqual([["Mini", "Use Mini remotely"]]);
    expect(layoutSummary(layout, tilesOf(layout, {}, () => "Map"))).toBe("One pane: Map. Saved with the workspace.");
    expect(["pane", "sidebar-panel"].map(slotWord)).toEqual(["Pane", "Sidebar panel"]);
  });
});
