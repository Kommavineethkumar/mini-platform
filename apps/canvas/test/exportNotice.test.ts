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

  it("fades and lifts a little on its way out, with the kit's exit timing, transform and opacity only", () => {
    expect(css).toMatch(/@keyframes canvas-notice-out \{ from \{ opacity: 1; transform: translate\(-50%, 0\); \} to \{ opacity: 0; transform: translate\(-50%, -4px\); \} \}/);
    expect(css).toMatch(/\.canvas-app \.toast-wrap\[data-leaving\] \{ pointer-events: none; animation: canvas-notice-out var\(--dur-exit, 100ms\) var\(--ease-exit, ease-in\) both; \}/);
  });

  it("goes at once, out of sight, with less motion: both the system's setting and Mini's own", () => {
    expect(block("(prefers-reduced-motion: reduce)", ".toast-wrap[data-leaving]")).toMatch(/\.canvas-app \.toast-wrap\[data-leaving\] \{ animation: none; visibility: hidden; \}/);
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.canvas-app \.toast-wrap\[data-leaving\] \{ animation: none; visibility: hidden; \}/);
  });

  it("lets the overview come back as a notice leaves on a narrow board", () => {
    expect(block("(max-width: 760px)", ".canvas-overview")).toMatch(/\.canvas-app:has\(> \.toast-wrap:not\(\[data-leaving\]\)\) \.canvas-overview\[data-shown\] \{ opacity: 0; pointer-events: none; \}/);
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
    // One slot, filled in this order: a problem or paste status, then the note after a delete, then the note after an export.
    expect(view).toMatch(/const notice: [^=]*= toast \|\| mind\.pasteStatus\s*\? \{ key: "warn"[\s\S]*?: p\.deleted \? \{ key: "deleted"[\s\S]*?: exported \? \{ key: "exported", cls: "toast-wrap export-notice", node: <Toast icon="check" text=\{exported\.text\} onDismiss=\{dismissExported\} \/> \}\s*: null;/);
    expect(view.match(/class="toast-wrap/g) ?? []).toHaveLength(0);
    expect(view.match(/\{bottomNotice\.value && <div key=\{bottomNotice\.value\.key\} class=\{bottomNotice\.value\.cls\} \{\.\.\.leavingProps\(bottomNotice\.leaving\)\}>/g) ?? []).toHaveLength(1);
  });
  it("is what the Export menu reports to, not the shell's toast", () => {
    expect(view).toMatch(/<ExportMenu [^\n]*say=\{sayExport\}/);
  });
});
