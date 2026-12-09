// A plain notice must not swallow clicks meant for the app under it (the Agent's message box toolbar sits exactly where
// the shell's toasts show). The test DOM does no hit-testing, so this reads the rules the browser applies; the click
// itself is driven in a running Mini by tools/e2e/labs-app-agent.e2e.mjs (the Shades check clicks under a live toast).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..");
const shell = readFileSync(join(SRC, "styles.css"), "utf8");
const kitCss = readFileSync(join(SRC, "..", "..", "kit", "src", "tokens.css"), "utf8");
const kitToasts = readFileSync(join(SRC, "..", "..", "kit", "src", "toasts.tsx"), "utf8");

/** The declarations of the first rule whose selector is exactly `selector`. */
function rule(css: string, selector: string): string | undefined {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? undefined : css.slice(at + selector.length + 2, css.indexOf("}", at)).trim();
}
/** [ids, classes and pseudo-classes, elements] of a selector, enough to compare the two rules here. */
function weight(selector: string): [number, number, number] {
  const bare = selector.replace(/:not\(([^)]*)\)/g, " $1 ");
  return [(bare.match(/#[\w-]+/g) ?? []).length, (bare.match(/\.[\w-]+/g) ?? []).length, (bare.match(/(^|[\s>])[a-z]+/g) ?? []).length];
}
const heavier = (a: string, b: string) => {
  const [x, y] = [weight(a), weight(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
};

const BODY = ".toasts .mini-toasts > .mini-toast:not(.acts)";
const BUTTONS = ".toasts .mini-toasts > .mini-toast:not(.acts):not(.hidden) > button";
const KIT_TOAST = ".mini-toasts > .mini-toast";

describe("the shell's plain notices let the pointer through to the app under them", () => {
  it("the body of a notice without actions takes no pointer events", () => {
    expect(rule(shell, BODY)).toBe("pointer-events: none;");
  });

  it("its Dismiss button still does, unless the toast is folded away", () => {
    expect(rule(shell, BUTTONS)).toBe("pointer-events: auto;");
  });

  it("wins over the kit's rule that makes every toast take the pointer", () => {
    expect(rule(kitCss, KIT_TOAST)).toContain("pointer-events: auto");
    expect(heavier(BODY, KIT_TOAST)).toBe(true);
  });

  it("a toast with actions keeps its whole surface: the kit marks it `acts`, and the shell's toasts sit inside `.toasts`", () => {
    expect(kitToasts).toContain('${t.actions?.length ? " acts" : ""}');
    expect(readFileSync(join(SRC, "frame", "Overlays.tsx"), "utf8")).toMatch(/<div ref=\{ref\} class="toasts">\s*<ToastStack/);
  });
});
