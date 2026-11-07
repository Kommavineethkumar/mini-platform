//! `host.fs` — files inside granted roots only.
use crate::roots::Roots;
use crate::util::*;
use base64::Engine;
use mini_contract::*;
use serde_json::{json, Value};
use std::io::{Read, Write};

pub const MAX_READ: u64 = 10 * 1024 * 1024;
pub const MAX_WRITE: usize = 10 * 1024 * 1024;

pub struct FsCap;

impl Capability for FsCap {
    fn id(&self) -> &'static str {
        "host.fs"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["read", "write", "list", "stat", "mkdir", "remove", "watch"]
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        match op {
            "write" | "mkdir" => SideEffect::Local,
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

fn decode_content(args: &Value) -> MiniResult<Vec<u8>> {
    let content = arg_str(args, "content")?;
    match opt_str(args, "encoding").unwrap_or("utf8") {
        "utf8" | "utf-8" => Ok(content.as_bytes().to_vec()),
        "base64" => base64::engine::general_purpose::STANDARD
            .decode(content)
            .map_err(|_| MiniError::invalid("`content` is not valid base64")),
        _ => Err(MiniError::invalid(
            "`encoding` must be \"utf8\" or \"base64\"",
        )),
    }
}

fn run(call: CapCall) -> MiniResult<Value> {
    if call.op == "watch" {
        return Err(MiniError::new(
            ErrorCode::UnsupportedRole,
            "host.fs watch is not supported yet",
        ));
    }
    if !FsCap.ops().contains(&call.op.as_str()) {
        return Err(unknown_op("host.fs", &call.op));
    }
    let env = call.env.as_ref();
    let ctx = &call.context;
    let roots = Roots::from_constraints(&call.constraints, env, ctx, true)?.expect("default roots");
    let raw = arg_str(&call.args, "path")?;
    let user = roots.user_path(raw, env, ctx)?;
    let args = &call.args;

    match call.op.as_str() {
        "read" => {
            let (path, exists) = roots.resolve(&user)?;
            if !exists {
                return Err(MiniError::not_found("file not found"));
            }
            let md = std::fs::metadata(&path).map_err(|e| io_err(e, "file"))?;
            if !md.is_file() {
                return Err(MiniError::invalid("that path is not a file"));
            }
            if md.len() > MAX_READ {
                return Err(MiniError::invalid("file is larger than 10 MB")
                    .with_detail(json!({ "size": md.len() })));
            }
            let mut buf = Vec::with_capacity(md.len() as usize);
            std::fs::File::open(&path)
                .and_then(|f| f.take(MAX_READ + 1).read_to_end(&mut buf))
                .map_err(|e| io_err(e, "file"))?;
            if buf.len() as u64 > MAX_READ {
                return Err(MiniError::invalid("file is larger than 10 MB"));
            }
            let size = buf.len();
            match opt_str(args, "encoding").unwrap_or("utf8") {
                "utf8" | "utf-8" => {
                    let s = String::from_utf8(buf).map_err(|_| {
                        MiniError::invalid(
                            "file is not valid UTF-8 text; read it with encoding \"base64\"",
                        )
                    })?;
                    Ok(json!({ "content": s, "encoding": "utf8", "size": size }))
                }
                "base64" => Ok(json!({
                    "content": base64::engine::general_purpose::STANDARD.encode(&buf),
                    "encoding": "base64",
                    "size": size
                })),
                _ => Err(MiniError::invalid(
                    "`encoding` must be \"utf8\" or \"base64\"",
                )),
            }
        }
        "write" => {
            roots.require_write()?;
            let data = decode_content(args)?;
            if data.len() > MAX_WRITE {
                return Err(MiniError::invalid("content is larger than 10 MB"));
            }
            let (path, exists) = roots.resolve(&user)?;
            let append = opt_bool(args, "append").unwrap_or(false);
            let mut opts = std::fs::OpenOptions::new();
            if exists {
                if !path.is_file() {
                    return Err(MiniError::invalid("that path is not a file"));
                }
                opts.write(true);
                if append {
                    opts.append(true);
                } else {
                    opts.truncate(true);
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
            let mut f = opts.open(&path).map_err(|e| io_err(e, "file"))?;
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
            let rd = std::fs::read_dir(&path).map_err(|e| {
                if path.is_file() {
                    MiniError::invalid("that path is not a folder")
                } else {
                    io_err(e, "folder")
                }
            })?;
            let mut entries: Vec<(String, &'static str, u64, Option<i64>)> = Vec::new();
            for ent in rd {
                let Ok(ent) = ent else { continue };
                let Ok(md) = ent.metadata() else { continue };
                entries.push((
                    ent.file_name().to_string_lossy().into_owned(),
                    kind_of(md.file_type()),
                    md.len(),
                    ms(md.modified()),
                ));
            }
            entries.sort_by(|a, b| {
                (a.1 != "dir")
                    .cmp(&(b.1 != "dir"))
                    .then_with(|| a.0.to_lowercase().cmp(&b.0.to_lowercase()))
                    .then_with(|| a.0.cmp(&b.0))
            });
            let entries: Vec<Value> = entries
                .into_iter()
                .map(|(name, kind, size, mtime)| json!({ "name": name, "kind": kind, "size": size, "mtime": mtime }))
                .collect();
            Ok(json!({ "entries": entries }))
        }
        "stat" => {
            let (path, exists) = roots.resolve_nofollow(&user)?;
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
            if roots.is_root(&path) {
                return Err(MiniError::forbidden(
                    "a granted folder itself cannot be removed",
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
