// Seen on screen in the r2 pass: the Follow select and the two disclosures were browser-default, the Due and Target
// date labels were darker than their neighbours, decision rationale was a one-line box, and the Today line crossed bar text.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const css = read("../src/styles.css");
describe("team board polish", () => {
  it("styles the live-collaboration select and disclosures like the rest of the toolbar", () => {
    const src = read("../src/Collaboration.tsx");
    expect(src).toMatch(/class="inp sm collab-follow"\s+aria-label="Follow teammate"/);
    expect(src.match(/class="collab-disclosure[" ]/g)?.length ?? 0).toBe(2);
    expect(src).toMatch(/<details ref=\{disclosure\} class="collab-disclosure set-disc tb-mentions" onToggle/);
    expect(css).toMatch(/\.collab-disclosure > summary \{[^}]*cursor: pointer/);
  });
  it("labels date rows in the muted key style", () => {
    expect(read("../src/TaskSheet.tsx")).toContain('<span class="k">Due</span>');
    expect(read("../src/Milestones.tsx")).toContain('<span class="k">Target date</span>');
  });
  it("gives multi-line decision and hold text areas room", () => {
    expect(read("../src/DecisionPanel.tsx")).toContain('id="dr-rationale" class="inp notes"');
    expect(read("../src/TaskSheet.tsx")).toContain('id="ts-held" class="inp notes"');
  });
  it("draws timeline bars above the Today line", () => {
    expect(css).toMatch(/\.tl-today \{[^}]*z-index: 0/);
    expect(css).toMatch(/\.tl-pill \{ z-index: 1;/);
  });
});

describe("mention select size", () => {
  it("uses the shared small field class so it keeps the kit field height", () => {
    const src = readFileSync(new URL("../src/TaskSheet.tsx", import.meta.url), "utf8");
    expect(src).toContain('<select class="inp sm" aria-label="Mention teammate"');
    const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
    expect(css).toContain(".inp.sm { height: var(--icon-hit)");
  });
});

it("keeps long archived mail subjects readable within the conversation log", () => {
  expect(css).toMatch(/\.tb-in-subject \{[^}]*overflow-wrap: anywhere;/);
});

it("keeps long delivery-notice destinations readable within the note", () => {
  expect(css).toMatch(/\.tb-in-notice \{[^}]*overflow-wrap: anywhere;/);
});

it("wraps Board Mail member addresses instead of hiding their distinguishing suffixes", () => {
  expect(css).toMatch(/\.tb-in-members code \{[^}]*white-space: normal;[^}]*overflow-wrap: anywhere;/);
});
