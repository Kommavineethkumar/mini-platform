// Every manifest Builder can generate, written to a fixture that the Rust side parses with mini-contract's own `Manifest` and
// `validate()` (crates/mini-contract/tests/builder_manifests.rs). Change a blueprint, run `UPDATE_GOLDEN=1 pnpm test`, commit the file.
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BLUEPRINTS, draftOf } from "../src/core/blueprints";
import { draftToManifest } from "../src/core/generate";
import type { Draft } from "../src/core/types";

const GOLDEN = new URL("./fixtures/manifests.golden.json", import.meta.url);

/** Each blueprint as it opens, and with every surface it offers switched on. */
function cases(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const b of BLUEPRINTS) {
    const d: Draft = draftOf(b.id);
    out[`${b.id}/default`] = draftToManifest(d);
    out[`${b.id}/all-surfaces`] = draftToManifest({ ...d, surfaces: [...b.offers] });
    out[`${b.id}/no-view`] = draftToManifest({ ...d, surfaces: b.offers.filter((s) => s !== "main" && s !== "command") });
  }
  return out;
}

describe("golden manifests for the Rust contract", () => {
  it("match the checked-in fixture", () => {
    const now = `${JSON.stringify(cases(), null, 2)}\n`;
    if (process.env.UPDATE_GOLDEN) writeFileSync(GOLDEN, now);
    expect(JSON.parse(readFileSync(GOLDEN, "utf8"))).toEqual(JSON.parse(now));
  });
});
