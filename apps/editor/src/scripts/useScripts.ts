// A project's scripts, one press away from the file that names them: with package.json, a Makefile, a justfile or deno.json in front,
// each script can be put at the prompt of a new terminal in that folder (`open.terminal`). It is never run from here. The reader and the
// marks (scriptMarks.ts) load with the first such file.
import type { RefObject } from "preact";
import { useCallback, useEffect, useRef } from "preact/hooks";
import type { EditorView } from "@codemirror/view";
import { platformKind } from "@mini/kit/src/platform";
import type { NodeManager, ProjectScript } from "@mini/kit/src/projectScripts";
import { fsx } from "../files";
import { openTerminalIn, type Neighbours } from "../handOff";
import { basename, dirname, join } from "../paths";
import type { MarkOptions } from "./scriptMarks";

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

export interface EditorScripts {
  /** The script on the caret's line, asked when More opens. */
  atCaret(): ProjectScript | undefined;
  /** Open a terminal in the file's folder with it at the prompt. */
  put(script: ProjectScript): void;
}

/** `front`: the saved file in front, if it is text; `reads`: whether the folder may be read. */
export function useScripts(view: RefObject<EditorView>, active: RefObject<string | null>, front: string | null, to: Neighbours & { look(): void }, reads: boolean): EditorScripts {
  const marks = useRef<{ path: string; options: MarkOptions; module: typeof import("./scriptMarks") }>();
  const put = useCallback((script: ProjectScript) => {
    const path = active.current;
    if (path) void openTerminalIn(dirname(path), undefined, script.command);
  }, [active]);
  const { look, terminal } = to;
  useEffect(() => {
    marks.current = undefined;
    if (!front || !holdsScripts(front)) return;
    look();
    let gone = false;
    void (async () => {
      const [module, reader] = await Promise.all([import("./scriptMarks"), import("@mini/kit/src/projectScripts")]);
      const show = (manager?: NodeManager) => {
        const v = view.current;
        if (gone || !v || active.current !== front) return;
        const options: MarkOptions = { file: basename(front), manager, onRun: put, ...(platformKind() === "windows" ? { quote: windowsWord } : {}) };
        module.markScripts(v, terminal ? options : null);
        marks.current = terminal ? { path: front, options, module } : undefined;
      };
      const manager = basename(front) === "package.json" && reads ? await managerOf(front, reader).catch(() => undefined) : undefined;
      show(manager);
    })().catch(() => { /* the file is edited as before; opening it again tries again */ });
    return () => { gone = true; };
  }, [front, terminal, reads, look, put]);
  const atCaret = useCallback(() => {
    const v = view.current, m = marks.current;
    return v && m && m.path === active.current ? m.module.scriptAtCaret(v, m.options) : undefined;
  }, [view, active]);
  return { atCaret, put };
}
