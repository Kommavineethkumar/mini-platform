// @vitest-environment happy-dom
// A shell command row in the palette shows the key that runs it, from the person's own bindings (Idea I29): rebinding in
// Settings changes the row at once, an unbound command shows nothing, and the selected row keeps its ↵ hint.
import { formatShortcut } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen } from "../state/store";
import { emptyLayout } from "../state/layout";
import { labBar } from "../state/labs";
import { Palette, rowKeyHint } from "./Palette";
import { EMPTY_PREFS, chordHints, formatChord, type Binding } from "../state/shortcutsModel";
import { shortcutOs, shortcutPrefs } from "../state/shortcuts";
import { PALETTE_COMMANDS } from "./commands";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), iconUrl: () => "", invoke: vi.fn(async () => ({ status: "ok" })) } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const b = (cmd: string, slot: "key" | "hyper", chord: string): Binding => ({ cmd, slot, chord, user: false, builtin: slot === "key" });
const row = (cmd: string) => ({ id: `command:${cmd}`, kind: "view" as const, title: cmd, data: { command: cmd } });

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
