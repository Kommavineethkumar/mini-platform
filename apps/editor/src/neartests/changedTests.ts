// "Run the tests for what I changed": the files that differ from the last commit, the tests that are for them (their own, and those
// that import one of them), and one command for each project they are in, with that project's own runner. Nothing is run here.
import type { Quote } from "@mini/kit/src/projectScripts";
import type { Change } from "../commit/changes";
import { basename } from "../paths";
import type { ProjectReader } from "../../../terminal/src/projectCommands";
import { isCode, isTestFile } from "../scripts/testFiles";
import { commandOf, type RunOptions, type Whole, wholeRunFor } from "../scripts/testRuns";
import { testsNamed } from "./byName";
import { holdsOwnTests } from "./find";
import { type Project, testsUsing } from "./uses";

/** Changed files looked at; a change of more than this is a move of the whole project. */
export const MAX_CHANGED = 200;

/** The tests of one project, in one command. */
export interface TestSet { folder: string; command: string; tests: string[]; /** Too many to name in one line: the command runs every test of the project. */ every?: true }
export interface ChangedTests {
  sets: TestSet[];
  /** Changed files with code, those that are tests themselves not counted. */
  code: string[];
  /** All the test files that the commands run. */
  tests: string[];
  /** The changed files no test was found for. */
  without: string[];
  /** Test files found that Mini does not know how to run. */
  unsure: string[];
  /** Not every test file was looked at, or not every changed file. */
  cut: boolean;
}

/** What has no tests of its own by its nature: settings of a tool, a file of types. */
const NOT_TESTED = /(?:^|\/)(?:[\w.-]+\.config\.[mc]?[jt]s|\.[^/]+|setup\.py|conftest\.py|build\.rs)$/;

export async function changedTests(changes: readonly Pick<Change, "path" | "kind">[], project: Project, io: ProjectReader, o: RunOptions = {}): Promise<ChangedTests> {
  const there = changes.filter((c) => c.kind !== "deleted" && c.kind !== "repo" && isCode(c.path) && !NOT_TESTED.test(c.path)).map((c) => c.path), paths = there.slice(0, MAX_CHANGED);
  const wholes = new Map<string, Whole | null>(), found = new Set<string>(), has = new Set<string>();
  const whole = async (path: string): Promise<Whole | null> => {
    const was = wholes.get(path);
    if (was !== undefined) return was;
    const text = await project.folder.read(path), w = text === null ? null : await wholeRunFor(path, text, io, o).catch(() => null);
    wholes.set(path, w);
    return w;
  };
  // A changed test is run itself. A file among the tests that holds none (a helper) is one that tests import.
  const code: string[] = [], helpers: string[] = [];
  for (const path of paths) {
    const inside = !isTestFile(path) && holdsOwnTests(path, path.endsWith(".rs") ? (await project.folder.read(path)) ?? "" : "");
    if (!isTestFile(path)) code.push(path);
    if (inside) { found.add(path); has.add(path); } else if (isTestFile(path)) { if (await whole(path)) found.add(path); else helpers.push(path); }
  }
  const all = project.files.filter(isTestFile), asked = [...code.filter((c) => !has.has(c)), ...helpers];
  const { by, cut } = asked.length ? await testsUsing(asked, all, project) : { by: new Map<string, string[]>(), cut: false };
  for (const path of asked) {
    // Go runs a folder at a time, so any test in the file's own folder is of its package.
    const folder = path.slice(0, path.lastIndexOf("/") + 1), beside = path.endsWith(".go") ? all.filter((t) => t.endsWith(".go") && t.startsWith(folder) && !t.slice(folder.length).includes("/")) : [];
    const own = [...new Set([...testsNamed(path, project.files), ...beside, ...(by.get(path) ?? [])])];
    if (own.length) has.add(path);
    for (const t of own) found.add(t);
  }
  const tests = [...found].sort(), unsure: string[] = [], sets = new Map<string, { whole: Whole; wholes: Whole[]; tests: string[] }>();
  for (const t of tests) {
    const w = await whole(t);
    if (!w) { unsure.push(t); continue; }
    const key = `${w.folder}\n${w.start}`, s = sets.get(key);
    if (s) { s.wholes.push(w); s.tests.push(t); } else sets.set(key, { whole: w, wholes: [w], tests: [t] });
  }
  const out: TestSet[] = [];
  for (const s of sets.values()) {
    const line = together(s.wholes, o.quote);
    if (line) out.push({ folder: s.whole.folder, tests: s.tests, ...line }); else unsure.push(...s.tests);
  }
  out.sort((a, b) => b.tests.length - a.tests.length || (a.folder < b.folder ? -1 : 1));
  return { sets: out, code, tests: out.flatMap((s) => s.tests), without: code.filter((c) => !has.has(c)), unsure, cut: cut || paths.length < there.length };
}

/** One line for files that are run alike; null when a name can't be typed safely. */
export function together(wholes: readonly Whole[], quote?: Quote): { command: string; every?: true } | null {
  const [first] = wholes;
  if (!first) return null;
  const groups = [...new Map(wholes.flatMap((w) => w.words).map((g) => [JSON.stringify(g), g])).values()], flat = groups.flat();
  const only = first.only && wholes.every((w) => JSON.stringify(w.only) === JSON.stringify(first.only)) ? first.only : [];
  const words = [...(first.join ? [`${first.join}${flat.join(",")}`] : flat), ...only], command = commandOf(first.start, words, quote);
  if (command) return { command };
  // Each name is fine by itself, so together they are only too long.
  return wholes.length > 1 && words.every((w) => commandOf("", [w], quote) !== null) ? { command: first.every, every: true } : null;
}

const count = (n: number, one: string, many: string): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** "3 test files for 5 changed files"; "2 changed test files" when nothing else was changed. */
export function countLine(c: Pick<ChangedTests, "code" | "tests">): string {
  const tests = c.tests.length;
  return c.code.length ? `${count(tests, "test file", "test files")} for ${count(c.code.length, "changed file", "changed files")}` : count(tests, "changed test file", "changed test files");
}
/** "No test found for tax.ts and money.ts." Three by name, the rest counted. Empty when all have one. */
export function withoutLine(c: Pick<ChangedTests, "without" | "cut">): string {
  const names = c.without.map(basename), shown = names.length > 4 ? names.slice(0, 3) : names, more = names.length - shown.length;
  if (!names.length) return "";
  const list = more ? `${shown.join(", ")} and ${more.toLocaleString("en-US")} more` : shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : shown[0] ?? "";
  return `No test found for ${list}.${c.cut ? " This folder is very big, so only its nearest tests were looked at." : ""}`;
}
