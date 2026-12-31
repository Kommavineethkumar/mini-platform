// How each open file is indented, and what the project's `.editorconfig` says about it. The file's own lines decide, unless
// the project says otherwise, unless the person chose. Reading and writing it lives with the text editor (indentField.ts);
// this keeps what was found per file and tells the open buffers. Nothing here changes a file but a Save that was asked for.
// It comes with the text editor (editorCore.ts); useIndent.ts is the little of it that an Editor with no file open has.
import type { EditorState, Extension, StateEffect } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { Lang } from "../langs/names";
import { alwaysTabs, defaultIndent, detectIndent, type Indent } from "./detect";
import type { Config, Rules } from "./editorconfig";
import { indentCompartment, indentExtension } from "./indentField";

/** Where a file's indentation comes from. */
export type IndentBy = "you" | "project" | "file" | "language";
export interface IndentNow { indent: Indent; by: IndentBy }
interface Known { lang: Lang; found: Indent | null; chosen?: Indent; rules?: Rules }

/** What this needs of the Editor. */
export interface IndentParts {
  view(): EditorView | null;
  /** The file in front. */
  active(): string | null;
  states(): Map<string, EditorState>;
  /** The folders on the way down to the open files that have an `.editorconfig`. */
  folders(): string[];
  read(path: string): Promise<string>;
  /** The folder's access was taken back: nothing is read. */
  taken(): boolean;
  changed(): void;
}

export interface Indents {
  /** What a new buffer of `path` starts with. */
  start(path: string, text: string, lang: Lang): Extension;
  /** The text of `path` came from the disk again, or it is another language now. */
  again(path: string, text: string, lang: Lang): void;
  now(path: string): IndentNow | null;
  choose(path: string, indent: Indent): void;
  end(path: string): void;
  renamed(from: string, to: string): void;
  clear(): void;
  /** Look at the project's settings again: something changed on disk, or here. */
  check(): void;
  /** Before a Save of an edited file: what its project's settings change in the text. `quiet`: a Save nobody pressed. */
  tidy(path: string, quiet: boolean): void;
  /** The line ending its project asks for. */
  eol(path: string): Rules["eol"];
}

export function keepIndents(ed: IndentParts): Indents {
  const files = new Map<string, Known>(), configs = new Map<string, { text: string; config: Config }>();
  let reader: typeof import("./editorconfig") | undefined, turn = 0;

  const now = (path: string): IndentNow | null => {
    const f = files.get(path);
    if (!f) return null;
    if (f.chosen) return { indent: f.chosen, by: "you" };
    const said = reader?.indentByRules(f.rules, f.found, f.lang);
    if (said) return { indent: said, by: "project" };
    return f.found && !alwaysTabs(f.lang) ? { indent: f.found, by: "file" } : { indent: defaultIndent(f.lang), by: "language" };
  };
  const put = (path: string, effects: StateEffect<unknown>) => {
    const v = ed.active() === path ? ed.view() : null, st = ed.states().get(path);
    if (v) v.dispatch({ effects }); else if (st) ed.states().set(path, st.update({ effects }).state);
  };
  const apply = (path: string) => {
    const f = files.get(path), is = now(path);
    if (f && is) put(path, indentCompartment.reconfigure(indentExtension({ indent: is.indent, lang: f.lang })));
    ed.changed();
  };
  const rule = (path: string): boolean => {
    const f = files.get(path);
    if (!f || !reader) return false;
    const next = path.startsWith("draft:") ? undefined : reader.rulesFor(path, (dir) => configs.get(dir)?.config ?? null);
    if (JSON.stringify(next) === JSON.stringify(f.rules)) return false;
    f.rules = next;
    return true;
  };

  return {
    start(path, text, lang) {
      files.set(path, { lang, found: detectIndent(text, lang) });
      rule(path);
      return indentExtension({ indent: now(path)?.indent ?? defaultIndent(lang), lang });
    },
    again(path, text, lang) {
      const f = files.get(path);
      if (!f) return;
      f.lang = lang; f.found = detectIndent(text, lang);
      apply(path);
    },
    now,
    choose(path, indent) { const f = files.get(path); if (f) { f.chosen = indent; apply(path); } },
    end(path) { files.delete(path); },
    renamed(from, to) { const f = files.get(from); if (f) { files.delete(from); files.set(to, f); rule(to); apply(to); } },
    clear() { turn++; files.clear(); configs.clear(); },
    check() {
      const folders = ed.folders();
      if (ed.taken() || (!folders.length && !configs.size)) return;
      const mine = ++turn;
      void (async () => {
        reader ??= await import("./editorconfig");
        const read = reader;
        const texts = await Promise.all(folders.map(async (dir) => [dir, await ed.read(dir ? `${dir}/${read.CONFIG_NAME}` : read.CONFIG_NAME).catch(() => null)] as const));
        if (mine !== turn) return;
        for (const dir of [...configs.keys()]) if (!folders.includes(dir)) configs.delete(dir);
        for (const [dir, text] of texts) {
          if (typeof text !== "string") configs.delete(dir);
          else if (configs.get(dir)?.text !== text) configs.set(dir, { text, config: read.parseEditorConfig(text) });
        }
        for (const path of files.keys()) if (rule(path)) apply(path);
      })().catch(() => { /* the next look tries again */ });
    },
    tidy(path, quiet) {
      const said = files.get(path)?.rules, front = ed.active() === path ? ed.view() : null, st = front?.state ?? ed.states().get(path);
      // The tabs a line of a .tsv ends with are its empty cells, not spaces left behind.
      const rules = said && /\.tsv$/i.test(path) ? { ...said, trim: false } : said;
      if (!st || !reader || !(rules?.trim || rules?.finalNewline)) return;
      const writing = new Set(quiet && front?.hasFocus ? st.selection.ranges.map((r) => st.doc.lineAt(r.head).number) : []);
      const changes = reader.tidyForSave(st.doc.toString(), rules, writing);
      if (!changes.length) return;
      if (front) front.dispatch({ changes, userEvent: "format.save" }); else ed.states().set(path, st.update({ changes, userEvent: "format.save" }).state);
    },
    eol: (path) => files.get(path)?.rules?.eol,
  };
}
