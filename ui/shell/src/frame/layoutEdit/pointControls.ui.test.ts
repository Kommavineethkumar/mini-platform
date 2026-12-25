// @vitest-environment happy-dom
// "Change it by pointing": the live controls of a part's panel (pointControls.ts). Each belongs to a row the registry names (and Settings
// search opens), shows a value it can name, writes the same signal its Settings row does, and Undo's capture puts back what was there.
import { afterEach, describe, expect, it, vi } from "vitest";
import { allPartSettings } from "./partRegistry";
import { rowResolves } from "./partRows";
import { PART_CONTROLS, captureControl, controlFor, optionLabel } from "./pointControls";
import { densityPref } from "../../state/appearance";
import { sidebarCollapsed, sidebarHidden, sidebarHoverReveal } from "../../state/store";

vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

/** The control for a row, or a failed test. */
function ctl(row: string) {
  const c = controlFor({ section: "appearance", row });
  if (!c) throw new Error(`no control for ${row}`);
  return c;
}

afterEach(() => { densityPref.value = "comfortable"; document.documentElement.removeAttribute("data-density"); sidebarCollapsed.value = false; sidebarHidden.value = false; sidebarHoverReveal.value = true; });

describe("part controls", () => {
  it("each is a row a part lists, and the row is one Settings search opens", () => {
    const used = new Set(allPartSettings().map(({ setting: s }) => `${s.section}/${s.row}`));
    for (const key of Object.keys(PART_CONTROLS)) {
      const [section, row] = key.split("/") as [string, string];
      expect(used.has(key), key).toBe(true);
      expect(rowResolves(section, row), key).toBe(true);
    }
  });

  it("each shows a value it can name, with two or more choices; segmented ones stay short", () => {
    for (const [key, c] of Object.entries(PART_CONTROLS)) {
      const opts = c.options();
      expect(opts.length, key).toBeGreaterThanOrEqual(2);
      expect(opts.map((o) => o.value), key).toContain(c.get());
      if (c.kind === "segmented") expect(opts.length, key).toBeLessThanOrEqual(3);
      expect(optionLabel(c, c.get())).not.toBe("");
    }
  });

  it("rows that are more than a choice have none (they open Settings)", () => {
    for (const row of ["look", "island", "island-notch", "my-layout", "layout-mode", "topbar-alerts", "app-looks"]) {
      const s = allPartSettings().find(({ setting }) => setting.row === row)?.setting;
      expect(s, row).toBeDefined();
      if (s) expect(controlFor(s), row).toBeUndefined();
    }
  });

  it("density writes the same signal and attribute Settings does, and its capture puts it back", () => {
    const c = ctl("density");
    const back = captureControl(c);
    c.set("compact");
    expect(densityPref.value).toBe("compact");
    expect(document.documentElement.getAttribute("data-density")).toBe("compact");
    back();
    expect(densityPref.value).toBe("comfortable");
    expect(document.documentElement.hasAttribute("data-density")).toBe(false);
  });

  it("a hidden sidebar reads as Collapsed, and Undo's capture brings back hidden, not just collapsed", () => {
    sidebarHidden.value = true;
    const c = ctl("sidebar");
    expect(c.get()).toBe("rail");
    const back = captureControl(c);
    c.set("full");
    expect(sidebarHidden.value).toBe(false);
    expect(sidebarCollapsed.value).toBe(false);
    back();
    expect(sidebarHidden.value).toBe(true);
    expect(sidebarCollapsed.value).toBe(false);
  });

  it("hover reveal is On or Off", () => {
    const c = ctl("sidebar-hover");
    c.set("off");
    expect(sidebarHoverReveal.value).toBe(false);
    expect(optionLabel(c, c.get())).toBe("Off");
  });
});
