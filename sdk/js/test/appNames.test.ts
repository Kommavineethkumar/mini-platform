// The names for apps known only by their id: in step with the manifests, and no one else's app reads as one of Mini's.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { MINI_APP_NAMES, appIconMark, appNameFromId, noteAppNames, viaName } from "@mini/types/appNames";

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

  test("an app that got a new name goes by it, and one that borrows a name of Mini's is still told apart", () => {
    const row = (name: string, icon = "1".repeat(12)) => ({ id: "me.asha.leads-0a1b2c", name, icon: `/api/v1/apps/me.asha.leads-0a1b2c/icon?v=${icon}` });
    expect(appNameFromId("me.asha.leads-0a1b2c")).toContain("(not from Mini)");
    expect(noteAppNames([row("Leads"), { id: "dev.mini.notes", name: "Something else" }])).toBe(true);
    expect(appNameFromId("me.asha.leads-0a1b2c")).toBe("Leads");
    expect(appNameFromId("dev.mini.notes")).toBe("Notes");
    expect(noteAppNames([row("Leads")])).toBe(false);
    expect(noteAppNames([row("  Customers\u202e ")])).toBe(true);
    expect(appNameFromId("me.asha.leads-0a1b2c")).toBe("Customers");
    expect(noteAppNames([row("Customers", "2".repeat(12))])).toBe(true);
    expect(appIconMark("me.asha.leads-0a1b2c")).toBe(`?v=${"2".repeat(12)}`);
    noteAppNames([row("Notes"), { id: "dev.mini.notes", name: "Notes" }]);
    expect(appNameFromId("me.asha.leads-0a1b2c")).toBe("Notes (not from Mini)");
    // An answer that is no list changes nothing, and an app that is gone goes by its id again.
    expect(noteAppNames({ error: "no" })).toBe(false);
    noteAppNames([]);
    expect(appNameFromId("me.asha.leads-0a1b2c")).toContain("(not from Mini)");
    expect(appIconMark("me.asha.leads-0a1b2c")).toBe("");
  });
});
