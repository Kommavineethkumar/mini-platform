// @vitest-environment happy-dom
// "Copy as call" (Labs: labs.copycall, frontier.html#copy-as-call, BUILD.md row 20): with the lab on, holding ⌥ on a Mac
// shows each action row's `mini call` line with Copy; ⌥C copies the selected row's line. Values are placeholders from
// the action's input schema, never what was typed. With the lab off, holding ⌥ changes nothing. "Show calls" in the
// footer, or ⇧⌘. (Ctrl+Shift+. elsewhere), shows them without a held key until the chord again or Escape (a toggle shared
// with the top bar and widgets, callView.tsx); on Windows and Linux a lone Alt is not listened for, since it can open the
// native menu bar.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen } from "../state/store";
import { emptyLayout } from "../state/layout";
import { labBar, labCopyCall } from "../state/labs";
import { Palette } from "./Palette";
import { callLine, placeholderInput, shellWord } from "./palette/call";
import { schemaToFields } from "../state/schema";
import { platformKind } from "@mini/kit";
import { SHELL_KEYS } from "@mini/types/shellKeys";
import { SHOW_CALLS_KEY, ariaShowCalls, copyCallKey, holdShowsCalls, isCopyCallKey, isShowCallsKey } from "./palette/callToggle";
import { COPY_CALL_ROWS, SHORTCUTS, findShortcuts } from "./Overlays";
import { callHeld, callsToggled } from "./callView";
import { PALETTE_COMMANDS } from "./commands";
import { DEFAULT_KEYS, HYPER_DEFAULTS, canonical, type Os } from "../state/shortcutsModel";

/** The value, or a failed test: in place of a non-null assertion. */
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const NOTES = "dev.mini.notes";
const SCHEMA = { type: "object", properties: { title: { type: "string" }, pinned: { type: "boolean" }, size: { type: "integer" } }, required: ["title", "size"] };
const HOST_ACTIONS = [
  { id: "notes.create.v2", title: "Create note", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: SCHEMA },
  { id: "notes.list.v1", title: "List notes", sideEffect: "none", handler: "worker", appId: NOTES, appName: "Notes" },
];

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "", invoke: vi.fn(async () => ({ status: "ok" })) } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

let root: HTMLElement;
let writeText: ReturnType<typeof vi.fn>;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const input = () => must(root.querySelector<HTMLInputElement>(".pal-head input"), ".pal-head input");
const lines = () => [...root.querySelectorAll(".pal-call")].map((s) => s.textContent);
const alt = async (down: boolean) => { act(() => { window.dispatchEvent(new KeyboardEvent(down ? "keydown" : "keyup", { key: "Alt", altKey: down, bubbles: true })); }); await flush(); };
/** Make the page report a platform (the palette reads it each render through the kit's platformKind). */
const setPlatform = (platform: string) => { Object.defineProperty(navigator, "platform", { configurable: true, get: () => platform }); };
const chord = async (target: EventTarget, init: KeyboardEventInit) => { act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init })); }); await flush(); };
const showCallsKey = (mac: boolean): KeyboardEventInit => ({ key: ">", code: "Period", shiftKey: true, metaKey: mac, ctrlKey: !mac });
const toggleBtn = () => root.querySelector<HTMLButtonElement>(".pal-call-toggle");
const type = async (text: string) => { act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText, readText: async () => "" } });
  apps.value = [{ id: NOTES, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: "Notes", views: [{ id: "main", title: "Notes" }], actions: [] } }] as never;
  layout.value = emptyLayout();
  labBar.value = false;
  labCopyCall.value = false;
  paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  labCopyCall.value = false;
  callsToggled.value = false; callHeld.value = false;
  paletteOpen.value = false;
  vi.unstubAllGlobals(); vi.clearAllMocks();
  delete (navigator as unknown as Record<string, unknown>).platform;
});

describe("copy as call: switch off", () => {
  it("holding ⌥ shows nothing and ⌥C copies nothing", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    const before = must(root.querySelector(".pal-list"), ".pal-list").innerHTML;
    await alt(true);
    expect(lines()).toEqual([]);
    expect(root.querySelector(".pal-call-copy")).toBeNull();
    expect(must(root.querySelector(".pal-list"), ".pal-list").innerHTML).toBe(before);
    expect(must(root.querySelector(".pal-foot"), ".pal-foot").textContent).not.toContain("calls");
    act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "ç", code: "KeyC", altKey: true, bubbles: true })); });
    await flush();
    expect(writeText).not.toHaveBeenCalled();
  });
});

describe("copy as call: switch on, holding Option on a Mac", () => {
  beforeEach(() => { labCopyCall.value = true; setPlatform("MacIntel"); });

  it("⌥ shows each action row's line in its description; releasing it hides them", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    expect(lines()).toEqual([]);
    expect(must(root.querySelector(".pal-foot"), ".pal-foot").textContent).toContain("hold for calls");
    await alt(true);
    expect(lines()).toEqual([`mini call notes.create.v2 '{"title":"<title>","size":<size>}'`, "mini call notes.list.v1"]);
    const row = must(root.querySelector<HTMLElement>(".pal-item.with-call"), ".pal-item.with-call");
    const desc = must(row.getAttribute("aria-describedby"), "aria-describedby");
    expect(document.getElementById(desc)?.textContent).toBe(lines()[0]);
    expect(must(root.querySelector(".pal-foot"), ".pal-foot").textContent).toContain("copy call");
    await alt(false);
    expect(lines()).toEqual([]);
    expect(root.querySelector(".pal-call-copy")).toBeNull();
    expect(root.querySelector(".pal-item[aria-describedby]")).toBeNull();
  });

  it("Copy copies the line, and ⌥C copies the selected row's; typed values never go in", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    // Something typed in the selected action's form is not part of the line.
    const field = must(root.querySelector<HTMLInputElement>("#pf_title"), "#pf_title");
    act(() => { field.value = "My secret plans"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await alt(true);
    const copies = [...root.querySelectorAll<HTMLButtonElement>(".pal-call-copy")];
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
    act(() => render(h(Palette, {}), root)); await flush();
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
    act(() => render(h(Palette, {}), root)); await flush();
    await alt(true);
    expect(lines().length).toBe(2);
    act(() => { window.dispatchEvent(new Event("blur")); }); await flush();
    expect(lines()).toEqual([]);
  });

  it("shows no line on rows that are not actions", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    await type("settings");
    await alt(true);
    expect(root.querySelectorAll(".pal-item").length).toBeGreaterThan(0);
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
    act(() => render(h(Palette, {}), root)); await flush();
    const foot = () => must(must(root.querySelector(".pal-foot"), ".pal-foot").textContent, ".pal-foot text");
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
    act(() => render(h(Palette, {}), root)); await flush();
    await chord(input(), showCallsKey(false));
    expect(lines().length).toBe(2);
    await chord(must(root.querySelector<HTMLInputElement>("#pf_title"), "#pf_title"), showCallsKey(false));
    expect(lines()).toEqual([]);
    // ⇧⌘ on Windows is the Windows key, not the chord.
    await chord(input(), showCallsKey(true));
    expect(lines()).toEqual([]);
  });

  it("Ctrl+C copies the selected row's call while shown and nothing is selected; selected text copies as usual", async () => {
    setPlatform("Linux x86_64");
    act(() => render(h(Palette, {}), root)); await flush();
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
    act(() => render(h(Palette, {}), root)); await flush();
    await chord(input(), showCallsKey(true));
    expect(lines().length).toBe(2);
    await alt(true); await alt(false);
    expect(lines().length).toBe(2);
    expect(must(root.querySelector(".pal-foot"), ".pal-foot").textContent).toContain("⌥C");
  });

  it("stays on after the palette closes, until the chord again or Escape", async () => {
    setPlatform("Linux x86_64");
    act(() => render(h(Palette, {}), root)); await flush();
    act(() => { must(toggleBtn(), ".pal-call-toggle").click(); }); await flush();
    expect(lines().length).toBe(2);
    act(() => render(null, root)); await flush();
    // One toggle for the window: the top bar and widgets show calls meanwhile, and the palette does when it opens again.
    expect(callsToggled.value).toBe(true);
    act(() => render(h(Palette, {}), root)); await flush();
    expect(lines().length).toBe(2);
    expect(must(toggleBtn(), ".pal-call-toggle").getAttribute("aria-pressed")).toBe("true");
    await chord(input(), { key: "Escape" });
    expect(callsToggled.value).toBe(false);
    act(() => render(h(Palette, {}), root)); await flush();
    expect(lines()).toEqual([]);
    expect(must(toggleBtn(), ".pal-call-toggle").getAttribute("aria-pressed")).toBe("false");
  });

  it("says when the calls show and hide", async () => {
    setPlatform("Linux x86_64");
    act(() => render(h(Palette, {}), root)); await flush();
    const status = () => must(root.querySelector("[role=status]"), "status").textContent ?? "";
    await chord(input(), showCallsKey(false));
    expect(status()).toContain("Showing each action's command line until you press the keys again or Escape.");
    await chord(input(), showCallsKey(false));
    expect(status()).toContain("Command lines hidden.");
  });

  it("with the switch off there is no toggle and the chord does nothing", async () => {
    labCopyCall.value = false;
    setPlatform("Linux x86_64");
    act(() => render(h(Palette, {}), root)); await flush();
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
