// What loads with the first press of "Go to its tests" or of "Tests for what you changed": the list of files, the search and the
// hand-off, as one thing the hook (./useNearTests.ts) asks. Everything it reads is let go with the answer; only the list of files is
// kept for a few seconds, and it is made again before anything is said not to be there.
import { platformKind } from "@mini/kit/src/platform";
import { type Change, changesOf } from "../commit/changes";
import { fsx, indexFiles } from "../files";
import { basename, dirname } from "../paths";
import { gitHere } from "../repos/here";
import { CHANGED_RUN, type Runnable } from "../run/model";
import { isTestFile } from "../scripts/testFiles";
import type { RunOptions } from "../scripts/testRuns";
import { type ChangedTests, changedTests, countLine, withoutLine } from "./changedTests";
import { codeOf, type OtherSide, testsOf } from "./find";
import { acrossOwn, codeFor, namesAt, testFor } from "./land";
import { makeProject, type Project } from "./uses";
import { writeAsk } from "./writeAsk";

export { withoutLine } from "./changedTests";

const FRESH_MS = 20_000;
/** What says that a folder is a project of its own: in a very big folder, the one the file is in is listed for sure. */
const PROJECT = ["package.json", "pyproject.toml", "setup.py", "go.mod", "Cargo.toml", "pom.xml", "build.gradle", "build.gradle.kts", "Gemfile"];

export interface NearHost {
  /** Says which folder and access an answer belongs to; another one makes older answers go nowhere. */
  key(): string;
  /** The text of an open file, unsaved edits included. */
  open(path: string): string | undefined;
}
export interface From { path: string; text: string; line: number }
export type Went = { to: "tests" | "code"; go: { path: string; line?: number } } | { to: "tests" | "code"; side: OtherSide };

/** cmd and PowerShell agree on plain words only: another name is left out there. */
const windowsWord = (word: string): string | null => (/^[A-Za-z0-9_@+=:./,-]+$/.test(word) && !/^[@=]/.test(word) ? word : null);
const options = (): RunOptions => (platformKind() === "windows" ? { quote: windowsWord, windows: true } : {});

export function makeNear(host: NearHost) {
  let kept: { key: string; at: number; near: string; files: string[]; truncated: boolean } | null = null;
  const list = async (near: string, again: boolean): Promise<{ files: string[]; truncated: boolean; old: boolean }> => {
    const key = host.key(), live = () => host.key() === key;
    if (!again && kept?.key === key && Date.now() - kept.at < FRESH_MS && (!kept.truncated || kept.near === dirname(near))) return { ...kept, old: true };
    const got = await indexFiles(live);
    let { files } = got;
    if (got.truncated) for (let d = dirname(near); d; d = dirname(d)) {
      const names = await fsx.list(d).then((l) => l.map((e) => e.name), () => []);
      if (!names.some((n) => PROJECT.includes(n))) continue;
      files = [...new Set([...files, ...(await indexFiles(live, undefined, undefined, d).catch(() => ({ files: [] }))).files])].sort();
      break;
    }
    if (!live()) throw new Error("The folder can't be read now.");
    kept = { key, at: Date.now(), near: dirname(near), files, truncated: got.truncated };
    return { ...kept, old: false };
  };
  const read = async (path: string): Promise<string | null> => host.open(path) ?? fsx.read(path).catch(() => null);
  const projectOf = async (near: string, again = false, more: readonly string[] = []): Promise<Project & { old: boolean }> => {
    const l = await list(near, again), files = more.length ? [...new Set([...l.files, ...more])] : l.files;
    return { ...makeProject(files, l.truncated, read), old: l.old };
  };
  /** Reads what a project says of itself, each folder and file once for one question. */
  const io = () => {
    const names = new Map<string, Promise<string[]>>(), texts = new Map<string, Promise<string>>();
    const once = <T,>(all: Map<string, Promise<T>>, path: string, get: () => Promise<T>): Promise<T> => { let p = all.get(path); if (!p) { p = get(); all.set(path, p); } return p; };
    return { names: (dir: string) => once(names, dir, async () => (await fsx.list(dir)).map((e) => e.name)), read: (path: string) => once(texts, path, () => fsx.read(path)) };
  };

  /** Where the line in `from` leads in the file that was found. */
  const landing = async (from: From, to: "tests" | "code", path: string): Promise<number | undefined> => {
    const text = await read(path);
    if (text === null) return undefined;
    return (to === "tests" ? testFor(path, text, namesAt(from.path, from.text, from.line)) : codeFor({ path, text }, from, from.line)) ?? undefined;
  };

  return {
    landing,
    async go(from: From): Promise<Went> {
      const side = async (again: boolean): Promise<OtherSide & { old: boolean }> => {
        const project = await projectOf(from.path, again);
        return { ...(await (isTestFile(from.path) ? codeOf : testsOf)(from.path, from.text, project)), old: project.old };
      };
      let found = await side(false);
      if (!found.places.length && found.old) found = await side(true); // made a moment ago, perhaps
      const [first, ...rest] = found.places;
      if (first?.why === "inside") { const own = acrossOwn(from.path, from.text, from.line); return { to: own.to, go: { path: from.path, ...(own.line ? { line: own.line } : {}) } }; }
      if (!first || rest.length) return { to: found.to, side: { to: found.to, places: found.places, cut: found.cut } };
      const line = await landing(from, found.to, first.path);
      return { to: found.to, go: { path: first.path, ...(line ? { line } : {}) } };
    },
    /** The tests for the files changed since the last commit. `known`: the changes, when the caller has asked git already. Null outside git. */
    async changed(known?: readonly Pick<Change, "path" | "kind">[]): Promise<ChangedTests | null> {
      const changes = known ?? await gitHere.status().then(changesOf, () => null);
      if (!changes) return null;
      const paths = changes.filter((c) => c.kind !== "deleted" && c.kind !== "repo").map((c) => c.path), gone = new Set(changes.filter((c) => c.kind === "deleted").map((c) => c.path));
      if (!paths.length) return null;
      const p = await projectOf(paths[0] ?? "", false, paths);
      return changedTests(changes, { ...p, files: p.files.filter((f) => !gone.has(f)) }, io(), options());
    },
    /** What the Agent is asked for files without tests. */
    async write(paths: readonly string[]) { return writeAsk(paths, await projectOf(paths[0] ?? "", true, paths), io(), options()); },
  };
}
export type Near = ReturnType<typeof makeNear>;

/** The rows for the Run… list: one for each project, each with the changed files of its own folder. */
export function runsOf(c: ChangedTests): Runnable[] {
  const under = (folder: string, path: string) => !folder || path.startsWith(`${folder}/`);
  /** The project a changed file is of: the deepest one around it, the first of those that run in one folder. */
  const home = (path: string) => c.sets.filter((s) => under(s.folder, path)).sort((a, b) => b.folder.length - a.folder.length)[0] ?? c.sets[0];
  return c.sets.map((s, n) => {
    const mine = (path: string) => c.sets.length === 1 || home(path) === s, without = withoutLine({ ...c, without: c.without.filter(mine) }), does = [without, n ? "" : unsureLine(c)].filter(Boolean).join(" ");
    const code = c.code.filter((p) => c.sets.length === 1 || home(p)?.folder === s.folder), changed = code.length || c.sets.length === 1;
    const line = changed ? countLine({ code, tests: s.tests }) : s.tests.length === 1 ? "1 test file" : `${s.tests.length.toLocaleString("en-US")} test files`;
    return { name: CHANGED_RUN, command: s.command, folder: s.folder, kind: "test", count: s.every ? `${line}, run with all the others` : line, ...(does ? { does } : {}) };
  });
}
export const unsureLine = (c: Pick<ChangedTests, "unsure">): string => (c.unsure.length ? `Mini can't tell how ${c.unsure.length === 1 ? basename(c.unsure[0] ?? "") : `${c.unsure.length.toLocaleString("en-US")} more test files`} ${c.unsure.length === 1 ? "is" : "are"} run.` : "");
