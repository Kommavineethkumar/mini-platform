import { expect, it } from "vitest";
import manifest from "../../manifest.json";
import { readSettings } from "../state";
import { JOINED, partOn } from "./joinedSwitches";

const PARTS = ["labsTypeset", "labsZoom", "labsRewrite", "labsPageChecks", "labsPageCalls"] as const;
const on = (raw: Record<string, unknown>) => { const s = readSettings(raw); return PARTS.filter((p) => s[p]); };

it("keeps what a person had before the switches were joined", () => {
  expect(on({})).toEqual([]);
  expect(on({ labsZoom: true, labsTypeset: false })).toEqual(["labsZoom"]);
  expect(on({ labsPageCalls: true, labsReaderExtras: null, labsSiteChecks: null })).toEqual(["labsPageCalls"]);
});
it("moves every part once the one switch is moved, and only its own", () => {
  expect(on({ labsReaderExtras: true })).toEqual(["labsTypeset", "labsZoom", "labsRewrite"]);
  expect(on({ labsReaderExtras: false, labsTypeset: true, labsZoom: true, labsPageChecks: true })).toEqual(["labsPageChecks"]);
  expect(partOn({ labsSiteChecks: true }, "labsPageChecks")).toBe(true);
  expect(partOn(undefined, "labsPageChecks")).toBe(false);
});
it("has no default for the one switch, so it is known whether a person moved it, and keeps the old keys readable", () => {
  const defs = (manifest as { settings: { key: string; default?: unknown }[] }).settings;
  for (const [one, parts] of Object.entries(JOINED)) {
    const def = defs.find((d) => d.key === one);
    expect(def).toBeDefined();
    expect(def && "default" in def).toBe(false);
    for (const p of parts) expect(defs.some((d) => d.key === p), p).toBe(true);
  }
  expect(defs.some((d) => d.key === "labsExtHole")).toBe(false);
});
