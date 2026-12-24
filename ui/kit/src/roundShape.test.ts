// --r-round is 50%: a circle on a square box, an oval on a wide one. A text field or a badge with words is wide, so its round
// shape is --r-pill. Read from every stylesheet in the shell, the kit and the apps.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const top = fileURLToPath(new URL("../../../", import.meta.url));
const sheets = (dir: string): string[] => readdirSync(join(top, dir), { withFileTypes: true }).flatMap((e) =>
  /^(node_modules|dist|vendor|target)$/.test(e.name) ? [] : e.isDirectory() ? sheets(join(dir, e.name)) : e.name.endsWith(".css") ? [join(dir, e.name)] : []);

it("no text field or badge is rounded as a circle, which draws it as an oval", () => {
  const files = ["ui/kit/src", "ui/shell/src", "apps"].flatMap(sheets);
  expect(files.length).toBeGreaterThan(20);
  const ovals = files.flatMap((file) => [...readFileSync(join(top, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selector = "", body = ""]) => /border-radius:\s*(var\(--r-round\)|50%)/.test(body) && /\.(inp|mini-badge)(:[\w-]+(\([^)]*\))?)*\s*(,|$)/.test(selector.trim()))
    .map(([, selector = ""]) => `${file}: ${selector.trim()}`));
  expect(ovals).toEqual([]);
});
