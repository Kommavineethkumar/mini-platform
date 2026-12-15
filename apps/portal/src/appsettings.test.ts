// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { changedEdits, checkInput, columnsInUse, isSetHere, settingsAt, shownValue, sourceWords, summarize, templateName } from "./appsettings";
import type { AppConfig, OrgSetting } from "./types";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { AppSettings } from "./sections/AppSettings";
import { ConfirmHost } from "./kitx";
import { PortalError } from "./host";

const ui = vi.hoisted(() => ({ apps:vi.fn(), config:vi.fn(), put:vi.fn(), org:"org_fixture", account:"fixture", workspaces:[] as {id:string; name:string; projects:{id:string; name:string}[]}[] }));
vi.mock("./portal", async original => ({ ...await original<typeof import("./portal")>(), orgApps:ui.apps, appConfig:ui.config, putAppConfig:ui.put }));
vi.mock("./session", () => ({ useSession:() => ({ account:ui.account, org:{ id:ui.org, name:"Fixture org", workspaces:ui.workspaces }, nav:{ params:{} } }) }));

const def = (p: Partial<OrgSetting> & { key: string }): OrgSetting => ({ type: "string", title: p.key, ...p });
const cfg = (p: Partial<AppConfig> = {}): AppConfig => ({
  appId: "a", name: "A", version: "1", orgId: "o", workspaceId: "w", projectId: null, level: "workspace", schema: [],
  values: { color: "blue", limit: 5 }, sources: { color: "org", limit: "workspace" }, layers: { org: { color: "blue" }, workspace: { limit: 5 }, project: {} },
  can: { org: false, workspace: true, project: null }, ...p,
});

describe("which settings show at a level", () => {
  it("a setting with no levels shows everywhere; others only where allowed", () => {
    const schema = [def({ key: "a" }), def({ key: "b", levels: ["org"] }), def({ key: "c", levels: ["workspace", "project"] })];
    expect(settingsAt(schema, "org").map((d) => d.key)).toEqual(["a", "b"]);
    expect(settingsAt(schema, "workspace").map((d) => d.key)).toEqual(["a", "c"]);
    expect(settingsAt(schema, "project").map((d) => d.key)).toEqual(["a", "c"]);
  });
});

describe("where a value comes from", () => {
  it("says set here, inherited from, or default", () => {
    expect(sourceWords("workspace", "workspace")).toEqual({ text: "Set for this workspace", own: true });
    expect(sourceWords("org", "workspace")).toEqual({ text: "Inherited from the organisation", own: false });
    expect(sourceWords("workspace", "project", "Engineering")).toEqual({ text: "Inherited from the workspace (Engineering)", own: false });
    expect(sourceWords("default", "org").text).toBe("App default");
    expect(sourceWords(undefined, "org").text).toBe("App default");
    expect(sourceWords("org", "org").text).toBe("Set for this organisation");
  });
  it("knows what is set at the level being edited", () => {
    const c = cfg();
    expect(isSetHere(c, "limit")).toBe(true);
    expect(isSetHere(c, "color")).toBe(false);
    expect(shownValue(c, {}, "color")).toBe("blue");
    expect(shownValue(c, { color: "red" }, "color")).toBe("red");
  });
  it("only sends edits that change something", () => {
    const c = cfg();
    expect(changedEdits(c, { color: "blue" })).toEqual({});           // same as inherited, not set here: nothing to store
    expect(changedEdits(c, { color: "red" })).toEqual({ color: "red" });
    expect(changedEdits(c, { limit: 5 })).toEqual({});                 // already stored here with this value
    expect(changedEdits(c, { limit: 6, color: "blue" })).toEqual({ limit: 6 });
  });
});

describe("checking typed input", () => {
  it("numbers", () => {
    const n = def({ key: "n", title: "Limit", type: "integer", min: 1, max: 10 });
    expect(checkInput(n, "4")).toEqual({ ok: true, value: 4 });
    expect(checkInput(n, "")).toMatchObject({ ok: false });
    expect(checkInput(n, "2.5")).toEqual({ ok: false, problem: "Limit needs a whole number." });
    expect(checkInput(n, "0")).toEqual({ ok: false, problem: "Limit must be at least 1." });
    expect(checkInput(n, 11)).toEqual({ ok: false, problem: "Limit must be at most 10." });
    expect(checkInput(def({ key: "x", type: "number" }), "2.5")).toEqual({ ok: true, value: 2.5 });
    expect(checkInput(def({ key: "x", title: "X", type: "number" }), "abc")).toEqual({ ok: false, problem: "X needs a number." });
  });
  it("enums, strings, booleans and JSON", () => {
    const e = def({ key: "e", title: "Mode", type: "enum", options: ["a", "b"] });
    expect(checkInput(e, "a")).toEqual({ ok: true, value: "a" });
    expect(checkInput(e, "z")).toEqual({ ok: false, problem: "Mode must be one of: a, b." });
    expect(checkInput(def({ key: "s", title: "S", maxLength: 3 }), "abcd")).toEqual({ ok: false, problem: "S can be at most 3 characters." });
    expect(checkInput(def({ key: "b", type: "boolean" }), true)).toEqual({ ok: true, value: true });
    const j = def({ key: "j", title: "Rules", type: "json" });
    expect(checkInput(j, '[{"a":1}]')).toEqual({ ok: true, value: [{ a: 1 }] });
    expect(checkInput(j, "[1,")).toEqual({ ok: false, problem: "Rules is not valid JSON." });
    expect(checkInput(j, { a: 1 })).toEqual({ ok: true, value: { a: 1 } });
  });
});

describe("summaries", () => {
  it("reads the Board's structured settings as sentences", () => {
    const d = (key: string) => def({ key, type: "json" });
    expect(summarize(d("columns"), [{ id: "a", name: "To do" }, { id: "b", name: "Done" }])).toBe("2 columns: To do → Done");
    expect(summarize(d("fields"), [{ id: "p", name: "Priority" }])).toBe("1 field: Priority");
    expect(summarize(d("fields"), [])).toBe("No custom fields");
    expect(summarize(d("cardFields"), ["priority"])).toBe("Shown on cards: priority");
    expect(summarize(d("other"), { a: 1 })).toBe('{"a":1}');
    expect(summarize(d("other"), undefined)).toBe("Not set");
    expect(summarize(d("other"), "x".repeat(200)).length).toBeLessThanOrEqual(90);
  });
  it("finds the columns-in-use detail on an error", () => {
    expect(columnsInUse({ detail: { reason: "columns_in_use", boards: [] } })).toEqual({ reason: "columns_in_use", boards: [] });
    expect(columnsInUse({ detail: { reason: "other" } })).toBeNull();
    expect(columnsInUse(null)).toBeNull();
  });
});

describe("template names", () => {
  it("names the shipped templates and leaves custom ids alone", () => {
    expect(templateName("support")).toBe("Support desk");
    expect(templateName("tpl_abc")).toBe("tpl_abc");
  });
});


describe("Portal app settings form", () => {
  const root = document.createElement("div");
  document.body.append(root);
  afterEach(() => { render(null, root); ui.org = "org_fixture"; ui.account = "fixture"; ui.workspaces = []; ui.apps.mockReset(); ui.config.mockReset(); ui.put.mockReset(); });
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
  const field = (rows: number) => root.querySelector<HTMLTextAreaElement>(`textarea[rows="${rows}"]`)!;
  const draw = () => act(() => render(h("div", {}, h(AppSettings, {}), h(ConfirmHost, {})), root));
  async function mount(writable: boolean) {
    const schema = [def({ key:"message", title:"Notice", type:"text" }), def({ key:"rules", title:"Rules", type:"json" })];
    ui.apps.mockResolvedValue([{ appId:"dev.example.app", name:"Example", version:"1", schema, configured:{ org:0, workspaces:0, projects:0 } }]);
    ui.config.mockImplementation(async (orgId: string) => cfg({ appId:"dev.example.app", orgId, workspaceId:null, level:"org", schema, values:{ message:"Before", rules:[] },
      can:{ org:writable, workspace:false, project:null }, layers:{ org:{ message:"Before" }, workspace:{}, project:{} } }));
    await draw();
    await vi.waitFor(() => expect(field(3)?.value).toBe("Before"));
  }

  it.each(["app", "organisation", "workspace"] as const)("refuses app settings returned for a different %s", async mismatch => {
    const appId = "dev.example.app";
    const schema = [def({ key: "message", title: "Notice", type: "text" })];
    const exact = cfg({ appId, orgId: "org_fixture", workspaceId: null, level: "org", schema,
      values: { message: "Correct settings" }, can: { org: true, workspace: false, project: null } });
    const different = { ...exact, values: { message: "Unrelated settings" },
      ...(mismatch === "app" ? { appId: "dev.other.app" }
        : mismatch === "organisation" ? { orgId: "other-org" }
          : { workspaceId: "other-workspace", level: "workspace" as const }) };
    ui.apps.mockResolvedValue([{ appId, name: "Example", version: "1", schema, configured: { org: 0, workspaces: 0, projects: 0 } }]);
    ui.config.mockResolvedValueOnce(different).mockResolvedValueOnce(exact);
    await draw();
    await vi.waitFor(() => expect(root.textContent).toContain("Portal did not return settings for this app and scope."));
    expect(field(3)).toBeNull();
    expect(ui.put).not.toHaveBeenCalled();

    await act(() => button("Try again").click());
    await vi.waitFor(() => expect(field(3)?.value).toBe("Correct settings"));
    expect(ui.put).not.toHaveBeenCalled();
  });

  it("keeps the exact same-turn staged draft until Save or Discard before changing the settings scope", async () => {
    const appId = "dev.example.app";
    const schema = [def({ key: "message", title: "Notice", type: "text" })];
    ui.workspaces = [{ id: "first", name: "First workspace", projects: [] }, { id: "second", name: "Second workspace", projects: [] }];
    ui.apps.mockResolvedValue([{ appId, name: "Example", version: "1", schema, configured: { org: 0, workspaces: 0, projects: 0 } }]);
    ui.config.mockImplementation(async (orgId: string, _appId: string, scope: { workspace?: string }) => cfg({
      appId, orgId, workspaceId: scope.workspace ?? null, level: scope.workspace ? "workspace" : "org", schema,
      values: { message: scope.workspace ?? "Org default" }, can: { org: true, workspace: true, project: null },
    }));
    const edit = (value: string) => { field(3).value = value; field(3).dispatchEvent(new Event("input", { bubbles: true })); };
    await draw();
    await vi.waitFor(() => expect(field(3)?.value).toBe("Org default"));
    await act(() => { edit("Keep this org draft"); button("Workspace").click(); });
    expect(field(3)?.value, "Changing scope must not discard staged settings").toBe("Keep this org draft");
    expect(root.textContent).toContain("Save or discard your changes before switching settings scopes.");
    expect(ui.config.mock.calls).toEqual([["org_fixture", appId, {}]]);

    await act(() => { button("Discard changes").click(); button("Workspace").click(); });
    await vi.waitFor(() => expect(field(3)?.value).toBe("first"));

    const workspace = root.querySelector<HTMLSelectElement>("select")!;
    const chooseSecond = () => { workspace.value = "second"; workspace.dispatchEvent(new Event("change", { bubbles: true })); };
    await act(() => { edit("Keep this workspace draft"); chooseSecond(); });
    expect(field(3)?.value).toBe("Keep this workspace draft");
    expect(workspace.value).toBe("first");
    await act(chooseSecond);
    expect(workspace.value).toBe("first");
    expect(ui.config.mock.calls).toHaveLength(2);

    await act(() => button("Discard changes").click());
    await act(chooseSecond);
    await vi.waitFor(() => expect(field(3)?.value).toBe("second"));
    expect(ui.put).not.toHaveBeenCalled();
    expect(root.textContent).not.toContain("Save or discard your changes before switching settings scopes.");
  });

  it.each(["Discard", "Save"] as const)("P3819 preserves the current app draft until explicit %s", async (resolveDraft) => {
    const original = "dev.example.original", other = "dev.example.other";
    const schema = [def({ key: "message", title: "Notice", type: "text" })];
    ui.apps.mockResolvedValue([[original, "Original app"], [other, "Other app"]].map(([appId, name]) => ({
      appId, name, version: "1", schema, configured: { org: 0, workspaces: 0, projects: 0 },
    })));
    let confirmed = "Confirmed original";
    ui.config.mockImplementation(async (orgId: string, appId: string) => cfg({
      appId, orgId, workspaceId: null, level: "org", schema, values: { message: appId === original ? confirmed : "Confirmed other" },
      can: { org: true, workspace: false, project: null },
    }));
    ui.put.mockImplementation(async (_level, _scope, _app, values) => { confirmed = values.message; });
    const appRow = (name: string) => [...root.querySelectorAll<HTMLButtonElement>('nav[aria-label="Apps with settings"] button')]
      .find(row => row.firstElementChild?.textContent === name)!;
    const warning = "Save or discard your changes before switching apps.";
    await draw();
    await vi.waitFor(() => expect(field(3)?.value).toBe("Confirmed original"));

    await act(() => {
      field(3).value = "Unsent original";
      field(3).dispatchEvent(new Event("input", { bubbles: true }));
      appRow("Other app").click();
    });
    expect(field(3)?.value, "Clicking another app must keep the staged text in the original editor").toBe("Unsent original");
    expect(appRow("Original app").getAttribute("aria-current")).toBe("true");
    expect(root.querySelector('[role="status"]')?.textContent).toBe(warning);
    expect(ui.config.mock.calls).toEqual([["org_fixture", original, {}]]);
    expect(ui.put).not.toHaveBeenCalled();
    await act(() => appRow("Original app").click());
    expect(root.querySelector('[role="status"]')?.textContent).toBe(warning);
    expect(ui.config).toHaveBeenCalledTimes(1);

    if (resolveDraft === "Save") {
      await act(() => button("Save for Fixture org").click());
      await vi.waitFor(() => expect(root.textContent).not.toContain(warning));
      expect(ui.put.mock.calls).toEqual([["org", "org_fixture", original, { message: "Unsent original" }]]);
    } else {
      await act(() => button("Discard changes").click());
      expect(root.textContent).not.toContain(warning);
      expect(ui.put).not.toHaveBeenCalled();
    }
    expect(appRow("Original app").getAttribute("aria-current")).toBe("true");
    expect(ui.config.mock.calls.some(([, appId]) => appId === other)).toBe(false);

    await act(() => appRow("Other app").click());
    await vi.waitFor(() => expect(field(3)?.value).toBe("Confirmed other"));
    expect(appRow("Other app").getAttribute("aria-current")).toBe("true");
    await act(() => appRow("Original app").click());
    await vi.waitFor(() => expect(field(3)?.value).toBe(confirmed));
  });

  it("closes a removed project’s settings without switching to a different project", async () => {
    const appId = "dev.example.app";
    const schema = [def({ key: "message", title: "Notice", type: "text" })];
    const first = { id: "one", name: "First project" }, second = { id: "two", name: "Second project" };
    ui.workspaces = [{ id: "work", name: "Workspace", projects: [first, second] }];
    ui.apps.mockResolvedValue([{ appId, name: "Example", version: "1", schema, configured: { org: 0, workspaces: 0, projects: 0 } }]);
    ui.config.mockImplementation(async (orgId: string, _appId: string, scope: { workspace?: string; project?: string }) => cfg({
      appId, orgId, workspaceId: scope.workspace ?? null, projectId: scope.project ?? null,
      level: scope.project ? "project" : "org", schema, values: { message: scope.project ?? "Org default" },
      can: { org: true, workspace: false, project: true }, layers: { org: {}, workspace: {}, project: { message: scope.project } },
    }));
    await draw();
    await vi.waitFor(() => expect(field(3)?.value).toBe("Org default"));
    await act(() => button("Project").click());
    await vi.waitFor(() => expect(field(3)?.value).toBe("one"));

    ui.workspaces = [{ id: "work", name: "Workspace", projects: [second] }];
    await draw();
    expect(field(3)).toBeNull();
    expect(root.textContent).toContain("That project is no longer available. Choose a project to see its settings.");
    expect(ui.config.mock.calls.some(([, , scope]) => scope.project === "two")).toBe(false);

    const project = [...root.querySelectorAll("select")].find(el => [...el.options].some(o => o.value === "two"));
    if (!project) throw new Error("Missing replacement project picker");
    await act(() => { project.value = "two"; project.dispatchEvent(new Event("change", { bubbles: true })); });
    await vi.waitFor(() => expect(field(3)?.value).toBe("two"));
    expect(ui.put).not.toHaveBeenCalled();
  });

  it("does not reset a setting after its confirmation moves to another organisation", async () => {
    await mount(true);
    ui.put.mockResolvedValue({});
    await act(() => button("Reset to inherited").click());
    await vi.waitFor(() => expect(button("Reset")).toBeTruthy());
    ui.org = "org_other";
    await draw();
    await vi.waitFor(() => expect(ui.config).toHaveBeenCalledWith("org_other", "dev.example.app", {}));
    await act(async () => { button("Reset").click(); });
    expect(ui.put).not.toHaveBeenCalled();
    expect(field(3).value).toBe("Before");
  });

  it.each(["network_error", "not_found"])("keeps a separate staged setting only across temporary read failures after Reset: %s", async code => {
    await mount(true);
    const initial = await ui.config.mock.results[0]!.value as AppConfig;
    const refreshed: AppConfig = { ...initial, values: { ...initial.values, message: "Inherited notice" },
      layers: { ...initial.layers, org: {} } };
    let recover!: (value: AppConfig) => void;
    const delayedRead = new Promise<AppConfig>(resolve => { recover = resolve; });
    ui.config.mockRejectedValueOnce(new PortalError(code, "Settings could not be read.")).mockReturnValueOnce(delayedRead);
    ui.put.mockResolvedValue({});
    try {
      await act(() => button("Advanced: edit as code").click());
      await act(() => { const code = field(10); code.value = '["Retain this rule"]'; code.dispatchEvent(new Event("input", { bubbles: true })); });
      await act(() => button("Use this code").click());
      expect(root.textContent).toContain("Unsaved change");
      await act(() => button("Reset to inherited").click());
      await vi.waitFor(() => expect(button("Reset")).toBeTruthy());
      await act(() => button("Reset").click());
      await vi.waitFor(() => expect(button("Try again")).toBeTruthy());
      expect(field(3)).toBeNull();
      expect(ui.put.mock.calls).toEqual([["org", "org_fixture", "dev.example.app", { message: null }]]);
      await act(() => button("Try again").click());
      await act(async () => { recover(refreshed); await delayedRead; });
      await vi.waitFor(() => expect(field(3)?.value).toBe("Inherited notice"));
      await act(() => button("Advanced: edit as code").click());
      expect(JSON.parse(field(10).value), "the exact remaining draft survives the offline read")
        .toEqual(code === "network_error" ? ["Retain this rule"] : []);
      expect(ui.put).toHaveBeenCalledTimes(1);
    } finally {
      recover(refreshed);
    }
  });

  it("does not refresh another settings view when the old save completes", async () => {
    await mount(true);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    ui.put.mockReturnValue(gate);
    await act(() => { field(3).value = "Only in the old org"; field(3).dispatchEvent(new Event("input", { bubbles:true })); });
    await act(() => button("Save for Fixture org").click());
    expect(ui.put.mock.calls).toEqual([["org", "org_fixture", "dev.example.app", { message:"Only in the old org" }]]);
    ui.org = "org_other";
    await draw();
    await vi.waitFor(() => expect(ui.config).toHaveBeenCalledWith("org_other", "dev.example.app", {}));
    const before = ui.apps.mock.calls.length;
    const reads = ui.config.mock.calls.length;
    await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(ui.apps.mock.calls).toHaveLength(before);
    expect(ui.config.mock.calls).toHaveLength(reads);
    expect(field(3).value).toBe("Before");
    expect(ui.put).toHaveBeenCalledTimes(1);
  });

  it.skipIf(!process.env.MINI_P193_URL)("keeps same-named projects on a disposable Portal separate", async () => {
    const base = new URL(process.env.MINI_P193_URL!);
    expect(base.origin).toBe(`http://127.0.0.1:${base.port}`);
    expect(base.pathname).toBe("/portal/v1");
    const { MINI_P193_ADMIN:admin, MINI_P193_VIEWER:viewer, MINI_P193_ORG:org, MINI_P193_ENG:eng,
      MINI_P193_SUPPORT:support, MINI_P193_PROJECT:project, MINI_P193_OTHER:other } = process.env;
    if (!admin || !viewer || !org || !eng || !support || !project || !other) throw new Error("Missing disposable Portal fixture values");
    const app = "dev.test.sample";
    ui.org = org;
    const projects = [{ id:eng, name:"Engineering", projects:[{ id:project, name:"Mini 1.4" }] },
      { id:support, name:"Support", projects:[{ id:other, name:"Mini 1.4" }] }];
    ui.workspaces = projects;
    const request = async (path: string, method = "GET", body?: unknown, token = ui.account === "fixture" ? admin : viewer) => {
      if (!path.startsWith("/") || path.startsWith("//")) throw new Error("Unexpected fixture route");
      const response = await fetch(base.origin + base.pathname + path, { method, headers:{
        Authorization:`Bearer ${token}`, "Content-Type":"application/json",
      }, signal:AbortSignal.timeout(4000), ...(body === undefined ? {} : { body:JSON.stringify(body) }) });
      const result = await response.json();
      if (!response.ok) throw new Error(`Fixture settings request failed: ${response.status} ${result.error?.code}`);
      return result;
    };
    const configPath = `/orgs/${org}/apps/${app}/config`;
    const config = (ws: string, prj: string, token = admin) =>
      request(`${configPath}?workspace=${ws}&project=${prj}`, "GET", undefined, token);
    ui.apps.mockImplementation(async (id: string) => (await request(`/orgs/${id}/apps`)).apps);
    ui.config.mockImplementation((id: string, appId: string, scope: Record<string, string>) =>
      request(`/orgs/${id}/apps/${appId}/config?${new URLSearchParams(scope)}`));
    let release!: () => void, committed = false;
    const gate = new Promise<void>(resolve => { release = resolve; });
    ui.put.mockImplementation(async (level: string, id: string, appId: string, values: unknown) => {
      expect([level, id, appId]).toEqual(["project", project, app]);
      const result = await request(`/projects/${id}/apps/${appId}/config`, "PUT", { values });
      committed = true;
      await gate;
      return result;
    });
    const workspace = (id: string) => act(() => {
      const dropdown = [...root.querySelectorAll("select")].find(node => [...node.options].some(option => option.value === eng))!;
      dropdown.value = id; dropdown.dispatchEvent(new Event("change", { bubbles:true }));
    });
    try {
      await draw();
      await vi.waitFor(() => expect(field(3)?.value).toBe("Organisation message"));
      await act(() => button("Project").click());
      await vi.waitFor(() => expect(field(3)?.value).toBe("Engineering override"));
      await act(() => button("Reset to inherited").click());
      await vi.waitFor(() => expect(button("Reset")).toBeTruthy());
      await workspace(support);
      await vi.waitFor(() => expect(field(3)?.value).toBe("Support override"));
      await act(() => button("Reset").click());
      expect(ui.put).not.toHaveBeenCalled();
      expect((await config(eng, project)).values.motd).toBe("Engineering override");

      await workspace(eng);
      await vi.waitFor(() => expect(field(3)?.value).toBe("Engineering override"));
      await act(() => { field(3).value = "One confirmed engineering save"; field(3).dispatchEvent(new Event("input", { bubbles:true })); });
      await act(() => { const save = button("Save for Mini 1.4"); save.click(); save.click(); });
      await vi.waitFor(() => expect(committed).toBe(true));
      expect(field(3).disabled).toBe(true);
      expect(ui.put).toHaveBeenCalledTimes(1);
      await workspace(support);
      await vi.waitFor(() => expect(field(3)?.value).toBe("Support override"));
      const reads = ui.config.mock.calls.length;
      await act(async () => { release(); await new Promise(resolve => setTimeout(resolve, 0)); });
      expect(ui.config.mock.calls).toHaveLength(reads);
      expect(field(3).value).toBe("Support override");
      expect((await config(support, other)).values.motd).toBe("Support override");

      ui.account = "viewer";
      ui.workspaces = [projects[0]];
      await act(() => render(null, root));
      await draw();
      await vi.waitFor(() => expect(field(3)?.value).toBe("Organisation message"));
      await act(() => button("Project").click());
      await vi.waitFor(() => expect(field(3)?.value).toBe("One confirmed engineering save"));
      expect(field(3).disabled).toBe(true);
      expect((await config(eng, project, viewer)).can.project).toBe(false);
      expect(ui.put).toHaveBeenCalledTimes(1);
    } finally { release(); }
  }, 12000);

  it("does not let a read-only user type a setting that cannot be saved", async () => {
    await mount(false);
    expect(field(3).disabled).toBe(true);
    expect(button("Advanced: edit as code").disabled).toBe(true);
  });

  it("validates the latest JSON text before staging even before repaint", async () => {
    await mount(true);
    await act(() => button("Advanced: edit as code").click());
    const code = field(10);
    const type = (value: string) => {
      code.value = value;
      code.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(() => type('["previous"]'));
    await act(() => { type('["unfinished"'); button("Use this code").click(); });
    expect(field(10)).toBe(code);
    expect(code.value).toBe('["unfinished"');
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
    expect(root.textContent).not.toContain("Unsaved change");
    await act(() => { type('["current"]'); button("Use this code").click(); });
    expect(field(10)).toBeNull();
    expect(root.textContent).toContain("Unsaved change");
    await act(() => button("Advanced: edit as code").click());
    expect(JSON.parse(field(10).value)).toEqual(["current"]);
    expect(ui.put).not.toHaveBeenCalled();
  });

  it("does not stage a provisional JSON string during composition", async () => {
    await mount(true);
    await act(() => button("Advanced: edit as code").click());
    const code = field(10);
    await act(() => {
      code.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      code.value = '["kana"]';
      code.dispatchEvent(new Event("input", { bubbles: true }));
      button("Use this code").click();
    });
    expect(field(10)).toBe(code);
    expect(root.textContent).not.toContain("Unsaved change");
    await act(() => {
      code.value = '["かな"]';
      code.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      button("Use this code").click();
    });
    expect(field(10)).toBeNull();
    await act(() => button("Advanced: edit as code").click());
    expect(JSON.parse(field(10).value)).toEqual(["かな"]);
    expect(ui.put).not.toHaveBeenCalled();
  });

  it("locks text and open JSON controls while sending one set of app settings", async () => {
    await mount(true);
    await act(() => button("Advanced: edit as code").click());
    await act(() => { field(3).value = "Earlier draft message"; field(3).dispatchEvent(new Event("input", { bubbles:true })); });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    ui.put.mockReturnValue(gate);
    const save = button("Save for Fixture org");
    try {
      await act(() => {
        field(3).value = "Save this exact message";
        field(3).dispatchEvent(new Event("input", { bubbles: true }));
        save.click(); save.click();
      });
      expect(field(3).disabled).toBe(true);
      expect(field(10).disabled).toBe(true);
      expect(button("Use this code").disabled).toBe(true);
      expect(ui.put.mock.calls).toEqual([["org", "org_fixture", "dev.example.app", { message:"Save this exact message" }]]);
    } finally { await act(async () => { release(); await gate; }); }
  });
});
