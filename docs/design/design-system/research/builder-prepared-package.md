# Builder: "Prepared for you" and "Open X in the Builder?" (BLD-20 steps 3-4)

Status: researched, not built. Far more than ~150 lines, and two of the three pieces do not exist yet.

## What exists today
- `ui/shell/src/frame/BuilderDialog.tsx` + `commands.ts` open the Builder through `openView`. No package, no parameter.
- `POST /api/v1/packages/inspect {path}` (`crates/mini-host/src/api.rs`, `inspect_package`) returns `appId, name, version, publisher, sha256, capabilities` for an absolute path. Reusable as is.
- Nothing in `crates/mini-host` or `apps/agent/src` writes or lists agent-made `.minipkg` files. The word "prepared" in `updates.rs` means the catalogue's prepared entries, unrelated.
- The Builder keeps drafts in its own KV store (`apps/builder/src/core/persist.ts`, `Store`), keyed by blueprint/project. `main.tsx` reads no launch parameter and no bridge message. `core/zip.ts` can unzip (`unzipStored`, `indexZip`), but nothing turns a manifest + files back into a `Draft`.

## What it needs
1. **Who writes the package.** The agent needs a tool (or a Builder "Ship" export by the agent) that builds a `.minipkg` and drops it in one known folder, e.g. `<data>/prepared/<appId>-<version>.minipkg`, plus a small sidecar `<same>.json` (`createdAt`, `by: "agent"`, `request` sentence). Host owns the folder so the path is trusted.
2. **Host routes** (`crates/mini-host/src/api.rs`, new `prepared.rs`):
   - `GET /api/v1/packages/prepared` -> newest first `[{file, path, appId, name, version, createdAt, capabilities}]`, built by listing the folder and reusing the `inspect_package` body (extract it to a function). Rust tests: empty folder, two files ordered, corrupt file skipped, path never outside the folder.
   - `POST /api/v1/packages/prepared/open {file}` (optional) -> returns the package files as `{path: text}` so the Builder needs no fs grant.
3. **Shell.** `state/builder.ts` fetches the latest on opening; `BuilderDialog` shows the "Prepared for you" card (name, version, `PermissionLines` / `reviewLines` from `pages/library`) and then "Open <file> in the Builder?" with Cancel / Open. Open passes `{prepared: file}` as a launch parameter through `openView`.
4. **Builder.** Read the launch parameter in `main.tsx` (or a bridge message), fetch the files, and add `core/import.ts`: manifest + `view`/`worker` sources -> `Draft` (inverse of `generate.ts`), saved as a new draft via `Store`. Unknown manifests must fall back to the Code pane with a Problems list, not fail.

## Order
Host folder + list route + tests, then agent tool, then Builder importer (the biggest piece), then shell dialog.
