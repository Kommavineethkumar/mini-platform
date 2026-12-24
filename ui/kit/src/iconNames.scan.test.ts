// An icon name the kit does not have draws the plain box. The types refuse one in the common components (IconOf); this also reads the rest: Terminal asked for `share`,
// Cookbook for `undo` and Focus for `calendar`, and all three showed a box. Every name written out in the shell, the kit and the apps
// must be one of icons.ts (tools/icons/names.json is where a name is added).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ICONS } from "./icons";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const sources = (dir: string, kind = /\.tsx$/): string[] => readdirSync(dir).flatMap((n) => {
  if (/^(?:node_modules|dist|test|e2e)$/.test(n)) return [];
  const p = join(dir, n);
  return statSync(p).isDirectory() ? sources(p, kind) : kind.test(n) && !/\.test\./.test(n) ? [p] : [];
});
const dirs = ["ui/kit/src", "ui/shell/src", ...readdirSync(join(root, "apps")).map((a) => `apps/${a}/src`)].map((d) => join(root, d));
const files = dirs.flatMap((d) => { try { return sources(d); } catch { return []; } });

describe("icon names", () => {
  it("are all in the kit", () => {
    let seen = 0;
    const lost = files.flatMap((f) => {
      const text = readFileSync(f, "utf8");
      return [...text.matchAll(/<Icon name="([\w-]+)"|<(?:IconButton|MenuItem|Button)(?: [\w-]+(?:="[^"]*")?)*? icon="([\w-]+)"/g)].flatMap((m) => {
        const name = m[1] ?? m[2] ?? "";
        seen++;
        return Object.hasOwn(ICONS, name) ? [] : [`${relative(root, f).split(sep).join("/")}:${text.slice(0, m.index).split("\n").length} ${name}`];
      });
    });
    expect(seen).toBeGreaterThan(2000);
    expect(lost).toEqual([]);
  });

  // Rows made of data ask for theirs with `icon: "cal"`. Builder is left out: its apps have symbols of their own (appGlyphs.ts).
  it("are all in the kit when a row of data names them", () => {
    let seen = 0;
    const lost = dirs.filter((d) => !d.includes(join("apps", "builder"))).flatMap((d) => { try { return sources(d, /\.tsx?$/); } catch { return []; } }).flatMap((f) => {
      const text = readFileSync(f, "utf8");
      return [...text.matchAll(/\bicon: "([\w-]+)"/g)].flatMap((m) => {
        seen++;
        return Object.hasOwn(ICONS, m[1]!) ? [] : [`${relative(root, f).split(sep).join("/")}:${text.slice(0, m.index).split("\n").length} ${m[1]}`];
      });
    });
    expect(seen).toBeGreaterThan(500);
    expect(lost).toEqual([]);
  });
});
