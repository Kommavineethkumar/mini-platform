// The panels beside the page are laid out by the stylesheet (jsdom does not lay out), so this pins the rules that keep the
// floating toolbar clear of them: the review panel on the right moves the stage and toolbar the other way, and in a narrow
// pane a panel starts under the toolbar instead of behind it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const media = (query: string) => present(css.slice(css.indexOf(query)).split(/\n}\n/)[0]);

describe("panels beside the page", () => {
  it("keeps the stage and the toolbar clear of the side each panel is on", () => {
    const wide = media("@media (min-width: 761px) {\n  .reader { --pad-l");
    expect(wide).toContain(".reader:has(.side:not(.review):not(.study):not(.labs):not(:where([data-exit]))) { --pad-l: 280px; }");
    // Review, Study and the other Labs tools sit on the right.
    expect(wide).toContain(".reader:has(.side.review:not(:where([data-exit]))), .reader:has(.side.study:not(:where([data-exit]))), .reader:has(.side.labs:not(:where([data-exit]))) { --pad-r: 340px; }");
    expect(wide).toContain("margin-left: var(--pad-l); margin-right: var(--pad-r)");
    expect(wide).toContain("left: calc(50% + (var(--pad-l) - var(--pad-r)) / 2)");
  });
  it("starts a panel under the toolbar in a narrow pane", () => {
    expect(media("@media (max-width: 760px) {\n  .side")).toMatch(/\.side \{ top: calc\(54px/);
  });
  it("keeps the toolbar, the find bar and the menus off the kept page, which can be wider than a panel", () => {
    const labs = readFileSync(new URL("../src/labs/labs.css", import.meta.url), "utf8");
    const beside = ".reader:has(.side.labs.beside:not(:where([data-exit])))";
    expect(labs).toContain(`${beside} { --pad-r: clamp(240px, var(--beside-share, 44%), calc(100% - 380px - var(--pad-l, 0px))); }`);
    expect(labs).toContain(`${beside} > .lg:not(.pop):not(.findbar) { width: max(340px, min(var(--left-w) - 20px, 760px)); }`);
    expect(labs).toContain(`${beside} > .pop { right: calc(var(--pad-r) + `);
  });
});

it("a kept page under the pages takes its share of a narrow pane, however tall the page is", () => {
  const labs = readFileSync(new URL("../src/labs/labs.css", import.meta.url), "utf8");
  expect(labs).toMatch(/\.side\.labs\.beside \{ position: relative;[^}]*flex: 0 0 var\(--pad-b\); min-height: 0;/);
  // What stands at the foot of the pages stands over it, not behind it.
  for (const bar of [".readleft", ".fill-bar", ".fill-offer", ".draw-bar", ".recall-bar", ".jump-back"]) expect(labs.match(/:is\(([^)]*)\) \{ bottom: calc\(var\(--sp-3\) \+ var\(--pad-b\)\); \}/)?.[1]?.split(", ")).toContain(bar);
});

it("asks for a dark page or theme by names that are set: the wash on a passage kept in Study shows on a dark page too", () => {
  // The Reader sets `data-reading` on its box; Mini sets the class `dark` on the root, and no `data-theme`.
  expect(css).not.toContain('[data-theme=');
  expect(css).toMatch(/\.reader:is\(\[data-reading="dark"\][^)]*\) \.studyMark \{ mix-blend-mode: normal;/);
});

it("a panel, find bar or notice that is only fading away holds no room: the page has it back at once", () => {
  for (const file of ["styles.css", "labs/labs.css", "aloud/aloud.css", "cutout/cutout.css"]) {
    const css = readFileSync(join(import.meta.dirname, "../src", file), "utf8");
    const asks = [...css.matchAll(/:has\((?:> )?\.(?:side|findbar|notices)(?![-\w])[^{]*/g)].map((m) => m[0]);
    for (const ask of asks) expect(ask, file).toContain(":not(:where([data-exit]))");
  }
});
