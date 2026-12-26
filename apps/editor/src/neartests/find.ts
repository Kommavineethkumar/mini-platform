// From a file to its tests, and from tests to what they test: which files, and why each. First by name, which needs no reading;
// only when no name fits, by what the test files import. Several that fit are all given back, for the person to choose.
import { basename, dirname } from "../paths";
import { isCode, isTestFile } from "../scripts/testFiles";
import { codeNamed, langOfFile, testsNamed } from "./byName";
import { broughtIn, type Project, testsUsing } from "./uses";

export interface Place { path: string; /** Named after it; it imports it; or it is of the same Go package, or in the file itself. */ why: "name" | "uses" | "folder" | "inside" }
export interface OtherSide {
  /** What was looked for. */
  to: "tests" | "code";
  places: Place[];
  /** Only a part of a very big folder was looked at. */
  cut: boolean;
}
/** Rust keeps tests in the file they are for. */
export const holdsOwnTests = (path: string, text: string): boolean => path.endsWith(".rs") && /^\s*#\s*\[\s*(?:cfg\s*\(\s*test\s*\)|(?:\w+::)*test\s*(?:\(|\]))/m.test(text);
const inFolder = (path: string, files: readonly string[]): string[] => files.filter((f) => f !== path && f.endsWith(".go") && dirname(f) === dirname(path));

export async function testsOf(path: string, text: string, project: Project): Promise<OtherSide> {
  const side = (places: Place[], cut = false): OtherSide => ({ to: "tests", places, cut });
  if (holdsOwnTests(path, text)) return side([{ path, why: "inside" }]);
  const named = testsNamed(path, project.files);
  if (named.length === 1) return side([{ path: named[0] ?? "", why: "name" }]);
  if (path.endsWith(".go") && !named.length) return side(inFolder(path, project.files).filter(isTestFile).map((p) => ({ path: p, why: "folder" })), project.truncated);
  const { by, cut } = await testsUsing([path], project.files.filter(isTestFile), project), uses = (by.get(path) ?? []).filter((t) => !named.includes(t));
  return side([...named.map((p): Place => ({ path: p, why: "name" })), ...uses.map((p): Place => ({ path: p, why: "uses" }))], cut);
}

export async function codeOf(path: string, text: string, project: Project): Promise<OtherSide> {
  const side = (places: Place[]): OtherSide => ({ to: "code", places, cut: project.truncated && !places.length });
  const named = codeNamed(path, project.files);
  if (named.length === 1) return side([{ path: named[0] ?? "", why: "name" }]);
  if (path.endsWith(".go")) return side((named.length ? named : inFolder(path, project.files).filter((f) => !isTestFile(f))).map((p) => ({ path: p, why: named.length ? "name" : "folder" })));
  const uses = (await broughtIn(path, text, project)).filter((p) => isCode(p) && !isTestFile(p) && langOfFile(p) === langOfFile(path));
  // Of several files with that name, the one the test imports is meant.
  const both = named.filter((p) => uses.includes(p));
  if (both.length === 1) return side([{ path: both[0] ?? "", why: "name" }]);
  return side(named.length ? named.map((p) => ({ path: p, why: "name" })) : uses.map((p) => ({ path: p, why: "uses" })));
}
export const shortName = (path: string): string => basename(path);
