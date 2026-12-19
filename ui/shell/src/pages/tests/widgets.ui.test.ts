// @vitest-environment happy-dom
// The Widget Gallery and the sidebar widget block, rendered (AK8, AK19): the gallery lists the widgets of three installed apps and of
// one Library app that is not installed, with previews and without calling any action; a widget is added to the sidebar and to the
// Dashboard; one that lists no sidebar placement cannot be added there; an uninstalled app's widget asks to install first; the
// sidebar block shows the stale, paused and app-off states and draws no iframe.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "../../frame/AppFrame";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { CatalogEntry, Context, InstalledApp, WidgetInfo, WidgetState } from "@mini/types";
import { api, bootstrap, HostError } from "../../api/client";
import { apps, contexts, eventTaps, handleEvent, layout } from "../../state/store";
import { orgAudience, presenting, widgetsWhenLocked } from "../../state/audience";
import { protection } from "../../state/lock";
import { moveInSidebar, readWidget, resumeWidget, sidebarWidgets, UNOBSERVED_WIDGETS_MAX, unwatchWidgets, watchWidgets, widgetNow, widgetStates, wireWidgets } from "../../state/widgets";
import { must } from "../../testSupport";
import { instanceKey } from "../../state/widgetsModel";
import { SidebarWidgets, runWidgetButton } from "../../frame/sidebar/Widgets";
import { usageInfo, widgetTaps } from "../../state/usage";
import { WidgetsPage } from "../widgets";

const metric = (value: string, caption: string) => ({ kind: "metric", value, caption });
const def = (id: string, title: string, o: Record<string, unknown> = {}) => ({ id, title, action: `${id}.read`, sizes: ["s", "m"], defaultSize: "s", refreshSec: 60, ...o });
const app = (id: string, name: string, widgets: unknown[], enabled = true): InstalledApp => ({
  id, version: "1.0.0", enabled, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id, name, version: "1.0.0", entry: { worker: "w.js" }, views: [{ id: "main", title: name, slots: ["full-page"] }], capabilities: [], widgets,
    actions: widgets.map((w) => ({ id: (w as { action: string }).action, title: "x", sideEffect: "none", handler: "worker" })) },
}) as unknown as InstalledApp;
const info = (a: InstalledApp, w: Record<string, any>, preview: unknown): WidgetInfo => ({
  key: `${a.id}/${w.id}`, appId: a.id, appName: a.manifest.name, icon: "", description: w.description ?? "", id: w.id, title: w.title, action: w.action,
  sizes: w.sizes, defaultSize: w.defaultSize, refreshSec: 60, input: undefined, placements: w.placements ?? ["dashboard"], preview,
}) as unknown as WidgetInfo;

const NOTES = app("dev.test.notes", "Notes", [def("recent", "Recent notes", { placements: ["sidebar", "dashboard"], preview: metric("12", "notes this week") })]);
const SYS = app("dev.test.sysmon", "System monitor", [def("cpu", "Memory use", { placements: ["sidebar", "dashboard"], preview: metric("38%", "of memory") })]);
const BOARD = app("dev.test.board", "Team board", [def("due", "Due soon", { placements: ["dashboard"], preview: metric("4", "tasks due") })]);
const CATALOG: CatalogEntry = {
  packageId: "dev.test.weather", version: "1.0.0", name: "Weather", publisher: "Mini", description: "Forecast", category: "utilities", scopeKind: "public", availability: "available",
  installed: false, updateAvailable: false, source: "local",
  widgets: [{ id: "now", title: "Weather now", description: "The temperature outside.", sizes: ["s"], defaultSize: "s", placements: ["sidebar", "dashboard"], preview: metric("18", "degrees and clear") }],
} as CatalogEntry;
const listed = () => [NOTES, SYS, BOARD].map((a) => info(a, must(a.manifest.widgets)[0] as never, (must(a.manifest.widgets)[0] as { preview: unknown }).preview));

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});

let root: HTMLDivElement;
let invoke: ReturnType<typeof vi.fn>;
let read: ReturnType<typeof vi.fn>;
let save: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [NOTES, SYS, BOARD];
  sidebarWidgets.value = []; widgetStates.value = {};
  invoke = vi.fn(async () => ({ status: "ok", output: { queued: true }, invocation: "i1" }));
  read = vi.fn(async () => { throw new Error("no read expected"); });
  save = vi.fn(async () => ({}));
  vi.spyOn(api, "widgets").mockResolvedValue(listed());
  vi.spyOn(api, "catalog").mockResolvedValue([CATALOG]);
  vi.spyOn(api, "invoke").mockImplementation(invoke as never);
  vi.spyOn(api, "widgetRead").mockImplementation(read as never);
  vi.spyOn(api, "saveCoreSettings").mockImplementation(save as never);
  vi.spyOn(api, "contexts").mockResolvedValue({ local: [{ id: "w", name: "W" }], accounts: [], active: { workspace: "w" } } as never);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); apps.value = []; });
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const props = () => ({ params: {}, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }) as never;
const card = (key: string) => root.querySelector<HTMLElement>(`[data-widget="${key}"]`)!;
const button = (el: Element, label: string) => Array.from(el.querySelectorAll("button")).find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;

describe("widget resource retention", () => {
  const ref = (n: number) => ({ app: NOTES.id, widget: "recent", input: { n } });
  const state = (n: number, value = `${n}`): WidgetState => ({ key: instanceKey(NOTES.id, "recent", { n }), appId: NOTES.id, widget: "recent", status: "ok", data: { kind: "metric", value }, updatedAt: 1, refreshSec: 30, effectiveRefreshSec: 30, throttled: false, visible: true });
  beforeEach(() => {
    vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 1 });
    read.mockImplementation(async (_app, _widget, input) => state(input.n));
    wireWidgets();
  });
  afterEach(async () => { await unwatchWidgets("resource-a"); await unwatchWidgets("resource-b"); });

  it("retains every active consumer above the cache limit and refreshes a shared instance only once per event", async () => {
    const refs = Array.from({ length: 40 }, (_, n) => ref(n));
    await watchWidgets("resource-a", refs);
    expect(Object.keys(widgetStates.value)).toHaveLength(40);
    await watchWidgets("resource-b", [ref(0)]);
    read.mockClear();
    for (const tap of eventTaps) tap({ type: "widget.changed", at: 1, appId: NOTES.id, widget: "recent", key: "changed" });
    await settle();
    expect(read).toHaveBeenCalledTimes(40);
    await unwatchWidgets("resource-a");
    for (let n = 40; n < 100; n++) await readWidget(ref(n));
    expect(widgetStates.value[instanceKey(NOTES.id, "recent", { n: 0 })]).toEqual(state(0));
    expect(Object.keys(widgetStates.value)).toHaveLength(UNOBSERVED_WIDGETS_MAX + 1);
    read.mockClear();
    for (const tap of eventTaps) tap({ type: "widget.changed", at: 1, appId: NOTES.id, widget: "recent", key: "changed" });
    await settle();
    expect(read).toHaveBeenCalledExactlyOnceWith(NOTES.id, "recent", { n: 0 }, false);
  });

  it("keeps an in-flight instance through eviction pressure and prunes after it settles", async () => {
    await readWidget(ref(0));
    let finish!: (s: WidgetState) => void;
    read.mockImplementationOnce(() => new Promise<WidgetState>((resolve) => { finish = resolve; }));
    const pending = readWidget(ref(0), true);
    for (let n = 1; n < 70; n++) await readWidget(ref(n));
    expect(widgetStates.value[instanceKey(NOTES.id, "recent", { n: 0 })]).toEqual(state(0));
    expect(Object.keys(widgetStates.value)).toHaveLength(UNOBSERVED_WIDGETS_MAX + 1);
    finish(state(0, "new"));
    await pending;
    expect(widgetStates.value[instanceKey(NOTES.id, "recent", { n: 0 })]).toEqual(state(0, "new"));
    expect(Object.keys(widgetStates.value)).toHaveLength(UNOBSERVED_WIDGETS_MAX);
  });

  it.each(["success", "failure", "404", "resume"])("ignores a late %s after a newer request", async (outcome) => {
    let finish!: (s: WidgetState) => void;
    let fail!: (e: Error) => void;
    const deferred = () => new Promise<WidgetState>((resolve, reject) => { finish = resolve; fail = reject; });
    if (outcome === "resume") vi.spyOn(api, "widgetResume").mockImplementationOnce(deferred);
    else read.mockImplementationOnce(deferred);
    const pending = outcome === "resume" ? resumeWidget(ref(0)) : readWidget(ref(0));
    await readWidget(ref(0), true);
    if (outcome === "failure") fail(new Error("stale"));
    else if (outcome === "404") fail(new HostError(404, { code: "not_found", message: "old widget" }));
    else finish(state(0, "stale"));
    await pending;
    expect(widgetStates.value[instanceKey(NOTES.id, "recent", { n: 0 })]).toEqual(state(0));
  });

  it("does not start a read when an old watch completes after removal or replacement", async () => {
    let finish!: (s: { watching: number }) => void;
    vi.mocked(api.widgetWatch).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const pending = watchWidgets("resource-a", [ref(0)]);
    await unwatchWidgets("resource-a");
    await watchWidgets("resource-a", [ref(1)]);
    finish({ watching: 1 });
    await pending;
    expect(read).toHaveBeenCalledExactlyOnceWith(NOTES.id, "recent", { n: 1 }, false);
  });

  it("keeps cached data and makes no request for equivalent context updates", async () => {
    const before = contexts.peek();
    contexts.value = { local: [], accounts: [], active: { workspace: "w", account: "a", org: "o" } };
    try {
      await watchWidgets("resource-a", [ref(0)]);
      const cached = widgetStates.peek();
      read.mockClear();
      contexts.value = { local: [], accounts: [], active: { org: "o", account: "a", workspace: "w", project: "" } };
      await settle();
      expect(widgetStates.value).toBe(cached);
      expect(read).not.toHaveBeenCalled();
    } finally {
      await unwatchWidgets("resource-a");
      contexts.value = before;
    }
  });

  it.each(["workspace", "account", "org", "project"] as const)("clears old %s data and rejects late reads across context switches", async (field) => {
    const before = contexts.peek();
    const active: Context = { account: "a", org: "o", workspace: "w", project: "p" };
    contexts.value = { local: [], accounts: [], active };
    try {
      await readWidget(ref(1));
      await watchWidgets("resource-a", [ref(0)]);
      let finish!: (s: WidgetState) => void;
      read.mockImplementationOnce(() => new Promise<WidgetState>((resolve) => { finish = resolve; }));
      const pending = readWidget(ref(0));
      read.mockImplementation(async (_app, _widget, input) => state(input.n, "new context"));
      contexts.value = { local: [], accounts: [], active: { ...active, [field]: "other" } };
      expect(Object.keys(widgetStates.value)).toHaveLength(0);
      await settle();
      finish(state(0, "old context"));
      await pending;
      expect(Object.values(widgetStates.value)).toEqual([state(0, "new context")]);
    } finally {
      await unwatchWidgets("resource-a");
      contexts.value = before;
    }
  });
});

describe("the Widget Gallery", () => {
  it("lists the widgets of three installed apps and one that is not installed, with previews, and runs no action to do it", async () => {
    await act(async () => { render(h(WidgetsPage, props()), root); });
    await settle();
    const cards = Array.from(root.querySelectorAll(".wg-card"));
    expect(cards.map((c) => c.getAttribute("data-widget")).sort()).toEqual(["dev.test.board/due", "dev.test.notes/recent", "dev.test.sysmon/cpu", "dev.test.weather/now"]);
    expect(card("dev.test.notes/recent").textContent).toContain("notes this week");
    expect(card("dev.test.weather/now").textContent).toContain("degrees and clear");
    expect(card("dev.test.weather/now").textContent).toContain("Not installed");
    expect(invoke).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(root.querySelectorAll("iframe")).toHaveLength(0);
    // The Glass / Flat preview choice rests until its card is hovered or focused; it stays in the card and the tab order.
    const notes = card("dev.test.notes/recent");
    expect(notes.hasAttribute("data-rest-scope")).toBe(true);
    expect(notes.querySelector('[aria-label^="Preview "][aria-label$=" as"]')?.closest('[data-rest="hover"]')).not.toBeNull();
  });

  it("previews Schedule's Up next as the next two islands only while Schedule's River lab is on", async () => {
    const preview = { kind: "timeline", title: "Up next", items: [{ id: "r", title: "Design review", subtitle: "Review", time: 1700000000000, icon: "eye" }] };
    const SCHEDULE = app("dev.mini.schedule", "Schedule", [def("next", "Up next", { placements: ["sidebar", "dashboard"], preview })]);
    apps.value = [NOTES, SCHEDULE];
    vi.spyOn(api, "widgets").mockResolvedValue([info(NOTES, NOTES.manifest.widgets?.[0] as never, metric("12", "notes this week")), info(SCHEDULE, SCHEDULE.manifest.widgets?.[0] as never, preview)]);
    let lab: Record<string, unknown> = {};
    const settings = vi.spyOn(api, "settings").mockImplementation(async () => lab);
    const chip = () => card("dev.mini.schedule/next").querySelector(".wg-chip-t")?.textContent;

    await act(async () => { render(h(WidgetsPage, props()), root); });
    await settle();
    expect(chip()).toBe("Up next");
    const medium = () => card("dev.mini.schedule/next").querySelector<HTMLButtonElement>('[aria-label="Medium"]')?.click();
    await act(async () => { medium(); });
    expect(card("dev.mini.schedule/next").textContent).toContain("Review");
    expect(card("dev.mini.schedule/next").textContent).not.toContain("free before the next island");
    expect(settings).toHaveBeenCalledWith("dev.mini.schedule");

    await act(async () => { render(null, root); });
    lab = { labsRiver: true };
    await act(async () => { render(h(WidgetsPage, props()), root); });
    await settle();
    expect(chip()).toBe("Next two islands");
    // At the medium size the rows show their words.
    await act(async () => { medium(); });
    expect(card("dev.mini.schedule/next").textContent).toContain("45 minutes free before the next island");
    // The card keeps the widget's own name; only its preview follows the lab. Nothing is run to draw it.
    expect(card("dev.mini.schedule/next").querySelector(".wg-head .tt")?.textContent).toBe("Up next");
    expect(card("dev.test.notes/recent").querySelector(".wg-chip-t")?.textContent).toBe("Recent notes");
    expect(invoke).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  it("updates the still-open Schedule preview when its River setting changes", async () => {
    vi.spyOn(Date, "now").mockReturnValue(2_000_000);
    const preview = { kind: "timeline", title: "Up next", items: [{ id: "sample", title: "Fixture agenda sample", subtitle: "Static fixture preview", time: 2_060_000, icon: "cal" }] };
    const schedule = app("dev.mini.schedule", "Schedule", [def("next", "Up next", { placements: ["sidebar", "dashboard"], preview })]);
    apps.value = [NOTES, schedule];
    vi.mocked(api.widgets).mockResolvedValue([
      info(NOTES, must(NOTES.manifest.widgets)[0] as never, metric("12", "notes this week")),
      info(schedule, must(schedule.manifest.widgets)[0] as never, preview),
    ]);
    let lab = { labsRiver: true };
    const settings = vi.spyOn(api, "settings").mockImplementation(async (appId) => {
      expect(appId).toBe(schedule.id);
      return lab;
    });
    const saveAppSettings = vi.spyOn(api, "saveSettings").mockResolvedValue({});
    const privateTitle = "Private fixture record outside the gallery";
    read.mockResolvedValue({
      key: instanceKey(schedule.id, "next"), appId: schedule.id, widget: "next", status: "ok",
      data: { kind: "timeline", title: "Live fixture", items: [{ title: privateTitle, private: true }] },
      updatedAt: 2_000_000, refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true,
    });

    const previewTitle = () => card("dev.mini.schedule/next").querySelector(".wg-chip-t")?.textContent;
    await act(async () => { render(h(WidgetsPage, props()), root); });
    await settle();
    const scheduleCard = card("dev.mini.schedule/next");
    const notesCard = card("dev.test.notes/recent");
    expect(previewTitle()).toBe("Next two islands");
    expect(settings).toHaveBeenCalledWith(schedule.id);
    const medium = must(scheduleCard.querySelector<HTMLButtonElement>('[aria-label="Medium"]'));
    await act(async () => { medium.click(); });
    expect(medium.getAttribute("aria-checked")).toBe("true");
    expect(scheduleCard.textContent).toContain("45 minutes free before the next island");

    lab = { labsRiver: false };
    await act(async () => { handleEvent({ type: "app.settings", at: 2_000_001, appId: schedule.id, settings: lab }); });
    await settle();
    expect(card("dev.mini.schedule/next")).toBe(scheduleCard);
    expect(card("dev.test.notes/recent")).toBe(notesCard);
    expect(medium.getAttribute("aria-checked")).toBe("true");
    expect(notesCard.querySelector(".wg-chip-t")?.textContent).toBe("Recent notes");
    expect(scheduleCard.querySelector(".wg-head .tt")?.textContent).toBe("Up next");
    expect(root.textContent).not.toContain(privateTitle);
    expect(widgetStates.peek()).toEqual({});
    expect(invoke).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(saveAppSettings).not.toHaveBeenCalled();
    expect(root.querySelectorAll("iframe")).toHaveLength(0);
    expect(previewTitle()).toBe("Up next");
    expect(scheduleCard.textContent).not.toContain("free before the next island");
    expect(scheduleCard.textContent).toContain("Static fixture preview");
  });

  it("keeps the latest River preview when an earlier setting read finishes later", async () => {
    vi.spyOn(Date, "now").mockReturnValue(2_000_000);
    const preview = { kind: "timeline", title: "Up next", items: [] };
    const schedule = app("dev.mini.schedule", "Schedule", [def("next", "Up next", { placements: ["sidebar", "dashboard"], preview })]);
    apps.value = [schedule];
    const example = info(schedule, must(schedule.manifest.widgets)[0] as never, preview);
    const metadata = vi.mocked(api.widgets)
      .mockResolvedValueOnce([{ ...example, description: "Initial fixture metadata" }])
      .mockResolvedValueOnce([{ ...example, description: "Retired fixture metadata" }])
      .mockResolvedValueOnce([{ ...example, description: "Current fixture metadata" }]);
    let releaseOff: (settings: Record<string, unknown>) => void = () => {};
    const heldOff = new Promise<Record<string, unknown>>((resolve) => { releaseOff = resolve; });
    const settings = vi.spyOn(api, "settings")
      .mockResolvedValueOnce({ labsRiver: true })
      .mockImplementationOnce(() => heldOff)
      .mockResolvedValueOnce({ labsRiver: true });
    const saveAppSettings = vi.spyOn(api, "saveSettings").mockResolvedValue({});
    const openCard = () => card("dev.mini.schedule/next");
    const title = () => openCard().querySelector(".wg-chip-t")?.textContent;

    try {
      await act(async () => { render(h(WidgetsPage, props()), root); });
      await settle();
      const original = openCard();
      const medium = must(original.querySelector<HTMLButtonElement>('[aria-label="Medium"]'));
      await act(async () => { medium.click(); });
      expect(title()).toBe("Next two islands");
      expect(original.textContent).toContain("Initial fixture metadata");
      expect(settings.mock.calls).toEqual([[schedule.id]]);

      await act(async () => { handleEvent({ type: "app.settings", at: 2_000_001, appId: schedule.id, settings: { labsRiver: false } }); });
      expect(settings.mock.calls).toEqual([[schedule.id], [schedule.id]]);
      expect(original.textContent).toContain("Initial fixture metadata");

      await act(async () => { handleEvent({ type: "app.settings", at: 2_000_002, appId: schedule.id, settings: { labsRiver: true } }); });
      await settle();
      expect(settings.mock.calls).toEqual([[schedule.id], [schedule.id], [schedule.id]]);
      expect(metadata).toHaveBeenCalledTimes(3);
      // This metadata is a mock commit witness; an unchanged headline alone would not show that the new On read settled.
      expect(original.textContent).toContain("Current fixture metadata");
      expect(title()).toBe("Next two islands");

      await act(async () => { releaseOff({ labsRiver: false }); });
      await settle();
      expect(openCard()).toBe(original);
      expect(medium.getAttribute("aria-checked")).toBe("true");
      expect(title()).toBe("Next two islands");
      expect(original.textContent).toContain("Current fixture metadata");
      expect(original.textContent).not.toContain("Retired fixture metadata");
      expect(widgetStates.peek()).toEqual({});
      expect(invoke).not.toHaveBeenCalled();
      expect(read).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
      expect(saveAppSettings).not.toHaveBeenCalled();
      expect(root.querySelectorAll("iframe")).toHaveLength(0);
    } finally {
      releaseOff({ labsRiver: false });
    }
  });

  it("adds one widget to the sidebar and another to the Dashboard", async () => {
    await act(async () => { render(h(WidgetsPage, props()), root); });
    await settle();
    await act(async () => { must(button(card("dev.test.notes/recent"), "Add to sidebar")).click(); });
    await settle();
    expect(sidebarWidgets.value.map((w) => `${w.app}/${w.widget}`)).toEqual(["dev.test.notes/recent"]);
    // Its row in "In your sidebar": the theme and Remove rest until the row is hovered or focused.
    const row = root.querySelector('.wg-side-i[data-widget="dev.test.notes/recent"]') as HTMLElement;
    expect(row.hasAttribute("data-rest-scope")).toBe(true);
    expect(row.querySelector('button[aria-label$=" from the sidebar"]')?.closest('[data-rest="hover"]')).not.toBeNull();
    expect(row.querySelector('[aria-label^="Theme of "]')?.closest('[data-rest="hover"]')).not.toBeNull();
    expect(save).toHaveBeenCalledWith({ "sidebar.widgets": expect.objectContaining({ items: [expect.objectContaining({ app: "dev.test.notes", widget: "recent" })] }) });
    await act(async () => { must(button(card("dev.test.sysmon/cpu"), "Add to Dashboard")).click(); });
    await settle();
    expect(invoke).toHaveBeenCalledWith({ action: "dashboard.tile.add.v1", input: { kind: "widget", app: "dev.test.sysmon", widget: "cpu", size: "s" } });
  });

  it("draws twenty widgets of one app with zero iframes and no action run", async () => {
    const many = app("dev.test.many", "Many", Array.from({ length: 20 }, (_, i) => def(`w${i}`, `Widget ${i}`, { placements: ["sidebar", "dashboard"], preview: metric(String(i), "sample") })));
    apps.value = [many];
    vi.mocked(api.widgets).mockResolvedValue(Array.from({ length: 20 }, (_, i) => info(many, must(many.manifest.widgets)[i] as never, metric(String(i), "sample"))));
    vi.mocked(api.catalog).mockResolvedValue([]);
    await act(async () => { render(h(WidgetsPage, props()), root); });
    await settle();
    expect(root.querySelectorAll(".wg-card")).toHaveLength(20);
    expect(root.querySelectorAll("iframe")).toHaveLength(0);
    expect(invoke).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  it("does not let a widget go where it lists no placement", async () => {
    await act(async () => { render(h(WidgetsPage, props()), root); });
    await settle();
    const b = must(button(card("dev.test.board/due"), "Add to sidebar"));
    expect(b.disabled).toBe(true);
    expect(card("dev.test.board/due").textContent).toContain("cannot be placed in the sidebar");
    expect(must(button(card("dev.test.board/due"), "Add to Dashboard")).disabled).toBe(false);
  });

  it("asks to install an app that is not installed before it places its widget", async () => {
    await act(async () => { render(h(WidgetsPage, props()), root); });
    await settle();
    expect(card("dev.test.weather/now").textContent).toContain("Install Weather to use");
    await act(async () => { must(button(card("dev.test.weather/now"), "Add to sidebar")).click(); });
    await settle();
    expect(document.body.textContent).toContain("Weather");
    expect(sidebarWidgets.value).toHaveLength(0);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("the sidebar widget block", () => {
  const st = (o: Partial<WidgetState>): WidgetState => ({ key: "k", appId: NOTES.id, widget: "recent", status: "ok", data: metric("12", "notes") as never, updatedAt: Date.now(), refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true, ...o });
  const mountBlock = async (state: WidgetState) => {
    sidebarWidgets.value = [{ id: "a", app: NOTES.id, widget: "recent" }];
    widgetStates.value = { [instanceKey(NOTES.id, "recent")]: state };
    vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 1 });
    read.mockImplementation(async () => state);
    await act(async () => { render(h(SidebarWidgets, {}), root); });
    await settle();
  };

  it("S-06: neither draws nor asks for a widget of an app that is not installed in this workspace", async () => {
    sidebarWidgets.value = [{ id: "a", app: NOTES.id, widget: "recent" }, { id: "b", app: "dev.elsewhere.board", widget: "cards" }];
    const watch = vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 1 });
    read.mockImplementation(async () => st({}));
    await act(async () => { render(h(SidebarWidgets, {}), root); });
    await settle();
    expect(root.querySelectorAll(".sw-list > *")).toHaveLength(1);
    expect(watch.mock.calls.at(-1)?.[1]).toEqual([{ app: NOTES.id, widget: "recent", input: undefined }]);
    expect(read.mock.calls.every((c) => c[0] === NOTES.id)).toBe(true);
    // The entry stays in the setting, for the workspace that has the app.
    expect(sidebarWidgets.value).toHaveLength(2);
  });

  it("moves across a hidden widget without changing its saved position", async () => {
    sidebarWidgets.value = [
      { id: "a", app: NOTES.id, widget: "recent" },
      { id: "b", app: "dev.elsewhere.board", widget: "cards" },
      { id: "c", app: SYS.id, widget: "cpu" },
    ];
    moveInSidebar("a", 1);
    await settle();
    expect(sidebarWidgets.value.map((w) => w.id)).toEqual(["c", "b", "a"]);
  });

  it("opens the app while loading and after the initial read fails", async () => {
    sidebarWidgets.value = [{ id: "a", app: NOTES.id, widget: "recent" }];
    vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 1 });
    let fail!: (error: Error) => void;
    read.mockImplementation(() => new Promise((_, reject) => { fail = reject; }));
    await act(async () => { render(h(SidebarWidgets, {}), root); });
    await settle();
    await act(async () => { root.querySelector<HTMLButtonElement>(".sw-title")!.click(); });
    expect(button(root, "Open Notes")).toBeDefined();
    try {
      await act(async () => { presenting.value = true; });
      expect(button(root, "Open Notes")).toBeUndefined();
      await act(async () => { presenting.value = false; orgAudience.value = { person: "hidden" }; });
      expect(button(root, "Open Notes")).toBeUndefined();
    } finally { await act(async () => { presenting.value = false; orgAudience.value = {}; }); }
    await act(async () => { fail(new Error("read failed")); });
    await settle();
    expect(root.textContent).toContain("read failed");
    await act(async () => { must(button(root, "Open Notes")).click(); });
    expect(layout.value.items.some((item) => item.appId === NOTES.id)).toBe(true);
  });

  it("keeps the tile of a turned-off app's widget in place and says it is paused, with Turn on (LIB-13)", async () => {
    apps.value = [app(NOTES.id, "Notes", NOTES.manifest.widgets ?? [], false), SYS, BOARD];
    await mountBlock(st({ status: "off", data: null, reason: "disabled" }));
    expect(root.querySelector(".sw-subtitle")?.textContent).toBe("Paused");
    await act(async () => { root.querySelector<HTMLButtonElement>(".sw-title")?.click(); });
    expect(root.querySelector("[data-widget-paused]")?.textContent).toBe("Recent notes is paused while Notes is off.");
    expect(root.querySelector(".sw-status")?.textContent).toContain("Notes is off.");
    expect(button(root, "Turn on")).toBeDefined();
  });

  it("does not call a widget paused when it is gone rather than off", async () => {
    await mountBlock(st({ status: "off", data: null, reason: "no_widget" }));
    expect(root.querySelector(".sw-subtitle")).toBeNull();
    await act(async () => { root.querySelector<HTMLButtonElement>(".sw-title")?.click(); });
    expect(root.querySelector("[data-widget-paused]")).toBeNull();
  });

  it("only offers details without data when the audience permits interaction", async () => {
    apps.value = [app(NOTES.id, "Notes", [def("recent", "Recent notes", { detailAction: "recent.detail" })])];
    const detail = vi.spyOn(api, "widgetDetail").mockResolvedValue({ data: null } as never);
    try {
      await mountBlock(st({ status: "error", data: null }));
      await act(async () => { root.querySelector<HTMLButtonElement>(".sw-title")!.click(); });
      expect(button(root, "Details")).toBeDefined();
      await act(async () => { presenting.value = true; });
      expect(button(root, "Details")).toBeUndefined();
      await act(async () => { orgAudience.value = { presenting: "hidden" }; });
      expect(button(root, "Details")).toBeUndefined();
      await act(async () => { presenting.value = false; orgAudience.value = {}; widgetsWhenLocked.value = "show"; protection.value = { state: "locked" } as never; });
      expect(button(root, "Details")).toBeUndefined();
      expect(detail).not.toHaveBeenCalled();
      await act(async () => { protection.value = null; });
      await act(async () => { must(button(root, "Details")).click(); });
      expect(detail).toHaveBeenCalledWith(NOTES.id, "recent", undefined);
    } finally { presenting.value = false; orgAudience.value = {}; protection.value = null; widgetsWhenLocked.value = "redact"; }
  });

  it("tells this device's listeners when a widget is used: expanded, its details opened, a button run (Apps that grow)", async () => {
    apps.value = [app(NOTES.id, "Notes", [def("recent", "Recent notes", { detailAction: "recent.detail" })])];
    vi.spyOn(api, "widgetDetail").mockResolvedValue({ data: null } as never);
    const counted = vi.spyOn(api, "usageRecord");
    const usedBy: string[] = [];
    const tap = (id: string) => { usedBy.push(id); };
    widgetTaps.add(tap);
    try {
      await mountBlock(st({}));
      const toggle = root.querySelector<HTMLButtonElement>(".sw-title");
      await act(async () => { toggle?.click(); });
      expect(usedBy).toEqual([NOTES.id]);
      // Folding it again is not a use.
      await act(async () => { toggle?.click(); });
      expect(usedBy).toEqual([NOTES.id]);
      await act(async () => { toggle?.click(); });
      await act(async () => { button(root, "Details")?.click(); });
      expect(usedBy).toEqual([NOTES.id, NOTES.id, NOTES.id]);
      await runWidgetButton(NOTES.id, { id: "recent.read", label: "Go" } as never, () => undefined);
      expect(usedBy).toHaveLength(4);
      // A button the host denied, or one its app does not declare, ran nothing and is not a use.
      invoke.mockResolvedValueOnce({ status: "denied", error: { message: "no" } });
      await runWidgetButton(NOTES.id, { id: "recent.read", label: "Go" } as never, () => undefined);
      await runWidgetButton(NOTES.id, { id: "other.thing", label: "Go" } as never, () => undefined);
      expect(usedBy).toHaveLength(4);
      // With app use counting off, nothing is told.
      usageInfo.value = { enabled: false, proactive: true, windowDays: 7, apps: [] };
      await runWidgetButton(NOTES.id, { id: "recent.read", label: "Go" } as never, () => undefined);
      expect(usedBy).toHaveLength(4);
      // Nothing about a widget use goes to the host's usage counters.
      expect(counted).not.toHaveBeenCalled();
    } finally { widgetTaps.delete(tap); usageInfo.value = null; }
  });

  it("draws the data compactly with no frame", async () => {
    await mountBlock(st({}));
    expect(root.textContent).toContain("12");
    expect(root.querySelector(".sw")?.getAttribute("aria-label")).toBe("Recent notes");
    expect(root.querySelectorAll("iframe")).toHaveLength(0);
  });

  it("shows a chart subtitle while collapsed and expands the live chart", async () => {
    await mountBlock(st({ data: { kind: "chart", subtitle: "CPU 12% · 1 GB memory", series: [{ name: "CPU", points: [[0, 10], [1, 12]] }] } as never }));
    const toggle = root.querySelector<HTMLButtonElement>(".sw-title")!;
    expect(toggle.textContent).toContain("CPU 12% · 1 GB memory");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(root.querySelector(".wv-chart")).toBeNull();
    await act(async () => { toggle.click(); });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(root.querySelector(".wv-chart svg")).not.toBeNull();
    expect(button(root, "Open Notes")).toBeDefined();
    await act(async () => { toggle.click(); });
    expect(root.querySelector(".wv-chart")).toBeNull();
  });

  it("does not expose a private chart subtitle while presenting", async () => {
    presenting.value = true;
    try {
      await mountBlock(st({ data: { kind: "chart", private: true, subtitle: "Secret CPU value", series: [] } as never }));
      expect(root.textContent).not.toContain("Secret CPU value");
      await act(async () => { root.querySelector<HTMLButtonElement>(".sw-title")!.click(); });
      expect(root.textContent).not.toContain("Secret CPU value");
    } finally { presenting.value = false; }
  });

  it("removes detail controls when the audience becomes redacted or hidden", async () => {
    const detail = vi.spyOn(api, "widgetDetail");
    apps.value = [app(NOTES.id, "Notes", [def("recent", "Recent notes", { detailAction: "recent.detail" })])];
    try {
      await mountBlock(st({ data: { kind: "chart", private: true, title: "Private title", subtitle: "Private subtitle", series: [] } as never }));
      await act(async () => { root.querySelector<HTMLButtonElement>(".sw-title")!.click(); });
      expect(button(root, "Details")).toBeDefined();
      await act(async () => { presenting.value = true; });
      expect(button(root, "Details")).toBeUndefined();
      expect(root.textContent).not.toContain("Private title");
      expect(root.textContent).not.toContain("Private subtitle");
      await act(async () => { orgAudience.value = { presenting: "hidden" }; });
      expect(button(root, "Details")).toBeUndefined();
      expect(root.textContent).toContain("Hidden for privacy");
      expect(detail).not.toHaveBeenCalled();
      await act(async () => { presenting.value = false; orgAudience.value = {}; });
      expect(button(root, "Details")).toBeDefined();
    } finally { presenting.value = false; orgAudience.value = {}; }
  });

  it("removes open controls even for full data when locked", async () => {
    try {
      await mountBlock(st({}));
      await act(async () => { root.querySelector<HTMLButtonElement>(".sw-title")!.click(); });
      expect(button(root, "Open Notes")).toBeDefined();
      await act(async () => { widgetsWhenLocked.value = "show"; protection.value = { state: "locked" } as never; });
      expect(root.textContent).toContain("12");
      expect(button(root, "Open Notes")).toBeUndefined();
    } finally { protection.value = null; widgetsWhenLocked.value = "redact"; }
  });

  it("shows bars and a reason, not 'Nothing here', while presenting, and no private title", async () => {
    const list = { kind: "list", title: "Recent notes", items: [{ title: "Secret plan", private: true }, { title: "Public thing", private: false }] };
    presenting.value = true;
    try {
      await mountBlock(st({ data: list as never }));
      await act(async () => { root.querySelector<HTMLButtonElement>(".sw-title")!.click(); });
      expect(root.textContent).not.toContain("Secret plan");
      expect(root.textContent).not.toContain("Nothing here");
      expect(root.textContent).toContain("Public thing");
      expect(root.textContent).toContain("2 items, hidden while presenting");
      expect(root.querySelectorAll(".wv-rd-bar")).toHaveLength(1);
      expect(root.querySelectorAll(".sw button.wv-act, .sw .wv-row button")).toHaveLength(0);
    } finally { presenting.value = false; }
  });

  it("says how old stale data is and keeps showing it", async () => {
    const at = Date.now() - 14 * 60_000;
    widgetNow.value = Date.now();
    await mountBlock(st({ status: "stale", updatedAt: at }));
    expect(root.textContent).toContain("Updated 14 min ago");
    expect(root.textContent).toContain("12");
  });

  it("shows why a widget was paused and resumes it", async () => {
    const resume = vi.spyOn(api, "widgetResume").mockResolvedValue(st({}));
    await mountBlock(st({ status: "paused", reason: "Paused: used too much" }));
    expect(root.textContent).toContain("Paused: used too much");
    await act(async () => { must(button(root, "Resume")).click(); });
    await settle();
    expect(resume).toHaveBeenCalledWith(NOTES.id, "recent", undefined);
  });

  it("keeps its place when the app is off and offers to turn it on", async () => {
    await mountBlock(st({ status: "off", reason: "disabled", data: null }));
    expect(root.querySelector(".sw")).not.toBeNull();
    expect(root.textContent).toContain("Notes is off.");
    expect(button(root, "Turn on")).toBeDefined();
  });

  it("stops the host refreshing when the block goes away", async () => {
    await mountBlock(st({}));
    const w = vi.mocked(api.widgetWatch);
    w.mockClear();
    await act(async () => { render(null, root); });
    expect(w).toHaveBeenCalledWith("sidebar", []);
  });
});

describe("the widgets list from the host", () => {
  it("is read from {widgets: [...]}, as the host sends it, and from a bare list", async () => {
    vi.restoreAllMocks();
    const row = listed()[0];
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ widgets: [row] }), { status: 200, headers: { "content-type": "application/json" } }));
    expect(await api.widgets()).toEqual([row]);
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify([row]), { status: 200, headers: { "content-type": "application/json" } }));
    expect(await api.widgets()).toEqual([row]);
  });
});

describe("widget themes and the catalog visuals (docs/design/liquid-glass-and-widget-themes.md)", () => {
  const ok = (data: unknown): WidgetState => ({ key: "k", appId: NOTES.id, widget: "recent", status: "ok", data: data as never, updatedAt: Date.now(), refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true });

  it("always offers an Add widget row in the sidebar, even with no widgets, and it opens the gallery", async () => {
    vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 0 });
    await act(async () => { render(h(SidebarWidgets, {}), root); });
    const add = button(root, "Add widget");
    expect(add).toBeDefined();
    expect(root.querySelectorAll(".sw")).toHaveLength(0);
  });

  it("draws a sidebar widget with its pinned theme, and the menu changes it for that widget only", async () => {
    sidebarWidgets.value = [{ id: "a", app: NOTES.id, widget: "recent", style: { preset: "glass", mode: "dark", split: true } }, { id: "b", app: SYS.id, widget: "cpu" }] as never;
    widgetStates.value = { [instanceKey(NOTES.id, "recent")]: ok(metric("12", "notes")), [instanceKey(SYS.id, "cpu")]: ok(metric("38%", "memory")) };
    vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 2 });
    read.mockImplementation(async (app: string) => (app === NOTES.id ? ok(metric("12", "notes")) : ok(metric("38%", "memory"))));
    await act(async () => { render(h(SidebarWidgets, {}), root); });
    await settle();
    const [a, b] = Array.from(root.querySelectorAll<HTMLElement>(".sw"));
    expect([must(a).dataset.wmode, must(a).classList.contains("dark"), must(a).dataset.wpreset]).toEqual(["dark", true, "glass"]);
    expect(must(b).dataset.wmode).toBe("auto");
    expect(must(a).style.getPropertyValue("--wgd-fill")).not.toBe("");
    await act(async () => { must(b).querySelector<HTMLButtonElement>(".sw-more")!.click(); });
    await act(async () => { must(button(document.body, "Theme: Light")).click(); });
    await settle();
    expect(save).toHaveBeenCalled();
    expect(must(sidebarWidgets.value.find((w) => w.id === "b")).style).toMatchObject({ mode: "light" });
    expect(must(sidebarWidgets.value.find((w) => w.id === "a")).style).toMatchObject({ mode: "dark" });
  });

  it("draws gallery previews in the shared card with a size switcher limited to the declared sizes", async () => {
    await act(async () => { render(h(WidgetsPage, props()), root); });
    await settle();
    const c = card(`${NOTES.id}/recent`);
    expect(c.querySelector(".wg")?.getAttribute("data-wsize")).toBe("s");
    expect(Array.from(c.querySelectorAll('.wg-sizes [role="radio"]')).map((x) => x.textContent)).toEqual(["S", "M"]);
    await act(async () => { c.querySelector<HTMLButtonElement>('[aria-label="Medium"]')!.click(); });
    expect(c.querySelector(".wg")?.getAttribute("data-wsize")).toBe("m");
    expect(c.getAttribute("draggable")).toBe("true");
    expect(card(`${BOARD.id}/due`).getAttribute("draggable")).not.toBe("true"); // no sidebar placement: nothing to drag to
  });

  it("makes the size picker one tab stop that arrow keys move", async () => {
    await act(async () => { render(h(WidgetsPage, props()), root); });
    await settle();
    const c = card(`${NOTES.id}/recent`);
    const radios = () => Array.from(c.querySelectorAll<HTMLButtonElement>('.wg-sizes [role="radio"]'));
    expect(radios().map((r) => r.tabIndex)).toEqual([0, -1]);
    const group = must(c.querySelector<HTMLElement>('.wg-sizes[role="radiogroup"]'), "size group");
    await act(async () => { group.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); });
    expect(c.querySelector(".wg")?.getAttribute("data-wsize")).toBe("m");
    expect(radios().map((r) => [r.getAttribute("aria-checked"), r.tabIndex])).toEqual([["false", -1], ["true", 0]]);
    expect(document.activeElement).toBe(radios()[1]);
    await act(async () => { group.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true })); });
    expect(c.querySelector(".wg")?.getAttribute("data-wsize")).toBe("s");
  });

  it("says why a place is unavailable in a visible line the disabled button points at", async () => {
    await act(async () => { render(h(WidgetsPage, props()), root); });
    await settle();
    const c = card(`${BOARD.id}/due`);
    const side = must(button(c, "Add to sidebar"), "Add to sidebar");
    expect(side.disabled).toBe(true);
    expect(side.parentElement?.getAttribute("title")).toBeNull();
    const note = must(document.getElementById(must(side.getAttribute("aria-describedby"), "aria-describedby")), "the note");
    expect(note.classList.contains("wg-note")).toBe(true);
    expect(note.textContent).toContain("cannot be placed in the sidebar");
    expect(must(button(c, "Add to Dashboard"), "Add to Dashboard").hasAttribute("aria-describedby")).toBe(false);
  });

  it("lists the sidebar's widgets on the gallery page with a theme control and the six-widget count", async () => {
    sidebarWidgets.value = [{ id: "a", app: NOTES.id, widget: "recent" }] as never;
    await act(async () => { render(h(WidgetsPage, props()), root); });
    await settle();
    const shelf = root.querySelector<HTMLElement>('[aria-label="In your sidebar"]')!;
    expect(shelf.textContent).toContain("1 of 6");
    await act(async () => { must(button(shelf, "Dark")).click(); });
    expect(must(sidebarWidgets.value[0]).style).toMatchObject({ mode: "dark" });
  });

  it("takes a dropped gallery card in the sidebar, and refuses one that lists no sidebar placement", async () => {
    const { draggingWidget, WIDGET_DRAG_TYPE } = await import("../../frame/sidebar/Widgets");
    vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 0 });
    await act(async () => { render(h(SidebarWidgets, {}), root); });
    const zone = root.querySelector<HTMLElement>(".sb-widgets")!;
    const drag = (type: string) => { const e = new Event(type, { bubbles: true, cancelable: true }) as DragEvent; Object.defineProperty(e, "dataTransfer", { value: { types: [WIDGET_DRAG_TYPE], dropEffect: "" } }); return e; };
    draggingWidget.current = { key: `${BOARD.id}/due`, appId: BOARD.id, appName: "Team board", widget: "due", title: "Due soon", description: "", sizes: ["s"], defaultSize: "s", placements: ["dashboard"], availability: "installed", needsInput: false } as never;
    await act(async () => { zone.dispatchEvent(drag("dragover")); });
    expect(zone.dataset.drop).toBe("no");
    expect(zone.textContent).toContain("Not available in the sidebar");
    await act(async () => { zone.dispatchEvent(drag("drop")); });
    expect(sidebarWidgets.value).toHaveLength(0);
    draggingWidget.current = { key: `${NOTES.id}/recent`, appId: NOTES.id, appName: "Notes", widget: "recent", title: "Recent notes", description: "", sizes: ["s", "m"], defaultSize: "s", placements: ["sidebar", "dashboard"], availability: "installed", needsInput: false } as never;
    await act(async () => { zone.dispatchEvent(drag("dragover")); });
    expect(zone.dataset.drop).toBe("ok");
    await act(async () => { zone.dispatchEvent(drag("drop")); });
    await settle();
    expect(sidebarWidgets.value.map((w) => w.widget)).toEqual(["recent"]);
    draggingWidget.current = null;
  });
});
