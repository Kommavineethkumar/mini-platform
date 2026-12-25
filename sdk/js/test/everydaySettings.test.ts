// The host's closed list of everyday settings (crates/mini-host/src/everyday.rs) takes the words the shell knows, and the
// action that agents call names the same ones: a colour added in one place only would be refused in another.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { APPEARANCE } from "../../../ui/shell/src/state/appearanceSettings";
import platform from "../../../apps/platform/manifest.json";

const rust = readFileSync(new URL("../../../crates/mini-host/src/everyday.rs", import.meta.url), "utf8");
const words = (s: string) => [...s.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
const rows = [...rust.matchAll(/^ {4}\("(\w+)", "([\w.]+)", &\[([^\]]+)\], "(\w+)"\),$/gm)].map((m) => ({ name: m[1]!, key: m[2]!, words: words(m[3]!), def: m[4]! }));
const action = platform.actions.find((a) => a.id === "platform.settings.set.v1");
const props = (action?.input as unknown as { properties: Record<string, { enum?: string[] }> }).properties;

describe("everyday settings, one list in three places", () => {
  it("the host and the shell keep the same keys, words and defaults", () => {
    expect(rows.map((r) => r.name)).toEqual(["accent", "density", "motion", "contrast", "transparency"]);
    for (const name of ["accent", "density", "contrast", "transparency"] as const) {
      const row = rows.find((r) => r.name === name), spec = APPEARANCE[name];
      expect([row?.key, row?.words, row?.def], name).toEqual([spec.key, [...spec.values], spec.default]);
    }
  });
  it("the action offers those words and nothing else", () => {
    for (const r of rows) expect(props[r.name]?.enum, r.name).toEqual(r.words);
    expect(props.theme?.enum).toEqual(words(/const THEMES[^=]+= &\[([^\]]+)\]/.exec(rust)![1]!));
    expect(Object.keys(props).sort()).toEqual(["accent", "contrast", "density", "doNotDisturb", "motion", "reopen", "startPage", "theme", "transparency"]);
    expect(action?.sideEffect).toBe("local");
  });
});
