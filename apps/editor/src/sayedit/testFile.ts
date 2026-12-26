// Change code by saying so (Labs, `labsSayEdit`), "Write a test for it": where the tests of a file are, by the ways projects name
// them, or where they would go when there are none. Pure.
import type { Lang } from "../langs/names";
import { distance, isTestPath, isVendorPath } from "../names/model";

const JS = new Set<Lang>(["javascript", "jsx", "typescript", "tsx", "vue", "svelte"]);
/** Languages whose tests are in a file of their own, with a name that can be told. */
const APART = new Set<Lang>([...JS, "python", "go", "ruby", "java", "kotlin", "php", "swift", "csharp", "dart", "elixir", "scala"]);
export const canTest = (path: string, lang: Lang): boolean => APART.has(lang) && !isTestPath(path) && !/(^|\/)(index|main|__init__)\.\w+$|\.d\.ts$|\.config\.\w+$/.test(path);

const parts = (path: string) => { const cut = path.lastIndexOf("/") + 1, name = path.slice(cut), dot = name.lastIndexOf("."); return { dir: path.slice(0, cut), stem: dot > 0 ? name.slice(0, dot) : name, ext: dot > 0 ? name.slice(dot + 1) : "" }; };
const camel = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The names a test of this file may have, the usual one first. */
function names(stem: string, ext: string, lang: Lang): string[] {
  if (JS.has(lang)) { const all = lang === "vue" || lang === "svelte" ? ["ts", "js"] : [ext, ...["ts", "tsx", "js", "jsx", "mjs", "mts"].filter((e) => e !== ext)]; return ["test", "spec", "unit.test"].flatMap((w) => all.map((e) => `${stem}.${w}.${e}`)); }
  switch (lang) {
    case "python": return [`test_${stem}.py`, `${stem}_test.py`];
    case "go": return [`${stem}_test.go`];
    case "ruby": return [`${stem}_test.rb`, `test_${stem}.rb`, `${stem}_spec.rb`];
    case "dart": return [`${stem}_test.dart`];
    case "elixir": return [`${stem}_test.exs`];
    default: return [`${camel(stem)}Test.${ext}`, `${camel(stem)}Tests.${ext}`, `${camel(stem)}Spec.${ext}`];
  }
}
/** A folder's own words, without the ones that only say "code here" or "tests here". */
const bare = (dir: string): string => dir.split("/").filter((p) => p && !/^(?:src|lib|app|source|tests?|__tests__|spec|unit|main|java|kotlin|scala)$/i.test(p)).join("/");

/** The test file of `path` among `files`: with a name that fits, in a folder that is about the same place; the nearest of them. */
export function testOf(path: string, lang: Lang, files: readonly string[]): string | null {
  const { dir, stem, ext } = parts(path), order = names(stem, ext, lang), home = bare(dir), ranks = new Map(order.map((n, i) => [n.toLowerCase(), i]));
  let best: string | null = null, least = Number.POSITIVE_INFINITY;
  for (const f of files) {
    const p = parts(f), rank = ranks.get(f.slice(p.dir.length).toLowerCase());
    if (rank === undefined || f === path || isVendorPath(f)) continue;
    const there = bare(p.dir), same = there === home;
    // In another part of the project a file of the same name is somebody else's, unless there is only a folder of all the tests.
    if (!same && there && !(`/${home}/`.includes(`/${there}/`) || `/${there}/`.includes(`/${home}/`))) continue;
    const far = (same ? 0 : 100) + distance(path, f) * 10 + rank / 100;
    if (far < least) { best = f; least = far; }
  }
  return best;
}

/** Where a first test of it would go: the way the project's other tests are placed, else beside the file. */
export function newTestPath(path: string, lang: Lang, files: readonly string[]): string {
  const { dir, stem, ext } = parts(path), tests = files.filter((f) => isTestPath(f) && !isVendorPath(f) && names(parts(f).stem.replace(/\.(?:test|spec|unit\.test)$|^test_|_(?:test|spec)$|(?:Tests?|Spec)$/g, ""), parts(f).ext, lang).some((n) => f.toLowerCase().endsWith(n.toLowerCase())));
  const near = [...tests].sort((a, b) => distance(path, a) - distance(path, b) || a.localeCompare(b))[0];
  const all = names(stem, ext, lang);
  let name = all[0] ?? `${stem}.test.${ext}`;
  if (near) { const like = near.slice(parts(near).dir.length), had = names(parts(like).stem.replace(/\.(?:test|spec|unit\.test)$|^test_|_(?:test|spec)$|(?:Tests?|Spec)$/g, ""), parts(like).ext, lang).findIndex((n) => n.toLowerCase() === like.toLowerCase()); name = (had >= 0 && !JS.has(lang) ? all[had] : JS.has(lang) && /\.spec\./.test(like) ? name.replace(".test.", ".spec.") : name) ?? name; }
  if (lang === "go") return dir + name;
  if (near && !near.startsWith(dir) || near && parts(near).dir !== dir) {
    const there = parts(near ?? "").dir, own = /(?:^|\/)(?:tests?|__tests__|spec)\//.exec(there);
    if (own) return there.slice(0, own.index + own[0].length) + name;
  }
  return dir + name;
}

/** The way from a test to what it tests, as an import writes it; the file's own path where the language has no such thing. */
export function importPath(test: string, path: string, lang: Lang): string {
  if (!JS.has(lang)) return path;
  const a = parts(test).dir.split("/").filter(Boolean), b = path.split("/");
  let same = 0;
  while (same < a.length && same < b.length - 1 && a[same] === b[same]) same++;
  const up = a.length - same, rest = b.slice(same).join("/");
  const said = (up ? "../".repeat(up) : "./") + rest;
  return lang === "vue" || lang === "svelte" ? said : said.replace(/\.(?:[cm]?[jt]sx?)$/, "");
}
