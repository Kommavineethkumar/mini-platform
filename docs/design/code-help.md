# Code help in the Editor

Errors and hints while you write code, going to where something is defined, and renaming it everywhere. It is the core half
of decision D1 (`docs/DECISIONS.md`): one generic language client in the Editor, no language in it beyond a small table of
which program to start. Research: `docs/research/ide-language-packs.md`.

## Rules

- **Nothing starts without a yes.** The first time a code file is in front in a folder, the Editor asks once: "Turn on code
  help for this folder?", naming the program and saying that it reads the folder and can run parts of the project (build
  scripts, plugins). The yes is kept per workspace and per program in the Editor's own storage, and can be taken back.
- **Nothing downloads.** Only a program already on the computer is used. When there is none, the Editor says which one is
  missing and can put the install command in Terminal, typed but not run.
- **Plain words first, exact words behind.** The program's own message is always one glance away: this is for people who
  write code too.
- **No new powers for agents.** Errors reach the Agent only when the person presses Explain or Fix, through the existing
  `ask.agent` hand-off.
- Off by default: Labs switch `labsCode`, name "Code help". With it off nothing is loaded.

## Pieces

| Piece | Where |
| --- | --- |
| Start in the workspace folder, stop when unused | `host.service` `start` `{workspace: true, unusedStopMs}` (`crates/mini-host/src/service.rs`) |
| Which program for which file | `apps/editor/src/code/servers.ts` (data only) |
| JSON-RPC over the helper's socket | `apps/editor/src/code/rpc.ts` |
| The client: documents in, answers out | `apps/editor/src/code/client.ts` |
| The yes per folder | `apps/editor/src/code/consent.ts` |
| Life cycle in the Editor | `apps/editor/src/code/useCodeHelp.ts` |
| Marks, hover, suggestions in the text | `problems/problemsField.ts` (shared) and `apps/editor/src/code/codeField.ts` |
| Plain words | `apps/editor/src/code/words.ts` |

## Host additions

`start` takes two more fields, for `transport: "stdio"` and `"tcp"` alike:

- `workspace: true`: the helper's working folder is the caller's workspace folder instead of `${dataDir}`, and the answer's
  `service.workspace` is its absolute path (a language program needs it in `initialize`). Allowed only when the app also
  holds `host.fs` with a `${workspace}` root; otherwise `forbidden`. No folder: `forbidden` with
  `detail.reason: "no_workspace_folder"`, as `host.fs` answers.
- `unusedStopMs` (stdio only, 5 000 to 600 000): the host ends the helper once no socket has been open for that long, from
  the start and after each close. A pane that goes away without saying so leaves no program behind.

## Client interface

Paths are workspace-relative, positions are offsets-free `{line, col}` (0-based line, 0-based UTF-16 column).

```ts
interface Pos { line: number; col: number }
interface Range { from: Pos; to: Pos }
interface Place { path: string | null; /** absolute, for a file outside the workspace */ abs: string; range: Range }
interface Diagnostic { range: Range; severity: "error" | "warning" | "hint"; message: string; code?: string; source?: string; unused?: boolean }
interface TextChange { range: Range; text: string }
interface FileChanges { path: string; changes: TextChange[] }
interface CodeClient {
  readonly status: CodeStatus;           // starting | loading (percent?, words?) | ready | stopped | failed {message, logTail}
  can(what: "hover" | "definition" | "typeDefinition" | "references" | "rename" | "complete" | "fixes" | "format" | "symbols" | "signature"): boolean;
  open(path: string, lang: string, text: string): void; change(path: string, text: string): void; saved(path: string): void; close(path: string): void;
  diagnostics(path: string): Diagnostic[]; onDiagnostics(fn: (path: string) => void): () => void;
  hover(path, pos): Promise<Hover | null>;
  definition(path, pos): Promise<Place[]>;
  references(path, pos): Promise<Place[]>;
  prepareRename(path, pos): Promise<{ range: Range; name: string } | null>;
  rename(path, pos, name): Promise<{ files: FileChanges[]; left: string[] /* outside the workspace, or file moves we do not do */ }>;
  complete(path, pos, trigger?): Promise<Completion[]>;
  fixes(path, range, diagnostics): Promise<{ title: string; files: FileChanges[]; preferred: boolean }[]>;
  format(path, options): Promise<TextChange[]>;
  dispose(): void;
}
```
