// @vitest-environment node
// The runHealth setting: declared once in the manifest, on unless the stored value is exactly false, and the code agrees with the manifest.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSettings } from "../src/core/settings";

type Entry = { key: string; type: string; title: string; description: string; default?: unknown };
const manifest = JSON.parse(readFileSync(join(__dirname, "..", "manifest.json"), "utf8")) as { settings: Entry[] };
const entries = manifest.settings.filter((s) => s.key === "runHealth");

describe("the runHealth setting", () => {
  it("is declared once, as a boolean that defaults to on, with words", () => {
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    expect(entry).toMatchObject({ type: "boolean", default: true, title: "Notice when a run goes wrong" });
    expect(entry?.description.length).toBeGreaterThan(40);
  });
  it("is on when unset, unreadable or true, and off only for false (the way autoCompact reads)", () => {
    expect(readSettings({}).runHealth).toBe(true);
    expect(readSettings({ runHealth: true }).runHealth).toBe(true);
    expect(readSettings({ runHealth: "false" }).runHealth).toBe(true);
    expect(readSettings({ runHealth: null }).runHealth).toBe(true);
    expect(readSettings({ runHealth: false }).runHealth).toBe(false);
  });
  it("the code's default is the manifest's default", () => {
    expect(readSettings({}).runHealth).toBe(entries[0]?.default);
  });
});
