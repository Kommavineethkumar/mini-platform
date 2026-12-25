// @vitest-environment happy-dom
// "What this can lead to" on the real shell state: an app says what the person finished, one tip comes with one button, the button does
// it with an Undo, and someone who has it already never sees it.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "./AppFrame";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, bootstrap } from "../api/client";
import { applyProactiveSettings } from "../state/proactive";
import { noteBundledApps, resetBundledAppsForTest } from "../state/bundledApps";
import { FirstHintMount } from "./FirstHint";
import { runMoment, tipRows } from "./momentActions";
import { heardFirstDone } from "./nextSteps";
import { dismissHint, resetFirstHintsForTest, setTipsOff } from "../state/firstHints";
import { launcher, wireLauncher } from "../state/launcher";
import { momentMemory, resetMomentsForTest, wireMoments } from "../state/moments";
import { QUIET_START_MS } from "../state/momentsModel";
import { resetOpenAppsForTest, wireOpenApps } from "../state/openApps";
import { emptyLayout } from "../state/layout";
import { apps, boot, contexts, layout, onboarded, openView, paletteOpen, toasts, winW } from "../state/store";
import { usageInfo } from "../state/usage";

const TRIPS = "dev.mini.trips", BOARD = "dev.mini.teamboard", BILLS = "dev.mini.bills", SCHEDULE = "dev.mini.schedule", DASH = "dev.mini.dashboard";
const app = (id: string, name: string, actions: string[] = [], enabled = true) => ({ id, enabled, scope: { kind: "user" }, manifest: { name, entry: { ui: "index.html" }, actions: actions.map((a) => ({ id: a })), views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const schedule = (enabled = true) => app(SCHEDULE, "Schedule", ["schedule.dates.from.v1"], enabled);
const START = [app(TRIPS, "Trips"), app(BOARD, "Board"), app(BILLS, "Bills"), app(DASH, "Dashboard", ["dashboard.tile.remove.v1"])];
const opens = (...of: [string, number][]) => ({ enabled: true, proactive: true, windowDays: 30, apps: of.map(([a, n]) => ({ app: a, opens: n, actions: [] })) }) as never;

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});

let root: HTMLDivElement;
let answers: Record<string, (input: Record<string, unknown>) => unknown>;
let did: [string, unknown][];
const chip = () => root.querySelector<HTMLElement>(".first-hint.moment");
const press = async () => { const b = chip()?.querySelector<HTMLButtonElement>("button.btn"); if (!b) throw new Error("no button"); await act(async () => { b.click(); }); await flush(); };
const flush = () => act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); });
const say = async (from: string, m: Parameters<typeof heardFirstDone>[1]) => { await act(async () => { await heardFirstDone(from, m); }); await flush(); };
const trip = () => say(TRIPS, { what: "trip.dates", id: "t1", day: "2027-05-03" });
const front = (id: string) => act(async () => { openView({ appId: id }); });
const last = () => toasts.value.at(-1);

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 24, 10).getTime() });
  vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  did = []; answers = { "schedule.dates.from.v1": () => ({ on: false }), "dashboard.widgets.list.v1": () => ({ widgets: [] }), "dashboard.tile.add.v1": () => ({ id: "tile1" }) };
  vi.spyOn(api, "invoke").mockImplementation(async ({ action, input }) => { did.push([action, input]); return { status: "ok", output: answers[action]?.(input as Record<string, unknown>) ?? {} } as never; });
  vi.spyOn(api, "settings").mockResolvedValue({ labsAppDates: false });
  vi.spyOn(api, "saveSettings").mockImplementation(async (a, s) => { did.push([`settings ${a}`, s]); return {} as never; });
  vi.spyOn(api, "usage").mockImplementation(async () => usageInfo.peek() ?? opens());
  localStorage.clear(); sessionStorage.clear();
  boot.value = { state: "ready" }; onboarded.value = true;
  contexts.value = { local: [{ id: "w", name: "W" }], accounts: [], active: { workspace: "w" } } as never;
  apps.value = [...START, schedule()];
  usageInfo.value = opens();
  noteBundledApps([{ packageId: SCHEDULE, version: "1.0.0", source: "local", name: "Schedule" }] as never);
  layout.value = emptyLayout(); toasts.value = []; winW.value = 1400;
  launcher.replacePinned(null); paletteOpen.value = false; applyProactiveSettings({});
  resetFirstHintsForTest(); resetOpenAppsForTest(); wireOpenApps(); wireLauncher();
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => { render(h(FirstHintMount, {}), root); });
  resetMomentsForTest(); wireMoments(runMoment); vi.setSystemTime(Date.now() + QUIET_START_MS);
  await front(TRIPS);
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove();
  resetMomentsForTest(); resetFirstHintsForTest(); resetOpenAppsForTest(); resetBundledAppsForTest(); setTipsOff(false);
  usageInfo.value = null;
  vi.useRealTimers(); vi.restoreAllMocks();
});

describe("a trip with days", () => {
  it("offers to show them in Schedule, does it in one press, and takes it back", async () => {
    await trip();
    expect(chip()?.textContent).toContain("Your trip's days can stand in your week");
    expect(chip()?.querySelector(".btn")?.textContent).toBe("Show them in Schedule");
    did = [];
    await press();
    expect(chip()).toBeNull();
    expect(did).toEqual([["schedule.dates.from.v1", { app: TRIPS, show: true }], [`settings ${SCHEDULE}`, { labsAppDates: true }]]);
    expect(layout.value.items.find((i) => i.appId === SCHEDULE)?.params).toMatchObject({ day: "2027-05-03" });
    expect(last()).toMatchObject({ text: "Schedule shows the days of your trips.", action: "Undo", undo: true });
    did = [];
    last()?.onAction?.(); await flush();
    expect(did).toEqual([["schedule.dates.from.v1", { app: TRIPS, show: false }], [`settings ${SCHEDULE}`, { labsAppDates: false }]]);
  });
  it("comes once: closed or used, it never shows again, and nothing else shows that day", async () => {
    await trip();
    act(() => dismissHint());
    await trip();
    expect(chip()).toBeNull();
    expect(momentMemory.value.shown).toEqual(["nextTrip"]);
    await front(BILLS);
    await say(BILLS, { what: "bills.few" });
    expect(chip()).toBeNull();
    vi.setSystemTime(Date.now() + 86_400_000);
    await say(BILLS, { what: "bills.few" });
    expect(chip()?.dataset.hint).toBe("nextBills");
  });
  it("is not offered to someone whose Schedule shows them, who knows both apps, or who turned Schedule off", async () => {
    answers["schedule.dates.from.v1"] = () => ({ on: true });
    await trip();
    expect(chip()).toBeNull();
    answers["schedule.dates.from.v1"] = () => ({ on: false });
    usageInfo.value = opens([TRIPS, 6], [SCHEDULE, 9]);
    await trip();
    expect(chip()).toBeNull();
    usageInfo.value = opens([TRIPS, 6], [SCHEDULE, 2]);
    apps.value = [...START, schedule(false)];
    await trip();
    expect(chip()).toBeNull();
    apps.value = [...START, schedule()];
    await trip();
    expect(chip()).not.toBeNull();
  });
  it("goes when the trip is undone or another app comes to the front", async () => {
    await trip();
    await say(TRIPS, { what: "trip.dates", gone: true });
    expect(chip()).toBeNull();
    // Only Trips can say so.
    localStorage.clear(); resetMomentsForTest(); wireMoments(runMoment); vi.setSystemTime(Date.now() + QUIET_START_MS);
    await say(BILLS, { what: "trip.dates" });
    expect(chip()).toBeNull();
    await trip();
    expect(chip()).not.toBeNull();
    await front(BILLS);
    expect(chip()).toBeNull();
  });
  it("adds Schedule first when it is not here, and the button says so", async () => {
    apps.value = START;
    const install = vi.spyOn(api, "install").mockImplementation(async () => ({ status: "installed" }) as never);
    vi.stubGlobal("fetch", async (url: string) => new Response(JSON.stringify(/\/apps\?/.test(String(url)) ? [...START, schedule()] : {}), { status: 200, headers: { "content-type": "application/json" } }));
    await trip();
    expect(install).not.toHaveBeenCalled();
    expect(chip()?.querySelector(".btn")?.textContent).toBe("Add Schedule and show them there");
    await press();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    await vi.waitFor(() => expect(last()?.text).toBe("Schedule shows the days of your trips."));
    expect(install).toHaveBeenCalledTimes(1);
  });
});

describe("the others", () => {
  it("puts an hour for a project in the week, says when, and takes it back", async () => {
    answers["schedule.time.open.v1"] = () => ({ times: [{ start: "2026-12-25T10:00", end: "2026-12-25T11:00" }], now: "" });
    answers["schedule.event.create.v1"] = () => ({ created: true, undo: { action: "schedule.event.undo.v1", input: { id: "e", version: 1 } } });
    await front(BOARD);
    await say(BOARD, { what: "project.made", id: "ms", name: "Garden" });
    expect(chip()?.textContent).toContain("“Garden”");
    did = [];
    await press();
    expect(did.at(-1)).toEqual(["schedule.event.create.v1", { title: "Garden", date: "2026-12-25", time: "10:00", minutes: 60 }]);
    expect(last()?.text).toMatch(/^An hour in Schedule: Fri.*10:00/);
    last()?.onAction?.(); await flush();
    expect(did.at(-1)).toEqual(["schedule.event.undo.v1", { id: "e", version: 1 }]);
  });
  it("puts the bills on the Dashboard, and not twice", async () => {
    await front(BILLS);
    answers["dashboard.widgets.list.v1"] = () => ({ widgets: [{ source: `${BILLS} widget upcoming` }] });
    await say(BILLS, { what: "bills.few" });
    expect(chip()).toBeNull();
    answers["dashboard.widgets.list.v1"] = () => ({ widgets: [] });
    await say(BILLS, { what: "bills.few" });
    await press();
    expect(did).toContainEqual(["dashboard.tile.add.v1", { kind: "widget", app: BILLS, widget: "upcoming", size: "m" }]);
    last()?.onAction?.(); await flush();
    expect(did.at(-1)).toEqual(["dashboard.tile.remove.v1", { ids: ["tile1"] }]);
  });
  it("lists one that showed under Tips so far, and never one that did not", async () => {
    expect([...tipRows().seen, ...tipRows().now].some((r) => r.id.startsWith("next"))).toBe(false);
    await trip();
    expect(tipRows().seen.map((r) => [r.id, r.action?.label])).toEqual([["nextTrip", "Show them in Schedule"]]);
  });
});
