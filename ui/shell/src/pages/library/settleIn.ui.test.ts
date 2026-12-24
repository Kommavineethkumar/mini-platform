// @vitest-environment happy-dom
// "Make it part of your day": what is offered for an app, that each press has its effect and the second takes it back, and what a
// host that refuses leaves behind.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type ShellApp } from "../../api/client";
import { launcherSettings } from "../../state/launcherSettings";
import { launcher, launcherApps, pinnedNow } from "../../state/launcher";
import { apps, contexts } from "../../state/store";
import { DASHBOARD_APP, sidebarWidgets } from "../../state/widgets";
import { ReadyDialog } from "./InstallFlow";
import { SettleDialog, SettleIn } from "./SettleIn";
import { addWords, settleRows, widgetOf, workWords, type SettleFacts } from "./settleInModel";

const ID = "com.acme.follow-abc123";
const manifest = {
  id: ID, name: "Follow-ups", version: "1.0.1", capabilities: [], entry: { ui: "ui/index.html" }, views: [{ id: "main", title: "Follow-ups", slots: ["pane"] }],
  actions: [
    { id: `${ID}.widget.v1`, title: "Follow-ups widget", sideEffect: "none", handler: "worker" },
    { id: `${ID}.reminders.v1`, title: "Send Follow-ups reminders", sideEffect: "local", handler: "worker" },
    { id: `${ID}.launcher.records.v1`, title: "Find", sideEffect: "none", handler: "worker" },
    { id: `${ID}.tasks.add.v1`, title: "Add", sideEffect: "local", handler: "worker" },
  ],
  widgets: [{ id: "summary", title: "Follow-ups", action: `${ID}.widget.v1`, sizes: ["s"], defaultSize: "s", placements: ["dashboard", "sidebar"], preview: { kind: "metric", value: "12" } }],
  launcher: {
    commands: [{ id: "search-tasks", title: "Search tasks", mode: "screen", action: `${ID}.launcher.records.v1` }, { id: "add-tasks", title: "Add a task", mode: "run", action: `${ID}.tasks.add.v1` }],
    search: { action: `${ID}.launcher.records.v1`, title: "Follow-ups" },
  },
};
const app = (m: object = {}, o: object = {}) => ({ id: ID, version: "1.0.1", enabled: true, source: "file", firstParty: false, scope: { kind: "user" }, manifest: { ...manifest, ...m }, ...o }) as unknown as ShellApp;
const board = { id: DASHBOARD_APP, enabled: true, firstParty: true, scope: { kind: "user" }, manifest: { name: "Dashboard", entry: { ui: "index.html" }, capabilities: [], actions: [], views: [{ id: "main", slots: ["pane"] }] } } as unknown as ShellApp;
const trigger = (action: string, type: string, describe: string) => ({ action: `${ID}.${action}.v1`, type, describe });
const running = (o: object = {}) => ({ appId: ID, name: "Follow-ups", state: "off", enabled: false, blocked: false, appOff: false, triggers: [trigger("reminders", "startup", "When Mini starts"), trigger("reminders", "interval", "Every 5 minutes")], ...o }) as never;

describe("what is offered", () => {
  const facts = (o: Partial<SettleFacts> = {}): SettleFacts => ({ app: app(), running: running(), widgetTo: "dashboard", searched: false, inSidebar: false, ...o });
  const kinds = (o: Partial<SettleFacts> = {}) => settleRows(facts(o)).map((r) => r.kind);
  it("is at most four rows, the most useful first", () => { expect(kinds()).toEqual(["work", "widget", "search", "pin"]); });
  it.each([
    ["work that is on", { running: running({ enabled: true, state: "enabled" }) }, "work"],
    ["work an organisation refuses", { running: running({ blocked: true }) }, "work"],
    ["work Mini could not be asked about", { running: undefined }, "work"],
    ["a widget that is there, or has nowhere to go", { widgetTo: undefined }, "widget"],
    ["search that looks there already, or was told not to", { searched: true }, "search"],
    ["an app without records to find", { app: app({ launcher: undefined }) }, "search"],
    ["an app that is in the sidebar", { inSidebar: true }, "pin"],
    ["an app with nothing to open", { app: app({ views: [] }) }, "pin"],
  ])("leaves out %s", (_, o, gone) => { expect(kinds(o as Partial<SettleFacts>)).not.toContain(gone); });
  it("offers after an update only what is new in it", () => {
    expect(kinds({ had: manifest as never })).toEqual([]);
    expect(kinds({ had: { ...manifest, widgets: [] } as never })).toEqual(["widget"]);
    expect(kinds({ had: { ...manifest, actions: manifest.actions.filter((a) => !a.id.includes("reminders")) } as never })).toEqual(["work"]);
    expect(kinds({ had: { ...manifest, launcher: undefined } as never })).toEqual(["search"]);
  });
  it("says what runs and when", () => {
    expect(workWords(manifest as never, running())).toEqual({ title: "Send me its reminders", sub: "Mini looks every 5 minutes, also while it is closed." });
    const actions = [{ id: `${ID}.job-digest.v1`, title: "Write the morning digest" }, { id: `${ID}.job-b.v1`, title: "Check prices" }, { id: `${ID}.job-c.v1`, title: "Tidy up" }] as never;
    const jobs = [trigger("job-digest", "startup", "When Mini starts"), trigger("job-digest", "schedule", "Daily at 08:30"), trigger("job-b", "schedule", "Cron 1 2 3 4 5"), trigger("job-c", "startup", "When Mini starts")] as never;
    expect(workWords({ actions }, { triggers: jobs })).toEqual({ title: "Let it work by itself", sub: "Write the morning digest, daily at 08:30. Check prices, on its own schedule. And 1 more. Also while it is closed." });
    expect(workWords({ actions }, { triggers: [...(jobs as unknown[]), trigger("reminders", "interval", "Every 5 minutes")] as never }).title).toBe("Let it remind me and work by itself");
  });
  it("names the command that adds something, never a search or a hidden one", () => {
    expect(addWords(manifest)).toEqual(["Add a task"]);
    expect(addWords({ ...manifest, launcher: { commands: [manifest.launcher.commands[0]] } })).toEqual([]);
    expect(addWords({})).toEqual([]);
  });
  it("skips a widget that must be set up first", () => {
    expect(widgetOf(manifest as never)?.id).toBe("summary");
    expect(widgetOf({ ...manifest, actions: [{ ...manifest.actions[0], input: { required: ["city"] } }] } as never)).toBeUndefined();
  });
});

describe("the step", () => {
  let root: HTMLElement;
  const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const row = (kind: string) => document.querySelector<HTMLElement>(`[data-settle="${kind}"]`);
  const sw = (kind: string) => row(kind)!.querySelector<HTMLButtonElement>('[role="switch"]')!;
  const press = async (kind: string) => { await act(async () => { sw(kind).click(); }); await flush(); };
  const isOn = (kind: string) => sw(kind).getAttribute("aria-checked") === "true";
  const show = async (o: { had?: object; dialog?: boolean } = {}) => {
    act(() => render(o.dialog ? h(SettleDialog, { appId: ID, onClose: () => {} }) : h(SettleIn, { appId: ID, had: o.had as never }), root));
    await flush();
  };
  let invoke: ReturnType<typeof vi.fn>;
  let settings: Record<string, unknown>;
  beforeEach(() => {
    root = document.createElement("div"); document.body.appendChild(root);
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
    contexts.value = null; apps.value = [app(), board]; sidebarWidgets.value = [];
    launcherSettings.value = { ...launcherSettings.peek(), shown: [], hidden: [] };
    settings = {};
    vi.spyOn(api, "running").mockResolvedValue({ items: [running()] } as never);
    vi.spyOn(api, "widgetRead").mockResolvedValue({ data: { kind: "metric", value: "3", label: "due" } } as never);
    vi.spyOn(api, "coreSettings").mockImplementation(async () => settings as never);
    vi.spyOn(api, "saveCoreSettings").mockImplementation(async (s) => { settings = { ...settings, ...s }; return settings as never; });
    invoke = vi.fn(async ({ action }: { action: string }) => ({ status: "ok", output: action.endsWith("tile.add.v1") ? { id: "t_1" } : { widgets: [] } }));
    vi.spyOn(api, "invoke").mockImplementation(invoke as never);
  });
  afterEach(() => { act(() => render(null, root)); root.remove(); apps.value = []; sidebarWidgets.value = []; vi.restoreAllMocks(); });

  it("changes nothing before a press", async () => {
    const act1 = vi.spyOn(api, "runningAct");
    await show();
    expect(document.querySelectorAll("[data-settle]")).toHaveLength(document.querySelectorAll('[role="switch"][aria-checked="false"]').length);
    expect(act1).not.toHaveBeenCalled();
    expect(api.saveCoreSettings).not.toHaveBeenCalled();
    expect(invoke.mock.calls.every(([c]) => c.action === "dashboard.widgets.list.v1")).toBe(true);
    expect(root.textContent).toContain("Add a task");
  });
  it("turns its reminders on, and off again", async () => {
    const turn = vi.spyOn(api, "runningAct").mockResolvedValue({} as never);
    await show();
    await press("work");
    expect(turn).toHaveBeenLastCalledWith(ID, "enable");
    expect(isOn("work")).toBe(true);
    expect(row("work")!.textContent).toContain("Settings › Background tasks");
    await press("work");
    expect(turn).toHaveBeenLastCalledWith(ID, "disable");
    expect(isOn("work")).toBe(false);
  });
  it("puts its widget on the Dashboard with a picture of it, and takes that very one off again", async () => {
    await show();
    expect(row("widget")!.querySelector('[role="img"]')?.textContent).toContain("3");
    await press("widget");
    expect(invoke).toHaveBeenLastCalledWith({ action: "dashboard.tile.add.v1", input: { kind: "widget", app: ID, widget: "summary", size: "s" } });
    expect(isOn("widget")).toBe(true);
    await press("widget");
    expect(invoke).toHaveBeenLastCalledWith({ action: "dashboard.tile.remove.v1", input: { ids: ["t_1"] } });
    expect(isOn("widget")).toBe(false);
  });
  it("offers the sidebar for its widget when there is no Dashboard, and nothing when it is on it", async () => {
    apps.value = [app()];
    await show();
    await press("widget");
    expect(sidebarWidgets.value.map((w) => w.app)).toEqual([ID]);
    await press("widget");
    expect(sidebarWidgets.value).toEqual([]);
    act(() => render(null, root));
    apps.value = [app(), board];
    invoke.mockResolvedValue({ status: "ok", output: { widgets: [{ id: "x", source: `${ID} widget summary` }] } });
    await show();
    expect(row("widget")).toBeNull();
  });
  it("lets search look in it, and forgets that again", async () => {
    await show();
    await press("search");
    expect((settings.launcher as { shown: string[] }).shown).toEqual([`launch:${ID}/*`]);
    await press("search");
    expect((settings.launcher as { shown: string[] }).shown).toEqual([]);
  });
  it("puts it in the sidebar, and puts the pins back as they were", async () => {
    launcher.replacePinned([DASHBOARD_APP]);
    expect(launcherApps.value.map((a) => a.id)).toContain(ID);
    await show();
    await press("pin");
    expect(pinnedNow.value).toEqual([DASHBOARD_APP, ID]);
    expect(isOn("pin")).toBe(true);
    await press("pin");
    expect(pinnedNow.value).toEqual([DASHBOARD_APP]);
  });
  it.each(["work", "widget", "search"])("stays off and says why when Mini refuses %s", async (kind) => {
    vi.spyOn(api, "runningAct").mockRejectedValue(new Error("Your organization does not allow it."));
    await show();
    invoke.mockResolvedValue({ status: "denied", error: { message: "Not allowed here." } });
    vi.mocked(api.coreSettings).mockRejectedValue(new Error("offline"));
    await press(kind);
    expect(isOn(kind)).toBe(false);
    expect(row(kind)!.querySelector('[role="alert"], .mini-error, .err')?.textContent ?? row(kind)!.textContent).toMatch(/does not allow|Not allowed|could not/);
  });
  it("stands in the window that ends adding an app from a teammate or a file, once, with one main button", async () => {
    act(() => render(h(ReadyDialog, { app: app() as never, settle: true, reach: [], name: "Follow-ups", tree: undefined, onDone: () => {} }), root));
    await flush();
    expect(document.querySelectorAll('[data-testid="settle-in"]')).toHaveLength(1);
    expect(document.querySelector('[data-testid="background-off"], [data-testid="install-added"]')).toBeNull();
    expect([...document.querySelectorAll(".btn.primary")].map((b) => b.textContent)).toEqual(["Open Follow-ups"]);
  });
  it("offers nothing for one of Mini's own apps, or for an update with nothing new", async () => {
    apps.value = [app({}, { firstParty: true }), board];
    await show();
    expect(root.textContent).toBe("");
    act(() => render(null, root));
    apps.value = [app(), board];
    await show({ had: manifest });
    expect(root.textContent).toBe("");
  });
  it("asked for later, says so when all of it is in use", async () => {
    apps.value = [app({ widgets: [], launcher: undefined, views: [] }), board];
    vi.mocked(api.running).mockResolvedValue({ items: [] } as never);
    await show({ dialog: true });
    expect(document.body.textContent).toContain("Everything it offers is on already.");
    expect(document.body.textContent).toContain("Make Follow-ups part of your day");
  });
});
