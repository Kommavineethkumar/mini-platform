// @vitest-environment happy-dom
// What it can touch, round one hundred and thirty-nine: a refusal whose words name no area. Round one hundred and twenty-one
// stopped a widget refused for want of a grant taken back with no word, but only when the host's words named the area; a
// refusal that named none ("This app is not allowed to do that.", or a refused read with only its code) stayed a raw error with
// Retry. Now the shell falls back on the widget's declared `needs`: it reads the app's grants once and, when exactly one
// declared area is no longer held, stops the widget exactly as round one hundred and twenty-one; when none or more than one
// could be it, the error stays in plain words with no codes or ids. The real sidebar and glance model, a fake host.
//
// Round one hundred and forty-two: when more than one declared area is not held, the card names them all in plain names (at
// most three), with Open in Library; a record heard with no word is kept for each, so the widget stops asking, and putting
// back any one of them ends them all, so it is read at once.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "../../frame/AppFrame";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp, WidgetState } from "@mini/types";
import { api, bootstrap, HostError } from "../../api/client";
import { apps, contexts, eventTaps, route } from "../../state/store";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { glanceWidgets } from "../../state/glanceBoot";
import { EMPTY_MENUBAR, menubarPrefs } from "../../state/menubarPrefs";
import { readWidget, sidebarWidgets, topbarWidgets, unwatchWidgets, widgetNow, widgetStates, wireWidgets } from "../../state/widgets";
import { instanceKey } from "../../state/widgetsModel";
import {
  checkWidgetRefusal, missingNeed, missingNeeds, noteWidgetsRefused, plainRefusal, refusedWithoutArea, resetWidgetsTakenForTest, takenChipNote,
  takenGlanceText, takenOf, takenWidgetText, WIDGET_REFUSED_PLAIN, widgetsTaken,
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
const NOTES = app("dev.test.notes", "Notes", [def("recent", "Recent notes")]);
const FEEDS = app("dev.test.feeds", "Feeds", [def("both", "Feeds and use", { needs: ["net.fetch", "host.metrics"] }), def("kept", "Saved feeds", { needs: ["storage.kv", "net.fetch"] })]);
const DESK = app("dev.test.desk", "Desk", [def("all", "Everything", { needs: ["host.fs", "host.git", "net.fetch", "host.metrics", "collab.messages"] })]);
const W = { workspace: "w" };
const OTHER = { workspace: "x" };
const tree = (active: object) => ({ local: [{ id: "w", name: "W" }, { id: "x", name: "X" }], accounts: [], active }) as never;
/** The host's refusal words when they name no area. */
const NO_AREA = "This app is not allowed to do that.";
const HELD = [{ id: "g1", capability: "host.metrics", decision: "allow" }];
const PLAIN = `Could not refresh: ${WIDGET_REFUSED_PLAIN}`;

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
  apps.value = [SYS, NOTES, FEEDS, DESK];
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

describe("which refusals name no area, and which area it must have been", () => {
  it("reads a refusal for want of a grant that names no area, and leaves one that names an area to round 121", () => {
    expect(refusedWithoutArea({ text: NO_AREA })).toBe(true);
    expect(refusedWithoutArea({ text: "That permission has not been granted." })).toBe(true);
    expect(refusedWithoutArea({ text: "capability_not_granted", code: "capability_not_granted" })).toBe(true);
    expect(refusedWithoutArea({ text: "", code: "capability_not_granted", detail: {} })).toBe(true);
    // An area named in the words or the detail, declared or not: not this round's.
    expect(refusedWithoutArea({ text: "System Monitor has not been allowed to use host.metrics." })).toBe(false);
    expect(refusedWithoutArea({ text: "System Monitor has not been allowed to use host.fs." })).toBe(false);
    expect(refusedWithoutArea({ text: "System Monitor has not been allowed to use vault." })).toBe(false);
    expect(refusedWithoutArea({ text: "Nope", code: "capability_not_granted", detail: { capability: "host.metrics" } })).toBe(false);
    // Another error, or none.
    expect(refusedWithoutArea({ text: "That took too long and was stopped." })).toBe(false);
    expect(refusedWithoutArea({ text: null })).toBe(false);
  });

  it("finds the one declared area no longer held, and nothing when none or more than one could be it", () => {
    expect(missingNeed(["host.metrics"], [])).toBe("host.metrics");
    expect(missingNeed(["net.fetch", "host.metrics"], [{ capability: "net.fetch", decision: "allow" }])).toBe("host.metrics");
    expect(missingNeed(["host.metrics"], [{ capability: "host.metrics", decision: "deny" }])).toBe("host.metrics");
    expect(missingNeed(["host.metrics", "host.metrics"], [])).toBe("host.metrics");
    // An area every app holds without asking is never the one missing.
    expect(missingNeed(["storage.kv", "net.fetch"], [])).toBe("net.fetch");
    expect(missingNeed(["host.metrics"], HELD as never)).toBeUndefined();
    expect(missingNeed(["net.fetch", "host.metrics"], [])).toBeUndefined();
    expect(missingNeed([], [])).toBeUndefined();
  });

  it("gives plain words only with the switch on, and only for a refusal that names no area", () => {
    expect(plainRefusal({ text: NO_AREA })).toBe("Mini can't read this widget's data right now.");
    // Today's host says it in words, with no id: which area it was is found from the grants, and the card keeps the host's sentence.
    const said = "System Monitor is not allowed to see Mini's own resource use. You can allow it on System Monitor's page in the Library.";
    expect(refusedWithoutArea({ text: said })).toBe(true);
    expect(refusedWithoutArea({ text: said, code: "capability_not_granted", detail: { capability: "host.metrics" } })).toBe(false);
    expect(plainRefusal({ text: said })).toBeUndefined();
    expect(plainRefusal({ text: "System Monitor has not been allowed to use host.metrics." })).toBeUndefined();
    expect(plainRefusal({ text: "That took too long and was stopped." })).toBeUndefined();
    labTouch.value = false;
    expect(plainRefusal({ text: NO_AREA })).toBeUndefined();
  });

  it("lists every declared area not held, in the order declared, leaving out one every app holds", () => {
    expect(missingNeeds(["net.fetch", "storage.kv", "host.metrics"], [])).toEqual(["net.fetch", "host.metrics"]);
    expect(missingNeeds(["net.fetch", "host.metrics"], [{ capability: "net.fetch", decision: "allow" }])).toEqual(["host.metrics"]);
    expect(missingNeeds(["host.metrics"], [{ capability: "host.metrics", decision: "allow" }])).toEqual([]);
  });

  it("words several areas not held in plain names, at most three", () => {
    const two = { cap: "host.metrics", at: 0, noWord: true as const, among: ["host.fs", "host.metrics"] };
    expect(takenWidgetText(two, "Desk", updatedAt, updatedAt)).toBe(`This widget stopped: Mini no longer has access to Files or Mini's resource use for it. Not updated since ${hm(15, 31)}.`);
    const three = { ...two, among: ["host.fs", "host.git", "net.fetch"] };
    expect(takenWidgetText(three, "Desk", null)).toBe("This widget stopped: Mini no longer has access to Files, Git or Network for it.");
    const five = { ...two, among: ["host.fs", "host.git", "net.fetch", "host.metrics", "collab.messages"] };
    expect(takenWidgetText(five, "Desk", null)).toBe("This widget stopped: Mini no longer has access to Files, Git, Network and 2 more for it.");
    expect(takenGlanceText(two, "Desk", 120)).toBe("Stopped: Mini no longer has access to Files or Mini's resource use for Desk.");
    expect(takenGlanceText(two, "A very long app name indeed", 70)).toBe("Stopped: Mini no longer has access to Files or Mini's resource use.");
    expect(takenChipNote(two)).toBe(" (stopped: Mini no longer has access to Files or Mini's resource use)");
    // One area: the words as before.
    expect(takenWidgetText({ ...two, among: undefined }, "Desk", null)).toBe("Mini's resource use was taken back from Desk earlier, so this widget stopped asking.");
  });

  it("keeps one record for each area not held, cut to what a widget declared, and nothing with the switch off", () => {
    noteWidgetsRefused(FEEDS.id, ["net.fetch", "host.metrics"], 5);
    expect(widgetsTaken.value).toEqual([
      { appId: FEEDS.id, cap: "net.fetch", at: 5, where: W, noWord: true, among: ["net.fetch", "host.metrics"] },
      { appId: FEEDS.id, cap: "host.metrics", at: 5, where: W, noWord: true, among: ["net.fetch", "host.metrics"] },
    ]);
    expect(takenOf(widgetsTaken.value, FEEDS.id, ["net.fetch", "host.metrics"], W)?.among).toEqual(["net.fetch", "host.metrics"]);
    expect(takenOf(widgetsTaken.value, FEEDS.id, ["storage.kv", "net.fetch"], W)).toEqual({ appId: FEEDS.id, cap: "net.fetch", at: 5, where: W, noWord: true });
    noteWidgetsRefused(FEEDS.id, ["net.fetch", "host.metrics"], 9);
    expect(widgetsTaken.value).toHaveLength(2);
    resetWidgetsTakenForTest();
    labTouch.value = false;
    noteWidgetsRefused(FEEDS.id, ["net.fetch", "host.metrics"]);
    expect(widgetsTaken.value).toEqual([]);
  });
});

describe("a widget refused with words that name no area", () => {
  it("stops calmly when exactly one declared area is no longer held, with one read of the grants", async () => {
    refusing = { [SYS.id]: NO_AREA };
    await mountSidebar([{ id: "a", app: SYS.id, widget: "summary" }, { id: "b", app: SYS.id, widget: "groups" }, { id: "c", app: NOTES.id, widget: "recent" }]);
    expect(grants.mock.calls).toEqual([[SYS.id]]);
    expect(widgetsTaken.value).toEqual([expect.objectContaining({ appId: SYS.id, cap: "host.metrics", where: W, noWord: true })]);
    expect(keys(lastWatch("sidebar"))).toEqual([`${NOTES.id}/recent`]);
    const card = must(root.querySelector<HTMLElement>(`[data-widget="${SYS.id}/summary"]`), "the System use card");
    const line = must(card.querySelector<HTMLElement>("[data-widget-taken]"), "the taken line");
    expect(line.textContent).toContain(`Mini's resource use was taken back from System Monitor earlier, so this widget stopped asking. Not updated since ${hm(15, 31)}.`);
    expect(root.textContent).not.toContain("Could not refresh");
    expect(root.textContent).not.toContain("not allowed");
    expect(button(card, "Retry")).toBeUndefined();
    // Nothing reads it now, and the grants are not read again.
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

  it("reads a refused read that carries only its code the same way", async () => {
    read.mockImplementation(async (appId: string, widget: string) => {
      if (appId === SYS.id) throw new HostError(403, { code: "capability_not_granted", message: "capability_not_granted" } as never);
      return st(appId, widget);
    });
    await mountSidebar([{ id: "a", app: SYS.id, widget: "summary" }]);
    expect(grants.mock.calls).toEqual([[SYS.id]]);
    expect(lastWatch("sidebar")).toEqual([]);
    expect(root.querySelector("[data-widget-taken]")?.textContent).toContain("was taken back from System Monitor earlier");
    expect(root.textContent).not.toContain("capability_not_granted");
  });

  it("picks the one area not held among several declared, leaving out one every app holds", async () => {
    refusing = { [FEEDS.id]: NO_AREA };
    grants.mockResolvedValue([{ id: "g2", capability: "net.fetch", decision: "allow" }, { id: "g3", capability: "host.metrics", decision: "deny" }]);
    await mountSidebar([{ id: "a", app: FEEDS.id, widget: "both" }]);
    expect(widgetsTaken.value).toEqual([expect.objectContaining({ appId: FEEDS.id, cap: "host.metrics", noWord: true })]);
    expect(lastWatch("sidebar")).toEqual([]);
    expect(root.querySelector("[data-widget-taken]")?.textContent).toContain("Mini's resource use was taken back from Feeds earlier");
    resetWidgetsTakenForTest();
    grants.mockResolvedValue([]);
    await mountSidebar([{ id: "b", app: FEEDS.id, widget: "kept" }]);
    // Round 142: the first widget, asked again once the records were forgotten, may stop on both of its areas meanwhile.
    expect(widgetsTaken.value).toContainEqual(expect.objectContaining({ appId: FEEDS.id, cap: "net.fetch", noWord: true }));
    expect(root.querySelector(`[data-widget="${FEEDS.id}/kept"] [data-widget-taken]`)?.textContent).toContain("Network was taken back from Feeds earlier");
  });

  it("names every declared area not held when more than one could be it, and stops asking", async () => {
    refusing = { [FEEDS.id]: NO_AREA };
    await mountSidebar([{ id: "a", app: FEEDS.id, widget: "both" }, { id: "c", app: NOTES.id, widget: "recent" }]);
    expect(grants.mock.calls).toEqual([[FEEDS.id]]);
    const among = ["net.fetch", "host.metrics"];
    expect(widgetsTaken.value).toEqual([
      expect.objectContaining({ appId: FEEDS.id, cap: "net.fetch", where: W, noWord: true, among }),
      expect.objectContaining({ appId: FEEDS.id, cap: "host.metrics", where: W, noWord: true, among }),
    ]);
    expect(keys(lastWatch("sidebar"))).toEqual([`${NOTES.id}/recent`]);
    const card = must(root.querySelector<HTMLElement>(`[data-widget="${FEEDS.id}/both"]`), "the card");
    const line = must(card.querySelector<HTMLElement>("[data-widget-taken]"), "the taken line");
    expect(line.textContent).toContain(`This widget stopped: Mini no longer has access to Network or Mini's resource use for it. Not updated since ${hm(15, 31)}.`);
    expect(card.textContent).not.toContain("Could not refresh");
    expect(card.textContent).not.toContain(NO_AREA);
    expect(button(card, "Retry")).toBeUndefined();
    read.mockClear();
    tap({ type: "widget.changed", appId: FEEDS.id, widget: "both", key: "k" });
    await settle();
    expect(read).not.toHaveBeenCalled();
    expect(grants).toHaveBeenCalledTimes(1);
    await act(async () => { must(button(line, "Open in Library"), "Open in Library").click(); });
    expect(route.value).toBe(`library/app/${FEEDS.id}`);
  });

  it("names only the areas each widget declared when another of the app's widgets shares one", async () => {
    refusing = { [FEEDS.id]: NO_AREA };
    await mountSidebar([{ id: "a", app: FEEDS.id, widget: "both" }, { id: "b", app: FEEDS.id, widget: "kept" }]);
    expect(lastWatch("sidebar")).toEqual([]);
    const both = must(root.querySelector<HTMLElement>(`[data-widget="${FEEDS.id}/both"] [data-widget-taken]`), "the both line");
    const kept = must(root.querySelector<HTMLElement>(`[data-widget="${FEEDS.id}/kept"] [data-widget-taken]`), "the kept line");
    expect(both.textContent).toContain("Mini no longer has access to Network or Mini's resource use for it.");
    expect(kept.textContent).toContain("Network was taken back from Feeds earlier, so this widget stopped asking.");
  });

  it("asks again and reads at once when any one of them is put back, and stops again on what is still not held", async () => {
    refusing = { [FEEDS.id]: NO_AREA };
    await mountSidebar([{ id: "a", app: FEEDS.id, widget: "both" }]);
    expect(widgetsTaken.value).toHaveLength(2);
    // Network back by the person's word: both records end and the widget is read at once; still refused, the one left is found.
    grants.mockResolvedValue([{ id: "g2", capability: "net.fetch", decision: "allow" }]);
    read.mockClear();
    await tellAccess(FEEDS.id, [], ["net.fetch"], 20);
    await settle();
    expect(read).toHaveBeenCalledWith(FEEDS.id, "both", undefined, true);
    expect(widgetsTaken.value).toEqual([expect.objectContaining({ appId: FEEDS.id, cap: "host.metrics", noWord: true })]);
    expect(widgetsTaken.value[0]?.among).toBeUndefined();
    expect(root.querySelector("[data-widget-taken]")?.textContent).toContain("Mini's resource use was taken back from Feeds earlier");
    // Then the last one back: its reads work again.
    refusing = {};
    read.mockClear();
    await tellAccess(FEEDS.id, [], ["host.metrics"], 20);
    await settle();
    expect(widgetsTaken.value).toEqual([]);
    expect(keys(lastWatch("sidebar"))).toEqual([`${FEEDS.id}/both`]);
    expect(read).toHaveBeenCalledWith(FEEDS.id, "both", undefined, true);
    expect(root.querySelector("[data-widget-taken]")).toBeNull();
  });

  it("ends them all when the grants show any one of them held again after the host's word", async () => {
    refusing = { [FEEDS.id]: NO_AREA };
    await mountSidebar([{ id: "a", app: FEEDS.id, widget: "both" }]);
    expect(widgetsTaken.value).toHaveLength(2);
    refusing = {};
    grants.mockResolvedValue(HELD);
    read.mockClear();
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    tap({ type: "trust.changed" });
    await settle();
    expect(widgetsTaken.value).toEqual([]);
    expect(read).toHaveBeenCalledWith(FEEDS.id, "both", undefined, true);
    expect(root.querySelector("[data-widget-taken]")).toBeNull();
  });

  it("names at most three areas and counts the rest", async () => {
    refusing = { [DESK.id]: NO_AREA };
    await mountSidebar([{ id: "a", app: DESK.id, widget: "all" }]);
    expect(widgetsTaken.value).toHaveLength(5);
    expect(root.querySelector("[data-widget-taken]")?.textContent).toContain("This widget stopped: Mini no longer has access to Files, Git, Network and 2 more for it.");
  });

  it("says which in the menu bar's glance", async () => {
    refusing = { [FEEDS.id]: NO_AREA };
    menubarPrefs.value = { ...EMPTY_MENUBAR, widgets: [{ app: FEEDS.id, widget: "both" }] };
    await mountSidebar([{ id: "a", app: FEEDS.id, widget: "both" }]);
    expect(glanceWidgets.value.map((w) => `${w.title}: ${w.text}`)).toEqual(["Feeds and use: Stopped: Mini no longer has access to Network or Mini's resource use for Feeds."]);
  });

  it("keeps the error in plain words when every declared area is held, or the grants cannot be read", async () => {
    refusing = { [SYS.id]: NO_AREA };
    grants.mockResolvedValue(HELD);
    await mountSidebar([{ id: "a", app: SYS.id, widget: "summary" }]);
    expect(widgetsTaken.value).toEqual([]);
    expect(keys(lastWatch("sidebar"))).toEqual([`${SYS.id}/summary`]);
    const card = must(root.querySelector<HTMLElement>(`[data-widget="${SYS.id}/summary"]`), "the card");
    expect(card.textContent).toContain(PLAIN);
    expect(card.querySelector("[data-widget-taken]")).toBeNull();
    grants.mockRejectedValue(new Error("offline"));
    read.mockImplementation(async () => { throw new HostError(403, { code: "capability_not_granted", message: "capability_not_granted" } as never); });
    await act(async () => { await readWidget({ app: SYS.id, widget: "summary" }, true); });
    await settle();
    expect(widgetsTaken.value).toEqual([]);
    expect(card.textContent).toContain(PLAIN);
    expect(card.textContent).not.toContain("capability_not_granted");
  });

  it("gives a widget that declares no needs plain words without reading the grants", async () => {
    refusing = { [NOTES.id]: NO_AREA };
    await mountSidebar([{ id: "a", app: NOTES.id, widget: "recent" }]);
    expect(grants).not.toHaveBeenCalled();
    expect(widgetsTaken.value).toEqual([]);
    expect(root.textContent).toContain(PLAIN);
  });

  it("leaves a refusal that names an area to round 121 and any other error as it was", async () => {
    refusing = { [SYS.id]: "System Monitor has not been allowed to use host.fs.", [NOTES.id]: "That took too long and was stopped." };
    await mountSidebar([{ id: "a", app: SYS.id, widget: "summary" }, { id: "b", app: NOTES.id, widget: "recent" }]);
    expect(grants).not.toHaveBeenCalled();
    expect(widgetsTaken.value).toEqual([]);
    expect(root.textContent).toContain("Could not refresh: System Monitor has not been allowed to use host.fs.");
    expect(root.textContent).toContain("Could not refresh: That took too long and was stopped.");
    expect(root.textContent).not.toContain(WIDGET_REFUSED_PLAIN);
  });

  it("asks again and reads at once when the person puts it back", async () => {
    refusing = { [SYS.id]: NO_AREA };
    await mountSidebar([{ id: "a", app: SYS.id, widget: "summary" }]);
    expect(lastWatch("sidebar")).toEqual([]);
    refusing = {};
    read.mockClear();
    await tellAccess(SYS.id, [], ["host.metrics"], 20);
    await settle();
    expect(widgetsTaken.value).toEqual([]);
    expect(keys(lastWatch("sidebar"))).toEqual([`${SYS.id}/summary`]);
    expect(read).toHaveBeenCalledWith(SYS.id, "summary", undefined, true);
    expect(root.querySelector("[data-widget-taken]")).toBeNull();
  });

  it("says why in the menu bar's glance", async () => {
    refusing = { [SYS.id]: NO_AREA };
    menubarPrefs.value = { ...EMPTY_MENUBAR, widgets: [{ app: SYS.id, widget: "summary" }, { app: NOTES.id, widget: "recent" }] };
    await mountSidebar([{ id: "a", app: SYS.id, widget: "summary" }]);
    const rows = glanceWidgets.value.map((w) => `${w.title}: ${w.text}`);
    expect(rows[0]).toBe("System use: Stopped: Mini's resource use was taken back from System Monitor earlier.");
    expect(rows[1]).not.toContain("Stopped");
  });

  it("changes nothing with the switch off", async () => {
    labTouch.value = false;
    refusing = { [SYS.id]: NO_AREA };
    await mountSidebar([{ id: "a", app: SYS.id, widget: "summary" }]);
    expect(grants).not.toHaveBeenCalled();
    expect(widgetsTaken.value).toEqual([]);
    expect(root.textContent).toContain(`Could not refresh: ${NO_AREA}`);
  });

  it("shares one read of the grants and drops the answer when the context changes meanwhile", async () => {
    let give: (g: never[]) => void = () => undefined;
    const slow = vi.fn(() => new Promise<never[]>((r) => { give = r; }));
    const pending = checkWidgetRefusal({ app: SYS.id, widget: "summary" }, { text: NO_AREA }, slow);
    const again = checkWidgetRefusal({ app: SYS.id, widget: "groups" }, { text: NO_AREA }, slow);
    expect(slow).toHaveBeenCalledTimes(1);
    contexts.value = tree(OTHER);
    give([]);
    expect(await pending).toBe(false);
    expect(await again).toBe(false);
    expect(widgetsTaken.value).toEqual([]);
  });
});
