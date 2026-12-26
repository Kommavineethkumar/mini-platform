// What the file in front can run, one press away: the scripts of a package.json, a Makefile, a justfile or deno.json, and the tests of a
// test file, one by one. A press puts the command at the prompt of a new terminal in the right folder (`open.terminal`) and runs nothing;
// with Run and fix on (Labs, `labsRun`) it runs there as that does, and what failed is marked in the files. The readers and the marks
// (scriptMarks.ts) load with the first such file.
import type { RefObject } from "preact";
import { useCallback, useEffect, useRef } from "preact/hooks";
import type { EditorView } from "@codemirror/view";
import { platformKind } from "@mini/kit/src/platform";
import type { NodeManager } from "@mini/kit/src/projectScripts";
import { fsx } from "../files";
import { openTerminalIn, type Neighbours } from "../handOff";
import { useLabSwitch } from "../labSwitch";
import { basename, dirname, join } from "../paths";
import type { Run } from "../run/useRun";
import { testResults } from "../testresults/results";
import type { MarkOptions, RunLine } from "./scriptMarks";
import { mayHoldTests } from "./testFiles";

/** The files whose scripts are offered, by the names their tools look for. */
export const holdsScripts = (path: string): boolean => /^(?:package\.json|deno\.jsonc?|GNUmakefile|makefile|Makefile|justfile|Justfile|\.justfile)$/.test(basename(path));

/** cmd and PowerShell agree on plain words only: another name is left out there. */
const windowsWord = (word: string): string | null => (/^[A-Za-z0-9_@+=:./-]+$/.test(word) && !/^[@=]/.test(word) ? word : null);

/** npm, pnpm, yarn or bun: often said only at the top of the project, in folders above the file's. */
async function managerOf(path: string, m: typeof import("@mini/kit/src/projectScripts")): Promise<NodeManager | undefined> {
  for (const dir of m.foldersUp(dirname(path))) {
    const names = (await fsx.list(dir)).map((e) => e.name), own = join(dir, "package.json") === path;
    // The file in front says it itself (scriptsIn reads it), as it is on screen.
    const found = m.nodeManagerOf(names, !own && names.includes("package.json") ? await fsx.read(join(dir, "package.json")).catch(() => undefined) : undefined);
    if (found) return found;
  }
  return undefined;
}

/** Reads what `path` can run from its text; null when nothing can be offered for it. `reads`: whether the folder may be read. */
async function readerOf(path: string, reads: boolean): Promise<MarkOptions["read"] | null> {
  const quote = platformKind() === "windows" ? { quote: windowsWord, windows: true } : {};
  if (!holdsScripts(path)) {
    if (!reads) return null; // which runner a project has is said by other files
    const { testRunsFor } = await import("./testRuns");
    return testRunsFor(path, { names: async (dir) => (await fsx.list(dir)).map((e) => e.name), read: (p) => fsx.read(p) }, quote);
  }
  const reader = await import("@mini/kit/src/projectScripts"), file = basename(path), folder = dirname(path);
  const manager = file === "package.json" && reads ? await managerOf(path, reader).catch(() => undefined) : undefined;
  return (text) => reader.scriptsIn(file, text, undefined, { manager, ...quote }).map(({ line, name, command, needs }) => ({ what: "script", line, name, command, folder, ...(needs ? { needs } : {}) }));
}

export interface EditorScripts {
  /** What the caret is on, asked when More opens. */
  atCaret(): RunLine | undefined;
  /** Whether a press runs it here (Run and fix), or only puts it at Terminal's prompt. */
  runs(what: RunLine): boolean;
  /** The words for it in a menu, and the line under them. */
  words(what: RunLine): string;
  sub(what: RunLine): string;
  start(what: RunLine): void;
}

/** `front`: the saved file in front, if it is text; `reads`: whether the folder may be read; `run`: Run and fix's own way to run a command. */
export function useScripts(view: RefObject<EditorView>, active: RefObject<string | null>, front: string | null, to: Neighbours & { look(): void }, reads: boolean, run: RefObject<Pick<Run, "pick" | "here"> | null>): EditorScripts {
  const marks = useRef<{ path: string; options: MarkOptions; module: typeof import("./scriptMarks") }>();
  const here = useLabSwitch("labsRun");
  const start = useCallback((r: RunLine) => {
    const desk = here && !r.needs ? run.current : null, own = (): void => desk?.pick({ name: r.what === "file" ? `${r.name} (tests)` : r.name, command: r.command, folder: r.folder, kind: r.what === "script" ? "script" : "file" });
    // Where Run and fix has a mark for it in the margin that is what runs, so the mark says how it went.
    if (desk && r.what !== "file") void desk.here().then((mine) => { if (mine) desk.pick(mine); else own(); }, own);
    else if (desk) own();
    else void openTerminalIn(r.folder, undefined, r.command);
  }, [here, run]);
  const { look, terminal } = to;
  useEffect(() => {
    marks.current = undefined;
    if (!front || !(holdsScripts(front) || mayHoldTests(front))) return;
    look();
    let gone = false, off = () => {};
    void (async () => {
      const [module, read] = await Promise.all([import("./scriptMarks"), readerOf(front, reads)]);
      const v = view.current;
      if (gone || !v || active.current !== front) return;
      const options: MarkOptions | null = terminal && read ? { read, runs: here, onRun: start } : null;
      module.markScripts(v, options);
      marks.current = options ? { path: front, options, module } : undefined;
      if (!read || !mayHoldTests(front)) return;
      // The last result of each test, once Terminal tells of one.
      const place = () => { if (testResults.newest || shown) void import("../testresults/resultField").then((m) => { shown = true; const v = view.current; if (!gone && v && active.current === front) m.showTestResults(v, front, read, testResults); }, () => {}); };
      let shown = false;
      off = testResults.subscribe(place);
      place();
    })().catch(() => { /* the file is edited as before; opening it again tries again */ });
    return () => { gone = true; off(); };
  }, [front, terminal, reads, look, here, start]);
  const atCaret = useCallback(() => {
    const v = view.current, m = marks.current;
    return v && m && m.path === active.current ? m.module.runAtCaret(v, m.options) : undefined;
  }, [view, active]);
  const runs = (r: RunLine) => here && !r.needs;
  const words = (r: RunLine) => {
    const what = { script: "this script", test: "this test", group: "this group of tests", file: "the tests in this file" }[r.what];
    return runs(r) ? `Run ${what}` : `Put ${what} in Terminal`;
  };
  // A script's command is short and its own words; a test's is long, and its name says which one it is.
  // With the folder of its package in front when that is not the workspace folder: "cart: adds up".
  const sub = (r: RunLine) => { const what = r.what === "script" ? r.command : r.name.length > 60 ? `${r.name.slice(0, 59)}…` : r.name, is = r.folder ? `${basename(r.folder)}: ${what}` : what; return runs(r) ? is : `${is}, to run with Enter`; };
  return { atCaret, runs, words, sub, start };
}
