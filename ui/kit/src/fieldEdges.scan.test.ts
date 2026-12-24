// A box to type in has an edge a person can see: 3:1 against the page (WCAG 1.4.11, developer/ui-guidelines.md "Contrast"). The kit's
// own field draws it with --field-ring. A bigger box built around a bare text area (the Agent's composer, Browser's start search) has
// to ask for it: on the card shadow alone these measured 1.1 to 1.4:1.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const BOXES: Record<string, string[]> = {
  "apps/agent/src/ui/agent.css": [".composer", ".composer.hero", ".ag-art-thread .composer:not(.hero)", ":root[data-plane] .ag-panel .composer"],
  "apps/agent/src/ui/look.css": [".ag-hero.ag-plain .composer.hero"],
  "apps/agent/src/ui/panel.css": [".ag-panel .composer:not(.hero):not(:focus-within):not(.drag)"],
  "apps/browser/src/ui/styles.css": [".start-search", ".start-search:hover"],
  "apps/builder/src/styles.css": [".bd-start-box", ".bd-thread-composer"],
  "apps/dashboard/src/styles.css": [".composer", ".cap-tile .cap-in"],
  "apps/moldable/src/styles.css": [".mo-editor"],
  "apps/terminal/src/styles.css": [".term .chatview .chat-field"],
  "apps/voice/src/ui/writeDown.css": [".voice .wd"],
  "ui/kit/src/widgets.css": [".wv-add"],
};
/** Every rule written for exactly this selector, joined. */
function rules(css: string, selector: string): string {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1]!.trim() === selector).map((m) => m[2]).join(";");
}

describe("a box to type in has a visible edge", () => {
  for (const [file, selectors] of Object.entries(BOXES)) {
    const css = readFileSync(join(root, file), "utf8");
    for (const selector of selectors) {
      it(`${file}: ${selector}`, () => {
        expect(rules(css, selector)).toMatch(/(?:box-shadow|border):[^;]*var\(--field-(?:ring|line)\)/);
      });
    }
  }
  it("so has a switch that is off: its track is almost the page's own grey", () => {
    expect(rules(readFileSync(join(root, "ui/kit/src/tokens.css"), "utf8"), ".mini-switch:where(:not([aria-checked=\"true\"]))")).toMatch(/box-shadow:[^;]*var\(--ctl-line\)/);
  });
  it("and a focused one is never marked by a hairline", () => {
    for (const file of Object.keys(BOXES)) {
      for (const m of readFileSync(join(root, file), "utf8").matchAll(/([^{}]*(?:composer|start-search)[^{}]*:focus-within[^{}]*)\{([^}]*)\}/g)) expect(m[2], m[1]!.trim()).not.toMatch(/var\(--hair/);
    }
  });
});
