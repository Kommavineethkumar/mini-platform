// @vitest-environment happy-dom
// Consolidated Palette UI suite (bar, answers, copycall, flows, paste call, reel, undo) using paletteRecallHarness.
import { api } from "../api/client";
import { labBar, labBarAnswers, labCopyCall, labReel, labWipe } from "../state/labs";
import { lassoSelection } from "../state/lasso";
import { launcherChanges } from "../state/launcherUndo";
import { emptyLayout, type ViewItem } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { drawnPack, setPackStrength } from "../state/packStrength";
import { tapActionsSeen } from "../state/recdoStore";
import { schemaToFields } from "../state/schema";
import { DEFAULT_KEYS, HYPER_DEFAULTS, canonical, type Os } from "../state/shortcutsModel";
import { shellStageMode, stageRequested } from "../state/stageMode";
import { apps, contexts, focusedId, layout, paletteOpen, toasts, winH, winW } from "../state/store";
import { applyThemePack, packById, setThemePack, themePackCss, themePackPref, type ThemePack } from "../state/themePack";
import { readRecentThemes } from "../state/themeWipeShell";
import { usageInfo } from "../state/usage";
import { COPY_CALL_ROWS, SHORTCUTS, findShortcuts } from "./Overlays";
import { Palette } from "./Palette";
import { barAnchorPane } from "./Panes";
import { callHeld, callsToggled } from "./callView";
import { PALETTE_COMMANDS } from "./commands";
import { BAR_BOOST, BAR_MIN_PANE, barPlacement, leadWithApp } from "./palette/bar";
import { barAnswers } from "./palette/barAnswers";
import { UNDO_TTL_MS, barUndo, barUndoAsk } from "./palette/barUndo";
import { callLine, placeholderInput, shellWord } from "./palette/call";
import { SHOW_CALLS_KEY, ariaShowCalls, copyCallKey, holdShowsCalls, isCopyCallKey, isShowCallsKey } from "./palette/callToggle";
import { PINS_KEY, PIN_KEY, palettePins } from "./palette/pins";
import { PAGE_ROWS } from "./picker/keys";
import { formatShortcut, platformKind } from "@mini/kit";
import type { InvokeRequest } from "@mini/types";
import { SHELL_KEYS } from "@mini/types/shellKeys";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePaletteRecallEnv, mockApp as app, must, flush } from "./paletteRecall.fixture";

const mockApi = vi.hoisted(() => ({
  actions: async () => [] as unknown[],
  coreSettings: async () => ({}) as Record<string, unknown>,
  saveCoreSettings: async () => ({}) as unknown,
  iconUrl: () => "",
  invoke: async (..._args: unknown[]): Promise<unknown> => ({ status: "ok", invocation: "i", output: {} }),
  usage: async (): Promise<unknown> => ({ enabled: false, proactive: false, apps: [], recent: [] }),
  usageRecord: async (): Promise<unknown> => ({ recorded: true }),
}));

function resetMockApi() {
  mockApi.actions = async () => [];
  mockApi.coreSettings = async () => ({});
  mockApi.saveCoreSettings = async () => ({});
  mockApi.iconUrl = () => "";
  mockApi.invoke = async () => ({ status: "ok", invocation: "i", output: {} });
  mockApi.usage = async () => ({ enabled: false, proactive: false, apps: [], recent: [] });
  mockApi.usageRecord = async () => ({ recorded: true });
}

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      actions: (...a: unknown[]) => (mockApi.actions as (...x: unknown[]) => unknown)(...a),
      coreSettings: (...a: unknown[]) => (mockApi.coreSettings as (...x: unknown[]) => unknown)(...a),
      saveCoreSettings: (...a: unknown[]) => (mockApi.saveCoreSettings as (...x: unknown[]) => unknown)(...a),
      iconUrl: (...a: unknown[]) => (mockApi.iconUrl as (...x: unknown[]) => unknown)(...a),
      invoke: (...a: unknown[]) => (mockApi.invoke as (...x: unknown[]) => unknown)(...a),
      usage: (...a: unknown[]) => (mockApi.usage as (...x: unknown[]) => unknown)(...a),
      usageRecord: (...a: unknown[]) => (mockApi.usageRecord as (...x: unknown[]) => unknown)(...a),
    },
  };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const env = usePaletteRecallEnv();
const { field } = env;
beforeEach(() => { resetMockApi(); });
describe("Palette · bar", () => {
  const FILES = "dev.mini.files", NOTES = "dev.mini.notes";
  const ACTIONS: Record<string, [string, string][]> = {
    [FILES]: [["files.open", "Open file"], ["files.find", "Find file"]],
    [NOTES]: [["notes.new", "New note"], ["notes.find", "Find in notes"], ["notes.recent", "Recently opened file"]],
  };
  const NAMES: Record<string, string> = { [FILES]: "Files", [NOTES]: "Notes" };
  const HOST_ACTIONS = Object.entries(ACTIONS).flatMap(([appId, list]) => list.map(([id, title]) => ({ id, title, sideEffect: "none", handler: "worker", appId, appName: NAMES[appId] })));

  const paneEls: HTMLElement[] = [];
  const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const palette = () => env.root.querySelector<HTMLElement>(".palette")!;
  const sections = () => [...env.root.querySelectorAll(".pal-sec")].map((s) => s.textContent);
  const rows = () => [...env.root.querySelectorAll(".pal-item .tl .a")].map((s) => s.textContent);
  const type = async (text: string) => {
    const input = env.root.querySelector<HTMLInputElement>(".pal-head input")!;
    act(() => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
  };

  /** A pane box on screen, as Panes.tsx draws it (section.pane[data-pane] > .pbody under its header). */
  function paneBox(id: string, r: { left: number; top: number; width: number; height: number; head?: number }) {
    const el = document.createElement("section");
    el.className = "pane";
    el.dataset.pane = id;
    const body = document.createElement("div");
    body.className = "pbody";
    el.appendChild(body);
    const rect = (x: number, y: number, w: number, hh: number) => ({ left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, x, y, toJSON: () => ({}) }) as DOMRect;
    el.getBoundingClientRect = () => rect(r.left, r.top, r.width, r.height);
    const head = r.head ?? 34;
    body.getBoundingClientRect = () => rect(r.left, r.top + head, r.width, r.height - head);
    document.body.appendChild(el);
    paneEls.push(el);
  }

  function openPanes(focus: string | null = "n1") {
    apps.value = Object.keys(ACTIONS).map((id) => ({
      id, enabled: true, version: "1", scope: { kind: "personal" },
      manifest: { name: NAMES[id], views: [{ id: "main", title: NAMES[id] }], actions: ACTIONS[id].map(([aid, title]) => ({ id: aid, title, sideEffect: "none", handler: "worker" })) },
    })) as never;
    const files: ViewItem = { id: "f1", appId: FILES, viewId: "main", slot: "pane" };
    const notes: ViewItem = { id: "n1", appId: NOTES, viewId: "main", slot: "pane" };
    layout.value = { mode: 2, items: [files, notes] } as never;
    focusedId.value = focus;
  }

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "",
    });
    apps.value = [];
    layout.value = emptyLayout();
    focusedId.value = null;
    winW.value = 1400; winH.value = 900;
    labBar.value = false;
    paletteOpen.value = true;
  });

  describe("the bar knows the pane: switch off", () => {
    it("stays window-centred and keeps today's order, with a focused pane on screen", async () => {
      openPanes();
      paneBox("f1", { left: 100, top: 50, width: 600, height: 800 });
      paneBox("n1", { left: 700, top: 50, width: 600, height: 800 });
      act(() => render(h(Palette, {}), env.root)); await flush();
      expect(palette().classList.contains("anchored")).toBe(false);
      expect(palette().getAttribute("style")).toBeNull();
      expect(palette().getAttribute("aria-label")).toBe("Command bar");
      expect(env.root.querySelector(".pal-bar-tail")).toBeNull();
      expect(sections()[0]).toBe("Actions");
      expect(sections()).not.toContain("In Notes");
      expect(rows().slice(0, 3)).toEqual(["Open file", "Find file", "New note"]); // three of each kind until something is typed
      expect(barAnchorPane.value).toBeNull();
      await type("find");
      expect(rows().slice(0, 2)).toEqual(["Find file", "Find in notes"]);
    });
  });

  describe("the bar knows the pane: switch on", () => {
    beforeEach(() => { labBar.value = true; });

    it("is over its pane from the first render, so it never opens mid-window and slides there", async () => {
      openPanes();
      paneBox("n1", { left: 700, top: 50, width: 600, height: 800, head: 30 });
      render(h(Palette, {}), env.root); // no act: what is on screen before any effect has drawn again
      expect(palette().classList.contains("anchored")).toBe(true);
      expect(palette().style.left).toBe("1000px");
      await flush();
      expect(palette().style.left).toBe("1000px");
    });

    it("opens over the focused pane: centred on it, under its header, and names it", async () => {
      openPanes();
      paneBox("f1", { left: 100, top: 50, width: 600, height: 800 });
      paneBox("n1", { left: 700, top: 50, width: 600, height: 800, head: 30 });
      act(() => render(h(Palette, {}), env.root)); await flush();
      const p = palette();
      expect(p.classList.contains("anchored")).toBe(true);
      // centre 700 + 300 = 1000; width min(640, 600 - 24) = 576; top = body top (50 + 30) + 6
      expect(p.style.left).toBe("1000px");
      expect(p.style.width).toBe("576px");
      expect(p.style.getPropertyValue("--pal-top")).toBe("86px");
      expect(p.getAttribute("aria-label")).toBe("Command bar for Notes");
      expect(env.root.querySelector(".pal-anchor")?.textContent).toBe("in Notes");
      expect(env.root.querySelector<HTMLElement>(".pal-bar-tail")?.style.left).toBe("288px");
      expect(barAnchorPane.value).toBe("n1");
      act(() => render(null, env.root));
      expect(barAnchorPane.value).toBeNull();
    });

    it("lists the focused app's own commands first under its name, then everything else as before", async () => {
      openPanes();
      paneBox("n1", { left: 700, top: 50, width: 600, height: 800 });
      act(() => render(h(Palette, {}), env.root)); await flush();
      expect(sections().slice(0, 2)).toEqual(["In Notes", "Actions"]);
      expect(rows().slice(0, 5)).toEqual(["New note", "Find in notes", "Recently opened file", "Open file", "Find file"]);
      // the app's rows are not listed twice
      expect(rows().filter((r) => r === "New note")).toHaveLength(1);
    });

    it("follows focus to another pane", async () => {
      openPanes();
      paneBox("f1", { left: 100, top: 50, width: 600, height: 800 });
      paneBox("n1", { left: 700, top: 50, width: 600, height: 800 });
      act(() => render(h(Palette, {}), env.root)); await flush();
      act(() => { focusedId.value = "f1"; }); await flush();
      expect(palette().style.left).toBe("400px");
      expect(sections()[0]).toBe("In Files");
      expect(rows().slice(0, 2)).toEqual(["Open file", "Find file"]);
      expect(barAnchorPane.value).toBe("f1");
    });

    it("typing gives the app's own commands a boost, not a pin", async () => {
      openPanes();
      paneBox("n1", { left: 700, top: 50, width: 600, height: 800 });
      act(() => render(h(Palette, {}), env.root)); await flush();
      // "Find in notes" (80 + boost) beats "Find file" (80): the app's section leads
      await type("find");
      expect(sections()[0]).toBe("In Notes");
      expect(rows().slice(0, 2)).toEqual(["Find in notes", "Find file"]);
      // "Open file" matches clearly better than Notes' "Recently opened file", even with the boost: today's order
      await type("open file");
      expect(sections()).not.toContain("In Notes");
      expect(rows().slice(0, 2)).toEqual(["Open file", "Recently opened file"]);
    });

    it("stays centred with no pane on screen", async () => {
      act(() => render(h(Palette, {}), env.root)); await flush();
      expect(palette().classList.contains("anchored")).toBe(false);
      expect(palette().getAttribute("style")).toBeNull();
      expect(env.root.querySelector(".pal-anchor")).toBeNull();
      expect(barAnchorPane.value).toBeNull();
    });

    it("stays centred when the focused pane is too narrow, but still lists its app's commands first", async () => {
      openPanes();
      paneBox("n1", { left: 1000, top: 50, width: BAR_MIN_PANE - 1, height: 800 });
      act(() => render(h(Palette, {}), env.root)); await flush();
      expect(palette().classList.contains("anchored")).toBe(false);
      expect(sections()[0]).toBe("In Notes");
    });

    it("is never anchored in the floating palette window", async () => {
      openPanes();
      paneBox("n1", { left: 700, top: 50, width: 600, height: 800 });
      act(() => render(h(Palette, { standalone: true }), env.root)); await flush();
      expect(palette().classList.contains("anchored")).toBe(false);
      expect(sections()).not.toContain("In Notes");
    });
  });

  describe("barPlacement", () => {
    const win = { w: 1200, h: 800 };
    it("centres on the pane, under its body's top", () => {
      expect(barPlacement({ left: 0, top: 40, width: 800, height: 700, bodyTop: 74 }, win)).toEqual({ centre: 400, top: 80, width: 640, tail: 320 });
    });
    it("clamps to the window and moves the pointer to stay over the pane", () => {
      const p = barPlacement({ left: 700, top: 40, width: 700, height: 700 }, win)!;
      expect(p.width).toBe(640);
      expect(p.centre).toBe(1200 - 8 - 320);
      expect(p.tail).toBeGreaterThan(320);
      expect(barPlacement({ left: 0, top: 790, width: 800, height: 10 }, win)!.top).toBe(800 - 260);
    });
    it("grows with a wide pane and with larger text, and never past the pane", () => {
      const wide = { w: 2600, h: 1300 };
      const at = (width: number, scale?: number) => barPlacement({ left: 0, top: 40, width, height: 1200 }, wide, scale)?.width;
      expect([at(900), at(1200), at(2300)]).toEqual([640, 744, 860]);
      expect(at(1200, 1.25)).toBe(930);
      expect(at(700, 1.5)).toBe(700 - 24);
    });
    it("falls back to centred (null) without a pane or for a narrow one", () => {
      expect(barPlacement(null, win)).toBeNull();
      expect(barPlacement({ left: 0, top: 0, width: BAR_MIN_PANE - 1, height: 500 }, win)).toBeNull();
      expect(barPlacement({ left: 0, top: 0, width: 600, height: 0 }, win)).toBeNull();
    });
  });

  describe("leadWithApp", () => {
    const act1 = (id: string, appId: string, title: string) => ({ id: `action:${id}`, kind: "action" as const, title, data: { id, appId } });
    const groups = () => [
      { kind: "calc" as const, title: "Calculator", items: [{ id: "calc", kind: "calc" as const, title: "4" }] },
      { kind: "action" as const, title: "Actions", items: [act1("a", "x", "A"), act1("b", "me", "B")] },
    ];
    it("keeps the calculation on top and puts the app's section after it", () => {
      const out = leadWithApp(groups(), { appId: "me", title: "In Me", score: () => 50 });
      expect(out.map((g) => g.title)).toEqual(["Calculator", "In Me", "Actions"]);
      expect(out[2].items.map((i) => i.id)).toEqual(["action:a"]);
    });
    it("leads with the app's launcher command, before its action of the same score, and leaves other apps' commands where they are", () => {
      const cmd = (appId: string, title: string) => ({ id: `launch:${appId}/x`, kind: "launch" as const, title, data: { from: "app", appId, appName: appId, command: { id: "x", title, mode: "screen" } } });
      const g = [{ kind: "action" as const, title: "Actions", items: [act1("b", "me", "Tick a habit")] }, { kind: "launch" as const, title: "Commands", items: [cmd("me", "Tick a habit"), cmd("other", "Tick a box")] }];
      const out = leadWithApp(g, { appId: "me", title: "In Me", score: () => 50 });
      expect(out.map((x) => [x.title, x.items.map((i) => i.id)])).toEqual([["In Me", ["launch:me/x", "action:b"]], ["Commands", ["launch:other/x"]]]);
    });
    it("does not lead with a row that takes any words: what was found stays first", () => {
      const verb = { id: "typed:quick", kind: "typed" as const, title: "Save a quick note: “paint”", data: { action: { id: "notes.new.v1", appId: "me" } } };
      const g = [{ kind: "note" as const, title: "Notes", items: [{ id: "n1", kind: "note" as const, title: "Buy paint" }] }, { kind: "typed" as const, title: "With what you typed", items: [verb] }];
      expect(leadWithApp(g, { appId: "me", title: "In Me", score: () => 50 })).toBe(g);
    });
    it("leaves the groups alone when another row beats the app's best by more than the boost", () => {
      const g = groups();
      expect(leadWithApp(g, { appId: "me", title: "In Me", score: (i) => (i.id === "action:a" ? 50 + BAR_BOOST + 1 : 50) })).toBe(g);
    });
  });
});

describe("Palette · answers", () => {
  const NOTES = "dev.mini.notes", FILES = "dev.mini.files", BROWSER = "dev.mini.browser";
  const HOST_ACTIONS = [
    { id: "browser.fixture.read.v1", title: "Read browser fixture", sideEffect: "none", handler: "worker", appId: BROWSER, appName: "Browser", input: { type: "object", properties: {} } },
    { id: "notes.list.v1", title: "List notes", sideEffect: "none", handler: "worker", appId: NOTES, appName: "Notes", input: { type: "object", properties: {} } },
    { id: "notes.archive.v1", title: "Archive old notes", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: { type: "object", properties: {} } },
    { id: "files.count.v1", title: "Count files", sideEffect: "none", handler: "worker", appId: FILES, appName: "Files", input: { type: "object", properties: {} } },
  ];
  const OUTPUT: Record<string, unknown> = {
    "browser.fixture.read.v1": { message: "Browser fixture completed." },
    "notes.list.v1": { notes: [{ id: "a", title: "Ring buffers" }, { id: "b", title: "Queue notes" }] },
    "notes.archive.v1": { message: "Archived 4 notes." },
    "files.count.v1": { files: 12 },
  };
  const invokes: InvokeRequest[] = [];

  const app = (id: string, name: string) => ({
    id, enabled: true, version: "1", scope: { kind: "personal" },
    manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }], actions: HOST_ACTIONS.filter((a) => a.appId === id).map(({ id: aid, title, sideEffect, handler, input }) => ({ id: aid, title, sideEffect, handler, input })) },
  });

  const flush = async (ms = 0) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
  const sections = () => [...env.root.querySelectorAll(".pal-sec")].map((s) => s.textContent);
  const selected = () => env.root.querySelector<HTMLElement>('[role="option"][aria-selected="true"] .tl .a')?.textContent;
  const button = (text: string) => [...env.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
  const group = (title: string) => [...env.root.querySelectorAll<HTMLElement>('[role="group"]')].find((g) => g.getAttribute("aria-label") === title);
  const groupRows = (title: string) => [...(group(title)?.querySelectorAll(".tl .a") ?? [])].map((s) => s.textContent);
  async function press(key: string, o: KeyboardEventInit = {}) {
    const t = (document.activeElement ?? document.body) as HTMLElement;
    await act(async () => { t.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o })); });
  }
  async function type(text: string) {
    const el = must(field(), "field");
    act(() => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
  }
  async function arrowTo(text: string) {
    for (let i = 0; i < 40 && selected() !== text; i++) await press("ArrowDown");
    expect(selected()).toBe(text);
  }
  const mount = async () => { paletteOpen.value = true; act(() => render(h(Palette, {}), env.root)); await flush(); };
  const unmount = () => { act(() => render(null, env.root)); paletteOpen.value = false; };
  /** Run `title` from the bar with Return, as the person would. */
  async function runFromBar(title: string) {
    await mount();
    await type(title);
    await arrowTo(title);
    await press("Enter");
    await flush();
    unmount();
  }

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "",
        invoke: async (r: InvokeRequest) => { invokes.push(r); return { status: "ok", invocation: "i", output: OUTPUT[r.action] ?? {} }; },
        usage: async () => usageInfo.peek() ?? { enabled: false, apps: [] }, usageRecord: async () => ({}),
    });
    palettePins.value = [];
    barAnswers.value = [];
    invokes.length = 0;
    lassoSelection.value = null;
    apps.value = [app(NOTES, "Notes"), app(FILES, "Files"), app(BROWSER, "Browser")] as never;
    const notes: ViewItem = { id: "n1", appId: NOTES, viewId: "main", slot: "pane" };
    const files: ViewItem = { id: "f1", appId: FILES, viewId: "main", slot: "pane" };
    layout.value = { ...emptyLayout(), mode: 2, items: [notes, files] } as never;
    focusedId.value = "n1";
    winW.value = 1400; winH.value = 900;
    labBar.value = true; labBarAnswers.value = true;
  });
  afterEach(() => {
    unmount(); labBar.value = false; labBarAnswers.value = false;
    barAnswers.value = [];
    layout.value = emptyLayout();
    apps.value = [];
    localStorage.clear();
    vi.unstubAllGlobals(); vi.clearAllMocks();
  });

  describe("recent answers from the pane", () => {
    it("an answer run from the bar is listed over that app's pane, after its own commands, newest first", async () => {
      await runFromBar("List notes");
      await runFromBar("Archive old notes");
      expect(invokes.map((r) => r.action)).toEqual(["notes.list.v1", "notes.archive.v1"]);
      await mount();
      const s = sections();
      expect(s).toContain("Recent answers in Notes");
      expect(s.indexOf("Recent answers in Notes")).toBe(s.indexOf("In Notes") + 1);
      expect(groupRows("Recent answers in Notes")).toEqual(["Archived 4 notes.", "2 notes: Ring buffers, Queue notes"]);
      // Typing puts them away.
      await type("list");
      expect(sections()).not.toContain("Recent answers in Notes");
    });

    it("runs a Browser action and shows its immediate answer without keeping it in Recent Answers", async () => {
      const browser: ViewItem = { id: "b1", appId: BROWSER, viewId: "main", slot: "pane" };
      layout.value = { ...emptyLayout(), items: [browser] };
      focusedId.value = browser.id;
      await runFromBar("Read browser fixture");
      expect(invokes.map((r) => r.action)).toEqual(["browser.fixture.read.v1"]);
      expect(toasts.value.some((t) => t.text === "Browser fixture completed.")).toBe(true);
      expect(barAnswers.value).toEqual([]);
      await mount();
      expect(sections()).not.toContain("Recent answers in Browser");
      expect(button("Ask again")).toBeUndefined();
    });

    it("each pane lists its own app's answers only", async () => {
      await runFromBar("List notes");
      focusedId.value = "f1";
      await mount();
      expect(sections()).not.toContain("Recent answers in Files");
      expect(sections()).not.toContain("Recent answers in Notes");
      unmount();
      await runFromBar("Count files");
      await mount();
      expect(groupRows("Recent answers in Files")).toEqual(["files: 12"]);
    });

    it("Return copies the answer and its items; nothing runs", async () => {
      const writeText = vi.fn(async () => {});
      vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
      await runFromBar("List notes");
      invokes.length = 0;
      await mount();
      await arrowTo("2 notes: Ring buffers, Queue notes");
      expect(env.root.querySelector(".pal-answer-lines")?.textContent).toBe("Ring buffersQueue notes");
      await press("Enter");
      await flush();
      expect(writeText).toHaveBeenCalledWith("2 notes: Ring buffers, Queue notes\n- Ring buffers\n- Queue notes");
      expect(invokes).toEqual([]);
      expect(toasts.value.some((t) => t.text === "Copied the answer.")).toBe(true);
    });

    it("Ask again runs the read-only question once more on the person's press; a local change cannot be asked again", async () => {
      await runFromBar("List notes");
      await runFromBar("Archive old notes");
      invokes.length = 0;
      await mount();
      await arrowTo("Archived 4 notes.");
      expect(button("Ask again")).toBeUndefined();
      await arrowTo("2 notes: Ring buffers, Queue notes");
      expect(invokes).toEqual([]);
      act(() => must(button("Ask again"), "Ask again").click());
      await flush();
      expect(invokes.map((r) => r.action)).toEqual(["notes.list.v1"]);
      expect(paletteOpen.value).toBe(false);
    });

    it("Forget drops the answer", async () => {
      await runFromBar("Archive old notes");
      await mount();
      await arrowTo("Archived 4 notes.");
      act(() => must(button("Forget"), "Forget").click());
      await flush();
      expect(sections()).not.toContain("Recent answers in Notes");
      expect(barAnswers.value).toEqual([]);
    });

    it("with Recent answers off, the bar keeps and shows nothing", async () => {
      labBarAnswers.value = false;
      await runFromBar("List notes");
      expect(invokes).toHaveLength(1);
      expect(barAnswers.value).toEqual([]);
      await mount();
      expect(sections()).not.toContain("Recent answers in Notes");
    });

    it("with the lab off, nothing is kept or shown", async () => {
      labBar.value = false;
      await runFromBar("List notes");
      expect(invokes).toHaveLength(1);
      expect(barAnswers.value).toEqual([]);
      labBar.value = true;
      await mount();
      expect(sections()).not.toContain("Recent answers in Notes");
    });

    it("switching Recent answers off forgets what was kept, so on again starts empty", async () => {
      await runFromBar("List notes");
      expect(barAnswers.value).toHaveLength(1);
      labBarAnswers.value = false;
      expect(barAnswers.value).toEqual([]);
      labBarAnswers.value = true;
      await mount();
      expect(sections()).not.toContain("Recent answers in Notes");
    });

    it("switching the bar it rides on off forgets them too", async () => {
      await runFromBar("List notes");
      expect(barAnswers.value).toHaveLength(1);
      labBar.value = false;
      expect(barAnswers.value).toEqual([]);
    });
  });
});

describe("Palette · copycall", () => {
  /** The value, or a failed test: in place of a non-null assertion. */
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const NOTES = "dev.mini.notes";
  const SCHEMA = { type: "object", properties: { title: { type: "string" }, pinned: { type: "boolean" }, size: { type: "integer" } }, required: ["title", "size"] };
  const HOST_ACTIONS = [
    { id: "notes.create.v2", title: "Create note", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: SCHEMA },
    { id: "notes.list.v1", title: "List notes", sideEffect: "none", handler: "worker", appId: NOTES, appName: "Notes" },
  ];

  let writeText: ReturnType<typeof vi.fn>;
  const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const input = () => must(env.root.querySelector<HTMLInputElement>(".pal-head input"), ".pal-head input");
  const lines = () => [...env.root.querySelectorAll(".pal-call")].map((s) => s.textContent);
  const alt = async (down: boolean) => { act(() => { window.dispatchEvent(new KeyboardEvent(down ? "keydown" : "keyup", { key: "Alt", altKey: down, bubbles: true })); }); await flush(); };
  /** Make the page report a platform (the palette reads it each render through the kit's platformKind). */
  const setPlatform = (platform: string) => { Object.defineProperty(navigator, "platform", { configurable: true, get: () => platform }); };
  const chord = async (target: EventTarget, init: KeyboardEventInit) => { act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init })); }); await flush(); };
  const showCallsKey = (mac: boolean): KeyboardEventInit => ({ key: ">", code: "Period", shiftKey: true, metaKey: mac, ctrlKey: !mac });
  const toggleBtn = () => env.root.querySelector<HTMLButtonElement>(".pal-call-toggle");
  const type = async (text: string) => { act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "", invoke: vi.fn(async () => ({ status: "ok" })),
    });
    writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText, readText: async () => "" } });
    apps.value = [{ id: NOTES, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: "Notes", views: [{ id: "main", title: "Notes" }], actions: [] } }] as never;
    layout.value = emptyLayout();
    labBar.value = false;
    labCopyCall.value = false;
    paletteOpen.value = true;
  });
  afterEach(() => {
    labCopyCall.value = false;
    callsToggled.value = false; callHeld.value = false;
    paletteOpen.value = false;
    vi.unstubAllGlobals(); vi.clearAllMocks();
    delete (navigator as unknown as Record<string, unknown>).platform;
  });

  describe("copy as call: switch off", () => {
    it("holding ⌥ shows nothing and ⌥C copies nothing", async () => {
      act(() => render(h(Palette, {}), env.root)); await flush();
      const before = must(env.root.querySelector(".pal-list"), ".pal-list").innerHTML;
      await alt(true);
      expect(lines()).toEqual([]);
      expect(env.root.querySelector(".pal-call-copy")).toBeNull();
      expect(must(env.root.querySelector(".pal-list"), ".pal-list").innerHTML).toBe(before);
      expect(must(env.root.querySelector(".pal-foot"), ".pal-foot").textContent).not.toContain("calls");
      act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "ç", code: "KeyC", altKey: true, bubbles: true })); });
      await flush();
      expect(writeText).not.toHaveBeenCalled();
    });
  });

  describe("copy as call: switch on, holding Option on a Mac", () => {
    beforeEach(() => { labCopyCall.value = true; setPlatform("MacIntel"); });

    it("⌥ shows each action row's line in its description; releasing it hides them", async () => {
      act(() => render(h(Palette, {}), env.root)); await flush();
      expect(lines()).toEqual([]);
      expect(must(env.root.querySelector(".pal-foot"), ".pal-foot").textContent).toContain("hold for calls");
      await alt(true);
      expect(lines()).toEqual([`mini call notes.create.v2 '{"title":"<title>","size":<size>}'`, "mini call notes.list.v1"]);
      const row = must(env.root.querySelector<HTMLElement>(".pal-item.with-call"), ".pal-item.with-call");
      const desc = must(row.getAttribute("aria-describedby"), "aria-describedby");
      expect(document.getElementById(desc)?.textContent).toBe(lines()[0]);
      expect(must(env.root.querySelector(".pal-foot"), ".pal-foot").textContent).toContain("copy call");
      await alt(false);
      expect(lines()).toEqual([]);
      expect(env.root.querySelector(".pal-call-copy")).toBeNull();
      expect(env.root.querySelector(".pal-item[aria-describedby]")).toBeNull();
    });

    it("Copy copies the line, and ⌥C copies the selected row's; typed values never go in", async () => {
      act(() => render(h(Palette, {}), env.root)); await flush();
      // Something typed in the selected action's form is not part of the line.
      const field = must(env.root.querySelector<HTMLInputElement>("#pf_title"), "#pf_title");
      act(() => { field.value = "My secret plans"; field.dispatchEvent(new Event("input", { bubbles: true })); });
      await alt(true);
      const copies = [...env.root.querySelectorAll<HTMLButtonElement>(".pal-call-copy")];
      expect(copies).toHaveLength(2);
      act(() => { must(copies[1], "second .pal-call-copy").click(); }); await flush();
      expect(writeText).toHaveBeenLastCalledWith("mini call notes.list.v1");
      act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true })); }); await flush();
      act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "ç", code: "KeyC", altKey: true, bubbles: true })); }); await flush();
      expect(writeText).toHaveBeenLastCalledWith(`mini call notes.create.v2 '{"title":"<title>","size":<size>}'`);
      expect(writeText.mock.calls.flat().join(" ")).not.toContain("secret");
    });

    it("⌥C reports a clipboard that refuses, or is missing, instead of staying silent", async () => {
      const { toasts } = await import("../state/store");
      act(() => render(h(Palette, {}), env.root)); await flush();
      await alt(true);
      const copyKey = () => act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "ç", code: "KeyC", altKey: true, bubbles: true })); });
      toasts.value = [];
      writeText.mockRejectedValueOnce(new Error("denied"));
      copyKey(); await flush();
      expect(toasts.value.map((t) => t.text)).toContain("Mini could not copy that. Select the line and copy it.");
      toasts.value = [];
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
      copyKey(); await flush();
      expect(toasts.value.map((t) => t.text)).toContain("Mini could not copy that. Select the line and copy it.");
    });

    it("losing window focus drops the held ⌥", async () => {
      act(() => render(h(Palette, {}), env.root)); await flush();
      await alt(true);
      expect(lines().length).toBe(2);
      act(() => { window.dispatchEvent(new Event("blur")); }); await flush();
      expect(lines()).toEqual([]);
    });

    it("shows no line on rows that are not actions", async () => {
      act(() => render(h(Palette, {}), env.root)); await flush();
      await type("settings");
      await alt(true);
      expect(env.root.querySelectorAll(".pal-item").length).toBeGreaterThan(0);
      expect(lines()).toEqual([]);
    });
  });

  describe("callLine", () => {
    it("uses the CLI's syntax with placeholders by type", () => {
      expect(callLine({ id: "water.log.v1" }, schemaToFields({ type: "object", properties: { ml: { type: "number" } }, required: ["ml"] }))).toBe(`mini call water.log.v1 '{"ml":<ml>}'`);
      expect(callLine({ id: "a.b.v1" }, [])).toBe("mini call a.b.v1");
      expect(placeholderInput(schemaToFields({ type: "object", properties: { mode: { type: "string", enum: ["fast", "slow"] }, note: { type: "string" } } }))).toBe(`{"mode":"<fast|slow>","note":"<note>"}`);
    });
    it("quotes for the shell only when needed", () => {
      expect(shellWord("notes.create.v1")).toBe("notes.create.v1");
      expect(shellWord(`{"a":"it's"}`)).toBe(`'{"a":"it'\\''s"}'`);
    });
  });

  describe("copy as call: Show commands, no held key", () => {
    beforeEach(() => { labCopyCall.value = true; });

    it("on Linux a held Alt shows nothing; Show commands does, until pressed again", async () => {
      setPlatform("Linux x86_64");
      act(() => render(h(Palette, {}), env.root)); await flush();
      const foot = () => must(must(env.root.querySelector(".pal-foot"), ".pal-foot").textContent, ".pal-foot text");
      expect(foot()).not.toContain("⌥");
      expect(foot()).not.toContain("hold for calls");
      expect(foot()).toContain("Ctrl+Shift+.");
      await alt(true);
      expect(lines()).toEqual([]);
      await alt(false);
      expect(must(toggleBtn(), ".pal-call-toggle").getAttribute("aria-pressed")).toBe("false");
      expect(must(toggleBtn(), ".pal-call-toggle").getAttribute("aria-keyshortcuts")).toBe("Control+Shift+.");
      act(() => { must(toggleBtn(), ".pal-call-toggle").click(); }); await flush();
      expect(must(toggleBtn(), ".pal-call-toggle").getAttribute("aria-pressed")).toBe("true");
      expect(lines()).toEqual([`mini call notes.create.v2 '{"title":"<title>","size":<size>}'`, "mini call notes.list.v1"]);
      expect(foot()).toContain("Ctrl+C");
      expect(foot()).toContain("hide calls");
      expect(document.activeElement).toBe(input());
      // Typing keeps them shown (they stay for the session, not for one query).
      await type("list");
      expect(lines()).toEqual(["mini call notes.list.v1"]);
      act(() => { must(toggleBtn(), ".pal-call-toggle").click(); }); await flush();
      expect(lines()).toEqual([]);
    });

    it("Ctrl+Shift+. toggles from the search field and from a row's form on Windows", async () => {
      setPlatform("Win32");
      expect(platformKind()).toBe("windows");
      act(() => render(h(Palette, {}), env.root)); await flush();
      await chord(input(), showCallsKey(false));
      expect(lines().length).toBe(2);
      await chord(must(env.root.querySelector<HTMLInputElement>("#pf_title"), "#pf_title"), showCallsKey(false));
      expect(lines()).toEqual([]);
      // ⇧⌘ on Windows is the Windows key, not the chord.
      await chord(input(), showCallsKey(true));
      expect(lines()).toEqual([]);
    });

    it("Ctrl+C copies the selected row's call while shown and nothing is selected; selected text copies as usual", async () => {
      setPlatform("Linux x86_64");
      act(() => render(h(Palette, {}), env.root)); await flush();
      // Not shown: Ctrl+C is left alone.
      await chord(input(), { key: "c", code: "KeyC", ctrlKey: true });
      expect(writeText).not.toHaveBeenCalled();
      await chord(input(), showCallsKey(false));
      await chord(input(), { key: "c", code: "KeyC", ctrlKey: true });
      expect(writeText).toHaveBeenLastCalledWith(`mini call notes.create.v2 '{"title":"<title>","size":<size>}'`);
      writeText.mockClear();
      await type("notes");
      act(() => { input().setSelectionRange(0, 3); });
      const e = new KeyboardEvent("keydown", { key: "c", code: "KeyC", ctrlKey: true, bubbles: true, cancelable: true });
      act(() => { input().dispatchEvent(e); }); await flush();
      expect(writeText).not.toHaveBeenCalled();
      expect(e.defaultPrevented).toBe(false);
    });

    it("on a Mac ⇧⌘. keeps the calls shown after Option is let go", async () => {
      setPlatform("MacIntel");
      act(() => render(h(Palette, {}), env.root)); await flush();
      await chord(input(), showCallsKey(true));
      expect(lines().length).toBe(2);
      await alt(true); await alt(false);
      expect(lines().length).toBe(2);
      expect(must(env.root.querySelector(".pal-foot"), ".pal-foot").textContent).toContain("⌥C");
    });

    it("stays on after the palette closes, until the chord again or Escape", async () => {
      setPlatform("Linux x86_64");
      act(() => render(h(Palette, {}), env.root)); await flush();
      act(() => { must(toggleBtn(), ".pal-call-toggle").click(); }); await flush();
      expect(lines().length).toBe(2);
      act(() => render(null, env.root)); await flush();
      // One toggle for the window: the top bar and widgets show calls meanwhile, and the palette does when it opens again.
      expect(callsToggled.value).toBe(true);
      act(() => render(h(Palette, {}), env.root)); await flush();
      expect(lines().length).toBe(2);
      expect(must(toggleBtn(), ".pal-call-toggle").getAttribute("aria-pressed")).toBe("true");
      await chord(input(), { key: "Escape" });
      expect(callsToggled.value).toBe(false);
      act(() => render(h(Palette, {}), env.root)); await flush();
      expect(lines()).toEqual([]);
      expect(must(toggleBtn(), ".pal-call-toggle").getAttribute("aria-pressed")).toBe("false");
    });

    it("says when the calls show and hide", async () => {
      setPlatform("Linux x86_64");
      act(() => render(h(Palette, {}), env.root)); await flush();
      const status = () => must(env.root.querySelector("[role=status]"), "status").textContent ?? "";
      await chord(input(), showCallsKey(false));
      expect(status()).toContain("Showing each action's command line until you press the keys again or Escape.");
      await chord(input(), showCallsKey(false));
      expect(status()).toContain("Command lines hidden.");
    });

    it("with the switch off there is no toggle and the chord does nothing", async () => {
      labCopyCall.value = false;
      setPlatform("Linux x86_64");
      act(() => render(h(Palette, {}), env.root)); await flush();
      expect(toggleBtn()).toBeNull();
      const e = new KeyboardEvent("keydown", { ...showCallsKey(false), bubbles: true, cancelable: true });
      act(() => { input().dispatchEvent(e); }); await flush();
      expect(e.defaultPrevented).toBe(false);
      expect(lines()).toEqual([]);
    });
  });

  describe("callToggle: platform", () => {
    const nav = (platform: string, extra: Record<string, unknown> = {}) => ({ platform, userAgent: "", ...extra });
    it("only Apple keyboards hold Option for calls", () => {
      expect(holdShowsCalls(platformKind(nav("MacIntel")))).toBe(true);
      expect(holdShowsCalls(platformKind(nav("iPad")))).toBe(true);
      expect(holdShowsCalls(platformKind(nav("Win32")))).toBe(false);
      expect(holdShowsCalls(platformKind(nav("Linux x86_64")))).toBe(false);
      expect(holdShowsCalls(platformKind(nav("", { userAgentData: { platform: "Windows" } })))).toBe(false);
      expect(holdShowsCalls("other")).toBe(false);
    });
    it("reads the chord from the physical key and the platform's command key", () => {
      const k = (o: Partial<KeyboardEvent>) => ({ key: ">", code: "Period", ctrlKey: false, altKey: false, shiftKey: true, metaKey: false, ...o });
      expect(isShowCallsKey(k({ metaKey: true }), "mac")).toBe(true);
      expect(isShowCallsKey(k({ ctrlKey: true }), "mac")).toBe(false);
      expect(isShowCallsKey(k({ ctrlKey: true }), "windows")).toBe(true);
      expect(isShowCallsKey(k({ ctrlKey: true }), "linux")).toBe(true);
      expect(isShowCallsKey(k({ ctrlKey: true, altKey: true }), "linux")).toBe(false);
      expect(isShowCallsKey(k({ ctrlKey: true, repeat: true }), "linux")).toBe(false);
      // The Voice island's end key (⌘. / Ctrl+.) has no Shift and is not this chord.
      expect(isShowCallsKey(k({ ctrlKey: true, shiftKey: false, key: "." }), "linux")).toBe(false);
      expect(ariaShowCalls("mac")).toBe("Meta+Shift+.");
      expect(ariaShowCalls("windows")).toBe("Control+Shift+.");
    });
    it("copies with ⌥C anywhere and the copy key only while shown with nothing selected", () => {
      const c = (o: Partial<KeyboardEvent>) => ({ key: "c", code: "KeyC", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...o });
      expect(isCopyCallKey(c({ altKey: true, key: "ç" }), "mac", false, false)).toBe(true);
      expect(isCopyCallKey(c({ metaKey: true }), "mac", true, false)).toBe(true);
      expect(isCopyCallKey(c({ metaKey: true }), "mac", false, false)).toBe(false);
      expect(isCopyCallKey(c({ ctrlKey: true }), "linux", true, true)).toBe(false);
      expect(isCopyCallKey(c({ ctrlKey: true }), "linux", true, false)).toBe(true);
      expect(copyCallKey("mac")).toBe("Alt+C");
      expect(copyCallKey("windows")).toBe("Mod+C");
    });
  });

  describe("callToggle: no clash with listed shortcuts", () => {
    const oses: Os[] = ["mac", "windows", "linux"];
    it("the chord is held by nothing the shell, the Hyper layer, the palette or the Voice island already uses", () => {
      for (const os of oses) {
        const mine = canonical(SHOW_CALLS_KEY, os);
        expect(mine).toBe("Mod+Shift+.");
        const taken = [
          ...Object.values(DEFAULT_KEYS), ...Object.values(HYPER_DEFAULTS), ...SHELL_KEYS,
          ...PALETTE_COMMANDS.flatMap((c) => (c.shortcut ? [c.shortcut] : [])),
          ...SHORTCUTS.flatMap(([, rows]) => rows.flatMap(([, k]) => (typeof k === "object" && !Array.isArray(k) ? [k.sc] : []))),
          // The palette's own keys and the Voice island's end key (frame/voice/IslandHost.tsx).
          "Mod+Enter", ...Array.from({ length: 9 }, (_, i) => `Mod+${i + 1}`), "Mod+.", "Alt+C",
        ].map((k) => canonical(k, os));
        expect(taken).not.toContain(mine);
      }
    });
    it("the ⌘/ sheet lists it under Palette only while the switch is on", () => {
      const palette = (groups: ReturnType<typeof findShortcuts>) => must(groups.find(([g]) => g === "Palette"), "Palette group")[1].map(([n]) => n);
      expect(palette(findShortcuts(""))).not.toContain(must(COPY_CALL_ROWS[0], "first copy-call row")[0]);
      expect(palette(findShortcuts("", COPY_CALL_ROWS))).toContain("Show or hide the command behind each action");
      expect(findShortcuts("command behind", COPY_CALL_ROWS).map(([g]) => g)).toEqual(["Palette"]);
      expect(findShortcuts("").length).toBe(SHORTCUTS.length);
    });
  });
});

describe("Palette · flows", () => {
  const NOTES = "dev.mini.notes", BOARD = "dev.mini.teamboard", AGENT = "dev.mini.agent", MAIL = "dev.mini.mail";
  const SCHEMA_TEXT = { type: "object", required: ["text"], properties: { text: { type: "string", title: "Text" } } };
  const HOST_ACTIONS = [
    { id: "notes.create.v1", title: "Create a note", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: SCHEMA_TEXT },
    { id: "notes.archive.v1", title: "Archive old notes", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: { type: "object", properties: {} } },
    { id: "teamboard.task.create.v1", title: "Add a task", sideEffect: "local", handler: "worker", appId: BOARD, appName: "Board", input: { type: "object", required: ["title"], properties: { title: { type: "string" } } } },
    { id: "mail.send.v1", title: "Send the digest", sideEffect: "external", handler: "worker", appId: MAIL, appName: "Mail", input: { type: "object", properties: {} } },
    { id: "mail.purge.v1", title: "Purge the outbox", sideEffect: "destructive", handler: "worker", appId: MAIL, appName: "Mail", input: { type: "object", properties: {} } },
  ];
  const invokes: InvokeRequest[] = [];

  const app = (id: string, name: string, category = "productivity") => ({
    id, enabled: true, version: "1", scope: { kind: "personal" },
    manifest: { name, category, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }], actions: HOST_ACTIONS.filter((a) => a.appId === id).map(({ id: aid, title, sideEffect, handler, input }) => ({ id: aid, title, sideEffect, handler, input })) },
  });

  const flush = async (ms = 0) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const sections = () => [...env.root.querySelectorAll(".pal-sec")].map((s) => s.textContent);
  const rows = () => [...env.root.querySelectorAll('[role="option"] .tl .a')].map((s) => s.textContent);
  const selected = () => env.root.querySelector<HTMLElement>('[role="option"][aria-selected="true"] .tl .a')?.textContent;
  const button = (text: string) => [...env.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
  /** The red Run button of a destructive confirm step (focus lands on Back, so tests press Run on purpose). */
  const dangerRun = () => {
    const b = env.root.querySelector<HTMLButtonElement>(".pal-confirm button.danger");
    if (!b) throw new Error("no destructive Run button");
    return b;
  };
  async function press(key: string, o: KeyboardEventInit = {}) {
    const t = (document.activeElement ?? document.body) as HTMLElement;
    await act(async () => {
      const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o });
      t.dispatchEvent(ev);
      if ((key === "Enter" || key === " ") && !ev.defaultPrevented && t instanceof HTMLButtonElement) t.click();
    });
  }
  async function type(text: string) {
    const el = field();
    act(() => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
  }
  async function arrowTo(text: string) {
    for (let i = 0; i < 40 && selected() !== text; i++) await press("ArrowDown");
    expect(selected()).toBe(text);
  }
  const mount = async () => { act(() => render(h(Palette, {}), env.root)); await flush(); };

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "",
        invoke: async (r: InvokeRequest) => { invokes.push(r); return { status: "ok", invocation: "i", output: {} }; },
        usage: async () => usageInfo.peek() ?? { enabled: false, apps: [] }, usageRecord: async () => ({}),
    });
    palettePins.value = [];
    invokes.length = 0;
    lassoSelection.value = null;
    apps.value = [app(NOTES, "Notes"), app(BOARD, "Board"), app(AGENT, "Agent", "agent"), app(MAIL, "Mail")] as never;
    const notes: ViewItem = { id: "n1", appId: NOTES, viewId: "main", slot: "pane" };
    layout.value = { ...emptyLayout(), mode: 1, items: [notes] } as never;
    focusedId.value = "n1";
    winW.value = 1400; winH.value = 900;
    labBar.value = true;
    paletteOpen.value = true;
  });
  afterEach(() => {
    labBar.value = false;
    paletteOpen.value = false;
    lassoSelection.value = null;
    stageRequested.value = "full-shell";
    layout.value = emptyLayout();
    apps.value = [];
    localStorage.clear();
    vi.unstubAllGlobals(); vi.clearAllMocks();
  });

  describe("SRC-17: keyboard only", () => {
    it("⌘1 to ⌘9 run the row with that number, and the window's own ⌘1 never sees the key", async () => {
      await mount();
      const windowKeys = vi.fn();
      window.addEventListener("keydown", windowKeys);
      await type("archive");
      expect(rows()[0]).toBe("Archive old notes");
      await press("1", { code: "Digit1", metaKey: true, ctrlKey: true });
      window.removeEventListener("keydown", windowKeys);
      expect(windowKeys).not.toHaveBeenCalled();
      await flush();
      expect(invokes.map((r) => r.action)).toEqual(["notes.archive.v1"]);
      expect(paletteOpen.value).toBe(false);
    });

    it("a number past the list does nothing; an action with a field to fill is selected for its form", async () => {
      await mount();
      // A query tight enough to leave fewer than nine rows (looser ones fill all nine as the command set grows), so the digit
      // just past the last row exists.
      await type("createnote");
      const past = rows().length + 1;
      expect(rows()).toContain("Create a note");
      expect(past).toBeLessThanOrEqual(9);
      await press(String(past), { code: `Digit${past}`, metaKey: true, ctrlKey: true });
      expect(invokes).toEqual([]);
      expect(paletteOpen.value).toBe(true);
      const at = rows().indexOf("Create a note");
      await press(String(at + 1), { code: `Digit${at + 1}`, metaKey: true, ctrlKey: true });
      expect(selected()).toBe("Create a note");
      expect(invokes).toEqual([]);
      expect(paletteOpen.value).toBe(true);
    });

    it("while the command key is held the first rows show their number, and the foot names the keys", async () => {
      await mount();
      expect(env.root.querySelector(".pal-foot")?.textContent).toContain("1–9 pick");
      await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Meta", metaKey: true, ctrlKey: true })); });
      const kbds = [...env.root.querySelectorAll('[role="option"] .kbd, [role="option"] kbd')].map((k) => k.textContent);
      expect(kbds.slice(0, 2).every((k) => /1|2/.test(k ?? ""))).toBe(true);
      await act(async () => { window.dispatchEvent(new KeyboardEvent("keyup", { key: "Meta" })); });
    });

    it("Escape clears what was typed first, then closes", async () => {
      await mount();
      await type("archive");
      expect(env.root.querySelector(".pal-foot")?.textContent).toMatch(/esc clear/i);
      await press("Escape");
      expect(paletteOpen.value).toBe(true);
      expect(field().value).toBe("");
      expect(document.activeElement).toBe(field());
      await press("Escape");
      expect(paletteOpen.value).toBe(false);
    });

    it("each row says where it sits in the list", async () => {
      await mount();
      const opts = [...env.root.querySelectorAll('[role="option"]')];
      expect(opts[0].getAttribute("aria-posinset")).toBe("1");
      expect(opts[0].getAttribute("aria-setsize")).toBe(String(opts.length));
    });
  });

  describe("SRC-18: nothing matches", () => {
    it("says so, asks the agent first and offers the web; Return on the web row opens the search", async () => {
      const open = vi.fn();
      vi.stubGlobal("open", open);
      await mount();
      await type("zzqx flurble");
      // The other apps are still being asked: nothing is said to be missing yet.
      expect(env.root.querySelector(".pal-nomatch")?.textContent).toBe('Looking for “zzqx flurble” in your apps…');
      await vi.waitFor(() => expect(env.root.querySelector(".pal-nomatch")?.textContent).toBe('Nothing in Mini matches “zzqx flurble”.'));
      expect(sections().slice(0, 2)).toEqual(["Agent", "Web"]);
      expect(rows().slice(0, 2)).toEqual(['Ask the agent: “zzqx flurble”', 'Search the web for “zzqx flurble”']);
      await arrowTo('Search the web for “zzqx flurble”');
      await press("Enter");
      expect(open).toHaveBeenCalledWith("https://duckduckgo.com/?q=zzqx%20flurble", "_blank", "noopener,noreferrer");
      expect(paletteOpen.value).toBe(false);
    });

    it("offers the web even with no agent installed, and nothing at all when something matches", async () => {
      apps.value = apps.value.filter((a) => (a as { id: string }).id !== AGENT);
      await mount();
      await type("zzqx");
      expect(rows()).toContain('Search the web for “zzqx”');
      await type("archive");
      expect(env.root.querySelector(".pal-nomatch")).toBeNull();
      expect(rows().some((r) => r?.startsWith("Search the web"))).toBe(false);
    });

    it("with the lab off, the empty state is today's", async () => {
      labBar.value = false;
      apps.value = apps.value.filter((a) => (a as { id: string }).id !== AGENT);
      await mount();
      await type("zzqx");
      expect(rows().some((r) => r?.startsWith("Search the web"))).toBe(false);
      expect(env.root.querySelector(".pal-nomatch")).toBeNull();
      expect(rows()).toEqual(['Save as a note: "zzqx"', 'Add a board task: "zzqx"']);
    });
  });

  describe("SRC-06: confirm if risky", () => {
    it("an action that sends data out waits for its own Run; Escape backs out without running", async () => {
      await mount();
      await type("send the digest");
      await arrowTo("Send the digest");
      await press("Enter");
      expect(invokes).toEqual([]);
      const box = env.root.querySelector('.pal-confirm[role="group"]');
      expect(box?.textContent).toContain("Send the digest sends data out of Mini through Mail. Run it?");
      expect(document.activeElement?.textContent).toBe("Run Send the digest");
      await press("Escape");
      expect(env.root.querySelector(".pal-confirm")).toBeNull();
      expect(paletteOpen.value).toBe(true);
      expect(document.activeElement).toBe(field());
      expect(invokes).toEqual([]);
    });

    it("a destructive step lands on Back, so a second Return cancels; its own Run runs exactly what it showed", async () => {
      await mount();
      await type("purge");
      await arrowTo("Purge the outbox");
      await press("Enter");
      expect(env.root.querySelector(".pal-confirm")?.textContent).toContain("may not be undone");
      expect(document.activeElement?.textContent).toBe("Back");
      await press("Enter");
      await flush();
      expect(env.root.querySelector(".pal-confirm")).toBeNull();
      expect(document.activeElement).toBe(field());
      expect(invokes).toEqual([]);
      await press("Enter");
      await act(async () => { dangerRun().click(); });
      await flush();
      expect(invokes.map((r) => r.action)).toEqual(["mail.purge.v1"]);
      expect(paletteOpen.value).toBe(false);
    });

    it("Recipes by doing hears the confirmed run as a run that asked first, and a local action's run as a plain one", async () => {
      const heard: { id: string; how: unknown }[] = [];
      const off = tapActionsSeen((a, _i, _s, _at, how) => { heard.push({ id: a.id, how }); });
      try {
        await mount();
        await type("purge");
        await arrowTo("Purge the outbox");
        await press("Enter");
        await act(async () => { dangerRun().click(); });
        await flush();
        act(() => render(null, env.root));
        paletteOpen.value = true;
        await mount();
        await type("archive");
        await arrowTo("Archive old notes");
        await press("Enter");
        await flush();
      } finally { off(); }
      expect(heard).toEqual([{ id: "mail.purge.v1", how: { from: "bar", asked: true } }, { id: "notes.archive.v1", how: { from: "bar" } }]);
    });

    it("moving to another row puts the confirm step away; a local action runs at once", async () => {
      await mount();
      await type("send the digest");
      await arrowTo("Send the digest");
      await press("Enter");
      field().focus();
      await type("archive");
      expect(env.root.querySelector(".pal-confirm")).toBeNull();
      await press("Enter");
      await flush();
      expect(invokes.map((r) => r.action)).toEqual(["notes.archive.v1"]);
    });

    it("with the lab off, a risky action still waits for its confirm step: confirming is the core flow, not the lab's", async () => {
      labBar.value = false;
      await mount();
      await type("send the digest");
      await arrowTo("Send the digest");
      await press("Enter");
      await flush();
      expect(invokes).toEqual([]);
      expect(env.root.querySelector('.pal-confirm[role="group"]')?.textContent).toContain("Send the digest sends data out of Mini through Mail. Run it?");
      expect(document.activeElement?.textContent).toBe("Run Send the digest");
      await press("Escape");
      expect(env.root.querySelector(".pal-confirm")).toBeNull();
      expect(paletteOpen.value).toBe(true);
      await press("Enter");
      await press("Enter");
      await flush();
      expect(invokes.map((r) => r.action)).toEqual(["mail.send.v1"]);
    });
  });

  describe("SRC-15: pinned commands", () => {
    it("Pin to the top moves the row under Pinned, keeps it selected, and remembers it on this device", async () => {
      usageInfo.value = { enabled: true, apps: [{ app: MAIL, opens: 0, actions: [{ action: "mail.send.v1", count: 4 }] }] } as never;
      await mount();
      await type("digest");
      await arrowTo("Send the digest");
      expect(env.root.querySelector(".pal-pin-line")?.textContent).toContain("Used 4 times on this device");
      act(() => { button("Pin to the top")!.click(); });
      await flush();
      expect(JSON.parse(localStorage.getItem(PINS_KEY)!)).toEqual(["action:mail.send.v1"]);
      expect(sections()[0]).toBe("Pinned");
      expect(selected()).toBe("Send the digest");
      expect(env.root.querySelector('[role="status"][aria-live="polite"]')?.textContent).toContain("Pinned Send the digest. It now leads the bar.");
      await type("");
      expect(sections()[0]).toBe("Pinned");
      expect(rows()[0]).toBe("Send the digest");
      expect(rows().filter((r) => r === "Send the digest")).toHaveLength(1);
    });

    it("a pinned row leads a query it matches well, not a loose one; Unpin in the same place puts it back", async () => {
      localStorage.setItem(PINS_KEY, JSON.stringify(["action:notes.archive.v1"]));
      await mount();
      await type("arch");
      expect(sections()[0]).toBe("Pinned");
      await type("aon");
      expect(sections()).not.toContain("Pinned");
      await type("");
      expect(rows()[0]).toBe("Archive old notes");
      act(() => { button("Unpin from the top")!.click(); });
      await flush();
      expect(sections()).not.toContain("Pinned");
      expect(JSON.parse(localStorage.getItem(PINS_KEY)!)).toEqual([]);
    });

    it("with the lab off, pins are not shown and there is no pin button", async () => {
      localStorage.setItem(PINS_KEY, JSON.stringify(["action:notes.archive.v1"]));
      labBar.value = false;
      await mount();
      expect(sections()).not.toContain("Pinned");
      expect(env.root.querySelector(".pal-pin-line")).toBeNull();
    });

    const menuItems = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];
    const pinKey = (o: KeyboardEventInit = {}) => press("P", { code: "KeyP", shiftKey: true, metaKey: true, ctrlKey: true, ...o });

    it("the pin key pins the selected row and pins it again off, and the window never sees the key", async () => {
      await mount();
      await type("digest");
      await arrowTo("Send the digest");
      const windowKeys = vi.fn();
      window.addEventListener("keydown", windowKeys);
      await pinKey();
      window.removeEventListener("keydown", windowKeys);
      expect(windowKeys).not.toHaveBeenCalled();
      await flush();
      expect(palettePins.value).toEqual(["action:mail.send.v1"]);
      expect(sections()[0]).toBe("Pinned");
      expect(selected()).toBe("Send the digest");
      expect(document.activeElement).toBe(field());
      await pinKey();
      await flush();
      expect(palettePins.value).toEqual([]);
      expect(sections()).not.toContain("Pinned");
      expect(env.root.querySelector('[role="status"][aria-live="polite"]')?.textContent).toContain("Unpinned Send the digest.");
    });

    it("the pin key needs Shift and the command key, and leaves rows that cannot be pinned alone", async () => {
      await mount();
      await type("digest");
      await arrowTo("Send the digest");
      await press("p", { code: "KeyP", metaKey: true, ctrlKey: true });
      await pinKey({ altKey: true });
      await flush();
      expect(palettePins.value).toEqual([]);
      await type("2+3");
      expect(rows()[0]).not.toBe("Send the digest");
      await pinKey();
      await flush();
      expect(palettePins.value).toEqual([]);
    });

    it("Shift+F10 opens the selected row's menu; its Pin entry pins the row and the field keeps the keys", async () => {
      await mount();
      await type("archive");
      expect(selected()).toBe("Archive old notes");
      await press("F10", { shiftKey: true });
      await flush();
      expect(menuItems().map((b) => b.querySelector(".t")?.textContent)).toEqual(["Pin “Archive old notes” to the top"]);
      expect(menuItems()[0]?.querySelector(".mi-k")?.textContent).toBe(formatShortcut(PIN_KEY));
      expect(document.querySelector('[role="menu"]')?.getAttribute("aria-label")).toBe("Archive old notes options");
      act(() => { menuItems()[0]?.click(); });
      await flush();
      expect(menuItems()).toHaveLength(0);
      expect(palettePins.value).toEqual(["action:notes.archive.v1"]);
      expect(sections()[0]).toBe("Pinned");
    });

    it("a right click on a pinned row offers Unpin, which takes it out from under Pinned", async () => {
      localStorage.setItem(PINS_KEY, JSON.stringify(["action:notes.archive.v1"]));
      await mount();
      const row = [...env.root.querySelectorAll<HTMLElement>('[role="option"]')].find((r) => r.querySelector(".tl .a")?.textContent === "Archive old notes");
      expect(row).toBeTruthy();
      const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 200, clientY: 150 });
      act(() => { row?.dispatchEvent(ev); });
      await flush();
      expect(ev.defaultPrevented).toBe(true);
      expect(menuItems()[0]?.querySelector(".t")?.textContent).toBe("Unpin “Archive old notes”");
      expect(document.activeElement === field() || document.querySelector('[role="menu"]')?.contains(document.activeElement)).toBe(true);
      act(() => { menuItems()[0]?.click(); });
      await flush();
      expect(palettePins.value).toEqual([]);
      expect(sections()).not.toContain("Pinned");
    });

    it("rows that cannot be pinned keep the ordinary right click, and typing puts an open menu away", async () => {
      await mount();
      await type("2+3");
      const calc = env.root.querySelector<HTMLElement>('[role="option"]');
      expect(calc).toBeTruthy();
      const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      act(() => { calc?.dispatchEvent(ev); });
      expect(ev.defaultPrevented).toBe(false);
      expect(menuItems()).toHaveLength(0);
      await type("archive");
      await press("ContextMenu");
      await flush();
      expect(menuItems()).toHaveLength(1);
      await type("archive o");
      expect(menuItems()).toHaveLength(0);
    });

    it("with the lab off, the pin key and the menu key do nothing", async () => {
      labBar.value = false;
      await mount();
      await type("archive");
      await pinKey();
      await press("F10", { shiftKey: true });
      await flush();
      expect(palettePins.value).toEqual([]);
      expect(menuItems()).toHaveLength(0);
    });
  });

  describe("SRC-16, next step: what the selection can become", () => {
    const select = (text = "Ship the release on Thursday") => { lassoSelection.value = { app: NOTES, appName: "Notes", kind: "text", text, rect: { x: 0, y: 0, w: 10, h: 10 }, item: "n1" }; };
    const extra = [
      { id: "notes.quote.v1", title: "Quote it", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: SCHEMA_TEXT },
      { id: "notes.share.v1", title: "Share it", sideEffect: "external", handler: "worker", appId: NOTES, appName: "Notes", input: SCHEMA_TEXT },
      { id: "teamboard.quote.v1", title: "Quote on the board", sideEffect: "local", handler: "worker", appId: BOARD, appName: "Board", input: SCHEMA_TEXT },
    ];
    afterEach(() => { for (const a of extra) { const i = HOST_ACTIONS.indexOf(a); if (i >= 0) HOST_ACTIONS.splice(i, 1); } });

    it("after Ask, Save and Add, offers finding the text in Mini and on the web; Find only fills the field", async () => {
      select();
      await mount();
      expect(rows().slice(0, 5)).toEqual(["Ask the agent about the selected text", "Save the selected text as a note", "Add the selected text as a board task", "Find the selected text in Mini", "Search the web for the selected text"]);
      await arrowTo("Find the selected text in Mini");
      expect(env.root.textContent).toContain("Nothing runs.");
      await press("Enter");
      await flush();
      expect(invokes).toEqual([]);
      expect(paletteOpen.value).toBe(true);
      expect(field()?.value).toBe("Ship the release on Thursday");
      expect(env.root.querySelector(".pal-seed")).toBeNull();
      expect(rows()).not.toContain("Find the selected text in Mini");
    });

    it("offers the focused pane's own local actions that take the text, and runs one only on the press", async () => {
      HOST_ACTIONS.push(...extra);
      apps.value = [app(NOTES, "Notes"), app(BOARD, "Board"), app(AGENT, "Agent", "agent"), app(MAIL, "Mail")] as never;
      select();
      await mount();
      expect(rows()).toContain('Quote it: "Ship the release on Thursday"');
      // Not one that sends data out, and not another app's.
      expect(rows().some((r) => r?.startsWith("Share it:"))).toBe(false);
      expect(rows().some((r) => r?.startsWith("Quote on the board:"))).toBe(false);
      expect(invokes).toEqual([]);
      await arrowTo('Quote it: "Ship the release on Thursday"');
      expect(env.root.textContent).toContain("Runs as you, with the selected text.");
      await press("Enter");
      await flush();
      expect(invokes).toEqual([{ action: "notes.quote.v1", input: { text: "Ship the release on Thursday" } }]);
    });

    it("a lone web address can be opened; typing puts these rows away; a long passage is not offered as a search", async () => {
      const open = vi.spyOn(window, "open").mockImplementation(() => null);
      select("https://harbour.dev/blog/launch");
      await mount();
      expect(rows()).toContain("Open the selected address");
      expect(rows()).not.toContain("Search the web for the selected text");
      await type("why");
      expect(rows()).not.toContain("Open the selected address");
      expect(rows()).not.toContain("Find the selected text in Mini");
      await type("");
      await arrowTo("Open the selected address");
      await press("Enter");
      await flush();
      expect(open).toHaveBeenCalledWith("https://harbour.dev/blog/launch", "_blank", "noopener,noreferrer");
      open.mockRestore();
      act(() => render(null, env.root));
      select("word ".repeat(40));
      await mount();
      expect(rows()).not.toContain("Find the selected text in Mini");
      expect(rows()).not.toContain("Search the web for the selected text");
    });
  });

  describe("SRC-16: seed the bar from a selection", () => {
    const select = () => { lassoSelection.value = { app: NOTES, appName: "Notes", kind: "text", text: "Ship the release on Thursday", rect: { x: 0, y: 0, w: 10, h: 10 }, item: "n1" }; };

    it("opens with the focused pane's selection as an attachment and offers Ask, Save as a note and Add as a task", async () => {
      select();
      await mount();
      expect(field().value).toBe("");
      expect(env.root.querySelector(".pal-seed")?.textContent).toContain('Selected in Notes: "Ship the release on Thursday"');
      expect(sections()[0]).toBe("With the selected text");
      expect(rows().slice(0, 3)).toEqual(["Ask the agent about the selected text", "Save the selected text as a note", "Add the selected text as a board task"]);
      await arrowTo("Save the selected text as a note");
      await press("Enter");
      await flush();
      expect(invokes).toEqual([{ action: "notes.create.v1", input: { text: "Ship the release on Thursday" } }]);
    });

    it("a typed question goes to the agent with the selection quoted under it", async () => {
      select();
      await mount();
      await type("what day");
      expect(rows()).not.toContain('Ask the agent: “what day”');
      await arrowTo('Ask the agent: “what day”, with the selected text');
      await press("Enter");
      await flush();
      const agent = layout.value.items.find((i) => i.appId === AGENT);
      expect(agent?.params).toMatchObject({ prompt: "what day\n\nSelected in Notes:\n> Ship the release on Thursday", source: "palette" });
    });

    it("Backspace in the empty field, or the chip's ×, takes the selection off", async () => {
      select();
      await mount();
      await press("Backspace");
      expect(env.root.querySelector(".pal-seed")).toBeNull();
      expect(sections()).not.toContain("With the selected text");
      act(() => render(null, env.root));
      await mount();
      act(() => { env.root.querySelector<HTMLButtonElement>('button[aria-label="Remove the selected text"]')!.click(); });
      await flush();
      expect(env.root.querySelector(".pal-seed")).toBeNull();
      expect(document.activeElement).toBe(field());
    });

    it("a selection in another pane is not taken, and with the lab off nothing is attached", async () => {
      lassoSelection.value = { app: NOTES, appName: "Notes", kind: "text", text: "elsewhere", rect: { x: 0, y: 0, w: 1, h: 1 }, item: "other" };
      await mount();
      expect(env.root.querySelector(".pal-seed")).toBeNull();
      act(() => render(null, env.root));
      select();
      labBar.value = false;
      await mount();
      expect(env.root.querySelector(".pal-seed")).toBeNull();
    });

    it("the lab going off while the bar is open takes the attachment away", async () => {
      select();
      await mount();
      expect(env.root.querySelector(".pal-seed")).not.toBeNull();
      act(() => { labBar.value = false; });
      await flush();
      expect(env.root.querySelector(".pal-seed")).toBeNull();
      expect(sections()).not.toContain("With the selected text");
    });
  });

  describe("SRC-05: open an app from the launcher strip", () => {
    it("picking an app that is already open brings the workspace back", async () => {
      layoutMode.value = "shell";
      stageRequested.value = "launcher-strip";
      expect(shellStageMode.value).toBe("launcher-strip");
      await mount();
      await type("notes");
      await arrowTo("Notes");
      await press("Enter");
      await flush();
      expect(shellStageMode.value).toBe("full-shell");
    });
  });

  it("a typed web address leads with a row that opens it", async () => {
    await mount();
    await type("https://example.com/plans/");
    expect(sections()[0]).toBe("Address");
    expect(rows()[0]).toBe("Open example.com/plans");
    expect(env.root.querySelector(".pal-nomatch")).toBeNull();
  });

  it("Page Down and Page Up go a screenful and stop at either end", async () => {
    await mount();
    const first = selected(), all = rows();
    await press("PageDown");
    expect(selected()).toBe(all[Math.min(PAGE_ROWS, all.length - 1)]);
    await press("PageUp");
    expect(selected()).toBe(first);
    await press("PageUp");
    expect(selected()).toBe(first);
  });
});

describe("Palette · paste call", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const NOTES = "dev.mini.notes";
  const SCHEMA = { type: "object", properties: { title: { type: "string" }, size: { type: "integer" } }, required: ["title"] };
  const HOST_ACTIONS = [
    { id: "notes.create.v2", title: "Create note", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: SCHEMA },
    { id: "notes.list.v1", title: "List notes", sideEffect: "none", handler: "worker", appId: NOTES, appName: "Notes" },
  ];

  const invoke = () => mockApi.invoke as unknown as ReturnType<typeof vi.fn>;
  const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const input = () => must(env.root.querySelector<HTMLInputElement>(".pal-head input"), ".pal-head input");
  const type = async (text: string) => { act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
  const key = async (k: string) => { act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); }); await flush(); };
  const selectedTitle = () => env.root.querySelector(".pal-item[aria-selected='true']")?.textContent ?? "";
  const field = (k: string) => must(env.root.querySelector<HTMLInputElement>(`#pf_${k}`), `#pf_${k}`);
  const confirmRun = () => env.root.querySelector<HTMLButtonElement>(".pal-confirm button");

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "", invoke: vi.fn(async () => ({ status: "ok" })),
    });
    apps.value = [{ id: NOTES, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: "Notes", views: [{ id: "main", title: "Notes" }], actions: [] } }] as never;
    layout.value = emptyLayout();
    labBar.value = false;
    labCopyCall.value = false;
    paletteOpen.value = true;
  });

  describe("pasting a call line: switch off", () => {
    it("is only a search: no pasted row, and Return never runs the line", async () => {
      act(() => render(h(Palette, {}), env.root)); await flush();
      await type(`mini call notes.create.v2 '{"title":"Plan"}'`);
      expect(env.root.textContent).not.toContain("From a pasted line");
      expect(env.root.querySelector(".pal-pasted")).toBeNull();
    });
  });

  describe("pasting a call line: switch on", () => {
    beforeEach(() => { labCopyCall.value = true; });

    it("leads with one row that fills the action's form from the line", async () => {
      act(() => render(h(Palette, {}), env.root)); await flush();
      await type(`mini call notes.create.v2 '{"title":"Plan","size":3,"colour":"red"}' --as-agent Scout --no-wait`);
      expect(selectedTitle()).toContain("Run the pasted line: Create note");
      expect(env.root.textContent).toContain("From a pasted line");
      expect(field("title").value).toBe("Plan");
      expect(field("size").value).toBe("3");
      const note = must(env.root.querySelector(".pal-pasted"), ".pal-pasted").textContent ?? "";
      expect(note).toContain("Mini asks before it runs");
      expect(note).toContain("The line asks to run as Scout. From here it runs as you.");
      expect(note).toContain("Left out, since this action does not take them: colour.");
      expect(note).toContain("Not used here: --no-wait.");
    });

    it("Return shows the confirm step; only its own press runs, with the form's values", async () => {
      act(() => render(h(Palette, {}), env.root)); await flush();
      await type(`mini call notes.create.v2 '{"title":"Plan"}'`);
      await key("Enter");
      expect(invoke()).not.toHaveBeenCalled();
      const why = must(env.root.querySelector(".pal-confirm-why"), ".pal-confirm-why").textContent ?? "";
      expect(why).toContain("This line came from outside Mini, so Mini asks before it runs.");
      // A second Return in the field does not run it either: the confirm step's button is the press.
      expect(document.activeElement).toBe(confirmRun());
      act(() => { must(confirmRun(), "Run").click(); }); await flush();
      expect(invoke()).toHaveBeenCalledTimes(1);
      expect(invoke()).toHaveBeenCalledWith({ action: "notes.create.v2", input: { title: "Plan" } });
    });

    it("asks even for an action that never asks, and Escape steps back without running", async () => {
      act(() => render(h(Palette, {}), env.root)); await flush();
      await type("mini call notes.list.v1");
      await key("Enter");
      expect(env.root.querySelector(".pal-confirm")).not.toBeNull();
      act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await flush();
      expect(invoke()).not.toHaveBeenCalled();
    });

    it("a line Mini copied (placeholders) opens with those fields empty and runs nothing until filled", async () => {
      act(() => render(h(Palette, {}), env.root)); await flush();
      await type(`mini call notes.create.v2 '{"title":"<title>"}'`);
      expect(field("title").value).toBe("");
      expect(must(env.root.querySelector(".pal-pasted"), ".pal-pasted").textContent).toContain("Fill in: Title.");
      await key("Enter");
      expect(env.root.querySelector(".pal-confirm")).toBeNull();
      expect(invoke()).not.toHaveBeenCalled();
    });

    it("a line it cannot use says why and runs nothing", async () => {
      act(() => render(h(Palette, {}), env.root)); await flush();
      await type("mini call notes.create.v2 '{}' | sh");
      expect(selectedTitle()).toContain("Mini performs only a single mini call line");
      await key("Enter");
      expect(invoke()).not.toHaveBeenCalled();
      await type("mini call nobody.offers.v1");
      expect(selectedTitle()).toContain("No app in Mini offers nobody.offers.v1");
      expect(env.root.textContent).toContain("Nothing runs. Check the action's name");
      await key("Enter");
      expect(invoke()).not.toHaveBeenCalled();
      expect(paletteOpen.value).toBe(true);
    });
  });
});

describe("Palette · reel", () => {
  const NOTES = "dev.mini.notes";
  const BROWSER = "dev.mini.browser";
  const HOST_ACTIONS = [
    { id: "notes.search.v1", title: "Search notes", sideEffect: "none", handler: "worker", appId: NOTES, appName: "Notes" },
    { id: "browser.tabs.list.v1", title: "List tabs", sideEffect: "none", handler: "worker", appId: BROWSER, appName: "Browser" },
  ];
  const OUT: Record<string, unknown> = {
    "notes.search.v1": { notes: [{ id: "n1", title: "Plan for launch" }, { id: "n2", title: "Plan B" }] },
    "browser.tabs.list.v1": { tabs: [{ id: "t1", title: "Plan board", url: "https://plan.example" }] },
  };
  const invoke = vi.fn(async (r: { action: string }) => ({ status: "ok", output: OUT[r.action], invocation: "i" }));

  const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const wait = async (ms: number) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); await flush(); };
  /** The one element `sel` matches; a test fails here when it is missing. */
  const one = <T extends Element = HTMLElement>(sel: string): T => { const el = env.root.querySelector<T>(sel); if (!el) throw new Error(`no ${sel}`); return el; };
  const input = () => one<HTMLInputElement>(".pal-head input");
  const type = async (text: string) => { act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
  const key = async (k: string, alt = true) => { act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: k, altKey: alt, bubbles: true })); }); await flush(); };
  const word = () => env.root.querySelector(".pal-reel-on")?.textContent;
  const pill = () => env.root.querySelector(".pal-reel-pill")?.textContent ?? null;

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "", invoke: (r: { action: string }) => invoke(r),
    });
    apps.value = [{ id: NOTES, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: "Notes", views: [{ id: "main", title: "Notes" }], actions: [] } }] as never;
    layout.value = emptyLayout();
    labBar.value = false;
    labReel.value = false;
    paletteOpen.value = true;
  });

  describe("reel: switch off", () => {
    it("has no reel, no pill and no hint, and ⌥↓ only moves the selection", async () => {
      act(() => render(h(Palette, {}), env.root)); await flush();
      expect(env.root.querySelector(".pal-reel")).toBeNull();
      expect(one(".pal-foot").textContent).not.toContain("where to look");
      await type("plan");
      expect(pill()).toBeNull();
      await key("ArrowDown");
      expect(env.root.querySelector(".pal-reel")).toBeNull();
      await wait(220);
      expect(env.root.querySelector(".pal-reel-card")).toBeNull();
      expect(new Set(invoke.mock.calls.map((c) => c[0].action))).toEqual(new Set(["notes.search.v1", "browser.tabs.list.v1"]));
    });
  });

  describe("reel: switch on", () => {
    beforeEach(() => { labReel.value = true; });

    it("rolls through the places installed apps answer for, both ways, wrapping", async () => {
      act(() => render(h(Palette, {}), env.root)); await flush();
      expect(word()).toBe("Everywhere");
      expect(one(".pal-foot").textContent).toContain("where to look");
      await key("ArrowDown");
      expect(word()).toBe("Tabs");
      expect(one(".pal-reel").getAttribute("data-dir")).toBe("down");
      await key("ArrowDown");
      expect(word()).toBe("Notes");
      await key("ArrowDown");
      expect(word()).toBe("Themes");
      await key("ArrowDown");
      expect(word()).toBe("Everywhere");
      await key("ArrowUp");
      expect(word()).toBe("Themes");
      expect(one(".pal-reel").getAttribute("data-dir")).toBe("up");
      act(() => { one<HTMLButtonElement>(".pal-reel").click(); }); await flush();
      expect(word()).toBe("Everywhere");
    });

    it("shows the search running, asks only that place, then lands its finds as cards under the app's name", async () => {
      act(() => render(h(Palette, {}), env.root)); await flush();
      await key("ArrowUp"); // Everywhere → Themes (wraps backwards)
      await key("ArrowUp"); // → Notes
      expect(word()).toBe("Notes");
      await type("plan");
      expect(pill()).toBe("Searching Notes…");
      expect(env.root.querySelector(".pal-reel-spin")).not.toBeNull();
      await wait(220);
      expect(invoke.mock.calls.map((c) => c[0].action)).toEqual(["notes.search.v1"]);
      const cards = [...env.root.querySelectorAll(".pal-reel-card")];
      expect(cards.map((c) => c.querySelector(".a")?.textContent)).toEqual(["Plan for launch", "Plan B"]);
      expect(cards.map((c) => c.querySelector(".pal-reel-owner")?.textContent)).toEqual(["Notes", "Notes"]);
      expect((cards[1] as HTMLElement).style.getPropertyValue("--reel-delay")).not.toBe("");
      expect(pill()).toBe("2 found in Notes");
      // Only the place's finds: no apps, views or actions rows.
      expect(env.root.querySelectorAll(".pal-item:not(.pal-reel-card)").length).toBe(0);
    });

    it("rolling back to Everywhere is the palette as before, with the pill only while it searches", async () => {
      act(() => render(h(Palette, {}), env.root)); await flush();
      await type("plan");
      expect(pill()).toBe("Searching…");
      await wait(220);
      expect(pill()).toBeNull();
      expect(env.root.querySelector(".pal-reel-card")).toBeNull();
      expect(new Set(invoke.mock.calls.map((c) => c[0].action))).toEqual(new Set(["notes.search.v1", "browser.tabs.list.v1"]));
    });

    it("on Themes, typing words that match no card, or turning the lab off, puts back the theme in use", async () => {
      setThemePack(null); applyThemePack(null);
      const html = document.documentElement;
      try {
        act(() => render(h(Palette, {}), env.root)); await flush();
        await key("ArrowUp");
        await type("night"); await wait(150);
        expect(html.getAttribute("data-theme-pack")).toBe("night");
        await type("night zzzzqq"); await wait(150);
        expect(html.getAttribute("data-theme-pack")).toBeNull();
        await type("night"); await wait(150);
        expect(html.getAttribute("data-theme-pack")).toBe("night");
        act(() => { labReel.value = false; }); await wait(150);
        expect(html.getAttribute("data-theme-pack")).toBeNull();
        expect(themePackPref.value).toBeNull();
      } finally { setThemePack(null); applyThemePack(null); }
    });

    it("on Themes, the theme in use keeps its strength while its own card is tried, and a card is tried at that strength", async () => {
      setThemePack("night"); setPackStrength("low"); applyThemePack(drawnPack("night"));
      const css = () => document.getElementById("mini-theme-pack")?.textContent ?? "";
      const night = packById("night");
      try {
        const lowCss = css();
        expect(lowCss).not.toBe("");
        expect(lowCss).not.toBe(themePackCss(night as ThemePack)); // low really differs from the pack as written
        act(() => render(h(Palette, {}), env.root)); await flush();
        await key("ArrowUp");
        await type("night"); await wait(200);
        expect(css()).toBe(lowCss);
      } finally { setPackStrength("medium"); setThemePack(null); applyThemePack(null); }
    });

    it("on Themes, moving through the cards tries each theme on, Return keeps it, and closing puts back the one in use", async () => {
      setThemePack(null); applyThemePack(null);
      const html = document.documentElement;
      try {
        act(() => render(h(Palette, {}), env.root)); await flush();
        await key("ArrowUp"); // Everywhere → Themes
        expect(word()).toBe("Themes");
        const names = [...env.root.querySelectorAll(".pal-reel-theme .a")].map((n) => n.textContent);
        expect(names[0]).toBe("Mini");
        expect(names).toContain("Night");
        expect(one(".pal-reel-theme .pal-reel-owner").textContent).toBe("Mini's own · In use");
        expect(pill()).toBe("Mini is in use");
        expect(invoke).not.toHaveBeenCalled();
        // Narrow to Night and try it on: the window takes its colours after a moment, and nothing is saved.
        await type("night");
        await wait(150);
        expect(pill()).toBe(`Trying Night · ${formatShortcut("Enter")} keep · esc put back`);
        expect(html.getAttribute("data-theme-pack")).toBe("night");
        expect(themePackPref.value).toBeNull();
        // Closing without Return puts Mini's own look back.
        act(() => render(null, env.root)); await flush();
        expect(html.getAttribute("data-theme-pack")).toBeNull();
        // Return keeps it.
        act(() => render(h(Palette, {}), env.root)); await flush();
        await key("ArrowUp");
        await type("night");
        await wait(150);
        await key("Enter", false);
        expect(themePackPref.value).toBe("night");
      } finally {
        setThemePack(null); applyThemePack(null);
      }
    });

    it("with Theme wipe on too, Return sweeps the theme in by the gallery's path and the window ends in it", async () => {
      setThemePack(null); applyThemePack(null);
      labWipe.value = true;
      const html = document.documentElement;
      try {
        act(() => render(h(Palette, {}), env.root)); await flush();
        await key("ArrowUp");
        await type("night");
        await wait(150);
        await key("Enter", false);
        await flush();
        act(() => render(null, env.root)); await flush();
        expect(themePackPref.value).toBe("night");
        expect(html.getAttribute("data-theme-pack")).toBe("night");
        // It joins the themes the Shift hold walks back through, as one chosen in the gallery does.
        expect(readRecentThemes()[0]).toBe("night");
      } finally {
        labWipe.value = false;
        setThemePack(null); applyThemePack(null);
      }
    });

    it("is not on outside the All scope", async () => {
      act(() => render(h(Palette, {}), env.root)); await flush();
      const apps = [...env.root.querySelectorAll<HTMLElement>(".scopes [role=radio], .scopes button")].find((b) => b.textContent === "Apps");
      if (!apps) throw new Error("no Apps scope");
      act(() => { apps.click(); }); await flush();
      expect(env.root.querySelector(".pal-reel")).toBeNull();
    });
  });
});

describe("Palette · undo", () => {
  const NOTES = "dev.mini.notes", FILES = "dev.mini.files";
  const obj = { type: "object", properties: {} };
  const HOST_ACTIONS = [
    { id: "notes.archive.v1", title: "Archive old notes", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: obj },
    { id: "notes.unarchive.v1", title: "Bring back archived notes", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: { type: "object", properties: { batch: { type: "string" } } } },
    { id: "notes.tidy.v1", title: "Make a tidy copy", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: obj },
    { id: "notes.delete.v1", title: "Delete a note", sideEffect: "destructive", handler: "worker", appId: NOTES, appName: "Notes", input: { type: "object", properties: { id: { type: "string" } } } },
    { id: "notes.share.v1", title: "Share notes", sideEffect: "external", handler: "worker", appId: NOTES, appName: "Notes", input: obj },
    { id: "notes.leaky.v1", title: "Leaky change", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: obj },
    { id: "notes.other.v1", title: "Borrowed undo", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: obj },
    { id: "files.trash.v1", title: "Trash files", sideEffect: "local", handler: "worker", appId: FILES, appName: "Files", input: obj },
    { id: "notes.list.v1", title: "List notes", sideEffect: "none", handler: "worker", appId: NOTES, appName: "Notes", input: obj },
  ];
  const OUTPUT: Record<string, unknown> = {
    "notes.archive.v1": { message: "Archived 4 notes.", undo: { action: "notes.unarchive.v1", input: { batch: "b1" }, title: "Bring back the 4 notes" } },
    "notes.unarchive.v1": { message: "Brought back 4 notes." },
    "notes.delete.v1": { message: "Deleted the copy." },
    "notes.tidy.v1": { message: "Made a tidy copy.", undo: { action: "notes.delete.v1", input: { id: "n_copy" }, title: "Move the copy to Trash" } },
    "notes.leaky.v1": { undo: { action: "notes.share.v1" } },
    "notes.other.v1": { undo: { action: "files.trash.v1" } },
    "notes.list.v1": { notes: [] },
  };
  const invokes: InvokeRequest[] = [];

  const app = (id: string, name: string) => ({
    id, enabled: true, version: "1", scope: { kind: "personal" },
    manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }], actions: HOST_ACTIONS.filter((a) => a.appId === id).map(({ id: aid, title, sideEffect, handler, input }) => ({ id: aid, title, sideEffect, handler, input })) },
  });

  const flush = async (ms = 0) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
  const sections = () => [...env.root.querySelectorAll(".pal-sec")].map((s) => s.textContent);
  const selected = () => env.root.querySelector<HTMLElement>('[role="option"][aria-selected="true"] .tl .a')?.textContent;
  const button = (text: string) => [...env.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
  const group = (title: string) => [...env.root.querySelectorAll<HTMLElement>('[role="group"]')].find((g) => g.getAttribute("aria-label") === title);
  const groupRows = (title: string) => [...(group(title)?.querySelectorAll(".tl .a") ?? [])].map((s) => s.textContent);
  async function press(key: string, o: KeyboardEventInit = {}) {
    const t = (document.activeElement ?? document.body) as HTMLElement;
    await act(async () => { t.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o })); });
  }
  const undoKey = () => press("z", { code: "KeyZ", ctrlKey: true, metaKey: true });
  async function type(text: string) {
    const el = must(field(), "field");
    act(() => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
  }
  async function arrowTo(text: string) {
    for (let i = 0; i < 40 && selected() !== text; i++) await press("ArrowDown");
    expect(selected()).toBe(text);
  }
  const mount = async (standalone = false) => { paletteOpen.value = true; act(() => render(h(Palette, { standalone }), env.root)); await flush(); };
  const unmount = () => { act(() => render(null, env.root)); paletteOpen.value = false; };
  async function runFromBar(title: string) {
    await mount();
    await type(title);
    await arrowTo(title);
    await press("Enter");
    await flush();
    unmount();
  }
  const ran = () => invokes.map((r) => r.action);

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "",
        invoke: async (r: InvokeRequest) => { invokes.push(r); return { status: "ok", invocation: "i", output: OUTPUT[r.action] ?? {} }; },
        usage: async () => usageInfo.peek() ?? { enabled: false, apps: [] }, usageRecord: async () => ({}),
    });
    palettePins.value = [];
    barUndo.value = null; barUndoAsk.value = null;
    invokes.length = 0;
    lassoSelection.value = null;
    apps.value = [app(NOTES, "Notes"), app(FILES, "Files")] as never;
    const notes: ViewItem = { id: "n1", appId: NOTES, viewId: "main", slot: "pane" };
    const files: ViewItem = { id: "f1", appId: FILES, viewId: "main", slot: "pane" };
    layout.value = { ...emptyLayout(), mode: 2, items: [notes, files] } as never;
    focusedId.value = "n1";
    winW.value = 1400; winH.value = 900;
    labBar.value = true; labBarAnswers.value = false;
  });
  afterEach(() => {
    unmount(); labBar.value = false;
    barUndo.value = null; barUndoAsk.value = null; launcherChanges.value = [];
    layout.value = emptyLayout();
    apps.value = [];
    localStorage.clear();
    vi.unstubAllGlobals(); vi.clearAllMocks();
  });

  describe("one undo in the bar", () => {
    it("a change run from the bar leaves its undo under the pane's commands, and typing puts it away", async () => {
      await runFromBar("Archive old notes");
      expect(ran()).toEqual(["notes.archive.v1"]);
      await mount();
      const s = sections();
      expect(s).toContain("Undo");
      expect(s.indexOf("Undo")).toBe(s.indexOf("In Notes") + 1);
      expect(groupRows("Undo")).toEqual(["Undo Archive old notes"]);
      expect(env.root.textContent).toContain("undo");
      await type("list");
      expect(sections()).not.toContain("Undo");
      // Nothing ran by being shown.
      expect(ran()).toEqual(["notes.archive.v1"]);
    });

    it("Return on the row runs the undo once, as the person, and it is used up", async () => {
      await runFromBar("Archive old notes");
      await mount();
      await arrowTo("Undo Archive old notes");
      expect(env.root.querySelector(".pal-detail")?.textContent).toContain("Bring back the 4 notes");
      await press("Enter");
      await flush();
      expect(invokes.slice(1)).toEqual([{ action: "notes.unarchive.v1", input: { batch: "b1" } }]);
      expect(paletteOpen.value).toBe(false);
      expect(barUndo.value).toBeNull();
      await mount();
      expect(sections()).not.toContain("Undo");
    });

    it("keeps an undo answer when run in the bar, not from a toast", async () => {
      labBarAnswers.value = true;
      await runFromBar("Archive old notes");
      const t = must(toasts.value.find((x) => x.text === "Archived 4 notes."), "toast");
      await act(async () => { t.onAction?.(); });
      await flush();
      expect(ran()).toEqual(["notes.archive.v1", "notes.unarchive.v1"]);
      expect(barAnswers.value.map((a) => a.text)).toEqual(["Archived 4 notes."]);

      await runFromBar("Archive old notes");
      await mount();
      await arrowTo("Undo Archive old notes");
      await press("Enter");
      await flush();
      expect(barAnswers.value[0]?.text).toBe("Brought back 4 notes.");
    });

    it("⌘Z with nothing typed runs it; with text typed it leaves the field alone", async () => {
      await runFromBar("Archive old notes");
      await mount();
      await type("arch");
      await undoKey();
      await flush();
      expect(ran()).toEqual(["notes.archive.v1"]);
      await type("");
      await undoKey();
      await flush();
      expect(ran()).toEqual(["notes.archive.v1", "notes.unarchive.v1"]);
    });

    it("an undo that deletes waits for the confirm step's own press", async () => {
      labBarAnswers.value = true;
      await runFromBar("Make a tidy copy");
      await mount();
      await undoKey();
      await flush();
      expect(ran()).toEqual(["notes.tidy.v1"]);
      expect(selected()).toBe("Undo Make a tidy copy");
      expect(env.root.querySelector(".pal-confirm")?.textContent).toContain("Delete a note deletes or overwrites something in Notes");
      act(() => must(button("Run Delete a note"), "Run").click());
      await flush();
      expect(invokes.slice(1)).toEqual([{ action: "notes.delete.v1", input: { id: "n_copy" } }]);
      expect(barAnswers.value[0]?.text).toBe("Deleted the copy.");
      expect(barUndo.value).toBeNull();
    });

    it("the toast offers Undo: a local undo runs on that press; one that deletes opens the bar on its confirm step", async () => {
      await runFromBar("Archive old notes");
      const t = must(toasts.value.find((x) => x.text === "Archived 4 notes."), "toast");
      expect(t.action).toBe("Undo");
      await act(async () => { t.onAction?.(); });
      await flush();
      expect(ran()).toEqual(["notes.archive.v1", "notes.unarchive.v1"]);
      expect(barUndo.value).toBeNull();

      await runFromBar("Make a tidy copy");
      const t2 = must(toasts.value.find((x) => x.text === "Made a tidy copy."), "toast");
      await act(async () => { t2.onAction?.(); });
      await flush();
      expect(paletteOpen.value).toBe(true);
      await mount();
      expect(sections()[0]).toBe("Undo");
      expect(selected()).toBe("Undo Make a tidy copy");
      expect(button("Run Delete a note")).toBeDefined();
      expect(ran()).toEqual(["notes.archive.v1", "notes.unarchive.v1", "notes.tidy.v1"]);
    });

    it("is never offered for an undo that sends data out or belongs to another app", async () => {
      await runFromBar("Leaky change");
      await mount();
      expect(sections()).not.toContain("Undo");
      unmount();
      await runFromBar("Borrowed undo");
      await mount();
      expect(sections()).not.toContain("Undo");
      await undoKey();
      await flush();
      expect(ran()).toEqual(["notes.leaky.v1", "notes.other.v1"]);
    });

    it("goes after ten minutes, and stays in its workspace", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      await runFromBar("Archive old notes");
      const before = contexts.value;
      contexts.value = { local: [{ id: "local:other", name: "Other" }], accounts: [], active: { workspace: "local:other" } } as never;
      await mount();
      expect(sections()).not.toContain("Undo");
      unmount();
      contexts.value = before;
      await mount();
      expect(sections()).toContain("Undo");
      unmount();
      vi.setSystemTime(Date.now() + UNDO_TTL_MS + 1);
      await mount();
      expect(sections()).not.toContain("Undo");
    });

    it("a confirm step left open while another workspace came to the front runs nothing on its press", async () => {
      await runFromBar("Make a tidy copy");
      await mount();
      await undoKey();
      await flush();
      const run = must(button("Run Delete a note"), "Run"), before = contexts.value;
      contexts.value = { local: [{ id: "local:other", name: "Other" }], accounts: [], active: { workspace: "local:other" } } as never;
      act(() => run.click());
      await flush();
      contexts.value = before;
      expect(ran()).toEqual(["notes.tidy.v1"]);
      expect(toasts.value.some((x) => x.text === "That can no longer be undone from here.")).toBe(true);
    });

    it("two quick presses of the toast's Undo run it once", async () => {
      await runFromBar("Archive old notes");
      const t = must(toasts.value.find((x) => x.text === "Archived 4 notes."), "toast");
      await act(async () => { t.onAction?.(); t.onAction?.(); });
      await flush();
      expect(ran()).toEqual(["notes.archive.v1", "notes.unarchive.v1"]);
      expect(barUndo.value).toBeNull();
    });

    it("Forget keeps the change and drops the undo", async () => {
      await runFromBar("Archive old notes");
      await mount();
      await arrowTo("Undo Archive old notes");
      act(() => must(button("Forget"), "Forget").click());
      await flush();
      expect(barUndo.value).toBeNull();
      expect(sections()).not.toContain("Undo");
      expect(ran()).toEqual(["notes.archive.v1"]);
    });

    it("with the lab off the bar lists nothing, and the toast still takes it back; switching it off forgets the undo", async () => {
      labBar.value = false;
      await runFromBar("Archive old notes");
      expect(barUndo.value).toBeNull();
      await mount();
      expect(sections()).not.toContain("Undo");
      unmount();
      await act(async () => { must(toasts.value.find((x) => x.text === "Archived 4 notes."), "toast").onAction?.(); });
      await flush();
      expect(ran()).toEqual(["notes.archive.v1", "notes.unarchive.v1"]);
      // One that deletes opens the launcher to ask, as with the lab on.
      await runFromBar("Make a tidy copy");
      await act(async () => { must(toasts.value.find((x) => x.text === "Made a tidy copy."), "toast").onAction?.(); });
      await flush();
      await mount();
      expect(sections()[0]).toBe("Undo");
      act(() => must(button("Run Delete a note"), "Run").click());
      await flush();
      expect(ran().slice(2)).toEqual(["notes.tidy.v1", "notes.delete.v1"]);
      unmount();
      labBar.value = true;
      await runFromBar("Archive old notes");
      expect(barUndo.value).not.toBeNull();
      labBar.value = false;
      expect(barUndo.value).toBeNull();
    });
  });

  describe("undo by typing", () => {
    beforeEach(() => { labBar.value = false; });

    it("lists what was changed from the launcher, newest first, and Return takes that one back", async () => {
      await runFromBar("Make a tidy copy");
      await runFromBar("Archive old notes");
      await mount();
      await type("undo");
      expect(sections()[0]).toBe("Take back");
      expect(groupRows("Take back")).toEqual(["Archived 4 notes", "Made a tidy copy"]);
      expect(selected()).toBe("Archived 4 notes");
      await press("Enter");
      await flush();
      expect(ran().slice(2)).toEqual(["notes.unarchive.v1"]);
      expect(toasts.value.at(-1)?.text).toBe("Brought back 4 notes.");
      // Taken back: it is gone, and taking back is not one more change.
      await mount();
      await type("what did I just do?");
      expect(groupRows("Take back")).toEqual(["Made a tidy copy"]);
    });

    it("still knows it when its notice and the bar's ten minutes are over, and asks before one that deletes", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      await runFromBar("Make a tidy copy");
      vi.setSystemTime(Date.now() + 2 * UNDO_TTL_MS);
      await mount();
      await type("take it back");
      expect(env.root.querySelector('[role="option"][aria-selected="true"]')?.textContent).toContain("20 min ago");
      await press("Enter");
      await flush();
      expect(ran()).toEqual(["notes.tidy.v1"]);
      act(() => must(button("Run Delete a note"), "Run").click());
      await flush();
      expect(ran()).toEqual(["notes.tidy.v1", "notes.delete.v1"]);
    });

    it("lists none that nothing takes back, that would send data out, or while there was no change", async () => {
      await runFromBar("Leaky change");
      await runFromBar("Borrowed undo");
      await runFromBar("List notes");
      await mount();
      await type("undo");
      expect(sections()).not.toContain("Take back");
    });

    it("says which change was taken back when the app does not", async () => {
      const said = OUTPUT["notes.unarchive.v1"];
      OUTPUT["notes.unarchive.v1"] = {};
      await runFromBar("Archive old notes");
      await mount();
      await type("undo archived");
      await press("Enter");
      await flush();
      OUTPUT["notes.unarchive.v1"] = said;
      expect(toasts.value.at(-1)?.text).toBe("Taken back: Archived 4 notes.");
    });

    it("shows nothing before anything is typed, and in the floating launcher what was changed from there", async () => {
      await runFromBar("Archive old notes");
      await mount();
      expect(env.root.textContent).not.toContain("Archived 4 notes");
      unmount();
      await mount(true);
      expect(sections()).not.toContain("Take back");
      await type("undo");
      expect(groupRows("Take back")).toEqual(["Archived 4 notes"]);
    });
  });
});
