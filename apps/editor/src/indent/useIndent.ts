// How each open file is indented (keep.ts), the part of it that is there before any file is open: it starts with the text
// editor, and looks for the project's `.editorconfig` in the folder lists the file tree already has.
import type { RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { EditorCore } from "../editorCoreLazy";
import { fsx } from "../files";
import { dirname } from "../paths";
import type { Indents } from "./keep";

interface OpenTab { path: string; kind: string; draft?: boolean }
interface Listing { entries?: readonly { name: string; kind: string; mtime?: number }[] }

/** `keep(core)` is called with the first file; before that `now()` is undefined, and there is nothing to keep. */
export function useIndent({ view, active, states, tabs, dirs, taken }: {
  view: RefObject<EditorView>; active: RefObject<string | null>; states: RefObject<Map<string, EditorState>>;
  tabs: readonly OpenTab[]; dirs: Readonly<Record<string, Listing>>; taken: boolean;
}): { keep(core: EditorCore): Indents; now(): Indents | undefined } {
  const kept = useRef<Indents>(), [, draw] = useState(0);
  const wanted = useMemo(() => {
    const out = new Set<string>();
    for (const t of tabs) if (t.kind === "text" && !t.draft) for (let dir = dirname(t.path); ; dir = dirname(dir)) {
      const at = dirs[dir]?.entries?.find((e) => e.name === ".editorconfig" && e.kind === "file");
      if (at) out.add(`${dir}\n${at.mtime ?? 0}`);
      if (!dir) break;
    }
    return [...out].sort().join("\0");
  }, [tabs, dirs]);
  const latest = useRef({ wanted, taken });
  latest.current = { wanted, taken };
  useEffect(() => { kept.current?.check(); }, [wanted, taken]);
  return useMemo(() => ({
    now: () => kept.current,
    keep: (core) => kept.current ??= core.keepIndents({
      view: () => view.current, active: () => active.current, states: () => states.current ?? new Map(), read: fsx.read,
      folders: () => (latest.current.wanted ? latest.current.wanted.split("\0").map((w) => w.split("\n")[0] ?? "") : []),
      taken: () => latest.current.taken, changed: () => draw((n) => n + 1),
    }),
  }), [view, active, states]);
}
