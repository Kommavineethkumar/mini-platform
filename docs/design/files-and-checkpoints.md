# Files and checkpoints

`dev.mini.files` is Mini's workspace file browser and bounded local rewind store. The UI is a presentation layer: all filesystem reads, writes, searches, path checks and checkpoint mutations run through the worker actions. The same `files.*.v1` actions serve the UI, Agent, MCP and CLI callers, and every filesystem operation uses `host.fs` with the active `${workspace}` root.

## Data flow

- `files.list.v1` lists a single directory and returns file metadata plus an explicit blocked-path marker. Git metadata and hidden files are omitted by default.
- `files.search.v1` walks at most eight folder levels and 2,000 files, reads only text-sized candidates, and observes a caller byte budget capped at 5 MB. Binary and unreadable files are skipped. With `since` or `until` it lists only files last changed in that time, newest first, and needs no words (the launcher's "files changed today").
- `files.read.v1` makes bounded previews for plain text, code, Markdown, JSON, delimited text and HTML text. Images, binary data and oversize files return metadata, never unbounded content. With `source: true` the text comes along exactly as it was read (`preview.source`), a table's too, for a caller that edits it under the `revision`.
- `files.write.v1` creates a checkpoint of an existing file before the write unless the caller opts out. The UI uses this action for edits too.
- `files.checkpoint.*` create, list, diff and restore snapshots. Restore takes a safety checkpoint of the current file before replacing it.
- Recent file records, workspace-relative bookmarks, checkpoint records and snapshot text live in the app's workspace-scoped `storage.kv` namespace.

## Open places in Mini's sidebar

Each Files view that shows a file or folder the person chose has one row in Mini's sidebar, and each row has its own view (`src/openPlaces.ts`, over `@mini/sdk/openItems`). The row's key is the file's path, or the folder's path with a `/` after it; a view is opened on a place with `{ path }` or `{ folder }`. Moving around in a view, a rename and a move keep the same row under its new name. The top folder, with no file or only the one Files opened by itself, is home and has no row. Closing a row with unsaved edits asks first.

Mini lets hidden views go to save memory. On `lifecycle discarding` Files keeps an unsaved edit in `storage.kv` (`files:draft:<hash of the path>`, `src/draftKeep.ts`), never in the file, and brings it back when the file is opened again. If the file changed meanwhile, saving still stops at the conflict. The copy is deleted once the edit is saved or discarded.

## Off-limits paths

`src/policy.ts` normalizes paths to workspace-relative segments and rejects NUL bytes, drive or outside absolute paths, and every `..` segment. It blocks credential stores and private key material including `.ssh`, `.gnupg`, `.aws`, `.kube`, `.config/gcloud`, `Library/Keychains`, `Application Support/Mini`, `.local/share/mini`, token and credential directories, `.env*`, `*.pem` and `*.key`. Directory rows may still be shown with a blocked badge so the person can understand why access is refused; reads, searches, writes, bookmarks and checkpoints stop at the guard. `host.fs` independently confines resolved paths to the granted workspace root.

## Checkpoint retention and rewind

Snapshots are keyed by a content hash and shared when identical content is checkpointed again. Each file snapshot is limited to 2 MB, the store retains at most 100 checkpoint records and 20 MB of checkpoint payload, and pruning evicts least-recently-created records first. Once an evicted snapshot has no remaining record, its content key is removed. Checkpoint diffs are line-based and capped at 600 lines per side and 1,200 emitted lines. These limits are intentionally conservative for worker memory and storage.

Agent H15 rewind integration contract: callers capture the checkpoint id returned by `files.write.v1` or `files.checkpoint.create.v1` alongside the turn/run that performed the edit. To rewind a turn, the Agent lists or retains those ids, presents the file path and before/after diff, then invokes `files.checkpoint.restore.v1` for each approved file change. Restore itself snapshots the current version first and returns that safety checkpoint id. A future host-level run ledger may store `{runId, actionId, path, beforeCheckpointId, afterHash}`; this app does not claim to implement turn-level tab restoration or an atomic multi-file transaction.

A change that waits for a yes is held against what its card showed: when the file or note says something else once the yes is in, nothing is written, and the agent reads it again. The copy Undo goes back to is read before the question, so it would otherwise be from before the person's own words.

Undo under a reply and "Go back" put a file back to its first copy and check it against the last one. When a copy in between shows words that none of the agent's changes wrote (the person's own edit, a command), going back takes those too: the plan's step says so (`between` in `RewindPlanStep`), the question before Undo and the go-back window say it before the press, and Redo brings it back, since the last copy holds it.

Agent change sets (`apps/agent/src/core/change-set.ts`): a dry run's proposed `editor.write.v1` writes become one change set. Every file is read once to record its before-text and hash, and the whole set goes to the Editor's review (`editor.open.v1`, one review per file, ids `<changeSetId>:<n>`). Rejecting writes nothing. Approving writes the files one at a time, in order. Before each write the file is re-read and must still hash to what the proposal saw. The apply stops at the first conflict or failed write, and the files already written are put back through the same conflict-checked restore that rewind uses (`restoreSnapshots`). A file the restore cannot put back stays `applied` in the record. The record (`ChangeSetRecord`) lists every file's outcome (`applied`, `reverted`, `failed`, `conflict`, `left`, `untouched`) and keeps what it wrote, with `atomic: false`. Its summary always says it was applied one file at a time, not as one transaction. A revert checks every written file first. If any file was changed by someone else since the apply, nothing is put back (`revert_blocked`), and the record keeps its writes so the revert can run again once the conflict is resolved. Files the set created are reported `left`, because the Editor has no delete action. The record is returned to the caller and is not stored yet.

The change set is kept on the run record (`Run.changeSet`: the proposal, the latest record, and `applyingSince` while an apply or revert is under way), so the write set and every file's outcome survive a reload and a revert still works after reopening. The run view's Change set card (`src/ui/ChangeSetCard.tsx`) lists the exact write set with a "Not atomic" label and shows each file's outcome. If an apply or revert was cut off before its record was saved, the card says which files it reached is not known and blocks further writes until the person checks.

## Parser boundary

The first release uses bounded UTF-8 previews and no native document parser dependencies. Phase 2 can add native Rust document extraction for PDF (`lopdf`), spreadsheets (`calamine`) and DOCX (ZIP plus XML), behind a host service or a versioned document-preview action. Those parsers must retain byte, page/row and execution-time limits, treat embedded strings as untrusted data, and preserve the current policy guard before dispatch.

## Two folders side by side

In a folder's More menu, behind More…. The code is in `apps/files/src/twofolders/`; `App.tsx` only draws `two.view` in place of its own header, list and preview.

- **A job** goes one item at a time through Files' own actions (`jobs.ts`) in the one runner that Files has (`pick/useJobs.ts`), so it has that runner's progress, stop and Undo. Each step keeps what takes it back, and one Undo runs them newest first. A copied folder is whole or not there: a stop or a failure part way moves what was copied to Trash and brings back what it replaced.
- **What differs** comes from `files.folders.compare.v1`. A copy does not keep the time of its file, so two files of one size with different times are read and compared byte by byte. Pairs found the same are remembered by path, size and time. What was not read within 45 seconds is said to be not known, never to be the same.
- **Make them match** writes each file with `files.folders.put.v1` and the state both files had when they were compared: one that changed since is left alone and named. What is replaced goes to Trash first. Extras go to Trash only when the person asks.
- What it showed last is kept on the device for each workspace, under `files:two-folders`.
