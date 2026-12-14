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

/** Declarations of font-size or the font shorthand that carry a bare px size, outside calc(... var(--text-scale)). */
function fixedSizes(css: string): string[] {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: string[] = [];
  for (const m of src.matchAll(/(?<![-\w])(font(?:-size)?)\s*:\s*([^;{}]+)/g)) {
    const bare = m[2].replace(/calc\([^)]*var\(--text-scale\)\)/g, "");
    if (/(^|[\s,/(])\d+(\.\d+)?px/.test(bare)) out.push(`${m[1]}: ${m[2].trim()}`);
  }
  return out;
}

/** Fixed sizes still allowed per app stylesheet (path under apps/). Lower a number as a file is converted; never raise one. */
const STILL_FIXED: Record<string, number> = {
  "agent/src/ui/agent.css": 52,
  "agent/src/ui/bots/bot-studio.css": 1,
  "browser/src/ui/styles.css": 11,
  "browser-chromium/src/runtime.css": 2,
  "builder/src/studio.css": 2,
  "builder/src/styles.css": 1,
  "capital/src/styles.css": 11,
  "checkin/src/styles.css": 2,
  "creative/src/styles.css": 2,
  "dashboard/src/styles.css": 38,
  "editor/src/styles.css": 13,
  "files/src/styles.css": 13,
  "island/src/styles.css": 24,
  "moldable/src/styles.css": 5,
  "notes/src/shelf/shelf.css": 1,
  "portal/src/portal.css": 3,
  "reader/src/styles.css": 21,
  "recipes/src/ui/styles.css": 12,
  "remote/src/styles.css": 4,
  "sysmon/src/styles.css": 2,
  "terminal/src/styles.css": 21,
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
