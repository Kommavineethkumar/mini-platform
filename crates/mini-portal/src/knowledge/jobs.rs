//! The sync job: one per organisation at a time. It fetches the connected repository into the organisation's bare
//! clone, reads the commit, and writes the index. Git and blob reads happen outside any transaction; the index is
//! written in short transactions, each of which first checks that the connection is still the one the run started
//! from.

use super::access::{self, AccessFile};
use super::git::{self, GitError, TreeItem};
use super::indexer::{self, OrgShape};
use super::layout::{self, FileKind, Manifest};
use super::{
    CHUNK_BYTES, CHUNK_ENTRIES, FETCH_INTERVAL_SECS, MAX_ACCESS_BYTES, MAX_ENTRY_BYTES, MIN_GIT,
};
use crate::service::{audit, knowledge as svc};
use crate::store::knowledge::{KnEntry, KnEntryHead, KnFolder, KnRepo};
use crate::store::{Store, Tx};
use mini_contract::{now_ms, MiniResult};
use serde_json::json;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{watch, OnceCell};

/// Where the bare clones sit, under the knowledge folder.
const CLONES_DIR: &str = "clones";
/// The manifest's path in the repository.
const MANIFEST_PATH: &str = "mini-knowledge.json";
/// How many times one run starts over when the connection changes under it.
const MAX_ATTEMPTS: usize = 3;

/// The sync jobs of the portal.
pub struct Jobs {
    root: PathBuf,
    git_ok: OnceCell<bool>,
    /// One lock per organisation; a run and `forget` hold it.
    locks: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    /// The organisations a started job is running for.
    running: Mutex<HashSet<String>>,
    /// The portal's stop signal, once `lib.rs` has handed it over; `start` needs it to begin the timer.
    stop: Mutex<Option<watch::Receiver<bool>>>,
    /// Set by the call that starts the timer loop.
    timer_started: AtomicBool,
    /// Organisations whose run panics, for the tests of what the timer does about it.
    #[cfg(test)]
    panic_on: Mutex<HashSet<String>>,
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

/// Splits `items` into transactions of at most [`CHUNK_ENTRIES`] items or [`CHUNK_BYTES`] of text, as `bytes`
/// counts it. An item larger than [`CHUNK_BYTES`] goes alone.
fn chunks<T>(items: Vec<T>, bytes: impl Fn(&T) -> usize) -> Vec<Vec<T>> {
    let mut out = vec![];
    let mut current = vec![];
    let mut total = 0;
    for item in items {
        let size = bytes(&item);
        if !current.is_empty() && (current.len() >= CHUNK_ENTRIES || total + size > CHUNK_BYTES) {
            out.push(std::mem::take(&mut current));
            total = 0;
        }
        total += size;
        current.push(item);
    }
    if !current.is_empty() {
        out.push(current);
    }
    out
}

impl Jobs {
    pub fn new(root: PathBuf) -> Self {
        Jobs {
            root,
            git_ok: OnceCell::new(),
            locks: Mutex::new(HashMap::new()),
            running: Mutex::new(HashSet::new()),
            stop: Mutex::new(None),
            timer_started: AtomicBool::new(false),
            #[cfg(test)]
            panic_on: Mutex::new(HashSet::new()),
        }
    }

    /// Hands the portal's stop signal to the jobs, so that the first connected repository can start the timer.
    pub fn set_stop(&self, stop: watch::Receiver<bool>) {
        *self.stop.lock().unwrap_or_else(|e| e.into_inner()) = Some(stop);
    }

    /// Starts the loop that re-reads every connected repository each `every`, until `stop` turns true. At most one
    /// loop runs per portal: `true` only for the call that started it.
    pub fn ensure_timer(
        self: &Arc<Self>,
        store: Store,
        stop: watch::Receiver<bool>,
        every: Duration,
    ) -> bool {
        if self.timer_started.swap(true, Ordering::SeqCst) {
            return false;
        }
        tokio::spawn(self.clone().timer(store, stop, every));
        true
    }

    /// Waits `every` after each round, so a slow round is not followed by a burst to catch up.
    async fn timer(
        self: Arc<Self>,
        store: Store,
        mut stop: watch::Receiver<bool>,
        every: Duration,
    ) {
        loop {
            tokio::select! {
                _ = tokio::time::sleep(every) => {}
                _ = async { let _ = stop.wait_for(|s| *s).await; } => return,
            }
            self.round(&store, &stop).await;
        }
    }

    /// One pass over the connected organisations, one after the other, each run in a task of its own. An
    /// organisation that is already running is passed over (its own run is reading the repository); one that fails
    /// or panics is logged and the pass goes on. Nothing happens while the machine has no `git` new enough, the rule
    /// connect and sync-now keep as well.
    async fn round(self: &Arc<Self>, store: &Store, stop: &watch::Receiver<bool>) {
        if !self.git_ok().await {
            tracing::warn!("knowledge timer skipped: git is missing or older than the minimum");
            return;
        }
        let orgs = match store.read(|tx| tx.kn_connected_orgs()).await {
            Ok(orgs) => orgs,
            Err(e) => {
                tracing::warn!(
                    "knowledge timer could not list the connected organisations: {}",
                    e.message
                );
                return;
            }
        };
        for org_id in orgs {
            if *stop.borrow() {
                return;
            }
            let Some(job) = self.spawn_run(store.clone(), org_id.clone(), true) else {
                continue;
            };
            if let Err(e) = job.await {
                tracing::warn!(org = %org_id, "knowledge sync stopped: {e}");
            }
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

    /// The organisations a job is running for right now: a copy, taken at one moment.
    pub fn running_now(&self) -> HashSet<String> {
        self.running_set().clone()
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
    /// over by itself if the connection changes under it. A timer run of the organisation counts: a sync-now is
    /// refused while one is in flight, even if it fetched before the newest push (the next press or the next round
    /// picks that up).
    pub fn start(self: &Arc<Self>, store: Store, org_id: String) -> bool {
        // The first connected repository starts the timer, once the portal has handed over its stop signal.
        let stop = self.stop.lock().unwrap_or_else(|e| e.into_inner()).clone();
        if let Some(stop) = stop {
            self.ensure_timer(
                store.clone(),
                stop,
                Duration::from_secs(FETCH_INTERVAL_SECS),
            );
        }
        self.spawn_run(store, org_id, false).is_some()
    }

    /// Marks the organisation as running and runs one sync of it in a task of its own. `None` when it is already
    /// running. The mark goes when the task ends, however it ends (it returns, fails or panics).
    /// `quiet` is the timer's kind of run ([`Jobs::run_quiet`]); a run someone asked for is not quiet.
    fn spawn_run(
        self: &Arc<Self>,
        store: Store,
        org_id: String,
        quiet: bool,
    ) -> Option<tokio::task::JoinHandle<()>> {
        if !self.running_set().insert(org_id.clone()) {
            return None;
        }
        let guard = Running {
            jobs: self.clone(),
            org_id,
        };
        Some(tokio::spawn(async move {
            if let Err(e) = guard.jobs.run_as(&store, &guard.org_id, quiet).await {
                tracing::warn!(org = %guard.org_id, "knowledge sync failed: {}", e.message);
            }
        }))
    }

    /// One sync of the organisation, holding its lock. Starts over (at most [`MAX_ATTEMPTS`] times in all) when the
    /// connection changes while it runs; after the last attempt it leaves the stale row to the next run.
    pub async fn run(&self, store: &Store, org_id: &str) -> MiniResult<()> {
        self.run_as(store, org_id, false).await
    }

    /// [`Jobs::run`] as the timer does it: a sync that finds the repository exactly as the index has it (the same
    /// commit, the same folders, no error on record) writes nothing. Every organisation is checked every
    /// [`FETCH_INTERVAL_SECS`], and most checks find nothing new; a write for each of them would only move the "last
    /// synced" time. That time therefore says when the index last changed or a person last pressed sync-now (which is
    /// not quiet, and always records the time).
    pub async fn run_quiet(&self, store: &Store, org_id: &str) -> MiniResult<()> {
        self.run_as(store, org_id, true).await
    }

    async fn run_as(&self, store: &Store, org_id: &str, quiet: bool) -> MiniResult<()> {
        #[cfg(test)]
        assert!(
            !self.panic_on.lock().unwrap().contains(org_id),
            "a run made to panic"
        );
        let lock = self.lock_of(org_id);
        let _held = lock.lock().await;
        for _ in 0..MAX_ATTEMPTS {
            if let Attempt::Done = self.attempt(store, org_id, quiet).await? {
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

    async fn attempt(&self, store: &Store, org_id: &str, quiet: bool) -> MiniResult<Attempt> {
        // 1. The connection.
        let id = org_id.to_string();
        let Some(repo) = store.read(move |tx| tx.kn_repo(&id)).await? else {
            return Ok(Attempt::Done);
        };
        let stamp = Stamp::of(&repo);

        // 2. Fetch. A connection that no longer passes the checks is an error like any other. The checks resolve
        // paths on disk (the SSH key, a local repository), so they run off the async threads.
        let (config, root, id) = (repo.config.clone(), self.root.clone(), org_id.to_string());
        let checked = tokio::task::spawn_blocking(move || svc::remote_of(&config, &root, &id))
            .await
            .map_err(|e| {
                mini_contract::MiniError::internal(format!("the connection check stopped: {e}"))
            })?;
        let fetched = match checked {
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
        match self
            .index(store, &repo, &stamp, &clone, &commit, quiet)
            .await
        {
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
        quiet: bool,
    ) -> Result<Attempt, IndexError> {
        let org_id = repo.org_id.clone();
        // 3. The tree, the manifest, the `ACCESS` files and the organisation's shape.
        let tree = git::ls_tree(clone, commit).await?;
        let by_path: BTreeMap<&str, &TreeItem> =
            tree.iter().map(|t| (t.path.as_str(), t)).collect();
        // The manifest and every `ACCESS` file, each within its own limit, are read by one `git` program.
        let manifest_item = by_path.get(MANIFEST_PATH).copied();
        let access_items: Vec<&TreeItem> = tree
            .iter()
            .filter(|item| kind_of(item) == FileKind::Access)
            .collect();
        let wanted: Vec<(&TreeItem, usize)> = manifest_item
            .map(|item| (item, MAX_ENTRY_BYTES))
            .into_iter()
            .chain(access_items.iter().map(|item| (*item, MAX_ACCESS_BYTES)))
            .collect();
        let mut blobs = git::read_blobs(clone, &wanted).await?.into_iter();
        // A manifest that is too large or does not parse is a fault of the root folder, never a skipped file.
        let manifest: Result<Option<Manifest>, String> =
            match manifest_item.and_then(|_| blobs.next()).transpose()? {
                None => Ok(None),
                Some(None) => Err(format!(
                    "{MANIFEST_PATH} is larger than {} KB.",
                    MAX_ENTRY_BYTES / 1024
                )),
                Some(Some(bytes)) => layout::parse_manifest(&bytes)
                    .map(Some)
                    .map_err(|e| format!("{MANIFEST_PATH}: {e}.")),
            };
        let mut access_files: HashMap<String, Result<AccessFile, String>> = HashMap::new();
        for (item, blob) in access_items.into_iter().zip(blobs) {
            let dir = item
                .path
                .rsplit_once('/')
                .map_or("", |(d, _)| d)
                .to_string();
            let parsed = match blob? {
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
            manifest
                .as_ref()
                .map(Option::as_ref)
                .map_err(String::as_str),
            &access_files,
            &shape,
        );
        let digest = indexer::digest(&rows);

        // 4. The work list: every path of a full read, or only what changed since the indexed commit. No body is
        // read yet.
        let paths: Vec<String> = match repo.indexed_commit.as_deref() {
            Some(old) if old == commit => vec![],
            Some(old) => match git::changed(clone, old, commit).await? {
                Some(changes) => changes.into_iter().map(|c| c.path).collect(),
                None => self.everything(store, &org_id, &tree).await?,
            },
            None => self.everything(store, &org_id, &tree).await?,
        };
        let changed = paths.len();
        let work: Vec<Work> = paths
            .into_iter()
            .map(|path| match by_path.get(path.as_str()) {
                // A deleted path is simply absent from the tree.
                None => Work::Remove {
                    path,
                    skipped: None,
                },
                Some(item) => match kind_of(item) {
                    FileKind::Entry => Work::Read(item),
                    FileKind::Skipped(reason) => Work::Remove {
                        path,
                        skipped: Some(reason),
                    },
                    FileKind::Access | FileKind::Manifest => Work::Remove {
                        path,
                        skipped: None,
                    },
                },
            })
            .collect();

        // A quiet run that found nothing to change has nothing to write. It still reads the row once: a connection
        // saved or removed meanwhile makes the run stale, as the closing transaction would have found.
        if quiet && work.is_empty() {
            let (id, stamp, commit, digest) = (
                org_id.clone(),
                stamp.clone(),
                commit.to_string(),
                digest.clone(),
            );
            let settled = store
                .read(move |tx| {
                    let row = tx.kn_repo(&id)?.filter(|r| stamp.matches(Some(r)));
                    Ok(row.map(|r| nothing_to_record(&r, &commit, &digest)))
                })
                .await?;
            match settled {
                None => return Ok(Attempt::Stale),
                Some(true) => return Ok(Attempt::Done),
                Some(false) => {}
            }
        }

        // 5. Write. A run that fits one transaction reads every body first and writes it all at once.
        let total: usize = work.iter().map(Work::bytes).sum();
        if work.len() <= CHUNK_ENTRIES && total <= CHUNK_BYTES {
            let ops = self.read_batch(&org_id, clone, commit, work).await?;
            let (stamp, commit) = (stamp.clone(), commit.to_string());
            return Ok(store
                .write(move |tx| {
                    finish(
                        tx,
                        &org_id,
                        &stamp,
                        &ops,
                        Some(&rows),
                        &commit,
                        digest,
                        changed,
                    )
                })
                .await?);
        }

        // Otherwise: first an opening transaction, so that no reader ever sees new entries under the old folder rules,
        // or a half-written index that claims to be at a commit.
        let (id, st, list) = (
            org_id.clone(),
            stamp.clone(),
            work.iter()
                .map(|w| w.path().to_string())
                .collect::<Vec<_>>(),
        );
        if !store
            .write(move |tx| open_large(tx, &id, &st, &list, &rows))
            .await?
        {
            return Ok(Attempt::Stale);
        }
        // Then chunk by chunk: the bodies of one chunk are read outside any transaction, written, and dropped.
        for group in chunks(work, Work::bytes) {
            let ops = self.read_batch(&org_id, clone, commit, group).await?;
            let (id, st) = (org_id.clone(), stamp.clone());
            let wrote = store
                .write(move |tx| {
                    if !st.matches(tx.kn_repo(&id)?.as_ref()) {
                        return Ok(false);
                    }
                    ops.iter().try_for_each(|op| op.apply(tx, &id))?;
                    Ok(true)
                })
                .await?;
            if !wrote {
                return Ok(Attempt::Stale);
            }
        }
        let (stamp, commit) = (stamp.clone(), commit.to_string());
        Ok(store
            .write(move |tx| finish(tx, &org_id, &stamp, &[], None, &commit, digest, changed))
            .await?)
    }

    /// The work list of a full read: every path in the tree, and every path the index holds (as an entry or as a
    /// skipped file) that the tree does not, so a rewritten history leaves nothing behind.
    async fn everything(
        &self,
        store: &Store,
        org_id: &str,
        tree: &[TreeItem],
    ) -> MiniResult<Vec<String>> {
        let id = org_id.to_string();
        let held = store
            .read(move |tx| {
                let mut paths = tx.kn_entry_paths(&id)?;
                let (skipped, _) = tx.kn_skipped(&id, i64::MAX)?;
                paths.extend(skipped.into_iter().map(|(p, _)| p));
                Ok(paths)
            })
            .await?;
        let in_tree: HashSet<&str> = tree.iter().map(|t| t.path.as_str()).collect();
        let gone: BTreeSet<String> = held
            .into_iter()
            .filter(|p| !in_tree.contains(p.as_str()))
            .collect();
        let mut paths: Vec<String> = tree.iter().map(|t| t.path.clone()).collect();
        paths.extend(gone);
        Ok(paths)
    }

    /// What each path of `items` comes to, in order; only an entry's body is read. The bodies come from one `git`
    /// program and the last changes of the entries from one more. An error names the file it happened on (for a
    /// failure of a whole program: the first file it was reading).
    async fn read_batch(
        &self,
        org_id: &str,
        clone: &Path,
        commit: &str,
        items: Vec<Work<'_>>,
    ) -> Result<Vec<Op>, GitError> {
        let reads: Vec<(&TreeItem, usize)> = items
            .iter()
            .filter_map(|work| match work {
                Work::Read(item) => Some((*item, MAX_ENTRY_BYTES)),
                Work::Remove { .. } => None,
            })
            .collect();
        let named = |e: GitError, first: Option<&str>| match first {
            Some(path) => e.for_path(path),
            None => e,
        };
        let first = reads.first().map(|(item, _)| item.path.as_str());
        let mut blobs = git::read_blobs(clone, &reads)
            .await
            .map_err(|e| named(e, first))?
            .into_iter();
        // Every op in order; an entry's waits for its last change.
        let mut ops: Vec<Option<Op>> = Vec::with_capacity(items.len());
        let mut entries = Vec::new();
        for work in items {
            let item = match work {
                Work::Remove { path, skipped } => {
                    ops.push(Some(Op::Remove { path, skipped }));
                    continue;
                }
                Work::Read(item) => item,
            };
            // One blob for each read, in order.
            let blob = blobs
                .next()
                .transpose()
                .map_err(|e| e.for_path(&item.path))?
                .flatten();
            let (path, slot) = (item.path.clone(), ops.len());
            ops.push(match blob {
                None => Some(Op::Remove {
                    path,
                    skipped: Some("too_large"),
                }),
                Some(bytes) => match layout::parse_entry(&item.path, &bytes) {
                    Err(reason) => Some(Op::Remove {
                        path,
                        skipped: Some(reason),
                    }),
                    Ok(doc) => {
                        entries.push((slot, item, doc));
                        None
                    }
                },
            });
        }
        let paths: Vec<&str> = entries
            .iter()
            .map(|(_, item, _)| item.path.as_str())
            .collect();
        let changes = git::last_changes(clone, commit, &paths)
            .await
            .map_err(|e| named(e, paths.first().copied()))?;
        for ((slot, item, doc), last) in entries.into_iter().zip(changes) {
            let last = last.map_err(|e| e.for_path(&item.path))?;
            ops[slot] = Some(entry_op(org_id, item, doc, last));
        }
        Ok(ops.into_iter().flatten().collect())
    }
}

/// The index entry of `item`, from its parsed body and the commit that last changed it.
fn entry_op(org_id: &str, item: &TreeItem, doc: layout::EntryDoc, last: git::LastChange) -> Op {
    let folder = item
        .path
        .rsplit_once('/')
        .map_or("", |(d, _)| d)
        .to_string();
    Op::Upsert(Box::new(KnEntry {
        org_id: org_id.to_string(),
        head: KnEntryHead {
            path: item.path.clone(),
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
    }))
}

/// What a file of the tree is. `ACCESS` files and the manifest are picked by name and place alone: one over its size
/// limit fails closed as a fault of its folder, and is never a skipped file whose folder falls back to looser rules.
fn kind_of(item: &TreeItem) -> FileKind {
    match layout::classify(&item.path, 0) {
        kind @ (FileKind::Access | FileKind::Manifest) => kind,
        _ => layout::classify(&item.path, item.size),
    }
}

/// One path of the work list, before any body is read.
enum Work<'a> {
    /// An entry; its body is read when its chunk is written.
    Read(&'a TreeItem),
    /// Not an entry; `Some` records why it was skipped.
    Remove {
        path: String,
        skipped: Option<&'static str>,
    },
}

impl Work<'_> {
    fn path(&self) -> &str {
        match self {
            Work::Read(item) => &item.path,
            Work::Remove { path, .. } => path,
        }
    }

    /// The most text the path can add to the index: its size in the tree, for an entry.
    fn bytes(&self) -> usize {
        match self {
            Work::Read(item) => usize::try_from(item.size).unwrap_or(usize::MAX),
            Work::Remove { .. } => 0,
        }
    }
}

/// The opening transaction of a run too large for one transaction: the index stops claiming a commit, every path of
/// the work list leaves the entries and the skipped list, and the new folder rows go in. Whatever happens after this,
/// nothing readable sits under old rules, and the next run reads everything. False, writing nothing, when the run is
/// stale.
fn open_large(
    tx: &mut dyn Tx,
    org_id: &str,
    stamp: &Stamp,
    paths: &[String],
    rows: &[KnFolder],
) -> MiniResult<bool> {
    let Some(mut row) = tx.kn_repo(org_id)?.filter(|r| stamp.matches(Some(r))) else {
        return Ok(false);
    };
    row.indexed_commit = None;
    tx.kn_put_repo(&row)?;
    for path in paths {
        tx.kn_delete_entry(org_id, path)?;
        tx.kn_set_skipped(org_id, path, None)?;
    }
    tx.kn_replace_folders(org_id, rows)?;
    Ok(true)
}

/// True when [`finish`] with no changes would alter nothing in `row` but its `last_sync_at`: the index is at `commit`
/// with these folders, and there is no error on record for a sync that worked to clear.
fn nothing_to_record(row: &KnRepo, commit: &str, digest: &str) -> bool {
    row.indexed_commit.as_deref() == Some(commit)
        && row.folders_digest.as_deref() == Some(digest)
        && row.last_error.is_none()
        && row.last_error_at.is_none()
        && row.unreachable_since.is_none()
}
/// The closing transaction of a run: the last changes, the folder rows when they changed (`rows` is `None` once the
/// opening transaction wrote them), the repo row, and the audit row when the commit or the folders changed. An index
/// that claims no commit may hold folder rows from a run that did not finish, so they are always rewritten then.
#[allow(clippy::too_many_arguments)]
fn finish(
    tx: &mut dyn Tx,
    org_id: &str,
    stamp: &Stamp,
    ops: &[Op],
    rows: Option<&[KnFolder]>,
    commit: &str,
    digest: String,
    changed: usize,
) -> MiniResult<Attempt> {
    let Some(mut row) = tx.kn_repo(org_id)?.filter(|r| stamp.matches(Some(r))) else {
        return Ok(Attempt::Stale);
    };
    ops.iter().try_for_each(|op| op.apply(tx, org_id))?;
    let new_commit = row.indexed_commit.as_deref() != Some(commit);
    let new_folders = row.folders_digest.as_deref() != Some(digest.as_str());
    if let Some(rows) = rows {
        if new_folders || row.indexed_commit.is_none() {
            tx.kn_replace_folders(org_id, rows)?;
        }
    }
    row.indexed_commit = Some(commit.to_string());
    row.folders_digest = Some(digest);
    row.last_sync_at = Some(now_ms());
    row.last_error = None;
    row.last_error_at = None;
    row.unreachable_since = None;
    tx.kn_put_repo(&row)?;
    if new_commit || new_folders {
        audit(
            tx,
            Some(org_id),
            None,
            "knowledge.update",
            "knowledge",
            org_id,
            json!({"commit": commit, "changed": changed}),
        )?;
    }
    Ok(Attempt::Done)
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
        let lens = |c: Vec<Vec<usize>>| c.iter().map(Vec::len).collect::<Vec<_>>();
        let size = |b: &usize| *b;
        assert!(chunks(Vec::<usize>::new(), size).is_empty());
        assert_eq!(
            lens(chunks(vec![0; CHUNK_ENTRIES + 1], size)),
            [CHUNK_ENTRIES, 1]
        );
        assert_eq!(lens(chunks(vec![CHUNK_BYTES / 2; 3], size)), [2, 1]);
        assert_eq!(lens(chunks(vec![CHUNK_BYTES + 1, 1], size)), [1, 1]);
    }

    /// A migrated store with org `a` (and its owner `usr_u`), and the connection `local:notes` as `repo` has it.
    async fn store_with(dir: &Path, repo: KnRepo) -> Store {
        let path = dir.join("portal.db");
        let backend = crate::store::sqlite::SqliteBackend::open(&path, 1).unwrap();
        rusqlite::Connection::open(&path)
            .unwrap()
            .execute_batch(
                "INSERT INTO users(id,email,name,password_hash,is_operator,created_at) VALUES('usr_u','u@b.c','U','x',0,1);
                 INSERT INTO orgs(id,slug,name,created_at,created_by) VALUES('a','acme','Acme',1,'usr_u');",
            )
            .unwrap();
        let store = Store::new(Arc::new(backend));
        store.write(move |tx| tx.kn_put_repo(&repo)).await.unwrap();
        store
    }

    fn seeded(indexed_commit: Option<&str>) -> KnRepo {
        KnRepo {
            org_id: "a".into(),
            config: json!({"url": "local:notes", "branch": "main"}),
            indexed_commit: indexed_commit.map(Into::into),
            folders_digest: Some("old".into()),
            updated_by: "usr_u".into(),
            ..row()
        }
    }

    fn entry(path: &str, body: &str) -> KnEntry {
        KnEntry {
            org_id: "a".into(),
            head: KnEntryHead {
                path: path.into(),
                folder: "org".into(),
                title: "T".into(),
                kind: "note".into(),
                share: None,
                pin: None,
                url: None,
                commit_id: "c0".into(),
                author: "A".into(),
                updated_at: 1,
            },
            body: body.into(),
        }
    }

    fn folder(path: &str, commit: &str) -> KnFolder {
        KnFolder {
            org_id: "a".into(),
            path: path.into(),
            scope_kind: "org".into(),
            scope_id: None,
            ws_id: None,
            rules: json!({}),
            rules_from: "default".into(),
            fault: None,
            commit_id: commit.into(),
        }
    }

    /// Runs `git` in `dir` with a fixed author and none of the developer's own configuration.
    fn git(dir: &Path, args: &[&str]) -> String {
        let out = std::process::Command::new("git")
            .args(args)
            .current_dir(dir)
            .env_clear()
            .env("PATH", std::env::var_os("PATH").unwrap_or_default())
            .env("HOME", dir)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_AUTHOR_NAME", "Fixture")
            .env("GIT_AUTHOR_EMAIL", "fixture@acme.test")
            .env("GIT_COMMITTER_NAME", "Fixture")
            .env("GIT_COMMITTER_EMAIL", "fixture@acme.test")
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8(out.stdout).unwrap().trim().to_string()
    }

    #[tokio::test]
    async fn a_file_that_cannot_be_read_is_named_in_the_error() {
        let dir = tempfile::tempdir().unwrap();
        git(dir.path(), &["init", "-q", "-b", "main"]);
        let commit = "2".repeat(40);
        // A well-formed object id that the clone does not hold.
        let item = TreeItem {
            path: "org/missing.md".into(),
            oid: "1".repeat(40),
            size: 10,
        };

        let e = Jobs::new(dir.path().join("knowledge"))
            .read_batch("a", dir.path(), &commit, vec![Work::Read(&item)])
            .await
            .err()
            .expect("the blob is not there");

        assert!(e.message.starts_with("org/missing.md: "), "{}", e.message);
        assert!(e.message.len() > "org/missing.md: ".len(), "{}", e.message);
        assert!(!e.unreachable);
    }

    #[tokio::test]
    async fn a_run_after_an_interrupted_one_converges() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("knowledge");
        let repo = root.join("local").join("a").join("notes");
        std::fs::create_dir_all(repo.join("org")).unwrap();
        std::fs::write(repo.join("org/keep.md"), "# Keep\nThe new body.\n").unwrap();
        git(&repo, &["init", "-q", "-b", "main"]);
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-q", "-m", "fixture"]);
        let commit = git(&repo, &["rev-parse", "HEAD"]);

        // What an interrupted large run leaves: no indexed commit, and rows the new tree does not explain.
        let store = store_with(dir.path(), seeded(None)).await;
        store
            .write(|tx| {
                tx.kn_upsert_entry(&entry("org/gone.md", "orphan"))?;
                tx.kn_upsert_entry(&entry("org/keep.md", "stale"))?;
                tx.kn_set_skipped("a", "org/old.png", Some("not_markdown"))
            })
            .await
            .unwrap();

        Jobs::new(root).run(&store, "a").await.unwrap();

        let (gone, keep, skipped, repo) = store
            .read(|tx| {
                Ok((
                    tx.kn_entry("a", "org/gone.md")?,
                    tx.kn_entry("a", "org/keep.md")?,
                    tx.kn_skipped("a", 10)?,
                    tx.kn_repo("a")?.unwrap(),
                ))
            })
            .await
            .unwrap();
        assert_eq!(repo.last_error, None);
        assert!(gone.is_none());
        assert!(keep.unwrap().body.contains("The new body."));
        assert_eq!(skipped, (vec![], 0));
        assert_eq!(repo.indexed_commit.as_deref(), Some(commit.as_str()));
    }

    /// The timer checks every organisation every few minutes, and most checks find the commit the index already has.
    /// Each of those used to rewrite the repo row only to move its "last synced" time.
    #[tokio::test]
    async fn a_quiet_run_that_finds_nothing_new_writes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("knowledge");
        let repo = root.join("local").join("a").join("notes");
        std::fs::create_dir_all(repo.join("org")).unwrap();
        std::fs::write(repo.join("org/keep.md"), "# Keep\nA body.\n").unwrap();
        git(&repo, &["init", "-q", "-b", "main"]);
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-q", "-m", "fixture"]);
        let store = store_with(dir.path(), seeded(None)).await;
        let jobs = Jobs::new(root);
        let row = || async { store.read(|tx| tx.kn_repo("a")).await.unwrap().unwrap() };
        // `last_sync_at` set to a time long past shows whether a run wrote the row.
        let st = &store;
        let mark = |r: KnRepo| {
            let marked = KnRepo {
                last_sync_at: Some(5),
                ..r
            };
            async move {
                st.write(move |tx| tx.kn_put_repo(&marked)).await.unwrap();
            }
        };

        // A quiet run with everything still to index writes like any other.
        jobs.run_quiet(&store, "a").await.unwrap();
        let first = row().await;
        assert_eq!(
            first.indexed_commit,
            Some(git(&repo, &["rev-parse", "HEAD"]))
        );
        assert!(first.last_sync_at > Some(5));

        // The same commit, the same folders, no error: nothing to write.
        mark(first).await;
        jobs.run_quiet(&store, "a").await.unwrap();
        assert_eq!(row().await.last_sync_at, Some(5));

        // Sync-now is not quiet: it records the time even when nothing changed.
        jobs.run(&store, "a").await.unwrap();
        assert!(row().await.last_sync_at > Some(5));

        // A quiet run that works still clears the error an earlier one left.
        mark(with_error(row().await, "down", true, 6)).await;
        jobs.run_quiet(&store, "a").await.unwrap();
        let cleared = row().await;
        assert_eq!(
            (
                cleared.last_error.clone(),
                cleared.last_error_at,
                cleared.unreachable_since
            ),
            (None, None, None)
        );
        assert!(cleared.last_sync_at > Some(5));

        // And one that finds a new commit indexes it.
        mark(cleared).await;
        std::fs::write(repo.join("org/new.md"), "# New\nAnother body.\n").unwrap();
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-q", "-m", "more"]);
        jobs.run_quiet(&store, "a").await.unwrap();
        let moved = row().await;
        assert_eq!(
            moved.indexed_commit,
            Some(git(&repo, &["rev-parse", "HEAD"]))
        );
        assert!(moved.last_sync_at > Some(5));
        assert!(store
            .read(|tx| tx.kn_entry("a", "org/new.md"))
            .await
            .unwrap()
            .is_some());
    }
    #[tokio::test]
    async fn the_opening_transaction_leaves_nothing_under_old_rules() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_with(dir.path(), seeded(Some("c1"))).await;
        store
            .write(|tx| {
                tx.kn_replace_folders("a", &[folder("", "c1"), folder("org", "c1")])?;
                tx.kn_upsert_entry(&entry("org/a.md", "a"))?;
                tx.kn_upsert_entry(&entry("org/b.md", "b"))?;
                tx.kn_set_skipped("a", "org/c.png", Some("not_markdown"))
            })
            .await
            .unwrap();
        let before = store.read(|tx| tx.kn_repo("a")).await.unwrap().unwrap();
        let stamp = Stamp::of(&before);
        let paths: Vec<String> = vec!["org/a.md".into(), "org/c.png".into()];
        let rows = vec![folder("", "c2")];

        // A stale run writes nothing.
        let (p, r, stale) = (
            paths.clone(),
            rows.clone(),
            Stamp {
                updated_at: 1,
                ..stamp.clone()
            },
        );
        let wrote = store
            .write(move |tx| open_large(tx, "a", &stale, &p, &r))
            .await
            .unwrap();
        assert!(!wrote);
        assert_eq!(store.read(|tx| tx.kn_folders("a")).await.unwrap().len(), 2);

        let r = rows.clone();
        let wrote = store
            .write(move |tx| open_large(tx, "a", &stamp, &paths, &r))
            .await
            .unwrap();
        assert!(wrote);
        let (a, b, skipped, folders, after) = store
            .read(|tx| {
                Ok((
                    tx.kn_entry("a", "org/a.md")?,
                    tx.kn_entry("a", "org/b.md")?,
                    tx.kn_skipped("a", 10)?,
                    tx.kn_folders("a")?,
                    tx.kn_repo("a")?.unwrap(),
                ))
            })
            .await
            .unwrap();
        assert!(a.is_none());
        assert!(b.is_some(), "a path outside the work list stays");
        assert_eq!(skipped, (vec![], 0));
        assert_eq!(folders, rows);
        assert_eq!(after.indexed_commit, None);
        assert_eq!(
            after,
            KnRepo {
                indexed_commit: None,
                ..before
            },
            "nothing else on the row changes"
        );
    }

    /// An `ACCESS` text of exactly `size` bytes that would parse as rules looser than the defaults.
    fn loose_access(size: usize) -> String {
        let head = "read org\nshare client\n#";
        let text = format!("{head}{}\n", "x".repeat(size - head.len() - 1));
        assert_eq!(text.len(), size);
        text
    }

    #[tokio::test]
    async fn an_access_file_over_the_limit_is_a_fault_of_its_folder_and_not_skipped() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("knowledge");
        let repo = root.join("local").join("a").join("notes");
        for (path, text) in [
            ("org/secret/plan.md", "# Plan\n".to_string()),
            ("org/secret/ACCESS", loose_access(MAX_ACCESS_BYTES + 1)),
            ("org/open/hello.md", "# Hello\n".to_string()),
            ("org/open/ACCESS", loose_access(MAX_ACCESS_BYTES)),
        ] {
            std::fs::create_dir_all(repo.join(path).parent().unwrap()).unwrap();
            std::fs::write(repo.join(path), text).unwrap();
        }
        git(&repo, &["init", "-q", "-b", "main"]);
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-q", "-m", "fixture"]);
        let store = store_with(dir.path(), seeded(None)).await;

        Jobs::new(root).run(&store, "a").await.unwrap();

        let (folders, skipped, repo) = store
            .read(|tx| {
                Ok((
                    tx.kn_folders("a")?,
                    tx.kn_skipped("a", 10)?,
                    tx.kn_repo("a")?.unwrap(),
                ))
            })
            .await
            .unwrap();
        assert_eq!(repo.last_error, None);
        let row = |path: &str| {
            folders
                .iter()
                .find(|f| f.path == path)
                .unwrap_or_else(|| panic!("no row for {path}"))
                .clone()
        };
        let secret = row("org/secret");
        assert_eq!(
            secret.fault.as_deref(),
            Some("The ACCESS file is too large.")
        );
        let open = row("org/open");
        assert_eq!(open.fault, None);
        assert_eq!(open.rules_from, "org/open");
        assert_eq!(skipped, (vec![], 0));
    }

    /// `<root>/local/<org>/notes` as a repository on `main` with one note; returns its path.
    fn notes_repo(root: &Path, org: &str) -> PathBuf {
        let repo = root.join("local").join(org).join("notes");
        std::fs::create_dir_all(repo.join("org")).unwrap();
        std::fs::write(repo.join("org/first.md"), "# First\nOne.\n").unwrap();
        git(&repo, &["init", "-q", "-b", "main"]);
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-q", "-m", "first"]);
        repo
    }

    /// Commits one more note and returns the new commit.
    fn commit_note(repo: &Path, name: &str) -> String {
        std::fs::write(repo.join("org").join(name), "# More\nTwo.\n").unwrap();
        git(repo, &["add", "-A"]);
        git(repo, &["commit", "-q", "-m", name]);
        git(repo, &["rev-parse", "HEAD"])
    }

    async fn indexed_commit(store: &Store, org: &str) -> Option<String> {
        let org = org.to_string();
        store
            .read(move |tx| tx.kn_repo(&org))
            .await
            .unwrap()
            .and_then(|r| r.indexed_commit)
    }

    /// Waits (at most 5 s) until the organisation's indexed commit is `want`.
    async fn reaches(store: &Store, org: &str, want: &str) -> bool {
        let until = std::time::Instant::now() + Duration::from_secs(5);
        while std::time::Instant::now() < until {
            if indexed_commit(store, org).await.as_deref() == Some(want) {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        false
    }

    /// True when the organisation's indexed commit is still not `not_want` after 300 ms.
    async fn stays_off(store: &Store, org: &str, not_want: &str) -> bool {
        tokio::time::sleep(Duration::from_millis(300)).await;
        indexed_commit(store, org).await.as_deref() != Some(not_want)
    }

    const TICK: Duration = Duration::from_millis(50);

    #[tokio::test]
    async fn the_timer_picks_up_a_commit_without_sync_now() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("knowledge");
        let repo = notes_repo(&root, "a");
        let store = store_with(dir.path(), seeded(None)).await;
        let jobs = Arc::new(Jobs::new(root));
        jobs.run(&store, "a").await.unwrap();
        assert!(indexed_commit(&store, "a").await.is_some());

        let (stop, stop_rx) = watch::channel(false);
        assert!(jobs.ensure_timer(store.clone(), stop_rx, TICK));
        let newer = commit_note(&repo, "second.md");
        assert!(
            reaches(&store, "a", &newer).await,
            "the timer never indexed {newer}"
        );
        let _ = stop.send(true);
    }

    #[test]
    fn running_now_is_a_copy_of_the_organisations_marked_running() {
        let jobs = Jobs::new(PathBuf::from("unused"));
        assert!(jobs.running_now().is_empty());
        jobs.running_set().insert("a".to_string());
        let before = jobs.running_now();
        jobs.running_set().insert("b".to_string());
        jobs.running_set().remove("a");
        assert_eq!(before, HashSet::from(["a".to_string()]));
        assert_eq!(jobs.running_now(), HashSet::from(["b".to_string()]));
    }

    #[tokio::test]
    async fn ensure_timer_starts_once() {
        let dir = tempfile::tempdir().unwrap();
        let store = store_with(dir.path(), seeded(None)).await;
        let jobs = Arc::new(Jobs::new(dir.path().join("knowledge")));
        let (stop, stop_rx) = watch::channel(false);
        assert!(jobs.ensure_timer(store.clone(), stop_rx.clone(), TICK));
        assert!(!jobs.ensure_timer(store.clone(), stop_rx, TICK));
        let _ = stop.send(true);
    }

    #[tokio::test]
    async fn the_timer_stops_when_the_portal_stops() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("knowledge");
        let repo = notes_repo(&root, "a");
        let store = store_with(dir.path(), seeded(None)).await;
        let jobs = Arc::new(Jobs::new(root));
        jobs.run(&store, "a").await.unwrap();
        let (stop, stop_rx) = watch::channel(false);
        assert!(jobs.ensure_timer(store.clone(), stop_rx, TICK));
        stop.send(true).unwrap();
        tokio::time::sleep(Duration::from_millis(100)).await;
        // From here on a live timer would have fetched this commit many times over.
        let newer = commit_note(&repo, "late.md");
        assert!(
            stays_off(&store, "a", &newer).await,
            "the timer ran after stop"
        );
    }

    #[tokio::test]
    async fn the_timer_passes_over_an_organisation_that_is_already_running() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("knowledge");
        let repo = notes_repo(&root, "a");
        let store = store_with(dir.path(), seeded(None)).await;
        let jobs = Arc::new(Jobs::new(root));
        jobs.run(&store, "a").await.unwrap();
        let newer = commit_note(&repo, "second.md");

        jobs.running_set().insert("a".to_string());
        let (stop, stop_rx) = watch::channel(false);
        assert!(jobs.ensure_timer(store.clone(), stop_rx, TICK));
        assert!(
            stays_off(&store, "a", &newer).await,
            "the timer ran an organisation that was running"
        );
        assert!(
            jobs.running_now().contains("a"),
            "the timer released a run that was not its own"
        );
        // Once the other run is over, the next round indexes the new commit.
        jobs.running_set().remove("a");
        assert!(reaches(&store, "a", &newer).await);
        let _ = stop.send(true);
    }

    /// Adds an organisation connected to `url`.
    async fn add_org(store: &Store, dir: &Path, id: &str, url: &str) {
        rusqlite::Connection::open(dir.join("portal.db"))
            .unwrap()
            .execute_batch(&format!(
                "INSERT INTO orgs(id,slug,name,created_at,created_by) VALUES('{id}','{id}','{id}',1,'usr_u');"
            ))
            .unwrap();
        let repo = KnRepo {
            org_id: id.into(),
            config: json!({"url": url, "branch": "main"}),
            ..seeded(None)
        };
        store.write(move |tx| tx.kn_put_repo(&repo)).await.unwrap();
    }

    #[tokio::test]
    async fn a_run_that_panics_stops_neither_its_round_nor_the_timer() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("knowledge");
        let repo = notes_repo(&root, "a");
        let store = store_with(dir.path(), seeded(None)).await;
        // Sorts before "a", so the panic comes first in every round.
        add_org(&store, dir.path(), "0bad", "local:notes").await;
        let jobs = Arc::new(Jobs::new(root));
        jobs.panic_on.lock().unwrap().insert("0bad".to_string());

        let (stop, stop_rx) = watch::channel(false);
        assert!(jobs.ensure_timer(store.clone(), stop_rx, TICK));
        // The same round goes on to the next organisation.
        let first = git(&repo, &["rev-parse", "HEAD"]);
        assert!(
            reaches(&store, "a", &first).await,
            "the round stopped at the panic"
        );
        assert!(
            !jobs.running_set().contains("0bad"),
            "the panicked run is still marked running"
        );
        // A later round still runs.
        let newer = commit_note(&repo, "second.md");
        assert!(
            reaches(&store, "a", &newer).await,
            "the timer ended at the panic"
        );
        let _ = stop.send(true);
    }

    #[tokio::test]
    async fn the_timer_does_nothing_while_git_is_not_usable() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("knowledge");
        notes_repo(&root, "a");
        let store = store_with(dir.path(), seeded(None)).await;
        let jobs = Arc::new(Jobs::new(root));
        jobs.git_ok.set(false).unwrap();
        let (stop, stop_rx) = watch::channel(false);
        assert!(jobs.ensure_timer(store.clone(), stop_rx, TICK));
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(indexed_commit(&store, "a").await, None);
        let _ = stop.send(true);
    }

    #[tokio::test]
    async fn one_failing_organisation_does_not_stop_the_round() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("knowledge");
        let repo = notes_repo(&root, "a");
        let store = store_with(dir.path(), seeded(None)).await;
        // An organisation whose connection cannot be fetched, and which comes first in any order.
        add_org(&store, dir.path(), "0bad", "local:missing").await;
        let jobs = Arc::new(Jobs::new(root));

        let (stop, stop_rx) = watch::channel(false);
        assert!(jobs.ensure_timer(store.clone(), stop_rx, TICK));
        let head = git(&repo, &["rev-parse", "HEAD"]);
        assert!(
            reaches(&store, "a", &head).await,
            "the good organisation was never reached"
        );
        let _ = stop.send(true);
    }

    #[tokio::test]
    async fn start_begins_the_timer_only_when_it_has_the_stop_signal() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("knowledge");
        let store = store_with(dir.path(), seeded(None)).await;
        let (stop, stop_rx) = watch::channel(false);
        // An organisation with no repository: its job starts and ends without touching git or a clone.
        let org = "nobody";

        // Without the signal, a job starts and no timer does.
        let jobs = Arc::new(Jobs::new(root.clone()));
        assert!(jobs.start(store.clone(), org.into()));
        assert!(jobs.ensure_timer(store.clone(), stop_rx.clone(), TICK));
        let _ = stop.send(true);

        // With it, the job starts the timer.
        let (stop, stop_rx) = watch::channel(false);
        let jobs = Arc::new(Jobs::new(root));
        jobs.set_stop(stop_rx.clone());
        assert!(jobs.start(store.clone(), org.into()));
        assert!(!jobs.ensure_timer(store.clone(), stop_rx, TICK));
        let _ = stop.send(true);
    }

    /// A notes repository of `files` entries over many commits, with a side branch merged in.
    fn bench_repo(root: &Path, files: usize) -> PathBuf {
        let repo = root.join("local").join("a").join("notes");
        std::fs::create_dir_all(repo.join("org")).unwrap();
        git(&repo, &["init", "-q", "-b", "main"]);
        for start in (0..files).step_by(10) {
            for i in start..(start + 10).min(files) {
                std::fs::write(
                    repo.join(format!("org/n{i}.md")),
                    format!("# Note {i}\nBody.\n"),
                )
                .unwrap();
            }
            git(&repo, &["add", "-A"]);
            git(
                &repo,
                &["commit", "-q", "-m", &format!("notes from {start}")],
            );
        }
        git(&repo, &["checkout", "-q", "-b", "side"]);
        for i in (0..files).step_by(7) {
            std::fs::write(
                repo.join(format!("org/n{i}.md")),
                format!("# Note {i}\nSide.\n"),
            )
            .unwrap();
            git(&repo, &["commit", "-q", "-am", &format!("side {i}")]);
        }
        git(&repo, &["checkout", "-q", "main"]);
        for i in (3..files).step_by(11).filter(|i| i % 7 != 0) {
            std::fs::write(
                repo.join(format!("org/n{i}.md")),
                format!("# Note {i}\nMain.\n"),
            )
            .unwrap();
            git(&repo, &["commit", "-q", "-am", &format!("main {i}")]);
        }
        git(
            &repo,
            &["merge", "-q", "--no-ff", "-m", "merge side", "side"],
        );
        repo
    }

    /// The `git` programs started while `f` runs, counted through a wrapper put first on `PATH`.
    async fn count_spawns<F: std::future::Future<Output = ()>>(bin: &Path, f: F) -> usize {
        let log = bin.join("spawns.log");
        let real = std::env::split_paths(&std::env::var_os("PATH").unwrap())
            .map(|d| d.join("git"))
            .find(|p| p.is_file())
            .unwrap();
        let shim = bin.join("git");
        std::fs::write(
            &shim,
            format!(
                "#!/bin/sh\necho x >> '{}'\nexec '{}' \"$@\"\n",
                log.display(),
                real.display()
            ),
        )
        .unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&shim, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let old = std::env::var_os("PATH").unwrap();
        let mut paths = vec![bin.to_path_buf()];
        paths.extend(std::env::split_paths(&old));
        std::env::set_var("PATH", std::env::join_paths(paths).unwrap());
        f.await;
        std::env::set_var("PATH", old);
        std::fs::read_to_string(&log).map_or(0, |s| s.lines().count())
    }

    /// Git programs and wall time of a full sync of 200 entries, then of a sync after one more commit. Run alone:
    /// `cargo test -p mini-portal --locked -- --ignored --exact knowledge::jobs::tests::sync_git_cost`.
    #[tokio::test]
    #[ignore = "a measurement, not a check"]
    async fn sync_git_cost() {
        const FILES: usize = 200;
        // Timed runs, without the counting wrapper.
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("knowledge");
        let repo = bench_repo(&root, FILES);
        let store = store_with(dir.path(), seeded(None)).await;
        let jobs = Jobs::new(root.clone());
        let t = std::time::Instant::now();
        jobs.run(&store, "a").await.unwrap();
        let full = t.elapsed();
        assert_eq!(
            store.read(|tx| tx.kn_entry_paths("a")).await.unwrap().len(),
            FILES
        );
        commit_note(&repo, "n0.md");
        let t = std::time::Instant::now();
        jobs.run(&store, "a").await.unwrap();
        let one = t.elapsed();

        // Counted runs on a fresh copy.
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("knowledge");
        let repo = bench_repo(&root, FILES);
        let store = store_with(dir.path(), seeded(None)).await;
        let bin = tempfile::tempdir().unwrap();
        let jobs = Jobs::new(root.clone());
        let full_spawns =
            count_spawns(bin.path(), async { jobs.run(&store, "a").await.unwrap() }).await;
        commit_note(&repo, "n0.md");
        std::fs::remove_file(bin.path().join("spawns.log")).unwrap();
        let one_spawns =
            count_spawns(bin.path(), async { jobs.run(&store, "a").await.unwrap() }).await;
        assert!(store
            .read(|tx| tx.kn_repo("a"))
            .await
            .unwrap()
            .unwrap()
            .last_error
            .is_none());
        println!("full sync of {FILES}: {full_spawns} git spawns, {full:?}");
        println!("sync of one changed file: {one_spawns} git spawns, {one:?}");
    }
}
