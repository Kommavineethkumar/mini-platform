// C15 of the theme-format-2 final review: the shell's grouped surface and its icon tiles read the kit's group and tile variables of the
// slot table (spec section 2, rows 14-16 and 38-40) as var(--c-x, <today's value>), so Mist's group fill, radius and elevation and its tile
// fill, radius and elevation reach them while every other theme and the default look draw what they drew before.
//
// Same method as sidebarLook.test.ts: each hooked declaration is compared with the same selector and property at the pinned base commit,
// per declaration and never per file, so unrelated edits to either style sheet cannot break this test. The parser and the base lookup
// are shared with that test (cssLookSupport.ts), so the two cannot drift.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EMITTED, REPO, declarations, hookedAgainstBase, hooksOf, reads, squash, strip, where } from "./cssLookSupport";

interface Surface {
  /** What the element is, for the failure message. */
  what: string;
  file: string;
  selector: string;
  prop: string;
  /** The slot-table variable and the value the declaration had before the hook (the fallback). */
  name: string;
  fallback: string;
}

// The group: the settings card that holds a set of rows (SettingGroup in pages/settings/SettingsUi.tsx). The tile: the launcher's app tile in the
// grid and in the pinned row (a 48px tile with its own radius, so its radius hook carries its own fallback).
const SETTINGS = "ui/shell/src/pages/settings/settingsUi.css";
const LAUNCHER = "ui/shell/src/frame/launcher.css";
const PINNED_TILE = '.lc-grid[data-group="pinned"] .lc-ico';
const SURFACES: Surface[] = [
  { what: "settings group fill", file: SETTINGS, selector: ".set-group", prop: "background", name: "--c-group-c", fallback: "var(--raised)" },
  { what: "settings group radius", file: SETTINGS, selector: ".set-group", prop: "border-radius", name: "--c-group-r", fallback: "var(--r-xl)" },
  { what: "settings group elevation", file: SETTINGS, selector: ".set-group", prop: "box-shadow", name: "--c-group-sh", fallback: "var(--card-shadow)" },
  { what: "launcher tile radius", file: LAUNCHER, selector: ".lc-ico", prop: "border-radius", name: "--c-tile-r", fallback: "9px" },
  { what: "launcher tile fill", file: LAUNCHER, selector: ".lc-ico", prop: "background", name: "--c-tile-c", fallback: "var(--raised)" },
  { what: "launcher tile elevation", file: LAUNCHER, selector: ".lc-ico", prop: "box-shadow", name: "--c-tile-sh", fallback: "var(--card-shadow)" },
  { what: "launcher pinned tile radius", file: LAUNCHER, selector: PINNED_TILE, prop: "border-radius", name: "--c-tile-r", fallback: "13px" },
];

const current = (file: string) => strip(readFileSync(join(REPO, file), "utf8"));
const files = [...new Set(SURFACES.map((s) => s.file))];

describe("shell group and tile surfaces read the look", () => {
  for (const s of SURFACES) {
    it(`${s.what}: ${s.selector} { ${s.prop} } reads ${s.name} with the value it had before as its fallback`, () => {
      const rows = hookedAgainstBase(s.file, current(s.file)).filter((r) => r.d.ctx === "" && r.d.selector === s.selector && r.d.prop === s.prop);
      expect(rows.length, "hooked declarations at this selector and property").toBe(1);
      const [{ d, now, base }] = rows;
      const hooks = hooksOf(d.value);
      expect(hooks.length, `${where(d)}: the whole value is one hook: ${d.value}`).toBe(1);
      expect(hooks[0].name).toBe(s.name);
      expect(EMITTED.has(s.name), `${s.name} is a variable compileLook emits`).toBe(true);
      expect(squash(hooks[0].fallback ?? ""), "fallback").toBe(s.fallback);
      expect(d.value.trim().startsWith(`var(${s.name},`) && d.value.trim().endsWith(")"), "the hook is the whole value, never a part of a list").toBe(true);
      // the base has this declaration (a vacuous pass must not read as a proof), and the fallback restores exactly its value
      expect(base.length, `${s.selector} { ${s.prop} } exists at the base`).toBeGreaterThan(0);
      expect(base, `with the fallback restored ${JSON.stringify(now)}, the base had`).toContain(now);
      expect(now, "restored value is the fallback written above").toBe(s.fallback);
    });
  }

  for (const file of files) {
    it(`${file}: reads no other --c- variable than the ones listed above`, () => {
      const own = SURFACES.filter((s) => s.file === file).map((s) => s.name).sort();
      // the launcher's list row (.lc-row) hooks the row pair (hover fill and radius), as its strict pair needs
      const listed = (file === LAUNCHER ? [...own, "--c-row-hov-c", "--c-row-r", "--c-row-r", "--c-dlg-r", "--c-pop-sh", ...Array(reads(current(file)).filter((v) => v === "--c-btn-r").length).fill("--c-btn-r")]
        // an open Labs group's name stays over its scrolling rows, filled as the card it is in (checked below)
        : file === SETTINGS ? [...own, "--c-group-c"] : own).sort();
      expect(reads(current(file)).sort()).toEqual(listed);
    });
  }

  it("an open Labs group's name is filled as its card, over solid ground, so the rows under it never show through", () => {
    const all = declarations(current(SETTINGS));
    const card = all.find((d) => d.ctx === "" && d.selector === ".set-group" && d.prop === "background");
    const fill = (selector: string) => all.filter((d) => d.ctx === "" && d.selector === selector && d.prop === "background").map((d) => squash(d.value));
    // Two layers, so a look's group fill is read whole: the solid ground, and the card's fill drawn over it and under the name.
    expect(fill(".lab-group[open] > summary")).toEqual(["var(--ground-solid)"]);
    // Not `inherit`: a summary sits in a slot the browser makes, which has no background to pass on.
    expect(fill(".lab-group[open] > summary::after")).toEqual([squash(card?.value ?? "")]);
  });

  it("the launcher tile that draws an app's own icon stays transparent and flat whatever the look says", () => {
    const own = declarations(current(LAUNCHER)).filter((d) => d.selector === ".lc-ico:has(.mini-app-icon)");
    expect(own.map((d) => `${d.prop}: ${squash(d.value)}`).sort()).toEqual(["background: transparent", "box-shadow: none"]);
  });

  it("no group or tile variable is read outside the surfaces above, and the accent tile has no shell consumer", () => {
    // listed on purpose: --c-tilea-* has no element in the shell that is drawn as an accent tile today, so nothing may read it here
    const stray = ["--c-tilea-c", "--c-tilea-sh"].filter((n) => files.some((f) => current(f).includes(n)));
    expect(stray).toEqual([]);
  });
});
