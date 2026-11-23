//! The sync job: one per organisation at a time. It fetches the connected repository into the organisation's bare
//! clone, reads the commit, and writes the index. Git and blob reads happen outside any transaction; the index is
//! written in short transactions, each of which first checks that the connection is still the one the run started
//! from.

use super::access::{self, AccessFile};
use super::git::{self, GitError, TreeItem};
use super::indexer::{self, OrgShape};
use super::layout::{self, FileKind};
use super::{CHUNK_BYTES, CHUNK_ENTRIES, MAX_ACCESS_BYTES, MAX_ENTRY_BYTES, MIN_GIT};
use crate::service::{audit, knowledge as svc};
use crate::store::knowledge::{KnEntry, KnEntryHead, KnRepo};
use crate::store::{Store, Tx};
use mini_contract::{now_ms, MiniResult};
use serde_json::json;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tokio::sync::OnceCell;

/// Where the bare clones sit, under the knowledge folder.
const CLONES_DIR: &str = "clones";
/// The manifest's path in the repository.
const MANIFEST_PATH: &str = "mini-knowledge.json";
/// How many times one run starts over when the connection changes under it.
const MAX_ATTEMPTS: usize = 3;
/// The skipped reason recorded for a manifest the portal cannot read.
const BAD_MANIFEST: &str = "bad_manifest";

/// The sync jobs of the portal.
pub struct Jobs {
    root: PathBuf,
    git_ok: OnceCell<bool>,
    /// One lock per organisation; a run and `forget` hold it.
    locks: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    /// The organisations a started job is running for.
    running: Mutex<HashSet<String>>,
}

/// Takes the organisation out of the running set when the job ends, however it ends.
struct Running {
    jobs: Arc<Jobs>,
    org_id: String,
}

impl Drop for Running {
    fn drop(&mut self) {
        self.jobs.running_set().remove(&self.org_id);
    }
}

/// How one attempt of a run ended.
enum Attempt {
    Done,
    /// The connection changed or went away while the attempt ran; it wrote nothing after that.
    Stale,
}

/// The connection a run started from. The run's own writes never change these fields, so a difference means someone
/// saved or removed the connection.
#[derive(Clone)]
struct Stamp {
    config: serde_json::Value,
    updated_at: i64,
}

impl Stamp {
    fn of(r: &KnRepo) -> Self {
        Stamp {
            config: r.config.clone(),
            updated_at: r.updated_at,
        }
    }

    /// True while the stored row is still the connection the run started from.
    fn matches(&self, now: Option<&KnRepo>) -> bool {
        now.is_some_and(|r| r.config == self.config && r.updated_at == self.updated_at)
    }
}

/// One change to the index for one path.
enum Op {
    Upsert(Box<KnEntry>),
    /// The path is not an entry; `Some` records why it was skipped.
    Remove {
        path: String,
        skipped: Option<&'static str>,
    },
}

impl Op {
    fn bytes(&self) -> usize {
        match self {
            Op::Upsert(e) => e.body.len(),
            Op::Remove { .. } => 0,
        }
    }

    fn apply(&self, tx: &mut dyn Tx, org_id: &str) -> MiniResult<()> {
        match self {
            Op::Upsert(e) => {
                tx.kn_upsert_entry(e)?;
                tx.kn_set_skipped(org_id, &e.head.path, None)
            }
            Op::Remove { path, skipped } => {
                tx.kn_delete_entry(org_id, path)?;
                tx.kn_set_skipped(org_id, path, *skipped)
            }
        }
    }
}

/// The row with a failed run recorded. Only the error fields change: config, `updated_by` and `updated_at` belong to
/// the connection.
fn with_error(mut row: KnRepo, message: &str, unreachable: bool, now: i64) -> KnRepo {
    row.last_error = Some(message.to_string());
    row.last_error_at = Some(now);
    if unreachable && row.unreachable_since.is_none() {
        row.unreachable_since = Some(now);
    }
    row
}

/// Splits `ops` into transactions of at most [`CHUNK_ENTRIES`] changes or [`CHUNK_BYTES`] of text. The last chunk may
/// be empty.
fn chunks(mut ops: Vec<Op>) -> Vec<Vec<Op>> {
    let mut out = vec![];
    let mut current = vec![];
    let mut bytes = 0;
    for op in ops.drain(..) {
        if !current.is_empty()
            && (current.len() >= CHUNK_ENTRIES || bytes + op.bytes() > CHUNK_BYTES)
        {
            out.push(std::mem::take(&mut current));
            bytes = 0;
        }
        bytes += op.bytes();
        current.push(op);
    }
    out.push(current);
    out
}

impl Jobs {
    pub fn new(root: PathBuf) -> Self {
        Jobs {
            root,
            git_ok: OnceCell::new(),
            locks: Mutex::new(HashMap::new()),
            running: Mutex::new(HashSet::new()),
        }
    }

    /// Whether the portal machine has a `git` new enough; asked once, then remembered.
    pub async fn git_ok(&self) -> bool {
        *self
            .git_ok
            .get_or_init(|| async { git::version().await.is_some_and(|v| v >= MIN_GIT) })
            .await
    }

    /// The knowledge folder: clones, local repositories, SSH keys and `known_hosts`.
    pub fn root(&self) -> &Path {
        &self.root
    }

    fn running_set(&self) -> std::sync::MutexGuard<'_, HashSet<String>> {
        self.running.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn is_syncing(&self, org_id: &str) -> bool {
        self.running_set().contains(org_id)
    }

    fn lock_of(&self, org_id: &str) -> Arc<tokio::sync::Mutex<()>> {
        let mut locks = self.locks.lock().unwrap_or_else(|e| e.into_inner());
        locks.entry(org_id.to_string()).or_default().clone()
    }

    fn clone_dir(&self, org_id: &str) -> MiniResult<PathBuf> {
        svc::check_org_folder(org_id)?;
        Ok(self.root.join(CLONES_DIR).join(format!("{org_id}.git")))
    }

    /// Starts a sync of the organisation in the background. `false` when one is already running; that run starts
    /// over by itself if the connection changed under it.
    pub fn start(self: &Arc<Self>, store: Store, org_id: String) -> bool {
        if !self.running_set().insert(org_id.clone()) {
            return false;
        }
        let guard = Running {
            jobs: self.clone(),
            org_id,
        };
        tokio::spawn(async move {
            if let Err(e) = guard.jobs.run(&store, &guard.org_id).await {
                tracing::warn!(org = %guard.org_id, "knowledge sync failed: {}", e.message);
            }
            drop(guard);
        });
        true
    }

    /// One sync of the organisation, holding its lock. Starts over (at most [`MAX_ATTEMPTS`] times in all) when the
    /// connection changes while it runs; after the last attempt it leaves the stale row to the next run.
    pub async fn run(&self, store: &Store, org_id: &str) -> MiniResult<()> {
        let lock = self.lock_of(org_id);
        let _held = lock.lock().await;
        for _ in 0..MAX_ATTEMPTS {
            if let Attempt::Done = self.attempt(store, org_id).await? {
                break;
            }
        }
        Ok(())
    }

    /// Waits for the organisation's job, then deletes its clone. The index rows are the caller's to delete.
    pub async fn forget(&self, org_id: &str) {
        let Ok(dir) = self.clone_dir(org_id) else {
            return;
        };
        let lock = self.lock_of(org_id);
        let _held = lock.lock().await;
        if let Err(e) = tokio::fs::remove_dir_all(&dir).await {
            if e.kind() != std::io::ErrorKind::NotFound {
                tracing::warn!(org = %org_id, "could not remove the knowledge clone: {e}");
            }
        }
    }

    async fn attempt(&self, store: &Store, org_id: &str) -> MiniResult<Attempt> {
        // 1. The connection.
        let id = org_id.to_string();
        let Some(repo) = store.read(move |tx| tx.kn_repo(&id)).await? else {
            return Ok(Attempt::Done);
        };
        let stamp = Stamp::of(&repo);

        // 2. Fetch. A connection that no longer passes the checks is an error like any other.
        let fetched = match svc::remote_of(&repo.config, &self.root, org_id) {
            Err(e) => Err(GitError {
                message: e.message,
                unreachable: false,
            }),
            Ok((remote, branch)) => {
                let clone = self.clone_dir(org_id)?;
                git::fetch(&clone, &remote, &branch)
                    .await
                    .map(|commit| (clone, commit))
            }
        };
        let (clone, commit) = match fetched {
            Ok(v) => v,
            Err(e) => return self.record_error(store, org_id, &stamp, e).await,
        };
        match self.index(store, &repo, &stamp, &clone, &commit).await {
            Ok(attempt) => Ok(attempt),
            // Reading the fetched commit failed: the remote was reached, so this is not "unreachable".
            Err(IndexError::Git(e)) => {
                self.record_error(
                    store,
                    org_id,
                    &stamp,
                    GitError {
                        message: e.message,
                        unreachable: false,
                    },
                )
                .await
            }
            Err(IndexError::Store(e)) => Err(e),
        }
    }

    async fn record_error(
        &self,
        store: &Store,
        org_id: &str,
        stamp: &Stamp,
        e: GitError,
    ) -> MiniResult<Attempt> {
        let id = org_id.to_string();
        let stamp = stamp.clone();
        store
            .write(move |tx| {
                let now = tx.kn_repo(&id)?;
                if !stamp.matches(now.as_ref()) {
                    return Ok(Attempt::Stale);
                }
                if let Some(row) = now {
                    tx.kn_put_repo(&with_error(row, &e.message, e.unreachable, now_ms()))?;
                }
                Ok(Attempt::Done)
            })
            .await
    }

    /// Steps 3 to 5: read the commit and write the index.
    async fn index(
        &self,
        store: &Store,
        repo: &KnRepo,
        stamp: &Stamp,
        clone: &Path,
        commit: &str,
    ) -> Result<Attempt, IndexError> {
        let org_id = repo.org_id.clone();
        // 3. The tree, the manifest, the `ACCESS` files and the organisation's shape.
        let tree = git::ls_tree(clone, commit).await?;
        let by_path: BTreeMap<&str, &TreeItem> =
            tree.iter().map(|t| (t.path.as_str(), t)).collect();
        let (manifest, manifest_ok) = match by_path.get(MANIFEST_PATH) {
            None => (None, true),
            Some(item) => match git::read_blob(clone, &item.oid, MAX_ENTRY_BYTES).await? {
                Some(bytes) => match layout::parse_manifest(&bytes) {
                    Ok(m) => (Some(m), true),
                    Err(_) => (None, false),
                },
                None => (None, false),
            },
        };
        let mut access_files: HashMap<String, Result<AccessFile, String>> = HashMap::new();
        for item in &tree {
            if layout::classify(&item.path, item.size) != FileKind::Access {
                continue;
            }
            let dir = item
                .path
                .rsplit_once('/')
                .map_or("", |(d, _)| d)
                .to_string();
            let parsed = match git::read_blob(clone, &item.oid, MAX_ACCESS_BYTES).await? {
                None => Err("The ACCESS file is too large.".to_string()),
                Some(bytes) => match String::from_utf8(bytes) {
                    Ok(text) => access::parse(&text),
                    Err(_) => Err("The ACCESS file is not UTF-8 text.".to_string()),
                },
            };
            access_files.insert(dir, parsed);
        }
        let id = org_id.clone();
        let shape = store.read(move |tx| org_shape(tx, &id)).await?;
        let rows = indexer::folders(
            &org_id,
            commit,
            &tree,
            manifest.as_ref(),
            &access_files,
            &shape,
        );
        let digest = indexer::digest(&rows);

        // 4. The files to index: everything, or only what changed since the indexed commit.
        let paths: Vec<String> = match repo.indexed_commit.as_deref() {
            Some(old) if old == commit => vec![],
            Some(old) => match git::changed(clone, old, commit).await? {
                Some(changes) => changes.into_iter().map(|c| c.path).collect(),
                None => self.everything(store, &org_id, &tree).await?,
            },
            None => self.everything(store, &org_id, &tree).await?,
        };
        let changed = paths.len();
        let mut ops = Vec::with_capacity(paths.len());
        for path in paths {
            // A deleted path is simply absent from the tree.
            let op = match by_path.get(path.as_str()) {
                None => Op::Remove {
                    path,
                    skipped: None,
                },
                Some(item) => self.read_entry(&org_id, clone, commit, item).await?,
            };
            ops.push(op);
        }
        // The manifest is read on every run, so whether it is usable is recorded on every run (after any `Remove` of
        // the same path above).
        if by_path.contains_key(MANIFEST_PATH) {
            ops.push(Op::Remove {
                path: MANIFEST_PATH.into(),
                skipped: (!manifest_ok).then_some(BAD_MANIFEST),
            });
        }

        // 5. Write.
        let mut chunks = chunks(ops);
        let last = chunks.pop().unwrap_or_default();
        for chunk in chunks {
            let (id, stamp) = (org_id.clone(), stamp.clone());
            let wrote = store
                .write(move |tx| {
                    if !stamp.matches(tx.kn_repo(&id)?.as_ref()) {
                        return Ok(false);
                    }
                    chunk.iter().try_for_each(|op| op.apply(tx, &id))?;
                    Ok(true)
                })
                .await?;
            if !wrote {
                return Ok(Attempt::Stale);
            }
        }
        let (stamp, commit) = (stamp.clone(), commit.to_string());
        let attempt = store
            .write(move |tx| {
                let Some(mut row) = tx.kn_repo(&org_id)?.filter(|r| stamp.matches(Some(r))) else {
                    return Ok(Attempt::Stale);
                };
                last.iter().try_for_each(|op| op.apply(tx, &org_id))?;
                let new_commit = row.indexed_commit.as_deref() != Some(commit.as_str());
                let new_folders = row.folders_digest.as_deref() != Some(digest.as_str());
                if new_folders {
                    tx.kn_replace_folders(&org_id, &rows)?;
                }
                row.indexed_commit = Some(commit.clone());
                row.folders_digest = Some(digest);
                row.last_sync_at = Some(now_ms());
                row.last_error = None;
                row.last_error_at = None;
                row.unreachable_since = None;
                tx.kn_put_repo(&row)?;
                if new_commit || new_folders {
                    audit(
                        tx,
                        Some(&org_id),
                        None,
                        "knowledge.update",
                        "knowledge",
                        &org_id,
                        json!({"commit": commit, "changed": changed}),
                    )?;
                }
                Ok(Attempt::Done)
            })
            .await?;
        Ok(attempt)
    }

    /// Every path to look at when the whole commit is read: each file in the tree, and each path the index holds
    /// that the tree no longer has (so a rewritten history leaves nothing behind).
    async fn everything(
        &self,
        store: &Store,
        org_id: &str,
        tree: &[TreeItem],
    ) -> MiniResult<Vec<String>> {
        let id = org_id.to_string();
        let held = store
            .read(move |tx| {
                let mut paths: Vec<String> = Vec::new();
                for folder in tx.kn_folders(&id)? {
                    paths.extend(
                        tx.kn_entries_in(&id, &folder.path)?
                            .into_iter()
                            .map(|e| e.path),
                    );
                }
                let (skipped, _) = tx.kn_skipped(&id, i64::MAX)?;
                paths.extend(skipped.into_iter().map(|(p, _)| p));
                Ok(paths)
            })
            .await?;
        let in_tree: HashSet<&str> = tree.iter().map(|t| t.path.as_str()).collect();
        let mut paths: Vec<String> = tree.iter().map(|t| t.path.clone()).collect();
        let gone: HashSet<String> = held
            .into_iter()
            .filter(|p| !in_tree.contains(p.as_str()))
            .collect();
        paths.extend(gone);
        Ok(paths)
    }

    /// What indexing one file of the tree comes to.
    async fn read_entry(
        &self,
        org_id: &str,
        clone: &Path,
        commit: &str,
        item: &TreeItem,
    ) -> Result<Op, GitError> {
        let path = item.path.clone();
        match layout::classify(&item.path, item.size) {
            FileKind::Skipped(reason) => Ok(Op::Remove {
                path,
                skipped: Some(reason),
            }),
            FileKind::Access | FileKind::Manifest => Ok(Op::Remove {
                path,
                skipped: None,
            }),
            FileKind::Entry => {
                let Some(bytes) = git::read_blob(clone, &item.oid, MAX_ENTRY_BYTES).await? else {
                    return Ok(Op::Remove {
                        path,
                        skipped: Some("too_large"),
                    });
                };
                let doc = match layout::parse_entry(&item.path, &bytes) {
                    Ok(doc) => doc,
                    Err(reason) => {
                        return Ok(Op::Remove {
                            path,
                            skipped: Some(reason),
                        })
                    }
                };
                let last = git::last_change(clone, commit, &item.path).await?;
                let folder = item
                    .path
                    .rsplit_once('/')
                    .map_or("", |(d, _)| d)
                    .to_string();
                Ok(Op::Upsert(Box::new(KnEntry {
                    org_id: org_id.to_string(),
                    head: KnEntryHead {
                        path,
                        folder,
                        title: doc.title,
                        kind: doc.kind,
                        share: doc.share,
                        pin: doc.pin,
                        url: doc.url,
                        commit_id: last.commit,
                        author: last.author,
                        updated_at: last.at_ms,
                    },
                    body: doc.body,
                })))
            }
        }
    }
}

/// Why indexing a fetched commit stopped.
enum IndexError {
    Git(GitError),
    Store(mini_contract::MiniError),
}

impl From<GitError> for IndexError {
    fn from(e: GitError) -> Self {
        IndexError::Git(e)
    }
}

impl From<mini_contract::MiniError> for IndexError {
    fn from(e: mini_contract::MiniError) -> Self {
        IndexError::Store(e)
    }
}

/// The organisation's workspaces and projects.
fn org_shape(tx: &mut dyn Tx, org_id: &str) -> MiniResult<OrgShape> {
    let mut shape = OrgShape::default();
    for w in tx.workspaces_for_org(org_id)? {
        for p in tx.projects_for_workspace(&w.id)? {
            shape.projects.push((p.id, p.workspace_id, p.slug, p.name));
        }
        shape.workspaces.push((w.id, w.slug, w.name));
    }
    Ok(shape)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn row() -> KnRepo {
        KnRepo {
            org_id: "o".into(),
            config: json!({"url": "local:notes", "branch": "main"}),
            indexed_commit: Some("c1".into()),
            folders_digest: Some("d".into()),
            last_sync_at: Some(5),
            last_error: None,
            last_error_at: None,
            unreachable_since: None,
            updated_by: "u".into(),
            updated_at: 100,
        }
    }

    #[test]
    fn a_run_is_stale_once_the_connection_is_saved_or_removed() {
        let stamp = Stamp::of(&row());
        assert!(stamp.matches(Some(&row())));
        // The run's own writes change none of the stamped fields.
        let mut synced = with_error(row(), "boom", true, 9);
        synced.indexed_commit = Some("c2".into());
        synced.last_sync_at = Some(10);
        assert!(stamp.matches(Some(&synced)));
        // A save with the same config still moves `updated_at`.
        assert!(!stamp.matches(Some(&KnRepo {
            updated_at: 101,
            ..row()
        })));
        assert!(!stamp.matches(Some(&KnRepo {
            config: json!({"url": "local:other", "branch": "main"}),
            ..row()
        })));
        assert!(!stamp.matches(None));
    }

    #[test]
    fn an_error_keeps_the_first_unreachable_time_and_the_connection() {
        let first = with_error(row(), "down", true, 10);
        assert_eq!(
            (
                first.last_error.as_deref(),
                first.last_error_at,
                first.unreachable_since
            ),
            (Some("down"), Some(10), Some(10))
        );
        let again = with_error(first, "still down", true, 20);
        assert_eq!(
            (again.last_error_at, again.unreachable_since),
            (Some(20), Some(10))
        );
        let other = with_error(row(), "bad branch", false, 30);
        assert_eq!(other.unreachable_since, None);
        assert_eq!(
            (other.config, other.updated_by, other.updated_at),
            (row().config, row().updated_by, row().updated_at)
        );
    }

    #[test]
    fn writes_are_chunked_by_count_and_by_bytes() {
        let remove = |i: usize| Op::Remove {
            path: format!("org/{i}.md"),
            skipped: None,
        };
        let sizes = |c: &Vec<Vec<Op>>| c.iter().map(Vec::len).collect::<Vec<_>>();
        assert_eq!(sizes(&chunks(vec![])), [0]);
        assert_eq!(
            sizes(&chunks((0..CHUNK_ENTRIES + 1).map(remove).collect())),
            [CHUNK_ENTRIES, 1]
        );
        let big = |i: usize| {
            Op::Upsert(Box::new(KnEntry {
                org_id: "o".into(),
                head: KnEntryHead {
                    path: format!("org/{i}.md"),
                    folder: "org".into(),
                    title: "t".into(),
                    kind: "note".into(),
                    share: None,
                    pin: None,
                    url: None,
                    commit_id: "c".into(),
                    author: "a".into(),
                    updated_at: 0,
                },
                body: "x".repeat(CHUNK_BYTES / 2),
            }))
        };
        assert_eq!(sizes(&chunks((0..3).map(big).collect())), [2, 1]);
    }
}
