// Code help (Labs, `labsCode`): what the Editor asks of a language program, in its own words. The protocol's words stay in
// client.ts. Paths are workspace-relative; a position is a 0-based line and a 0-based UTF-16 column. docs/design/code-help.md.

export interface Pos { line: number; col: number }
export interface Range { from: Pos; to: Pos }
export interface Place { path: string | null; /** Absolute, for a file outside the workspace. */ abs: string; range: Range }
export type Severity = "error" | "warning" | "hint";
export interface Diagnostic { range: Range; severity: Severity; message: string; code?: string; source?: string; /** Code nothing uses: drawn faded. */ unused?: boolean; /** Places that belong to it. */ related?: Related[] }
export interface Related { place: Place; message: string }
export interface TextChange { range: Range; text: string }
export interface FileChanges { path: string; changes: TextChange[] }

/** A name's card: pieces in the order the program gave them. Everything in it is text from another program, never markup to trust. */
export interface Hover { parts: ({ kind: "code"; lang: string; text: string } | { kind: "markdown" | "text"; text: string })[]; range?: Range }

export interface Completion {
  label: string;
  /** CodeMirror's names for kinds: function, method, class, interface, type, enum, constant, variable, property, keyword, namespace, text. */
  kind: string;
  detail?: string;
  /** What typing is matched with, when it is not the label. */
  filter?: string;
  /** What goes in, and whether it is a snippet in the protocol's own syntax (snippet.ts). */
  insert: string;
  snippet: boolean;
  /** What it takes the place of; without one, the word before the caret. */
  range?: Range;
  /** Smaller comes first. */
  rank: number;
  preselect: boolean;
  /** One of the names that are there in every file (the language's and the browser's own), not of this file or project. */
  far?: true;
  deprecated: boolean;
  docs?: Hover["parts"];
  /** Edits elsewhere in the file (an import), when they are known without asking again. */
  also?: TextChange[];
}
export interface CompletionList { items: Completion[]; /** More typing should ask again. */ incomplete: boolean }
export interface CompletionMore { detail?: string; docs?: Hover["parts"]; also: TextChange[] }

export interface Signature { label: string; /** The part of `label` for the argument being written. */ active?: { from: number; to: number }; docs?: Hover["parts"]; /** Which of how many. */ at: number; of: number }
export interface Fix { title: string; files: FileChanges[]; preferred: boolean }
export interface RenameResult { files: FileChanges[]; /** Outside the workspace, or file moves that are not done here. */ left: string[] }
export interface FormatOptions { tabSize: number; insertSpaces: boolean }

export type CodeStatus =
  | { phase: "starting" }
  | { phase: "loading"; percent?: number; words?: string }
  /** `note`: the program runs but says something is wrong with the project. */
  | { phase: "ready"; note?: string }
  | { phase: "stopped" }
  | { phase: "failed"; message: string; logTail: string };

export type CodeAbility = "hover" | "definition" | "typeDefinition" | "references" | "rename" | "complete" | "fixes" | "format" | "symbols" | "signature";
export interface AskOptions { signal?: AbortSignal }
export interface FileEvent { path: string; kind: "created" | "modified" | "removed" }

/**
 * One language program, for one workspace folder. Questions are answered about the text last given with `open` or `change`.
 * An answer that comes after the text it was about has changed is dropped (null or an empty list); a rename or a tidy-up
 * throws instead, with a sentence for the person, because "nothing to do" would be untrue.
 */
export interface CodeClient {
  readonly status: CodeStatus;
  onStatus(fn: (status: CodeStatus) => void): () => void;
  can(what: CodeAbility): boolean;
  /** What a person typing these characters should set off, as the program said. */
  readonly triggers: { complete: readonly string[]; signature: readonly string[] };

  /** `lang` is the protocol's language id (servers.ts `languageId`). */
  open(path: string, lang: string, text: string): void;
  change(path: string, text: string): void;
  saved(path: string): void;
  close(path: string): void;
  isOpen(path: string): boolean;
  /** Files something other than this Editor pane wrote. */
  filesChanged(events: readonly FileEvent[]): void;
  /** The files that mark the projects the open files belong to (`crates/a/Cargo.toml`; servers.ts `projectOf`). */
  setProjects(marks: readonly string[]): void;
  /** The last lines the program sent as its log, oldest first. */
  log(): string[];

  /** Always for the text as it is now: what the program said earlier moves along with the edits since. */
  diagnostics(path: string): Diagnostic[];
  onDiagnostics(fn: (path: string) => void): () => void;

  hover(path: string, pos: Pos, options?: AskOptions): Promise<Hover | null>;
  definition(path: string, pos: Pos, options?: AskOptions): Promise<Place[]>;
  typeDefinition(path: string, pos: Pos, options?: AskOptions): Promise<Place[]>;
  references(path: string, pos: Pos, options?: AskOptions): Promise<Place[]>;
  /** Null when what is there can't be renamed. */
  prepareRename(path: string, pos: Pos, options?: AskOptions): Promise<{ range: Range; name: string } | null>;
  rename(path: string, pos: Pos, name: string, options?: AskOptions): Promise<RenameResult>;
  complete(path: string, pos: Pos, trigger?: string, options?: AskOptions): Promise<Completion[]>;
  completeList(path: string, pos: Pos, trigger?: string, options?: AskOptions): Promise<CompletionList>;
  /** The documentation and the import of one suggestion, asked for when it is looked at or taken. */
  completionMore(item: Completion, options?: AskOptions): Promise<CompletionMore>;
  signature(path: string, pos: Pos, options?: AskOptions): Promise<Signature | null>;
  fixes(path: string, range: Range, diagnostics: readonly Diagnostic[], options?: AskOptions): Promise<Fix[]>;
  format(path: string, options: FormatOptions, ask?: AskOptions): Promise<TextChange[]>;
  /** The mistakes in an open text as it is this moment, asked for and waited for. Null when this program can't be asked. */
  mistakes(path: string, options?: AskOptions): Promise<Diagnostic[] | null>;
  /** Which of the places a name is used at give it a value, as far as the program tells. `pos` is one of them. */
  writes(path: string, pos: Pos, places: readonly Place[], options?: AskOptions): Promise<Place[]>;
  /** Ask the program to end, and let go of it. */
  dispose(): Promise<void>;
}
