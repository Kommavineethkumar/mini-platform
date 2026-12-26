//! The languages an app's own server and a project's tools run on: Node.js and Python, brought along by Mini.
//!
//! Macs and Windows computers usually have neither, and what they have under those names can be a stub that opens an installer. So
//! Mini downloads one build of each, once, from the address in `runtimes.json`, and keeps it only when its SHA-256 and size are the
//! ones written there. It lands in `<profile>/runtimes/<id>-<version>`, beside nothing the person installed, and is on nobody's PATH.
//!
//! Nothing here asks the person: whoever calls [`ensure`] has asked. For an app that is the install review, which names the download
//! (`crates/mini-host/src/apps.rs`); for a project it is the action `platform.project.language.v1`.
//!
//! On Linux a program that is already on PATH is used first. Elsewhere only Mini's own copy is.

use mini_contract::{ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

#[derive(Debug, Deserialize)]
pub struct Runtime {
    pub id: String,
    pub label: String,
    pub version: String,
    /// The oldest one on a Linux computer that will do; with an older one there, Mini brings its own.
    min: String,
    /// Where it comes from, in words for a person.
    pub from: String,
    pub commands: Vec<String>,
    builds: HashMap<String, Build>,
}

#[derive(Debug, Deserialize)]
pub struct Build {
    url: String,
    sha256: String,
    pub size: u64,
    /// The folder of the programs inside the archive's one top folder.
    bin: String,
}

impl Runtime {
    /// The build for this computer.
    pub fn build(&self) -> Option<&Build> {
        self.builds.get(&format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH))
    }
    /// "Python, 23 MB, from GitHub (…)".
    pub fn offer(&self) -> Option<String> {
        self.build().map(|b| format!("{}, {} MB, from {}", self.label, (b.size + 500_000) / 1_000_000, self.from))
    }
}

pub fn all() -> &'static [Runtime] {
    static ALL: OnceLock<Vec<Runtime>> = OnceLock::new();
    ALL.get_or_init(|| serde_json::from_str(include_str!("runtimes.json")).expect("runtimes.json is valid"))
}

pub fn for_command(command: &str) -> Option<&'static Runtime> {
    all().iter().find(|r| r.commands.iter().any(|c| c == command))
}

static ROOT: OnceLock<PathBuf> = OnceLock::new();

/// Where they are kept. The host says so once, at its start; older versions left there are removed then, when nothing runs on them.
pub fn init(profile: &Path) {
    // A trial of an app is a Mini of its own, held to the project: it uses what the person's Mini has (process.rs).
    if let Some(theirs) = std::env::var_os(SHARED).map(PathBuf::from).filter(|p| p.is_absolute()) {
        let _ = ROOT.set(theirs);
        return;
    }
    let root = ROOT.get_or_init(|| profile.join("runtimes"));
    for r in all() {
        let current = folder(root, r);
        if !current.is_dir() {
            continue;
        }
        for e in std::fs::read_dir(root).into_iter().flatten().flatten() {
            if e.file_name().to_string_lossy().starts_with(&format!("{}-", r.id)) && e.path() != current {
                let _ = std::fs::remove_dir_all(e.path());
            }
        }
    }
}

pub const SHARED: &str = "MINI_RUNTIMES";

/// The folder with Mini's own data: no held program may read it as a whole.
pub(crate) fn profile() -> Option<PathBuf> {
    ROOT.get().and_then(|r| r.parent()).map(Path::to_path_buf)
}

/// Where they are kept, once something is there: a held program may read it.
pub fn root() -> Option<PathBuf> {
    ROOT.get().filter(|r| r.is_dir()).cloned()
}

/// The folders of programs Mini brought, for the PATH of a project's tools (npm looks for node there).
pub fn path_folders() -> Vec<PathBuf> {
    let Some(root) = root() else { return Vec::new() };
    all().iter().filter_map(|r| r.build().map(|b| folder(&root, r).join(&b.bin))).filter(|p| p.is_dir()).collect()
}

fn folder(root: &Path, r: &Runtime) -> PathBuf {
    root.join(format!("{}-{}", r.id, r.version))
}

fn program(dir: &Path, bin: &str, command: &str) -> Option<PathBuf> {
    let at = dir.join(bin);
    let names: &[String] = &if cfg!(windows) { vec![format!("{command}.exe"), format!("{}.exe", command.trim_end_matches('3'))] } else { vec![command.to_string()] };
    names.iter().map(|n| at.join(n)).find(|p| p.is_file())
}

/// The program `command` names: on PATH (Linux), or in Mini's own copy of its language.
pub fn find(command: &str) -> Option<PathBuf> {
    let Some(r) = for_command(command) else { return crate::confine::on_path(command) };
    if cfg!(target_os = "linux") {
        // npm and npx go with the node beside them.
        let main = &r.commands[0];
        if crate::confine::on_path(main).is_some_and(|p| new_enough(&p, &r.min)) {
            if let Some(p) = crate::confine::on_path(command) {
                return Some(p);
            }
        }
    }
    own(r, ROOT.get()?, command)
}

fn numbers(v: &str) -> Vec<u32> {
    v.trim_start_matches(|c: char| !c.is_ascii_digit()).split('.').map_while(|n| n.chars().take_while(char::is_ascii_digit).collect::<String>().parse().ok()).collect()
}

/// Asks the program once for its version and remembers the answer.
fn new_enough(program: &Path, min: &str) -> bool {
    static SEEN: OnceLock<Mutex<HashMap<PathBuf, bool>>> = OnceLock::new();
    let mut seen = SEEN.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner());
    *seen.entry(program.to_path_buf()).or_insert_with(|| {
        let out = std::process::Command::new(program).arg("--version").stdin(std::process::Stdio::null()).output();
        out.is_ok_and(|o| numbers(&String::from_utf8_lossy(&o.stdout)) >= numbers(min))
    })
}

fn own(r: &Runtime, root: &Path, command: &str) -> Option<PathBuf> {
    program(&folder(root, r), &r.build()?.bin, command)
}

/// The language `command` needs that is not here yet, when Mini can bring it.
pub fn missing(command: &str) -> Option<&'static Runtime> {
    if find(command).is_some() {
        return None;
    }
    for_command(command).filter(|r| r.build().is_some())
}

#[derive(Default)]
struct Work {
    one: tokio::sync::Mutex<()>,
    received: AtomicU64,
}

fn work(id: &str) -> Arc<Work> {
    static WORK: OnceLock<Mutex<HashMap<String, Arc<Work>>>> = OnceLock::new();
    WORK.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner()).entry(id.to_string()).or_default().clone()
}

/// Percent of a download that is going on now.
pub fn progress(r: &Runtime) -> Option<u64> {
    let w = work(&r.id);
    let busy = w.one.try_lock().is_err();
    busy.then(|| (w.received.load(Ordering::Relaxed) * 100 / r.build().map_or(1, |b| b.size.max(1))).min(99))
}

/// Download and unpack it, unless it is here. Callers at the same time wait for the one download.
pub async fn ensure(r: &'static Runtime) -> MiniResult<()> {
    let root = ROOT.get().ok_or_else(|| MiniError::internal("the host has not said where languages are kept"))?;
    ensure_in(root, r).await
}

async fn ensure_in(root: &Path, r: &'static Runtime) -> MiniResult<()> {
    let build = r.build().ok_or_else(|| MiniError::new(ErrorCode::UnsupportedRole, format!("There is no {} for this kind of computer.", r.label)))?;
    let w = work(&r.id);
    let _one = w.one.lock().await;
    let dest = folder(root, r);
    if dest.is_dir() {
        return Ok(());
    }
    w.received.store(0, Ordering::Relaxed);
    let (root, w2) = (root.to_path_buf(), w.clone());
    tokio::task::spawn_blocking(move || {
        let tmp = root.join(format!(".{}-{}", r.id, std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        let done = fetch(build, &tmp, &w2.received).and_then(|dir| std::fs::rename(dir, &dest).map_err(|e| e.to_string()));
        let _ = std::fs::remove_dir_all(&tmp);
        done
    })
    .await
    .map_err(|e| MiniError::internal(e.to_string()))?
    .map_err(|e| MiniError::new(ErrorCode::UpstreamError, format!("{} could not be downloaded: {e}", r.label)).with_detail(serde_json::json!({ "reason": "runtime_download_failed", "runtime": r.id })))
}

/// Where a build is read from: its own address, or its file name under `MINI_RUNTIME_MIRROR` (a company's copy). The checks are the same.
fn address(url: &str) -> String {
    match std::env::var("MINI_RUNTIME_MIRROR").ok().filter(|m| !m.is_empty()) {
        Some(m) => format!("{}/{}", m.trim_end_matches('/'), url.rsplit('/').next().unwrap_or_default()),
        None => url.to_string(),
    }
}

/// The unpacked top folder, inside `tmp`.
fn fetch(b: &Build, tmp: &Path, received: &AtomicU64) -> Result<PathBuf, String> {
    let say = |e: std::io::Error| e.to_string();
    std::fs::create_dir_all(tmp).map_err(say)?;
    let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_connect(Some(std::time::Duration::from_secs(20))).build().into();
    let mut resp = agent.get(address(&b.url)).header("User-Agent", "Mini").call().map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("the server answered {}", resp.status().as_u16()));
    }
    let file = tmp.join("archive");
    let mut out = std::fs::File::create(&file).map_err(say)?;
    let mut body = resp.body_mut().with_config().limit(b.size + 1).reader();
    let (mut hash, mut buf, mut n) = (Sha256::new(), vec![0u8; 128 * 1024], 0u64);
    loop {
        let got = body.read(&mut buf).map_err(say)?;
        if got == 0 {
            break;
        }
        hash.update(&buf[..got]);
        out.write_all(&buf[..got]).map_err(say)?;
        n += got as u64;
        received.store(n, Ordering::Relaxed);
    }
    drop(out);
    if n != b.size || hex::encode(hash.finalize()) != b.sha256 {
        return Err("it is not the file Mini expects, so it was thrown away".into());
    }
    let into = tmp.join("files");
    std::fs::create_dir_all(&into).map_err(say)?;
    // `unpack` refuses a path or a link that leads out of `into`.
    let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(std::fs::File::open(&file).map_err(say)?));
    tar.set_preserve_mtime(false);
    tar.unpack(&into).map_err(say)?;
    let mut top = std::fs::read_dir(&into).map_err(say)?.flatten();
    match (top.next(), top.next()) {
        (Some(one), None) if one.path().is_dir() => Ok(one.path()),
        _ => Err("its archive is not laid out as expected".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_build_is_pinned_and_named() {
        for r in all() {
            assert!(!r.commands.is_empty() && r.builds.contains_key("macos-aarch64") && r.builds.contains_key("linux-x86_64"), "{}", r.id);
            for (k, b) in &r.builds {
                assert!(b.url.starts_with("https://") && b.sha256.len() == 64 && b.size > 1_000_000, "{} {k}", r.id);
            }
        }
        assert_eq!(for_command("npm").unwrap().id, "node");
        assert!(for_command("git").is_none());
        assert!(numbers("v22.18.0\n") >= numbers("22.18") && numbers("Python 3.9.2") < numbers("3.10") && numbers("") < numbers("3.10"));
    }

    fn archive(entries: &[(&str, &str)]) -> Vec<u8> {
        let mut t = tar::Builder::new(flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast()));
        for (path, text) in entries {
            let mut h = tar::Header::new_gnu();
            h.set_size(text.len() as u64);
            h.set_mode(0o755);
            h.set_cksum();
            t.append_data(&mut h, path, text.as_bytes()).unwrap();
        }
        t.into_inner().unwrap().finish().unwrap()
    }

    /// One answer per connection, over plain HTTP on this computer.
    fn serve(bytes: Vec<u8>) -> String {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let at = format!("http://{}/x.tar.gz", l.local_addr().unwrap());
        std::thread::spawn(move || {
            for s in l.incoming().take(2) {
                let mut s = s.unwrap();
                let _ = s.read(&mut [0u8; 4096]);
                let _ = s.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", bytes.len()).as_bytes());
                let _ = s.write_all(&bytes);
            }
        });
        at
    }

    #[test]
    fn only_the_expected_file_is_kept() {
        let bytes = archive(&[("lang/bin/tool", "#!/bin/sh\necho hi\n")]);
        let good = Build { url: serve(bytes.clone()), sha256: hex::encode(Sha256::digest(&bytes)), size: bytes.len() as u64, bin: "bin".into() };
        let tmp = tempfile::tempdir().unwrap();
        let seen = AtomicU64::new(0);
        let dir = fetch(&good, &tmp.path().join("a"), &seen).unwrap();
        assert!(program(&dir, "bin", "tool").is_some());
        assert_eq!(seen.load(Ordering::Relaxed), good.size);
        for bad in [Build { sha256: "0".repeat(64), url: good.url.clone(), size: good.size, bin: "bin".into() }, Build { sha256: good.sha256.clone(), url: serve(bytes.clone()), size: good.size - 1, bin: "bin".into() }] {
            let e = fetch(&bad, &tmp.path().join("b"), &seen).unwrap_err();
            assert!(!tmp.path().join("b/files").exists(), "{e}");
        }
    }
}
