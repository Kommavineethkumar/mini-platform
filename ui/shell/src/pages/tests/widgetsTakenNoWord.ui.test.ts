// @vitest-environment happy-dom
// What it can touch, round one hundred and twenty-one: a widget refused for want of a grant taken back with no word. Round one
// hundred and nine stopped a shell-drawn widget once the person's own revoke sent its word, and round one hundred and eighteen
// had the menu bar's glance say why; but access taken back with no word (in another window, by a policy) still reached the card
// as the host's raw refusal with Retry. Now a refusal that names an area the widget declared makes the shell read the app's
// grants once: not held, the same record is kept (with "earlier" in place of a time), the widget stops asking, its card says so
// with Open in Library and the glance says why; still held, or an area it did not declare, the ordinary error stays.
// The real sidebar and glance model, a fake host.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "../../frame/AppFrame";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp, WidgetState } from "@mini/types";
import { api, bootstrap, HostError } from "../../api/client";
import { apps, contexts, eventTaps, route } from "../../state/store";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { GLANCE_TEXT_MAX } from "../../state/glanceModel";
import { glanceWidgets } from "../../state/glanceBoot";
import { EMPTY_MENUBAR, menubarPrefs } from "../../state/menubarPrefs";
import { readWidget, sidebarWidgets, topbarWidgets, unwatchWidgets, widgetNow, widgetStates, wireWidgets } from "../../state/widgets";
import { instanceKey } from "../../state/widgetsModel";
import {
  checkWidgetRefusal, noteWidgetAccess, noteWidgetRefused, refusedNeed, resetWidgetsTakenForTest, takenGlanceText, takenWidgetText, widgetsTaken,
} from "../../state/widgetsTaken";
import { SidebarWidgets } from "../../frame/sidebar/Widgets";
import { tellAccess } from "../../frame/touchTold";
import { clock } from "../common/format";

/** A time of day as this computer writes it: "3:32 PM" or "15:32". */
const hm = (h: number, m: number): string => clock(new Date(2026, 0, 5, h, m).getTime());

vi.mock("../../frame/voice/IslandHost", () => ({ IslandHost: () => null }));

const chart = { kind: "chart", title: "System use", subtitle: "Mini: 12% CPU · 640 MB memory", series: [{ name: "CPU", points: [[1, 2], [2, 3]] }], glance: { text: "CPU 12%", icon: "cpu" } };
const def = (id: string, title: string, o: Record<string, unknown> = {}) => ({ id, title, action: `${id}.read`, sizes: ["s", "m"], defaultSize: "s", refreshSec: 30, placements: ["sidebar", "topbar", "menubar", "dashboard"], ...o });
const app = (id: string, name: string, widgets: unknown[]): InstalledApp => ({
  id, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id, name, version: "1.0.0", entry: { worker: "w.js" }, views: [{ id: "main", title: name, slots: ["full-page"] }], capabilities: [], widgets,
    actions: widgets.map((w) => ({ id: (w as { action: string }).action, title: "x", sideEffect: "none", handler: "worker" })) },
}) as unknown as InstalledApp;

const SYS = app("dev.mini.sysmon", "System Monitor", [def("summary", "System use", { needs: ["host.metrics"] }), def("groups", "Biggest users", { needs: ["host.metrics"] })]);
const NOTES = app("dev.test.notes", "Notes", [def("recent", "Recent notes"), def("shared", "Shared notes", { needs: ["net.fetch"] })]);
const W = { workspace: "w" };
const OTHER = { workspace: "x" };
const tree = (active: object) => ({ local: [{ id: "w", name: "W" }, { id: "x", name: "X" }], accounts: [], active }) as never;
const REFUSED = "System Monitor has not been allowed to use host.metrics.";
const NOTES_REFUSED = "Notes has not been allowed to use host.metrics.";
const HELD = [{ id: "g1", capability: "host.metrics", decision: "allow" }];

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});

let root: HTMLDivElement;
let watch: { mock: { calls: unknown[][] }; mockClear: () => void };
let read: ReturnType<typeof vi.fn>;
let grants: ReturnType<typeof vi.fn>;
/** Which apps' reads the host refuses, and with what words. */
let refusing: Record<string, string> = {};
const updatedAt = new Date(2026, 11, 13, 15, 31).getTime();
const st = (appId: string, widget: string, o: Partial<WidgetState> = {}): WidgetState => ({ key: instanceKey(appId, widget), appId, widget, status: "ok", data: chart as never, updatedAt, refreshSec: 30, effectiveRefreshSec: 30, throttled: false, visible: true, ...o });
const answer = (appId: string, widget: string): WidgetState => {
  const words = refusing[appId];
  return words ? st(appId, widget, { status: "error", error: words }) : st(appId, widget);
};

beforeEach(() => {
  // One afternoon, pinned so "today" holds on any day and at any hour (round one hundred and nine's line says "Not updated
  // since 15:31." only while 15:31 is today). Only Date is faked, and it moves with real time, because a recheck keeps a
  // record made in the same millisecond its read started; widgetNow, read once when its module loaded, is set to it too.
  vi.useFakeTimers({ toFake: ["Date"], now: updatedAt + 29 * 60_000, shouldAdvanceTime: true, advanceTimeDelta: 1 });
  widgetNow.value = Date.now();
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  resetLabsForTest();
  labTouch.value = true;
  resetWidgetsTakenForTest();
  refusing = {};
  root = document.createElement("div"); document.body.appendChild(root);
  contexts.value = tree(W);
  apps.value = [SYS, NOTES];
  sidebarWidgets.value = []; topbarWidgets.value = []; widgetStates.value = {};
  menubarPrefs.value = EMPTY_MENUBAR;
  read = vi.fn(async (appId: string, widget: string) => answer(appId, widget));
  grants = vi.fn(async () => []);
  watch = vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 1 });
  vi.spyOn(api, "widgetRead").mockImplementation(read as never);
  vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
  vi.spyOn(api, "grants").mockImplementation(grants as never);
  wireWidgets();
});
afterEach(async () => {
  vi.useRealTimers();
  act(() => { render(null, root); });
  root.remove();
  await unwatchWidgets("sidebar");
  await unwatchWidgets("menubar");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetWidgetsTakenForTest();
  resetLabsForTest();
  menubarPrefs.value = EMPTY_MENUBAR;
  apps.value = [];
  contexts.value = null;
});

const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const button = (el: Element, label: string) => Array.from(el.querySelectorAll("button")).find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const lastWatch = (holder: string) => [...watch.mock.calls].reverse().find((c) => c[0] === holder)?.[1] as { app: string; widget: string }[] | undefined;
const keys = (list: { app: string; widget: string }[] | undefined) => (list ?? []).map((w) => `${w.app}/${w.widget}`);
const tap = (ev: Record<string, unknown>) => { for (const t of eventTaps) t({ at: Date.now(), ...ev } as never); };
/** An element the test expects; fails with its selector when it is not there. */
function must<T extends Element>(el: T | null | undefined, what: string): T {
  if (!el) throw new Error(`expected ${what}`);
  return el;
}
const mountSidebar = async (list: { id: string; app: string; widget: string }[]) => {
  sidebarWidgets.value = list;
  await act(async () => { render(h(SidebarWidgets, {}), root); });
  await settle();
};

describe("which refusals are read as an area taken back", () => {
  it("names a declared area only from a refusal for want of a grant", () => {
    expect(refusedNeed(["host.metrics"], { text: REFUSED })).toBe("host.metrics");
    expect(refusedNeed(["host.metrics"], { text: "dev.mini.sysmon is not granted host.metrics" })).toBe("host.metrics");
    expect(refusedNeed(["host.metrics"], { text: "Nope", code: "capability_not_granted", detail: { capability: "host.metrics" } })).toBe("host.metrics");
    expect(refusedNeed(["host.metrics", "net.fetch"], { text: "Notes has not been allowed to use net.fetch." })).toBe("net.fetch");
    // An area the widget did not declare, another error, a refusal naming no area, or no needs at all: not followed.
    expect(refusedNeed(["host.metrics"], { text: "System Monitor has not been allowed to use host.fs." })).toBeUndefined();
    expect(refusedNeed(["host.metrics"], { text: "Nope", code: "capability_not_granted", detail: { capability: "host.fs" } })).toBeUndefined();
    expect(refusedNeed(["host.metrics"], { text: "host.metrics took longer than 5 s" })).toBeUndefined();
    expect(refusedNeed(["host.metrics"], { text: "This widget did not ask for host.fs. A widget can use only the capabilities in its \"needs\"." })).toBeUndefined();
    expect(refusedNeed(["host.metrics"], { text: "You are not allowed to do that." })).toBeUndefined();
    expect(refusedNeed(["host.metrics"], { text: "Not allowed to use host.metricsx." })).toBeUndefined();
    expect(refusedNeed([], { text: REFUSED })).toBeUndefined();
    expect(refusedNeed(["host.metrics"], { text: null })).toBeUndefined();
  });

  it("words: earlier in place of a time, on the card and in the glance", () => {
    const at = new Date(2026, 11, 13, 15, 32).getTime();
    expect(takenWidgetText({ cap: "host.metrics", at, noWord: true }, "System Monitor", updatedAt, at + 60_000))
      .toBe(`Mini's resource use was taken back from System Monitor earlier, so this widget stopped asking. Not updated since ${hm(15, 31)}.`);
    expect(takenWidgetText({ cap: "host.metrics", at, noWord: true }, "System Monitor", null, at))
      .toBe("Mini's resource use was taken back from System Monitor earlier, so this widget stopped asking.");
    expect(takenGlanceText({ cap: "host.metrics", at, noWord: true }, "System Monitor", GLANCE_TEXT_MAX, at))
      .toBe("Stopped: Mini's resource use was taken back from System Monitor earlier.");
    const long = "A".repeat(65);
    const line = takenGlanceText({ cap: "host.metrics", at, noWord: true }, long, GLANCE_TEXT_MAX, at);
    expect(line).toBe(`Stopped: Mini's resource use was taken back from ${long}.`);
    expect(line.length).toBeLessThanOrEqual(GLANCE_TEXT_MAX);
  });

  it("keeps a record heard with no word only once, never over one with a time, and nothing with the switch off", () => {
    noteWidgetRefused(SYS.id, "host.metrics", 1000);
    noteWidgetRefused(SYS.id, "host.metrics", 2000);
    expect(widgetsTaken.value).toEqual([{ appId: SYS.id, cap: "host.metrics", at: 1000, where: W, noWord: true }]);
    // The person's own word replaces it with a time; a later refusal leaves that one as it is.
    noteWidgetAccess(SYS.id, { lost: ["host.metrics"], back: [] }, 3000);
    noteWidgetRefused(SYS.id, "host.metrics", 4000);
    expect(widgetsTaken.value).toEqual([{ appId: SYS.id, cap: "host.metrics", at: 3000, where: W }]);
    resetWidgetsTakenForTest();
    labTouch.value = false;
    noteWidgetRefused(SYS.id, "host.metrics", 5000);
    expect(widgetsTaken.value).toEqual([]);
  });
});

describe("a widget refused with no word stops asking calmly", () => {
  it("reads the grants once, stops asking, and says why with Open in Library in place of the raw refusal", async () => {
    refusing = { [SYS.id]: REFUSED };
    await mountSidebar([{ id: "a", app: SYS.id, widget: "summary" }, { id: "b", app: SYS.id, widget: "groups" }, { id: "c", app: NOTES.id, widget: "recent" }]);
    // Both widgets were refused at once; one read of System Monitor's grants answered both.
    expect(grants.mock.calls).toEqual([[SYS.id]]);
    expect(widgetsTaken.value).toEqual([expect.objectContaining({ appId: SYS.id, cap: "host.metrics", where: W, noWord: true })]);
    expect(keys(lastWatch("sidebar"))).toEqual([`${NOTES.id}/recent`]);
    const card = must(root.querySelector<HTMLElement>(`[data-widget="${SYS.id}/summary"]`), "the System use card");
    const line = must(card.querySelector<HTMLElement>("[data-widget-taken]"), "the taken line");
    expect(line.getAttribute("role")).toBe("status");
    expect(line.textContent).toContain(`Mini's resource use was taken back from System Monitor earlier, so this widget stopped asking. Not updated since ${hm(15, 31)}.`);
    expect(card.textContent).toContain("Mini: 12% CPU");
    expect(root.textContent).not.toContain("Could not refresh");
    expect(root.textContent).not.toContain("has not been allowed");
    expect(button(card, "Retry")).toBeUndefined();
    // Nothing reads it now: the host's word that it changed passes it by, and the grants are not read again.
    read.mockClear();
    tap({ type: "widget.changed", appId: SYS.id, widget: "summary", key: "k" });
    await settle();
    expect(read).not.toHaveBeenCalled();
    expect(grants).toHaveBeenCalledTimes(1);
    // Open in Library opens System Monitor's page and asks the host nothing.
    watch.mockClear();
    await act(async () => { must(button(line, "Open in Library"), "Open in Library").click(); });
    expect(route.value).toBe(`library/app/${SYS.id}`);
    expect(read).not.toHaveBeenCalled();
    expect(watch).not.toHaveBeenCalled();
  });

  it("keeps the ordinary error when the grants show the area still held, or cannot be read", async () => {
    refusing = { [SYS.id]: REFUSED };
    grants.mockResolvedValue(HELD);
    await mountSidebar([{ id: "a", app: SYS.id, widget: "summary" }]);
    expect(grants).toHaveBeenCalledWith(SYS.id);
    expect(widgetsTaken.value).toEqual([]);
    expect(keys(lastWatch("sidebar"))).toEqual([`${SYS.id}/summary`]);
    const card = must(root.querySelector<HTMLElement>(`[data-widget="${SYS.id}/summary"]`), "the card");
    expect(card.textContent).toContain(`Could not refresh: ${REFUSED}`);
    expect(button(card, "Retry")).toBeDefined();
    expect(card.querySelector("[data-widget-taken]")).toBeNull();
    // A failed read of the grants ends nothing either.
    grants.mockRejectedValue(new Error("offline"));
    await act(async () => { await readWidget({ app: SYS.id, widget: "summary" }, true); });
    expect(widgetsTaken.value).toEqual([]);
    expect(card.textContent).toContain("Could not refresh");
  });

  it("leaves a refusal for an area the widget did not declare, and a widget that declares none, as ordinary errors", async () => {
    refusing = { [SYS.id]: "System Monitor has not been allowed to use host.fs.", [NOTES.id]: NOTES_REFUSED };
    await mountSidebar([{ id: "a", app: SYS.id, widget: "summary" }, { id: "b", app: NOTES.id, widget: "recent" }, { id: "c", app: NOTES.id, widget: "shared" }]);
    expect(grants).not.toHaveBeenCalled();
    expect(widgetsTaken.value).toEqual([]);
    expect(keys(lastWatch("sidebar"))).toEqual([`${SYS.id}/summary`, `${NOTES.id}/recent`, `${NOTES.id}/shared`]);
    expect(root.querySelectorAll("[data-widget-taken]")).toHaveLength(0);
    expect(root.textContent).toContain("Could not refresh");
  });

  it("reads a refused read the same way", async () => {
    read.mockImplementation(async (appId: string, widget: string) => {
      if (appId === SYS.id) throw new HostError(403, { code: "capability_not_granted", message: REFUSED } as never);
      return st(appId, widget);
    });
    await mountSidebar([{ id: "a", app: SYS.id, widget: "summary" }]);
    expect(grants.mock.calls).toEqual([[SYS.id]]);
    expect(lastWatch("sidebar")).toEqual([]);
    expect(root.querySelector("[data-widget-taken]")?.textContent).toContain("was taken back from System Monitor earlier");
    expect(root.textContent).not.toContain("Could not refresh");
  });

  it("asks again and reads at once when it is put back, by the word or by the grants after the host's word", async () => {
    refusing = { [SYS.id]: REFUSED };
    await mountSidebar([{ id: "a", app: SYS.id, widget: "summary" }]);
    expect(lastWatch("sidebar")).toEqual([]);
    // The person's put-back from a map.
    refusing = {};
    read.mockClear();
    await tellAccess(SYS.id, [], ["host.metrics"], 20);
    await settle();
    expect(widgetsTaken.value).toEqual([]);
    expect(keys(lastWatch("sidebar"))).toEqual([`${SYS.id}/summary`]);
    expect(read).toHaveBeenCalledWith(SYS.id, "summary", undefined, true);
    expect(root.querySelector("[data-widget-taken]")).toBeNull();
    // Taken again with no word, then a newer yes: the grants read after the host's word end it.
    refusing = { [SYS.id]: REFUSED };
    await act(async () => { await readWidget({ app: SYS.id, widget: "summary" }, true); });
    await settle();
    expect(lastWatch("sidebar")).toEqual([]);
    refusing = {};
    grants.mockResolvedValue(HELD);
    read.mockClear();
    await new Promise((r) => setTimeout(r, 2));
    tap({ type: "trust.changed" });
    await settle();
    expect(widgetsTaken.value).toEqual([]);
    expect(keys(lastWatch("sidebar"))).toEqual([`${SYS.id}/summary`]);
    expect(read).toHaveBeenCalledWith(SYS.id, "summary", undefined, true);
    expect(root.querySelector("[data-widget-taken]")).toBeNull();
    expect(root.textContent).not.toContain("Could not refresh");
  });

  it("says why in the menu bar's glance", async () => {
    refusing = { [SYS.id]: REFUSED };
    menubarPrefs.value = { ...EMPTY_MENUBAR, widgets: [{ app: SYS.id, widget: "summary" }, { app: NOTES.id, widget: "recent" }] };
    await mountSidebar([{ id: "a", app: SYS.id, widget: "summary" }]);
    const rows = glanceWidgets.value.map((w) => `${w.title}: ${w.text}`);
    expect(rows[0]).toBe("System use: Stopped: Mini's resource use was taken back from System Monitor earlier.");
    expect(rows[1]).not.toContain("Stopped");
  });

  it("changes nothing with the switch off, and holds only in the context it was found in", async () => {
    labTouch.value = false;
    refusing = { [SYS.id]: REFUSED };
    await mountSidebar([{ id: "a", app: SYS.id, widget: "summary" }]);
    expect(grants).not.toHaveBeenCalled();
    expect(widgetsTaken.value).toEqual([]);
    expect(root.textContent).toContain("Could not refresh");
    labTouch.value = true;
    await act(async () => { await readWidget({ app: SYS.id, widget: "summary" }, true); });
    await settle();
    expect(lastWatch("sidebar")).toEqual([]);
    // Another context: the record does not hold there, and the widget asks again (refused there too, it is looked at there).
    refusing = {};
    contexts.value = tree(OTHER);
    await settle();
    expect(keys(lastWatch("sidebar"))).toEqual([`${SYS.id}/summary`]);
    expect(root.querySelector("[data-widget-taken]")).toBeNull();
    contexts.value = tree(W);
    await settle();
    expect(lastWatch("sidebar")).toEqual([]);
  });

  it("drops the answer when the context changes while the grants are read", async () => {
    let give: (g: never[]) => void = () => undefined;
    const slow = vi.fn(() => new Promise<never[]>((r) => { give = r; }));
    const pending = checkWidgetRefusal({ app: SYS.id, widget: "summary" }, { text: REFUSED }, slow);
    // A second refusal while the first read runs shares it.
    const again = checkWidgetRefusal({ app: SYS.id, widget: "groups" }, { text: REFUSED }, slow);
    expect(slow).toHaveBeenCalledTimes(1);
    contexts.value = tree(OTHER);
    give([]);
    expect(await pending).toBe(false);
    expect(await again).toBe(false);
    expect(widgetsTaken.value).toEqual([]);
  });
});
