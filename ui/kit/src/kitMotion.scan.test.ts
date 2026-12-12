import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { type CssFile, missingReduced, movingSelectors, readCssTree } from "./kitMotion.scan";

// The scan guards every kit and shell stylesheet, so it needs its own tests: a scan that silently misses a shape
// either hides a gap or (worse for the shell allowlist) invents one. Inputs here are small in-memory sheets.
const css = (f: string, text: string): CssFile => ({ f, text });
const MOVE = "transition: transform var(--dur-base);";
const own = (sel: string, body = "transition: none;") => `:root[data-motion="reduced"] ${sel} { ${body} }`;
const sys = (sel: string, body = "transition: none;") => `@media (prefers-reduced-motion: reduce) { :root:not([data-motion="full"]) ${sel} { ${body} } }`;
const both = (sel: string) => `${own(sel)}\n${sys(sel)}`;

describe("movingSelectors", () => {
  it("reports a rule whose transition moves something, one entry per comma-listed selector", () => {
    expect(movingSelectors([css("a.css", `.a, .b { ${MOVE} }`)])).toEqual([{ f: "a.css", sel: ".a" }, { f: "a.css", sel: ".b" }]);
  });
  it("ignores colour-only transitions, reduced rules themselves and at-rule headers", () => {
    const text = `.c { transition: background-color var(--dur-base); } ${own(".d")} @media (min-width: 1px) { .e { color: red; } }`;
    expect(movingSelectors([css("a.css", text)])).toEqual([]);
  });
  it("reads transition-property too", () => {
    expect(movingSelectors([css("a.css", ".a { transition-property: opacity, translate; }")]).map((m) => m.sel)).toEqual([".a"]);
  });
});

describe("readCssTree", () => {
  const root = mkdtempSync(join(tmpdir(), "kit-motion-scan-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "parts"));
  mkdirSync(join(root, "node_modules"));
  writeFileSync(join(root, "top.css"), `.live { ${MOVE} }\n/* .dead { ${MOVE} } */`);
  writeFileSync(join(root, "parts", "x.css"), `.part { ${MOVE} }`);
  writeFileSync(join(root, "node_modules", "skip.css"), `.skipped { ${MOVE} }`);

  it("strips comments, so a commented-out transition is not a moving rule", () => {
    expect(movingSelectors(readCssTree(root)).map((m) => m.sel)).not.toContain(".dead");
    expect(movingSelectors(readCssTree(root)).map((m) => m.sel)).toContain(".live");
  });
  it("recurses into folders (relative paths), and skips node_modules", () => {
    expect(readCssTree(root).map((x) => x.f)).toEqual(["parts/x.css", "top.css"]);
  });
  it("a moving rule under parts/ with no reduced form is reported, for both forms", () => {
    const files = readCssTree(root);
    expect(missingReduced(files, "own")).toContain("parts/x.css: .part");
    expect(missingReduced(files, "system")).toContain("parts/x.css: .part");
  });
});

describe("missingReduced", () => {
  it("reports a moving rule with no reduced form, for each form", () => {
    const files = [css("a.css", `.a { ${MOVE} }`)];
    expect(missingReduced(files, "own")).toEqual(["a.css: .a"]);
    expect(missingReduced(files, "system")).toEqual(["a.css: .a"]);
  });
  it("reports the form that is missing, not the one that is there", () => {
    expect(missingReduced([css("a.css", `.a { ${MOVE} } ${own(".a")}`)], "own")).toEqual([]);
    expect(missingReduced([css("a.css", `.a { ${MOVE} } ${own(".a")}`)], "system")).toEqual(["a.css: .a"]);
    expect(missingReduced([css("a.css", `.a { ${MOVE} } ${sys(".a")}`)], "own")).toEqual(["a.css: .a"]);
    expect(missingReduced([css("a.css", `.a { ${MOVE} } ${sys(".a")}`)], "system")).toEqual([]);
  });
  it("does not report a moving rule that has Mini's form and the system form", () => {
    const files = [css("a.css", `.a { ${MOVE} } ${both(".a")}`)];
    expect(missingReduced(files, "own")).toEqual([]);
    expect(missingReduced(files, "system")).toEqual([]);
  });
  it("a reduced rule that does not touch transition does not count", () => {
    expect(missingReduced([css("a.css", `.a { ${MOVE} } ${own(".a", "color: red;")}`)], "own")).toEqual(["a.css: .a"]);
  });
  it("a reduced form for another selector does not cover this one", () => {
    expect(missingReduced([css("a.css", `.a { ${MOVE} } ${both(".b")}`)], "own")).toEqual(["a.css: .a"]);
  });

  describe(":is() and comma lists", () => {
    it("expands a moving :is() and matches each alternative; one uncovered alternative is reported", () => {
      const files = [css("a.css", `:is(.a, .b) .c { ${MOVE} } ${both(".a .c")}`)];
      expect(missingReduced(files, "own")).toEqual(["a.css: :is(.a, .b) .c"]);
      const all = [css("a.css", `:is(.a, .b) .c { ${MOVE} } ${both(".a .c")} ${both(".b .c")}`)];
      expect(missingReduced(all, "own")).toEqual([]);
      expect(missingReduced(all, "system")).toEqual([]);
    });
    it("a comma list of moving selectors is matched one by one", () => {
      const files = [css("a.css", `.a, .b { ${MOVE} } ${both(".a")}`)];
      expect(missingReduced(files, "own")).toEqual(["a.css: .b"]);
    });
    it("expands :is() and comma lists on the reduced side too", () => {
      const files = [css("a.css", `.a, .b, .c .d { ${MOVE} } ${own(":is(.a, .b)").replace(" {", `, :root[data-motion="reduced"] .c :is(.d, .e) {`)} ${sys(":is(.a, .b)")}`)];
      expect(missingReduced(files, "own")).toEqual([]);
      expect(missingReduced(files, "system")).toEqual(["a.css: .c .d"]);
    });
  });

  describe("frame-scoped reduced forms", () => {
    const dial = ':root[data-frame="dial"]';
    it("covers its moving rule: attributes before the motion attribute, :is() on the reduced side (dial.css shape)", () => {
      const text = `${dial} .dl-card { ${MOVE} } ${dial} .dl-hub { ${MOVE} }
        ${dial}[data-motion="reduced"] :is(.dl-card, .dl-hub) { transition: none; }
        @media (prefers-reduced-motion: reduce) { ${dial}:not([data-motion="full"]) :is(.dl-card, .dl-hub) { transition: none; } }`;
      expect(missingReduced([css("dial.css", text)], "own")).toEqual([]);
      expect(missingReduced([css("dial.css", text)], "system")).toEqual([]);
    });
    it("covers its moving rule: attributes after the motion attribute", () => {
      const text = `:root[data-pack-working] .p { ${MOVE} }
        :root[data-motion="reduced"][data-pack-working] .p { transition: none; }
        @media (prefers-reduced-motion: reduce) { :root:not([data-motion="full"])[data-pack-working] .p { transition: none; } }`;
      expect(missingReduced([css("s.css", text)], "own")).toEqual([]);
      expect(missingReduced([css("s.css", text)], "system")).toEqual([]);
    });
    it("covers its moving rule: html:root prefix, and several extra attributes in any order", () => {
      const text = `:root[data-frame="tint"][data-tint-side="hidden"] .side { ${MOVE} }
        html:root[data-tint-side="hidden"][data-motion="reduced"][data-frame="tint"] .side { transition: none; }
        @media (prefers-reduced-motion: reduce) { :root[data-tint-side="hidden"]:not([data-motion="full"])[data-frame="tint"] .side { transition: none; } }`;
      expect(missingReduced([css("t.css", text)], "own")).toEqual([]);
      expect(missingReduced([css("t.css", text)], "system")).toEqual([]);
    });
    it("covers a moving rule scoped to a narrower set of attributes than its own (the frame's reduced form is the broader one)", () => {
      const text = `${dial}[data-open] .x { ${MOVE} } ${dial}[data-motion="reduced"] .x { transition: none; }`;
      expect(missingReduced([css("d.css", text)], "own")).toEqual([]);
    });
    it("does not cover an unscoped moving rule, in the same file or another", () => {
      const reduced = `${dial}[data-motion="reduced"] .x { transition: none; } @media (prefers-reduced-motion: reduce) { ${dial}:not([data-motion="full"]) .x { transition: none; } }`;
      const files = [css("dial.css", reduced), css("other.css", `.x { ${MOVE} }`)];
      expect(missingReduced(files, "own")).toEqual(["other.css: .x"]);
      expect(missingReduced(files, "system")).toEqual(["other.css: .x"]);
    });
    it("does not cover a moving rule scoped to another frame", () => {
      const files = [css("a.css", `:root[data-frame="leaf"] .x { ${MOVE} } ${dial}[data-motion="reduced"] .x { transition: none; }`)];
      expect(missingReduced(files, "own")).toEqual(['a.css: :root[data-frame="leaf"] .x']);
    });
    it("a scoped moving rule still needs the form in both shapes (own present, system absent)", () => {
      const files = [css("a.css", `${dial} .x { ${MOVE} } ${dial}[data-motion="reduced"] .x { transition: none; }`)];
      expect(missingReduced(files, "own")).toEqual([]);
      expect(missingReduced(files, "system")).toEqual(['a.css: :root[data-frame="dial"] .x']);
    });
    it("an unscoped reduced form covers a frame-scoped moving rule with the same remainder (the reduced form is the broader one)", () => {
      const files = [css("a.css", `${dial} .x { ${MOVE} } ${both(".x")}`)];
      expect(missingReduced(files, "own")).toEqual([]);
      expect(missingReduced(files, "system")).toEqual([]);
    });
    it("a motion attribute of the wrong kind is not a reduced form", () => {
      const files = [css("a.css", `.x { ${MOVE} } :root:not([data-motion="reduced"]) .x { transition: none; }`)];
      expect(missingReduced(files, "own")).toEqual(["a.css: .x"]);
      expect(missingReduced(files, "system")).toEqual(["a.css: .x"]);
    });
  });
});
