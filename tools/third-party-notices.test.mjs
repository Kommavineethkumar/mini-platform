import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { isFirstPartyRecording } from "./third-party-notices.mjs";

for (const ext of ["mp4", "webm"]) {
  test(`the Mini demo ${ext} must match the reviewed path and recording`, () => {
    const file = `tools/site-web/public/vendor/demo/hero.${ext}`;
    const bytes = readFileSync(new URL(`../${file}`, import.meta.url));
    assert.equal(isFirstPartyRecording(file), true);
    assert.equal(isFirstPartyRecording(file.replace("hero.", "other."), () => bytes), false);
    bytes[0] ^= 1;
    assert.equal(isFirstPartyRecording(file, () => bytes), false);
  });
}
