// Systematic pass (390x800, every pack): a past event's whole body was at opacity .6, putting the title at 2.7:1 in
// Classic light and the time lower; and the translucent kind wash let hour lines run through event text.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

it("never dims past events or agenda rows with opacity", () => {
  expect(css).not.toMatch(/\.past( \.ev-body)? \{[^}]*opacity: 0\.\d/);
});

it("draws past event text in --ink2 at full opacity", () => {
  expect(css).toMatch(/\.ev\.past \.ev-body \{[^}]*color: var\(--ink2\)/);
  expect(css).toMatch(/\.ev\.past \.ev-time, \.schedule-app \.ev\.past \.ev-meta \{ opacity: 1; \}/);
  expect(css).toMatch(/\.row\.past \.row-open \{ color: var\(--ink2\); \}/);
});

it("lays the event wash over the opaque ground so grid lines stay behind it", () => {
  expect(css).toMatch(/\.ev-body \{[^}]*background: linear-gradient\(var\(--k-wash\), var\(--k-wash\)\), var\(--ground\)/);
});
