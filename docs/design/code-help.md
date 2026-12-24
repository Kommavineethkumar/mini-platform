# Code help in the Editor

Errors and hints while you write code, going to where something is defined, and renaming it everywhere. It is the core half
of decision D1 (`docs/DECISIONS.md`): one generic language client in the Editor, no language in it beyond a small table of
which program to start. Research: `docs/research/ide-language-packs.md`.

## Rules

- **Nothing starts without a yes.** The first time a code file is in front in a folder, the Editor asks once: "Turn on code
  help for this folder?", naming the program and saying that it reads the folder and can run parts of the project (build
  scripts, plugins). The yes is kept per workspace and per program in the Editor's own storage, and can be taken back.
- **Nothing downloads.** Only a program already on the computer is used. When there is none, the Editor says which one is
  missing and can put the install command in Terminal, typed but not run (`open.terminal` with `command`). rustup's stand-in for a
  tool that is not installed is told from the tool before anything is asked: `host.service` `probe` reads rustup's own files
  (`absent: true`) and runs nothing.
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
| Starting a program through Mini | `apps/editor/src/code/programs.ts` (`createStdioHelper` of the SDK) |
| Life of the programs, the open texts, places in the text | `apps/editor/src/code/engine.ts` (`CodeEngine`, no screen) |
| The Editor's side of it | `apps/editor/src/code/useCodeHelp.ts`; all but this file is one lazy chunk (`lazyCode.ts`) |
| Marks, hover, suggestions in the text | `problems/problemsField.ts` (shared) and `apps/editor/src/code/codeField.ts` |
| Plain words for messages; types, documentation and repairs' names made easier to read | `apps/editor/src/code/words.ts`; `tidy.ts` |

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
// The full and current types are in apps/editor/src/code/types.ts.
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

## As built (2026-12-24)

- **Going further from here.** `code.engine?.client()` (the hook's `engine`, `engine.ts`) gives `{client, path, view}` for the
  file in front, with the program's copy of the text brought up to date first, or null when there is no program. Ask
  `client.can("definition")` before showing a control. `posIn`, `offsetIn`, `rangeIn` and `changesIn` (engine.ts) turn places
  into offsets of a CodeMirror text and back; `applyChanges` (text.ts) does it for a string. Lines in the protocol end with
  `\n` whatever the disk has: a file that is not open must keep its own line endings when a rename writes it.
- **Late answers.** Hover, places, fixes and the like give null or an empty list when the text changed meanwhile; `rename` and
  `format` throw a sentence for the person. Suggestions are kept, because typing on is the usual case.
- **Nothing may change a file by itself.** `workspace/applyEdit` is always refused, and a fix that is a command of the
  program's own ("Install a package") or that touches another file too is not offered.
- **Nothing downloads.** TypeScript's automatic types, cargo's network, rustup's automatic installs and Go's proxy are turned
  off in `servers.ts`. A program's own launcher is outside our reach (the `pyright` from pip fetches its other half at first run).
- **Projects below the folder.** Programs find these themselves, but rust-analyzer only one level down: the nearest
  `Cargo.toml` (or the `[workspace]` above it) of each open file is given to it by name.
- **rust-analyzer is asked** for its mistakes (`textDocument/diagnostic`) after each edit: only listened to, on a busy computer it
  kept showing one that had been put right. The same mistake from it and from rustc is shown once.
- **Changes on disk.** The Editor passes on what it sees in the folders it watches (the open files' own, the top one and the
  open ones of the tree, twelve at most). TypeScript and rust-analyzer watch the rest themselves, but rustc's own messages are
  renewed only by a save or a change in a watched folder. pyright does not watch, and gopls asks its client to: after a change
  in a folder that is not watched they may need an edit or Restart.
- **Keys.** F8 and Shift+F8 as before; ⌘. the preferred fix; Alt+Enter goes to the open card's buttons; F1 what a name is
  (⌘K is Mini's own), F1 again goes into the card; ⌘⇧Space the parameters of a call.
- **Beside Run and fix** (`src/run`). F8 is one walk through both, in the order of the text (`stopsNow`). A mistake the last run and
  the program both name (`sameMistake`: its words, or the compiler's number) is Code help's: one line under it, one card with the
  repairs, one stop; the run keeps its number in the margin and its row in the results. One card is open at a time.
- **Beside Errors from your last run** (`src/runerrors`), which tells of a command typed in Terminal. The same rule: a mistake that Code help
  or a run started here also names is theirs (`twinOf`), and the line keeps the last run's mark in the margin. F8 goes through all of it
  (`run/stops.ts`), then to the next file the run named; a press on "Last run: 2 errors" goes through that run's alone.
- **Beside Go to where a name is defined** (`src/names`). F12, F2 and ⌘T are that lab's, and it counts as on while Code help is. While the program is ready its hover is
  the only card the pointer gets, also with ⌘ held; the cards of the two labs asked for from the keyboard take each other's place.
- **The status bar.** The state is the last thing in it, so it stays where it is: the sign for code with a full dot (ready), a ring
  (at work) or a "!" (stopped), and in words where there is room. In a narrow pane indentation, language and line count go first; then the count of changes, and last the caret's place while a run has something to say. With the last run of Terminal in it these go in a pane of the usual width already, and "Saved" in a narrow one.
- **One card for one place.** Messages of the same source about the same range are one problem. Places that belong to it (`related`) stand
  in its card, each a press to go there; rust-analyzer's copies of them as hints are dropped. The preferred repair leads, one more stands
  beside it, and "all of them" is only offered when it changes more than this one (`arrange` in `problems/list.ts`).
- **What is counted.** Errors and warnings. Unused code only when the project makes it an error, and then it is underlined too.
- **What a yes says.** The question names the program and what runs: for TypeScript the project's own copy when the folder has one at its
  top, as the program itself looks for it, else the one on this computer.
- **Suggestions.** Names that are there in every file (`far` in `servers.ts`, by the program's own sorting) come last, and with up to three
  letters only those that begin with them are shown.
- **Exact answers for names** (`src/names/exact.ts`, `across.ts`, `trial.ts`; `engine.exact()` hands them the program).
  - F12, ⌘-press, Alt+F12 and Shift+F12 ask the program first and wait 1.5 s. Not ready, late or without an answer, the one found by
    name is given, and the list says which it is and why. An exact list of uses that comes later is offered, not put in the way.
  - A definition outside the folder is named in words (`outside.ts`) with what the hover knows. It is not opened: `host.fs` ends at the
    workspace.
  - TypeScript runs as one program (`useSyntaxServer: "never"`): the second, quick one answers for the open file alone while the
    project is read, and that would be shown as exact.
  - Uses that give a value are marked where the program tells: `documentHighlight`, and TypeScript's own `references`.
  - A JavaScript or TypeScript file that no project includes (a test, a script) is not read by the program. Those that import the
    name from where it is defined are followed by `src/names` and listed under a heading of their own; in a rename they are ticked.
  - `{ total }` is a key and a value: TypeScript would rename both, so the half that keeps its name is written out (`{ total: sum }`).
  - Every jump, also from the uses and the rename sheet, is one of the Editor's own trail (`src/trail`): one Back for all.
  - Rename shows every place in the list of Replace in every file (`src/replace/Sheet.tsx`) and is done by the same guarded job, with an
    Undo of its own, also under More. A name of one file alone, with nothing to look over, changes at once. Comments, texts and the
    same word in other files are listed under it and not ticked. A file that would have to move (a Rust module) is named, not moved.
  - Before that the ticked places are tried out: the program's copies get the new texts (`didOpen`, `didChange`, never the disk), its
    mistakes are asked for before and after (`mistakes()`: a pull, or TypeScript's own question), and the uses of the new name are
    compared with those of the old one, which finds a name that is taken where no mistake shows it. Every copy gets its text back in a
    `finally`, also when it is stopped. rust-analyzer does not report every mistake this way (names that are not found, for one); the
    comparison covers those. More than 40 files, or 30 seconds, and it says that it could not check.
  - "Ask the Agent" hands the exact list over through `ask.agent`, prefilled and not sent. There is no new action.
- **Checks.** `apps/editor/test/code/`: a pretend program, the real ones where they are installed, and a real Mini host with
  `MINI_E2E_BINARY` and `MINI_E2E_PACKAGES` set (`realHost.test.ts`).
