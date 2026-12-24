// @vitest-environment happy-dom
// What it can touch, round one hundred and nine: a widget stops asking for what was taken back. System Monitor's System use and
// Biggest users widgets are drawn by the shell, so round one hundred and six's word to its views never reached them: the host
// kept running each widget every 30 seconds, each run was refused, and the card said "Could not refresh" with the host's words.
// Now the person's own revoke (tellAccess here, onToldWord from another window) takes a widget that needs the area out of what
// the shell tells the host it shows, nothing reads it, and the card says why with Open in Library; a put-back, or the grants
// read after the host's word that trust changed, brings it back and reads it at once. The real sidebar and top bar, a fake host.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "../../frame/AppFrame";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp, WidgetState } from "@mini/types";
import { api, bootstrap } from "../../api/client";
import { apps, contexts, eventTaps, layout, route } from "../../state/store";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { sidebarWidgets, topbarWidgets, unwatchWidgets, watchWidgets, widgetNow, widgetStates, wireWidgets } from "../../state/widgets";
import { instanceKey } from "../../state/widgetsModel";
import {
  noteWidgetAccess, noteWidgetsRefused, recheckWidgetsTaken, resetWidgetsTakenForTest, takenAreas, takenLibraryParams, takenOf, takenWidgetText, widgetNeeds, widgetsTaken,
  widgetTakenNow, WIDGETS_TAKEN_MAX,
} from "../../state/widgetsTaken";
import { SidebarWidgets } from "../../frame/sidebar/Widgets";
import { TopbarWidgets } from "../../frame/TopbarWidgets";
import { tellAccess } from "../../frame/touchTold";
import { onToldWord } from "../../frame/touchToldWindows";
import { clock } from "../common/format";

/** A time of day as this computer writes it: "3:32 PM" or "15:32". */
const hm = (h: number, m: number): string => clock(new Date(2026, 0, 5, h, m).getTime());

vi.mock("../../frame/voice/IslandHost", () => ({ IslandHost: () => null }));

const chart = { kind: "chart", title: "System use", subtitle: "Mini: 12% CPU · 640 MB memory", series: [{ name: "CPU", points: [[1, 2], [2, 3]] }], glance: { text: "CPU 12%", icon: "cpu" } };
const def = (id: string, title: string, o: Record<string, unknown> = {}) => ({ id, title, action: `${id}.read`, sizes: ["s", "m"], defaultSize: "s", refreshSec: 30, placements: ["sidebar", "topbar", "dashboard"], ...o });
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

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});

let root: HTMLDivElement;
let watch: { mock: { calls: unknown[][] }; mockClear: () => void };
let read: ReturnType<typeof vi.fn>;
const updatedAt = new Date(2026, 11, 13, 15, 31).getTime();
const st = (appId: string, widget: string, o: Partial<WidgetState> = {}): WidgetState => ({ key: instanceKey(appId, widget), appId, widget, status: "ok", data: chart as never, updatedAt, refreshSec: 30, effectiveRefreshSec: 30, throttled: false, visible: true, ...o });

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
  root = document.createElement("div"); document.body.appendChild(root);
  contexts.value = tree(W);
  apps.value = [SYS, NOTES];
  sidebarWidgets.value = []; topbarWidgets.value = []; widgetStates.value = {};
  read = vi.fn(async (appId: string, widget: string) => st(appId, widget));
  watch = vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 1 });
  vi.spyOn(api, "widgetRead").mockImplementation(read as never);
  vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
  vi.spyOn(api, "grants").mockResolvedValue([]);
  wireWidgets();
});
afterEach(async () => {
  vi.useRealTimers();
  act(() => { render(null, root); });
  root.remove();
  await unwatchWidgets("sidebar");
  await unwatchWidgets("test");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetWidgetsTakenForTest();
  resetLabsForTest();
  apps.value = [];
  contexts.value = null;
});

const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const button = (el: Element, label: string) => Array.from(el.querySelectorAll("button")).find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const lastWatch = (holder: string) => [...watch.mock.calls].reverse().find((c) => c[0] === holder)?.[1] as { app: string; widget: string }[] | undefined;
/** An element the test expects; fails with its selector when it is not there. */
function must<T extends Element>(el: T | null | undefined, what: string): T {
  if (!el) throw new Error(`expected ${what}`);
  return el;
}
const keys = (list: { app: string; widget: string }[] | undefined) => (list ?? []).map((w) => `${w.app}/${w.widget}`);
const tap = (ev: Record<string, unknown>) => { for (const t of eventTaps) t({ at: Date.now(), ...ev } as never); };

const mountSidebar = async (list: { id: string; app: string; widget: string }[]) => {
  sidebarWidgets.value = list;
  await act(async () => { render(h(SidebarWidgets, {}), root); });
  await settle();
};

describe("the record of what was taken back, for widgets", () => {
  it("keeps what an app lost, ends it when it comes back, and keeps nothing with the switch off", () => {
    noteWidgetAccess(SYS.id, { lost: ["host.metrics"], back: [] }, 1000);
    expect(widgetsTaken.value).toEqual([{ appId: SYS.id, cap: "host.metrics", at: 1000, where: W }]);
    // Another app's word, or another area's, leaves it.
    noteWidgetAccess(NOTES.id, { lost: [], back: ["host.metrics"] }, 1100);
    noteWidgetAccess(SYS.id, { lost: [], back: ["net.fetch"] }, 1100);
    expect(widgetsTaken.value).toHaveLength(1);
    // A newer revoke of the same area replaces it.
    noteWidgetAccess(SYS.id, { lost: ["host.metrics"], back: [] }, 2000);
    expect(widgetsTaken.value.map((t) => t.at)).toEqual([2000]);
    noteWidgetAccess(SYS.id, { lost: [], back: ["host.metrics"] }, 3000);
    expect(widgetsTaken.value).toEqual([]);
    labTouch.value = false;
    noteWidgetAccess(SYS.id, { lost: ["host.metrics"], back: [] }, 4000);
    expect(widgetsTaken.value).toEqual([]);
  });

  it("keeps at most fifty, the oldest going first", () => {
    for (let i = 0; i < WIDGETS_TAKEN_MAX + 5; i++) noteWidgetAccess(`dev.test.a${i}`, { lost: ["net.fetch"], back: [] }, i);
    expect(widgetsTaken.value).toHaveLength(WIDGETS_TAKEN_MAX);
    expect(widgetsTaken.value[0]?.appId).toBe("dev.test.a5");
  });

  it("stands for a widget only through what it declared it needs, in the context it was made in", () => {
    expect(widgetNeeds(SYS.id, "summary")).toEqual(["host.metrics"]);
    expect(widgetNeeds(NOTES.id, "recent")).toEqual([]);
    const t = { appId: SYS.id, cap: "host.metrics", at: 1, where: W };
    expect(takenOf([t], SYS.id, ["host.metrics"], W)).toBe(t);
    expect(takenOf([t], SYS.id, ["host.metrics"], { workspace: "w" })).toBe(t);
    expect(takenOf([t], SYS.id, ["host.metrics"], OTHER)).toBeUndefined();
    expect(takenOf([t], SYS.id, [], W)).toBeUndefined();
    expect(takenOf([t], NOTES.id, ["host.metrics"], W)).toBeUndefined();
    noteWidgetAccess(NOTES.id, { lost: ["net.fetch"], back: [] });
    expect(widgetTakenNow({ app: NOTES.id, widget: "shared" })).toBeDefined();
    expect(widgetTakenNow({ app: NOTES.id, widget: "recent" })).toBeUndefined();
    labTouch.value = false;
    expect(widgetTakenNow({ app: NOTES.id, widget: "shared" })).toBeUndefined();
  });

  it("says what was taken back, from whom, when, and how old what it shows is", () => {
    const now = new Date(2026, 11, 13, 16, 0).getTime();
    const at = new Date(2026, 11, 13, 15, 32).getTime();
    expect(takenWidgetText({ cap: "host.metrics", at }, "System Monitor", updatedAt, now))
      .toBe(`You took back Mini's resource use from System Monitor today at ${hm(15, 32)}, so this widget stopped asking. Not updated since ${hm(15, 31)}.`);
    expect(takenWidgetText({ cap: "host.metrics", at }, "System Monitor", null, now))
      .toBe(`You took back Mini's resource use from System Monitor today at ${hm(15, 32)}, so this widget stopped asking.`);
    const nextDay = now + 24 * 60 * 60_000;
    expect(takenWidgetText({ cap: "net.fetch", at }, "Notes", updatedAt, nextDay))
      .toBe(`You took back Network from Notes yesterday at ${hm(15, 32)}, so this widget stopped asking. Not updated since yesterday at ${hm(15, 31)}.`);
  });
});

describe("a widget stops asking when its area is taken back", () => {
  it("leaves the host's list at once, is not read again, and says why with Open in Library", async () => {
    await mountSidebar([{ id: "a", app: SYS.id, widget: "summary" }, { id: "b", app: NOTES.id, widget: "recent" }]);
    expect(keys(lastWatch("sidebar"))).toEqual([`${SYS.id}/summary`, `${NOTES.id}/recent`]);
    expect(await tellAccess(SYS.id, ["host.metrics"], [], 20)).toBeUndefined(); // no view of System Monitor to tell
    await settle();
    expect(keys(lastWatch("sidebar"))).toEqual([`${NOTES.id}/recent`]);
    read.mockClear();
    // The host's word that a widget changed, or the app list changing, reads the others and not this one.
    tap({ type: "widget.changed", appId: SYS.id, widget: "summary", key: "k" });
    tap({ type: "apps.changed" });
    await settle();
    expect(read.mock.calls.map((c) => c[0])).not.toContain(SYS.id);
    expect(read.mock.calls.map((c) => c[0])).toContain(NOTES.id);
    // The card keeps what it showed, and one line says why, in place of "Could not refresh".
    const card = must(root.querySelector<HTMLElement>(`[data-widget="${SYS.id}/summary"]`), "the System use card");
    const line = must(card.querySelector<HTMLElement>("[data-widget-taken]"), "the taken line");
    expect(line.getAttribute("role")).toBe("status");
    expect(line.textContent).toContain("You took back Mini's resource use from System Monitor today at");
    expect(line.textContent).toContain(`so this widget stopped asking. Not updated since ${hm(15, 31)}.`);
    expect(card.textContent).toContain("Mini: 12% CPU");
    expect(card.textContent).not.toContain("Could not refresh");
    expect(button(card, "Retry")).toBeUndefined();
    expect(root.querySelector(`[data-widget="${NOTES.id}/recent"] [data-widget-taken]`)).toBeNull();
    // Open in Library opens System Monitor's page there, and asks the host nothing.
    watch.mockClear();
    read.mockClear();
    await act(async () => { must(button(line, "Open in Library"), "Open in Library").click(); });
    expect(route.value).toBe(`library/app/${SYS.id}`);
    expect(read).not.toHaveBeenCalled();
    expect(watch).not.toHaveBeenCalled();
  });

  it("keeps the line over an error the host had already sent", async () => {
    read.mockImplementation(async (appId: string, widget: string) => st(appId, widget, appId === SYS.id ? { status: "error", error: "dev.mini.sysmon is not granted host.metrics" } : {}));
    // Still granted when the shell looks (round one hundred and twenty-one), so the host's error shows until the word comes.
    vi.mocked(api.grants).mockResolvedValue([{ id: "g1", capability: "host.metrics", decision: "allow" }] as never);
    await mountSidebar([{ id: "a", app: SYS.id, widget: "summary" }]);
    expect(root.textContent).toContain("Could not refresh");
    await tellAccess(SYS.id, ["host.metrics"], [], 20);
    await settle();
    expect(root.textContent).not.toContain("Could not refresh");
    expect(root.textContent).not.toContain("not granted");
    expect(root.querySelector("[data-widget-taken]")?.textContent).toContain("stopped asking");
  });

  it("asks again and reads at once when the person puts it back", async () => {
    await mountSidebar([{ id: "a", app: SYS.id, widget: "summary" }, { id: "b", app: SYS.id, widget: "groups" }]);
    await tellAccess(SYS.id, ["host.metrics"], [], 20);
    await settle();
    expect(lastWatch("sidebar")).toEqual([]);
    read.mockClear();
    await tellAccess(SYS.id, [], ["host.metrics"], 20);
    await settle();
    expect(keys(lastWatch("sidebar"))).toEqual([`${SYS.id}/summary`, `${SYS.id}/groups`]);
    expect(read.mock.calls.map((c) => [c[1], c[3]])).toEqual([["summary", true], ["groups", true]]);
    expect(root.querySelector("[data-widget-taken]")).toBeNull();
  });

  it("follows only what the widget declared it needs", async () => {
    await mountSidebar([{ id: "a", app: NOTES.id, widget: "recent" }, { id: "b", app: NOTES.id, widget: "shared" }]);
    // Notes lost Network: Shared notes needs it; Recent notes declares nothing, so Mini cannot tell and it keeps asking.
    await tellAccess(NOTES.id, ["net.fetch"], [], 20);
    await settle();
    expect(keys(lastWatch("sidebar"))).toEqual([`${NOTES.id}/recent`]);
    // Another area taken back changes nothing for a widget that does not need it.
    resetWidgetsTakenForTest();
    await settle();
    await tellAccess(NOTES.id, ["host.fs"], [], 20);
    await settle();
    expect(keys(lastWatch("sidebar"))).toEqual([`${NOTES.id}/recent`, `${NOTES.id}/shared`]);
  });

  it("hears the word from another of Mini's windows", async () => {
    await mountSidebar([{ id: "a", app: SYS.id, widget: "summary" }]);
    await onToldWord({ kind: "access", id: "otherwin1", ask: "otherwin1-1", appId: SYS.id, lost: ["host.metrics"], back: [], ms: 20 });
    await settle();
    expect(lastWatch("sidebar")).toEqual([]);
    expect(root.querySelector("[data-widget-taken]")).not.toBeNull();
    await onToldWord({ kind: "access", id: "otherwin1", ask: "otherwin1-2", appId: SYS.id, lost: [], back: ["host.metrics"], ms: 20 });
    await settle();
    expect(keys(lastWatch("sidebar"))).toEqual([`${SYS.id}/summary`]);
  });

  it("changes nothing with the switch off, and asks again if the switch goes off", async () => {
    labTouch.value = false;
    await mountSidebar([{ id: "a", app: SYS.id, widget: "summary" }]);
    expect(tellAccess(SYS.id, ["host.metrics"], [], 20)).toBeUndefined();
    await onToldWord({ kind: "access", id: "otherwin1", ask: "otherwin1-1", appId: SYS.id, lost: ["host.metrics"], back: [], ms: 20 });
    await settle();
    expect(widgetsTaken.value).toEqual([]);
    expect(keys(lastWatch("sidebar"))).toEqual([`${SYS.id}/summary`]);
    labTouch.value = true;
    await tellAccess(SYS.id, ["host.metrics"], [], 20);
    await settle();
    expect(lastWatch("sidebar")).toEqual([]);
    labTouch.value = false;
    await settle();
    expect(keys(lastWatch("sidebar"))).toEqual([`${SYS.id}/summary`]);
    expect(root.querySelector("[data-widget-taken]")).toBeNull();
  });

  it("holds only in the context it was taken back in", async () => {
    await mountSidebar([{ id: "a", app: SYS.id, widget: "summary" }]);
    await tellAccess(SYS.id, ["host.metrics"], [], 20);
    await settle();
    expect(lastWatch("sidebar")).toEqual([]);
    contexts.value = tree(OTHER);
    await settle();
    expect(keys(lastWatch("sidebar"))).toEqual([`${SYS.id}/summary`]);
    expect(root.querySelector("[data-widget-taken]")).toBeNull();
    contexts.value = tree(W);
    await settle();
    expect(lastWatch("sidebar")).toEqual([]);
  });

  it("stops a top-bar chip asking too, and its tip says why", async () => {
    topbarWidgets.value = [{ id: "t1", app: SYS.id, widget: "summary" }];
    widgetStates.value = { [instanceKey(SYS.id, "summary")]: st(SYS.id, "summary") };
    await act(async () => { render(h(TopbarWidgets, { visible: true }), root); });
    await settle();
    expect(keys(lastWatch("topbar"))).toEqual([`${SYS.id}/summary`]);
    await tellAccess(SYS.id, ["host.metrics"], [], 20);
    await settle();
    expect(lastWatch("topbar")).toEqual([]);
    const chip = must(root.querySelector<HTMLButtonElement>("[data-tbwg]"), "the chip");
    expect(chip.dataset.state).toBe("taken");
    expect(chip.title).toBe("System use: CPU 12% (stopped: Mini's resource use was taken back)");
    expect(chip.getAttribute("aria-label")).toBe("System use: CPU 12% (stopped: Mini's resource use was taken back)");
  });
});

describe("Open in Library lands on the areas the widget stopped for (round one hundred and forty-five)", () => {
  const libraryParams = () => (layout.value.items.find((i) => (i as { viewId?: string }).viewId === "library") as { params?: Record<string, unknown> } | undefined)?.params;

  it("names the record's own area, or every area of a list it could not tell apart, each once and in order", () => {
    expect(takenAreas({ cap: "host.metrics" })).toEqual(["host.metrics"]);
    expect(takenAreas({ cap: "net.fetch", among: ["net.fetch", "host.metrics", "net.fetch"] })).toEqual(["net.fetch", "host.metrics"]);
    expect(takenAreas({ cap: "net.fetch", among: ["net.fetch"] })).toEqual(["net.fetch"]);
    expect(takenAreas({ cap: "" })).toEqual([]);
  });

  it("carries the areas in the page's params only when there are some, and nothing else changes", () => {
    expect(takenLibraryParams(SYS.id, undefined, 5)).toEqual({ appId: SYS.id, section: "granted", at: 5 });
    expect(takenLibraryParams(SYS.id, [], 5)).toEqual({ appId: SYS.id, section: "granted", at: 5 });
    expect(takenLibraryParams(SYS.id, ["host.metrics", "", "host.metrics"], 5)).toEqual({ appId: SYS.id, section: "granted", at: 5, areas: ["host.metrics"] });
  });

  it("the sidebar card's press opens the app's page at the area taken back, asking the host nothing", async () => {
    await mountSidebar([{ id: "a", app: SYS.id, widget: "summary" }]);
    noteWidgetAccess(SYS.id, { lost: ["host.metrics"], back: [] });
    await settle();
    const line = must(root.querySelector<HTMLElement>(`[data-widget="${SYS.id}/summary"] [data-widget-taken]`), "the taken line");
    // The line names the area in plain words, never by its id.
    expect(line.textContent).toContain("Mini's resource use");
    expect(line.textContent).not.toContain("host.metrics");
    watch.mockClear();
    read.mockClear();
    await act(async () => { must(button(line, "Open in Library"), "Open in Library").click(); });
    expect(route.value).toBe(`library/app/${SYS.id}`);
    expect(libraryParams()).toMatchObject({ sub: `app/${SYS.id}`, appId: SYS.id, section: "granted", areas: ["host.metrics"] });
    expect(read).not.toHaveBeenCalled();
    expect(watch).not.toHaveBeenCalled();
  });

  it("names every area of a widget that stopped for several, cut to the ones it declared", async () => {
    const FEEDS = app("dev.test.feeds", "Feeds", [def("latest", "Latest", { needs: ["net.fetch", "host.metrics"] }), def("one", "One feed", { needs: ["net.fetch"] })]);
    apps.value = [SYS, NOTES, FEEDS];
    await mountSidebar([{ id: "a", app: FEEDS.id, widget: "latest" }, { id: "b", app: FEEDS.id, widget: "one" }]);
    noteWidgetsRefused(FEEDS.id, ["net.fetch", "host.metrics"]);
    await settle();
    const latest = must(root.querySelector<HTMLElement>(`[data-widget="${FEEDS.id}/latest"] [data-widget-taken]`), "the Latest line");
    await act(async () => { must(button(latest, "Open in Library"), "Open in Library").click(); });
    expect(libraryParams()).toMatchObject({ appId: FEEDS.id, section: "granted", areas: ["net.fetch", "host.metrics"] });
    // Another widget of the app that declared only one of them lands on that one alone.
    const one = must(root.querySelector<HTMLElement>(`[data-widget="${FEEDS.id}/one"] [data-widget-taken]`), "the One feed line");
    await act(async () => { must(button(one, "Open in Library"), "Open in Library").click(); });
    expect(libraryParams()).toMatchObject({ appId: FEEDS.id, areas: ["net.fetch"] });
  });
});

describe("a widget asks again once the area is held again some other way", () => {
  it("reads the app's grants after the host's word and asks again when it holds the area", async () => {
    await mountSidebar([{ id: "a", app: SYS.id, widget: "summary" }]);
    await tellAccess(SYS.id, ["host.metrics"], [], 20);
    await settle();
    const grants = vi.mocked(api.grants);
    // Still not held: the record stands.
    tap({ type: "trust.changed" });
    await settle();
    expect(grants).toHaveBeenCalledWith(SYS.id);
    expect(lastWatch("sidebar")).toEqual([]);
    // A deny is not holding it.
    grants.mockResolvedValue([{ id: "g0", capability: "host.metrics", decision: "deny" }] as never);
    tap({ type: "request.decided" });
    await settle();
    expect(lastWatch("sidebar")).toEqual([]);
    // A newer yes (or a line put back from the Trust ledger): it asks again and reads at once.
    grants.mockResolvedValue([{ id: "g1", capability: "host.metrics", decision: "allow" }] as never);
    read.mockClear();
    tap({ type: "request.decided" });
    await settle();
    expect(keys(lastWatch("sidebar"))).toEqual([`${SYS.id}/summary`]);
    expect(read).toHaveBeenCalledWith(SYS.id, "summary", undefined, true);
    expect(widgetsTaken.value).toEqual([]);
  });

  it("never ends a record made after the read started, nor on a failed read, and reads nothing with no record", async () => {
    let answer!: (g: never[]) => void;
    const slow = vi.fn(() => new Promise<never[]>((r) => { answer = r; }));
    noteWidgetAccess(SYS.id, { lost: ["net.fetch"], back: [] }, Date.now() - 10);
    const pending = recheckWidgetsTaken(slow);
    await new Promise((r) => setTimeout(r, 2));
    noteWidgetAccess(SYS.id, { lost: ["host.metrics"], back: [] }, Date.now() + 5);
    answer([{ id: "g1", capability: "host.metrics", decision: "allow" }, { id: "g2", capability: "net.fetch", decision: "allow" }] as never[]);
    await pending;
    expect(widgetsTaken.value.map((t) => t.cap)).toEqual(["host.metrics"]);
    await recheckWidgetsTaken(async () => { throw new Error("offline"); });
    expect(widgetsTaken.value).toHaveLength(1);
    resetWidgetsTakenForTest();
    const none = vi.fn(async () => []);
    await recheckWidgetsTaken(none);
    expect(none).not.toHaveBeenCalled();
  });
});

describe("watching by hand", () => {
  it("never sends a taken widget in a holder's list, and sends it again when it comes back", async () => {
    noteWidgetAccess(SYS.id, { lost: ["host.metrics"], back: [] });
    read.mockClear();
    await watchWidgets("test", [{ app: SYS.id, widget: "summary" }, { app: NOTES.id, widget: "recent" }]);
    expect(keys(lastWatch("test"))).toEqual([`${NOTES.id}/recent`]);
    expect(read.mock.calls.map((c) => c[0])).toEqual([NOTES.id]);
    widgetNow.value = Date.now();
    noteWidgetAccess(SYS.id, { lost: [], back: ["host.metrics"] });
    await settle();
    expect(keys(lastWatch("test"))).toEqual([`${SYS.id}/summary`, `${NOTES.id}/recent`]);
    expect(read).toHaveBeenCalledWith(SYS.id, "summary", undefined, true);
  });
});
