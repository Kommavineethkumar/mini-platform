import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Overlays (menus, popovers, the palette, toasts) sit over live pages. Their surface must be one of the kit's
// materials, which keep text legible with or without a blur and turn opaque when transparency is reduced.
// The --ns-glass tint (82% / 78%) is decoration for in-page panels, not an overlay floor.
const SRC = fileURLToPath(new URL("..", import.meta.url));

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === "frames" || n === "node_modules" ? [] : cssFiles(p);
    return n.endsWith(".css") ? [p] : [];
  });
}

describe("shell overlay surfaces", () => {
  it("never paint an overlay with the translucent --ns-glass tint", () => {
    const offenders = cssFiles(SRC).flatMap((f) =>
      readFileSync(f, "utf8").split("\n").filter((l) => /background(-color)?\s*:\s*var\(--ns-glass[,)]/.test(l)).map((l) => `${f}: ${l.trim().slice(0, 80)}`),
    );
    expect(offenders).toEqual([]);
  });

  it("gives the layout picker and quick style popovers the regular material", () => {
    for (const f of ["layoutPicker.css", "quickStyle.css"]) {
      const css = readFileSync(join(SRC, "frame", f), "utf8");
      expect(css).toMatch(/background:\s*var\(--c-pop-c, var\(--mat-regular\)\)/);
      expect(css).toMatch(/backdrop-filter:\s*var\(--mat-regular-filter\)/);
    }
  });
});
