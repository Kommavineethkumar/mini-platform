// @vitest-environment happy-dom
// The part registry for "Change it by pointing" (BUILD.md queue row 3): every row a part names resolves in Settings search (a value of
// ROW_IDS, found by one of its keywords) and exists on a Settings page; every part is a region the shell draws.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ROW_IDS, SECTION_KEYWORDS, searchSettings } from "../../pages/settings/search";
import { PARTS, SECTION_LABELS, allPartSettings, partFor } from "./partRegistry";
import { rowResolves } from "./partRows";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "..", "..");
function sources(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) sources(p, out);
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

describe("part registry", () => {
  it("words the sidebar layout row with the current layout names", () => {
    const sub = allPartSettings().find((s) => s.setting.row === "sidebar-layout")?.setting.sub;
    expect(sub).toBe("Classic, Rooms, Browser, Day, Groups or To do.");
  });

  it("names a few rows for every part", () => {
    for (const [id, p] of Object.entries(PARTS)) {
      expect(id.startsWith("shell."), id).toBe(true);
      expect(p.name.length, id).toBeGreaterThan(0);
      expect(p.settings.length, id).toBeGreaterThan(0);
      expect(p.settings.length, id).toBeLessThanOrEqual(6);
      expect(new Set(p.settings.map((s) => `${s.section}/${s.row}`)).size, `${id} lists a row twice`).toBe(p.settings.length);
      for (const s of p.settings) { expect(s.title.length).toBeGreaterThan(0); expect(s.sub.length).toBeGreaterThan(0); }
    }
  });

  it("every (section, row) resolves in Settings search", () => {
    const sections = Object.keys(SECTION_LABELS).map((value) => ({ value, label: SECTION_LABELS[value]!, icon: "gear" }));
    for (const { region, setting: s } of allPartSettings()) {
      const where = `${region} → ${s.section}/${s.row}`;
      expect(SECTION_KEYWORDS[s.section], where).toBeDefined();
      expect(SECTION_LABELS[s.section], where).toBeDefined();
      expect(rowResolves(s.section, s.row), where).toBe(true);
      // Typing one of the row's keywords into Settings search opens this section on this row.
      const kws = Object.entries(ROW_IDS[s.section]!).filter(([, row]) => row === s.row).map(([k]) => k);
      const found = kws.some((k) => searchSettings(sections, k).find((h) => h.value === s.section)?.row === s.row);
      expect(found, `${where}: no keyword in Settings search lands on this row`).toBe(true);
    }
  });

  it("every row exists on a Settings page (a row with that data-setting id)", () => {
    const pages = sources(join(src, "pages", "settings")).map((f) => readFileSync(f, "utf8")).join("\n");
    for (const { region, setting: s } of allPartSettings()) expect(pages.includes(`id="${s.row}"`), `${region} → ${s.row}`).toBe(true);
  });

  it("every part is a region the shell draws", () => {
    const shell = sources(join(src, "frame")).map((f) => readFileSync(f, "utf8")).join("\n");
    for (const id of Object.keys(PARTS)) expect(shell.includes(`"data-mini-region": "${id}"`) || shell.includes(`data-mini-region="${id}"`), id).toBe(true);
  });

  it("matches the Settings page's section names", async () => {
    // "Open … settings" names the side-list item the section opens under.
    const { navItemOf } = await import("../../pages/settings/nav");
    for (const [section, label] of Object.entries(SECTION_LABELS)) expect(navItemOf(section)?.label, section).toBe(label);
  });

  it("finds a part by region id; a top-bar action belongs to the top-bar controls; others have none", () => {
    expect(partFor("shell.sidebar")?.name).toBe("Sidebar");
    expect(partFor("shell.topbar-action.dev.mini.notes.new")).toBe(PARTS["shell.topband.right"]);
    expect(partFor("shell.nope")).toBeUndefined();
    expect(partFor("toString")).toBeUndefined();
    expect(rowResolves("appearance", "not-a-row")).toBe(false);
    expect(rowResolves("nowhere", "theme")).toBe(false);
  });
});
