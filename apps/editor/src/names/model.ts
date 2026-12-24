// "Go to where a name is defined" (Labs, `labsNames`): what a definition is, and which files have any. No imports, so it is
// unit-tested alone, like every module of this folder that is not a view.

export type Kind = "function" | "method" | "class" | "type" | "component" | "constant" | "variable" | "property" | "value" | "module" | "macro" | "selector" | "heading";

/** The kind as people read it. */
export const KIND_WORD: Record<Kind, string> = {
  function: "function", method: "method", class: "class", type: "type", component: "component", constant: "constant", variable: "variable",
  property: "property", value: "enum value", module: "module", macro: "macro", selector: "style", heading: "heading",
};

export interface Def {
  name: string;
  kind: Kind;
  /** Where the name is in the text. */
  from: number;
  /** The class, type or module it belongs to. */
  owner?: string;
  /** Other files can use it. */
  shared?: boolean;
  /** What `import X from` gets. */
  main?: boolean;
  /** Inside a function: no other file can use it, but a person may look for it by name. */
  local?: boolean;
  /** A promise of one that is written out elsewhere (a C prototype, an overload), or a style rule that only mentions the name. */
  weak?: boolean;
}

/** Files whose names can refer to each other. */
export type Family = "js" | "py" | "rust" | "go" | "java" | "c" | "css" | "md";
const FAMILY: Record<string, Family> = {
  js: "js", mjs: "js", cjs: "js", jsx: "js", ts: "js", mts: "js", cts: "js", tsx: "js", py: "py", pyi: "py", rs: "rust", go: "go", java: "java",
  c: "c", h: "c", cc: "c", cpp: "c", cxx: "c", hpp: "c", hh: "c", hxx: "c", css: "css", scss: "css", less: "css", md: "md", markdown: "md", mdx: "md",
};
export const familyOf = (path: string): Family | null => FAMILY[/\.([^./\\]+)$/.exec(path)?.[1]?.toLowerCase() ?? ""] ?? null;

/** A place to go to. `line` and `col` are 1-based. */
export interface Place { path: string; line: number; col: number; /** The line it is on, trimmed. */ text: string; kind?: Kind; owner?: string }

/** Where a position is, 1-based, with its line. */
export function placeAt(path: string, text: string, from: number): Place {
  const start = text.lastIndexOf("\n", from - 1) + 1, nl = text.indexOf("\n", from), end = nl < 0 ? text.length : nl;
  let line = 1;
  for (let at = text.indexOf("\n"); at >= 0 && at < from; at = text.indexOf("\n", at + 1)) line++;
  return { path, line, col: from - start + 1, text: text.slice(start, Math.min(end, start + 400)).trim() };
}

/** The position of a 1-based line and column, held inside the text. */
export function posOf(text: string, line: number, col: number): number {
  let at = 0;
  for (let n = 1; n < line; n++) { const nl = text.indexOf("\n", at); if (nl < 0) break; at = nl + 1; }
  const nl = text.indexOf("\n", at);
  return Math.min(at + col - 1, nl < 0 ? text.length : nl);
}

export const isTestPath = (path: string): boolean => /(^|\/)(tests?|__tests__|spec|fixtures?|mocks?|__mocks__|e2e|examples?)\/|[._-](test|spec|stories|bench|fixture)\.[^/]+$|(^|\/)(test_[^/]+|conftest)\.py$/i.test(path);
export const isVendorPath = (path: string): boolean => /(^|\/)(vendor|vendored|third[_-]party|external|generated|gen|out|coverage)\//i.test(path);

/** How far apart two files are: the folders to climb and go down between them. */
export function distance(a: string, b: string): number {
  const x = a.split("/"), y = b.split("/");
  let same = 0;
  while (same < x.length - 1 && same < y.length - 1 && x[same] === y[same]) same++;
  return x.length - 1 - same + (y.length - 1 - same);
}
