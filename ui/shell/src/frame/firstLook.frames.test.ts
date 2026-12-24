// First look under Mini's themes (firstLook.css): every built-in frame gives the note its own voice, the card's insides derive from
// whatever paints the card (so a pack's `note` rule stays one piece), and a frame never outranks a pack's rule for the card. It reads
// the stylesheet's text, as the other css audits do.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PACK_FRAMES } from "../state/frameOptions";
import { PACK_PARTS } from "../state/packStyle";

const CSS = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "firstLook.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, " ");
/** The declarations of the first rule whose selector is exactly `sel`. */
const rule = (sel: string): string => {
  const at = CSS.search(new RegExp(`(^|[}\\s])${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{`));
  if (at < 0) throw new Error(`no rule for ${sel}`);
  const open = CSS.indexOf("{", at);
  return CSS.slice(open + 1, CSS.indexOf("}", open));
};

describe("each frame's voice", () => {
  it("has a rule for every built-in frame but classic, which keeps the accent card", () => {
    for (const frame of PACK_FRAMES) {
      if (frame === "classic") continue;
      expect(CSS, `firstLook.css has no rule for the ${frame} frame`).toMatch(new RegExp(`\\[data-frame="${frame}"\\][^{]*\\{`));
    }
    expect(CSS).not.toContain('[data-frame="classic"]');
  });

  it("names the card as :where(.flk) under a frame, so a pack's `note` rule (one class more) always wins", () => {
    const selectors = [...CSS.matchAll(/([^{}]+)\{/g)].map((m) => m[1]!.trim()).filter((s) => s.includes("data-frame="));
    for (const s of selectors) {
      for (const one of s.split(/,(?![^(]*\))/)) expect(one, one).not.toMatch(/\]\)?\s+\.flk(?![-\w])(?!::)/);
    }
  });
});

describe("one piece whatever paints it", () => {
  it("publishes the card, its badge and its button as pack parts", () => {
    expect(PACK_PARTS.note).toBe(".flk");
    expect(PACK_PARTS["note-badge"]).toBe(".flk .flk-badge");
    expect(PACK_PARTS["note-button"]).toBe(".flk .flk-btn");
  });

  it("takes the arrow's colour from the card, the badge's tint and the focus ring from the card's text", () => {
    expect(rule(".flk-arrow")).toMatch(/background:\s*inherit/);
    expect(rule(".flk-badge")).toMatch(/color-mix\(in srgb, currentColor 22%, transparent\)/);
    expect(rule(".flk-act:has(> .flk-btn:focus-visible)")).toMatch(/outline:\s*2px solid currentColor/);
  });

  it("keeps Mini's own look without a frame: the accent card, its ink, and the button the other way round", () => {
    expect(rule(".flk")).toMatch(/background:\s*var\(--accent-fill\);\s*color:\s*var\(--on-accent\)/);
    expect(rule(".flk-btn")).toMatch(/background:\s*var\(--on-accent\);\s*color:\s*var\(--accent-fill\)/);
  });

  it("keeps the text at full strength on the accent, and the button a real target with hover and press", () => {
    for (const sel of [".flk-app", ".flk-body", ".flk-count"]) expect(rule(sel), sel).not.toMatch(/opacity/);
    expect(rule(".flk-btn")).toMatch(/min-height:\s*var\(--hit-sm\)/);
    expect(CSS).toMatch(/\.flk-btn:hover\s*\{[^}]*filter/);
    expect(CSS).toMatch(/\.flk-btn:active\s*\{[^}]*scale\(var\(--press-scale\)\)/);
  });

  it("turns Island's glass solid under its glass switch, Reduce transparency and Increase contrast, in Mini's and the system's form", () => {
    expect(CSS).toContain(':root[data-frame="island"]:is([data-fo-glass="false"], [data-transparency="reduced"], [data-contrast="more"]) :where(.flk)');
    expect(CSS).toMatch(/@media \(prefers-reduced-transparency: reduce\)\s*\{\s*:root\[data-frame="island"\] :where\(\.flk\):where\(:not\(:root\[data-transparency="full"\] \*\)\)\s*\{[^}]*backdrop-filter: none/);
    expect(CSS).toMatch(/@media \(prefers-contrast: more\)\s*\{\s*:root\[data-frame="island"\] :where\(\.flk\)\s*\{[^}]*backdrop-filter: none/);
  });

  it("keeps reduced motion and forced colours", () => {
    expect(CSS).toMatch(/@media \(prefers-reduced-motion: reduce\)[^}]*\.flk::before[^}]*animation: none/);
    expect(CSS).toMatch(/:root\[data-motion="reduced"\] \.flk, :root\[data-motion="reduced"\] \.flk::before \{ animation: none; \}/);
    expect(CSS).toMatch(/@media \(forced-colors: active\)[\s\S]*CanvasText/);
  });
});
