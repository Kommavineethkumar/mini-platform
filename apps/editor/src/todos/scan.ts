// To-dos in your code (Labs, `labsCodeTodos`): reading the folder for the list, once, when it opens. A file is only read closely when
// it has one of the words at all. Files that may hold passwords, large ones and what the Editor's index leaves out are not read.
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState, type Text } from "@codemirror/state";
import { maySecret } from "../gitchanges/secrets";
import { loadLang } from "../lang";
import { basename, langOf } from "../paths";
import { MAY_HOLD, type Todo, todosIn } from "./find";

export const MAX_FILES = 2000, MAX_BYTES = 1_000_000, MAX_TODOS = 1000;
const AT_ONCE = 8, TREE_MS = 400;

/** The to-dos of one text; none for a kind of file without comments. */
export async function todosOf(path: string, text: string | Text): Promise<Todo[]> {
  const name = langOf(basename(path));
  if (!name || (typeof text === "string" && !MAY_HOLD.test(text))) return [];
  const lang = await loadLang(name), state = EditorState.create({ doc: text, extensions: lang ?? [] }), plain = state.doc.toString();
  return todosIn(plain, ensureSyntaxTree(state, state.doc.length, TREE_MS), name);
}

export interface ScanHost {
  walk(): Promise<{ files: { path: string; size: number }[]; truncated: boolean }>;
  read(path: string): Promise<string>;
  /** The text of an open file as it is in the editor. */
  open(path: string): Text | undefined;
}
export interface Scanned { files: { path: string; todos: Todo[]; /** Its lines as they were read, for what is kept with a task. */ lines: readonly string[] }[]; /** Not everything was read: why, in a sentence. */ note: string | null; read: number; total: number }

/** Reads the folder, telling what there is so far. `live` false ends it. */
export async function scan(host: ScanHost, tell: (s: Scanned) => void, live: () => boolean): Promise<Scanned | null> {
  const w = await host.walk();
  if (!live()) return null;
  const all = w.files.filter((f) => !maySecret(f.path) && langOf(basename(f.path)) && f.size <= MAX_BYTES).sort((a, b) => (a.path < b.path ? -1 : 1));
  const some = all.slice(0, MAX_FILES), out: Scanned = { files: [], note: null, read: 0, total: some.length };
  let count = 0, failed = 0, said = 0, full = false;
  for (let i = 0; i < some.length && !full; i += AT_ONCE) {
    const got = await Promise.all(some.slice(i, i + AT_ONCE).map(async ({ path }) => {
      try { const text = host.open(path) ?? await host.read(path); return { path, todos: await todosOf(path, text), text }; } catch { failed++; return null; }
    }));
    if (!live()) return null;
    for (const f of got) {
      if (!f?.todos.length || full) continue;
      const todos = f.todos.slice(0, MAX_TODOS - count);
      count += todos.length; full = todos.length < f.todos.length || count >= MAX_TODOS;
      out.files.push({ path: f.path, todos, lines: typeof f.text === "string" ? f.text.split(/\r\n?|\n/) : f.text.toJSON() });
    }
    out.read = Math.min(some.length, i + AT_ONCE);
    if (performance.now() - said > 200) { said = performance.now(); tell({ ...out, files: [...out.files] }); }
    // A turn of the page's own between two stretches, so a key never waits long.
    await new Promise((ok) => setTimeout(ok));
  }
  const notes = [
    full ? `Only the first ${MAX_TODOS.toLocaleString("en-US")} are listed.` : "",
    all.length > MAX_FILES ? `Only the first ${MAX_FILES.toLocaleString("en-US")} files were read.` : w.truncated ? "The folder is too large to read all of it." : "",
    failed ? `${failed === 1 ? "One file" : `${failed} files`} could not be read.` : "",
  ].filter(Boolean);
  return { ...out, note: notes.join(" ") || null };
}
