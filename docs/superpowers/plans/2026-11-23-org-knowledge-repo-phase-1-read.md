# Organisation knowledge repository, phase 1 (Read) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An org owner connects a git repository to the portal, the portal clones and indexes it, and members browse, search and read the entries they are allowed to see in the Portal app.

**Architecture:** The portal shells out to the `git` program against one bare clone per organisation under `<data>/knowledge/`. A sync job (on connect, on "Sync now", every 5 minutes) fetches, works out folder rules from `ACCESS` files and `mini-knowledge.json`, and writes an index into the portal's SQLite database. Every read route answers from the index and never starts git.

**Tech Stack:** Rust (`crates/mini-portal`: axum, tokio with the `process` feature, rusqlite with bundled FTS5), the system `git` program (2.31 or newer), Preact + vitest (`apps/portal`).

**Spec:** `docs/superpowers/specs/2026-11-23-org-knowledge-repo-design.md` (phase 1 of its "Phases" section). Read sections 1 to 5, 9 and 11 before starting.

## Global Constraints

- No new crates and no new npm packages. Use what `crates/mini-portal/Cargo.toml` and `apps/portal/package.json` already list.
- Read routes never start git. Git runs only inside the sync job, one job at a time per organisation.
- Git is never run through a shell. Credentials go through the environment, never in the URL or the arguments.
- An entry is at most 256 KB (262,144 bytes). The fetch interval is 5 minutes (300 s).
- `share` defaults to `portal`. An `ACCESS` file replaces the rules above it; it does not merge.
- No repository row, no fetch timer and no index rows until an organisation connects a repository.
- Phase 1 changes `crates/mini-portal` and `apps/portal` only. No change to `crates/mini-host`, the Agent app or `docs/CONTRACT.md`.
- Each task touches at most 5 files. After each task: `cargo test -p mini-portal` for Rust tasks, `pnpm -C apps/portal typecheck && pnpm -C apps/portal test` for Portal app tasks. Stop for review after each task.
- Lint is the repository's ratchet, not `-D warnings`: `tools/gate.sh --fast` (Biome plus the clippy counts in `tools/lint-baseline.json`). New code adds no warnings; the baseline is not re-recorded in this plan. Rust is pinned to 1.99.1 by `rust-toolchain.toml`.
- User-facing text uses "organisation" and plain words, as the Portal app does today.

## Not in this plan (later phases of the spec)

Writing of any kind (proposals, the portal creating a repository with no remote, attaching an unmatched folder, writing `mini-knowledge.json`), client sync (`GET /sync`), agent actions, onboarding pins in the client, drafts, capture, and the per-member cache of readable folders (it belongs with `GET /sync` in phase 2, which is the hot path).

## Calls this plan makes (the spec left them open)

1. **Remote forms.** `https://host/path` (no user, password, query or fragment), `ssh://[user@]host[:port]/path`, the short form `user@host:path` (stored as `ssh://user@host/path`), and `local:<name>` meaning `<data>/knowledge/local/<org id>/<name>` where `<name>` matches `[a-z0-9][a-z0-9._-]{0,63}`. Nothing else. `local:` exists so a portal operator can serve a repository from the portal's own disk, and so tests need no network. (Amended during Task 5: the organisation's id is part of the path, so one organisation's owner cannot connect a repository placed there for another.)
2. **SSH key.** `sshKey` is a file name, not a path: the file must sit in `<data>/knowledge/keys/<org id>/` (amended during Task 5: one folder per organisation, so one organisation cannot use a key placed there for another). An org owner on a shared portal must not be able to point at any file on the machine. (Amended during Task 5: an ssh address is refused without `sshKey`, and the git runner never lets ssh read the portal user's own keys, agent or `~/.ssh/config`. A changed url or branch also deletes the organisation's index rows in the same transaction, so an empty `indexed_commit` always means an empty index.)
3. **Org owners read everything.** Whoever holds the repository credential can read the repository anyway, so access files cannot shut out an org owner or a portal operator.
4. **Guests.** A guest matches `workspace:`, `project:`, their email and `role:guest`, but not `org` and not the default for `org/`. Fail closed for people outside the company.
5. **Files outside the layout.** Only `*.md` under `org/` and `workspaces/` are entries. Everything else is listed as skipped with a reason.
6. **Folder scope lives on the folder row**, not on each entry, so re-attaching a folder rewrites one row.
7. **An entry's own `share` is stored as written (or NULL).** The effective value is worked out when read, so changing a folder's default needs no entry rewrite.
8. **A valid deeper `ACCESS` file replaces a broken one above it**, the same as it replaces a valid one.
9. **`knowledge.updated` carries only the commit**, never paths, because it goes to every member.
10. **No live push to the Portal app in phase 1.** The portal sends `knowledge.updated`, but the host turns portal events into `portal.invalidate` only for the areas it knows (`effects_of` in `crates/mini-host/src/portal.rs:1072` skips the rest), and phase 1 does not change the host. The Knowledge section re-reads when the app becomes visible, when a sync it was watching ends, and on a Refresh button. The host mapping lands in phase 2 with the other host changes.

## Review Focus

1. A repository path such as `org/../../x.md`, `.git/config`, an absolute path, or a name with a newline: never indexed, never used to build a file path, listed as skipped. (Task 2)
2. A member reads or searches an entry in a folder they cannot read: the answer is "Entry not found." and search returns nothing from it, including through the snippet. (Task 8)
3. The token appears nowhere: not in `GET /repo`, not in `lastError`, not in the audit detail, not in logs, not in the process arguments. (Tasks 1, 5)
4. The remote is unreachable or the branch is gone: browse, search and read keep answering from the index, and status says since when. (Task 6)
5. A search box input with FTS syntax in it (`"`, `*`, `OR`, `NEAR(`, a lone `-`): treated as plain words, never an SQL or FTS error. (Task 8)

---

## File Structure

| File | Responsibility |
| --- | --- |
| `crates/mini-portal/src/knowledge/mod.rs` | Module root, constants, re-exports |
| `crates/mini-portal/src/knowledge/git.rs` | The only code that runs `git` |
| `crates/mini-portal/src/knowledge/layout.rs` | Paths, folder scope, manifest, front matter (pure) |
| `crates/mini-portal/src/knowledge/access.rs` | `ACCESS` parsing and who-may-do-what (pure) |
| `crates/mini-portal/src/knowledge/indexer.rs` | Turns a commit into index changes |
| `crates/mini-portal/src/knowledge/jobs.rs` | One sync job per organisation, the timer |
| `crates/mini-portal/src/store/knowledge.rs` | `KnowledgeTx` trait and row types |
| `crates/mini-portal/src/store/sqlite/knowledge.rs` | Schema and SQLite side |
| `crates/mini-portal/src/service/knowledge.rs` | Permission checks and JSON shapes |
| `crates/mini-portal/src/http/knowledge.rs` | Routes |
| `crates/mini-portal/tests/knowledge.rs` | End-to-end tests against a real fixture repository |
| `apps/portal/src/knowledge.ts` (+ `.test.ts`) | Types, normalising, status wording |
| `apps/portal/src/sections/Knowledge.tsx` | The Knowledge section |

Constants in `knowledge/mod.rs`:

```rust
pub const MAX_ENTRY_BYTES: usize = 256 * 1024;
pub const MAX_ACCESS_BYTES: usize = 16 * 1024;
pub const FETCH_INTERVAL_SECS: u64 = 300;
pub const GIT_TIMEOUT_SECS: u64 = 120;
pub const MIN_GIT: (u32, u32) = (2, 31);
pub const HEAD_REF: &str = "refs/mini/head";
pub const MAX_SKIPPED_SHOWN: i64 = 200;
pub const MAX_QUERY_CHARS: usize = 200;
pub const SEARCH_LIMIT: i64 = 20;      // default; the most a caller may ask for is 50
pub const CHUNK_ENTRIES: usize = 200;  // per write transaction
pub const CHUNK_BYTES: usize = 8 * 1024 * 1024;
```

---

### Before Task 1: bring the branch up to date

The branch is 17 commits behind `main`. Those commits add the merge gate (`tools/gate.sh`), the lint baseline and the pinned Rust toolchain; none touches `crates/mini-portal`, `apps/portal`, `docs/PORTAL_API.md`, `docs/DECISIONS.md` or `docs/DISTRIBUTION.md`.

- [ ] **Step 1:** `git merge main` — expected: no conflicts.
- [ ] **Step 2:** `tools/gate.sh --fast` — expected: every step `PASS`. A step that fails here was failing before this plan: record it and stop.

---

### Task 1: The git runner

**Files:**
- Create: `crates/mini-portal/src/knowledge/mod.rs`, `crates/mini-portal/src/knowledge/git.rs`
- Modify: `crates/mini-portal/src/lib.rs` (add `pub mod knowledge;`)
- Test: unit tests at the bottom of `git.rs`

**Interfaces:**
- Produces:

```rust
pub enum Remote { Https { url: String, username: String, token: Option<String> }, Ssh { url: String, key: Option<PathBuf>, known_hosts: PathBuf }, Local { path: PathBuf } }
pub struct TreeItem { pub path: String, pub oid: String, pub size: u64 }
pub struct Change { pub path: String, pub deleted: bool }
pub struct LastChange { pub commit: String, pub author: String, pub at_ms: i64 }
pub struct GitError { pub message: String, pub unreachable: bool }   // message is safe to show and at most 300 chars

pub async fn version() -> Option<(u32, u32)>;                         // None when git is missing
pub async fn fetch(clone: &Path, remote: &Remote, branch: &str) -> Result<String, GitError>;  // the new commit id
pub async fn ls_tree(clone: &Path, commit: &str) -> Result<Vec<TreeItem>, GitError>;
pub async fn changed(clone: &Path, old: &str, new: &str) -> Result<Option<Vec<Change>>, GitError>;  // None: old is not in the clone
pub async fn read_blob(clone: &Path, oid: &str, max: usize) -> Result<Option<Vec<u8>>, GitError>;   // None: larger than max
pub async fn last_change(clone: &Path, commit: &str, path: &str) -> Result<LastChange, GitError>;
```

- [ ] **Step 1: Write the failing tests** in `git.rs` (`#[tokio::test]`, each makes a source repository in a `tempfile::tempdir()` by running `git init`, `git -c user.name=T -c user.email=t@example.test commit`, then uses `Remote::Local`):

```rust
// fetch_then_ls_tree_lists_files_with_sizes: two files committed; ls_tree returns both paths with byte sizes.
// changed_reports_added_modified_and_deleted: second commit edits a.md, deletes b.md, adds c.md
//   -> [("a.md", false), ("b.md", true), ("c.md", false)] in any order.
// changed_is_none_for_an_unknown_old_commit: changed(clone, "0123456789abcdef0123456789abcdef01234567", new) == Ok(None).
// read_blob_refuses_over_the_limit: a 300 KB file with max = MAX_ENTRY_BYTES -> Ok(None).
// last_change_gives_author_name_and_time: author == "T", at_ms within a minute of now.
// a_missing_branch_is_an_error_that_is_not_unreachable: fetch(.., "nope") -> Err with unreachable == false.
// a_missing_local_path_is_unreachable: Remote::Local to a path that does not exist -> Err with unreachable == true.
// the_token_is_not_in_the_arguments: build_fetch(&Remote::Https{token: Some("s3cr3t-token-123")..}, ..)
//   returns (args, env); no arg contains "s3cr3t"; env has GIT_CONFIG_KEY_0 == "http.extraHeader".
// a_file_named_like_an_option_is_listed_not_obeyed: commit a file named "--upload-pack=x.md"; ls_tree returns it.
```

- [ ] **Step 2: Run** `cargo test -p mini-portal knowledge::git` — expected: does not compile (module missing).

- [ ] **Step 3: Implement `git.rs`.** One private `async fn run(clone: Option<&Path>, args: &[OsString], env: &[(String, String)]) -> Result<Vec<u8>, GitError>` that every public function goes through, and a private `fn build_fetch(remote, branch) -> (Vec<OsString>, Vec<(String, String)>)` so the test can inspect it. Fixed behaviour of `run`:
  - `tokio::process::Command::new("git")`, `kill_on_drop(true)`, `stdin(Stdio::null())`, wrapped in `tokio::time::timeout(GIT_TIMEOUT_SECS)`.
  - `env_clear()`, then only: `PATH` (copied), `HOME` (the clone's parent), `GIT_TERMINAL_PROMPT=0`, `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL=/dev/null` (`NUL` on Windows), `GIT_ASKPASS=`, `LC_ALL=C`, plus the caller's `env`.
  - Leading arguments on every call: `-c core.hooksPath=/dev/null -c credential.helper= -c protocol.allow=never -c protocol.https.allow=always -c protocol.ssh.allow=always` (`protocol.file.allow=always` instead of the two above for `Remote::Local`), then `--git-dir <clone>`.
  - Paths and revisions are always passed after `--`.
  - `fetch`: `git init --bare` when the directory is missing, then `fetch --no-tags --prune --no-recurse-submodules <url> +refs/heads/<branch>:refs/mini/head`, then `rev-parse refs/mini/head`.
  - Token: env `GIT_CONFIG_COUNT=1`, `GIT_CONFIG_KEY_0=http.extraHeader`, `GIT_CONFIG_VALUE_0=Authorization: Basic <base64(username:token)>`.
  - SSH: env `GIT_SSH_COMMAND=ssh -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=<known_hosts> [-i <key>]`.
  - `ls_tree`: `ls-tree -r -z --long <commit>`. `changed`: `cat-file -e <old>^{commit}` first (failure gives `Ok(None)`), then `diff --name-status -z --no-renames <old> <new>`. `read_blob`: `cat-file -s` then `cat-file blob`. `last_change`: `log -1 --format=%H%x00%an%x00%ct <commit> -- <path>`.
  - `GitError.unreachable` is true when stderr contains any of: `Could not resolve host`, `Connection refused`, `Connection timed out`, `unable to access`, `does not appear to be a git repository`, `Could not read from remote repository`, or on timeout. `message` is the last non-empty stderr line that is not one of git's closing hint lines (a line starting `Please make sure you have the correct access rights`, the line `and the repository exists.`, a line starting `hint:`), with any `Authorization:` value removed, cut to 300 chars; `git failed` when no line remains (amended after Task 6: the hint tail told the owner nothing; the first `fatal:` line is not used because for a local repository it carries the portal machine's data path).

- [ ] **Step 4: Run** `cargo test -p mini-portal knowledge::git` — expected: 9 passed.

- [ ] **Step 5: Commit** — `git commit -m "Knowledge repository: the git runner (fixed arguments, credentials in the environment, time limit)"`

---

### Task 2: Layout, manifest and front matter

**Files:**
- Create: `crates/mini-portal/src/knowledge/layout.rs`
- Modify: `crates/mini-portal/src/knowledge/mod.rs`
- Test: unit tests at the bottom of `layout.rs`

**Interfaces:**
- Produces:

```rust
pub fn safe_path(p: &str) -> bool;
pub enum Place { Org, Workspace { ws: String }, Project { ws: String, project: String } }   // folder names, not ids
pub fn place_of(dir: &str) -> Option<Place>;          // None: outside org/ and workspaces/<w>/
pub enum FileKind { Entry, Access, Manifest, Skipped(&'static str) }
pub fn classify(path: &str, size: u64) -> FileKind;
pub fn is_captured(path: &str) -> bool;               // any path segment equals "_captured"
pub struct Manifest { pub version: u32, pub name: String, pub workspaces: Vec<ManifestFolder> }
pub struct ManifestFolder { pub folder: String, pub id: String, pub name: String, pub projects: Vec<ManifestFolder> }
pub fn parse_manifest(bytes: &[u8]) -> Result<Manifest, String>;
pub struct EntryDoc { pub title: String, pub kind: String, pub share: Option<String>, pub pin: Option<String>, pub url: Option<String>, pub body: String }
pub fn parse_entry(path: &str, bytes: &[u8]) -> Result<EntryDoc, &'static str>;   // Err("not_text")
```

- [ ] **Step 1: Write the failing tests:**

```rust
// safe_path: true for "org/links/vpn.md"; false for "", "/etc/x.md", "org/../x.md", "org//x.md", ".git/config",
//   "org/.gitmodules", "org/a\nb.md", "org\\x.md", a path of 513 bytes, a path with a NUL.
// place_of: "org" and "org/links" -> Org; "workspaces/engineering" and "workspaces/engineering/guides" -> Workspace{ws:"engineering"};
//   "workspaces/engineering/projects/billing-api/x" -> Project{ws:"engineering", project:"billing-api"};
//   "", "workspaces", "workspaces/engineering/projects", "docs" -> None.
// classify: ("org/a.md", 10) Entry; ("org/A.MD", 10) Entry; ("org/ACCESS", 10) Access; ("ACCESS", 10) Access;
//   ("mini-knowledge.json", 10) Manifest; ("org/a.md", 262_145) Skipped("too_large"); ("org/logo.png", 10) Skipped("not_markdown");
//   ("README.md", 10) Skipped("outside_layout"); ("org/../a.md", 10) Skipped("bad_path"); ("org/ACCESS", 16_385) Skipped("too_large").
// is_captured: "workspaces/e/_captured/2026-11-23.md" true; "org/captured.md" false.
// parse_manifest reads {"version":1,"name":"Acme","workspaces":[{"folder":"engineering","id":"w1","name":"Engineering",
//   "projects":[{"folder":"billing-api","id":"p1","name":"Billing API"}]}]}; version 2 -> Err; not JSON -> Err.
// parse_entry, the spec's example front matter: title "Connecting to the VPN", kind "link", url Some("https://vpn.acme.test"),
//   share Some("client"), pin Some("onboarding"), body starts after the closing "---" line; the trailing "# ..." comments are dropped.
// parse_entry with no front matter: share None, kind "note", title from the first "# Heading" line.
// parse_entry with no heading either: path "org/how-we_release.md" -> title "how we release".
// parse_entry fails closed: kind "wiki" -> "note"; share "public" -> Some("portal"); pin "home" -> None; url "javascript:alert(1)" -> None.
// parse_entry with an opening "---" and no closing one in the first 40 lines: the whole file is the body.
// parse_entry on invalid UTF-8 or bytes containing a NUL -> Err("not_text").
```

- [ ] **Step 2: Run** `cargo test -p mini-portal knowledge::layout` — expected: does not compile.

- [ ] **Step 3: Implement.** Front matter is read by hand (no YAML crate): `key: value` lines between two `---` lines; value trimmed, anything from ` #` on dropped, one pair of surrounding quotes removed; unknown keys ignored. `kind` is one of `note`, `link`, `runbook`, `decision`, `handover`. `url` must start with `http://` or `https://` and be at most 2,048 chars. Titles are cut to 200 chars.

- [ ] **Step 4: Run** `cargo test -p mini-portal knowledge::layout` — expected: all pass.

- [ ] **Step 5: Commit** — `git commit -m "Knowledge repository: layout, manifest and entry front matter"`

---

### Task 3: The access file and who may do what

**Files:**
- Create: `crates/mini-portal/src/knowledge/access.rs`
- Modify: `crates/mini-portal/src/knowledge/mod.rs`, `crates/mini-portal/src/perm.rs`
- Test: unit tests at the bottom of `access.rs`; one added to the tests in `perm.rs`

**Interfaces:**
- Consumes: `layout::Place`; `perm::{Roles, allowed, collab_role, Perm, OrgPolicy, TargetKind}`; `model::{OrgRole, WsRole, ProjectRole}`.
- Produces in `perm.rs`: `Perm::ManageKnowledge` (same arm as `Perm::ManageOrg`: org owners and admins) and `Perm::ReadKnowledge` (same arm as `Perm::ReadOrg`: any active member).
- Produces in `access.rs`:

```rust
pub enum Name { Org, Workspace(String), Project(String), Email(String), Role(String) }   // as written in the file
pub struct AccessFile { pub read: Option<Vec<Name>>, pub propose: Option<Vec<Name>>, pub approve: Option<Vec<Name>>, pub share: Option<String> }
pub fn parse(text: &str) -> Result<AccessFile, String>;

#[derive(Serialize, Deserialize, Clone, PartialEq)] #[serde(tag = "k", content = "v", rename_all = "lowercase")]
pub enum Who { Default, Org, Workspace(String), Project(String), Email(String), Role(String) }   // ids, lower-case email
#[derive(Serialize, Deserialize, Clone, PartialEq)]
pub struct Rules { pub read: Vec<Who>, pub propose: Vec<Who>, pub approve: Vec<Who>, pub share: String }
impl Rules { pub fn layout_default() -> Rules }   // read, propose, approve = [Default]; share = "portal"

pub struct Ids { pub workspaces: HashMap<String, String>, pub projects: HashMap<(String, String), String> }   // folder name(s) -> id
pub fn resolve(file: &AccessFile, here: Option<&Place>, ids: &Ids) -> Result<Rules, String>;

#[derive(Clone, Copy, PartialEq)] pub enum ScopeKind { Org, Workspace, Project, None }
pub struct Folder { pub scope: ScopeKind, pub ws_id: Option<String>, pub project_id: Option<String>, pub rules: Rules, pub fault: bool }
pub struct Caller { pub user_id: String, pub email: String, pub is_operator: bool, pub org: Option<OrgRole>, pub policy: OrgPolicy,
                    pub ws: HashMap<String, WsRole>, pub project: HashMap<String, ProjectRole> }
#[derive(Clone, Copy)] pub enum Act { Read, Propose, Approve }
pub fn can(c: &Caller, f: &Folder, act: Act) -> bool;
```

- [ ] **Step 1: Write the failing tests:**

```rust
// parse, the spec's example: read [Workspace("engineering")], propose [Workspace("engineering")],
//   approve [Email("priya@acme.test"), Role("admin")], share Some("portal"). "#" lines and blank lines are ignored.
// parse errors (each Err names the line number): an unknown keyword "write x"; a keyword twice; "share public"; "share" with two values;
//   "read" with no names; a name "team:x"; "role:boss" (not one of owner admin manager developer approver member guest viewer);
//   "workspace:" with nothing after it; more than 64 names on a line; text over 16 KB.
// parse lower-cases emails and accepts "project:engineering/billing-api".
// resolve: Workspace("engineering") -> Who::Workspace("w1") through ids; Project("billing-api") inside Place::Workspace{ws:"engineering"}
//   -> Who::Project("p1"); the same name with here == Some(&Place::Org) -> Err; an unknown workspace folder -> Err.
// resolve: a file with only "approve role:admin" -> read [Default], propose [Default], approve [Role("admin")], share "portal".
// resolve: a file with "read org" and no propose line -> propose equals read.
// can, layout defaults (c = member of workspace w1, org role Member):
//   Org folder: Read true, Propose true, Approve false.   Workspace w1: Read true, Approve false.   Workspace w2: Read false.
//   A workspace admin of w1: Approve true on w1 and on project p1 (collab_role "manager"). A project manager of p1: Approve true on p1 only.
// can: org owner -> true for every act on every folder, including fault == true and ScopeKind::None.
// can: org admin (not owner) -> false on fault == true and on ScopeKind::None.
// can: a caller with org == None and is_operator == false -> false everywhere, even where rules say Role("viewer").
// can: a guest who is in w1 reads w1; the same guest does not read the Org folder by default, nor a folder whose rule is [Org];
//   reads a folder whose rule is [Role("guest")] or [Email(their address)].
// can: Email matches without regard to case.
// perm.rs: allowed(member, Perm::ReadKnowledge) true; allowed(member, Perm::ManageKnowledge) false; allowed(admin, Perm::ManageKnowledge) true.
```

- [ ] **Step 2: Run** `cargo test -p mini-portal knowledge::access` — expected: does not compile.

- [ ] **Step 3: Implement.** `can` checks in this order and stops at the first that decides:
  1. Not an operator and no org role: false.
  2. Operator or `OrgRole::Owner`: true.
  3. `f.fault` or `f.scope == ScopeKind::None`: false.
  4. Build `Roles` for this folder from the caller (`org`, `policy`, `is_operator`, `workspace = c.ws.get(ws_id)`, `project = c.project.get(project_id)`, `target` from `f.scope`). True if any `Who` in the list for `act` matches:
     - `Default`, for Read and Propose: Org scope means an org member who is not a guest; Workspace means `allowed(&roles, Perm::ViewWorkspace)`; Project means `allowed(&roles, Perm::ViewProject)`. For Approve: `collab_role(&roles)` is `owner` or `admin`, or also `manager` in a Project scope.
     - `Org`: an org member who is not a guest.
     - `Workspace(id)` / `Project(id)`: `allowed` with `Perm::ViewWorkspace` / `Perm::ViewProject` on roles built for that id.
     - `Email(e)`: equals `c.email`.
     - `Role(r)`: equals `collab_role(&roles)`.

- [ ] **Step 4: Run** `cargo test -p mini-portal knowledge::access && cargo test -p mini-portal perm` — expected: all pass.

- [ ] **Step 5: Commit** — `git commit -m "Knowledge repository: ACCESS files and the read, propose and approve check"`

---

### Task 4: The index tables

**Files:**
- Create: `crates/mini-portal/src/store/knowledge.rs`, `crates/mini-portal/src/store/sqlite/knowledge.rs`
- Modify: `crates/mini-portal/src/store/mod.rs` (declare the module; add `knowledge::KnowledgeTx` to the supertraits of `Tx` at line 67), `crates/mini-portal/src/store/sqlite.rs` (declare the module; append `Migration { name: "knowledge_index", hooks: &[], sql: knowledge::SCHEMA }` to `MIGRATIONS`)
- Test: unit tests at the bottom of `sqlite/knowledge.rs`, opening `SqliteBackend::open(&dir.join("portal.db"), 1)` in a temp dir and going through `Store::write`

**Interfaces:**
- Produces (`store/knowledge.rs`), modelled on `store/doc_review.rs`:

```rust
pub struct KnRepo { pub org_id: String, pub config: Value, pub indexed_commit: Option<String>, pub folders_digest: Option<String>,
                    pub last_sync_at: Option<i64>, pub last_error: Option<String>, pub last_error_at: Option<i64>,
                    pub unreachable_since: Option<i64>, pub updated_by: String, pub updated_at: i64 }
pub struct KnFolder { pub org_id: String, pub path: String, pub scope_kind: String, pub scope_id: Option<String>, pub ws_id: Option<String>,
                      pub rules: Value, pub rules_from: String, pub fault: Option<String>, pub commit_id: String }
pub struct KnEntryHead { pub path: String, pub folder: String, pub title: String, pub kind: String, pub share: Option<String>,
                         pub pin: Option<String>, pub url: Option<String>, pub commit_id: String, pub author: String, pub updated_at: i64 }
pub struct KnEntry { pub org_id: String, pub head: KnEntryHead, pub body: String }
pub struct KnHit { pub head: KnEntryHead, pub snippet: String }

pub trait KnowledgeTx {
    fn kn_repo(&mut self, org_id: &str) -> MiniResult<Option<KnRepo>>;
    fn kn_put_repo(&mut self, r: &KnRepo) -> MiniResult<()>;
    fn kn_delete_repo(&mut self, org_id: &str) -> MiniResult<()>;                 // the repo row and every index row of the org
    fn kn_connected_orgs(&mut self) -> MiniResult<Vec<String>>;
    fn kn_replace_folders(&mut self, org_id: &str, rows: &[KnFolder]) -> MiniResult<()>;
    fn kn_folders(&mut self, org_id: &str) -> MiniResult<Vec<KnFolder>>;
    fn kn_upsert_entry(&mut self, e: &KnEntry) -> MiniResult<()>;
    fn kn_delete_entry(&mut self, org_id: &str, path: &str) -> MiniResult<()>;
    fn kn_entry(&mut self, org_id: &str, path: &str) -> MiniResult<Option<KnEntry>>;
    fn kn_entries_in(&mut self, org_id: &str, folder: &str) -> MiniResult<Vec<KnEntryHead>>;   // title order
    fn kn_search(&mut self, org_id: &str, folders: &[String], fts: &str, limit: i64) -> MiniResult<Vec<KnHit>>;
    fn kn_set_skipped(&mut self, org_id: &str, path: &str, reason: Option<&str>) -> MiniResult<()>;   // None removes
    fn kn_skipped(&mut self, org_id: &str, limit: i64) -> MiniResult<(Vec<(String, String)>, i64)>;   // (path, reason), total
    fn kn_counts(&mut self, org_id: &str) -> MiniResult<(i64, i64)>;               // entries, folders
    fn kn_scope_roles(&mut self, org_id: &str, user_id: &str) -> MiniResult<Vec<(MemberScope, String, String)>>;   // scope, id, role
}
```

- Tables (`SCHEMA`, every statement `IF NOT EXISTS`): `knowledge_repo(org_id PRIMARY KEY REFERENCES orgs ON DELETE CASCADE, ...)`; `knowledge_folders(org_id, path, ..., PRIMARY KEY(org_id, path))`; `knowledge_entries(id INTEGER PRIMARY KEY, org_id, path, folder, ..., body TEXT NOT NULL, UNIQUE(org_id, path))` with an index on `(org_id, folder)`; `knowledge_skipped(org_id, path, reason, PRIMARY KEY(org_id, path))`; `knowledge_fts` as `fts5(title, body, content='knowledge_entries', content_rowid='id', tokenize='unicode61 remove_diacritics 2')` kept in step by the three standard external-content triggers (after insert, after delete, after update).
- `kn_search`: `WHERE knowledge_fts MATCH ?` joined to `knowledge_entries` on `rowid = id`, `org_id = ?`, `folder IN (SELECT value FROM json_each(?))`, ordered by `bm25(knowledge_fts, 4.0, 1.0)`, snippet `snippet(knowledge_fts, 1, '', '', '…', 24)`.
- `kn_scope_roles`: one `UNION ALL` over `workspace_members` and `project_members`, limited to the org.

- [ ] **Step 1: Write the failing tests:**

```rust
// repo_round_trips_and_delete_clears_the_org: put, read back equal; add a folder, an entry and a skipped row; kn_delete_repo;
//   kn_repo None, kn_folders empty, kn_entry None, kn_counts (0, 0), kn_skipped total 0; another org's rows untouched.
// upsert_replaces_by_path_and_search_follows: upsert "org/vpn.md" with body "old tunnel"; upsert again with body "new gateway";
//   search "tunnel" -> 0 hits; search "gateway" -> 1 hit; delete -> 0 hits.
// search_stays_inside_the_folders_given: entries in "org" and "workspaces/engineering" both containing "release";
//   kn_search(org, &["org".into()], "\"release\"", 20) returns only the one in "org"; with an empty folder list returns nothing.
// search_stays_inside_the_org: the same word indexed for org A and org B; searching A never returns B's path.
// title_outranks_body: "release" in one entry's title and another's body; the title match comes first.
// replace_folders_swaps_the_whole_set; skipped_reports_total_beyond_the_limit (3 rows, limit 2 -> 2 rows, total 3).
// scope_roles_lists_workspace_and_project_memberships_of_one_org_only.
// the_migration_runs_twice: open the same database file a second time without error.
```

- [ ] **Step 2: Run** `cargo test -p mini-portal store::sqlite::knowledge` — expected: does not compile.
- [ ] **Step 3: Implement** the trait for `SqliteTx<'_>` in `sqlite/knowledge.rs`, following `sqlite/p32_doc_review.rs`.
- [ ] **Step 4: Run** `cargo test -p mini-portal store::sqlite` — expected: all pass, including the existing migration tests.
- [ ] **Step 5: Commit** — `git commit -m "Knowledge repository: index tables and full-text search"`

---

### Task 5: Connecting a repository

**Files:**
- Create: `crates/mini-portal/src/service/knowledge.rs`, `crates/mini-portal/src/http/knowledge.rs`, `crates/mini-portal/tests/knowledge.rs`
- Modify: `crates/mini-portal/src/service/mod.rs` (declare the module), `crates/mini-portal/src/http.rs` (declare `mod knowledge;` beside line 3334 and `.merge(knowledge::routes())` beside line 692)

**Interfaces:**
- Consumes: `KnowledgeTx`, `Perm::ManageKnowledge`, `service::{find_org, audit}`, `git::Remote`.
- Produces:

```rust
pub fn repo_view(tx: &mut dyn Tx, user: &User, org_key: &str, git_ok: bool, syncing: bool) -> MiniResult<Value>;
pub fn put_repo(tx: &mut dyn Tx, user: &User, org_key: &str, body: &Value, knowledge_root: &Path) -> MiniResult<Value>;
pub fn delete_repo(tx: &mut dyn Tx, user: &User, org_key: &str) -> MiniResult<String>;   // the org id, so the route can remove the clone
pub fn remote_of(config: &Value, knowledge_root: &Path) -> MiniResult<(git::Remote, String)>;   // remote, branch
```

- Routes: `GET`, `PUT`, `DELETE /orgs/{org}/knowledge/repo`, all `Perm::ManageKnowledge`.
- `PUT` body: `{"url", "branch"?, "username"?, "token"?, "sshKey"?}`. `branch` defaults to `main`, 1 to 200 chars, no spaces, no `..`, not starting with `-`. `username` defaults to `x-access-token`. `token` follows the provider-key rule in `service/gateway.rs:237`: absent keeps the stored one, `null` or `""` removes it, a string replaces it and must be 8 to 512 characters without spaces. `token` and `sshKey` together is an error. URL forms are in "Calls this plan makes", 1 and 2.
- `GET` answer:

```json
{"available": true, "connected": true, "syncing": false,
 "repo": {"url": "https://git.acme.test/acme/knowledge.git", "branch": "main", "username": "x-access-token",
          "auth": "token", "tokenSet": true, "tokenHint": "…1234", "sshKey": null},
 "indexedCommit": null, "lastSyncAt": null, "lastError": null, "unreachableSince": null,
 "counts": {"entries": 0, "folders": 0}, "skipped": [], "skippedTotal": 0, "faults": [], "unattached": []}
```

  Not connected: `{"available": true, "connected": false}`. Git missing or older than 2.31: `"available": false, "reason": "git 2.31 or newer was not found on the portal machine."`, and `PUT` is refused with that sentence.
- Audit: `knowledge.repo.connect` and `knowledge.repo.disconnect`, target kind `knowledge`, target id the org id, detail `{"url", "branch", "auth"}`.

- [ ] **Step 1: Confirm how provider keys are stored (spec, "Decided by you", 1).** Run a portal with `--seed-demo`, save a provider key `sk-plain-check-12345678` through `PUT /orgs/{org}/gateway`, stop it, then run `strings <data>/portal.db | grep -c sk-plain-check-12345678`. A count above 0 confirms plain text. Write one dated line with the result under "Decided by you" in the spec. The token in this task is stored the same way whichever the answer is; encrypting both stays separate work.

- [ ] **Step 2: Write the failing tests** in `tests/knowledge.rs` (`mod common; use common::*;`). A helper `fixture(p: &TestPortal, name: &str, files: &[(&str, &str)]) -> PathBuf` creates `<data>/knowledge/local/<org id>/<name>` (the data folder is `p._dir.as_ref().unwrap().path()`), runs `git init -b main`, writes the files and commits them as author `Fixture`. A helper `commit(repo: &Path, files: &[(&str, Option<&str>)])` writes or deletes files and commits.

```rust
// an_owner_connects_and_the_token_never_comes_back: PUT {"url":"https://git.acme.test/acme/k.git","token":"ghp_abcdefgh1234"} as w.op -> ok;
//   GET shows tokenSet true, tokenHint "…1234", auth "token"; the whole GET body as a string does not contain "ghp_abcdefgh";
//   the audit row's detail does not either; a second PUT without "token" keeps tokenSet true; PUT with "token": null clears it.
// only_owners_and_admins_manage_the_repository: GET and PUT as c.rahul -> forbidden; DELETE as c.rahul -> forbidden.
// urls_are_checked: each of these is refused with invalid input: "http://git.acme.test/x.git", "https://user:pw@git.acme.test/x.git",
//   "https://git.acme.test/x.git?a=1", "file:///etc", "/etc/passwd", "local:../x", "local:UPPER", "ext::sh -c id", "-oProxyCommand=x".
// the_short_ssh_form_is_stored_as_ssh: PUT url "git@github.com:acme/k.git" -> GET shows "ssh://git@github.com/acme/k.git".
// ssh_keys_are_names_not_paths: "sshKey": "../../etc/id" and "/root/.ssh/id_ed25519" refused; "deploy_key" refused while
//   <data>/knowledge/keys/<org id>/deploy_key does not exist, accepted once the file is there.
// a_branch_cannot_look_like_an_option: branch "-x", "a b", "a..b" refused.
// disconnect_removes_the_connection: DELETE -> GET shows connected false.
```

- [ ] **Step 3: Run** `cargo test -p mini-portal --test knowledge` — expected: fails with 404 on the routes.
- [ ] **Step 4: Implement** the service and routes. `http/knowledge.rs` follows `http/p32_document_review.rs`. Until Task 6 lands, pass `git_ok = git::version().await` checked against `MIN_GIT`, and `syncing = false`.
- [ ] **Step 5: Run** `cargo test -p mini-portal --test knowledge` — expected: 7 passed.
- [ ] **Step 6: Commit** — `git commit -m "Knowledge repository: connect, view and disconnect (token masked like provider keys)"`

---

### Task 6: Indexing a commit, and the sync job

**Files:**
- Create: `crates/mini-portal/src/knowledge/indexer.rs`, `crates/mini-portal/src/knowledge/jobs.rs`
- Modify: `crates/mini-portal/src/knowledge/mod.rs`, `crates/mini-portal/src/http.rs` (`Inner` at line 43 gains `pub(crate) knowledge: Arc<knowledge::jobs::Jobs>`, built in `PortalState::new` from `blobs.parent().join("knowledge")`), `crates/mini-portal/src/http/knowledge.rs`
- Test: `crates/mini-portal/tests/knowledge.rs`

**Interfaces:**
- Consumes: everything from Tasks 1 to 5; `Tx::workspaces_for_org`, `Tx::projects_for_workspace`.
- Produces:

```rust
// indexer.rs
pub struct OrgShape { pub workspaces: Vec<(String /*id*/, String /*slug*/, String /*name*/)>, pub projects: Vec<(String /*id*/, String /*ws id*/, String, String)> }
pub fn folders(org_id: &str, commit: &str, tree: &[git::TreeItem], manifest: Option<&layout::Manifest>,
               access: &HashMap<String /*dir*/, Result<access::AccessFile, String>>, shape: &OrgShape) -> Vec<KnFolder>;
pub fn digest(rows: &[KnFolder]) -> String;   // sha256 hex of the rows without commit_id

// jobs.rs
pub struct Jobs { /* git version, root dir, one tokio Mutex per org, the set of orgs running */ }
impl Jobs {
    pub fn new(root: PathBuf) -> Self;
    pub async fn git_ok(&self) -> bool;                       // probed once, then remembered
    pub fn root(&self) -> &Path;
    pub fn running_now(&self) -> HashSet<String>;             // amended during Task 7: a copy, taken before the status read
    pub fn start(self: &Arc<Self>, store: Store, org_id: String) -> bool;   // false: one is already running
    pub async fn run(&self, store: &Store, org_id: &str) -> MiniResult<()>;
    pub async fn forget(&self, org_id: &str);                 // waits for the org's job, then deletes its clone
}
```

- Route added: `POST /orgs/{org}/knowledge/repo/sync` (`Perm::ManageKnowledge`): calls `start` and answers with `repo_view` (so `"syncing": true`). `PUT /repo` now calls `start` after saving. `DELETE /repo` calls `forget`. `GET /repo` now reports the real `syncing`.
- `folders` rules:
  - One row for the root (`""`), one for every directory that holds a file or is `org`, a workspace folder or a project folder.
  - A workspace or project folder is matched to an id in this order: the manifest's id, if that id exists in this organisation; else a workspace or project whose slug equals the folder name; else one whose name equals it without regard to case. No match gives `scope_kind = "none"` on that folder and everything under it. Amended during Task 6: a `mini-knowledge.json` that exists but is over `MAX_ENTRY_BYTES` or does not parse is a fault on the root row (`""`) whose message names the file; while it is broken no workspace or project folder is matched at all, not even by name; `org/` is unaffected; there is no `bad_manifest` skip reason. A repository with no manifest file keeps matching by name.
  - A folder's rules come from the nearest `ACCESS` at or above it; with none, `Rules::layout_default()`. An `ACCESS` that fails `parse` or `resolve` sets `fault` (the message) on its own folder and on those below it, until a deeper valid `ACCESS`. Amended during Task 6: an `ACCESS` file over `MAX_ACCESS_BYTES` is a fault in the same way and is never recorded as a skipped file. The sync picks `ACCESS` files and the manifest by name and place, whatever size `layout::classify` reports for them.
  - Folders under `_captured` get share `portal` whatever the rules say.
- `run`, in order, holding the org's lock:
  1. Read the repo row; none means return.
  2. `git::fetch` into `<root>/clones/<org_id>.git`. On error: one write transaction sets `last_error`, `last_error_at`, and `unreachable_since` (only when the error is `unreachable` and the field is empty); return `Ok`.
  3. `ls_tree`; read `mini-knowledge.json` and each `ACCESS` blob; read the org's workspaces and projects in a read transaction; build `folders` and its `digest`.
  4. Files to index: everything when `indexed_commit` is empty or `git::changed` gives `None`; otherwise the changed paths. For each, `layout::classify`: an entry is read with `read_blob`, parsed, and stamped with `last_change`; a deleted path is removed from entries and from skipped; anything skipped is recorded with its reason. An entry that fails `parse_entry` is recorded as skipped `not_text` and removed from entries.
  5. Write order (amended during Task 6; this replaces the first wording, under which new entries could be served under the previous commit's rules while a run was under way). The shape is decided from the tree's sizes before any body is read.
     - A run whose work list has at most `CHUNK_ENTRIES` paths and at most `CHUNK_BYTES` in total writes everything in one transaction: removals, entries, skipped rows, `kn_replace_folders` when the digest differs, the repo row (`indexed_commit`, `folders_digest`, `last_sync_at = now`, the three error fields cleared), and (only when the commit or the digest changed) the audit row `knowledge.update` with detail `{"commit": <id>, "changed": <count>}`.
     - A larger run opens with one transaction, before any body is read, that sets `indexed_commit` to NULL and changes nothing else on the row, deletes every path of the work list from entries and from skipped, and replaces the folder rows with the new ones. It then reads and writes chunk by chunk (at most `CHUNK_ENTRIES` entries or `CHUNK_BYTES` of text each, one chunk's bodies in memory at a time). The closing write sets `indexed_commit`, `folders_digest`, `last_sync_at`, clears the error fields and writes the audit row.
     - An empty `indexed_commit` therefore means "nothing indexed, or a run did not finish". The next run is a full read: every path of the tree is a candidate, and every entry path (`kn_entry_paths(org_id)`, added to `KnowledgeTx` for this) and skipped path the organisation holds that the tree does not is removed. Held paths are listed by organisation, never through folder rows.
     - Every write transaction first re-reads the repo row and stops the run if `config` or `updated_at` changed since the run started; a stopped run starts again, at most 3 times. The run never changes `config`, `updated_by` or `updated_at`.
  6. Steps 3 and 5 also run when the commit did not change, so a workspace created since the last sync attaches its folder. Step 5 is then one transaction: the folder rows only when the digest differs, the repo row so `last_sync_at` moves, and no audit row unless the digest changed.

- [ ] **Step 1: Write the failing tests** in `tests/knowledge.rs`. A helper `connect(p, c, name)` does the `PUT` with `local:<name>` and polls `GET /repo` every 50 ms for up to 10 s until `syncing` is false and `indexedCommit` is set. A helper `sync(p, c)` does `POST /repo/sync` and polls the same way until `lastSyncAt` moves.

```rust
// a_connected_repository_is_indexed: fixture with org/start-here.md, org/links/vpn.md (the spec's front matter),
//   workspaces/engineering/how-we-release.md, workspaces/engineering/projects/mini-1-4/runbook.md, README.md, org/logo.png;
//   after connect: counts.entries == 4; skipped has ("README.md","outside_layout") and ("org/logo.png","not_markdown");
//   unattached is empty (folder "engineering" matched the workspace "Engineering" by slug, "mini-1-4" the project "Mini 1.4").
// only_changed_files_are_reindexed: commit an edit to vpn.md, delete start-here.md, add org/new.md; sync; counts.entries == 4,
//   indexedCommit changed, and the audit log has a knowledge.update row whose detail.changed == 3.
// an_oversized_entry_is_listed_not_indexed: commit org/big.md of 262_145 bytes; sync; skipped has ("org/big.md","too_large").
// an_unknown_workspace_folder_is_unattached: fixture with workspaces/legal/x.md; status.unattached == ["workspaces/legal"];
//   after POST /orgs/{org}/workspaces {"name":"Legal"} and sync (no new commit), unattached is empty.
// a_broken_access_file_is_a_fault: workspaces/engineering/ACCESS containing "write everyone";
//   status.faults == [{"folder":"workspaces/engineering","message": <mentions line 1>}].
// an_unreachable_remote_keeps_the_index: connect, then rename the fixture directory away; sync;
//   status.unreachableSince is set, lastError.message is non-empty, counts.entries unchanged; rename it back; sync; unreachableSince null.
// a_deleted_branch_is_an_error_not_a_wipe: connect with branch "main", then in the fixture rename the branch to "trunk"; sync;
//   lastError set, counts.entries unchanged.
// a_rewritten_history_is_indexed_from_scratch: in the fixture, replace main with an unrelated commit (git checkout --orphan, commit,
//   git branch -M main); sync; counts.entries equals the new commit's entries.
// sync_now_while_running_starts_nothing_twice: two POST /repo/sync in a row both answer ok and status settles with one lastSyncAt.
// disconnect_removes_the_clone_and_the_index: DELETE; <data>/knowledge/clones/<org id>.git is gone; reconnecting indexes again.
// the_manifest_id_wins_over_the_name: mini-knowledge.json maps folder "eng" to the Engineering workspace id; entries under
//   workspaces/eng are attached (unattached is empty).
```

- [ ] **Step 2: Run** `cargo test -p mini-portal --test knowledge` — expected: the new tests fail (no sync route).
- [ ] **Step 3: Implement** `indexer.rs` and `jobs.rs`, and wire the routes. Git and blob reads happen outside any transaction.
- [ ] **Step 4: Run** `cargo test -p mini-portal --test knowledge` — expected: 18 passed.
- [ ] **Step 5: Commit** — `git commit -m "Knowledge repository: sync job and indexing (changed files only, faults and skipped files reported)"`

---

### Task 7: Staying current

**Files:**
- Modify: `crates/mini-portal/src/knowledge/jobs.rs`, `crates/mini-portal/src/lib.rs` (beside the offboarding sweeper at line 188), `crates/mini-portal/src/events.rs` (the action-to-kind match near line 488)
- Test: `crates/mini-portal/tests/knowledge.rs`; a unit test in `events.rs` beside its existing ones

**Interfaces:**
- Produces: `impl Jobs { pub fn ensure_timer(self: &Arc<Self>, store: Store, stop: watch::Receiver<bool>, every: Duration) -> bool }` — starts the loop at most once per portal and returns true only for the call that started it. Each tick reads `kn_connected_orgs` and calls `run` for each in turn.
- `lib.rs`: after the store opens, if `kn_connected_orgs` is non-empty call `ensure_timer` with `FETCH_INTERVAL_SECS`; also hand `Jobs` the `stop` receiver so the first successful `PUT /repo` can start it. A portal with no repository starts no timer.
- `events.rs`: `"knowledge.update" => "knowledge.updated"`, audience `Audience::Org`, data `{"commit": <id>}` and nothing else.
- Amended during Task 7:
  - The loop waits one interval before its first round; the sync on `PUT /repo` and sync-now are immediate, so a restart does not fetch every organisation at once.
  - `start` and the timer's round share one private helper, `spawn_run`, which marks the organisation running and runs its sync in its own spawned task. The round awaits each handle in turn and logs a failed or panicked run, so one organisation's failure stops neither the round nor the timer. In a release build the workspace sets `panic = "abort"`, so there a panic still ends the portal; this protection covers errors everywhere and panics in dev and test builds.
  - A round does nothing, and logs a warning, while `git_ok()` is false, the same rule connect and sync-now follow.
  - A sync-now is refused while a timer run of the same organisation is in flight, even if that run fetched before the newest push; the next round picks it up.
  - A failed `kn_connected_orgs` read at startup makes `serve` fail, like the startup reads beside it.
  - The status answer takes `running_now()` before the store read begins, so a sync that ends in between shows as still syncing for one more poll instead of "not syncing, no error yet". `is_syncing` is removed.

- [ ] **Step 1: Write the failing tests:**

```rust
// tests/knowledge.rs
// members_hear_that_knowledge_changed: open the org event stream as c.rahul with p.sse(path, token, None), the way the
//   existing event tests do; commit to the fixture; sync; a frame of type "knowledge.updated" arrives whose data has
//   "commit" and no "changed", "path" or "paths" key.
// a_portal_without_a_repository_has_no_knowledge_rows: fresh portal, world(); after 200 ms GET /orgs/{org}/audit has no knowledge.* action
//   and <data>/knowledge does not exist.
// the_timer_picks_up_a_commit_without_sync_now: (jobs.rs unit test, real clock; tokio's test-util feature is not enabled in
//   this workspace, so no paused time) build a store with one organisation the way the unit tests in store/sqlite.rs
//   (from line 4768) do, kn_put_repo a local fixture, run once, ensure_timer(.., Duration::from_millis(50)), commit to the
//   fixture, and within 5 s kn_repo(org).indexed_commit equals the new commit.
// ensure_timer_starts_once: (jobs.rs unit test) the first call returns true, the second false.
// events.rs
// knowledge_update_goes_to_the_whole_org_with_only_the_commit.
```

- [ ] **Step 2: Run** the three test targets — expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `cargo test -p mini-portal` — expected: all pass.
- [ ] **Step 5: Commit** — `git commit -m "Knowledge repository: fetch every 5 minutes and tell members when it changed"`

---

### Task 8: Browse, read and search

**Files:**
- Modify: `crates/mini-portal/src/service/knowledge.rs`, `crates/mini-portal/src/http/knowledge.rs`
- Test: `crates/mini-portal/tests/knowledge.rs`; unit tests for `fts_query` in `service/knowledge.rs`

**Interfaces:**
- Consumes: `access::{Caller, Folder, can, Act}`, `KnowledgeTx`, `Perm::ReadKnowledge`.
- Produces:

```rust
pub fn caller(tx: &mut dyn Tx, user: &User, org_id: &str) -> MiniResult<access::Caller>;   // Tx::org_member + perm::org_policy + kn_scope_roles
pub fn tree(tx: &mut dyn Tx, user: &User, org_key: &str, path: &str) -> MiniResult<Value>;
pub fn entry(tx: &mut dyn Tx, user: &User, org_key: &str, path: &str) -> MiniResult<Value>;
pub fn record_read(tx: &mut dyn Tx, user: &User, org_key: &str, path: &str) -> MiniResult<()>;
pub fn search(tx: &mut dyn Tx, user: &User, org_key: &str, q: &str, limit: Option<i64>) -> MiniResult<Value>;
pub fn fts_query(q: &str) -> Option<String>;
```

- Routes, all `Perm::ReadKnowledge`: `GET /orgs/{org}/knowledge/tree?path=`, `GET /orgs/{org}/knowledge/entries/{*path}`, `GET /orgs/{org}/knowledge/search?q=&limit=`.
- Every answer ends with `"stamp": {"commit": <indexed commit or null>, "syncedAt": <last successful sync or null>}`.
- `tree`: `{"path", "folders": [{"path", "label", "scope": {"kind", "id", "name"} | null, "canPropose", "canApprove", "fault": bool}], "entries": [<head>], "stamp"}`. A folder is listed when the caller can read it or any folder below it. Entries are listed only when the caller can read `path` itself. `label` is the workspace or project name for a scope root, `Organisation` for `org`, `Workspaces` and `Projects` for those two directories, otherwise the directory name. An unknown `path`, or one with nothing the caller may see, answers with empty lists, not an error. With no repository connected: `{"connected": false}`.
- Entry head: `{"path", "title", "kind", "share", "state", "pin", "url", "author", "updatedAt"}`. `share` is the effective value: `portal` under `_captured`, else the entry's own, else the folder's. `state` is `captured` under `_captured`, else `reviewed`.
- `entry`: `{"entry": {<head>, "text", "commit"}, "stamp"}`. Missing and not-readable both answer `MiniError::not_found("Entry not found.")`. When the effective share is `portal`, the route then runs `record_read` in a write transaction (audit action `knowledge.entry.read`, target kind `knowledge`, target id the path, detail `{"path"}`) and fails the request if that write fails. This action is not added to `events.rs`, so it reaches no stream.
- `search`: `q` is trimmed; empty or over `MAX_QUERY_CHARS` is invalid input. Readable folders are worked out first and passed to `kn_search`. Answer: `{"query", "results": [{<head>, "snippet"}], "stamp"}`. `limit` is clamped to 1..=50, default `SEARCH_LIMIT`.
- `fts_query`: split on whitespace, keep the first 8 words, wrap each in double quotes with any `"` inside doubled, add `*` after the last, join with spaces. No words gives `None`.

- [ ] **Step 1: Write the failing tests.** The fixture for these has `org/start-here.md`, `org/links/vpn.md`, `workspaces/engineering/how-we-release.md` (body mentions "release train"), `workspaces/engineering/ACCESS` (`read workspace:engineering` / `approve priya@acme.test`), `workspaces/engineering/private/ACCESS` (`read priya@acme.test`), `workspaces/engineering/private/salaries.md` (body mentions "release bonus"), `workspaces/support/macros.md`, `workspaces/engineering/_captured/2026-11-23.md`.

```rust
// a_member_browses_what_they_may_see: as c.rahul, tree "" lists "org" (label "Organisation") and "workspaces";
//   tree "workspaces" lists engineering (label "Engineering") and not support; tree "workspaces/engineering" lists
//   how-we-release.md and the folder "_captured", and does not list "private".
// someone_outside_the_workspace_sees_none_of_it: as c.outsider, tree "workspaces" lists support only;
//   tree "workspaces/engineering" has empty folders and entries; GET entries/workspaces/engineering/how-we-release.md -> not found.
// a_deeper_access_file_replaces_the_one_above: as c.rahul GET entries/workspaces/engineering/private/salaries.md -> not found
//   with the same body as a path that does not exist; as c.priya -> ok.
// search_never_leaks_through_results_or_snippets: as c.rahul search "release" -> exactly how-we-release.md;
//   as c.priya -> both; as c.outsider -> none; no result for rahul has "bonus" in its snippet.
// an_owner_reads_everything: as w.op, salaries.md -> ok.
// a_guest_reads_their_workspace_but_not_org: as c.lena, how-we-release.md -> ok; org/start-here.md -> not found.
// can_flags_follow_the_rules: for c.priya the engineering folder has canApprove true; for c.rahul canApprove false, canPropose true.
// reading_a_confidential_entry_is_audited_without_its_text: as c.priya read salaries.md; the audit log has knowledge.entry.read
//   with detail.path, and the row as a string does not contain "bonus". Reading org/links/vpn.md (share: client) writes no such row.
// captured_entries_are_marked_and_stay_on_the_portal: the _captured entry has state "captured" and share "portal".
// answers_carry_the_commit_and_sync_time: stamp.commit equals status.indexedCommit; stamp.syncedAt equals status.lastSyncAt.
// reads_work_while_the_remote_is_down: rename the fixture away, sync (fails), then tree, entry and search all still answer.
// search_input_is_plain_words: each of `"`, `*`, `a OR b`, `NEAR(a b)`, `-`, `title:x`, `a AND` answers ok (possibly empty), never 500.
// a_removed_member_reads_nothing: offboard rahul immediately; his token gets an auth error or not found on tree, entry and search.
// a_path_with_dots_is_not_found: GET entries/org/../ACCESS and entries/ACCESS -> not found.
// fts_query (unit): "vpn setup" -> "\"vpn\" \"setup\"*"; "  " -> None; "say \"hi\"" -> "\"say\" \"\"\"hi\"\"\"*"; nine words keeps eight.
```

- [ ] **Step 2: Run** `cargo test -p mini-portal --test knowledge` — expected: the new tests fail with 404.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `cargo test -p mini-portal` and `tools/gate.sh --fast` — expected: all pass, every gate step `PASS` (the clippy ratchet shows no count above the baseline).
- [ ] **Step 5: Commit** — `git commit -m "Knowledge repository: browse, read and search, checked against the access rules every time"`

---

### Task 9: Portal app, data layer

**Files:**
- Create: `apps/portal/src/knowledge.ts`, `apps/portal/src/knowledge.test.ts`
- Modify: `apps/portal/src/portal.ts`

**Interfaces:**
- Produces in `knowledge.ts`:

```ts
export type Share = "client" | "portal";
export type EntryKind = "note" | "link" | "runbook" | "decision" | "handover";
export interface Stamp { commit: string | null; syncedAt: number | null }
export interface EntryHead { path: string; title: string; kind: EntryKind; share: Share; state: "reviewed" | "captured"; pin: "onboarding" | null; url: string | null; author: string; updatedAt: number }
export interface Entry extends EntryHead { text: string; commit: string }
export interface FolderNode { path: string; label: string; scope: { kind: "org" | "workspace" | "project"; id: string | null; name: string | null } | null; canPropose: boolean; canApprove: boolean; fault: boolean }
export interface Tree { connected: boolean; path: string; folders: FolderNode[]; entries: EntryHead[]; stamp: Stamp }
export interface SearchHit extends EntryHead { snippet: string }
export interface RepoStatus { available: boolean; reason: string | null; connected: boolean; syncing: boolean; repo: { url: string; branch: string; username: string; auth: "token" | "sshKey" | "none"; tokenSet: boolean; tokenHint: string | null; sshKey: string | null } | null; indexedCommit: string | null; lastSyncAt: number | null; lastError: { at: number; message: string } | null; unreachableSince: number | null; counts: { entries: number; folders: number }; skipped: { path: string; reason: string }[]; skippedTotal: number; faults: { folder: string; message: string }[]; unattached: string[] }
export const STALE_AFTER_MS = 15 * 60_000;   // three missed fetches
export function normTree(raw: unknown): Tree;
export function normEntry(raw: unknown): Entry | null;
export function normHits(raw: unknown): { query: string; results: SearchHit[]; stamp: Stamp };
export function normStatus(raw: unknown): RepoStatus;
export function crumbs(path: string, labels: Record<string, string>): { path: string; label: string }[];
export function freshness(stamp: Stamp, now: number): "current" | "stale" | "never";
export function statusLine(s: RepoStatus, now: number): { text: string; kind: "ok" | "neutral" | "warn" | "danger" };
export function repoBody(form: { url: string; branch: string; username: string; auth: "token" | "sshKey" | "none"; token: string; sshKey: string }, had: RepoStatus["repo"]): Record<string, unknown>;
export const SKIP_REASON: Record<string, string>;
```

- Produces in `portal.ts` (beside `documentReviews` at line 694): `knowledgeRepo(org)`, `saveKnowledgeRepo(org, body)`, `disconnectKnowledge(org)`, `syncKnowledge(org)`, `knowledgeTree(org, path)`, `knowledgeEntry(org, path)`, `knowledgeSearch(org, q)`. Each path segment of an entry path is encoded on its own, so `/` stays a separator. Amended during Task 9: the segments come from `entryUrlPath(path)` in `knowledge.ts`, which first drops empty, `.` and `..` segments, so a leading or trailing `/` or a dot segment cannot make the browser resolve the request to another route.
- `statusLine` wording, first that applies: not available → the server's `reason`, danger; not connected → "No repository connected.", neutral; syncing → "Syncing…", neutral; `unreachableSince` set → "The repository has been unreachable since <time>. Showing what was last fetched.", warn; `lastError` newer than `lastSyncAt` → the message, danger; faults or unattached present → "Synced, with <n> thing(s) to look at.", warn; otherwise "Up to date as of <time>.", ok. Amended during Task 9: an error with no sync yet counts as newer; an empty error message shows "The last sync failed."; with no sync time the last line is "Up to date.".
- `repoBody`: leaves `token` out when the field is empty and one is already set; sends `token: null` when auth changes away from `token`; never sends both `token` and `sshKey`. Amended during Task 9: `url` is always sent, trimmed; `branch` and `username` are sent only when non-empty after trimming, because the server gives its defaults (`main`, `x-access-token`) only when the key is absent and refuses an empty string. `auth` is sent but the server ignores it and works the address type out from the URL.
- `SKIP_REASON`: `too_large` "Over 256 KB", `not_markdown` "Not a Markdown file", `not_text` "Not readable as text", `outside_layout` "Outside org/ and workspaces/", `bad_path` "Unsafe file name".

- [ ] **Step 1: Write the failing tests** in `knowledge.test.ts`:

```ts
// normTree drops entries with no path, turns an unknown kind into "note", an unknown share into "portal", and gives
//   { connected: false, folders: [], entries: [] } for {"connected": false}, null and a string.
// normEntry returns null without text or path.
// normStatus fills every field from {} (available false, counts zero, lists empty).
// crumbs("workspaces/engineering/projects/billing-api", { "workspaces/engineering": "Engineering", "workspaces/engineering/projects/billing-api": "Billing API" })
//   -> labels ["Knowledge", "Workspaces", "Engineering", "Projects", "Billing API"].
// freshness: syncedAt null -> "never"; 14 minutes old -> "current"; 16 minutes old -> "stale".
// statusLine: one test per branch above, in order, asserting kind and that the text matches.
// repoBody: empty token with tokenSet true -> no "token" key; switching auth from "token" to "sshKey" -> token === null and sshKey set;
//   auth "none" -> token === null and no sshKey.
// entry paths: knowledgeEntry("o", "org/a b/c#d.md") requests ".../entries/org/a%20b/c%23d.md" (stub fetch as the other portal tests do).
```

- [ ] **Step 2: Run** `pnpm -C apps/portal test knowledge` — expected: fails (module missing).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm -C apps/portal typecheck && pnpm -C apps/portal test` — expected: no type errors, all pass.
- [ ] **Step 5: Commit** — `git commit -m "Portal app: knowledge data layer"`

---

### Task 10: Portal app, the Knowledge section

**Files:**
- Create: `apps/portal/src/sections/Knowledge.tsx`
- Modify: `apps/portal/src/perms.ts` (add `"knowledge"` to `SectionId` and `{ id: "knowledge", label: "Knowledge", icon: "book", group: "org" }` to `SECTIONS`), `apps/portal/src/app.tsx` (add `knowledge: () => import("./sections/Knowledge").then((m) => m.Knowledge)` beside line 169), `apps/portal/src/perms.test.ts`

**Interfaces:**
- Consumes: everything from Task 9; `useResource` and `Async` from `kitx.tsx`; `Section` and `Empty` from `@mini/kit`.
- Produces: `export function Knowledge()`. Amended before Task 10: sections take no props (`app.tsx` `SECTION_VIEWS` is `Record<SectionId, () => Promise<ComponentType>>`); the model is `sections/Devices.tsx` (`useSession()` for the organisation and the role), not `sections/DocumentReviews.tsx`, which is a project panel.

What the section shows:
- A search box at the top (at most 200 characters). With text in it, results replace the browser: title, folder label, snippet, a "Stays on the portal" tag for `share: portal`, a "Captured, not reviewed" tag for `state: captured`.
- Without a search: breadcrumbs, then the folders, then the entries of the current folder. A folder with `fault` shows "This folder's access file could not be read. Only organisation owners can open it."
- An open entry: title, kind, author, updated time, the `url` as a link for kind `link`, and the text in a wrapped, selectable block. The Portal app has no Markdown renderer and this plan adds none; the text is shown as written.
- When `freshness` is `stale`: one line above the content, "Last fetched <time>. This may be out of date."
- For owners and admins only (the same role test the admin group uses in `perms.ts`): a "Repository" panel with `statusLine`, the connection form (URL, branch, sign-in: token / SSH key file name / none), "Sync now", "Disconnect" behind a confirm dialog from `sections/dialogs.tsx`, and the lists of faults, unattached folders ("No workspace or project matches this folder. Rename the folder to the workspace's short name.") and skipped files with `SKIP_REASON`. While `syncing` is true the panel re-reads status every 2 seconds, and re-reads the tree once when it turns false. Amended before Task 10: the role test is `isAdminRole` (owner or admin), because the server gives `ManageKnowledge` to those two only; the admin group's own test also lets approvers in. The confirm dialog is `confirmDialog` from `kitx.tsx`. A stored token is removed by choosing sign-in "SSH key" or "None" (an SSH address needs no token, so `repoBody` sends `token: null` for both); with sign-in "token" an empty field keeps the stored one, and the field says so. Amended during Task 10: the status poll runs only while the person may manage the repository, a sync is running, the last status read did not fail and the app is visible, as a chain of timers with one read in flight at most; a failed read stops it. The token field is cleared after every successful Save. Returning to the app refreshes once, and only on the change from hidden to visible. Save needs a URL, and with SSH key a key file name.
- Staying current without a live push ("Calls this plan makes", 10): a Refresh button beside the search box, and a re-read of the open folder or entry when the app becomes visible again (`mini.on("visibility", ...)`, as `session.tsx:152` subscribes).
- Not connected, for a member: `Empty` with "Your organisation has not connected a knowledge repository yet."
- Not available: `Empty` with the server's `reason`.

- [ ] **Step 1: Write the failing test** in `perms.test.ts`:

```ts
// the Knowledge section is offered to every role: sectionsFor(r) includes "knowledge" for "owner", "admin", "approver",
//   "developer", "member" and "guest"; isSectionId("knowledge") is true.
```

- [ ] **Step 2: Run** `pnpm -C apps/portal test perms` — expected: fails.
- [ ] **Step 3: Implement** the section and the two registrations.
- [ ] **Step 4: Run** `pnpm -C apps/portal typecheck && pnpm -C apps/portal test && pnpm -C apps/portal build`, then `tools/gate.sh --fast` — expected: all pass, every gate step `PASS`.
- [ ] **Step 5: Try it by hand.** Start `mini portal --data /tmp/kn-demo --seed-demo`, create `/tmp/kn-demo/knowledge/local/<org id>/demo` (the id is in the answer of `GET /orgs`) with the Task 8 fixture files, connect `local:demo` as the admin, and check: the tree, a search, an entry a member may not read (as that member), a broken `ACCESS` file, and "Sync now" after a new commit. Note anything that differs from this plan in the task's report.
- [ ] **Step 6: Commit** — `git commit -m "Portal app: Knowledge section (browse, search, read, connect and sync)"`

---

### Task 11: Documents and the size gate

**Files:**
- Modify: `docs/PORTAL_API.md` (a new section "Organisation knowledge (repository)" after the last one: the seven routes, bodies and answers from Tasks 5, 6 and 8, the `knowledge.updated` event, the two capabilities), `docs/DECISIONS.md` (one dated entry: git as the knowledge store; the ten calls listed at the top of this plan), `docs/DISTRIBUTION.md` (line 59: add `knowledge/` to what is backed up; git 2.31 or newer as an optional requirement of the portal machine; where `knowledge/keys/<org id>/` and `knowledge/local/<org id>/` are, that each organisation has its own folder in both, and that a host serving repositories from the home folder needs the full `ssh://` address rather than the short `user@host:path` form), `docs/superpowers/specs/2026-11-23-org-knowledge-repo-design.md` (status line: "phase 1 built"; under "Left to the builder" mark what this plan settled)

- [ ] **Step 1: Write the four documents.**
- [ ] **Step 2: Check every route in the new `PORTAL_API.md` section against `http/knowledge.rs`** — `grep -n '\.route(' crates/mini-portal/src/http/knowledge.rs` lists seven route lines; each appears in the document with the same path.
- [ ] **Step 3: Run the whole gate:** `tools/gate.sh` (the default run: `--fast` plus `pnpm build`, `cargo build` and the licence check). Expected: every step `PASS`, exit 0.
- [ ] **Step 4: Run the size gate** `node tools/binary-budget.mjs` on a release build, as `docs/performance/2026-11-17/size-budget.json` describes. Expected: the binary stays under 26,214,400 bytes. Record the new size in the task's report.
- [ ] **Step 5: Commit** — `git commit -m "Knowledge repository phase 1: API reference, decisions, backup advice"`
