// @vitest-environment happy-dom
// What it can touch, round one hundred and eighteen: the menu bar's glance says why a widget stopped. Round one hundred and nine
// took a widget whose area the person took back out of what the shell tells the host it shows, and the sidebar card and top-bar
// chip said so; the menu bar popover's row kept the value it last showed as if it were live. Now, from round one hundred and
// nine's own record, the row says one short line in its place, and the put-back brings the value back, read at once.
// Round one hundred and thirty-six: that row also offers Open in Library, to the app's own page there.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "../../frame/AppFrame";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp, WidgetState } from "@mini/types";
import { api, bootstrap } from "../../api/client";
import { apps, contexts, layout, route } from "../../state/store";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { orgAudience, presenting } from "../../state/audience";
import { buildGlance, GLANCE_AREAS_MAX, GLANCE_TEXT_MAX, glanceAllows, parseGlanceAct, parseGlance, type GlanceModel } from "../../state/glanceModel";
import { glanceEnv, glanceNow, glanceWidgets } from "../../state/glanceBoot";
import { performGlanceAct } from "../../state/glanceWire";
import * as presenter from "../../state/glancePresenter";
import { StatusRow } from "../menubar/GlanceSections";
import { EMPTY_MENUBAR, menubarPrefs } from "../../state/menubarPrefs";
import { audienceFilter } from "../../state/widgetAudience";
import { unwatchWidgets, watchWidgets, widgetStates, wireWidgets } from "../../state/widgets";
import { instanceKey } from "../../state/widgetsModel";
import { noteWidgetAccess, noteWidgetsRefused, resetWidgetsTakenForTest, takenGlanceText } from "../../state/widgetsTaken";
import { tellAccess } from "../../frame/touchTold";
import { clock } from "../common/format";

/** A time of day as this computer writes it: "3:32 PM" or "15:32". */
const hm = (h: number, m: number): string => clock(new Date(2026, 0, 5, h, m).getTime());

const chart = (text: string) => ({ kind: "chart", title: "System use", series: [{ name: "CPU", points: [[1, 2], [2, 3]] }], glance: { text, icon: "cpu" } });
const def = (id: string, title: string, o: Record<string, unknown> = {}) => ({ id, title, action: `${id}.read`, sizes: ["s"], defaultSize: "s", refreshSec: 30, placements: ["sidebar", "topbar", "menubar"], ...o });
const app = (id: string, name: string, widgets: unknown[]): InstalledApp => ({
  id, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id, name, version: "1.0.0", entry: { worker: "w.js" }, views: [{ id: "main", title: name, slots: ["full-page"] }], capabilities: [], widgets,
    actions: widgets.map((w) => ({ id: (w as { action: string }).action, title: "x", sideEffect: "none", handler: "worker" })) },
}) as unknown as InstalledApp;

const SYS = app("dev.mini.sysmon", "System Monitor", [def("summary", "System use", { needs: ["host.metrics"] }), def("secret", "Private use", { needs: ["host.metrics"], privacy: "private" })]);
const NOTES = app("dev.test.notes", "Notes", [def("recent", "Recent notes")]);
const W = { workspace: "w" };
const OTHER = { workspace: "x" };
const tree = (active: object) => ({ local: [{ id: "w", name: "W" }, { id: "x", name: "X" }], accounts: [], active }) as never;
const at = new Date(2026, 11, 13, 15, 32).getTime();
const updatedAt = new Date(2026, 11, 13, 15, 31).getTime();
const STOPPED = `Stopped: you took back Mini's resource use from System Monitor today at ${hm(15, 32)}.`;

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});

let watch: { mock: { calls: unknown[][] } };
let reading = "CPU 12%";
const st = (appId: string, widget: string, text = reading): WidgetState => ({ key: instanceKey(appId, widget), appId, widget, status: "ok", data: chart(text) as never, updatedAt, refreshSec: 30, effectiveRefreshSec: 30, throttled: false, visible: true });
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 5)); };
const lastWatch = (holder: string) => [...watch.mock.calls].reverse().find((c) => c[0] === holder)?.[1] as { app: string; widget: string }[] | undefined;
const keys = (list: { app: string; widget: string }[] | undefined) => (list ?? []).map((w) => `${w.app}/${w.widget}`);
const texts = () => glanceWidgets.value.map((w) => `${w.title}: ${w.text}`);
const place = (...ids: [string, string][]) => { menubarPrefs.value = { ...EMPTY_MENUBAR, widgets: ids.map(([a, w]) => ({ app: a, widget: w })) }; };
const shown = (...ids: [string, string][]) => { widgetStates.value = Object.fromEntries(ids.map(([a, w]) => [instanceKey(a, w), st(a, w)])); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: at + 60_000 });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  resetLabsForTest();
  labTouch.value = true;
  presenting.value = false;
  orgAudience.value = {};
  resetWidgetsTakenForTest();
  contexts.value = tree(W);
  apps.value = [SYS, NOTES];
  menubarPrefs.value = EMPTY_MENUBAR;
  widgetStates.value = {};
  reading = "CPU 12%";
  watch = vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 1 });
  vi.spyOn(api, "widgetRead").mockImplementation((async (appId: string, widget: string) => st(appId, widget)) as never);
  vi.spyOn(api, "grants").mockResolvedValue([]);
  wireWidgets();
});
afterEach(async () => {
  await unwatchWidgets("menubar");
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetWidgetsTakenForTest();
  resetLabsForTest();
  presenting.value = false;
  orgAudience.value = {};
  menubarPrefs.value = EMPTY_MENUBAR;
  widgetStates.value = {};
  apps.value = [];
  contexts.value = null;
});

describe("the menu bar's glance says why a widget stopped", () => {
  it("words: what was taken back, from whom and when, leaving the time out rather than cutting a long line", () => {
    expect(takenGlanceText({ cap: "host.metrics", at }, "System Monitor", GLANCE_TEXT_MAX, at + 60_000)).toBe(STOPPED);
    expect(takenGlanceText({ cap: "host.metrics", at: at - 86_400_000 }, "System Monitor", GLANCE_TEXT_MAX, at + 60_000)).toBe(`Stopped: you took back Mini's resource use from System Monitor yesterday at ${hm(15, 32)}.`);
    const long = "A".repeat(60);
    const line = takenGlanceText({ cap: "host.metrics", at }, long, GLANCE_TEXT_MAX, at + 60_000);
    expect(line).toBe(`Stopped: you took back Mini's resource use from ${long}.`);
    expect(line.length).toBeLessThanOrEqual(GLANCE_TEXT_MAX);
  });

  it("shows the stopped line in place of the old value, in the model sent to the popover, and the value again on put-back", async () => {
    place([SYS.id, "summary"], [NOTES.id, "recent"]);
    shown([SYS.id, "summary"], [NOTES.id, "recent"]);
    await watchWidgets("menubar", [{ app: SYS.id, widget: "summary" }, { app: NOTES.id, widget: "recent" }]);
    await settle();
    expect(texts()).toEqual(["System use: CPU 12%", "Recent notes: CPU 12%"]);

    noteWidgetAccess(SYS.id, { lost: ["host.metrics"], back: [] }, at);
    await settle();
    // Round one hundred and nine already stops asking; now the row says why, and the other app's row is untouched.
    expect(keys(lastWatch("menubar"))).toEqual([`${NOTES.id}/recent`]);
    expect(texts()).toEqual([`System use: ${STOPPED}`, "Recent notes: CPU 12%"]);
    expect(glanceNow.value.widgets.map((w) => w.text)).toEqual([STOPPED, "CPU 12%"]);
    expect(glanceNow.value.widgets[0]?.text).not.toContain("12%");

    // Put back: the record ends, the widget is given to the host again and read at once, and the row shows the new value.
    reading = "CPU 30%";
    noteWidgetAccess(SYS.id, { lost: [], back: ["host.metrics"] }, at + 1000);
    await settle();
    expect(keys(lastWatch("menubar"))).toEqual([`${SYS.id}/summary`, `${NOTES.id}/recent`]);
    expect(texts()[0]).toBe("System use: CPU 30%");
  });

  it("hears the person's own revoke through the same word the app's views hear", async () => {
    place([SYS.id, "summary"]);
    shown([SYS.id, "summary"]);
    await tellAccess(SYS.id, ["host.metrics"], [], 20);
    await settle();
    expect(glanceWidgets.value[0]?.text.startsWith("Stopped: you took back Mini's resource use from System Monitor")).toBe(true);
  });

  it("says it even before anything was read, and says nothing for a widget that is off", () => {
    place([SYS.id, "summary"]);
    noteWidgetAccess(SYS.id, { lost: ["host.metrics"], back: [] }, at);
    expect(glanceWidgets.value[0]?.text).toBe(STOPPED);
    widgetStates.value = { [instanceKey(SYS.id, "summary")]: { ...st(SYS.id, "summary"), status: "off", data: null } };
    expect(glanceWidgets.value[0]?.text).toBe("");
  });

  it("leaves a widget the redaction hides showing nothing", () => {
    // Presenting under an organisation that hides widgets from an audience: nothing of the row is drawn, stopped or not.
    presenting.value = true;
    orgAudience.value = { presenting: "hidden" };
    expect(audienceFilter(chart("x"), "private", "topbar").level).toBe("hidden");
    place([SYS.id, "secret"]);
    shown([SYS.id, "secret"]);
    expect(glanceWidgets.value[0]?.text).toBe("");
    noteWidgetAccess(SYS.id, { lost: ["host.metrics"], back: [] }, at);
    expect(glanceWidgets.value[0]?.text).toBe("");
  });

  it("follows only what the widget declared, in its own context, and nothing with the switch off", () => {
    place([SYS.id, "summary"], [NOTES.id, "recent"]);
    shown([SYS.id, "summary"], [NOTES.id, "recent"]);
    noteWidgetAccess(NOTES.id, { lost: ["host.metrics"], back: [] }, at);
    expect(texts()).toEqual(["System use: CPU 12%", "Recent notes: CPU 12%"]);
    noteWidgetAccess(SYS.id, { lost: ["host.metrics"], back: [] }, at);
    expect(texts()[0]).toBe(`System use: ${STOPPED}`);
    // Another context: the record does not hold there (what it shows there is that context's own read).
    contexts.value = tree(OTHER);
    shown([SYS.id, "summary"], [NOTES.id, "recent"]);
    expect(texts()[0]).toBe("System use: CPU 12%");
    contexts.value = tree(W);
    shown([SYS.id, "summary"], [NOTES.id, "recent"]);
    expect(texts()[0]).toBe(`System use: ${STOPPED}`);
    labTouch.value = false;
    expect(texts()[0]).toBe("System use: CPU 12%");
  });
});

describe("Open in Library on the glance's row (round one hundred and thirty-six)", () => {
  const LIB = { kind: "open", target: { library: SYS.id } } as const;
  const offered = () => glanceNow.value.widgets.map((w) => `${w.widget}:${w.library === true ? "library" : "-"}`);

  it("is offered only on the row that says the widget stopped, in the model sent to the popover, and gone on put-back", async () => {
    place([SYS.id, "summary"], [NOTES.id, "recent"]);
    shown([SYS.id, "summary"], [NOTES.id, "recent"]);
    expect(offered()).toEqual(["summary:-", "recent:-"]);
    expect("library" in (glanceNow.value.widgets[0] ?? {})).toBe(false); // nothing extra on an ordinary row
    noteWidgetAccess(SYS.id, { lost: ["host.metrics"], back: [] }, at);
    expect(offered()).toEqual(["summary:library", "recent:-"]);
    expect(glanceNow.value.widgets[0]?.text).toBe(STOPPED);
    // No id is shown: the row's words are its title and the stopped line, the app named by its name.
    expect(glanceNow.value.widgets[0]?.text).not.toContain(SYS.id);
    noteWidgetAccess(SYS.id, { lost: [], back: ["host.metrics"] }, at + 1000);
    await settle();
    expect(offered()).toEqual(["summary:-", "recent:-"]);
  });

  it("is offered before anything was read, and not on a row that is off, hidden by the redaction, in another context or with the switch off", () => {
    place([SYS.id, "summary"]);
    noteWidgetAccess(SYS.id, { lost: ["host.metrics"], back: [] }, at);
    expect(offered()).toEqual(["summary:library"]);
    widgetStates.value = { [instanceKey(SYS.id, "summary")]: { ...st(SYS.id, "summary"), status: "off", data: null } };
    expect(offered()).toEqual(["summary:-"]);
    shown([SYS.id, "summary"]);
    contexts.value = tree(OTHER);
    expect(offered()).toEqual(["summary:-"]);
    contexts.value = tree(W);
    expect(offered()).toEqual(["summary:library"]);
    labTouch.value = false;
    expect(offered()).toEqual(["summary:-"]);
    labTouch.value = true;
    presenting.value = true;
    orgAudience.value = { presenting: "hidden" };
    place([SYS.id, "secret"]);
    shown([SYS.id, "secret"]);
    expect(glanceNow.value.widgets.map((w) => [w.text, w.library ?? "-"])).toEqual([["", "-"]]);
  });

  it("is said in the press's own words and checked against the model on screen", () => {
    expect(parseGlanceAct(LIB)).toEqual(LIB);
    expect(parseGlanceAct({ kind: "open", target: { library: "" } })).toBeNull();
    expect(parseGlanceAct({ kind: "open", target: { library: 7 } })).toBeNull();
    expect(parseGlanceAct({ kind: "open", target: { library: "x".repeat(201) } })).toBeNull();
    const base = { audience: "open" as const, requests: [], activities: [], status: [], actions: [], nameOf: (a: string) => a };
    const row = { appId: SYS.id, widget: "summary", title: "System use", text: STOPPED };
    const live = buildGlance({ ...base, widgets: [{ ...row, text: "CPU 12%" }] });
    const stopped = buildGlance({ ...base, widgets: [{ ...row, library: true }] });
    expect(stopped.widgets[0]?.library).toBe(true);
    expect(glanceAllows(stopped, LIB)).toBe(true);
    expect(glanceAllows(live, LIB)).toBe(false); // a forged press for a row that offers nothing does nothing
    expect(glanceAllows(stopped, { kind: "open", target: { library: NOTES.id } })).toBe(false);
    expect(glanceAllows({ ...stopped, audience: "locked" }, LIB)).toBe(false);
    expect(glanceAllows(stopped, { kind: "open", target: { appId: SYS.id } })).toBe(true); // the row itself still opens the app
    // An older model with no `library` on its rows still parses, and a newer one is read by the same parser.
    expect(parseGlance(JSON.parse(JSON.stringify(live)))?.widgets[0]?.library).toBeUndefined();
    expect(parseGlance(JSON.parse(JSON.stringify(stopped)))?.widgets[0]?.library).toBe(true);
  });

  it("opens the app's own page in the Library, at what it can reach, and asks the host nothing", async () => {
    place([SYS.id, "summary"], [NOTES.id, "recent"]);
    shown([SYS.id, "summary"], [NOTES.id, "recent"]);
    noteWidgetAccess(SYS.id, { lost: ["host.metrics"], back: [] }, at);
    await settle();
    const fetches = vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetches);
    watch.mock.calls.length = 0;
    route.value = "";
    expect(await performGlanceAct(glanceNow.value, LIB, glanceEnv, "menubar")).toEqual({ ok: true });
    expect(route.value).toBe(`library/app/${SYS.id}`);
    const page = layout.value.items.find((i) => (i as { viewId?: string }).viewId === "library") as { params?: Record<string, unknown> } | undefined;
    expect(page?.params).toMatchObject({ sub: `app/${SYS.id}`, appId: SYS.id, section: "granted" });
    expect(fetches).not.toHaveBeenCalled();
    expect(watch.mock.calls.length).toBe(0);
    // Not for the row that offers nothing, nor once the area is back.
    route.value = "";
    expect(await performGlanceAct(glanceNow.value, { kind: "open", target: { library: NOTES.id } }, glanceEnv, "menubar")).toEqual({ ok: false, message: "No longer available" });
    noteWidgetAccess(SYS.id, { lost: [], back: ["host.metrics"] }, at + 1000);
    await settle();
    expect(await performGlanceAct(glanceNow.value, LIB, glanceEnv, "menubar")).toEqual({ ok: false, message: "No longer available" });
    expect(route.value).toBe("");
  });

  it("draws Open in Library on the popover's row and sends the press, and draws nothing new on an ordinary row", async () => {
    const send = vi.spyOn(presenter, "sendGlanceAct").mockResolvedValue({ ok: true });
    const root = document.createElement("div");
    document.body.append(root);
    const model = (widgets: GlanceModel["widgets"]): GlanceModel => ({ v: 1, audience: "open", requests: [], requestsMore: 0, activities: [], status: [], widgets, actions: [], counts: { requests: 0, urgent: 0, activities: 0 } });
    const buttons = () => [...root.querySelectorAll("button")].map((b) => b.textContent?.trim());
    try {
      await act(() => { render(h(StatusRow, { model: model([{ appId: NOTES.id, widget: "recent", title: "Recent notes", text: "3 new" }]) }), root); });
      expect(buttons()).not.toContain("Open in Library");
      await act(() => { render(h(StatusRow, { model: model([{ appId: SYS.id, widget: "summary", title: "System use", text: STOPPED, library: true }]) }), root); });
      expect(root.textContent).toContain(STOPPED);
      expect(root.textContent).not.toContain(SYS.id);
      const lib = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Open in Library");
      if (!lib) throw new Error("Open in Library not drawn");
      expect(lib.getAttribute("aria-label")).toBe("Open in Library: System use");
      await act(() => { lib.click(); });
      expect(send.mock.calls.map((c) => c[0])).toEqual([LIB]);
    } finally {
      act(() => render(null, root));
      root.remove();
    }
  });
});

describe("Open in Library on the glance's row lands on the areas (round one hundred and forty-five)", () => {
  const LIB_AT = { kind: "open" as const, target: { library: SYS.id, areas: ["host.metrics"] } };
  const libraryParams = () => (layout.value.items.find((i) => (i as { viewId?: string }).viewId === "library") as { params?: Record<string, unknown> } | undefined)?.params;
  const base = { audience: "open" as const, requests: [], activities: [], status: [], actions: [], nameOf: (a: string) => a };
  const row = { appId: SYS.id, widget: "summary", title: "System use", text: STOPPED };

  it("carries the ids of the areas on the stopped row only, never in its words, and drops them on put-back", async () => {
    place([SYS.id, "summary"], [NOTES.id, "recent"]);
    shown([SYS.id, "summary"], [NOTES.id, "recent"]);
    expect(glanceNow.value.widgets.map((w) => w.areas ?? "-")).toEqual(["-", "-"]);
    noteWidgetAccess(SYS.id, { lost: ["host.metrics"], back: [] }, at);
    expect(glanceNow.value.widgets.map((w) => w.areas ?? "-")).toEqual([["host.metrics"], "-"]);
    expect(glanceNow.value.widgets[0]?.text).not.toContain("host.metrics");
    noteWidgetAccess(SYS.id, { lost: [], back: ["host.metrics"] }, at + 1000);
    await settle();
    expect(glanceNow.value.widgets.map((w) => w.areas ?? "-")).toEqual(["-", "-"]);
  });

  it("names every area of a row that stopped for several", () => {
    const FEEDS = { ...SYS, id: "dev.test.feeds", manifest: { ...SYS.manifest, id: "dev.test.feeds", name: "Feeds", widgets: [def("latest", "Latest", { needs: ["net.fetch", "host.metrics"] })] } } as typeof SYS;
    apps.value = [SYS, NOTES, FEEDS];
    place([FEEDS.id, "latest"]);
    noteWidgetsRefused(FEEDS.id, ["net.fetch", "host.metrics"], at);
    expect(glanceNow.value.widgets[0]).toMatchObject({ library: true, areas: ["net.fetch", "host.metrics"] });
  });

  it("publishes areas only with library, as ids, each once and a short list", () => {
    expect(buildGlance({ ...base, widgets: [{ ...row, areas: ["host.metrics"] }] }).widgets[0]?.areas).toBeUndefined();
    expect(buildGlance({ ...base, widgets: [{ ...row, library: true, areas: ["host.metrics", "host.metrics"] }] }).widgets[0]?.areas).toEqual(["host.metrics"]);
    expect("areas" in (buildGlance({ ...base, widgets: [{ ...row, library: true, areas: [] }] }).widgets[0] ?? {})).toBe(false);
    const many = Array.from({ length: GLANCE_AREAS_MAX + 1 }, (_, i) => `a.${i}`);
    expect(buildGlance({ ...base, widgets: [{ ...row, library: true, areas: many }] }).widgets[0]).toMatchObject({ library: true });
    expect(buildGlance({ ...base, widgets: [{ ...row, library: true, areas: many }] }).widgets[0]?.areas).toBeUndefined();
  });

  it("reads the areas in the press and checks them against the row on screen", () => {
    expect(parseGlanceAct(LIB_AT)).toEqual(LIB_AT);
    expect(parseGlanceAct({ kind: "open", target: { library: SYS.id, areas: [] } })).toEqual({ kind: "open", target: { library: SYS.id } });
    // A malformed list makes the press unreadable, never a wider one.
    expect(parseGlanceAct({ kind: "open", target: { library: SYS.id, areas: "host.metrics" } })).toBeNull();
    expect(parseGlanceAct({ kind: "open", target: { library: SYS.id, areas: [7] } })).toBeNull();
    expect(parseGlanceAct({ kind: "open", target: { library: SYS.id, areas: [""] } })).toBeNull();
    expect(parseGlanceAct({ kind: "open", target: { library: SYS.id, areas: Array.from({ length: GLANCE_AREAS_MAX + 1 }, (_, i) => `a.${i}`) } })).toBeNull();
    const stopped = buildGlance({ ...base, widgets: [{ ...row, library: true, areas: ["host.metrics"] }] });
    expect(glanceAllows(stopped, LIB_AT)).toBe(true);
    expect(glanceAllows(stopped, { kind: "open", target: { library: SYS.id } })).toBe(true); // an older presenter's press still opens the page
    expect(glanceAllows(stopped, { kind: "open", target: { library: SYS.id, areas: ["net.fetch"] } })).toBe(false); // an area the row did not stop for
    expect(glanceAllows(stopped, { kind: "open", target: { library: SYS.id, areas: ["host.metrics", "net.fetch"] } })).toBe(false);
    expect(glanceAllows(buildGlance({ ...base, widgets: [{ ...row, library: true }] }), LIB_AT)).toBe(false); // an older model names none
    expect(glanceAllows(buildGlance({ ...base, widgets: [{ ...row, text: "CPU 12%" }] }), LIB_AT)).toBe(false);
    expect(glanceAllows({ ...stopped, audience: "locked" }, LIB_AT)).toBe(false);
    expect(parseGlance(JSON.parse(JSON.stringify(stopped)))?.widgets[0]?.areas).toEqual(["host.metrics"]);
  });

  it("opens the app's page at those areas, asks the host nothing, and refuses once they are back", async () => {
    place([SYS.id, "summary"]);
    shown([SYS.id, "summary"]);
    noteWidgetAccess(SYS.id, { lost: ["host.metrics"], back: [] }, at);
    await settle();
    const fetches = vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetches);
    route.value = "";
    expect(await performGlanceAct(glanceNow.value, LIB_AT, glanceEnv, "menubar")).toEqual({ ok: true });
    expect(route.value).toBe(`library/app/${SYS.id}`);
    expect(libraryParams()).toMatchObject({ sub: `app/${SYS.id}`, appId: SYS.id, section: "granted", areas: ["host.metrics"] });
    expect(fetches).not.toHaveBeenCalled();
    noteWidgetAccess(SYS.id, { lost: [], back: ["host.metrics"] }, at + 1000);
    await settle();
    route.value = "";
    expect(await performGlanceAct(glanceNow.value, LIB_AT, glanceEnv, "menubar")).toEqual({ ok: false, message: "No longer available" });
    expect(route.value).toBe("");
  });

  it("the popover's Open in Library sends the row's areas", async () => {
    const send = vi.spyOn(presenter, "sendGlanceAct").mockResolvedValue({ ok: true });
    const root = document.createElement("div");
    document.body.append(root);
    const model: GlanceModel = { v: 1, audience: "open", requests: [], requestsMore: 0, activities: [], status: [], actions: [], counts: { requests: 0, urgent: 0, activities: 0 },
      widgets: [{ ...row, library: true, areas: ["host.metrics"] }] };
    try {
      await act(() => { render(h(StatusRow, { model }), root); });
      expect(root.textContent).not.toContain("host.metrics");
      const lib = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Open in Library");
      if (!lib) throw new Error("Open in Library not drawn");
      await act(() => { lib.click(); });
      expect(send.mock.calls.map((c) => c[0])).toEqual([LIB_AT]);
    } finally {
      act(() => render(null, root));
      root.remove();
    }
  });
});
