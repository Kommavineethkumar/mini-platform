// Light up (Labs) in Creative: its own switch, declared in the manifest and off by default.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lightUpLab } from "../src/lightUp";

const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { settings?: { key: string; type: string; title: string; default: unknown }[] };

describe("Light up switch", () => {
  it("is a boolean app setting, off by default, named in plain words", () => {
    const s = manifest.settings?.find((x) => x.key === "labsLightUp");
    expect(s).toMatchObject({ type: "boolean", default: false, title: "Labs: Cards light up with votes" });
    expect(s?.title).not.toContain("!");
  });
  it("turns on only for an explicit true", () => {
    expect(lightUpLab(undefined)).toBe(false);
    expect(lightUpLab({ labsLightUp: "yes" })).toBe(false);
    expect(lightUpLab({ labsLightUp: true })).toBe(true);
  });
});

