// @vitest-environment happy-dom
// Flow SRC-15, Settings › General › Pinned in the command bar: the results pinned to the top of the bar, in pin order, by the
// bar's own titles; Unpin takes one off and Unpin all takes every one off, on this device only. The group is there while
// "The bar knows the pane" (labs.bar) is on, which is where pins lead. The ⌘/ sheet lists the pin key and the row menu then.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { canonical, DEFAULT_KEYS, HYPER_DEFAULTS, type Os } from "../../state/shortcutsModel";
import { apps } from "../../state/store";
import { labBar } from "../../state/labs";
import { PINS_KEY, PIN_KEY, palettePins } from "../../frame/palette/pins";
import { PIN_ROWS, SHORTCUTS, findShortcuts } from "../../frame/Overlays";
import { PALETTE_COMMANDS } from "../../frame/commands";
import { PalettePins } from "./PalettePins";
import { General } from "./General";

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, coreSettings: async () => ({}), actions: async () => [], iconUrl: () => "" } };
});

const NOTES = "dev.mini.notes";
const notes = {
  id: NOTES, enabled: true, version: "1", scope: { kind: "personal" },
  manifest: { name: "Notes", category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Notes", slots: ["pane"] }],
    actions: [{ id: "notes.archive.v1", title: "Archive old notes", sideEffect: "local", handler: "worker", input: { type: "object", properties: {} } }] },
};

let root: HTMLElement;
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
const names = () => [...root.querySelectorAll("[data-pin] .ti")].map((n) => n.textContent);
/** The titles come with the palette's module, which loads on its own (it is split out of the first load). */
const titlesIn = async (name: string) => { await vi.waitFor(async () => { await settle(); expect(names()).toContain(name); }, { timeout: 20_000, interval: 50 }); };
const button = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ?? [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  palettePins.value = [];
  apps.value = [notes] as never;
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); apps.value = []; labBar.value = false; localStorage.clear(); palettePins.value = []; vi.unstubAllGlobals(); });

describe("Settings › Pinned in the command bar", () => {
  it("lists the pins in the order they were pinned, by the bar's own titles", async () => {
    localStorage.setItem(PINS_KEY, JSON.stringify(["action:notes.archive.v1", "app:dev.mini.notes", "app:dev.mini.gone"]));
    act(() => render(h(PalettePins, {}), root));
    await titlesIn("Notes");
    expect(names()).toEqual(["Archive old notes", "Notes", "dev.mini.gone"]);
    const gone = root.querySelector('[data-pin="app:dev.mini.gone"]')!;
    expect(gone.textContent).toContain("Not in the bar right now");
    expect(root.querySelector('[data-pin="app:dev.mini.notes"]')!.textContent).not.toContain("Not in the bar");
  });

  it("Unpin takes one off and keeps the rest in order; Unpin all takes every one off", async () => {
    localStorage.setItem(PINS_KEY, JSON.stringify(["action:notes.archive.v1", "app:dev.mini.notes", "app:dev.mini.gone"]));
    act(() => render(h(PalettePins, {}), root));
    await titlesIn("Notes");
    act(() => { button("Unpin Notes")!.click(); });
    expect(JSON.parse(localStorage.getItem(PINS_KEY)!)).toEqual(["action:notes.archive.v1", "app:dev.mini.gone"]);
    expect(names()).toEqual(["Archive old notes", "dev.mini.gone"]);
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Unpinned Notes.");
    act(() => { button("Unpin all")!.click(); });
    expect(palettePins.value).toEqual([]);
    expect(JSON.parse(localStorage.getItem(PINS_KEY)!)).toEqual([]);
    expect(root.textContent).toContain("Nothing is pinned.");
    expect(button("Unpin all")).toBeUndefined();
  });

  it("offers Unpin all only when there is more than one pin", async () => {
    localStorage.setItem(PINS_KEY, JSON.stringify(["app:dev.mini.notes"]));
    act(() => render(h(PalettePins, {}), root));
    await titlesIn("Notes");
    expect(names()).toEqual(["Notes"]);
    expect(button("Unpin all")).toBeUndefined();
  });

  it("General shows the group while The bar knows the pane is on, and not otherwise", async () => {
    const props = { navigate: () => {}, toast: () => {} } as never;
    labBar.value = false;
    act(() => render(h(General, props), root));
    await settle();
    expect(root.querySelector('[data-setting="palette-pins"]')).toBeNull();
    act(() => { labBar.value = true; });
    await settle();
    expect(root.querySelector('[data-setting="palette-pins"]')?.textContent).toContain("Pinned in the command bar");
  });
});

describe("the ⌘/ sheet and the pin key", () => {
  it("lists the pin key and the row menu under Palette only while the lab is on", () => {
    const palette = (groups: ReturnType<typeof findShortcuts>) => groups.find(([g]) => g === "Palette")?.[1].map(([n]) => n) ?? [];
    expect(palette(findShortcuts(""))).not.toContain("Pin or unpin the selected result");
    expect(palette(findShortcuts("", PIN_ROWS))).toEqual(expect.arrayContaining(["Pin or unpin the selected result", "Open the selected result's menu"]));
    expect(findShortcuts("unpin", PIN_ROWS).map(([g]) => g)).toEqual(["Palette"]);
  });

  it("is held by nothing the shell, the Hyper layer or the palette already uses", () => {
    const oses: Os[] = ["mac", "windows", "linux"];
    for (const os of oses) {
      const mine = canonical(PIN_KEY, os);
      expect(mine).toBe("Mod+Shift+P");
      const taken = [
        ...Object.values(DEFAULT_KEYS), ...Object.values(HYPER_DEFAULTS),
        ...PALETTE_COMMANDS.flatMap((c) => (c.shortcut ? [c.shortcut] : [])),
        ...SHORTCUTS.flatMap(([, rows]) => rows.flatMap(([, k]) => (typeof k === "object" && !Array.isArray(k) ? [k.sc] : []))),
        // The palette's own keys: ask the agent, pick a row, undo, show and copy call lines.
        "Mod+Enter", ...Array.from({ length: 9 }, (_, i) => `Mod+${i + 1}`), "Mod+Z", "Mod+Shift+.", "Mod+.", "Alt+C", "Mod+C",
      ].map((k) => canonical(k, os));
      expect(taken).not.toContain(mine);
    }
  });
});
