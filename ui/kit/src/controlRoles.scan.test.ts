// A button that is given another role stops being a button to a screen reader: with role="listitem" it is read as text and is not
// among the things to press. A list of buttons is a list whose items hold the buttons.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
/** Roles that can still be pressed. */
const PRESSED = new Set(["button", "checkbox", "combobox", "gridcell", "link", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "radio", "switch", "tab", "treeitem"]);

function* sources(dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "dist") continue;
    const path = join(dir, e.name);
    if (e.isDirectory()) yield* sources(path);
    else if (e.name.endsWith(".tsx") && !e.name.includes(".test.")) yield path;
  }
}

it("no button is given a role that cannot be pressed", () => {
  const apps = readdirSync(join(root, "apps"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(root, "apps", d.name, "src"));
  const found: string[] = [];
  for (const dir of [...apps, join(root, "ui/shell/src"), join(root, "ui/kit/src")]) {
    let files: string[];
    try { files = [...sources(dir)]; } catch { continue; }
    for (const file of files) {
      for (const m of readFileSync(file, "utf8").matchAll(/<button\s[^>]*?\brole="([a-z]+)"/g)) if (!PRESSED.has(m[1] ?? "")) found.push(`${relative(root, file)}: role="${m[1]}"`);
    }
  }
  expect(found).toEqual([]);
});
