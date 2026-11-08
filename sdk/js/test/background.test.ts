// The `background` block (AK11): the TypeScript side of crates/mini-contract/src/background.rs.
// The cases are shared: crates/mini-contract runs the same sdk/js/contract/background.cases.json.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { backgroundLimits, backgroundProblems, backgroundReviewLines, type BackgroundBlock } from "@mini/types/background";

type Case = { name: string; background: BackgroundBlock; noWorker?: boolean; error?: string };
type Review = { name: string; background: BackgroundBlock; firstParty: boolean; lines: string[] };
const doc = JSON.parse(readFileSync(new URL("../contract/background.cases.json", import.meta.url), "utf8")) as { base: Record<string, unknown>; cases: Case[]; review: Review[] };
const manifest = (c: { background: BackgroundBlock; noWorker?: boolean }) => ({ ...doc.base, background: c.background, ...(c.noWorker ? { entry: {}, actions: [] } : {}) });

describe("background: the cases the Rust side is checked against too", () => {
  for (const c of doc.cases) {
    it(c.name, () => {
      expect(backgroundProblems(manifest(c))[0]).toBe(c.error);
    });
  }
  for (const c of doc.review) {
    it(`review: ${c.name}`, () => {
      expect(backgroundReviewLines(manifest(c), c.firstParty)).toEqual(c.lines);
    });
  }
  it("limits take the block's numbers over the defaults", () => {
    expect(backgroundLimits({ triggers: [] })).toEqual({ timeMs: 30_000, cpuMs: 2_000, memoryBytes: 32 * 1024 * 1024 });
    expect(backgroundLimits({ triggers: [], budget: { timeMs: 5000, cpuMs: 100, memoryMb: 8 } })).toEqual({ timeMs: 5000, cpuMs: 100, memoryBytes: 8 * 1024 * 1024 });
  });
  it("a manifest with no background block has no problems and no lines", () => {
    expect(backgroundProblems(doc.base)).toEqual([]);
    expect(backgroundReviewLines(doc.base, false)).toEqual([]);
  });
});
