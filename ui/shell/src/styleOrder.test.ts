// The page's one stylesheet follows the order in which main.tsx reaches the files, `import()` included (that is how esbuild puts
// it together). The frame's sheets settle ties with styles.css by coming after it: when a state file reached the window's code
// first, the picked row of the launcher was white on light grey.
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const src = dirname(fileURLToPath(import.meta.url));
const IMPORT = /^[ \t]*(?:import|export)\s+(?!type\b)(?:[^"';]*?\sfrom\s+)?["'](\.[^"']+)["']|(?<!typeof\s)\bimport\(\s*["'](\.[^"']+)["']\s*\)/gm;
const file = (from: string, to: string) => ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map((end) => resolve(dirname(from), to) + end).find((p) => existsSync(p) && statSync(p).isFile());

function sheets(entry: string): string[] {
  const seen = new Set<string>(), out: string[] = [];
  const visit = (path: string) => {
    if (seen.has(path)) return;
    seen.add(path);
    if (path.endsWith(".css")) { out.push(relative(src, path).replaceAll("\\", "/")); return; }
    if (!/\.tsx?$/.test(path)) return;
    for (const m of readFileSync(path, "utf8").matchAll(IMPORT)) { const next = file(path, m[1] ?? m[2] ?? ""); if (next) visit(next); }
  };
  visit(entry);
  return out;
}

it("puts the frame's sheets after styles.css", () => {
  const order = sheets(join(src, "main.tsx")), base = order.indexOf("styles.css");
  expect(base).toBeGreaterThan(-1);
  for (const later of ["sidebar.css", "motion.css", "frame/linux.css", "frame/native.css", "frame/liquid.css", "frame/launcher.css", "frame/sidebar/lanes.css"]) expect(order.indexOf(later), later).toBeGreaterThan(base);
});
