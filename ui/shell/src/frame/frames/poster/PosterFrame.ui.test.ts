// @vitest-environment happy-dom
// Poster (frames/poster/PosterFrame.tsx): its registration. Numbering and colour pairs are pairs.ts (pairs.test.ts); the drawn
// geometry is checked in a real browser (frames.browser.mjs, CASES.poster).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FRAME_FIELD } from "../../../state/frameOptions";
import { frameDef } from "../registry";

describe("poster frame", () => {
  it("is registered, and reads its field where FRAME_FIELD says", () => {
    const def = frameDef("poster");
    expect(def?.id).toBe("poster");
    expect(def?.field).toBe(FRAME_FIELD.poster);
    expect(def?.Chrome).toBeTypeOf("function");
    expect(def?.PaneHead).toBeTypeOf("function");
  });

  // Search, Inbox and Layout are 195px together at the default text size, 217px at Large and 238px at Larger, in a 200px row:
  // a row that cannot wrap pushed Layout past the rail and over the page beside it.
  it("lets the footer keys wrap when Text size makes them wider than the rail", () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "poster.css"), "utf8");
    const foot = /\[data-frame="poster"\] \.po-foot \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(foot).toMatch(/display:\s*flex/);
    expect(foot).toMatch(/flex-wrap:\s*wrap/);
  });
});
