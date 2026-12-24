// Which test file belongs to which file of code, by the names and places people give them: cart.test.ts beside cart.ts, in
// __tests__/ or in a test/ folder laid out like the code, test_cart.py, cart_test.go, CartTest.java, cart_spec.rb. Paths in, paths
// out: nothing is read here, so a big folder costs no more than its list of names.
import { basename, dirname, extname } from "../paths";
import { isCode, isTestFile } from "../scripts/testFiles";

const FAMILY: Record<string, string> = { py: "py", go: "go", rs: "rs", java: "java", kt: "java", rb: "rb" };
/** Files whose tests are written in the same language. */
export const langOfFile = (path: string): string => FAMILY[extname(basename(path))] ?? "js";

/** One name however it is written: `priceList`, `price-list` and `price_list`. */
export const flat = (name: string): string => name.toLowerCase().replace(/[-_]/g, "");
const bare = (path: string): string => basename(path).replace(/\.[^.]+$/, "");

/** What a test file says it is for: "cart" of cart.ui.test.tsx, test_cart.py, CartTest.java. Empty for one named "tests" and no more. */
export function stemOfTest(path: string): string {
  const name = bare(path);
  switch (langOfFile(path)) {
    case "js": return name.replace(/\.(?:test|spec)$/, "").replace(/\.(?:ui|unit|dom|browser|node|e2e|int|integration|app)$/, "");
    case "java": return name.replace(/^Test(?=[A-Z])|(?:Tests?|IT)$/g, "");
    case "rb": case "py": return name.replace(/^test_|_(?:test|spec)$/g, "");
    default: return name.replace(/^test_|_tests?$/g, "");
  }
}
/** A file that stands for its folder is called by the folder's name. */
const FOR_FOLDER = new Set(["index", "mod", "__init__"]);
/** Whether tests called `stem` are for this file: by its name, or by the end of its path with dots, as in names.find.test.ts for names/find.ts. */
function named(code: string, stem: string): boolean {
  const own = bare(code), want = flat(stem);
  if (!want) return false;
  if (flat(own) === want || (FOR_FOLDER.has(own) && flat(basename(dirname(code))) === want)) return true;
  return stem.includes(".") && `.${flat(`${dirname(code)}/${own}`.replace(/\//g, "."))}`.endsWith(`.${want}`);
}

/** Folders that say what kind of file is in them, not what it is about. */
const KIND = new Set(["src", "lib", "app", "source", "sources", "main", "java", "kotlin", "js", "ts", "test", "tests", "spec", "specs", "__tests__", "unit", "integration", "e2e"]);
const about = (dir: string): string[] => dir.split("/").filter((d) => d && !KIND.has(d));

/** How surely two files of the same name belong together by where they are: 3 beside each other, 2 in folders laid out alike, 1 in one flat folder of tests above; 0 not at all. */
export function nearness(code: string, test: string): number {
  const c = dirname(code), t = dirname(test), rest = t === c ? "" : t.startsWith(c ? `${c}/` : "") ? t.slice(c ? c.length + 1 : 0) : null;
  if (rest !== null && about(rest).length === 0) return 3;
  const a = about(c), b = about(t);
  if (a.length === b.length && a.every((d, i) => d === b[i])) return 2;
  let i = 0;
  for (const d of a) if (d === b[i]) i++;
  return i === b.length ? 1 : 0;
}

const best = (found: readonly { path: string; near: number }[], least: number): string[] => {
  const top = Math.max(0, ...found.map((f) => f.near)), from = top >= least ? least : top;
  return top ? found.filter((f) => f.near >= from).sort((a, b) => b.near - a.near || a.path.length - b.path.length || (a.path < b.path ? -1 : 1)).map((f) => f.path) : [];
};

/** The test files named after `code`, the surest first. */
export function testsNamed(code: string, files: readonly string[]): string[] {
  const lang = langOfFile(code);
  const found = files.flatMap((path) => {
    if (path === code || !isTestFile(path) || langOfFile(path) !== lang || !named(code, stemOfTest(path))) return [];
    const near = nearness(code, path);
    // From one flat folder of tests, the name alone decides: not when another file with that name fits better.
    if (!near || (near === 1 && codeNamed(path, files)[0] !== code)) return [];
    return [{ path, near }];
  });
  return best(found, 2);
}

/** The files `test` is named after, the surest first. */
export function codeNamed(test: string, files: readonly string[]): string[] {
  const lang = langOfFile(test), stem = stemOfTest(test);
  const found = files.flatMap((path) => (path !== test && isCode(path) && !isTestFile(path) && langOfFile(path) === lang && named(path, stem) && nearness(path, test) ? [{ path, near: nearness(path, test) }] : []));
  // One name in several folders under one flat folder of tests: nobody can tell which, so all of them.
  const top = Math.max(0, ...found.map((f) => f.near));
  return best(found, Math.max(1, top));
}
