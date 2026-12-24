import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// One ellipsis: a word that trails off in the shell's own text ("Saving…", "Disconnect…") ends in the single character "…" (U+2026),
// never three full stops. The shell's source is parsed, so comments, spread syntax and code are never read: only string literals,
// template text and JSX text. Test files are skipped (they quote what they check).
//
// Only text where the dots follow a letter, digit or closing bracket is held to this. A format sample keeps its dots, because there
// they stand for the part a person types, not for a pause: "XXXX-XXXX-XXXX-...", "https://acme.mini.host/invite/...", "Bearer ...".
const here = dirname(fileURLToPath(import.meta.url));
const SOURCE = /\.tsx?$/;
const SKIP = /\.(test|spec|bench)\.tsx?$|\.d\.ts$/;
/** Every literal the test looks for has this somewhere in its file, so a file without it is not parsed. */
const MAYBE = /[\p{L}\p{N})\]]\.\.\./u;
const TRAILING_DOTS = /[\p{L}\p{N})\]]\.\.\.$/u;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = join(dir, d.name);
    if (d.isDirectory()) return d.name === "node_modules" ? [] : sources(p);
    return SOURCE.test(d.name) && !SKIP.test(d.name) ? [p] : [];
  });
}

/** Whether a literal node (a string, a part of a template, or JSX text) ends in three dots after a word. A cut-off value
 *  (`${text.slice(0, n)}...`) has no word of its own before the dots and is left to its owner. */
function trailsOff(node: ts.Node): boolean {
  if (!ts.isStringLiteral(node) && !ts.isJsxText(node) && !ts.isTemplateLiteralToken(node)) return false;
  return TRAILING_DOTS.test(node.text.trim());
}

/** `file:line text` for every literal in `code` that ends in three dots after a word. */
function threeDotLiterals(file: string, code: string): string[] {
  // Parsing every file of the shell takes seconds: one with no word before three dots has nothing to find.
  if (!/[\p{L}\p{N})\]]\.\.\./u.test(code)) return [];
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (trailsOff(node)) {
      const whole = ts.findAncestor(node, ts.isTemplateExpression) ?? node;
      const line = sf.getLineAndCharacterOfPosition(whole.getStart(sf)).line + 1;
      found.push(`${file}:${line} ${whole.getText(sf).trim()}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

describe("the ellipsis character", () => {
  // Parses every source file of the shell: about 4 s alone, over 20 s on a loaded machine.
  it("is what the shell's text uses for a word that trails off", () => {
    const hits = sources(here).flatMap((p) => {
      const code = readFileSync(p, "utf8");
      return MAYBE.test(code) ? threeDotLiterals(relative(here, p), code) : [];
    });
    expect(hits).toEqual([]);
  }, 60_000);

  it("reads literals and JSX text, not comments, spreads, format samples or cut-off values", () => {
    const code = [
      "// a comment that says \"Saving...\" is not text on screen",
      "const all = [...rows, ...more];",
      "const key = \"XXXX-XXXX-XXXX-...\";",
      "const url = \"https://acme.mini.host/invite/...\";",
      "const ok = \"Saving…\";",
      "const busy = \"Saving...\";",
      // Code samples with a placeholder are template literals, so the placeholder is plainly meant (noTemplateCurlyInString).
      `const tpl = \`Checking \${what} now...\`;`,
      `const cut = \`\${text.slice(0, 80)}...\`;`,
      "const el = <button>Disconnect...</button>;",
    ].join("\n");
    expect(threeDotLiterals("x.tsx", code)).toEqual(["x.tsx:6 \"Saving...\"", `x.tsx:7 \`Checking \${what} now...\``, "x.tsx:9 Disconnect..."]);
  });
});
