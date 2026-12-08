// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { changedEdits, checkInput, columnsInUse, isSetHere, settingsAt, shownValue, sourceWords, summarize, templateName } from "./appsettings";
import type { AppConfig, OrgSetting } from "./types";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { AppSettings } from "./sections/AppSettings";
import { ConfirmHost } from "./kitx";

const ui = vi.hoisted(() => ({ apps:vi.fn(), config:vi.fn(), put:vi.fn(), org:"org_fixture" }));
vi.mock("./portal", () => ({ orgApps:ui.apps, appConfig:ui.config, putAppConfig:ui.put }));
vi.mock("./session", () => ({ useSession:() => ({ org:{ id:ui.org, name:"Fixture org", workspaces:[] }, nav:{ params:{} } }) }));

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
  it("reads the Team board's structured settings as sentences", () => {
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
  afterEach(() => { render(null, root); ui.org = "org_fixture"; ui.apps.mockReset(); ui.config.mockReset(); ui.put.mockReset(); });
  const button = (label: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
  const field = (rows: number) => root.querySelector<HTMLTextAreaElement>(`textarea[rows="${rows}"]`)!;
  const draw = () => act(() => render(h("div", {}, h(AppSettings, {}), h(ConfirmHost, {})), root));
  async function mount(writable: boolean) {
    const schema = [def({ key:"message", title:"Notice", type:"text" }), def({ key:"rules", title:"Rules", type:"json" })];
    ui.apps.mockResolvedValue([{ appId:"dev.example.app", name:"Example", version:"1", schema, configured:{ org:0, workspaces:0, projects:0 } }]);
    ui.config.mockResolvedValue(cfg({ appId:"dev.example.app", orgId:"org_fixture", level:"org", schema, values:{ message:"Before", rules:[] },
      can:{ org:writable, workspace:false, project:null }, layers:{ org:{ message:"Before" }, workspace:{}, project:{} } }));
    await draw();
    await vi.waitFor(() => expect(field(3)?.value).toBe("Before"));
  }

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

  it("does not let a read-only user type a setting that cannot be saved", async () => {
    await mount(false);
    expect(field(3).disabled).toBe(true);
    expect(button("Advanced: edit JSON").disabled).toBe(true);
  });

  it("locks text and open JSON controls while sending one set of app settings", async () => {
    await mount(true);
    await act(() => button("Advanced: edit JSON").click());
    await act(() => { field(3).value = "Save this exact message"; field(3).dispatchEvent(new Event("input", { bubbles:true })); });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    ui.put.mockReturnValue(gate);
    const save = button("Save for Fixture org");
    try {
      await act(() => { save.click(); save.click(); });
      expect(field(3).disabled).toBe(true);
      expect(field(10).disabled).toBe(true);
      expect(button("Use this JSON").disabled).toBe(true);
      expect(ui.put.mock.calls).toEqual([["org", "org_fixture", "dev.example.app", { message:"Save this exact message" }]]);
    } finally { await act(async () => { release(); await gate; }); }
  });
});
