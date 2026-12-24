//! `speech` - speech to text and text to speech that run on this computer.
//!
//! Nothing is bundled with Mini. The person picks a model in an app (Voice), the host downloads a pinned
//! archive, checks its SHA-256, unpacks only the files it needs under `<profile>/speech/`, and from then on
//! `model/transcribe` and `model/speak` can use the provider `local` with no network at all.
//!
//! Ops: `catalog` (what can be installed and what is), `install {id}` (starts a download and returns at
//! once; progress is in `catalog`), `cancel {id}`, `remove {id}`, `warm {role?}` (read what is installed into the
//! system's file cache, so the next request starts fast).
//!
//! The engine (sherpa-onnx) is a set of command-line tools. It is run once per request and exits: there is
//! no server, no port and nothing left running between requests. Most of the wait of a first request is reading
//! hundreds of megabytes of model from the disk, so `warm` reads them ahead of time and lets go: the system keeps
//! them in memory while it has room, and takes the room back when it needs it. Every address and hash is a constant in
//! this file, so a new engine or model reaches people only through a reviewed release of Mini.

use crate::util::{arg_str, blocking, json, lock, opt_str, unknown_op};
use mini_contract::{BoxFuture, CapCall, CapOutput, Capability, ErrorCode, MiniError, MiniResult, SideEffect};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufReader, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const CAPABILITY: &str = "speech";
const OPS: &[&str] = &["catalog", "install", "cancel", "remove", "warm"];

/// The provider id `model/transcribe` and `model/speak` use for speech on this computer.
pub const LOCAL_PROVIDER: &str = "on-device";
/// The provider kind `model/models` reports for it.
pub const LOCAL_KIND: &str = "local_speech";

/// How long one transcription or one spoken piece may take before the tool is stopped.
const RUN_TIMEOUT: Duration = Duration::from_secs(300);
/// Largest audio the engine may hand back for one spoken piece (about 9 minutes of 24 kHz mono).
const MAX_SPOKEN_BYTES: u64 = 25 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Engine,
    Transcribe,
    Speak,
}

impl Role {
    fn as_str(self) -> &'static str {
        match self {
            Role::Engine => "engine",
            Role::Transcribe => "transcribe",
            Role::Speak => "speak",
        }
    }
}

/// One downloadable archive: the engine, or a model for it.
#[derive(Debug, Clone)]
pub struct Pack {
    pub id: &'static str,
    pub role: Role,
    pub name: &'static str,
    /// One line for the person: what it is good for.
    pub detail: &'static str,
    /// Part of the folder name, so a new version installs beside the old one instead of over it.
    pub version: &'static str,
    pub url: &'static str,
    pub sha256: &'static str,
    /// Size of the download, exactly.
    pub bytes: u64,
    pub licence: &'static str,
    /// Shown before the first install when the licence asks for attribution.
    pub notice: &'static str,
    /// Files to unpack, as paths inside the archive's top folder. An entry ending in `/` keeps a whole folder.
    pub keep: &'static [&'static str],
}

/// The engine build for this computer, when there is one.
#[cfg(target_os = "macos")]
const ENGINE: Option<Pack> = Some(Pack {
    id: "sherpa-onnx",
    role: Role::Engine,
    name: "sherpa-onnx",
    detail: "Runs the speech models.",
    version: "2.0.3",
    url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.3/sherpa-onnx-v2.0.3-osx-universal2-shared.tar.bz2",
    sha256: "563e084981190996f3f5620000b1c62447182ff01ff39dea1158df9dc4fd229c",
    bytes: 46_933_788,
    licence: "Apache-2.0",
    notice: "",
    keep: &["bin/sherpa-onnx-offline", "bin/sherpa-onnx-offline-tts", "lib/"],
});
/// Only the macOS build has been run and measured; other systems get an engine when theirs has been too.
#[cfg(not(target_os = "macos"))]
const ENGINE: Option<Pack> = None;

const MODELS: &[Pack] = &[
    Pack {
        id: "whisper-base-en",
        role: Role::Transcribe,
        name: "Whisper base (English)",
        detail: "Turns English speech into text. Fast on a laptop.",
        version: "1",
        url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-base.en.tar.bz2",
        sha256: "475bc7052ce299c007f6d5d5407ba8601f819a2867f6eecee510ed17df581542",
        bytes: 208_576_005,
        licence: "MIT",
        notice: "",
        keep: &["base.en-encoder.int8.onnx", "base.en-decoder.int8.onnx", "base.en-tokens.txt"],
    },
    Pack {
        id: "pocket-tts",
        role: Role::Speak,
        name: "Pocket TTS (English)",
        detail: "Reads replies aloud in a natural English voice.",
        version: "2026-01-26",
        url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-pocket-tts-int8-2026-01-26.tar.bz2",
        sha256: "f4da7c7bd465f7b91e89191487fe90504396a51d6f0bcf94d0787633e2657293",
        bytes: 98_337_865,
        licence: "CC-BY-4.0",
        notice: "Pocket TTS by Kyutai, licensed under CC BY 4.0.",
        keep: &[
            "lm_flow.int8.onnx",
            "lm_main.int8.onnx",
            "encoder.onnx",
            "decoder.int8.onnx",
            "text_conditioner.onnx",
            "vocab.json",
            "token_scores.json",
            "test_wavs/bria.wav",
            "LICENSE",
        ],
    },
];

/// What can be installed here: the engine for this computer and the models for it.
#[derive(Debug, Clone)]
pub struct Catalog {
    pub engine: Option<Pack>,
    pub models: Vec<Pack>,
}

impl Catalog {
    pub fn builtin() -> Self {
        Catalog { engine: ENGINE, models: MODELS.to_vec() }
    }
    fn model(&self, id: &str) -> MiniResult<&Pack> {
        self.models.iter().find(|p| p.id == id).ok_or_else(|| MiniError::not_found(format!("no speech model named `{id}`")))
    }
}

/// Where speech files live in a profile.
pub fn root(profile: &Path) -> PathBuf {
    profile.join("speech")
}

fn pack_dir(root: &Path, p: &Pack) -> PathBuf {
    root.join(p.id).join(p.version)
}

/// A pack is installed when its folder exists: it is renamed into place only after every file is unpacked.
fn installed(root: &Path, p: &Pack) -> bool {
    pack_dir(root, p).is_dir()
}

// ---------------------------------------------------------------- downloading

/// One install in progress, or the reason the last one stopped.
#[derive(Default)]
struct Job {
    received: AtomicU64,
    total: AtomicU64,
    cancel: AtomicBool,
    /// Set when the install ended in an error; the entry stays so the catalog can show why.
    failed: Mutex<Option<String>>,
}

impl Job {
    fn check(&self) -> MiniResult<()> {
        if self.cancel.load(Ordering::Relaxed) {
            return Err(MiniError::new(ErrorCode::Conflict, "The download was cancelled."));
        }
        Ok(())
    }
}

/// Opens a download starting at byte `from`. Returns the body and whether the server honoured the offset.
pub type Fetch = dyn Fn(&str, u64) -> MiniResult<(Box<dyn Read>, bool)> + Send + Sync;

fn http_fetch(url: &str, from: u64) -> MiniResult<(Box<dyn Read>, bool)> {
    static AGENT: std::sync::OnceLock<ureq::Agent> = std::sync::OnceLock::new();
    let agent = AGENT.get_or_init(|| {
        // No overall limit: a model is hundreds of megabytes. A stalled connection still ends.
        ureq::Agent::config_builder()
            .http_status_as_error(false)
            .https_only(true)
            .timeout_connect(Some(Duration::from_secs(30)))
            .timeout_per_read(Some(Duration::from_secs(120)))
            .user_agent("Mini/0.1")
            .build()
            .into()
    });
    let mut b = ureq::http::Request::builder().method("GET").uri(url);
    if from > 0 {
        b = b.header("range", format!("bytes={from}-"));
    }
    let req = b.body(()).map_err(|e| MiniError::internal(format!("bad download request: {e}")))?;
    let resp = agent.run(req).map_err(|e| {
        let code = if matches!(e, ureq::Error::Timeout(_)) { ErrorCode::Timeout } else { ErrorCode::UpstreamError };
        MiniError::new(code, format!("Could not reach the download server: {e}"))
    })?;
    match resp.status().as_u16() {
        206 => Ok((Box::new(resp.into_body().into_reader()), true)),
        200 => Ok((Box::new(resp.into_body().into_reader()), false)),
        s => Err(MiniError::new(ErrorCode::UpstreamError, format!("The download server answered {s}."))),
    }
}

fn io(e: std::io::Error, what: &str) -> MiniError {
    MiniError::internal(format!("{what}: {e}"))
}

/// Free bytes on the disk that holds `dir`, where the system can say.
#[cfg(unix)]
fn free_bytes(dir: &Path) -> Option<u64> {
    use std::os::unix::ffi::OsStrExt;
    let c = std::ffi::CString::new(dir.as_os_str().as_bytes()).ok()?;
    let mut s = std::mem::MaybeUninit::<libc::statvfs>::uninit();
    // SAFETY: `c` is a valid NUL-terminated path and `s` is writable storage of the right size; it is read
    // only after `statvfs` reports success.
    let ok = unsafe { libc::statvfs(c.as_ptr(), s.as_mut_ptr()) } == 0;
    if !ok {
        return None;
    }
    // SAFETY: `statvfs` returned 0, so it filled `s`.
    let s = unsafe { s.assume_init() };
    #[allow(clippy::unnecessary_cast)]
    Some(s.f_bavail as u64 * s.f_frsize as u64)
}
#[cfg(not(unix))]
fn free_bytes(_dir: &Path) -> Option<u64> {
    None
}

fn sha256_file(path: &Path, job: &Job) -> MiniResult<String> {
    let mut f = File::open(path).map_err(|e| io(e, "could not read the download"))?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 16];
    loop {
        job.check()?;
        let n = f.read(&mut buf).map_err(|e| io(e, "could not read the download"))?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex::encode(h.finalize()))
}

/// Download `p` to `part`, continuing a partial file when the server allows, then check size and hash.
/// A wrong file is deleted; an interrupted one is kept so the next try continues from it.
fn download(p: &Pack, part: &Path, job: &Job, fetch: &Fetch) -> MiniResult<()> {
    let mut have = fs::metadata(part).map(|m| m.len()).unwrap_or(0);
    if have > p.bytes {
        let _ = fs::remove_file(part);
        have = 0;
    }
    if have < p.bytes {
        let (mut body, resumed) = fetch(p.url, have)?;
        let mut out = if resumed && have > 0 {
            fs::OpenOptions::new().append(true).open(part)
        } else {
            job.received.fetch_sub(have, Ordering::Relaxed);
            have = 0;
            File::create(part)
        }
        .map_err(|e| io(e, "could not write the download"))?;
        let mut buf = vec![0u8; 1 << 16];
        loop {
            job.check()?;
            let n = body
                .read(&mut buf)
                .map_err(|e| MiniError::new(ErrorCode::UpstreamError, format!("The download stopped part way: {e}")))?;
            if n == 0 {
                break;
            }
            have += n as u64;
            if have > p.bytes {
                drop(out);
                let _ = fs::remove_file(part);
                return Err(MiniError::new(ErrorCode::UpstreamError, format!("The download of {} is larger than expected.", p.name)));
            }
            out.write_all(&buf[..n]).map_err(|e| io(e, "could not write the download"))?;
            job.received.fetch_add(n as u64, Ordering::Relaxed);
        }
        out.flush().map_err(|e| io(e, "could not write the download"))?;
    }
    if have < p.bytes {
        return Err(MiniError::new(ErrorCode::UpstreamError, format!("The download of {} stopped part way. Try again to continue it.", p.name)));
    }
    let got = sha256_file(part, job)?;
    if !got.eq_ignore_ascii_case(p.sha256) {
        let _ = fs::remove_file(part);
        return Err(MiniError::new(ErrorCode::UpstreamError, format!("The download of {} did not match its expected contents and was deleted.", p.name))
            .with_detail(json!({ "expected": p.sha256, "got": got })));
    }
    Ok(())
}

/// The path of an archive entry below the archive's top folder, or `None` for the top folder itself.
/// Anything that is not a plain relative path (`..`, an absolute path, a drive) is refused.
fn entry_path(raw: &Path) -> MiniResult<Option<String>> {
    let mut parts = Vec::new();
    for c in raw.components() {
        match c {
            Component::Normal(s) => parts.push(s.to_str().ok_or_else(|| MiniError::internal("the archive has a file name that is not text"))?),
            Component::CurDir => {}
            _ => return Err(MiniError::internal("the archive has a path that leaves its folder")),
        }
    }
    Ok(if parts.len() < 2 { None } else { Some(parts[1..].join("/")) })
}

fn kept(keep: &[&str], rel: &str) -> bool {
    keep.iter().any(|k| if k.ends_with('/') { rel.starts_with(k) } else { rel == *k })
}

/// Unpack the kept files of a `.tar.bz2` into `dest`. Only plain files are written, each at a path built
/// here from checked name parts; links and devices in the archive are ignored.
fn unpack(archive: &Path, dest: &Path, p: &Pack, job: &Job) -> MiniResult<()> {
    let bad = |e: std::io::Error| MiniError::internal(format!("could not unpack {}: {e}", p.name));
    let f = File::open(archive).map_err(bad)?;
    let mut ar = tar::Archive::new(bzip2::read::BzDecoder::new(BufReader::new(f)));
    let mut written = 0usize;
    for entry in ar.entries().map_err(bad)? {
        job.check()?;
        let mut e = entry.map_err(bad)?;
        if e.header().entry_type() != tar::EntryType::Regular {
            continue;
        }
        let Some(rel) = entry_path(&e.path().map_err(bad)?)? else { continue };
        if !kept(p.keep, &rel) {
            continue;
        }
        let to = rel.split('/').fold(dest.to_path_buf(), |d, part| d.join(part));
        if let Some(dir) = to.parent() {
            fs::create_dir_all(dir).map_err(bad)?;
        }
        let mut out = File::create(&to).map_err(bad)?;
        std::io::copy(&mut e, &mut out).map_err(bad)?;
        #[cfg(unix)]
        if e.header().mode().map(|m| m & 0o111 != 0).unwrap_or(false) {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&to, fs::Permissions::from_mode(0o755)).map_err(bad)?;
        }
        written += 1;
    }
    // Every file named outright must be there; a folder entry must have brought at least one file.
    for k in p.keep {
        let ok = if k.ends_with('/') { dest.join(k.trim_end_matches('/')).is_dir() } else { dest.join(k).is_file() };
        if !ok {
            return Err(MiniError::internal(format!("{} is missing `{k}` after unpacking", p.name)));
        }
    }
    if written == 0 {
        return Err(MiniError::internal(format!("{} unpacked to nothing", p.name)));
    }
    Ok(())
}

fn make_private_dir(dir: &Path) -> MiniResult<()> {
    fs::create_dir_all(dir).map_err(|e| io(e, "could not create the speech folder"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
    }
    Ok(())
}

/// Download, check and unpack one pack. Leaves nothing half-installed: the folder appears in one rename.
fn install_pack(root: &Path, p: &Pack, job: &Job, fetch: &Fetch) -> MiniResult<()> {
    if installed(root, p) {
        job.received.fetch_add(p.bytes, Ordering::Relaxed);
        return Ok(());
    }
    let downloads = root.join("downloads");
    make_private_dir(root)?;
    make_private_dir(&downloads)?;
    let part = downloads.join(format!("{}-{}.part", p.id, p.version));
    let have = fs::metadata(&part).map(|m| m.len()).unwrap_or(0).min(p.bytes);
    // The archive and its unpacked files are on disk together for a moment.
    if let Some(free) = free_bytes(root) {
        let need = (p.bytes - have) + p.bytes * 2;
        if free < need {
            return Err(MiniError::new(ErrorCode::Conflict, format!("Not enough free disk space for {}: {} MB needed, {} MB free.", p.name, need >> 20, free >> 20)));
        }
    }
    job.received.fetch_add(have, Ordering::Relaxed);
    download(p, &part, job, fetch)?;
    let dir = pack_dir(root, p);
    let tmp = dir.with_extension("unpacking");
    let _ = fs::remove_dir_all(&tmp);
    fs::create_dir_all(&tmp).map_err(|e| io(e, "could not create the speech folder"))?;
    let done = unpack(&part, &tmp, p, job).and_then(|_| fs::rename(&tmp, &dir).map_err(|e| io(e, "could not finish the install")));
    if done.is_err() {
        let _ = fs::remove_dir_all(&tmp);
    }
    // A cancelled unpack keeps the checked download; a finished or broken one has no more use for it.
    if !job.cancel.load(Ordering::Relaxed) {
        let _ = fs::remove_file(&part);
    }
    done
}

/// Install a model and, first, the engine it needs.
fn install(root: &Path, catalog: &Catalog, id: &str, job: &Job, fetch: &Fetch) -> MiniResult<()> {
    let model = catalog.model(id)?;
    let engine = catalog.engine.as_ref().ok_or_else(unsupported)?;
    install_pack(root, engine, job, fetch)?;
    install_pack(root, model, job, fetch)
}

fn unsupported() -> MiniError {
    MiniError::new(ErrorCode::Conflict, "Speech on this device is not available for this kind of computer yet.")
}

/// Remove a model, and the engine once no model is left to use it (`keep_engine`: another install needs it).
fn remove(root: &Path, catalog: &Catalog, id: &str, keep_engine: bool) -> MiniResult<()> {
    let model = catalog.model(id)?;
    let gone = |d: PathBuf| match fs::remove_dir_all(&d) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(io(e, "could not remove the files")),
        _ => Ok(()),
    };
    gone(root.join(model.id))?;
    let _ = fs::remove_file(root.join("downloads").join(format!("{}-{}.part", model.id, model.version)));
    if let Some(engine) = &catalog.engine {
        if !keep_engine && !catalog.models.iter().any(|m| installed(root, m)) {
            gone(root.join(engine.id))?;
            let _ = fs::remove_file(root.join("downloads").join(format!("{}-{}.part", engine.id, engine.version)));
        }
    }
    Ok(())
}

// ---------------------------------------------------------------- running

/// The installed model for a role (the first in catalog order) with the engine, when both are there.
fn ready<'a>(root: &Path, catalog: &'a Catalog, role: Role) -> Option<(&'a Pack, &'a Pack)> {
    let engine = catalog.engine.as_ref().filter(|e| installed(root, e))?;
    let model = catalog.models.iter().find(|m| m.role == role && installed(root, m))?;
    Some((engine, model))
}

/// The ids of the installed models: `(speech to text, text to speech)`. What `model/models` reports.
pub fn local_models(profile: &Path) -> (Option<&'static str>, Option<&'static str>) {
    let (root, catalog) = (root(profile), Catalog::builtin());
    let id = |role| ready(&root, &catalog, role).map(|(_, m)| m.id);
    (id(Role::Transcribe), id(Role::Speak))
}

/// How long files read ahead are taken to be still in memory, so a call right after a press reads nothing twice.
const WARM_FOR: Duration = Duration::from_secs(60);

/// When each pack folder was last read ahead.
type Warmed = Mutex<HashMap<PathBuf, Instant>>;

/// Read every plain file under `dir` once and keep nothing. Returns the bytes read.
fn read_ahead(dir: &Path) -> std::io::Result<u64> {
    let mut read = 0;
    let mut buf = vec![0u8; 1 << 20];
    let mut dirs = vec![dir.to_path_buf()];
    while let Some(d) = dirs.pop() {
        for entry in fs::read_dir(&d)? {
            let entry = entry?;
            // The type of the entry itself: a link is neither, so nothing outside the folder is read.
            let kind = entry.file_type()?;
            if kind.is_dir() {
                dirs.push(entry.path());
            } else if kind.is_file() {
                let mut f = File::open(entry.path())?;
                loop {
                    let n = f.read(&mut buf)?;
                    if n == 0 {
                        break;
                    }
                    read += n as u64;
                }
            }
        }
    }
    Ok(read)
}

/// Read the engine and the installed model of each of `roles` ahead of a request that is about to come. Answers the ids of
/// the models that are ready and the bytes read now (none for what was read a moment ago). Nothing installed is no error:
/// speech may come from a provider that has nothing to load here. Blocking.
fn warm(root: &Path, catalog: &Catalog, roles: &[Role], warmed: &Warmed) -> (Vec<&'static str>, u64) {
    // One at a time: a second caller waits for the first and then finds its work done.
    static ONE: Mutex<()> = Mutex::new(());
    let _turn = lock(&ONE);
    let (mut ids, mut bytes) = (Vec::new(), 0);
    for role in roles {
        let Some((engine, model)) = ready(root, catalog, *role) else { continue };
        let mut ok = true;
        for dir in [pack_dir(root, engine), pack_dir(root, model)] {
            if lock(warmed).get(&dir).is_some_and(|at| at.elapsed() < WARM_FOR) {
                continue;
            }
            match read_ahead(&dir) {
                Ok(n) => {
                    bytes += n;
                    lock(warmed).insert(dir, Instant::now());
                }
                // Removed meanwhile, or unreadable: the request itself will say so in words.
                Err(_) => ok = false,
            }
        }
        if ok {
            ids.push(model.id);
        }
    }
    (ids, bytes)
}

fn not_installed(what: &str) -> MiniError {
    MiniError::not_found(format!("No {what} model is installed on this device yet; install one in Voice › Settings."))
}

/// A file in the speech folder that is deleted when this goes out of scope.
struct Temp(PathBuf);

impl Temp {
    fn new(root: &Path, ext: &str) -> MiniResult<Temp> {
        let dir = root.join("tmp");
        make_private_dir(&dir)?;
        Ok(Temp(dir.join(format!("{:032x}.{ext}", rand::random::<u128>()))))
    }
}

impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn threads() -> String {
    std::thread::available_parallelism().map(|n| n.get().min(4)).unwrap_or(2).to_string()
}

/// Sets its flag when dropped. Hold it across the `.await` of a blocking [`transcribe`] or [`speak`] given
/// [`CancelOnDrop::flag`]: a caller that goes away then stops the engine and frees the turn for the next one.
#[derive(Default)]
pub struct CancelOnDrop(Arc<AtomicBool>);
impl CancelOnDrop {
    pub fn flag(&self) -> Arc<AtomicBool> {
        self.0.clone()
    }
}
impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Relaxed);
    }
}

/// Run an engine tool to the end and return what it printed. One at a time: a model takes hundreds of
/// megabytes of memory while it runs. `cancel` is checked while it runs: once set, the tool is killed.
fn run_tool(mut cmd: Command, what: &str, cancel: &AtomicBool) -> MiniResult<String> {
    static ONE: Mutex<()> = Mutex::new(());
    let _turn = lock(&ONE);
    let cancelled = || MiniError::new(ErrorCode::Timeout, format!("{what} on this device was cancelled."));
    if cancel.load(Ordering::Relaxed) {
        return Err(cancelled());
    }
    let mut child = cmd
        .env_clear()
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| MiniError::internal(format!("could not start the speech engine: {e}")))?;
    let drain = |r: Option<Box<dyn Read + Send>>| {
        std::thread::spawn(move || {
            let mut s = Vec::new();
            if let Some(mut r) = r {
                let _ = r.read_to_end(&mut s);
            }
            String::from_utf8_lossy(&s).into_owned()
        })
    };
    let out = drain(child.stdout.take().map(|s| Box::new(s) as Box<dyn Read + Send>));
    let err = drain(child.stderr.take().map(|s| Box::new(s) as Box<dyn Read + Send>));
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break s,
            Ok(None) if cancel.load(Ordering::Relaxed) || started.elapsed() > RUN_TIMEOUT => {
                let _ = child.kill();
                let _ = child.wait();
                if cancel.load(Ordering::Relaxed) {
                    return Err(cancelled());
                }
                return Err(MiniError::new(ErrorCode::Timeout, format!("{what} on this device took too long and was stopped.")));
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
            Err(e) => return Err(MiniError::internal(format!("the speech engine could not be watched: {e}"))),
        }
    };
    let (out, err) = (out.join().unwrap_or_default(), err.join().unwrap_or_default());
    if !status.success() {
        let last = err.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("no message");
        let last: String = last.chars().take(300).collect();
        return Err(MiniError::new(ErrorCode::UpstreamError, format!("{what} on this device failed: {last}")));
    }
    Ok(out)
}

/// The transcripts in the tool's output, one per recording in order: each line that is a JSON object with a `text`.
fn transcripts(output: &str) -> Vec<String> {
    output
        .lines()
        .filter_map(|l| {
            let v: Value = serde_json::from_str(l.trim()).ok()?;
            Some(v.get("text")?.as_str()?.trim().to_string())
        })
        .collect()
}

/// The model hears at most 30 seconds at a time; longer recordings are cut into pieces no longer than this.
const PIECE_SECS: usize = 25;
/// How far back from the end of a piece to look for a quiet moment to cut at.
const SEEK_SECS: usize = 6;

fn bad_wav(why: &str) -> MiniError {
    MiniError::invalid(format!("speech to text on this device needs a 16-bit PCM WAV recording ({why})")).with_detail(json!({ "needs": "audio/wav" }))
}

/// Cut a 16-bit PCM WAV into pieces the model can hear whole, each a WAV of its own. Cuts fall on the
/// quietest tenth of a second near the end of each piece, so words are rarely split. A short recording
/// comes back as it is.
fn split_wav(wav: &[u8]) -> MiniResult<Vec<Vec<u8>>> {
    if !is_wav(wav) {
        return Err(bad_wav("this is not a WAV file"));
    }
    let u16_at = |b: &[u8], i: usize| u16::from_le_bytes([b[i], b[i + 1]]) as usize;
    let u32_at = |b: &[u8], i: usize| u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]) as usize;
    let (mut at, mut fmt, mut data) = (12usize, None, None);
    while at + 8 <= wav.len() && data.is_none() {
        let (name, len) = (&wav[at..at + 4], u32_at(wav, at + 4));
        let body = at + 8;
        // A recorder that could not go back to fill in the length leaves it too large; take what is there.
        let end = body.saturating_add(len).min(wav.len());
        match name {
            b"fmt " if end - body >= 16 => fmt = Some((u16_at(wav, body), u16_at(wav, body + 2), u32_at(wav, body + 4), u16_at(wav, body + 14))),
            b"data" => data = Some(&wav[body..end]),
            _ => {}
        }
        at = end + (len & 1);
    }
    let ((tag, channels, rate, bits), data) = fmt.zip(data).ok_or_else(|| bad_wav("its header is incomplete"))?;
    if tag != 1 || bits != 16 || channels == 0 || channels > 2 || !(8_000..=96_000).contains(&rate) {
        return Err(bad_wav("it uses another sample format"));
    }
    let frame = channels * 2;
    let frames = data.len() / frame;
    if frames == 0 {
        return Err(MiniError::invalid("`audio` is empty: nothing was recorded"));
    }
    if frames <= rate * 30 {
        return Ok(vec![wav.to_vec()]);
    }
    let step = rate / 10;
    let loudness = |from: usize| -> u64 {
        data[from * frame..((from + step).min(frames)) * frame].as_chunks::<2>().0.iter().map(|s| i16::from_le_bytes(*s).unsigned_abs() as u64).sum()
    };
    let mut pieces = Vec::new();
    let mut start = 0;
    while start < frames {
        // What is left goes whole when the model can hear it whole.
        let mut end = if frames - start <= rate * 30 { frames } else { start + rate * PIECE_SECS };
        if end < frames {
            let from = end - rate * SEEK_SECS;
            let quiet = (from..end - step).step_by(step).min_by_key(|f| loudness(*f)).unwrap_or(end);
            end = quiet + step / 2;
        }
        let body = &data[start * frame..end * frame];
        let mut out = Vec::with_capacity(44 + body.len());
        out.extend_from_slice(b"RIFF");
        out.extend_from_slice(&(36 + body.len() as u32).to_le_bytes());
        out.extend_from_slice(b"WAVEfmt ");
        out.extend_from_slice(&16u32.to_le_bytes());
        out.extend_from_slice(&1u16.to_le_bytes());
        out.extend_from_slice(&(channels as u16).to_le_bytes());
        out.extend_from_slice(&(rate as u32).to_le_bytes());
        out.extend_from_slice(&((rate * frame) as u32).to_le_bytes());
        out.extend_from_slice(&(frame as u16).to_le_bytes());
        out.extend_from_slice(&16u16.to_le_bytes());
        out.extend_from_slice(b"data");
        out.extend_from_slice(&(body.len() as u32).to_le_bytes());
        out.extend_from_slice(body);
        pieces.push(out);
        start = end;
    }
    Ok(pieces)
}

pub fn is_wav(audio: &[u8]) -> bool {
    audio.len() > 44 && &audio[..4] == b"RIFF" && &audio[8..12] == b"WAVE"
}

/// Speech to text on this computer. `wav` is a WAV file; blocking, so call it off the async threads. Setting
/// `cancel` stops the engine (see [`CancelOnDrop`]).
pub fn transcribe(profile: &Path, wav: &[u8], cancel: &AtomicBool) -> MiniResult<String> {
    transcribe_with(&root(profile), &Catalog::builtin(), wav, cancel)
}

fn transcribe_with(root: &Path, catalog: &Catalog, wav: &[u8], cancel: &AtomicBool) -> MiniResult<String> {
    let (engine, model) = ready(root, catalog, Role::Transcribe).ok_or_else(|| not_installed("speech-to-text"))?;
    let pieces = split_wav(wav)?;
    let mut clips = Vec::new();
    for piece in &pieces {
        let clip = Temp::new(root, "wav")?;
        fs::write(&clip.0, piece).map_err(|e| io(e, "could not store the recording"))?;
        clips.push(clip);
    }
    let (e, m) = (pack_dir(root, engine), pack_dir(root, model));
    let arg = |flag: &str, file: &str| format!("--{flag}={}", m.join(file).display());
    let mut cmd = Command::new(e.join("bin").join("sherpa-onnx-offline"));
    cmd.arg(arg("whisper-encoder", "base.en-encoder.int8.onnx"))
        .arg(arg("whisper-decoder", "base.en-decoder.int8.onnx"))
        .arg(arg("tokens", "base.en-tokens.txt"))
        .arg(format!("--num-threads={}", threads()))
        .args(clips.iter().map(|c| &c.0));
    let heard = transcripts(&run_tool(cmd, "Speech to text", cancel)?);
    // One answer per piece, in order; fewer means the tool skipped one, and a partial transcript would mislead.
    if heard.len() != clips.len() {
        return Err(MiniError::new(ErrorCode::UpstreamError, "Speech to text on this device returned no transcript."));
    }
    Ok(heard.into_iter().filter(|t| !t.is_empty()).collect::<Vec<_>>().join(" "))
}

/// Text to speech on this computer: a WAV file. Blocking, so call it off the async threads. Setting `cancel`
/// stops the engine (see [`CancelOnDrop`]).
pub fn speak(profile: &Path, text: &str, speed: Option<f64>, cancel: &AtomicBool) -> MiniResult<Vec<u8>> {
    speak_with(&root(profile), &Catalog::builtin(), text, speed, cancel)
}

fn speak_with(root: &Path, catalog: &Catalog, text: &str, speed: Option<f64>, cancel: &AtomicBool) -> MiniResult<Vec<u8>> {
    let (engine, model) = ready(root, catalog, Role::Speak).ok_or_else(|| not_installed("voice"))?;
    // One line of plain text: the tool takes it as a single argument.
    let text: String = text.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    if text.trim().is_empty() {
        return Err(MiniError::invalid("`text` is empty: there is nothing to say"));
    }
    let wav = Temp::new(root, "wav")?;
    let (e, m) = (pack_dir(root, engine), pack_dir(root, model));
    let arg = |flag: &str, file: &str| format!("--{flag}={}", m.join(file).display());
    let mut cmd = Command::new(e.join("bin").join("sherpa-onnx-offline-tts"));
    cmd.arg(arg("pocket-lm-flow", "lm_flow.int8.onnx"))
        .arg(arg("pocket-lm-main", "lm_main.int8.onnx"))
        .arg(arg("pocket-encoder", "encoder.onnx"))
        .arg(arg("pocket-decoder", "decoder.int8.onnx"))
        .arg(arg("pocket-text-conditioner", "text_conditioner.onnx"))
        .arg(arg("pocket-vocab-json", "vocab.json"))
        .arg(arg("pocket-token-scores-json", "token_scores.json"))
        // The voice is the recording that ships with the model; no app can supply another.
        .arg(arg("reference-audio", "test_wavs/bria.wav"))
        .arg(format!("--num-threads={}", threads()))
        .arg(format!("--output-filename={}", wav.0.display()));
    if let Some(s) = speed {
        cmd.arg(format!("--speed={s}"));
    }
    // After `--` nothing is read as an option, whatever the text starts with.
    cmd.arg("--").arg(text.trim());
    run_tool(cmd, "Text to speech", cancel)?;
    let size = fs::metadata(&wav.0).map(|m| m.len()).unwrap_or(0);
    if size == 0 || size > MAX_SPOKEN_BYTES {
        return Err(MiniError::new(ErrorCode::UpstreamError, "Text to speech on this device returned no usable audio."));
    }
    fs::read(&wav.0).map_err(|e| io(e, "could not read the spoken audio"))
}

// ---------------------------------------------------------------- capability

#[derive(Default)]
pub struct SpeechCap {
    /// Installs in progress or failed, by speech folder and model id.
    jobs: Arc<Jobs>,
    /// What `warm` read a moment ago, by pack folder.
    warmed: Arc<Warmed>,
}

type Jobs = Mutex<HashMap<(PathBuf, String), Arc<Job>>>;

fn catalog_json(root: &Path, catalog: &Catalog, jobs: &Jobs) -> Value {
    let jobs = lock(jobs);
    let engine_ready = catalog.engine.as_ref().map(|e| installed(root, e));
    let rows: Vec<Value> = catalog
        .models
        .iter()
        .map(|m| {
            // What an install would fetch now: the model, and the engine when it is not there yet.
            let bytes = m.bytes + catalog.engine.as_ref().filter(|_| engine_ready == Some(false)).map_or(0, |e| e.bytes);
            let mut row = json!({
                "id": m.id, "role": m.role.as_str(), "name": m.name, "detail": m.detail,
                "bytes": bytes, "licence": m.licence,
            });
            if !m.notice.is_empty() {
                row["notice"] = json!(m.notice);
            }
            let job = jobs.get(&(root.to_path_buf(), m.id.to_string()));
            let failed = job.and_then(|j| lock(&j.failed).clone());
            row["state"] = json!(match (engine_ready, job, &failed) {
                (None, _, _) => "unsupported",
                (_, Some(_), None) => "installing",
                _ if engine_ready == Some(true) && installed(root, m) => "installed",
                (_, _, Some(_)) => "failed",
                _ => "available",
            });
            if let (Some(j), None) = (job, &failed) {
                row["received"] = json!(j.received.load(Ordering::Relaxed));
                row["total"] = json!(j.total.load(Ordering::Relaxed));
            }
            if let Some(why) = failed {
                row["error"] = json!(why);
            }
            row
        })
        .collect();
    json!({ "supported": catalog.engine.is_some(), "items": rows })
}

/// Start installing `id` on a background thread unless it is installed or already on its way.
fn start_install(root: PathBuf, catalog: Catalog, jobs: Arc<Jobs>, id: String, fetch: Arc<Fetch>) -> MiniResult<()> {
    let model = catalog.model(&id)?.clone();
    let engine = catalog.engine.clone().ok_or_else(unsupported)?;
    let key = (root.clone(), id.clone());
    let job = {
        let mut map = lock(&jobs);
        if map.get(&key).is_some_and(|j| lock(&j.failed).is_none()) || (installed(&root, &engine) && installed(&root, &model)) {
            return Ok(());
        }
        let job = Arc::new(Job::default());
        // An engine that is already installed is counted as received, so the total always holds both.
        job.total.store(engine.bytes + model.bytes, Ordering::Relaxed);
        map.insert(key.clone(), job.clone());
        job
    };
    std::thread::Builder::new()
        .name("speech-install".into())
        .spawn(move || {
            // One install at a time: two models share the engine's download.
            static ONE: Mutex<()> = Mutex::new(());
            let result = {
                let _turn = lock(&ONE);
                job.check().and_then(|_| install(&root, &catalog, &id, &job, &*fetch))
            };
            let mut map = lock(&jobs);
            match result {
                Err(e) if !job.cancel.load(Ordering::Relaxed) => *lock(&job.failed) = Some(e.message),
                _ => {
                    map.remove(&key);
                }
            }
        })
        .map_err(|e| MiniError::internal(format!("could not start the download: {e}")))?;
    Ok(())
}

impl Capability for SpeechCap {
    fn id(&self) -> &'static str {
        CAPABILITY
    }
    fn ops(&self) -> &'static [&'static str] {
        OPS
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        match op {
            // A download from a fixed address; nothing of the person's is sent.
            "install" => SideEffect::External,
            "remove" => SideEffect::Destructive,
            "cancel" => SideEffect::Local,
            _ => SideEffect::None,
        }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        let jobs = self.jobs.clone();
        let warmed = self.warmed.clone();
        Box::pin(async move {
            let root = root(&call.env.profile_dir());
            let catalog = Catalog::builtin();
            match call.op.as_str() {
                "catalog" => {}
                "warm" => {
                    let roles: &[Role] = match opt_str(&call.args, "role") {
                        None => &[Role::Transcribe, Role::Speak],
                        Some("transcribe") => &[Role::Transcribe],
                        Some("speak") => &[Role::Speak],
                        Some(_) => return Err(MiniError::invalid("`role` must be transcribe or speak")),
                    };
                    let (ready, bytes) = blocking(move || Ok(warm(&root, &catalog, roles, &warmed))).await?;
                    return json(json!({ "ready": ready, "bytes": bytes }));
                }
                "install" => {
                    let id = arg_str(&call.args, "id")?.to_string();
                    start_install(root.clone(), catalog.clone(), jobs.clone(), id, Arc::new(http_fetch))?;
                }
                "cancel" => {
                    let id = arg_str(&call.args, "id")?.to_string();
                    catalog.model(&id)?;
                    let mut map = lock(&jobs);
                    let key = (root.clone(), id);
                    // A running install stops at its next step and clears itself; a failed one is just forgotten.
                    if let Some(j) = map.get(&key).cloned() {
                        j.cancel.store(true, Ordering::Relaxed);
                        if lock(&j.failed).is_some() {
                            map.remove(&key);
                        }
                    }
                }
                "remove" => {
                    let id = arg_str(&call.args, "id")?.to_string();
                    catalog.model(&id)?;
                    let key = (root.clone(), id.clone());
                    let installing = {
                        let mut map = lock(&jobs);
                        if map.get(&key).is_some_and(|j| lock(&j.failed).is_none()) {
                            return Err(MiniError::new(ErrorCode::Conflict, "This model is still installing; cancel it first."));
                        }
                        map.remove(&key);
                        map.iter().any(|((r, _), j)| *r == root && lock(&j.failed).is_none())
                    };
                    let (r, c) = (root.clone(), catalog.clone());
                    blocking(move || remove(&r, &c, &id, installing)).await?;
                }
                other => return Err(unknown_op(CAPABILITY, other)),
            }
            json(catalog_json(&root, &catalog, &jobs))
        })
    }
}

#[cfg(test)]
#[path = "tests/speech.rs"]
pub(crate) mod tests;
