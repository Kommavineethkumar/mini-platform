// The names for apps known only by their id: in step with the manifests, and no one else's app reads as one of Mini's.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { MINI_APP_NAMES, appNameFromId, viaName } from "@mini/types/appNames";

const apps = join(__dirname, "../../../apps");
/** Packs (a theme, an engine) hand nothing over, so nobody meets their ids. */
const manifests = readdirSync(apps).map((d) => join(apps, d, "manifest.json")).filter(existsSync)
  .map((f) => JSON.parse(readFileSync(f, "utf8")) as { id: string; name: string; pack?: unknown; engine?: unknown }).filter((m) => !m.pack && !m.engine);

describe("an app known only by its id", () => {
  test("Mini's own apps go by the name in their manifest", () => {
    expect(manifests.length).toBeGreaterThan(20);
    for (const m of manifests) expect(appNameFromId(m.id), `add ${m.id} to MINI_APP_NAMES in sdk/types/appNames.ts`).toBe(m.name);
    for (const id of Object.keys(MINI_APP_NAMES)) expect(manifests.map((m) => m.id), `${id} is gone: take it out of MINI_APP_NAMES`).toContain(id);
    expect(appNameFromId("dev.mini.checkin")).toBe("Check-ins");
    expect(appNameFromId("dev.mini.teamboard")).toBe("Board");
  });

  test("one of Mini's that is new to this copy still reads as words", () => {
    expect(appNameFromId("dev.mini.time-sheet")).toBe("Time sheet");
  });

  test("someone else's app never reads as one of Mini's", () => {
    expect(appNameFromId("com.acme.notes")).toBe("Notes (not from Mini)");
    expect(appNameFromId("dev.minimal.notes")).toBe("Notes (not from Mini)");
    expect(appNameFromId("toString")).toBe("ToString (not from Mini)");
  });

  test("a via note keeps the name an agent or a bot goes by", () => {
    expect(viaName("dev.mini.checkin")).toBe("Check-ins");
    expect(viaName("com.acme.time-sheet")).toBe("Time sheet (not from Mini)");
    for (const name of ["Claude Code", "Mini agent", "node.js", "Scout"]) expect(viaName(name)).toBe(name);
  });
});
