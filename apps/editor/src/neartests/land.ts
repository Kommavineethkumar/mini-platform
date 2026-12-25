// Where to put the person once the other file is known: at the test for the function the cursor is in, or at the function a test is
// for. Told by the names, then by what the test's own lines call. Null when that can't be told: the file then opens as it was left.
import { type Def, familyOf } from "../names/model";
import { defsIn } from "../names/scan";
import { goTests, jsTests, pythonTests, rustTests, type TestAt } from "../scripts/testsIn";
import { flat, langOfFile } from "./byName";

const WORDS = ["test", "it", "describe", "suite", "specify", "context"];
export function testsIn(path: string, text: string): TestAt[] {
  switch (langOfFile(path)) {
    case "js": return jsTests(text, WORDS);
    case "py": return pythonTests(text, (name, bases) => name.startsWith("Test") || /TestCase\b/.test(bases));
    case "go": return goTests(text);
    case "rs": return rustTests(text);
    default: return [];
  }
}
const lineAt = (text: string, pos: number): number => { let n = 1; for (let i = text.indexOf("\n"); i >= 0 && i < pos; i = text.indexOf("\n", i + 1)) n++; return n; };
const lineOf = (text: string, defs: readonly Def[]): { def: Def; line: number }[] => defs.map((def) => ({ def, line: lineAt(text, def.from) }));
const PARTS = new Set(["function", "method", "class", "component", "constant", "type", "macro"]);
const esc = (s: string): string => s.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
const says = (text: string, name: string): boolean => new RegExp(`(?<![\\w$])${esc(name)}(?![\\w$])`).test(text);
/** `TestTotalOfCart`, `test_total_of_cart`, "total of cart" as one name to compare. */
const plain = (name: string): string => flat(name.replace(/^(?:test_?|Test_?)(?=\w)/, "").replace(/\s+/g, ""));

const own = (path: string, text: string): Def[] => { const family = familyOf(path); return family ? defsIn(path, text).filter((d) => !d.local && PARTS.has(d.kind)) : []; };

/** The function, method or class the line is in, the nearest first: its own name, then the class around it. */
export function namesAt(path: string, text: string, line: number): string[] {
  const inFront = lineOf(text, own(path, text)).filter((d) => d.line <= line), at = inFront.at(-1)?.def;
  return at ? [at.name, ...(at.owner ? [at.owner] : [])] : [];
}

/** The line of the test that is for one of `names`, the first of them that has any. */
export function testFor(path: string, text: string, names: readonly string[]): number | null {
  const tests = testsIn(path, text), lines = text.split("\n");
  for (const name of names) {
    let best: { line: number; score: number } | null = null;
    for (const t of tests) {
      const want = flat(name), full = plain(t.name), body = t.kind === "test" ? lines.slice(t.line - 1, t.end).join("\n") : "";
      const score = full === want ? 4 : says(t.name, name) ? 3 : want.length > 3 && full.includes(want) ? 2 : body && says(body, name) ? 1 : 0;
      if (score > (best?.score ?? 0)) best = { line: t.line, score };
    }
    if (best) return best.line;
  }
  return null;
}

/** The line of the function in `code` that the test around `line` is for. */
export function codeFor(code: { path: string; text: string }, test: { path: string; text: string }, line: number): number | null {
  const at = testsIn(test.path, test.text).filter((t) => t.line <= line && line <= t.end).at(-1);
  if (!at) return null;
  const defs = lineOf(code.text, own(code.path, code.text)), names = [at.name, ...[...at.path].reverse()];
  for (const name of names) {
    const full = plain(name), hits = defs.filter(({ def }) => says(name, def.name) || flat(def.name) === full || (def.name.length > 3 && full.includes(flat(def.name))));
    const top = hits.sort((a, b) => b.def.name.length - a.def.name.length)[0];
    if (top) return top.line;
  }
  // The first thing of that file that the test's own lines name.
  const body = test.text.split("\n").slice(at.line - 1, at.end).join("\n");
  const said = defs.filter(({ def }) => def.name.length > 1 && says(body, def.name)).map((d) => ({ ...d, first: body.search(new RegExp(`(?<![\\w$])${esc(d.def.name)}(?![\\w$])`)) })).sort((a, b) => a.first - b.first)[0];
  return said?.line ?? null;
}

/** In a Rust file with its own tests: from a function to its test, from a test to its function, else to the first of them. */
export function acrossOwn(path: string, text: string, line: number): { to: "tests" | "code"; line: number | null } {
  const mod = text.search(/^\s*#\s*\[\s*cfg\s*\(\s*test\s*\)/m), from = mod < 0 ? Number.POSITIVE_INFINITY : lineAt(text, mod + (/^\s*/.exec(text.slice(mod))?.[0].length ?? 0));
  const tests = testsIn(path, text), inTest = line >= from || tests.some((t) => t.kind === "test" && t.line <= line && line <= t.end);
  // Only the code above the tests: a helper among them is not what is tested.
  const code = text.split("\n").slice(0, Number.isFinite(from) ? from - 1 : undefined).join("\n");
  if (inTest) return { to: "code", line: codeFor({ path, text: code }, { path, text }, line) ?? lineOf(code, own(path, code))[0]?.line ?? null };
  return { to: "tests", line: testFor(path, text, namesAt(path, code, line)) ?? (Number.isFinite(from) ? from : tests[0]?.line ?? null) };
}
