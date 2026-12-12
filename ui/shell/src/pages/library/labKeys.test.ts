// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { AGENT_APP, BROWSER_APP, LABS } from "../../state/labs";
import { isAppLabKey, libraryFormDefs } from "./labKeys";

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
  it("hides each lab key the bundled apps' manifests declare, so a lab is listed once (in Settings › Labs)", () => {
    const appsDir = join(__dirname, "../../../../../apps");
    if (!existsSync(appsDir)) return;
    let seen = 0;
    for (const dir of readdirSync(appsDir)) {
      const file = join(appsDir, dir, "manifest.json");
      if (!existsSync(file)) continue;
      const m = JSON.parse(readFileSync(file, "utf8")) as { id?: string; settings?: { key: string }[] };
      if (!m.id || !Array.isArray(m.settings)) continue;
      const labKeys = LABS.flatMap((l) => (l.switch.kind === "app" && l.switch.app === m.id ? [l.switch.key] : []));
      const listed = libraryFormDefs(m.id, m.settings).map((d) => d.key);
      for (const k of labKeys) { expect(listed, `${m.id}: ${k}`).not.toContain(k); seen++; }
      expect(listed.length, m.id).toBe(m.settings.length - m.settings.filter((d) => labKeys.includes(d.key)).length);
    }
    expect(seen).toBeGreaterThan(0);
  });
});
