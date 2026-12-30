// @vitest-environment happy-dom
// Widgets in the top bar (AK8, AK9): "Add to top bar" in the Widget Gallery for a widget that declares the `topbar` placement (and
// nowhere else), the compact chip next to the action strip, the privacy levels (a chip is a glance whoever looks; hidden while Mini is
// locked), and keyboard access (arrow keys inside the group, the context-menu key for "Remove from top bar").
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "../../frame/AppFrame";
import { h, render } from "preact";
import { Icon } from "@mini/kit";
import { act } from "preact/test-utils";
import type { InstalledApp, WidgetInfo, WidgetState } from "@mini/types";
import { api, bootstrap } from "../../api/client";
import { apps, boot, eventTaps, toasts, winW } from "../../state/store";
import { orgAudience, presenting, widgetsWhenLocked } from "../../state/audience";
import { protection } from "../../state/lock";
import { topbarWidgets, widgetStates, sidebarWidgets, UNOBSERVED_WIDGETS_MAX, wireWidgets } from "../../state/widgets";
import { instanceKey } from "../../state/widgetsModel";
import { TopbarWidgets } from "../../frame/TopbarWidgets";
import { TopBand } from "../../frame/TopBand";
import { takeover } from "../../frame/voice/hostState";
import { attachStage, enterSkin, enterStrip } from "../../state/stageMode";
import { WidgetsPage } from "../widgets";
import { must } from "../../testSupport";

vi.mock("../../frame/voice/IslandHost", () => ({ IslandHost: () => null }));

const chart = { kind: "chart", title: "System use", subtitle: "Mini: 12% CPU · 640 MB memory", series: [{ name: "CPU", points: [[1, 2], [2, 3]] }], glance: { text: "CPU 12%", icon: "cpu" } };
const def = (id: string, title: string, o: Record<string, unknown> = {}) => ({ id, title, action: `${id}.read`, sizes: ["m"], defaultSize: "m", refreshSec: 30, ...o });
const app = (id: string, name: string, widgets: unknown[]): InstalledApp => ({
  id, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id, name, version: "1.0.0", entry: { worker: "w.js" }, views: [{ id: "main", title: name, slots: ["full-page"] }], capabilities: [], widgets,
    actions: widgets.map((w) => ({ id: (w as { action: string }).action, title: "x", sideEffect: "none", handler: "worker" })) },
}) as unknown as InstalledApp;
const info = (a: InstalledApp, w: Record<string, any>): WidgetInfo => ({
  key: `${a.id}/${w.id}`, appId: a.id, appName: a.manifest.name, icon: "", description: "", id: w.id, title: w.title, action: w.action, sizes: w.sizes, defaultSize: w.defaultSize,
  refreshSec: 30, input: undefined, placements: w.placements ?? ["dashboard"], preview: w.preview,
}) as unknown as WidgetInfo;

const SYS = app("dev.test.sysmon", "System monitor", [def("summary", "System use", { placements: ["topbar", "dashboard"], preview: chart }), def("groups", "Biggest users", { placements: ["sidebar", "dashboard"], preview: chart })]);
const NOTES = app("dev.test.notes", "Notes", [def("recent", "Recent notes", { placements: ["topbar", "sidebar"], privacy: "secret" })]);

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});

let root: HTMLDivElement;
let save: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [SYS, NOTES];
  topbarWidgets.value = []; sidebarWidgets.value = []; widgetStates.value = {};
  protection.value = null; presenting.value = false; widgetsWhenLocked.value = "redact"; orgAudience.value = {};
  save = vi.fn(async () => ({}));
  vi.spyOn(api, "widgets").mockResolvedValue([info(SYS, must(SYS.manifest.widgets)[0] as never), info(SYS, must(SYS.manifest.widgets)[1] as never)]);
  vi.spyOn(api, "catalog").mockResolvedValue([]);
  vi.spyOn(api, "saveCoreSettings").mockImplementation(save as never);
  vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 1 });
  vi.spyOn(api, "widgetRead").mockImplementation((async () => { throw new Error("no read expected"); }) as never);
  vi.spyOn(api, "contexts").mockResolvedValue({ local: [{ id: "w", name: "W" }], accounts: [], active: { workspace: "w" } } as never);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); apps.value = []; protection.value = null; presenting.value = false; });
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const props = () => ({ params: {}, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }) as never;
const card = (key: string) => root.querySelector<HTMLElement>(`[data-widget="${key}"]`)!;
const st = (o: Partial<WidgetState> = {}): WidgetState => ({ key: "k", appId: SYS.id, widget: "summary", status: "ok", data: chart as never, updatedAt: Date.now(), refreshSec: 30, effectiveRefreshSec: 30, throttled: false, visible: true, ...o });
const mountBar = async (list = [{ id: "t1", app: SYS.id, widget: "summary" }], state: WidgetState = st()) => {
  topbarWidgets.value = list;
  widgetStates.value = { [instanceKey(SYS.id, "summary")]: state };
  // Watching reads once: the host answers with the same state, so the chip shows the state the test asked for (the chip now
  // says a state other than ok in its name, so a failed read would show as "could not refresh").
  vi.mocked(api.widgetRead).mockImplementation((async () => state) as never);
  await act(async () => { render(h(TopbarWidgets, { visible: true }), root); });
  await settle();
};
const chips = () => Array.from(root.querySelectorAll<HTMLButtonElement>("button[data-tbwg]"));

describe("Add to top bar in the Widget Gallery", () => {
  it("S-06: does not ask for a widget of an app that is not installed in this workspace", async () => {
    const watch = vi.spyOn(api, "widgetWatch").mockResolvedValue({ watching: 1 });
    await mountBar([{ id: "t1", app: SYS.id, widget: "summary" }, { id: "t2", app: "dev.elsewhere.board", widget: "cards" }]);
    expect(watch.mock.calls.at(-1)?.[1]).toEqual([{ app: SYS.id, widget: "summary", input: undefined }]);
    expect(topbarWidgets.value).toHaveLength(2);
  });

  it("is offered only to a widget that declares the top bar, and saves it in the core settings", async () => {
    await act(async () => { render(h(WidgetsPage, props()), root); });
    await settle();
    const places = async (c: Element) => {
      await act(async () => { c.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"][aria-label^="Add "]')?.click(); });
      return [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    };
    expect((await places(card("dev.test.sysmon/groups"))).map((m) => m.textContent)).not.toContain("Add to top bar");
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    const b = must((await places(card("dev.test.sysmon/summary"))).find((m) => m.textContent === "Add to top bar"));
    expect(b.disabled).toBe(false);
    await act(async () => { b.click(); });
    await settle();
    expect(topbarWidgets.value.map((w) => `${w.app}/${w.widget}`)).toEqual(["dev.test.sysmon/summary"]);
    expect(save).toHaveBeenCalledWith({ "topbar.widgets": { items: [expect.objectContaining({ app: "dev.test.sysmon", widget: "summary" })] } });
    // Once added, it is no longer one of the places and "Remove from top bar" takes over.
    expect((await places(card("dev.test.sysmon/summary"))).map((m) => m.textContent)).not.toContain("Add to top bar");
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await act(async () => { must(card("dev.test.sysmon/summary").querySelector<HTMLButtonElement>('button[aria-label^="More for "]')).click(); });
    await act(async () => { must([...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((m) => m.textContent === "Remove from top bar")).click(); });
    expect(topbarWidgets.value).toHaveLength(0);
  });

  it("filters the gallery by the Top bar placement", async () => {
    await act(async () => { render(h(WidgetsPage, props()), root); });
    await settle();
    const seg = Array.from(root.querySelectorAll("button, [role=radio]")).find((e) => e.textContent?.trim() === "Top bar") as HTMLElement;
    await act(async () => { seg.click(); });
    expect(Array.from(root.querySelectorAll(".wg-card")).map((c) => c.getAttribute("data-widget"))).toEqual(["dev.test.sysmon/summary"]);
  });
});

describe("the top bar widget chips", () => {
  it("draws the glance only: an icon and the short text, never the chart or the subtitle", async () => {
    await mountBar();
    expect(chips()).toHaveLength(1);
    expect(must(chips()[0]).getAttribute("aria-label")).toBe("System use: CPU 12%");
    expect(must(chips()[0]).textContent).toBe("CPU 12%");
    expect(root.textContent).not.toContain("640 MB");
    expect(root.querySelectorAll("iframe, svg path[stroke]")).toHaveLength(0);
  });

  it("stays a glance while presenting and under an organisation ceiling of hidden", async () => {
    await mountBar();
    await act(async () => { presenting.value = true; });
    expect(must(chips()[0]).textContent).toBe("CPU 12%");
    await act(async () => { orgAudience.value = { presenting: "hidden" }; });
    expect(chips()).toHaveLength(0);
  });

  it("is hidden while Mini is locked", async () => {
    await mountBar();
    await act(async () => { protection.value = { state: "locked", reason: "user_locked", canUseRecovery: true } as never; });
    expect(root.querySelector('[data-testid="topbar-widgets"]')).toBeNull();
    await act(async () => { protection.value = null; });
    expect(chips()).toHaveLength(1);
  });

  it("shows the widget's icon alone when it sent no glance (never a guess), and nothing for an app that is off", async () => {
    await mountBar([{ id: "t1", app: SYS.id, widget: "summary" }], st({ data: { kind: "chart", title: "System use", subtitle: "private-looking text" } as never }));
    expect(must(chips()[0]).textContent).toBe("");
    expect(must(chips()[0]).querySelector("img, svg")).not.toBeNull(); // never a blank pill
    expect(must(chips()[0]).getAttribute("aria-label")).toBe("System use");
    await act(async () => { widgetStates.value = { [instanceKey(SYS.id, "summary")]: st({ status: "off", data: null }) }; });
    expect(chips()).toHaveLength(0);
  });

  it("says a chip that is not fresh in words, and trades an error's icon for the warning glyph, not dimming alone", async () => {
    const glyph = (name: string) => { const d = document.createElement("div"); render(h(Icon, { name, size: 16 }), d); return d.innerHTML; };
    await mountBar();
    expect(chips()[0]?.title).toBe("System use: CPU 12%");
    for (const [status, word] of [["stale", "out of date"], ["paused", "paused"], ["error", "could not refresh"]] as const) {
      await act(async () => { widgetStates.value = { [instanceKey(SYS.id, "summary")]: st({ status }) }; });
      const chip = must(chips()[0], "first chip");
      expect(chip.getAttribute("data-state")).toBe(status);
      expect(chip.getAttribute("aria-label")).toBe(`System use: CPU 12% (${word})`);
      expect(chip.title).toBe(chip.getAttribute("aria-label"));
      expect(chip.querySelector("svg")?.outerHTML).toBe(glyph(status === "error" ? "warn" : "cpu"));
    }
  });

  it("announces the card its press opens, and not a menu; the options menu is on Shift+F10", async () => {
    await mountBar();
    expect(chips()[0]?.getAttribute("aria-haspopup")).toBe("dialog");
    expect(chips()[0]?.getAttribute("aria-expanded")).toBe("false");
    expect(chips()[0]?.getAttribute("aria-keyshortcuts")).toBe("Shift+F10");
  });

  it("is keyboard accessible: one tab stop, arrow keys move, the context-menu key offers Remove from top bar", async () => {
    topbarWidgets.value = [{ id: "t1", app: SYS.id, widget: "summary" }, { id: "t2", app: NOTES.id, widget: "recent" }];
    widgetStates.value = {
      [instanceKey(SYS.id, "summary")]: st(),
      [instanceKey(NOTES.id, "recent")]: st({ appId: NOTES.id, widget: "recent", data: { kind: "list", title: "Recent notes", items: [{ title: "Secret plan" }], glance: { text: "3 notes" } } as never }),
    };
    await act(async () => { render(h(TopbarWidgets, { visible: true }), root); });
    await settle();
    expect(chips().map((c) => c.tabIndex)).toEqual([0, -1]);
    expect(root.textContent).not.toContain("Secret plan");
    must(chips()[0]).focus();
    await act(async () => { must(chips()[0]).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(document.activeElement).toBe(chips()[1]);
    await act(async () => { must(chips()[1]).dispatchEvent(new KeyboardEvent("keydown", { key: "ContextMenu", bubbles: true })); });
    const remove = must(Array.from(document.querySelectorAll<HTMLElement>("[role=menuitem]")).find((m) => m.textContent?.includes("Remove from top bar")));
    expect(remove).toBeTruthy();
    await act(async () => { remove.click(); });
    expect(topbarWidgets.value.map((w) => w.id)).toEqual(["t1"]);
    expect(save).toHaveBeenCalledWith({ "topbar.widgets": { items: [expect.objectContaining({ id: "t1" })] } });
    await act(async () => { toasts.value.at(-1)?.onAction?.(); });
    expect(topbarWidgets.value.map((w) => w.id)).toEqual(["t1", "t2"]);
  });

  it("keeps the focused widget as the tab stop when an earlier widget stops showing", async () => {
    const placed = ["earlier", "focused", "next"].map((id) => ({ id, app: SYS.id, widget: "summary", input: { slot: id } }));
    const stateFor = (w: (typeof placed)[number]) => st({ key: instanceKey(w.app, w.widget, w.input) });
    const states = Object.fromEntries(placed.map((w) => [stateFor(w).key, stateFor(w)]));
    topbarWidgets.value = placed;
    widgetStates.value = states;
    vi.mocked(api.widgetRead).mockImplementation(async (app, widget, input) => st({ key: instanceKey(app, widget, input) }));
    await act(async () => { render(h(TopbarWidgets, { visible: true }), root); });
    await settle();
    const focused = must(chips()[1], "second widget");
    const next = must(chips()[2], "third widget");
    await act(async () => { focused.focus(); });
    const watches = vi.mocked(api.widgetWatch).mock.calls.length;
    const firstKey = stateFor(must(placed[0], "first widget")).key;
    await act(async () => { widgetStates.value = { ...states, [firstKey]: st({ key: firstKey, status: "off", data: null }) }; });
    expect(document.activeElement).toBe(focused);
    expect(chips().map((c) => [c.dataset.tbwg, c.tabIndex])).toEqual([["focused", 0], ["next", -1]]);
    await act(async () => { focused.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(document.activeElement).toBe(next);
    expect(chips().map((c) => c.tabIndex)).toEqual([-1, 0]);
    expect(api.widgetWatch).toHaveBeenCalledTimes(watches);
    expect(save).not.toHaveBeenCalled();
  });

  it("tells the host which widgets are on screen and stops when the bar is gone", async () => {
    await mountBar();
    expect(api.widgetWatch).toHaveBeenCalledWith("topbar", [{ app: SYS.id, widget: "summary", input: undefined }]);
    await act(async () => { render(null, root); });
    expect(api.widgetWatch).toHaveBeenLastCalledWith("topbar", []);
  });
});

describe("wiring", () => {
  it("bounds retained states and host interest through repeated mount, input change and remove cycles", async () => {
    const interest = new Map<string, unknown[]>();
    vi.mocked(api.widgetWatch).mockImplementation(async (holder, list) => {
      if (list.length) interest.set(holder, list); else interest.delete(holder);
      return { watching: list.length };
    });
    vi.mocked(api.widgetRead).mockImplementation(async (app, widget, input) => st({ key: instanceKey(app, widget, input) }));
    for (let cycle = 0; cycle < 70; cycle++) {
      topbarWidgets.value = [{ id: "cycle", app: SYS.id, widget: "summary", input: { cycle, variant: 0 } }];
      await act(async () => { render(h(TopbarWidgets, { visible: true }), root); });
      await act(async () => { topbarWidgets.value = [{ id: "cycle", app: SYS.id, widget: "summary", input: { cycle, variant: 1 } }]; });
      expect(interest.size).toBe(1);
      expect(interest.get("topbar")).toEqual([{ app: SYS.id, widget: "summary", input: { cycle, variant: 1 } }]);
      await act(async () => { topbarWidgets.value = []; });
      await act(async () => { render(null, root); });
      expect(interest.size).toBe(0);
      expect(Object.keys(widgetStates.value).length).toBeLessThanOrEqual(UNOBSERVED_WIDGETS_MAX);
    }
    expect(Object.keys(widgetStates.value)).toHaveLength(UNOBSERVED_WIDGETS_MAX);
    expect(api.widgetRead).toHaveBeenCalledTimes(140);
    vi.mocked(api.widgetRead).mockClear();
    for (const tap of eventTaps) tap({ type: "widget.changed", at: 1, appId: SYS.id, widget: "summary", key: "old" });
    for (const tap of eventTaps) tap({ type: "apps.changed", at: 1 });
    await settle();
    expect(api.widgetRead).not.toHaveBeenCalled();
    expect(interest.size).toBe(0);
  });

  it.each(["hidden window", "locked", "launcher strip", "view skin", "sidebar skin", "voice takeover"])(
    "releases interest and makes no widget reads while %s, then reads once on return", async (reason) => {
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
      vi.spyOn(api, "relay").mockImplementation(() => new Promise(() => {}));
      vi.mocked(api.widgetRead).mockResolvedValue(st());
      winW.value = 1400; takeover.value = "rest"; attachStage();
      topbarWidgets.value = [{ id: "t1", app: SYS.id, widget: "summary" }];
      const inactive = async (on: boolean) => {
        await act(async () => {
          if (reason === "hidden window") {
            vi.spyOn(document, "visibilityState", "get").mockReturnValue(on ? "hidden" : "visible");
            document.dispatchEvent(new Event("visibilitychange"));
          } else if (reason === "locked") protection.value = on ? { state: "locked" } as never : null;
          else if (reason === "voice takeover") takeover.value = on ? "bar" : "rest";
          else if (!on) attachStage();
          else if (reason === "launcher strip") enterStrip();
          else enterSkin(reason === "view skin" ? { kind: "view", id: "test" } : { kind: "sidebar" });
        });
        await settle();
      };
      try {
        await inactive(true);
        await act(async () => { render(h(TopBand, {}), root); });
        await settle();
        expect(api.widgetRead).not.toHaveBeenCalled();
        expect(api.widgetWatch).not.toHaveBeenCalledWith("topbar", expect.arrayContaining([expect.anything()]));
        for (let cycle = 0; cycle < 3; cycle++) {
          await inactive(false);
          expect(api.widgetRead).toHaveBeenCalledTimes(cycle + 1);
          expect(chips()).toHaveLength(1);
          await inactive(true);
          expect(chips()).toHaveLength(0);
          expect(api.widgetWatch).toHaveBeenLastCalledWith("topbar", []);
          for (const tap of eventTaps) tap({ type: "widget.changed", at: 1, appId: SYS.id, widget: "summary", key: "k" });
          for (const tap of eventTaps) tap({ type: "apps.changed", at: 1 });
          await settle();
          expect(api.widgetRead).toHaveBeenCalledTimes(cycle + 1);
        }
      } finally {
        act(() => { render(null, root); });
        takeover.value = "rest"; attachStage();
      }
    },
  );

  it("reads the widget lists from the settings once, not in a loop, when both lists are empty", async () => {
    let n = 0; // a loop would never end: after 40 reads the settings fail, which ends it, and the count says so
    const settings = vi.spyOn(api, "coreSettings").mockImplementation((async () => { if (++n > 40) throw new Error("stop"); return {}; }) as never);
    boot.value = { state: "ready" };
    wireWidgets();
    const idle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
    await idle();
    // An app installed after start changes the app list: the lists are looked at again once, and that must not wake the effect again.
    await act(async () => { apps.value = [SYS]; });
    await idle();
    expect(settings.mock.calls.length).toBeLessThanOrEqual(3);
    boot.value = { state: "loading" };
  });
});
