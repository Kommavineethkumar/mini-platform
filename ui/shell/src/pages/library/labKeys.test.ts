// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { AGENT_APP, BROWSER_APP, LABS } from "../../state/labs";
import { isAppLabKey, isFoldedKey, libraryFormDefs } from "./labKeys";
import { RUN_COST_KEYS } from "../settings/runCostsModel";
import { TAB_KEYS } from "../settings/tabsModel";

describe("the Browser's own page", () => {
  const manifest = join(__dirname, "../../../../../apps/browser/manifest.json");
  it("leaves out the tab rows Settings › Tabs owns, and keeps no more than six rows in view", () => {
    if (!existsSync(manifest)) return;
    const defs = (JSON.parse(readFileSync(manifest, "utf8")) as { settings: { key: string }[] }).settings;
    const shown = libraryFormDefs(BROWSER_APP, defs).map((d) => d.key);
    for (const k of TAB_KEYS) expect(shown, k).not.toContain(k);
    expect(shown.filter((k) => !isFoldedKey(BROWSER_APP, k)).length).toBeLessThanOrEqual(6);
    for (const k of ["linkSafety", "pdfLinks", "askBeforeEngineSwitch", "blockThirdPartyCookies"]) expect(shown, k).toContain(k);
  });
  it("owns nothing for another app", () => {
    expect(libraryFormDefs("dev.mini.notes", TAB_KEYS.map((key) => ({ key })))).toHaveLength(TAB_KEYS.length);
  });
});

describe("the Agent's own page", () => {
  const manifest = join(__dirname, "../../../../../apps/agent/manifest.json");
  const MEMORY_ROWS = ["memoryNeverHosts", "memoryMaxSavesPerRun", "memoryEpisodeDays", "memoryKeptDays", "memoryFactDays", "memoryFading", "memoryDreamModel", "memoryOnePagerTokens", "memoryDigestWeeklyDays"];
  it("keeps the rarely changed memory rows behind More options, still listed so settings search finds them", () => {
    expect(existsSync(manifest), "apps/agent/manifest.json is in the repo").toBe(true);
    const defs = (JSON.parse(readFileSync(manifest, "utf8")) as { settings: { key: string }[] }).settings;
    const shown = libraryFormDefs(AGENT_APP, defs).map((d) => d.key);
    for (const k of MEMORY_ROWS) {
      expect(shown, k).toContain(k);
      expect(isFoldedKey(AGENT_APP, k), k).toBe(true);
    }
    expect(isFoldedKey(AGENT_APP, "homePage")).toBe(false);
  });
});

describe("lab switches in an app's Library settings form", () => {
  it("leaves out the keys that are that app's labs, and nothing else", () => {
    const defs = [{ key: "labsStain" }, { key: "homePage" }, { key: "labsHands" }, { key: "labsNotRegistered" }];
    expect(libraryFormDefs(AGENT_APP, defs).map((d) => d.key)).toEqual(["homePage", "labsHands", "labsNotRegistered"]);
    expect(libraryFormDefs(BROWSER_APP, defs).map((d) => d.key)).toEqual(["labsStain", "homePage", "labsNotRegistered"]);
    expect(libraryFormDefs("dev.mini.notes", defs)).toEqual(defs);
  });
  it("knows every app-kind lab, and no core lab", () => {
    for (const l of LABS) {
      if (l.switch.kind === "app") expect(isAppLabKey(l.switch.app, l.switch.key), l.id).toBe(true);
      else expect(isAppLabKey(AGENT_APP, l.switch.key), l.id).toBe(false);
    }
  });
  it("says a lab comes on only when its app's manifest does, so Settings › Advanced › Labs never lists one as the person's own choice", () => {
    const wrong = LABS.flatMap((l) => {
      if (l.switch.kind !== "app") return [];
      const { app, key } = l.switch, file = join(__dirname, "../../../../../apps", app.slice(app.lastIndexOf(".") + 1), "manifest.json");
      if (!existsSync(file)) return [];
      const m = JSON.parse(readFileSync(file, "utf8")) as { settings?: { key: string; default?: unknown }[] };
      return (m.settings?.find((d) => d.key === key)?.default === true) === (l.defaultOn === true) ? [] : [l.id];
    });
    expect(wrong).toEqual([]);
  });
  it("hides each lab key the bundled apps' manifests declare, so a lab is listed once (in Settings › Advanced › Labs)", () => {
    const appsDir = join(__dirname, "../../../../../apps");
    if (!existsSync(appsDir)) return;
    let seen = 0;
    for (const dir of readdirSync(appsDir)) {
      const file = join(appsDir, dir, "manifest.json");
      if (!existsSync(file)) continue;
      const m = JSON.parse(readFileSync(file, "utf8")) as { id?: string; settings?: { key: string }[] };
      if (!m.id || !Array.isArray(m.settings)) continue;
      const labKeys = LABS.flatMap((l) => (l.switch.kind === "app" && l.switch.app === m.id ? [l.switch.key, ...(l.was ?? [])] : []));
      const listed = libraryFormDefs(m.id, m.settings).map((d) => d.key);
      for (const k of labKeys) { expect(listed, `${m.id}: ${k}`).not.toContain(k); seen++; }
      const owned: readonly string[] = m.id === BROWSER_APP ? TAB_KEYS : m.id === AGENT_APP ? RUN_COST_KEYS : [];
      expect(listed.length, m.id).toBe(m.settings.length - m.settings.filter((d) => labKeys.includes(d.key) || owned.includes(d.key)).length);
    }
    expect(seen).toBeGreaterThan(0);
  });
});
