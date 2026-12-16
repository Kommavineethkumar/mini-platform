// The notice after an export ("Saved as canvas-board.png"): it sits in the board's one notice slot at the bottom, arrives
// without motion when less motion is asked for (the system setting and Mini's own html[data-motion="reduced"]), keeps an
// edge in forced colours, and its Dismiss button is a 44 px target under a finger.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(join(__dirname, "..", "src", file), "utf8");
const css = read("styles.css").replace(/\/\*[\s\S]*?\*\//g, "");

/** The body of the first `@media <query> {…}` block that holds `needle`, braces matched. */
function block(query: string, needle: string): string {
  let from = 0;
  for (;;) {
    const at = css.indexOf(`@media ${query} {`, from);
    if (at < 0) return "";
    let depth = 0, i = css.indexOf("{", at);
    const start = i + 1;
    for (; i < css.length; i++) {
      if (css[i] === "{") depth++;
      else if (css[i] === "}" && --depth === 0) break;
    }
    const body = css.slice(start, i);
    if (body.includes(needle)) return body;
    from = i;
  }
}

describe("the export notice's styles", () => {
  it("has no motion under the system's reduced-motion setting", () => {
    const reduced = block("(prefers-reduced-motion: reduce)", ".toast-wrap");
    expect(reduced).toMatch(/\.canvas-app \.hint, \.canvas-app \.toast-wrap,[^{]*\{ animation: none; \}/);
    expect(reduced).toMatch(/\.canvas-app \.toast-wrap \.mini-toast \{ animation: none; transition: none; \}/);
  });

  it("has no motion under Mini's own reduced motion", () => {
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.canvas-app \.toast-wrap, :root\[data-motion="reduced"\] \.canvas-app \.toast-wrap \.mini-toast \{ animation: none; transition: none; \}/);
  });

  it("keeps an edge in forced colours", () => {
    expect(block("(forced-colors: active)", ".toast-wrap")).toMatch(/\.canvas-app \.toast-wrap \.mini-toast \{ border: 1px solid CanvasText; \}/);
  });

  it("gives Dismiss a 44 px target under a finger", () => {
    expect(block("(pointer: coarse)", ".toast-wrap")).toMatch(/:is\(\.canvas-present-bar, \.toast-wrap\) :is\(\.btn, \.ib\) \{ min-width: var\(--hit\); min-height: var\(--hit\); \}/);
  });
});

describe("the export notice on the board", () => {
  const view = read("BoardView.tsx");
  it("waits behind a problem, a paste status and the note after a delete: one notice at a time", () => {
    expect(view).toContain('{!toast && !mind.pasteStatus && !p.deleted && exported && <div class="toast-wrap export-notice"><Toast icon="check" text={exported.text} onDismiss={dismissExported} /></div>}');
  });
  it("is what the Export menu reports to, not the shell's toast", () => {
    expect(view).toMatch(/<ExportMenu [^\n]*say=\{sayExport\}/);
  });
});
