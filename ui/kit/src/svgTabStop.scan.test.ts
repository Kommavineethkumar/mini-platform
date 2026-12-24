// A drawing takes the Tab key only when the attribute is written `tabindex`. Preact sets an SVG element's attributes by name, and those names keep their case:
// `tabIndex` lands as an attribute the browser does not know, so the element can never take focus. System Monitor's charts and the
// Browser's picture marks were out of the keyboard's reach that way. The tests' DOM reads either spelling, so this reads the source.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const sources = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  if (/^(?:node_modules|dist|test|e2e)$/.test(n)) return [];
  const p = join(dir, n);
  return statSync(p).isDirectory() ? sources(p) : /\.tsx$/.test(n) && !/\.test\./.test(n) ? [p] : [];
});
const dirs = ["ui/kit/src", "ui/shell/src", ...readdirSync(join(root, "apps")).map((a) => `apps/${a}/src`)].map((d) => join(root, d));
const files = dirs.flatMap((d) => { try { return sources(d); } catch { return []; } });
// An opening tag, with the arrows and comparisons that braces may hold.
const TAG = /<(?:svg|g|rect|path|circle|ellipse|line|polyline|polygon|text|tspan|foreignObject)(?=\s)(?:[^{}>]|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*>/g;

it("a drawing that takes the Tab key says tabindex, in lower case", () => {
  let seen = 0;
  const lost = files.flatMap((f) => {
    const text = readFileSync(f, "utf8");
    if (!text.includes("<svg") && !text.includes("<g")) return [];
    return [...text.matchAll(TAG)].flatMap((m) => {
      seen++;
      return m[0].includes("tabIndex=") ? [`${relative(root, f).split(sep).join("/")}:${text.slice(0, m.index).split("\n").length}`] : [];
    });
  });
  expect(seen).toBeGreaterThan(300);
  expect(lost).toEqual([]);
});
