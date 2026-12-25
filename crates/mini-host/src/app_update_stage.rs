//! Getting a newer Mini onto the disk, safely: download it, check it against the release key, hold it ready.
//!
//! This file never replaces the running app. The stages are [`Stage::Available`] (a newer version is known),
//! `Downloading`, `Ready` (the file is on disk and verified) and `Failed` (with a sentence saying why). Installing is
//! `app_update_install.rs`: it takes the held file from [`staged_artifact`], checks the kept signed list again
//! ([`verify_staged`]) and hands it to the swap in `app_update_swap.rs`.
//!
//! What is trusted: nothing the network says about itself. The download address is built here from the repository, the
//! version and the file name; the checksum list (`SHA256SUMS`) is accepted only with a valid minisign signature
//! (`SHA256SUMS.minisig`) from the public key compiled into this build ([`PUBKEY`], from `MINI_MINISIGN_PUBKEY` at build
//! time, the same key `docs/RELEASING.md` publishes); the file is kept only when its SHA-256 is the one that signed list
//! gives. A build without that key refuses to download at all.

use crate::app_update::{self, Available};
use crate::state::{HostState, S};
use base64::Engine as _;
use blake2::{Blake2b512, Digest as _};
use ed25519_dalek::{Signature, VerifyingKey};
use mini_contract::{ErrorCode, Event, MiniError, MiniResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest as _, Sha256};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

/// The release public key (the base64 line of `mini.pub`), baked in by the release build. Absent in a local build.
pub fn release_key() -> Option<&'static str> {
    configured(option_env!("MINI_MINISIGN_PUBKEY"))
}

/// A key variable that was set but left empty (`MINI_MINISIGN_PUBKEY=`, an unset repository variable expanding to nothing) is no key.
fn configured(raw: Option<&str>) -> Option<&str> {
    raw.map(str::trim).filter(|k| !k.is_empty())
}

const MAX_SUMS: u64 = 256 * 1024;
const MAX_SIG: u64 = 4 * 1024;
const MAX_ARTIFACT: u64 = 1024 * 1024 * 1024;
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(30 * 60);
const SMALL_TIMEOUT: Duration = Duration::from_secs(20);

const NO_KEY: &str = "This copy of Mini cannot check a download, so it will not fetch one. Get the update from the release page.";
const UNREACHABLE: &str = "Mini could not reach the download. It will not change anything; try again later.";
const BAD_SIGNATURE: &str = "The release's signature did not match, so Mini did not download the update.";
const BAD_HASH: &str = "The download did not match the release's checksum, so Mini discarded it.";
const NOT_LISTED: &str = "The release does not list a download for this computer, so Mini did not fetch one.";
pub(crate) const CHANGED: &str = "The downloaded update no longer passes its check against Mini's release key, so Mini did not install it. Download it again.";
const NO_DISK: &str = "Mini could not save the download. Check that the disk has room.";

/// How far an update has got.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Stage {
    Available,
    Downloading,
    Ready,
    Failed,
}

/// What is remembered about the download of one version.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StageRecord {
    pub version: String,
    pub stage: Stage,
    /// The file name and SHA-256 of the verified download (set when `Ready`).
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub sha256: Option<String>,
    #[serde(default)]
    pub error: Option<String>,
}

/// The stage the shell shows for `available`: a record for another version is a record for a release that has been replaced.
pub fn view(record: Option<&StageRecord>, available: &Available) -> Value {
    match record.filter(|r| r.version == available.version) {
        Some(r) => json!({ "state": r.stage, "error": r.error }),
        None => json!({ "state": Stage::Available, "error": null }),
    }
}

// ---------------------------------------------------------------- debug preview

/// `GX_SHOW=update-available` (or `update-available:downloading|ready|failed`) in a debug build: show that stage without a
/// release, a network or a key. Never present in a release build.
pub fn preview() -> Option<(Available, Value)> {
    #[cfg(debug_assertions)]
    {
        parse_preview(&std::env::var("GX_SHOW").ok()?)
    }
    #[cfg(not(debug_assertions))]
    {
        None
    }
}

#[cfg_attr(not(debug_assertions), allow(dead_code))]
fn parse_preview(spec: &str) -> Option<(Available, Value)> {
    let stage = match spec.strip_prefix("update-available")? {
        "" => Stage::Available,
        ":downloading" => Stage::Downloading,
        ":ready" => Stage::Ready,
        ":failed" => Stage::Failed,
        _ => return None,
    };
    let available = Available {
        version: "99.0.0".into(),
        url: "https://github.com/preview/mini/releases/tag/v99.0.0".into(),
        prerelease: false,
        published: Some("2026-12-01T10:00:00Z".into()),
    };
    let error = (stage == Stage::Failed).then_some(UNREACHABLE);
    Some((available, json!({ "state": stage, "error": error })))
}

// ---------------------------------------------------------------- verifying

fn b64(line: &str) -> Result<Vec<u8>, String> {
    base64::engine::general_purpose::STANDARD.decode(line.trim()).map_err(|e| e.to_string())
}

/// The first line that is not minisign's "untrusted comment" header.
fn data_lines(text: &str) -> impl Iterator<Item = &str> {
    text.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with("untrusted comment:"))
}

/// Check `sig_file` (a `.minisig`) over `message` with the minisign public key `pubkey` (the base64 line, or a whole `.pub`
/// file). Both minisign algorithms are understood: `Ed` signs the message, `ED` signs its BLAKE2b-512 digest. The trusted
/// comment is signed too (by the global signature); it is returned once that signature holds, so a caller can rely on it.
pub fn verify_minisign(pubkey: &str, message: &[u8], sig_file: &str) -> Result<String, String> {
    let key = b64(data_lines(pubkey).next().ok_or("no public key")?)?;
    if key.len() != 42 || &key[..2] != b"Ed" {
        return Err("not a minisign public key".into());
    }
    let verifying = VerifyingKey::from_bytes(&<[u8; 32]>::try_from(&key[10..]).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let mut lines = sig_file.lines().map(str::trim).filter(|l| !l.is_empty());
    let _untrusted = lines.next().filter(|l| l.starts_with("untrusted comment:")).ok_or("not a minisign signature")?;
    let sig = b64(lines.next().ok_or("no signature")?)?;
    if sig.len() != 74 {
        return Err("not a minisign signature".into());
    }
    if sig[2..10] != key[2..10] {
        return Err("signed by a different key".into());
    }
    let signature = Signature::from_bytes(&<[u8; 64]>::try_from(&sig[10..]).map_err(|e| e.to_string())?);
    let signed: Vec<u8> = match &sig[..2] {
        b"Ed" => message.to_vec(),
        b"ED" => Blake2b512::digest(message).to_vec(),
        _ => return Err("unknown signature algorithm".into()),
    };
    verifying.verify_strict(&signed, &signature).map_err(|e| e.to_string())?;
    let comment = lines.next().and_then(|l| l.strip_prefix("trusted comment:")).map(|c| c.strip_prefix(' ').unwrap_or(c)).ok_or("no trusted comment")?;
    let global = b64(lines.next().ok_or("no global signature")?)?;
    let global = Signature::from_bytes(&<[u8; 64]>::try_from(global.as_slice()).map_err(|_| "not a minisign signature".to_string())?);
    let covered = [&sig[10..], comment.as_bytes()].concat();
    verifying.verify_strict(&covered, &global).map_err(|e| e.to_string())?;
    Ok(comment.to_string())
}

/// The SHA-256 a `sha256sum`-style list gives for `name`. A name listed twice with different hashes is no answer.
pub fn checksum_for(sums: &str, name: &str) -> Option<String> {
    let mut found: Option<String> = None;
    for line in sums.lines() {
        let Some((hash, file)) = line.trim().split_once(char::is_whitespace) else { continue };
        if file.trim_start().trim_start_matches('*') != name {
            continue;
        }
        let hash = hash.to_ascii_lowercase();
        if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        match &found {
            Some(prev) if *prev != hash => return None,
            _ => found = Some(hash),
        }
    }
    found
}

/// The release file the desktop shell installs from, for this kind of computer. Linux ships an x86-64 AppImage only.
pub fn artifact_name(version: &str, os: &str, arch: &str) -> Option<String> {
    match (os, arch) {
        ("macos", _) => Some(format!("Mini-{version}-macos-universal.zip")),
        ("windows", "x86_64") => Some(format!("Mini-{version}-windows-x64-setup.exe")),
        ("linux", "x86_64") => Some(format!("Mini-{version}-linux-x64.AppImage")),
        _ => None,
    }
}

fn sha256_file(path: &Path) -> std::io::Result<String> {
    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            return Ok(hex::encode(hasher.finalize()));
        }
        hasher.update(&buf[..n]);
    }
}

// ---------------------------------------------------------------- fetching

/// The network, so tests can stand in for it.
pub trait Source {
    fn text(&self, url: &str, max: u64) -> Result<String, String>;
    /// Save the body at `url` to `dest`, refusing more than `max` bytes.
    fn file(&self, url: &str, dest: &Path, max: u64) -> Result<(), String>;
}

struct Http;

impl Http {
    fn get(url: &str, timeout: Duration) -> Result<ureq::http::Response<ureq::Body>, String> {
        let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(timeout)).build().into();
        let resp = agent.get(url).header("User-Agent", concat!("Mini/", env!("CARGO_PKG_VERSION"))).call().map_err(|e| e.to_string())?;
        if resp.status().is_success() {
            Ok(resp)
        } else {
            Err(format!("status {}", resp.status()))
        }
    }
}

impl Source for Http {
    fn text(&self, url: &str, max: u64) -> Result<String, String> {
        Self::get(url, SMALL_TIMEOUT)?.body_mut().with_config().limit(max).read_to_string().map_err(|e| e.to_string())
    }

    fn file(&self, url: &str, dest: &Path, max: u64) -> Result<(), String> {
        let mut resp = Self::get(url, DOWNLOAD_TIMEOUT)?;
        let mut reader = resp.body_mut().with_config().limit(max).reader();
        let mut out = std::fs::File::create(dest).map_err(|e| e.to_string())?;
        std::io::copy(&mut reader, &mut out).map(|_| ()).map_err(|e| e.to_string())
    }
}

/// A verified download.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Staged {
    pub name: String,
    pub sha256: String,
}

/// Where the verified files live: one folder per version, so a newer download clears the older one.
fn root(profile: &Path) -> PathBuf {
    profile.join("updates").join("app")
}

pub(crate) fn dir_for(profile: &Path, version: &str) -> PathBuf {
    root(profile).join(version)
}

/// The signed list and its signature are kept beside the download under these names, so the install step can check the
/// signature again instead of trusting what was recorded at download time.
const SUMS_FILE: &str = "SHA256SUMS";
const SIG_FILE: &str = "SHA256SUMS.minisig";

/// Fetch the signed checksum list, check its signature, download the file for this computer and keep it only if it hashes to
/// the listed value. On any failure the folder is left without the file. The `Err` is a sentence for the person.
pub fn fetch_verified(profile: &Path, repo: &str, version: &str, pubkey: Option<&str>, os: &str, arch: &str, src: &dyn Source) -> Result<Staged, String> {
    fetch_verified_as(profile, repo, version, pubkey, artifact_name(version, os, arch), src)
}

/// [`fetch_verified`] for a named release file (`None`: the release has none for this computer). The install step picks the
/// name, since a copy installed from the tarball is replaced from the tarball, not from the AppImage.
pub fn fetch_verified_as(profile: &Path, repo: &str, version: &str, pubkey: Option<&str>, name: Option<String>, src: &dyn Source) -> Result<Staged, String> {
    let pubkey = configured(pubkey).ok_or(NO_KEY)?;
    let name = name.ok_or(NOT_LISTED)?;
    let base = format!("https://github.com/{repo}/releases/download/v{version}");
    let sums = src.text(&format!("{base}/SHA256SUMS"), MAX_SUMS).map_err(|_| UNREACHABLE)?;
    let sig = src.text(&format!("{base}/SHA256SUMS.minisig"), MAX_SIG).map_err(|_| UNREACHABLE)?;
    let expected = signed_checksum(pubkey, version, &name, &sums, &sig)?;

    let _ = std::fs::remove_dir_all(root(profile));
    let dir = dir_for(profile, version);
    std::fs::create_dir_all(&dir).map_err(|_| NO_DISK)?;
    let part = dir.join(format!("{name}.part"));
    let outcome = (|| {
        src.file(&format!("{base}/{name}"), &part, MAX_ARTIFACT).map_err(|_| UNREACHABLE)?;
        if sha256_file(&part).map_err(|_| NO_DISK)? != expected {
            return Err(BAD_HASH);
        }
        std::fs::write(dir.join(SUMS_FILE), &sums).map_err(|_| NO_DISK)?;
        std::fs::write(dir.join(SIG_FILE), &sig).map_err(|_| NO_DISK)?;
        std::fs::rename(&part, dir.join(&name)).map_err(|_| NO_DISK)
    })();
    if let Err(e) = outcome {
        let _ = std::fs::remove_dir_all(&dir);
        return Err(e.into());
    }
    Ok(Staged { name, sha256: expected })
}

/// The SHA-256 the list gives for `name`, once the list's signature holds for this key and names this release.
fn signed_checksum(pubkey: &str, version: &str, name: &str, sums: &str, sig: &str) -> Result<String, String> {
    let signed_for = verify_minisign(pubkey, sums.as_bytes(), sig).map_err(|_| BAD_SIGNATURE)?;
    // The list is signed for one release (`release.yml` writes `Mini v<version>` as the trusted comment): an older signed list
    // served at this tag's address is refused, not trusted.
    if signed_for != format!("Mini v{version}") {
        return Err(BAD_SIGNATURE.into());
    }
    checksum_for(sums, name).ok_or_else(|| NOT_LISTED.into())
}

/// The install step's own check of a held download: the kept list must still carry a valid signature from the release key
/// and name this release, and the file must still hash to the value that list gives. Nothing recorded earlier is trusted,
/// so a file, a list or a record changed after the download is refused. The `Err` is a sentence for the person.
pub fn verify_staged(profile: &Path, version: &str, name: &str, pubkey: Option<&str>) -> Result<PathBuf, String> {
    verify_staged_inner(profile, version, name, pubkey, None)
}

/// Like [`verify_staged`], also checking that the single SHA-256 pass matches `recorded_sha256` from the
/// download stage record (so installing does not hash a 100–500 MB release artifact twice).
pub(crate) fn verify_staged_matching(
    profile: &Path,
    version: &str,
    name: &str,
    pubkey: Option<&str>,
    recorded_sha256: &str,
) -> Result<PathBuf, String> {
    verify_staged_inner(profile, version, name, pubkey, Some(recorded_sha256))
}

fn verify_staged_inner(
    profile: &Path,
    version: &str,
    name: &str,
    pubkey: Option<&str>,
    recorded_sha256: Option<&str>,
) -> Result<PathBuf, String> {
    let pubkey_checked = if recorded_sha256.is_none() {
        Some(configured(pubkey).ok_or(NO_KEY)?)
    } else {
        None
    };
    // Both come from a stored record: neither may name anything outside the folder for this version.
    if semver::Version::parse(version).is_err() || Path::new(name).file_name().and_then(|n| n.to_str()) != Some(name) {
        return Err(CHANGED.into());
    }
    let dir = dir_for(profile, version);
    let path = dir.join(name);
    if !std::fs::symlink_metadata(&path).is_ok_and(|m| m.is_file()) {
        return Err(CHANGED.into());
    }
    let actual = sha256_file(&path).map_err(|_| CHANGED)?;
    if let Some(rec) = recorded_sha256 {
        if actual != rec {
            return Err(CHANGED.into());
        }
    }
    let pubkey = match pubkey_checked {
        Some(k) => k,
        None => configured(pubkey).ok_or(NO_KEY)?,
    };
    let read = |file: &str, max: u64| -> Result<String, String> {
        let path = dir.join(file);
        let meta = std::fs::symlink_metadata(&path).map_err(|_| CHANGED)?;
        if !meta.is_file() || meta.len() > max {
            return Err(CHANGED.into());
        }
        std::fs::read_to_string(&path).map_err(|_| CHANGED.into())
    };
    let sums = read(SUMS_FILE, MAX_SUMS)?;
    let sig = read(SIG_FILE, MAX_SIG)?;
    let expected = signed_checksum(pubkey, version, name, &sums, &sig).map_err(|_| CHANGED)?;
    if actual != expected {
        return Err(CHANGED.into());
    }
    Ok(path)
}

/// Forget a held download (after it is installed, or when it no longer passes its check).
pub(crate) fn discard(profile: &Path) {
    let _ = std::fs::remove_dir_all(root(profile));
}

/// The verified download, ready for the desktop shell to install. The file is hashed again against the recorded value, so a
/// file changed after it was verified is not handed over.
pub fn staged_artifact(state: &HostState) -> Option<PathBuf> {
    let s = app_update::load(state);
    let available = app_update::available_of(&s)?;
    let record = s.stage.filter(|r| r.stage == Stage::Ready && r.version == available.version)?;
    let path = dir_for(&state.profile, &record.version).join(record.name?);
    (sha256_file(&path).ok()? == record.sha256?).then_some(path)
}

// ---------------------------------------------------------------- the stages

/// The stage record for `available`, built from one step's outcome.
fn stage_record(available: &Available, stage: Stage, staged: Option<&Staged>, error: Option<String>) -> StageRecord {
    StageRecord { version: available.version.clone(), stage, name: staged.map(|d| d.name.clone()), sha256: staged.map(|d| d.sha256.clone()), error }
}

fn announce(state: &HostState, r: &StageRecord) {
    state.emit(Event::new("app.update.stage", json!({ "version": r.version, "state": r.stage, "error": r.error })));
}

pub(crate) fn record(state: &HostState, available: &Available, stage: Stage, staged: Option<&Staged>, error: Option<String>) {
    let r = stage_record(available, stage, staged, error);
    app_update::update(state, |s| s.stage = Some(r.clone()));
    announce(state, &r);
}

/// Start a download: the newer version must be known and not already on its way. Marks it `Downloading` and returns it. The
/// check and the mark are one locked step, so two requests at once cannot both start.
pub fn begin(state: &HostState, pubkey: Option<&str>) -> Result<Available, MiniError> {
    if configured(pubkey).is_none() {
        return Err(MiniError::new(ErrorCode::InvalidInput, NO_KEY));
    }
    let (available, r) = app_update::update(state, |s| {
        let available = app_update::available_of(s).ok_or_else(|| MiniError::new(ErrorCode::NotFound, "There is no newer Mini to download."))?;
        match s.stage.as_ref().filter(|r| r.version == available.version).map(|r| r.stage) {
            Some(Stage::Downloading) => return Err(MiniError::new(ErrorCode::Conflict, "Mini is already downloading this update.")),
            Some(Stage::Ready) => return Err(MiniError::new(ErrorCode::Conflict, "This update is already downloaded.")),
            _ => {}
        }
        let r = stage_record(&available, Stage::Downloading, None, None);
        s.stage = Some(r.clone());
        Ok((available, r))
    })?;
    announce(state, &r);
    Ok(available)
}

/// Do the download that [`begin`] started and record how it ended.
pub fn finish(state: &HostState, available: &Available, repo: &str, pubkey: Option<&str>, os: &str, arch: &str, src: &dyn Source) {
    finish_as(state, available, repo, pubkey, artifact_name(&available.version, os, arch), src)
}

/// [`finish`] for a named release file (see [`fetch_verified_as`]).
pub fn finish_as(state: &HostState, available: &Available, repo: &str, pubkey: Option<&str>, name: Option<String>, src: &dyn Source) {
    match fetch_verified_as(&state.profile, repo, &available.version, pubkey, name, src) {
        Ok(staged) => record(state, available, Stage::Ready, Some(&staged), None),
        Err(message) => record(state, available, Stage::Failed, None, Some(message)),
    }
}

/// A download that was running when Mini closed is over: say so, so the person can start it again.
pub fn settle_interrupted(state: &HostState) {
    let s = app_update::load(state);
    if let Some(r) = s.stage.as_ref().filter(|r| r.stage == Stage::Downloading) {
        let available = Available { version: r.version.clone(), url: String::new(), prerelease: false, published: None };
        let _ = std::fs::remove_dir_all(root(&state.profile));
        record(state, &available, Stage::Failed, None, Some("Mini closed before the download finished. Start it again.".into()));
    }
}

/// `POST /api/v1/app-update/download`: begin, then fetch in the background. The answer is the status, which says
/// `downloading`; the end of it arrives as an `app.update.stage` event and in the status.
pub async fn download(state: &S) -> MiniResult<Value> {
    download_with(state, app_update::release_repo(), release_key(), Arc::new(Http)).await
}

/// [`download`] with the release page, the key and the network given, so a test can stand in for each.
async fn download_with(state: &S, repo: Option<&'static str>, pubkey: Option<&'static str>, src: Arc<dyn Source + Send + Sync>) -> MiniResult<Value> {
    let repo = repo.ok_or_else(|| MiniError::new(ErrorCode::NotFound, "This copy of Mini has no release page to download from."))?;
    let available = begin(state, pubkey)?;
    let st = state.clone();
    // The file is the one this copy of Mini can be replaced from (the tarball for a copy installed from the tarball).
    let name = crate::app_update_swap::artifact_name(crate::app_update_install::this_install(), &available.version, std::env::consts::OS, std::env::consts::ARCH);
    tokio::task::spawn_blocking(move || finish_as(&st, &available, repo, pubkey, name, src.as_ref()));
    Ok(app_update::status(state))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};
    use std::cell::RefCell;
    use std::collections::HashMap;

    const KEY_ID: [u8; 8] = *b"01234567";

    pub(crate) fn signing() -> SigningKey {
        SigningKey::from_bytes(&[7u8; 32])
    }

    pub(crate) fn pubkey_line() -> String {
        let mut raw = b"Ed".to_vec();
        raw.extend_from_slice(&KEY_ID);
        raw.extend_from_slice(signing().verifying_key().as_bytes());
        base64::engine::general_purpose::STANDARD.encode(raw)
    }

    /// A `.minisig` over `message`, hashed ("ED") or plain ("Ed") the way minisign does either.
    fn sign(message: &[u8], prehashed: bool) -> String {
        sign_for(message, prehashed, "t")
    }

    /// The same with a chosen trusted comment, which the global signature covers as minisign does.
    pub(crate) fn sign_for(message: &[u8], prehashed: bool, comment: &str) -> String {
        let signed: Vec<u8> = if prehashed { Blake2b512::digest(message).to_vec() } else { message.to_vec() };
        let mut raw = if prehashed { b"ED".to_vec() } else { b"Ed".to_vec() };
        raw.extend_from_slice(&KEY_ID);
        let sig = signing().sign(&signed).to_bytes();
        raw.extend_from_slice(&sig);
        let global = signing().sign(&[sig.as_slice(), comment.as_bytes()].concat()).to_bytes();
        let b64 = |b: &[u8]| base64::engine::general_purpose::STANDARD.encode(b);
        format!("untrusted comment: signature\n{}\ntrusted comment: {comment}\n{}\n", b64(&raw), b64(&global))
    }

    pub(crate) fn hash(bytes: &[u8]) -> String {
        hex::encode(Sha256::digest(bytes))
    }

    /// The network as a table of URL to body; every URL asked for is remembered.
    #[derive(Default)]
    pub(crate) struct Fake {
        pub(crate) bodies: HashMap<String, Vec<u8>>,
        pub(crate) asked: RefCell<Vec<String>>,
    }
    impl Source for Fake {
        fn text(&self, url: &str, _: u64) -> Result<String, String> {
            self.asked.borrow_mut().push(url.into());
            self.bodies.get(url).map(|b| String::from_utf8_lossy(b).into_owned()).ok_or_else(|| "status 404".into())
        }
        fn file(&self, url: &str, dest: &Path, _: u64) -> Result<(), String> {
            self.asked.borrow_mut().push(url.into());
            let body = self.bodies.get(url).ok_or("status 404")?;
            std::fs::write(dest, body).map_err(|e| e.to_string())
        }
    }

    const BASE: &str = "https://github.com/acme/mini/releases/download/v0.3.1";
    const NAME: &str = "Mini-0.3.1-linux-x64.AppImage";

    fn release(file: &[u8], listed: &[u8], prehashed: bool) -> Fake {
        let sums = format!("{}  {NAME}\n{}  other.zip\n", hash(listed), hash(b"x"));
        let mut f = Fake::default();
        f.bodies.insert(format!("{BASE}/SHA256SUMS.minisig"), sign_for(sums.as_bytes(), prehashed, "Mini v0.3.1").into_bytes());
        f.bodies.insert(format!("{BASE}/SHA256SUMS"), sums.into_bytes());
        f.bodies.insert(format!("{BASE}/{NAME}"), file.to_vec());
        f
    }

    fn fetch(dir: &Path, src: &Fake, key: Option<&str>) -> Result<Staged, String> {
        fetch_verified(dir, "acme/mini", "0.3.1", key, "linux", "x86_64", src)
    }

    #[test]
    fn both_minisign_algorithms_verify_and_tampering_does_not() {
        let key = pubkey_line();
        for prehashed in [false, true] {
            let sig = sign(b"list", prehashed);
            assert!(verify_minisign(&key, b"list", &sig).is_ok(), "prehashed={prehashed}");
            assert!(verify_minisign(&key, b"list!", &sig).is_err());
        }
        let other = base64::engine::general_purpose::STANDARD.encode([b"Ed".as_slice(), b"99999999", &[1u8; 32]].concat());
        assert!(verify_minisign(&other, b"list", &sign(b"list", false)).is_err(), "another key");
        assert!(verify_minisign("not base64!", b"list", &sign(b"list", false)).is_err());
        assert!(verify_minisign(&key, b"list", "untrusted comment: x\nAAAA\n").is_err());
    }

    #[test]
    fn a_real_minisign_file_pair_is_read() {
        // Made by `minisign -G` and `minisign -S` (the release workflow's own tool).
        let pubfile = "untrusted comment: minisign public key 0F44D39AE1AFB51B\nRWQbta/hmtNED0iUsYWJOhrCJwWvloPP87NVnnzM/wDrrp1MKsVShdIc\n";
        let sig = "untrusted comment: signature from minisign secret key\nRUQbta/hmtNED61at8G5RvVlgU0TZOkBRJcnG62ilcXyRaxwVRap3g8AeUSw8zv7Si6UDzNZWioZzFy9nBn7I60ybYGZ7DOjnQQ=\ntrusted comment: timestamp:1796982568\tfile:m\thashed\nfS5TcO3OdAcRvdI0mxcewNn1GjC67SYszsBBwz0kLw8nk1B3B+i7WfhSHJWawcZtWFpcQ1eFNMC8sgjmQsrwAw==\n";
        assert_eq!(verify_minisign(pubfile, b"hi\n", sig).unwrap(), "timestamp:1796982568\tfile:m\thashed");
        assert!(verify_minisign(pubfile, b"ho\n", sig).is_err());
        let retitled = sig.replace("file:m", "file:x");
        assert!(verify_minisign(pubfile, b"hi\n", &retitled).is_err(), "the trusted comment is signed");
    }

    #[test]
    fn checksums_are_read_exactly() {
        let h = "a".repeat(64);
        let list = format!("{h}  Mini-1.zip\n{h} *Mini-2.zip\n{}  Mini-3.zip\n{h}  Mini-3.zip\nshort  Mini-4.zip\n", "b".repeat(64));
        assert_eq!(checksum_for(&list, "Mini-1.zip"), Some(h.clone()));
        assert_eq!(checksum_for(&list, "Mini-2.zip"), Some(h));
        assert_eq!(checksum_for(&list, "Mini-3.zip"), None, "two answers is no answer");
        assert_eq!(checksum_for(&list, "Mini-4.zip"), None, "not a SHA-256");
        assert_eq!(checksum_for(&list, "Mini-1"), None, "whole names only");
    }

    #[test]
    fn the_file_is_chosen_per_computer() {
        assert_eq!(artifact_name("0.3.1", "macos", "aarch64").as_deref(), Some("Mini-0.3.1-macos-universal.zip"));
        assert_eq!(artifact_name("0.3.1", "windows", "x86_64").as_deref(), Some("Mini-0.3.1-windows-x64-setup.exe"));
        assert_eq!(artifact_name("0.3.1", "linux", "x86_64").as_deref(), Some(NAME));
        assert_eq!(artifact_name("0.3.1", "linux", "aarch64"), None);
    }

    #[test]
    fn a_signed_and_matching_download_is_kept() {
        let dir = tempfile::tempdir().unwrap();
        let src = release(b"the app", b"the app", true);
        let staged = fetch(dir.path(), &src, Some(&pubkey_line())).unwrap();
        assert_eq!(staged, Staged { name: NAME.into(), sha256: hash(b"the app") });
        assert_eq!(std::fs::read(dir_for(dir.path(), "0.3.1").join(NAME)).unwrap(), b"the app");
        assert!(!dir_for(dir.path(), "0.3.1").join(format!("{NAME}.part")).exists());
    }

    #[test]
    fn a_download_that_does_not_match_its_checksum_is_discarded() {
        let dir = tempfile::tempdir().unwrap();
        let src = release(b"swapped by someone", b"the app", false);
        assert_eq!(fetch(dir.path(), &src, Some(&pubkey_line())).unwrap_err(), BAD_HASH);
        assert!(!dir_for(dir.path(), "0.3.1").exists(), "nothing of it is left");
    }

    #[test]
    fn an_unsigned_or_wrongly_signed_list_stops_before_the_file_is_fetched() {
        let dir = tempfile::tempdir().unwrap();
        let mut src = release(b"the app", b"the app", false);
        src.bodies.insert(format!("{BASE}/SHA256SUMS"), format!("{}  {NAME}\n", hash(b"evil")).into_bytes());
        assert_eq!(fetch(dir.path(), &src, Some(&pubkey_line())).unwrap_err(), BAD_SIGNATURE);
        assert!(!src.asked.borrow().iter().any(|u| u.ends_with(NAME)), "the file was never requested");

        let mut missing = release(b"the app", b"the app", false);
        missing.bodies.remove(&format!("{BASE}/SHA256SUMS.minisig"));
        assert_eq!(fetch(dir.path(), &missing, Some(&pubkey_line())).unwrap_err(), UNREACHABLE);
    }

    #[test]
    fn a_list_signed_for_another_release_is_refused_even_though_the_signature_holds() {
        let dir = tempfile::tempdir().unwrap();
        let mut src = release(b"the app", b"the app", false);
        let sums = format!("{}  {NAME}\n", hash(b"the app"));
        src.bodies.insert(format!("{BASE}/SHA256SUMS.minisig"), sign_for(sums.as_bytes(), false, "Mini v0.2.0").into_bytes());
        src.bodies.insert(format!("{BASE}/SHA256SUMS"), sums.into_bytes());
        assert_eq!(fetch(dir.path(), &src, Some(&pubkey_line())).unwrap_err(), BAD_SIGNATURE);
        assert!(!src.asked.borrow().iter().any(|u| u.ends_with(NAME)), "the file was never requested");
    }

    #[test]
    fn an_empty_key_variable_is_no_key() {
        assert_eq!(configured(Some("")), None);
        assert_eq!(configured(Some("  \n")), None);
        assert_eq!(configured(None), None);
        assert_eq!(configured(Some(" RWQabc \n")), Some("RWQabc"));
        let dir = tempfile::tempdir().unwrap();
        let src = release(b"the app", b"the app", false);
        assert_eq!(fetch(dir.path(), &src, Some("")).unwrap_err(), NO_KEY);
        assert!(src.asked.borrow().is_empty(), "nothing was fetched");
        let (_d, state, _) = host_with_newer();
        assert_eq!(begin(&state, Some("  ")).unwrap_err().code, ErrorCode::InvalidInput);
    }

    #[test]
    fn a_build_without_the_release_key_fetches_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let src = release(b"the app", b"the app", false);
        assert_eq!(fetch(dir.path(), &src, None).unwrap_err(), NO_KEY);
        assert!(src.asked.borrow().is_empty());
    }

    #[test]
    fn a_release_that_does_not_list_this_computers_file_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let src = release(b"the app", b"the app", false);
        let err = fetch_verified(dir.path(), "acme/mini", "0.3.1", Some(&pubkey_line()), "linux", "aarch64", &src).unwrap_err();
        assert_eq!(err, NOT_LISTED);
    }

    #[test]
    fn the_preview_names_each_stage_and_nothing_else() {
        for (spec, stage) in [("update-available", "available"), ("update-available:downloading", "downloading"), ("update-available:ready", "ready"), ("update-available:failed", "failed")] {
            let (a, v) = parse_preview(spec).unwrap();
            assert_eq!(a.version, "99.0.0");
            assert_eq!(v["state"], stage);
        }
        assert!(parse_preview("update-available:soon").is_none());
        assert!(parse_preview("something-else").is_none());
    }

    #[test]
    fn a_stage_for_a_replaced_release_is_not_shown() {
        let a = Available { version: "0.4.0".into(), url: String::new(), prerelease: false, published: None };
        let old = StageRecord { version: "0.3.1".into(), stage: Stage::Ready, name: None, sha256: None, error: None };
        assert_eq!(view(Some(&old), &a)["state"], "available");
        let now = StageRecord { version: "0.4.0".into(), stage: Stage::Failed, name: None, sha256: None, error: Some("x".into()) };
        assert_eq!(view(Some(&now), &a), json!({ "state": "failed", "error": "x" }));
    }

    pub(crate) fn host_with_newer() -> (tempfile::TempDir, S, Available) {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        // Far above the running version, so the test does not age.
        app_update::check_with(&state, Some("acme/mini"), true, 1_000, &|_| Ok(r#"[{"tag_name":"v99.0.0"}]"#.into()));
        let available = app_update::available_of(&app_update::load(&state)).unwrap();
        (dir, state, available)
    }

    fn release_99(file: &[u8]) -> Fake {
        let name = "Mini-99.0.0-linux-x64.AppImage";
        let base = "https://github.com/acme/mini/releases/download/v99.0.0";
        let sums = format!("{}  {name}\n", hash(b"the app"));
        let mut f = Fake::default();
        f.bodies.insert(format!("{base}/SHA256SUMS.minisig"), sign_for(sums.as_bytes(), true, "Mini v99.0.0").into_bytes());
        f.bodies.insert(format!("{base}/SHA256SUMS"), sums.into_bytes());
        f.bodies.insert(format!("{base}/{name}"), file.to_vec());
        f
    }

    #[test]
    fn the_stages_run_from_available_to_ready_and_hand_over_only_an_unchanged_file() {
        let (_d, state, _) = host_with_newer();
        let mut rx = state.events.subscribe();
        assert_eq!(app_update::status(&state)["stage"]["state"], "available");

        let key = pubkey_line();
        let a = begin(&state, Some(&key)).unwrap();
        assert_eq!(app_update::status(&state)["stage"]["state"], "downloading");
        assert_eq!(begin(&state, Some(&key)).unwrap_err().code, ErrorCode::Conflict, "one download at a time");

        finish(&state, &a, "acme/mini", Some(&key), "linux", "x86_64", &release_99(b"the app"));
        let status = app_update::status(&state);
        assert_eq!(status["stage"], json!({ "state": "ready", "error": null }));
        let path = staged_artifact(&state).unwrap();
        assert!(path.ends_with("updates/app/99.0.0/Mini-99.0.0-linux-x64.AppImage"));
        assert_eq!(begin(&state, Some(&key)).unwrap_err().code, ErrorCode::Conflict, "nothing to repeat");

        std::fs::write(&path, b"changed afterwards").unwrap();
        assert!(staged_artifact(&state).is_none(), "a file that no longer matches is not handed over");

        let mut stages = vec![];
        while let Ok(e) = rx.try_recv() {
            if e.kind == "app.update.stage" {
                stages.push(e.payload["state"].as_str().unwrap().to_string());
            }
        }
        assert_eq!(stages, ["downloading", "ready"]);
    }

    #[test]
    fn a_failed_download_says_why_and_can_be_started_again() {
        let (_d, state, _) = host_with_newer();
        let key = pubkey_line();
        let a = begin(&state, Some(&key)).unwrap();
        finish(&state, &a, "acme/mini", Some(&key), "linux", "x86_64", &release_99(b"swapped"));
        let status = app_update::status(&state);
        assert_eq!(status["stage"]["state"], "failed");
        assert_eq!(status["stage"]["error"], BAD_HASH);
        assert!(staged_artifact(&state).is_none());
        assert!(begin(&state, Some(&key)).is_ok());
    }

    #[test]
    fn nothing_starts_without_the_key_or_without_a_newer_version() {
        let (_d, state, _) = host_with_newer();
        assert_eq!(begin(&state, None).unwrap_err().code, ErrorCode::InvalidInput);
        let dir = tempfile::tempdir().unwrap();
        let bare = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        assert_eq!(begin(&bare, Some(&pubkey_line())).unwrap_err().code, ErrorCode::NotFound);
    }

    #[test]
    fn a_download_cut_short_by_closing_mini_is_reported_failed_on_the_next_start() {
        let (_d, state, _) = host_with_newer();
        begin(&state, Some(&pubkey_line())).unwrap();
        settle_interrupted(&state);
        let status = app_update::status(&state);
        assert_eq!(status["stage"]["state"], "failed");
        assert!(status["stage"]["error"].as_str().unwrap().contains("closed"));
    }

    /// Nothing is fetched in these: the route's answers come from the state before any network.
    struct Offline;
    impl Source for Offline {
        fn text(&self, _: &str, _: u64) -> Result<String, String> {
            Err("offline".into())
        }
        fn file(&self, _: &str, _: &Path, _: u64) -> Result<(), String> {
            Err("offline".into())
        }
    }
    const KEY: &str = "RWQbta/hmtNED0iUsYWJOhrCJwWvloPP87NVnnzM/wDrrp1MKsVShdIc";

    #[tokio::test]
    async fn the_download_route_refuses_without_a_release_page_a_newer_version_or_while_one_runs() {
        let (_d, state, available) = host_with_newer();
        let no_page = download_with(&state, None, Some(KEY), Arc::new(Offline)).await.unwrap_err();
        assert_eq!(no_page.code, ErrorCode::NotFound);
        let no_key = download_with(&state, Some("acme/mini"), None, Arc::new(Offline)).await.unwrap_err();
        assert_eq!(no_key.code, ErrorCode::InvalidInput);

        let dir = tempfile::tempdir().unwrap();
        let bare = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        let none = download_with(&bare, Some("acme/mini"), Some(KEY), Arc::new(Offline)).await.unwrap_err();
        assert_eq!((none.code, none.message.as_str()), (ErrorCode::NotFound, "There is no newer Mini to download."));

        record(&state, &available, Stage::Downloading, None, None);
        let busy = download_with(&state, Some("acme/mini"), Some(KEY), Arc::new(Offline)).await.unwrap_err();
        assert_eq!(busy.code, ErrorCode::Conflict);
        let status = app_update::status(&state);
        assert_eq!(status["stage"]["state"], "downloading", "the running download is left alone");
        assert_eq!(status["canDownload"], false, "this test build has no release page or key compiled in");
    }

    #[tokio::test]
    async fn the_download_route_answers_downloading_and_the_end_arrives_as_an_event() {
        let (_d, state, _) = host_with_newer();
        let mut rx = state.events.subscribe();
        let out = download_with(&state, Some("acme/mini"), Some(KEY), Arc::new(Offline)).await.unwrap();
        assert_eq!(out["stage"]["state"], "downloading");
        let mut last = None;
        while let Ok(Ok(e)) = tokio::time::timeout(Duration::from_secs(10), rx.recv()).await {
            if e.kind == "app.update.stage" {
                last = Some(e.payload["state"].clone());
                if last.as_ref().is_some_and(|v| v == "failed") {
                    break;
                }
            }
        }
        assert_eq!(last, Some(json!("failed")));
    }

    #[test]
    fn a_check_that_overlaps_a_download_does_not_put_back_a_stale_stage() {
        let (_d, state, _) = host_with_newer();
        let key = pubkey_line();
        // The person presses Download while the check is still waiting on the network.
        app_update::check_with(&state, Some("acme/mini"), true, 2_000, &|_| {
            begin(&state, Some(&key)).unwrap();
            Ok(r#"[{"tag_name":"v99.0.0"}]"#.into())
        });
        let status = app_update::status(&state);
        assert_eq!(status["stage"]["state"], "downloading", "the check must keep the stage it did not write");
        assert_eq!(begin(&state, Some(&key)).unwrap_err().code, ErrorCode::Conflict, "a second download must not start");
    }

    #[test]
    fn two_downloads_started_at_once_start_only_one() {
        let (_d, state, _) = host_with_newer();
        let key = pubkey_line();
        let started: usize = std::thread::scope(|sc| {
            let hs: Vec<_> = (0..8).map(|_| sc.spawn(|| begin(&state, Some(&key)).is_ok())).collect();
            hs.into_iter().map(|h| usize::from(h.join().unwrap())).sum()
        });
        assert_eq!(started, 1);
    }
}
