# Saying where a file is used (`file.uses`)

When a person looks at a file in Files, small tabs under it can show which of **your** app's things point at that file, and take them there. When they rename or move the file, your links can follow. This is a Labs feature of Files ("Where a file is used"), off until a person turns it on.

Apps that answer today: Notes (notes that show, link to, cite or name the file) and Recipes (routines that run on it).

It works like [`kept.items`](kept-items.md): your worker answers headlessly, and Files calls it through Mini's dispatcher. The shapes, limits and parsers live in `@mini/sdk/fileUses`.

## `<ns>.file.used.v1`

`"sideEffect": "none"`, `"handler": "worker"`, your own action namespace in front. Files finds it by its id.

```ts
// input: 1 to 50 paths in the workspace, as Files writes them. A folder stands for everything in it.
{ paths: string[] }
// output
{ uses: { path: string;                       // the file it points at: one that was asked about, or one inside an asked folder
          id: string; title: string;          // your thing: a note, a routine
          how: "shows" | "names" | "runs";    // drawn there, named there, or something runs on it
          line?: string;                      // the one line that names it, plain text, at most 200 characters
          open: { view: string; params?: object } }[];  // YOUR view, at that place; params at most 1 KB of JSON
  total: number;                              // how many THINGS in all, each counted once
  noun?: { one: string; many: string } }      // what they are called when counted: "note", "notes"
```

At most 100 rows, the most useful first. Nothing points there: `{ uses: [], total: 0 }`.

## `<ns>.file.moved.v1` (optional)

`"sideEffect": "local"`, `"handler": "worker"`. Input `{ moves: { from, to }[] }`, 1 to 200; `from` and everything in it is at `to` now. Output `{ changed: number, noun? }`, how many things you changed.

Files' permission names each of these actions by its exact id, because it changes something. A new app that answers it needs its id added there; until then Files asks your app where a file is used and does not tell it about moves.

## Rules

* **Answer only Files, acting for the person.** Which files a person's private things name is nobody else's to know. Check it with `isFilesActor(ctx.actor, ctx.task)`: answer anyone else `NO_FILE_USES`, and refuse a move with `notFiles()`.
* **Read the input with the parsers.** `parseFileUsedInput` and `parseFileMoves` return null for anything out of bounds. Refuse a bad move whole with `fileMovesInvalid()`; never do part of it.
* **Change exact references and nothing else.** If a word may be the file's name or may be just a word, leave it.
* **A call may come twice.** Doing it again must change nothing. The parser refuses moves that would.
* **Save the way your app always saves**, so versions, sync and open views hold. Text a person is typing is theirs.
* **Leave shared things alone.** A path of the person's workspace must not reach a team that did not have it.

```ts
import { NO_FILE_USES, fileMovesInvalid, isFilesActor, movedPath, notFiles, parseFileMoves, parseFileUsedInput } from "@mini/sdk/fileUses";

"mine.file.used.v1"(input, ctx) {
  const ask = isFilesActor(ctx.actor, ctx.task) ? parseFileUsedInput(input) : null;
  return ask ? usesOf(ask.paths) : NO_FILE_USES;
},
"mine.file.moved.v1"(input, ctx) {
  if (!isFilesActor(ctx.actor, ctx.task)) throw notFiles();
  const moves = parseFileMoves(input);
  if (!moves) throw fileMovesInvalid();
  return follow((path) => movedPath(path, moves));   // the new path, or null when the move does not concern it
},
```
