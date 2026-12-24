// Every setting Voice saves is declared in its manifest: the host refuses an unknown one, so the choice would never be kept.
import { expect, it } from "vitest";
import manifest from "../manifest.json";
import { DEFAULTS } from "../src/core/settings";

it("declares every setting it saves", () => {
  const declared = new Set((manifest as { settings: { key: string }[] }).settings.map((s) => s.key));
  expect(Object.keys(DEFAULTS).filter((k) => !declared.has(k))).toEqual([]);
});
