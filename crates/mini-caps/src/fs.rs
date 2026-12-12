//! `host.fs` — files inside granted roots only (CONTRACT § 3).
//!
//! `watch` polls (no extra dependency, same behaviour on every OS): see [`watch`].
//!
//! Besides the roots, three things are closed to every op ([`guard`]): Mini's own profile folder (in
//! [`Roots`]), places that hold sign-in keys and passwords ([`credential_path`]), and, for ops that change
//! something, git's own files ([`git_meta_path`]): what an app could write there, `host.git` would later run.
use crate::roots::Roots;
use crate::util::*;
use base64::Engine;
use mini_contract::*;
use serde_json::{json, Value};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

pub const MAX_READ: u64 = 10 * 1024 * 1024;
pub const MAX_WRITE: usize = 10 * 1024 * 1024;

pub struct FsCap;

mod watch;

impl Capability for FsCap {
    fn id(&self) -> &'static str {
        "host.fs"
    }
    fn ops(&self) -> &'static [&'static str] {
        &[
            "read", "write", "create", "list", "stat", "mkdir", "remove", "rename", "watch", "unwatch",
        ]
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        match op {
            "write" | "create" | "mkdir" | "rename" => SideEffect::Local,
            "remove" => SideEffect::Destructive,
            _ => SideEffect::None,
        }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(async move { json(blocking(move || run(call)).await?) })
    }
}

fn kind_of(ft: std::fs::FileType) -> &'static str {
    if ft.is_symlink() {
        "symlink"
    } else if ft.is_dir() {
        "dir"
    } else {
        "file"
    }
}

/// Folders and files that hold sign-in keys, tokens or passwords, as lower-case path parts. A path is closed
/// when these parts appear in it one after another, wherever that is (so a symlink to one is closed as well).
const CREDENTIAL_PLACES: &[&[&str]] = &[
    // Keys and cloud sign-ins.
    &[".ssh"],
    &[".aws"],
    &[".azure"],
    &[".gnupg"],
    &[".kube"],
    &[".password-store"],
    &[".config", "gcloud"],
    &[".config", "gh"],
    &[".config", "azure"],
    &[".config", "op"],
    &[".config", "git", "credentials"],
    &[".docker", "config.json"],
    &[".cargo", "credentials"],
    &[".cargo", "credentials.toml"],
    &[".terraform.d", "credentials.tfrc.json"],
    &[".netrc"],
    &["_netrc"],
    &[".npmrc"],
    &[".pypirc"],
    &[".pgpass"],
    &[".vault-token"],
    &[".git-credentials"],
    // System keyrings.
    &[".local", "share", "keyrings"],
    &["library", "keychains"],
    &["appdata", "roaming", "microsoft", "credentials"],
    &["appdata", "local", "microsoft", "credentials"],
    // Browser profiles: cookies and saved passwords.
    &[".mozilla", "firefox"],
    &[".config", "google-chrome"],
    &[".config", "chromium"],
    &[".config", "bravesoftware"],
    &[".config", "microsoft-edge"],
    &["library", "cookies"],
    &["library", "application support", "google", "chrome"],
    &["library", "application support", "firefox"],
    &["library", "application support", "bravesoftware"],
    &["library", "application support", "microsoft edge"],
    &["appdata", "local", "google", "chrome", "user data"],
    &["appdata", "local", "microsoft", "edge", "user data"],
    &["appdata", "roaming", "mozilla", "firefox"],
];

fn lower_parts(path: &Path) -> Vec<String> {
    path.components().map(|c| c.as_os_str().to_string_lossy().to_lowercase()).collect()
}

fn credential_path(path: &Path) -> bool {
    let parts = lower_parts(path);
    CREDENTIAL_PLACES.iter().any(|place| parts.windows(place.len()).any(|w| w.iter().map(String::as_str).eq(place.iter().copied())))
}

/// `path` is a folder in the home folder on the way to a credential place of several parts (`~/.config` for
/// `~/.config/gh`). Renamed, what it holds would no longer be recognised, so such a folder stays where it is.
fn leads_to_credentials(path: &Path) -> bool {
    let Some(home) = home_dir().and_then(|h| h.canonicalize().ok()) else { return false };
    let (home, parts) = (lower_parts(&home), lower_parts(path));
    let Some(rest) = parts.strip_prefix(home.as_slice()) else { return false };
    !rest.is_empty() && CREDENTIAL_PLACES.iter().any(|place| place.len() > rest.len() && rest.iter().map(String::as_str).eq(place[..rest.len()].iter().copied()))
}

/// A name git treats as its own `.git`: any letter case, with the trailing dots and spaces or the short name
/// (`git~1`) Windows resolves to it, an NTFS stream suffix, or the invisible characters macOS ignores in names.
fn is_dot_git(name: &str) -> bool {
    let ignorable = |c: char| matches!(c, '\u{200c}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{206a}'..='\u{206f}' | '\u{feff}');
    let name: String = name.chars().filter(|c| !ignorable(*c)).collect::<String>().to_lowercase();
    let name = name.split(':').next().unwrap_or_default().trim_end_matches(['.', ' ']);
    name == ".git" || name == "git~1"
}

/// `path` is git's metadata folder (or the `.git` file of a worktree or submodule) or something inside it.
fn git_meta_path(path: &Path) -> bool {
    path.components().any(|c| matches!(c, std::path::Component::Normal(n) if is_dot_git(&n.to_string_lossy())))
}

/// What every op checks about a path it resolved (or a file it opened), on top of the roots. `change` is true
/// for ops that create, change, move or remove what is at the path.
fn guard(path: &Path, change: bool) -> MiniResult<()> {
    if credential_path(path) {
        return Err(MiniError::forbidden("that place holds sign-in keys or passwords, so apps cannot use it through host.fs")
            .with_detail(json!({ "reason": "credential_store" })));
    }
    if change && git_meta_path(path) {
        return Err(MiniError::forbidden("git's own files (the .git folder) cannot be changed through host.fs; use host.git to work with the repository")
            .with_detail(json!({ "reason": "git_metadata" })));
    }
    Ok(())
}

/// Where the operating system says an open file is, when it can tell (Linux, macOS).
fn opened_path(file: &std::fs::File) -> Option<PathBuf> {
    #[cfg(target_os = "linux")]
    {
        use std::os::fd::AsRawFd;
        std::fs::read_link(format!("/proc/self/fd/{}", file.as_raw_fd())).ok().filter(|p| p.is_absolute())
    }
    #[cfg(target_os = "macos")]
    {
        use std::os::fd::AsRawFd;
        use std::os::unix::ffi::OsStrExt;
        let mut buf = [0u8; libc::PATH_MAX as usize];
        // SAFETY: F_GETPATH writes a NUL-terminated path of at most PATH_MAX bytes into `buf`.
        if unsafe { libc::fcntl(file.as_raw_fd(), libc::F_GETPATH, buf.as_mut_ptr()) } != 0 {
            return None;
        }
        let end = buf.iter().position(|&b| b == 0)?;
        Some(PathBuf::from(std::ffi::OsStr::from_bytes(&buf[..end])))
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        let _ = file;
        None
    }
}

/// Open a path that was resolved and checked a moment ago, and check again what was actually opened: between
/// the check and the open a folder on the way could have been swapped for a symlink. The last part is never
/// followed (`path` is canonical, so a symlink there was planted since), and the open file's real location must
/// pass the same checks before anything is read from it or written to it.
fn open_checked(opts: &mut std::fs::OpenOptions, path: &Path, roots: &Roots, change: bool) -> MiniResult<std::fs::File> {
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::custom_flags(opts, libc::O_NOFOLLOW);
    let file = opts.open(path).map_err(|e| {
        if cfg!(unix) && e.raw_os_error() == Some(libc::ELOOP) {
            MiniError::forbidden("that path changed while it was being opened; try again")
        } else {
            io_err(e, "file")
        }
    })?;
    if let Some(real) = opened_path(&file) {
        roots.check(&real)?;
        guard(&real, change)?;
    }
    Ok(file)
}

/// The bytes to write: UTF-8 content is borrowed straight from the request (no copy of up to 10 MB),
/// base64 is decoded into a fresh buffer.
fn decode_content(args: &Value) -> MiniResult<std::borrow::Cow<'_, [u8]>> {
    let content = arg_str(args, "content")?;
    match opt_str(args, "encoding").unwrap_or("utf8") {
        "utf8" | "utf-8" => Ok(std::borrow::Cow::Borrowed(content.as_bytes())),
        "base64" => base64::engine::general_purpose::STANDARD
            .decode(content)
            .map(std::borrow::Cow::Owned)
            .map_err(|_| MiniError::invalid("`content` is not valid base64")),
        _ => Err(MiniError::invalid(
            "`encoding` must be \"utf8\" or \"base64\"",
        )),
    }
}

fn run(call: CapCall) -> MiniResult<Value> {
    if !FsCap.ops().contains(&call.op.as_str()) {
        return Err(unknown_op("host.fs", &call.op));
    }
    if call.op == "unwatch" {
        let id = arg_str(&call.args, "watchId")?;
        return Ok(json!({ "ok": true, "stopped": watch::stop(&app_id_of(&call), id) }));
    }
    let env = call.env.as_ref();
    let ctx = &call.context;
    let roots = Roots::from_constraints(&call.constraints, env, ctx, true)?.expect("default roots");
    // `rename {from, to}` (CR IDE2); `path` is accepted for `from` so every op can say `path`.
    let raw = match (call.op.as_str(), opt_str(&call.args, "from")) {
        ("rename", Some(f)) => f,
        _ => arg_str(&call.args, "path")?,
    };
    let user = roots.user_path(raw, env, ctx)?;
    let args = &call.args;

    match call.op.as_str() {
        "watch" => {
            let (path, exists) = roots.resolve(&user)?;
            if !exists {
                return Err(MiniError::not_found("nothing to watch at that path"));
            }
            guard(&path, false)?;
            let owner = app_id_of(&call);
            watch::start(call.env.clone(), &owner, path, raw)
        }
        "rename" => {
            roots.require_write()?;
            let to_raw = arg_str(args, "to")?;
            let to_user = roots.user_path(to_raw, env, ctx)?;
            let (from, from_exists) = roots.resolve_nofollow(&user)?;
            let (to, to_exists) = roots.resolve_nofollow(&to_user)?;
            guard(&from, true)?;
            guard(&to, true)?;
            if roots.holds_profile(&from) || leads_to_credentials(&from) {
                return Err(MiniError::forbidden(
                    "that folder holds Mini's own files or sign-in keys, so it cannot be renamed through host.fs",
                ));
            }
            if roots.is_root(&from) || roots.is_root(&to) {
                return Err(MiniError::forbidden(
                    "a granted folder itself cannot be renamed or replaced",
                ));
            }
            if !from_exists {
                return Err(MiniError::not_found("nothing to rename at that path"));
            }
            if from == to {
                return Ok(json!({ "ok": true }));
            }
            let from_md = std::fs::symlink_metadata(&from).map_err(|e| io_err(e, "path"))?;
            if from_md.is_dir() && to.starts_with(&from) {
                return Err(MiniError::invalid("a folder cannot be moved into itself"));
            }
            if to_exists {
                let to_md = std::fs::symlink_metadata(&to).map_err(|e| io_err(e, "path"))?;
                // Replacing is only atomic file-over-file (what rename(2) and MoveFileEx guarantee).
                if !opt_bool(args, "overwrite").unwrap_or(false) {
                    return Err(MiniError::new(
                        ErrorCode::Conflict,
                        "something already exists at the destination (pass overwrite to replace a file)",
                    )
                    .with_detail(json!({ "reason": "destination_exists" })));
                }
                if from_md.is_dir() || to_md.is_dir() {
                    return Err(MiniError::new(
                        ErrorCode::Conflict,
                        "only a file can replace a file; folders are never overwritten",
                    )
                    .with_detail(json!({ "reason": "destination_exists" })));
                }
            } else if let Some(parent) = to.parent() {
                if !parent.is_dir() {
                    return Err(MiniError::not_found(
                        "the destination folder does not exist",
                    ));
                }
            }
            std::fs::rename(&from, &to).map_err(|e| {
                // EXDEV: not the same volume, which cannot be atomic. Never fall back to copy+delete.
                if e.raw_os_error() == Some(libc::EXDEV) {
                    MiniError::invalid(
                        "the destination is on a different drive; rename needs the same one",
                    )
                    .with_detail(json!({ "reason": "cross_device" }))
                } else {
                    io_err(e, "path")
                }
            })?;
            Ok(json!({ "ok": true }))
        }
        "read" => {
            let (path, exists) = roots.resolve(&user)?;
            if !exists {
                return Err(MiniError::not_found("file not found"));
            }
            guard(&path, false)?;
            let md = std::fs::metadata(&path).map_err(|e| io_err(e, "file"))?;
            if !md.is_file() {
                return Err(MiniError::invalid("that path is not a file"));
            }
            let ranged = args.get("offset").is_some() || args.get("length").is_some();
            let offset = match args.get("offset") {
                None => 0,
                Some(v) => v
                    .as_u64()
                    .ok_or_else(|| MiniError::invalid("`offset` must be a non-negative integer"))?,
            };
            let length = match args.get("length") {
                None => MAX_READ as usize,
                Some(v) => {
                    let n = v.as_u64().ok_or_else(|| {
                        MiniError::invalid("`length` must be a non-negative integer")
                    })?;
                    let n = usize::try_from(n)
                        .map_err(|_| MiniError::invalid("`length` is too large"))?;
                    if n as u64 > MAX_READ {
                        return Err(MiniError::invalid("`length` is larger than 10 MB"));
                    }
                    n
                }
            };
            if !ranged && md.len() > MAX_READ {
                return Err(MiniError::invalid("file is larger than 10 MB")
                    .with_detail(json!({ "size": md.len() })));
            }
            let mut file = open_checked(std::fs::OpenOptions::new().read(true), &path, &roots, false)?;
            if ranged {
                file.seek(SeekFrom::Start(offset))
                    .map_err(|e| io_err(e, "file"))?;
            }
            let capacity = (length as u64).min(md.len().saturating_sub(offset)) as usize;
            let mut buf = Vec::with_capacity(capacity);
            let limit = if ranged { length as u64 } else { MAX_READ + 1 };
            file.take(limit)
                .read_to_end(&mut buf)
                .map_err(|e| io_err(e, "file"))?;
            if !ranged && buf.len() as u64 > MAX_READ {
                return Err(MiniError::invalid("file is larger than 10 MB"));
            }
            let read_len = buf.len();
            let (data, encoding) = match opt_str(args, "encoding").unwrap_or("utf8") {
                "utf8" | "utf-8" => {
                    let s = String::from_utf8(buf).map_err(|_| {
                        MiniError::invalid(
                            "file is not valid UTF-8 text; read it with encoding \"base64\"",
                        )
                    })?;
                    (s, "utf8")
                }
                "base64" => (base64::engine::general_purpose::STANDARD.encode(&buf), "base64"),
                _ => return Err(MiniError::invalid("`encoding` must be \"utf8\" or \"base64\"")),
            };
            if ranged {
                Ok(json!({ "size": md.len(), "offset": offset, "length": read_len, "eof": offset.saturating_add(read_len as u64) >= md.len(), "content": data.clone(), "data": data, "encoding": encoding }))
            } else {
                Ok(json!({ "content": data, "encoding": encoding, "size": read_len }))
            }
        }
        "write" | "create" => {
            roots.require_write()?;
            let data = decode_content(args)?;
            if data.len() > MAX_WRITE {
                return Err(MiniError::invalid("content is larger than 10 MB"));
            }
            let create = call.op == "create";
            let (path, exists) = if create {
                roots.resolve_nofollow(&user)?
            } else {
                roots.resolve(&user)?
            };
            guard(&path, true)?;
            let append = opt_bool(args, "append").unwrap_or(false);
            let mut opts = std::fs::OpenOptions::new();
            // Emptied only after the open file has been checked (see `open_checked`), never by the open itself.
            let mut truncate = false;
            if exists && !create {
                if !path.is_file() {
                    return Err(MiniError::invalid("that path is not a file"));
                }
                opts.write(true);
                if append {
                    opts.append(true);
                } else {
                    truncate = true;
                }
            } else {
                if roots.is_root(&path) {
                    return Err(MiniError::invalid("that path is not a file"));
                }
                if let Some(parent) = path.parent() {
                    if !parent.exists() {
                        if opt_bool(args, "createDirs").unwrap_or(false) {
                            std::fs::create_dir_all(parent).map_err(|e| io_err(e, "folder"))?;
                        } else {
                            return Err(MiniError::not_found(
                                "the folder does not exist (pass createDirs to create it)",
                            ));
                        }
                    }
                }
                // create_new never follows a symlink planted at the last component.
                opts.write(true).create_new(true);
            }
            let mut f = open_checked(&mut opts, &path, &roots, true)?;
            if truncate {
                f.set_len(0).map_err(|e| io_err(e, "file"))?;
            }
            f.write_all(&data)
                .and_then(|_| f.flush())
                .map_err(|e| io_err(e, "file"))?;
            Ok(json!({ "ok": true, "size": data.len() }))
        }
        "list" => {
            let (path, exists) = roots.resolve(&user)?;
            if !exists {
                return Err(MiniError::not_found("folder not found"));
            }
            guard(&path, false)?;
            let rd = std::fs::read_dir(&path).map_err(|e| {
                if path.is_file() {
                    MiniError::invalid("that path is not a folder")
                } else {
                    io_err(e, "folder")
                }
            })?;
            let mut entries: Vec<(String, String, &'static str, u64, Option<i64>)> = Vec::new();
            for ent in rd {
                let Ok(ent) = ent else { continue };
                let Ok(md) = ent.metadata() else { continue };
                let name = ent.file_name().to_string_lossy().into_owned();
                let lower = name.to_lowercase();
                entries.push((
                    name,
                    lower,
                    kind_of(md.file_type()),
                    md.len(),
                    ms(md.modified()),
                ));
            }
            entries.sort_by(|a, b| {
                (a.2 != "dir")
                    .cmp(&(b.2 != "dir"))
                    .then_with(|| a.1.cmp(&b.1))
                    .then_with(|| a.0.cmp(&b.0))
            });
            let entries: Vec<Value> = entries
                .into_iter()
                .map(|(name, _, kind, size, mtime)| json!({ "name": name, "kind": kind, "size": size, "mtime": mtime }))
                .collect();
            Ok(json!({ "entries": entries }))
        }
        "stat" => {
            let (path, exists) = roots.resolve_nofollow(&user)?;
            guard(&path, false)?;
            if !exists {
                return Ok(json!({ "exists": false }));
            }
            let md = std::fs::symlink_metadata(&path).map_err(|e| io_err(e, "path"))?;
            Ok(json!({
                "exists": true,
                "name": path.file_name().map(|n| n.to_string_lossy().into_owned()),
                "kind": kind_of(md.file_type()),
                "size": md.len(),
                "mtime": ms(md.modified()),
                "readonly": md.permissions().readonly(),
            }))
        }
        "mkdir" => {
            roots.require_write()?;
            let (path, exists) = roots.resolve(&user)?;
            guard(&path, true)?;
            if exists {
                return if path.is_dir() {
                    Ok(json!({ "ok": true, "created": false }))
                } else {
                    Err(MiniError::new(
                        ErrorCode::Conflict,
                        "a file with that name already exists",
                    ))
                };
            }
            let res = if opt_bool(args, "recursive").unwrap_or(true) {
                std::fs::create_dir_all(&path)
            } else {
                std::fs::create_dir(&path)
            };
            res.map_err(|e| io_err(e, "folder"))?;
            Ok(json!({ "ok": true, "created": true }))
        }
        "remove" => {
            roots.require_write()?;
            let (path, exists) = roots.resolve_nofollow(&user)?;
            guard(&path, true)?;
            if roots.is_root(&path) {
                return Err(MiniError::forbidden(
                    "a granted folder itself cannot be removed",
                ));
            }
            if roots.holds_profile(&path) || leads_to_credentials(&path) {
                return Err(MiniError::forbidden(
                    "that folder holds Mini's own files or sign-in keys, so it cannot be removed through host.fs",
                ));
            }
            if !exists {
                return Err(MiniError::not_found("nothing to remove at that path"));
            }
            let md = std::fs::symlink_metadata(&path).map_err(|e| io_err(e, "path"))?;
            if md.is_dir() {
                if opt_bool(args, "recursive").unwrap_or(false) {
                    std::fs::remove_dir_all(&path)
                } else {
                    std::fs::remove_dir(&path)
                }
            } else {
                std::fs::remove_file(&path)
            }
            .map_err(|e| {
                if e.kind() == std::io::ErrorKind::DirectoryNotEmpty {
                    MiniError::invalid(
                        "the folder is not empty (pass recursive to remove it with its contents)",
                    )
                } else {
                    io_err(e, "path")
                }
            })?;
            Ok(json!({ "ok": true }))
        }
        other => Err(unknown_op("host.fs", other)),
    }
}
