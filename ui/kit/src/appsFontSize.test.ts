// Apps size their text from the kit's --fs-* tokens, or as calc(Npx * var(--text-scale)) where a size is off the scale,
// so Settings > Text size reaches them. A bare px size in an app stylesheet ignores that setting. The allowlist holds the
// files still to convert and may only shrink: a file must never gain a fixed size, and a clean one must leave the list.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const apps = join(dirname(fileURLToPath(import.meta.url)), "../../../apps");

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (name === "node_modules" || name === "dist") return [];
    return statSync(p).isDirectory() ? cssFiles(p) : name.endsWith(".css") ? [p] : [];
  });
}

/** Not text to read at a chosen size, by the reason its line gives lint-style (`style-ok`): an emoji that stands as a picture, and a slide,
 *  which is laid out in its own pixels and then scaled whole to the screen. */
const NOT_TEXT = /\/\* style-ok: (an emoji\b|the slide's own pixels)/;

/** Declarations of font-size or the font shorthand that carry a bare px size, outside calc(... var(--text-scale)). */
function fixedSizes(css: string): string[] {
  const src = css.split("\n").filter((line) => !NOT_TEXT.test(line)).join("\n").replace(/\/\*[\s\S]*?\*\//g, "");
  const out: string[] = [];
  for (const m of src.matchAll(/(?<![-\w])(font(?:-size)?)\s*:\s*([^;{}]+)/g)) {
    const bare = m[2].replace(/calc\((?:[^()]|\([^()]*\))*var\(--text-scale\)\)/g, "");
    if (/(^|[\s,/(])\d+(\.\d+)?px/.test(bare)) out.push(`${m[1]}: ${m[2].trim()}`);
  }
  return out;
}

/** Fixed sizes still allowed per app stylesheet (path under apps/). Lower a number as a file is converted; never raise one. */
const STILL_FIXED: Record<string, number> = {
  "agent/src/ui/agent.css": 2,
  "remote/src/styles.css": 2,
};

const files = readdirSync(apps)
  .filter((n) => statSync(join(apps, n)).isDirectory())
  .flatMap((n) => {
    try {
      return cssFiles(join(apps, n, "src"));
    } catch {
      return [];
    }
  });

describe("app text sizes", () => {
  for (const file of files) {
    const rel = file.slice(apps.length + 1);
    it(`${rel} keeps no more fixed type sizes than its allowance`, () => {
      expect(fixedSizes(readFileSync(file, "utf8")).length, rel).toBeLessThanOrEqual(STILL_FIXED[rel] ?? 0);
    });
  }

  it("lists only files that still have fixed sizes", () => {
    for (const rel of Object.keys(STILL_FIXED)) {
      expect(fixedSizes(readFileSync(join(apps, rel), "utf8")).length, `${rel} is clean: remove it from the list`).toBeGreaterThan(0);
    }
  });
});
