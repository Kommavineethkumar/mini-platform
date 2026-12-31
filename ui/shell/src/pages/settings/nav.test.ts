// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sectionOf } from "./index";
import { SECTIONS, SETTINGS_NAV, firstSection, isSection, navItemById, navItemOf, navTabOf, sectionEntries, sectionLabel, sectionNames, sectionPath, visibleTabs, type Section } from "./nav";
import { ROW_IDS, SECTION_KEYWORDS, searchSettings } from "./search";

/** Every member of the `Section` type, read from its source so a section added to the type but not to the nav fails here. */
const TYPE_IDS = (/export type Section = ([^;]+);/.exec(readFileSync(join(__dirname, "nav.ts"), "utf8"))?.[1] ?? "").split("|").map((s) => s.trim().replace(/"/g, "")).filter(Boolean);

describe("the Settings nav model", () => {
  it("lists ten items in order, within the SIMPLE_FIRST nav budget", () => {
    expect(SETTINGS_NAV.map((i) => i.label)).toEqual(["General", "Appearance", "Notifications", "Voice", "Agent", "Privacy and security", "Accounts", "Devices and remote access", "Advanced", "About"]);
    expect(new Set(SETTINGS_NAV.map((i) => i.id)).size).toBe(10);
  });

  it("gives every Section id exactly one nav item and tab", () => {
    expect(TYPE_IDS).toHaveLength(27);
    expect([...SECTIONS].sort()).toEqual([...TYPE_IDS].sort());
    expect(new Set(SECTIONS).size).toBe(SECTIONS.length);
    for (const id of TYPE_IDS) {
      expect(isSection(id), id).toBe(true);
      expect(navItemOf(id)?.tabs.some((t) => t.section === id), id).toBe(true);
      expect(navTabOf(id)?.section, id).toBe(id);
      expect(sectionOf(id), id).toBe(id);
    }
    expect(navItemOf("nowhere")).toBeUndefined();
    expect(isSection("toString")).toBe(false);
  });

  it("keeps every SECTION_KEYWORDS and ROW_IDS key on an existing section", () => {
    for (const k of Object.keys(SECTION_KEYWORDS)) expect(isSection(k), `SECTION_KEYWORDS.${k}`).toBe(true);
    for (const k of Object.keys(ROW_IDS)) expect(isSection(k), `ROW_IDS.${k}`).toBe(true);
  });

  it("puts each section under the item and tab the page shows", () => {
    const at = (s: Section) => [navItemOf(s)?.label, sectionLabel(s)];
    expect(at("appearance")).toEqual(["Appearance", "Look"]);
    expect(at("menubar")).toEqual(["Appearance", "Menu bar"]);
    expect(at("agent")).toEqual(["Agent", "Access"]);
    expect(at("workspaces")).toEqual(["Accounts", "Workspaces"]);
    expect(at("vault")).toEqual(["Privacy and security", "Vault"]);
    expect(at("labs")).toEqual(["Advanced", "Labs"]);
    expect(at("shortcuts")).toEqual(["General", "Shortcuts"]);
    expect(at("tabs")).toEqual(["General", "Tabs"]);
    expect(navItemById("general")?.tabs.map((t) => t.section)).toEqual(["general", "tabs", "shortcuts", "changes"]);
    expect(navItemById("agent")?.tabs.map((t) => [t.section, !!t.advanced])).toEqual([["agent", false], ["models", false], ["lasso", false], ["agents", true], ["mcp-servers", true]]);
    expect(navItemById("advanced")?.tabs.map((t) => t.section)).toEqual(["engine", "running", "diagnostics", "developer", "labs"]);
    // An item with one section is named as its section; the less-used tabs are always last.
    for (const item of SETTINGS_NAV) {
      if (item.tabs.length === 1) {
        const [tab] = item.tabs;
        if (!tab) throw new Error(`Missing the only tab for ${item.id}`);
        expect(tab.label, item.id).toBe(item.label);
      }
      const adv = item.tabs.map((t) => !!t.advanced);
      expect(adv, item.id).toEqual([...adv].sort((a, b) => Number(a) - Number(b)));
    }
  });

  it("names where a section is", () => {
    expect(sectionPath("general")).toBe("General");
    expect(sectionPath("shortcuts")).toBe("General › Shortcuts");
    expect(sectionPath("tabs")).toBe("General › Tabs");
    expect(sectionPath("models")).toBe("Agent › Models");
    expect(sectionPath("nowhere")).toBeUndefined();
    expect(sectionNames("models")).toEqual(["Models", "Agent"]);
    expect(sectionNames("general")).toEqual(["General"]);
  });

  it("shows Hand-off only while the Cairn lab is on, or while it is the section open", () => {
    const devices = navItemById("devices");
    if (!devices) throw new Error("Expected the Devices settings item");
    expect(visibleTabs(devices, { cairn: false }).map((t) => t.section)).toEqual(["relay", "channels"]);
    expect(visibleTabs(devices, { cairn: true }).map((t) => t.section)).toEqual(["relay", "channels", "handoff"]);
    expect(visibleTabs(devices, { cairn: false }, "handoff").map((t) => t.section)).toEqual(["relay", "channels", "handoff"]);
    expect(firstSection(devices, { cairn: false })).toBe("relay");
    expect(sectionEntries({ cairn: false }).map((e) => e.section)).not.toContain("handoff");
    expect(sectionEntries({ cairn: true }).map((e) => e.section)).toEqual([...SECTIONS]);
  });
});

describe("search reads the nav's names", () => {
  const sections = sectionEntries({ cairn: true }).map((e) => ({ value: e.section as string, label: e.path, icon: e.icon }));
  it("finds every section by its tab's name and by its item's name, with no hand-kept word", () => {
    for (const e of sectionEntries({ cairn: true })) {
      // The names alone find it: an empty keyword list stands in for SECTION_KEYWORDS.
      const bare = [{ value: e.section as string, label: e.path, icon: e.icon, keywords: [] }];
      expect(searchSettings(bare, e.tab.label)[0]?.value, e.tab.label).toBe(e.section);
      expect(searchSettings(bare, e.item.label)[0]?.value, e.item.label).toBe(e.section);
      expect(searchSettings(sections, e.tab.label).map((h) => h.value), e.tab.label).toContain(e.section);
    }
  });
  it("lists an item's sections in tab order when the item is named", () => {
    expect(searchSettings(sections, "Devices and remote access").slice(0, 3).map((h) => h.value)).toEqual(["relay", "channels", "handoff"]);
    expect(searchSettings(sections, "Look")[0]).toMatchObject({ value: "appearance", label: "Appearance › Look" });
  });
  it("still jumps to rows", () => {
    expect(searchSettings(sections, "recovery key")[0]).toMatchObject({ value: "privacy", row: "recovery-key" });
    expect(searchSettings(sections, "sidebar layout")[0]).toMatchObject({ value: "appearance", row: "sidebar-layout" });
    expect(searchSettings(sections, "experiments")[0]).toMatchObject({ value: "labs", row: "labs-experiments" });
    expect(searchSettings(sections, "sleep idle tabs")[0]).toMatchObject({ value: "tabs", row: "tab-sleep" });
    expect(searchSettings(sections, "tidy tabs")[0]).toMatchObject({ value: "tabs", row: "tab-tidy-auto" });
    expect(searchSettings(sections, "tab memory limit")[0]).toMatchObject({ value: "tabs", row: "tab-memory" });
    expect(searchSettings(sections, "horizontal tabs")[0]).toMatchObject({ value: "tabs", row: "tab-layout" });
  });
});

describe("a button in an app that opens Settings", () => {
  // `sectionOf` sends a section it does not know to General, so a link to an old name opens the wrong page and nothing says so.
  // "team-rules" and "polls" are windows of their own that the frame opens before Settings does (frame/AppFrame.tsx).
  it("names a section and a row that are there", () => {
    const apps = resolve(__dirname, "../../../../../apps"), own = new Set(["team-rules", "polls"]);
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [join(dir, e.name)] : []);
    const links = readdirSync(apps).flatMap((a) => { try { return files(join(apps, a, "src")); } catch { return []; /* a pack has no source */ } })
      .flatMap((f) => [...readFileSync(f, "utf8").matchAll(/view: "settings", params: \{ section: "([\w-]+)"(?:, row: "([\w-]+)")?/g)].map((m) => ({ at: f.slice(apps.length + 1), section: m[1] ?? "", row: m[2] })));
    expect(links.length).toBeGreaterThan(20);
    expect(links.filter((l) => !isSection(l.section) && !own.has(l.section))).toEqual([]);
    const rows = files(__dirname).map((f) => readFileSync(f, "utf8")).join("\n");
    expect(links.filter((l) => l.row && !l.row.startsWith("lab") && !rows.includes(`"${l.row}"`))).toEqual([]);
  });
});
