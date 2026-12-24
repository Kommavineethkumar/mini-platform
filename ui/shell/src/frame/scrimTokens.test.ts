// The shell's covering scrims take their colour and their layer from the kit's tokens (--scrim-picker, --scrim-modal, the
// --z-* scale), not from numbers of their own. It reads the stylesheets, so a scrim that goes back to a bare colour or a
// bare z-index fails here with the rule to follow.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..");
const KIT = join(SRC, "..", "..", "kit", "src", "tokens.css");
const css = (rel: string) => readFileSync(join(SRC, rel), "utf8");
/** The declaration block of the one rule that starts with `selector {`. */
function rule(sheet: string, selector: string): string {
  const at = sheet.split("\n").find((l) => l.startsWith(`${selector} {`));
  if (!at) throw new Error(`no rule for ${selector}`);
  return at;
}

const SCRIMS: [file: string, selector: string, colour: string, layer: string][] = [
  ["styles.css", ".pal-scrim", "--scrim-picker", "--z-picker-scrim"],
  ["frame/launcher.css", ".lc-scrim", "--scrim-picker", "--z-picker-scrim"],
  ["sidebar.css", ".sb-scrim", "--scrim-modal", "--z-sheet-scrim"],
  ["frame/tabletRooms.css", ".tr-scrim", "--scrim-dark", "--z-sheet-scrim"],
  ["frame/shareLayout.css", ".sl-modal", "--scrim-modal", "--z-modal-scrim"],
  ["styles.css", ".lightbox", "--scrim-lightbox", "--z-lightbox"],
];

describe("overlay scrims use the kit's tokens", () => {
  it.each(SCRIMS)("%s %s", (file, selector, colour, layer) => {
    const r = rule(css(file), selector);
    expect(r, `${selector} takes its colour from ${colour}`).toContain(`background: var(${colour})`);
    expect(r, `${selector} takes its layer from ${layer}`).toContain(`z-index: var(${layer})`);
    expect(r).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|color-mix/i);
  });

  it("the panes dimmed under the palette bar take the palette scrim's shade", () => {
    expect(rule(css("frame/palette/bar.css"), ".pal-dim")).toContain("background: var(--scrim-picker)");
  });

  it("the palette's skin does not re-tint its scrim", () => {
    expect(css("frame/native.css")).not.toMatch(/\.pal-scrim \{[^}]*background/);
  });

  it("the kit's dialog scrim and the toast stack behind it use the named layers", () => {
    const tokens = readFileSync(KIT, "utf8");
    expect(rule(tokens, ".mini-scrim")).toContain("z-index: var(--z-dialog-scrim)");
    expect(tokens).toContain(":root .mini-toasts[data-behind=\"dialog\"] { z-index: var(--z-dialog-scrim); }");
    expect(tokens).toContain(".mini-toasts { z-index: var(--z-picker-scrim); }");
  });

  it("the kit defines both scrim colours for light and dark, and the layers once", () => {
    const tokens = readFileSync(KIT, "utf8");
    for (const name of ["--scrim-picker", "--scrim-modal", "--scrim-lightbox"]) expect(tokens.split(`${name}:`).length - 1, name).toBe(2);
    for (const name of ["--z-dialog-scrim", "--z-sheet-scrim", "--z-picker-scrim", "--z-lightbox", "--z-modal-scrim"]) expect(tokens.split(`${name}:`).length - 1, name).toBe(1);
  });

  it("the layers are ordered: dialog, sheet, picker, lightbox, modal", () => {
    const tokens = readFileSync(KIT, "utf8");
    const z = (n: string) => Number(new RegExp(`${n}:\\s*(\\d+)`).exec(tokens)?.[1]);
    expect([z("--z-dialog-scrim"), z("--z-sheet-scrim"), z("--z-picker-scrim"), z("--z-lightbox"), z("--z-modal-scrim")]).toEqual([40, 44, 60, 3000, 10050]);
  });
});
