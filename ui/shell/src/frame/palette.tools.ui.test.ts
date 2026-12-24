// @vitest-environment happy-dom
// Consolidated Palette UI suite (anchor, incomplete, key hint, link, snippets, text tools) using paletteRecallHarness.
import { applyClipboardKeep, clipboardHistory, paletteSession, receiveClipboardHistory } from "../state/desktopBridge";
import { labBar } from "../state/labs";
import { lassoSelection } from "../state/lasso";
import { emptyLayout, type ViewItem } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { openUrl } from "../state/openUrl";
import { shortcutOs, shortcutPrefs } from "../state/shortcuts";
import { EMPTY_PREFS, chordHints, formatChord, type Binding } from "../state/shortcutsModel";
import { apps, contexts, focusedId, layout, paletteOpen, toasts, winH, winW } from "../state/store";
import { usageInfo } from "../state/usage";
import { viewParamsCommand } from "../state/viewParams";
import { Palette, rowKeyHint } from "./Palette";
import { markReady, registerFrame } from "./bridge";
import { PALETTE_COMMANDS } from "./commands";
import { SYMBOLS } from "./palette/content";
import { formatShortcut } from "@mini/kit";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePaletteRecallEnv, must, flush } from "./paletteRecall.fixture";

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
const { field, options, option } = env;
beforeEach(() => { resetMockApi(); });
describe("Palette · anchor", () => {
  const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const anchor = () => env.root.querySelector(".pal-anchor");

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => [], coreSettings: async () => ({}), iconUrl: () => "",
    });
  });

  beforeEach(() => {
    apps.value = [];
    layout.value = emptyLayout();
    focusedId.value = null;
    paletteOpen.value = true;
  });

  describe("palette anchor", () => {
    it("shows no anchor when no pane is open", async () => {
      act(() => render(h(Palette, {}), env.root)); await flush();
      expect(anchor()).toBeNull();
    });

    const openPanes = () => {
      const notes: ViewItem = { id: "n1", appId: "dev.mini.notes", viewId: "main", slot: "pane" };
      const term: ViewItem = { id: "t1", appId: "dev.mini.terminal", viewId: "main", slot: "pane" };
      apps.value = [
        { id: "dev.mini.notes", enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: "Notes", views: [{ id: "main", title: "Notes" }] } },
        { id: "dev.mini.terminal", enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: "Terminal", views: [{ id: "main", title: "Terminal" }] } },
      ] as never;
      layout.value = { mode: 1, items: [notes, term] } as never;
      focusedId.value = "n1";
    };

    it("names the focused pane, and follows focus", async () => {
      openPanes();
      act(() => render(h(Palette, {}), env.root)); await flush();
      expect(anchor()?.textContent).toBe("in Notes");
      act(() => { focusedId.value = "t1"; });
      expect(anchor()?.textContent).toBe("in Terminal");
    });

    it("is never shown in the standalone palette window, even with a focused pane", async () => {
      openPanes();
      act(() => render(h(Palette, { standalone: true }), env.root)); await flush();
      expect(anchor()).toBeNull();
    });
  });
});

describe("Palette · incomplete", () => {
  let answer: "fail" | "ok" = "fail";
  const actions = vi.fn(async () => {
    if (answer === "fail") throw new Error("The host did not answer.");
    return [{ id: "notes.new.v1", appId: "dev.mini.notes", appName: "Notes", title: "New note", sideEffect: "none", input: { type: "object", properties: {} } }];
  });

  const note = () => env.root.querySelector<HTMLElement>(".pal-foot .pal-foot-note");
  const retry = () => env.root.querySelector<HTMLButtonElement>(".pal-foot .pal-retry");
  const openPalette = async () => { act(() => render(h(Palette, {}), env.root)); await flush(); };

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: () => actions(), coreSettings: async () => ({}), invoke: async () => ({ status: "ok", invocation: "i", output: {} }), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "",
    });
  });

  beforeEach(() => {
    answer = "fail"; actions.mockClear();
    apps.value = []; contexts.value = null; layout.value = { mode: 1, items: [] }; layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  });

  describe("palette with the host failing", () => {
    it("says results may be incomplete, in the footer and not in the list", async () => {
      await openPalette();
      expect(note()?.textContent).toContain("Results may be incomplete");
      expect(note()?.getAttribute("role")).toBe("status");
      expect(env.root.querySelector(".pal-list .pal-foot-note")).toBeNull();
      expect(retry()).not.toBeNull();
    });

    it("takes the place of the row's name in the foot and leaves the hints and buttons beside it", async () => {
      await openPalette();
      const foot = must(env.root.querySelector<HTMLElement>(".pal-foot"));
      expect(foot.hasAttribute("data-incomplete")).toBe(true);
      expect(foot.firstElementChild).toBe(note());
      expect(foot.querySelector(".lp-foot-name")).toBeNull();
      expect(foot.textContent).toContain("esc close");
      expect(foot.textContent).toContain("Actions");
    });

    it("Retry asks the host again and clears the line when it answers", async () => {
      await openPalette();
      expect(actions).toHaveBeenCalledTimes(1);
      answer = "ok";
      await act(async () => { must(retry()).click(); });
      await flush();
      expect(actions).toHaveBeenCalledTimes(2);
      expect(note()).toBeNull();
      expect(env.root.querySelector(".pal-foot")?.hasAttribute("data-incomplete")).toBe(false);
    });

    it("stays quiet when the host answers the first time", async () => {
      answer = "ok";
      await openPalette();
      expect(note()).toBeNull();
    });

    it("a failed Retry keeps the line without raising a toast", async () => {
      await openPalette();
      await act(async () => { must(retry()).click(); });
      await flush();
      expect(note()).not.toBeNull();
      expect(toasts.value).toHaveLength(0);
    });
  });

  describe("the stylesheet", () => {
    it("gives the note the same share of the foot as the name it replaces, so appearing moves nothing", async () => {
      const { readFileSync } = await import("node:fs");
      const css = (f: string) => readFileSync(`${process.cwd()}/src/${f}`, "utf8");
      expect(css("styles.css")).toMatch(/\.pal-foot-note \{ flex: 1 1 8em;/);
      expect(css("frame/picker/picker.css")).toMatch(/\.lp-foot-name \{ flex: 1 1 8em;/);
    });
  });
});

describe("Palette · key hint", () => {
  const b = (cmd: string, slot: "key" | "hyper", chord: string): Binding => ({ cmd, slot, chord, user: false, builtin: slot === "key" });
  const row = (cmd: string) => ({ id: `command:${cmd}`, kind: "view" as const, title: cmd, data: { command: cmd } });

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => [], coreSettings: async () => ({}), iconUrl: () => "", invoke: vi.fn(async () => ({ status: "ok" })),
    });
  });

  describe("chordHints", () => {
    it("prefers the keyboard slot and falls back to the Hyper slot", () => {
      const m = chordHints([b("a", "hyper", "Hyper+A"), b("a", "key", "Mod+A"), b("c", "hyper", "Hyper+C")]);
      expect(m.get("a")).toBe("Mod+A");
      expect(m.get("c")).toBe("Hyper+C");
      expect(m.has("d")).toBe(false);
    });
  });

  describe("rowKeyHint", () => {
    const hints = new Map([["toggleSkin", "Mod+Shift+F"]]);
    it("formats the chord for command rows only", () => {
      expect(rowKeyHint(row("toggleSkin"), hints)).toBe(formatChord("Mod+Shift+F", shortcutOs));
      expect(rowKeyHint(row("openApps"), hints)).toBeNull();
      expect(rowKeyHint({ id: "app:toggleSkin", kind: "app", title: "x", data: { command: "toggleSkin" } }, hints)).toBeNull();
    });
    it("falls back to the key a command carries when it has no binding (F11 is not a binding), and prefers a binding", () => {
      const carried = (cmd: string, key: string) => ({ id: `command:${cmd}`, kind: "view" as const, title: cmd, data: { command: cmd, key } });
      expect(rowKeyHint(carried("toggleFullScreen", "F11"), hints)).toBe(formatChord("F11", shortcutOs));
      expect(rowKeyHint(carried("toggleSkin", "F11"), hints)).toBe(formatChord("Mod+Shift+F", shortcutOs));
    });
  });

  describe("palette rows", () => {
    let root: HTMLElement;
    const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
    const hintText = (r: HTMLElement | null) => [...(r?.querySelectorAll(".kbd") ?? [])].map((k) => k.textContent);

    beforeEach(() => {
      vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
      apps.value = [];
      layout.value = emptyLayout();
      labBar.value = false;
      shortcutPrefs.value = EMPTY_PREFS;
      paletteOpen.value = true;
      root = document.createElement("div"); document.body.appendChild(root);
    });
    afterEach(() => {
      act(() => render(null, root)); root.remove();
      shortcutPrefs.value = EMPTY_PREFS; paletteOpen.value = false;
      vi.unstubAllGlobals(); vi.clearAllMocks();
    });

    const type = async (text: string) => {
      const input = root.querySelector<HTMLInputElement>(".pal-head input");
      if (!input) throw new Error("missing the palette field");
      act(() => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); }); await flush();
    };
    const rowOf = (title: string) => [...root.querySelectorAll<HTMLElement>(".pal-item")].find((r) => r.textContent?.includes(title)) ?? null;
    const CLOSE = formatChord("Mod+Shift+W", shortcutOs);

    it("shows the bound key on a command row that is not selected, and follows a rebind", async () => {
      expect(PALETTE_COMMANDS.some((c) => c.name === "closeWindow")).toBe(true);
      act(() => render(h(Palette, {}), root)); await flush();
      await type("window");
      const rows = [...root.querySelectorAll<HTMLElement>(".pal-item")];
      const target = rows.find((r) => r.textContent?.includes("Close window") && r.getAttribute("aria-selected") !== "true");
      expect(target, "an unselected Close window row").toBeTruthy();
      expect(hintText(target ?? null)).toContain(CLOSE);
      act(() => { shortcutPrefs.value = { overrides: { closeWindow: { key: "Mod+Shift+J" } }, capsHyper: false }; }); await flush();
      expect(hintText(rowOf("Close window"))).toContain(formatChord("Mod+Shift+J", shortcutOs));
      expect(hintText(rowOf("Close window"))).not.toContain(CLOSE);
      act(() => { shortcutPrefs.value = { overrides: { closeWindow: { key: null } }, capsHyper: false }; }); await flush();
      expect(hintText(rowOf("Close window"))).toEqual([]);
    });

    it.each(["windows", "linux", "macos"])("shows F11 on the Full screen row on %s only where F11 is full screen", async (platform) => {
      vi.stubGlobal("__MINI__", { desktop: true, platform });
      act(() => render(h(Palette, {}), root)); await flush();
      await type("full screen");
      const input = root.querySelector<HTMLInputElement>(".pal-head input");
      act(() => { input?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); }); await flush();
      const target = rowOf("Hide the title bar");
      expect(target, "the Full screen row").toBeTruthy();
      expect(target?.getAttribute("aria-selected")).not.toBe("true");
      expect(hintText(target)).toEqual(platform === "macos" ? [] : ["F11"]);
    });

    it("keeps ↵ on the selected row instead of its key", async () => {
      act(() => render(h(Palette, {}), root)); await flush();
      await type("close window");
      const sel = root.querySelector<HTMLElement>('.pal-item[aria-selected="true"]');
      expect(sel?.textContent).toContain("Close window");
      expect(hintText(sel)).toEqual([formatShortcut("Enter")]);
    });

    it.each([
      ["Linux x86_64", ["Ctrl+1–9", "esc", "Enter", "Ctrl+K"]],
      ["MacIntel", ["⌘1–9", "esc", "↵", "⌘K"]],
    ])("writes the foot's keys as %s does", async (platform, keys) => {
      Object.defineProperty(navigator, "platform", { value: platform, configurable: true });
      try {
        labBar.value = true;
        act(() => render(h(Palette, {}), root)); await flush();
        expect(hintText(root.querySelector(".pal-foot"))).toEqual(keys);
      } finally { delete (navigator as unknown as Record<string, unknown>).platform; }
    });
  });
});

describe("Palette · link", () => {
  const CANVAS = "dev.mini.canvas", NOTES = "dev.mini.notes";
  const LINK = "mini://open?app=dev.mini.canvas&view=main&go=s1:2";

  let unregister: (() => void) | null = null;
  const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const input = () => must(env.root.querySelector<HTMLInputElement>(".pal-head input"), "palette input");
  const type = async (text: string) => {
    act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
  };
  const press = async (key: string) => {
    act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
    await flush();
  };
  const sections = () => [...env.root.querySelectorAll(".pal-sec")].map((s) => s.textContent);
  const selected = () => env.root.querySelector<HTMLElement>('.pal-item[aria-selected="true"]');
  const canvasItems = () => layout.value.items.filter((i) => i.appId === CANVAS);
  const show = async () => { act(() => render(h(Palette, {}), env.root)); await flush(); };

  function install(canvasOn = true) {
    const one = (id: string, name: string, enabled: boolean) => ({
      id, enabled, version: "1", scope: { kind: "personal" },
      manifest: { name, entry: { ui: "ui/index.html" }, views: [{ id: "main", title: name, slots: ["full-page", "pane"], default: "pane" }], actions: [] },
    });
    apps.value = [one(CANVAS, "Canvas", canvasOn), one(NOTES, "Notes", true)] as never;
  }

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => [], coreSettings: async () => ({}), iconUrl: () => "",
    });
  });

  beforeEach(() => {
    install();
    layout.value = emptyLayout();
    focusedId.value = null;
    winW.value = 1400; winH.value = 900;
    paletteOpen.value = true;
  });

  describe("a Canvas link pasted into the palette", () => {
    it("leads with one row that names the app, and opens nothing until it is pressed", async () => {
      await show();
      await type(LINK);
      expect(sections()[0]).toBe("From a link");
      expect(selected()?.textContent).toContain("Open Canvas at the linked place");
      expect(canvasItems()).toEqual([]);
      expect(paletteOpen.value).toBe(true);
    });

    it("opens Canvas with the link's params when Canvas was closed", async () => {
      await show();
      await type(LINK);
      await press("Enter");
      expect(canvasItems()).toHaveLength(1);
      expect(canvasItems()[0]).toMatchObject({ appId: CANVAS, viewId: "main", params: { go: "s1:2" } });
      expect(paletteOpen.value).toBe(false);
      expect(toasts.value).toEqual([]);
    });

    it("carries a copy board and several shapes through unchanged", async () => {
      await show();
      await type("  mini://open?app=dev.mini.canvas&view=main&go=s1:2,s1:7&board=copy-1  ");
      await press("Enter");
      expect(canvasItems()[0]?.params).toEqual({ go: "s1:2,s1:7", board: "copy-1" });
    });

    it("hands a running Canvas the params as a view.params command, without opening a second one", async () => {
      const open: ViewItem = { id: "c1", appId: CANVAS, viewId: "main", slot: "pane" };
      layout.value = { ...emptyLayout(), items: [open] };
      const win = { postMessage: vi.fn() };
      const reg = registerFrame({ itemId: "c1", appId: CANVAS, win: win as unknown as Window, hostOrigin: "http://localhost", handler: () => {} });
      reg.ctx.ready = true;
      unregister = reg.unregister;
      await show();
      await type(LINK);
      await press("Enter");
      expect(canvasItems()).toHaveLength(1);
      expect(focusedId.value).toBe("c1");
      const sent = win.postMessage.mock.calls.map((c) => c[0]).filter((m) => m?.type === "command");
      expect(sent).toEqual([{ mini: 1, ...viewParamsCommand({ go: "s1:2" }) }]);
    });
  });

  describe("a link Mini cannot use", () => {
    it.each([
      ["an app that is not installed", "mini://open?app=dev.mini.nothere&view=main", "No app here is called dev.mini.nothere"],
      ["a view the app does not declare", "mini://open?app=dev.mini.canvas&view=admin", "Canvas has no view called admin"],
      ["a param Canvas does not take from a link", "mini://open?app=dev.mini.canvas&go=s1:2&surfaceShape=s1:2", "Canvas does not take"],
      ["a param said twice", "mini://open?app=dev.mini.canvas&go=s1:2&go=s1:3", 'says "go" twice'],
      ["another mini:// address", "mini://elsewhere", "Mini links start with mini://open"],
    ])("says why and opens nothing: %s", async (_what, text, why) => {
      await show();
      await type(text);
      expect(sections()[0]).toBe("From a link");
      expect(selected()?.textContent).toContain(why);
      expect(selected()?.textContent).toContain("Nothing opens.");
      const before = layout.value;
      await press("Enter");
      expect(layout.value).toBe(before);
      expect(paletteOpen.value).toBe(true);
      expect(window.open).not.toHaveBeenCalled();
    });

    it("does not open an app that is switched off", async () => {
      install(false);
      await show();
      await type(LINK);
      expect(selected()?.textContent).toContain("Canvas is switched off here.");
      await press("Enter");
      expect(canvasItems()).toEqual([]);
    });

    beforeEach(() => { vi.stubGlobal("open", vi.fn()); });
  });

  describe("a Mini link followed from elsewhere in the shell (a quicklink, a bookmark, the Journal)", () => {
    beforeEach(() => { vi.stubGlobal("open", vi.fn()); });

    it("opens the view the link names rather than handing it to the system", () => {
      expect(openUrl(LINK)).toBe(true);
      expect(canvasItems()[0]).toMatchObject({ viewId: "main", params: { go: "s1:2" } });
      expect(window.open).not.toHaveBeenCalled();
    });

    it("refuses a bad one with a notice, and never passes it to the Browser or the system", () => {
      expect(openUrl("mini://open?app=dev.mini.canvas&view=main&go=s1:2&url=https://example.com", NOTES)).toBe(false);
      expect(layout.value.items).toEqual([]);
      expect(toasts.value).toHaveLength(1);
      expect(window.open).not.toHaveBeenCalled();
    });
  });
});

describe("Palette · snippets", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  const SNIPS = "mini.palette.snippets.v1";
  let writeText: ReturnType<typeof vi.fn>;
  const flush = async (ms = 0) => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const field = () => must(env.root.querySelector<HTMLInputElement>('[role="combobox"]'));
  const button = (text: string) => [...env.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
  const lastToast = () => toasts.value.at(-1)?.text;
  async function type(el: HTMLInputElement, text: string) {
    el.value = text;
    await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  }
  const scope = (label: string) => act(() => must(button(label)).click());

  /** Open the palette the way ⌘K would: whatever has focus now is where the person was typing. */
  async function open() {
    paletteOpen.value = true;
    act(() => render(h(Palette, {}), env.root));
    await flush();
  }

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => [], coreSettings: async () => ({}), invoke: async () => ({ status: "ok", invocation: "i", output: {} }), iconUrl: () => "",
    });
  });

  beforeEach(() => {
    writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText, readText: vi.fn(async () => "never read") } });
    apps.value = [];
    clipboardHistory.value = [];
  });
  afterEach(() => {
    paletteOpen.value = false;
    document.body.replaceChildren();
    localStorage.removeItem(SNIPS); clipboardHistory.value = [];
    vi.unstubAllGlobals(); vi.clearAllMocks();
  });

  describe("symbols", () => {
    it("lists a few hundred in the Emoji scope, found by name, alias, group or code point", async () => {
      await open();
      await scope("Emoji");
      expect(options().length).toBe(SYMBOLS.length);
      // Each family has its own heading, so the tab is not one long list under "Views".
      expect([...env.root.querySelectorAll(".pal-sec")].map((s) => s.textContent)).toEqual([...new Set(SYMBOLS.map((s) => s.group))]);
      await type(field(), "lambda");
      expect(option("λGreek small lambda")).toBeDefined();
      await type(field(), "U+20B9");
      expect(options()[0].textContent).toContain("₹Indian rupee sign");
      expect(options()[0].textContent).toContain("Currency");
    });

    it("shows only a few strong matches in the All scope", async () => {
      await open();
      await type(field(), "arrow");
      const symbolRows = options().filter((o) => o.querySelector(".tl .b")?.textContent === "Arrows");
      expect(symbolRows.length).toBeGreaterThan(0);
      expect(symbolRows.length).toBeLessThanOrEqual(5);
    });

    it("goes in at the cursor of the field the person was typing in, and says so", async () => {
      const ta = document.createElement("textarea");
      document.body.append(ta);
      ta.value = "Shipped it ";
      ta.focus();
      ta.setSelectionRange(11, 11);
      await open();
      expect(document.activeElement).toBe(field());
      await type(field(), ":ship");
      act(() => must(option("🚢Ship")).click());
      await flush();
      expect(ta.value).toBe("Shipped it 🚢");
      expect(writeText).not.toHaveBeenCalled();
      expect(lastToast()).toBe("Inserted 🚢 at the cursor.");
      expect(paletteOpen.value).toBe(false);
    });

    it("is copied when nothing was being typed in, as before, and the toast says copied", async () => {
      await open();
      await type(field(), ":smile");
      act(() => must(option("😄Smile")).click());
      await flush();
      expect(writeText).toHaveBeenCalledWith("😄");
      expect(lastToast()).toBe("Copied 😄");
    });

    it("is copied, never typed, into a password field that had focus", async () => {
      const pw = document.createElement("input");
      pw.type = "password";
      document.body.append(pw);
      pw.focus();
      await open();
      await type(field(), "->");
      act(() => must(option("→Right arrow")).click());
      await flush();
      expect(pw.value).toBe("");
      expect(writeText).toHaveBeenCalledWith("→");
    });
  });

  describe("in an app's pane", () => {
    type Posted = { type: string; name?: string; id?: string; args?: { text?: string }; task?: unknown; actor?: unknown };
    /** Pane p1's frame, focused as if the person was typing in it; its app answers `text.insert` with `inserted`. */
    function pane(inserted: boolean) {
      const win = { postMessage: vi.fn() } as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
      win.postMessage.mockImplementation((m: Posted) => {
        if (m.type !== "command") return;
        queueMicrotask(() => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "commandResult", re: m.id, output: { inserted } }, source: win as unknown as MessageEventSource, origin: "null" })));
      });
      const r = registerFrame({ itemId: "p1", appId: "dev.mini.notes", win, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
      markReady(r.ctx);
      const frame = document.createElement("iframe");
      frame.dataset.item = "p1";
      frame.tabIndex = 0;
      document.body.append(frame);
      frame.focus();
      return { sent: () => win.postMessage.mock.calls.map(([m]) => m as Posted).filter((m) => m.type === "command"), unregister: r.unregister };
    }

    it("asks the pane's app to put it at its caret, as the person's own pick (no task, no actor)", async () => {
      const p = pane(true);
      await open();
      await type(field(), "rupee");
      act(() => must(option("₹Indian rupee sign")).click());
      await flush();
      expect(p.sent()).toEqual([expect.objectContaining({ type: "command", name: "text.insert", args: { text: "₹" } })]);
      expect(p.sent()[0].task).toBeUndefined();
      expect(p.sent()[0].actor).toBeUndefined();
      expect(writeText).not.toHaveBeenCalled();
      expect(lastToast()).toBe("Inserted ₹ at the cursor.");
      p.unregister();
    });

    it("copies when no field there took it, and says copied", async () => {
      const p = pane(false);
      await open();
      await type(field(), "rupee");
      act(() => must(option("₹Indian rupee sign")).click());
      await flush();
      expect(p.sent()).toHaveLength(1);
      expect(writeText).toHaveBeenCalledWith("₹");
      expect(lastToast()).toBe("Copied ₹");
      p.unregister();
    });
  });

  describe("snippets with blanks", () => {
    const save = (text: string, title = "Meeting follow-up") => localStorage.setItem(SNIPS, JSON.stringify([{ id: "s1", title, text }]));

    it("asks for the blanks in a small form, previews the text, then inserts it at the cursor", async () => {
      save("Hi {name}, thanks for today. Follow-ups by {due}.");
      const notes = document.createElement("textarea");
      document.body.append(notes);
      notes.focus();
      await open();
      await type(field(), "follow");
      act(() => must(option("Meeting follow-up")).click());
      await flush();
      const form = must(env.root.querySelector<HTMLFormElement>('form[aria-label="Fill in Meeting follow-up"]'));
      expect(form).not.toBeNull();
      expect(env.root.querySelector('[role="listbox"]')).toBeNull(); // in place of the list
      const name = must(env.root.querySelector<HTMLInputElement>('input[aria-label="name"]'));
      expect(document.activeElement).toBe(name);
      await type(name, "Marco");
      await type(must(env.root.querySelector<HTMLInputElement>('input[aria-label="due"]')), "Thu 4 Dec");
      expect(env.root.querySelector(".pal-fill-text")?.textContent).toBe("Hi Marco, thanks for today. Follow-ups by Thu 4 Dec.");
      expect(button("Insert")).toBeDefined();
      act(() => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
      await flush();
      expect(notes.value).toBe("Hi Marco, thanks for today. Follow-ups by Thu 4 Dec.");
      expect(writeText).not.toHaveBeenCalled();
      expect(lastToast()).toBe("Inserted “Meeting follow-up” at the cursor.");
    });

    it("copies the filled text when nothing was being typed in, and fills {date} from the device", async () => {
      save("{name} on {date}", "Signed");
      await open();
      await scope("Snippets");
      act(() => must(option("Signed")).click());
      await flush();
      expect(button("Copy")).toBeDefined();
      await type(must(env.root.querySelector<HTMLInputElement>('input[aria-label="name"]')), "Ada");
      act(() => must(button("Copy")).click());
      await flush();
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText.mock.calls[0][0]).toBe(`Ada on ${new Date().toLocaleDateString()}`);
      expect(lastToast()).toBe("Copied “Signed”.");
    });

    it("goes back to the list on Escape or Back, using nothing", async () => {
      save("Hi {name}");
      await open();
      await scope("Snippets");
      act(() => must(option("Meeting follow-up")).click());
      await flush();
      expect(env.root.querySelector("form.pal-fill")).not.toBeNull();
      act(() => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
      await flush();
      expect(env.root.querySelector("form.pal-fill")).toBeNull();
      expect(env.root.querySelector('[role="listbox"]')).not.toBeNull();
      expect(paletteOpen.value).toBe(true);
      act(() => must(option("Meeting follow-up")).click());
      await flush();
      act(() => must(button("Back")).click());
      await flush();
      expect(env.root.querySelector("form.pal-fill")).toBeNull();
      expect(writeText).not.toHaveBeenCalled();
    });

    it("fills {clipboard} from the history Mini holds, or asks for it when the history is empty", async () => {
      save("Re: {clipboard}", "Reply");
      await open();
      await scope("Snippets");
      act(() => must(option("Reply")).click());
      await flush();
      const clip = must(env.root.querySelector<HTMLInputElement>('input[aria-label="Clipboard"]'));
      expect(clip).not.toBeNull();
      await type(clip, "typed by hand");
      act(() => { must(env.root.querySelector<HTMLFormElement>("form.pal-fill")).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
      await flush();
      expect(writeText).toHaveBeenLastCalledWith("Re: typed by hand");

      clipboardHistory.value = [{ id: "c1", text: "the brief", copiedAt: 2, preview: "the brief", byteLen: 9 }];
      act(() => render(null, env.root)); // the palette closed; ⌘K opens a fresh one
      await open();
      await scope("Snippets");
      act(() => must(option("Reply")).click());
      await flush();
      expect(env.root.querySelector("form.pal-fill")).toBeNull(); // nothing to ask
      expect(writeText).toHaveBeenLastCalledWith("Re: the brief");
      expect((navigator.clipboard.readText as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
    });

    it("uses a snippet with only device placeholders at once, inserting it where the person was typing", async () => {
      const input = document.createElement("input");
      document.body.append(input);
      input.value = "Due ";
      input.focus();
      input.setSelectionRange(4, 4);
      await open();
      await scope("Snippets");
      act(() => must(option("Today's date")).click());
      await flush();
      expect(input.value).toBe(`Due ${new Date().toLocaleDateString()}`);
      expect(lastToast()).toBe("Inserted “Today's date” at the cursor.");
    });

    it("one of the person's own snippets can be deleted, with Undo; Mini's three stay", async () => {
      localStorage.setItem(SNIPS, JSON.stringify([{ id: "a", title: "Sign-off", text: "Best, Ana" }]));
      await open();
      await scope("Snippets");
      expect(button("Delete snippet")).toBeUndefined(); // the selected row is Mini's own
      await act(async () => { must(option("Sign-off")).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
      act(() => must(button("Delete snippet")).click());
      expect(option("Sign-off")).toBeUndefined();
      expect(JSON.parse(localStorage.getItem(SNIPS) ?? "null")).toEqual([]);
      act(() => must(toasts.value.at(-1)).onAction?.());
      await flush();
      expect(option("Sign-off")).toBeDefined();
    });

    it("saving or deleting one keeps what another window saved since this one was opened", async () => {
      const note = (id: string) => ({ id, title: `Snippet ${id}`, text: id }), kept = () => (JSON.parse(localStorage.getItem(SNIPS) ?? "[]") as { title: string }[]).map((s) => s.title);
      localStorage.setItem(SNIPS, JSON.stringify([note("a")]));
      await open();
      await scope("Snippets");
      localStorage.setItem(SNIPS, JSON.stringify([note("a"), note("b")])); // the other window
      act(() => must(button("New snippet")).click());
      await type(must(env.root.querySelector<HTMLInputElement>('[aria-label="Snippet name"]')), "Snippet c");
      const text = must(env.root.querySelector<HTMLTextAreaElement>('[aria-label="Snippet text"]'));
      text.value = "c"; await act(async () => { text.dispatchEvent(new Event("input", { bubbles: true })); });
      act(() => must(button("Save snippet")).click());
      expect(kept()).toEqual(["Snippet a", "Snippet b", "Snippet c"]);
      localStorage.setItem(SNIPS, JSON.stringify([note("a"), note("b"), note("d")]));
      await act(async () => { must(option("Snippet a")).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
      act(() => must(button("Delete snippet")).click());
      expect(kept()).toEqual(["Snippet b", "Snippet d"]);
    });

    it("the new-snippet form starts in its name, and Save waits for both parts", async () => {
      await open();
      await scope("Snippets");
      act(() => must(button("New snippet")).click());
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Snippet name");
      expect(must(button("Save snippet")).disabled).toBe(true);
      act(() => must(button("Cancel")).click());
      expect(button("New snippet")).toBeDefined();
    });
  });
});

describe("Palette · text tools", () => {
  function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

  let writeText: ReturnType<typeof vi.fn>;
  const flush = async (ms = 0) => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const field = () => must(env.root.querySelector<HTMLInputElement>('[role="combobox"]'));
  const tools = () => [...env.root.querySelectorAll<HTMLElement>('[data-group="text:tools"] [role="option"] .a')].map((x) => x.textContent);
  const out = () => env.root.querySelector('[data-testid="pal-text-out"]')?.textContent;
  const button = (text: string) => [...env.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
  const lastToast = () => toasts.value.at(-1)?.text;
  const said = () => [...document.querySelectorAll('[role="status"]')].map((x) => x.textContent).join(" ");
  const key = (k: string, more: KeyboardEventInit = {}) => act(() => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); });
  async function type(text: string) {
    const el = field();
    el.value = text;
    await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  }
  async function open(props: { standalone?: boolean } = {}) {
    paletteOpen.value = true;
    act(() => render(h(Palette, props), env.root));
    await flush();
  }
  const copied = (text: string) => { applyClipboardKeep({ keep: true, from: 0 }); receiveClipboardHistory([{ id: "c1", text, copiedAt: Date.now() }]); };
  function writing(value: string, from: number, to: number): HTMLTextAreaElement {
    const ta = document.createElement("textarea");
    document.body.append(ta);
    ta.value = value; ta.focus(); ta.setSelectionRange(from, to);
    return ta;
  }

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => [], coreSettings: async () => ({}), invoke: async () => ({ status: "ok", invocation: "i", output: {} }), iconUrl: () => "",
    });
  });

  beforeEach(() => {
    writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    apps.value = []; toasts.value = []; clipboardHistory.value = []; labBar.value = true; lassoSelection.value = null;
  });
  afterEach(() => {
    paletteOpen.value = false;
    document.body.replaceChildren();
    clipboardHistory.value = []; labBar.value = false; lassoSelection.value = null; layout.value = { mode: 1, items: [] }; focusedId.value = null;
    paletteSession.value = { ...paletteSession.value, locked: false };
    vi.unstubAllGlobals(); vi.clearAllMocks();
  });

  describe("on the words typed after the name", () => {
    it("shows the result before Return, then copies it and says so", async () => {
      await open();
      await type("uppercase hello world");
      expect(tools()).toEqual(["Uppercase"]);
      expect(options()[0]?.textContent).toContain("HELLO WORLD");
      expect(out()).toBe("HELLO WORLD");
      expect(writeText).not.toHaveBeenCalled();
      key("Enter");
      await flush();
      expect(writeText).toHaveBeenCalledWith("HELLO WORLD");
      expect(lastToast()).toBe("Copied the result.");
      expect(paletteOpen.value).toBe(false);
    });
    it("goes in where the person was typing", async () => {
      const ta = writing("Say: ", 5, 5);
      await open();
      await type("uppercase hi");
      expect(env.root.textContent).toContain("Goes in where you were typing.");
      key("Enter");
      await flush();
      expect(ta.value).toBe("Say: HI");
      expect(writeText).not.toHaveBeenCalled();
    });
    it("says where JSON is broken and does nothing on Return", async () => {
      await open();
      await type('format json {"a": 1,}');
      expect(env.root.querySelector(".pal-tt-why")?.textContent).toBe("This JSON is broken. Character 8: there is a comma here with nothing after it.");
      key("Enter");
      await flush();
      expect(paletteOpen.value).toBe(true);
      expect(writeText).not.toHaveBeenCalled();
      expect(said()).toContain("This JSON is broken.");
    });
    it("leaves the field ready for the words when there are none", async () => {
      await open();
      await type("slugify");
      key("Enter");
      await flush();
      expect(field().value).toBe("slug ");
      expect(paletteOpen.value).toBe(true);
    });
    it("shows nothing for ordinary words", async () => {
      await open();
      await type("budget for the launch");
      expect(tools()).toEqual([]);
    });
  });

  describe("on the selected text", () => {
    const JSONISH = '{"b": 1}';
    it("offers what fits with nothing typed, and puts the result in its place with the line breaks around it", async () => {
      const ta = writing(`before\n${JSONISH}\nafter`, 7, 8 + JSONISH.length);
      await open();
      expect(option("Format JSON")).toBeDefined();
      expect(env.root.querySelectorAll('[id^="pal-text:"]').length).toBeLessThanOrEqual(3);
      await type("shrink json");
      expect(env.root.textContent).toContain("Takes the place of the selected text.");
      key("Enter");
      await flush();
      expect(ta.value).toBe('before\n{"b":1}\nafter');
      expect(lastToast()).toBe("Replaced the selected text.");
    });
    it("copies a count and leaves the text as it is", async () => {
      const ta = writing("one two three", 0, 13);
      await open();
      await type("word count");
      expect(tools()).toEqual(["Word count: 3 words, 13 characters, less than a minute to read"]);
      key("Enter");
      await flush();
      expect(ta.value).toBe("one two three");
      expect(writeText).toHaveBeenCalledWith("3 words, 13 characters, less than a minute to read");
    });
    it("asks an app's pane to put it in place, and to keep the ends its report left out", async () => {
      const win = { postMessage: vi.fn() } as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
      const pane = registerFrame({ itemId: "p1", appId: "dev.mini.notes", win, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
      markReady(pane.ctx);
      const f = document.createElement("iframe");
      f.dataset.item = "p1"; f.tabIndex = 0;
      document.body.append(f);
      f.focus();
      layout.value = { mode: 1, items: [{ id: "p1", appId: "dev.mini.notes", viewId: "main", col: 0 }] } as never;
      focusedId.value = "p1";
      lassoSelection.value = { app: "dev.mini.notes", appName: "Notes", kind: "text", text: "hello", rect: { x: 0, y: 0, w: 1, h: 1 }, item: "p1", editable: true };
      await open();
      await type("uppercase");
      expect(out()).toBe("HELLO");
      key("Enter");
      await flush();
      const sent = win.postMessage.mock.calls.map((c) => c[0] as { name?: string; args?: unknown }).find((m) => m.name === "text.insert");
      expect(sent?.args).toEqual({ text: "HELLO", keep: "ends", was: "hello" });
      pane.unregister();
    });
    it("copies when the text changed under the open launcher, and leaves what is there now", async () => {
      const ta = writing("say hello now", 4, 9);
      await open();
      await type("uppercase");
      ta.value = "do not say it";
      key("Enter");
      await flush();
      expect(ta.value).toBe("do not say it");
      expect(writeText).toHaveBeenCalledWith("HELLO");
      expect(lastToast()).toBe("Copied the result, because the selected text could not be replaced.");
    });
    it("leaves a selection alone that the person took off", async () => {
      copied("from the clipboard");
      const ta = writing("selected", 0, 8);
      const s = vi.spyOn(window, "getSelection").mockReturnValue({ isCollapsed: false, anchorNode: ta, toString: () => "selected" } as never);
      await open();
      expect(env.root.querySelector(".pal-seed")).not.toBeNull();
      act(() => must(env.root.querySelector<HTMLButtonElement>(".pal-seed-x")).click());
      await type("uppercase");
      expect(out()).toBe("FROM THE CLIPBOARD");
      key("Enter");
      await flush();
      expect(ta.value).toBe("selected");
      expect(writeText).toHaveBeenCalledWith("FROM THE CLIPBOARD");
      s.mockRestore();
    });
  });

  describe("a password", () => {
    it("is shown beside the list, copied, and named nowhere else", async () => {
      await open();
      await type("random password");
      const first = must(out());
      expect(options().map((o) => o.textContent).join(" ")).not.toContain(first);
      act(() => must(button("Make another")).click());
      const made = must(out());
      expect(made).not.toBe(first);
      key("Enter");
      await flush();
      expect(writeText).toHaveBeenCalledWith(made);
      expect(lastToast()).toBe("Copied a new password. Mini did not keep it.");
      expect(JSON.stringify(toasts.value)).not.toContain(made);
      expect(JSON.stringify({ ...localStorage })).not.toContain(made);
      // The desktop hands the copy back as it does every copy: the history leaves it out.
      copied(made);
      expect(clipboardHistory.value).toEqual([]);
    });
  });

  describe("the row's actions", () => {
    it("offers Copy beside putting it in, and another one for what can be made again", async () => {
      writing("", 0, 0);
      await open();
      await type("uuid");
      key("k", { ctrlKey: true, metaKey: false });
      await flush();
      const menu = env.root.textContent ?? "";
      for (const t of ["Put it in", "Copy", "Make another", "Send the result to…"]) expect(menu).toContain(t);
    });
  });

  describe("a QR code", () => {
    it("is drawn beside the list once its code has loaded", async () => {
      await open();
      await type("qr https://mini.dev");
      await vi.waitFor(async () => { await flush(10); expect(env.root.querySelector(".pal-tt-qr path")).not.toBeNull(); });
      expect(env.root.querySelector(".pal-foot-word")?.textContent).toBe("Copy the picture");
      act(() => must(button("Copy the text")).click());
      await flush();
      expect(writeText).toHaveBeenCalledWith("https://mini.dev");
    });
  });

  describe("the floating launcher", () => {
    it("works on typed words and the last copy, and copies", async () => {
      copied("loud");
      await open({ standalone: true });
      await type("uppercase");
      expect(out()).toBe("LOUD");
      key("Enter");
      await flush();
      expect(writeText).toHaveBeenCalledWith("LOUD");
    });
    it("shows none while Mini is locked", async () => {
      paletteSession.value = { ...paletteSession.value, locked: true };
      await open({ standalone: true });
      await type("random password");
      expect(tools()).toEqual([]);
    });
  });
});
