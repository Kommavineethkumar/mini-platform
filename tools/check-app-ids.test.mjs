// What scripts/check-app-ids.mjs counts: code, and nothing that only mentions an id.
import assert from "node:assert/strict";
import test from "node:test";
import { codeOf, isGenerated } from "../scripts/check-app-ids.mjs";

const ids = (path, text) => (codeOf(path, text).match(/dev\.mini\.[a-z]+/g) ?? []).map((x) => x.slice(9));

test("an id in code counts, one in a comment line does not", () => {
  assert.deepEqual(ids("a.ts", [
    "// says dev.mini.notes",
    "/** dev.mini.files */",
    "/*",
    " * dev.mini.vault",
    " */",
    'const a = "dev.mini.agent"; // like dev.mini.browser',
  ].join("\n")), ["agent", "browser"]);
});

test("a Rust test module does not count, and the code after it does", () => {
  assert.deepEqual(ids("a.rs", [
    'const A: &str = "dev.mini.agent";',
    "#[cfg(test)]",
    "#[allow(clippy::unwrap_used)]",
    "mod tests {",
    '    fn x() { assert!(is("dev.mini.notes")); }',
    "    mod inner {",
    '        const B: &str = "dev.mini.files";',
    "    }",
    "}",
    'const C: &str = "dev.mini.canvas";',
  ].join("\n")), ["agent", "canvas"]);
});

test("a single test item outside a module still counts", () => {
  assert.deepEqual(ids("a.rs", '#[cfg(test)]\nconst A: &str = "dev.mini.agent";'), ["agent"]);
});

test("only a file that names the tool that writes it is generated", () => {
  assert.equal(isGenerated("// Written by `node tools/app-icons/build.mjs` from the folders beside this file\n"), true);
  assert.equal(isGenerated("// Written by hand, see dev.mini.notes\n"), false);
});
