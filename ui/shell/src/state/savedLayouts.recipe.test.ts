// @vitest-environment happy-dom
// Workspace recipes (state/savedLayouts.ts): saving a workspace's shape with no content, and launching it into a fresh
// workspace behind a confirm gate. The store's workspace actions are stubbed so a launch can be watched end to end.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";

const host = vi.hoisted(() => ({
  created: [] as { id: string; name: string }[],
  layouts: new Map<string, unknown>(),
  switched: [] as string[],
}));
vi.mock("./store", async (importOriginal) => {
  const real = await importOriginal<typeof import("./store")>();
  return {
    ...real,
    refreshContexts: vi.fn(async () => {}),
    switchContext: vi.fn(async (c: { workspace: string }) => { host.switched.push(c.workspace); }),
    writeWorkspaceLayout: vi.fn(async (ws: string, l: unknown) => { host.layouts.set(ws, structuredClone(l)); }),
  };
});
vi.mock("../api/client", async (importOriginal) => {
  const real = await importOriginal<typeof import("../api/client")>();
  return {
    ...real,
    api: new Proxy(real.api, {
      get: (t, k) => k === "createLocalWorkspace"
        ? async (name: string) => { const w = { id: `local:ws_${host.created.length + 1}`, name }; host.created.push(w); return w; }
        : Reflect.get(t, k),
    }),
  };
});

import {
  BROWSER_APP, SAVED_LAYOUTS_KEY, applySavedLayout, captureLayout, launchRecipe, openRecipeLaunch, parseSavedLayouts, planRecipe, recipeLaunchId, saveCurrentLayout,
  savedLayouts, type BundleEnv, type RecipePlan,
} from "./savedLayouts";
import { apps, layout, toasts, winW } from "./store";

const v = (id: string, appId: string, slot: ViewItem["slot"] = "pane", extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId, viewId: "main", slot, ...extra });
const app = (id: string, name: string, slots = ["pane", "dock", "sidebar-panel"]) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", title: name, slots }] } }) as never;

// A review workspace full of content: a PR open in the Browser, a file in the Editor, a terminal with history and a
// command, an agent conversation, and a token in the side panel.
const SECRETS = ["https://github.com/acme/app/pull/41", "/Users/me/src/app/main.rs", "cargo test --all", "ghp_abcdef0123456789", "conv_7f3e", "sess_99", "history"];
const reviewing = (): ShellLayout => ({
  mode: 2, dockSpan: "all",
  items: [
    v("b", BROWSER_APP, "pane", { size: 2, params: { url: SECRETS[0], tabId: "t1" } }),
    v("e", "dev.mini.editor", "pane", { size: 1, params: { path: SECRETS[1], draft: { text: "x" } } }),
    v("t", "dev.mini.terminal", "dock", { size: 240, params: { sessionId: SECRETS[5], command: SECRETS[2], history: [SECRETS[6]] } }),
    v("a", "dev.mini.agent", "sidebar-panel", { params: { conversationId: SECRETS[4], token: SECRETS[3] } }),
  ],
});
const installed = () => [app(BROWSER_APP, "Browser"), app("dev.mini.editor", "Editor"), app("dev.mini.terminal", "Terminal"), app("dev.mini.agent", "Agent")];
const envFor = (ids: string[]): BundleEnv => ({ maxCols: 3, canDock: () => true, available: (a) => ids.includes(a), reuse: () => undefined, makeId: (() => { let n = 0; return () => `n${++n}`; })() });
const leaks = (x: unknown) => { const s = JSON.stringify(x); return SECRETS.filter((k) => s.includes(k)); };

describe("saving a recipe", () => {
  it("keeps the shape and the apps, and no URL, path, command, conversation or secret survives a round-trip", () => {
    const r = captureLayout(reviewing(), 3, { id: "R1", name: "PR review", kind: "recipe", pinned: false, now: 1 });
    expect(r).toMatchObject({
      kind: "recipe", mode: 2, weights: [1.333, 0.667], dock: { size: 240, span: "all", appId: "dev.mini.terminal", viewId: "main" },
      panes: [{ col: 0, appId: BROWSER_APP, viewId: "main" }, { col: 1, appId: "dev.mini.editor", viewId: "main" }],
      sidePanel: { appId: "dev.mini.agent", viewId: "main" },
    });
    expect(leaks(r)).toEqual([]);
    expect(JSON.stringify(r)).not.toMatch(/params|https?:|\/Users\//);
    const back = parseSavedLayouts(JSON.parse(JSON.stringify([r])));
    expect(back).toEqual([r]);
  });

  it("drops params and URL- or path-like ids from a stored recipe that was tampered with", () => {
    const tampered = {
      id: "R2", name: "x", kind: "recipe", pinned: false, mode: 2, weights: [1, 1], createdAt: 1, updatedAt: 1,
      panes: [{ col: 0, appId: BROWSER_APP, viewId: "main", params: { url: SECRETS[0] } }, { col: 1, appId: SECRETS[1], viewId: "main" }],
      dock: { size: 200, span: "first", appId: "dev.mini.terminal", viewId: "main", params: { command: SECRETS[2] } },
      sidePanel: { appId: "dev.mini.agent", viewId: "https://evil.example/x", params: { token: SECRETS[3] } },
    };
    const [r] = parseSavedLayouts([tampered]);
    expect(r.kind).toBe("recipe");
    expect(r.panes).toEqual([{ col: 0, appId: BROWSER_APP, viewId: "main" }]);
    expect(r.sidePanel).toBeUndefined();
    expect(leaks(r)).toEqual([]);
  });

  it("saves from the store with no content in localStorage", () => {
    localStorage.clear();
    apps.value = installed(); winW.value = 1400;
    layout.value = reviewing();
    const r = saveCurrentLayout({ name: "PR review", recipe: true });
    expect(r.kind).toBe("recipe");
    expect(leaks(localStorage.getItem(SAVED_LAYOUTS_KEY))).toEqual([]);
    layout.value = { mode: 1, items: [] }; savedLayouts.value = []; localStorage.clear(); apps.value = [];
  });
});

describe("planning a recipe launch", () => {
  const recipe = () => captureLayout(reviewing(), 3, { id: "R1", name: "PR review", kind: "recipe", pinned: false, now: 1 });
  const all = [BROWSER_APP, "dev.mini.editor", "dev.mini.terminal", "dev.mini.agent"];

  it("builds a fresh layout whose only content is the address the person typed", () => {
    const p = planRecipe(recipe(), { workspace: " PR 42 ", url: "https://github.com/acme/app/pull/42", command: "gh pr checkout 42" }, envFor(all));
    expect(p.problems).toEqual([]);
    expect(p).toMatchObject({ workspace: "PR 42", url: "https://github.com/acme/app/pull/42", command: "gh pr checkout 42", skipped: [] });
    expect(p.apps).toEqual(all);
    const withParams = p.layout.items.filter((i) => i.params !== undefined);
    expect(withParams).toEqual([expect.objectContaining({ appId: BROWSER_APP, params: { url: "https://github.com/acme/app/pull/42" } })]);
    expect(leaks(p)).toEqual([]);
  });

  it("leaves out an app that is not installed, and says so", () => {
    const p = planRecipe(recipe(), { workspace: "PR 42" }, envFor([BROWSER_APP, "dev.mini.terminal", "dev.mini.agent"]));
    expect(p.problems).toEqual([]);
    expect(p.skipped).toEqual(["dev.mini.editor"]);
    expect(p.apps).not.toContain("dev.mini.editor");
  });

  it("refuses with a clear message instead of failing: no apps, no Browser for an address, bad input", () => {
    expect(planRecipe(recipe(), { workspace: "x" }, envFor([])).problems).toEqual(["None of the apps in “PR review” are installed here."]);
    expect(planRecipe(recipe(), { workspace: "x", url: "https://a.example" }, envFor(["dev.mini.editor"])).problems).toEqual(["The Browser is not installed here, so the address cannot open."]);
    const bad = planRecipe(recipe(), { workspace: "  ", url: "file:///etc/passwd", command: "a\nrm -rf ~" }, envFor(all));
    expect(bad.problems).toHaveLength(3);
    expect(bad.url).toBeNull(); expect(bad.command).toBeNull();
    expect(planRecipe(recipe(), { workspace: "x", url: "https://me:pw@a.example" }, envFor(all)).problems[0]).toMatch(/no user name or password/);
  });
});

describe("launching a recipe", () => {
  let id = "";
  const before = (): ShellLayout => ({ mode: 1, items: [v("keep", "dev.mini.editor", "pane", { params: { path: "/Users/me/notes.md" } })] });
  beforeEach(() => {
    localStorage.clear(); toasts.value = []; host.created = []; host.layouts.clear(); host.switched = [];
    winW.value = 1400; apps.value = installed();
    layout.value = reviewing();
    id = saveCurrentLayout({ name: "PR review", recipe: true }).id;
    layout.value = before();
  });
  afterEach(() => { layout.value = { mode: 1, items: [] }; apps.value = []; savedLayouts.value = []; localStorage.clear(); recipeLaunchId.value = null; });

  it("creates nothing until the person confirms, and nothing when they cancel", async () => {
    const confirm = vi.fn(async (_: RecipePlan) => false);
    const r = await launchRecipe(id, { workspace: "PR 42", command: "gh pr checkout 42" }, confirm);
    expect(confirm).toHaveBeenCalledOnce();
    expect(confirm.mock.calls[0][0]).toMatchObject({ workspace: "PR 42", command: "gh pr checkout 42" });
    expect(r.ok).toBe(false);
    expect(host.created).toEqual([]); expect(host.layouts.size).toBe(0); expect(host.switched).toEqual([]);
  });

  it("launches into a fresh workspace and leaves the open one untouched", async () => {
    const was = structuredClone(layout.value);
    const r = await launchRecipe(id, { workspace: "PR 42", url: "https://github.com/acme/app/pull/42" }, async () => true);
    expect(r).toMatchObject({ ok: true, workspace: "local:ws_1" });
    expect(host.created).toEqual([{ id: "local:ws_1", name: "PR 42" }]);
    expect(host.switched).toEqual(["local:ws_1"]);
    const fresh = host.layouts.get("local:ws_1") as ShellLayout;
    expect(fresh.items.map((i) => i.appId)).toEqual([BROWSER_APP, "dev.mini.editor", "dev.mini.terminal", "dev.mini.agent"]);
    expect(fresh.items.some((i) => i.id === "keep")).toBe(false);
    expect(leaks(fresh)).toEqual([]);
    expect(layout.value).toEqual(was); // the workspace on screen was never written
    expect([...host.layouts.keys()]).toEqual(["local:ws_1"]);
  });

  it("launches without an uninstalled app and says which, rather than crashing", async () => {
    apps.value = installed().filter((a) => (a as { id: string }).id !== "dev.mini.terminal");
    const r = await launchRecipe(id, { workspace: "PR 43" }, async () => true);
    expect(r.ok).toBe(true);
    expect(r.plan.skipped).toEqual(["dev.mini.terminal"]);
    expect(toasts.value.at(-1)?.text).toMatch(/One app was not installed and left out/);
  });

  it("refuses an unknown id, a non-recipe or an unlaunchable recipe without asking", async () => {
    const confirm = vi.fn(async () => true);
    expect((await launchRecipe("nope", { workspace: "x" }, confirm)).plan.problems).toEqual(["That recipe no longer exists."]);
    layout.value = reviewing();
    const bundle = saveCurrentLayout({ name: "Bundle" });
    expect((await launchRecipe(bundle.id, { workspace: "x" }, confirm)).plan.problems[0]).toMatch(/not a recipe/);
    apps.value = [];
    const r = await launchRecipe(id, { workspace: "x" }, confirm);
    expect(r.ok).toBe(false);
    expect(toasts.value.at(-1)?.text).toBe("None of the apps in “PR review” are installed here.");
    expect(confirm).not.toHaveBeenCalled();
    expect(host.created).toEqual([]);
  });

  it("opening a recipe from the menu or palette shows its launch dialog instead of applying it here", () => {
    const was = structuredClone(layout.value);
    expect(applySavedLayout(id)).toBe(true);
    expect(recipeLaunchId.value).toBe(id);
    expect(layout.value).toEqual(was);
    expect(openRecipeLaunch("nope")).toBe(false);
  });
});
