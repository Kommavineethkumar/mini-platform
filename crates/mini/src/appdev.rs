//! `mini app new`, `check`, `schema` and `pack` (PL-7, AK14): the developer steps that need no running host.
//!
//! `pack` mirrors `tools/pack-apps.mjs` (same checks, sorted entries, fixed timestamps and level-9
//! deflate, so the same folder always gives the same bytes). `new` writes one of the templates under
//! `tools/templates/` (one folder per kind, options in `kinds.json`) that `tools/create-app.mjs` uses too,
//! embedded at build time. `check` runs the host's own package parser on the package, so its errors are the
//! install errors, word for word. `schema` writes the manifest JSON Schema from `mini-contract`.
use anyhow::{anyhow, bail, Context as _, Result};
use include_dir::{include_dir, Dir};
use mini_contract::{schema, AppKind};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::{Path, PathBuf};

/// `tools/templates/`: `kinds.json` plus one folder per kind, tracked by the build script.
static TEMPLATES: Dir<'static> = include_dir!("$CARGO_MANIFEST_DIR/../../tools/templates");
const MAX_PACKAGE: usize = 50 * 1024 * 1024;

#[derive(Debug)]
pub struct Packed {
    pub path: PathBuf,
    pub id: String,
    pub version: String,
    pub size: usize,
    pub sha256: String,
}

/// Regular files below `dir`, sorted, as posix-relative paths. Symlinks are refused (CONTRACT § 1).
fn list_files(dir: &Path) -> Result<Vec<String>> {
    fn walk(base: &Path, d: &Path, out: &mut Vec<String>) -> Result<()> {
        let mut names: Vec<_> = std::fs::read_dir(d)?.collect::<std::io::Result<Vec<_>>>()?;
        names.sort_by_key(|e| e.file_name());
        for e in names {
            let name = e.file_name().to_string_lossy().into_owned();
            if name == ".DS_Store" || name.eq_ignore_ascii_case(".git") {
                continue;
            }
            let p = e.path();
            let ft = std::fs::symlink_metadata(&p)?.file_type();
            let rel = p.strip_prefix(base)?.to_string_lossy().replace('\\', "/");
            if ft.is_symlink() {
                bail!("{rel} is a symlink; packages must not contain symlinks");
            } else if ft.is_dir() {
                walk(base, &p, out)?;
            } else if ft.is_file() {
                out.push(rel);
            }
        }
        Ok(())
    }
    let mut out = Vec::new();
    walk(dir, dir, &mut out)?;
    out.sort();
    Ok(out)
}

fn validate(files: &[String], m: &Value) -> Result<()> {
    if !files.iter().any(|f| f == "manifest.json") {
        bail!("no manifest.json");
    }
    if m["schema"] != "mini.app/v1" {
        bail!("manifest.schema must be \"mini.app/v1\"");
    }
    let id = m["id"].as_str().unwrap_or("");
    if !(3..=100).contains(&id.len())
        || !id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '-')
    {
        bail!("bad app id {id:?}");
    }
    let v = m["version"].as_str().unwrap_or("");
    let mut parts = v.split(|c: char| !c.is_ascii_digit());
    if !(0..3).all(|_| parts.next().is_some_and(|p| !p.is_empty())) {
        bail!("bad version {v:?}");
    }
    for (what, f) in [
        ("entry.ui", &m["entry"]["ui"]),
        ("entry.worker", &m["entry"]["worker"]),
        ("entry.widgetWorker", &m["entry"]["widgetWorker"]),
        ("icon", &m["icon"]),
    ] {
        if let Some(f) = f.as_str() {
            if !files.iter().any(|x| x == f) {
                bail!("{what} {f} is missing from the folder");
            }
        }
    }
    Ok(())
}

/// The folder that is the package root: `dir` itself, or its `dist/` when `dir` is an app's source project (it has a
/// `package.json`) that has been built, or when `dir` has no manifest of its own.
pub fn package_root(dir: &Path) -> PathBuf {
    let built = dir.join("dist/manifest.json").is_file();
    if built && (dir.join("package.json").is_file() || !dir.join("manifest.json").is_file()) {
        dir.join("dist")
    } else {
        dir.to_path_buf()
    }
}

/// Deterministic zip of `files` (posix-relative paths, sorted) read from `dir`.
#[cfg(test)]
fn zip_files(dir: &Path, files: &[String]) -> Result<Vec<u8>> {
    zip_files_with(dir, files, None)
}

/// A project's own `listing/` folder (store text and screenshots) when the package root is its `dist/` and the build
/// did not already carry one. Its files are added to the package under `listing/`, as `tools/pack-apps.mjs` does.
fn project_listing(project: &Path, root: &Path) -> Option<PathBuf> {
    let src = project.join("listing");
    (root != project && src.is_dir() && !root.join("listing").exists()).then_some(src)
}

/// `files` plus the files of `extra` as `listing/...`.
fn add_listing(mut files: Vec<String>, extra: Option<&Path>) -> Result<Vec<String>> {
    if let Some(x) = extra {
        files.extend(list_files(x)?.into_iter().map(|f| format!("listing/{f}")));
        files.sort();
    }
    Ok(files)
}

/// What the host's listing check needs to know about the `listing/` files of a package about to be written.
fn listing_check(dir: &Path, files: &[String], extra: Option<&Path>) -> std::result::Result<(), String> {
    let mut found = Vec::new();
    for f in files.iter().filter(|f| f.starts_with("listing/")) {
        let path = match extra {
            Some(x) if !dir.join(f).exists() => x.join(&f["listing/".len()..]),
            _ => dir.join(f),
        };
        let bytes = std::fs::read(&path).map_err(|e| format!("cannot read {f}: {e}"))?;
        let is_json = f == "listing/listing.json";
        found.push(mini_host::listing::File {
            path: f.clone(),
            size: bytes.len() as u64,
            head: bytes.iter().take(mini_host::listing::HEAD_BYTES).copied().collect(),
            body: (is_json && bytes.len() as u64 <= mini_host::listing::MAX_LISTING_JSON_BYTES).then(|| bytes.clone()),
        });
    }
    mini_host::listing::check(&found).map(|_| ()).map_err(|e| format!("The listing in this package is not valid. {e}"))
}

fn zip_files_with(dir: &Path, files: &[String], extra: Option<&Path>) -> Result<Vec<u8>> {
    let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let time = zip::DateTime::from_date_and_time(2020, 1, 1, 0, 0, 0)
        .map_err(|_| anyhow!("bad timestamp"))?;
    let opts = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .compression_level(Some(9))
        .last_modified_time(time)
        .unix_permissions(0o644);
    for f in files {
        w.start_file(f.as_str(), opts)?;
        let src = match extra {
            Some(x) if f.starts_with("listing/") && !dir.join(f).exists() => x.join(&f["listing/".len()..]),
            _ => dir.join(f),
        };
        w.write_all(&std::fs::read(src)?)?;
    }
    Ok(w.finish()?.into_inner())
}

/// Zip a built app folder (the one holding `manifest.json`, usually `dist/`) into `out`
/// (default `<id>.minipkg` in the current folder).
pub fn pack(dir: &Path, out: Option<&Path>) -> Result<Packed> {
    // `mini app pack .` in an app's source folder: use its dist/ once it is built.
    let project = dir;
    let dir = package_root(dir);
    if !dir.is_dir() {
        bail!("{} is not a folder", dir.display());
    }
    let extra = project_listing(project, &dir);
    let files = add_listing(list_files(&dir)?, extra.as_deref())?;
    let manifest: Value = serde_json::from_slice(
        &std::fs::read(dir.join("manifest.json"))
            .context("no manifest.json in that folder (build the app first)")?,
    )
    .context("manifest.json is not valid JSON")?;
    validate(&files, &manifest)?;
    listing_check(&dir, &files, extra.as_deref()).map_err(|e| anyhow!(e))?;
    let bytes = zip_files_with(&dir, &files, extra.as_deref())?;
    if bytes.len() > MAX_PACKAGE {
        bail!("package is {} bytes (max {MAX_PACKAGE})", bytes.len());
    }
    let id = manifest["id"].as_str().unwrap_or_default().to_string();
    let path = out
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from(format!("{id}.minipkg")));
    write_package(&path, &bytes, false)?;
    Ok(Packed {
        path,
        id,
        version: manifest["version"].as_str().unwrap_or_default().to_string(),
        size: bytes.len(),
        sha256: hex::encode(Sha256::digest(&bytes)),
    })
}

/// Publish complete bytes without following a predictable temporary path or replacing another build.
pub fn write_package(path: &Path, bytes: &[u8], replace: bool) -> Result<()> {
    let parent = path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
    tmp.write_all(bytes)?;
    if replace {
        if path.symlink_metadata()?.permissions().readonly() || path.is_symlink() {
            bail!("{} is protected. Choose a new --out file.", path.display());
        }
        tmp.persist(path)?;
    } else {
        tmp.persist_noclobber(path).with_context(|| format!("Cannot create {}. Choose a new --out file.", path.display()))?;
    }
    Ok(())
}

/// What `mini app new` needs. `kind` `None` means an app.
#[derive(Default)]
pub struct NewApp {
    pub name: String,
    pub id: Option<String>,
    pub title: Option<String>,
    pub publisher: Option<String>,
    pub kind: Option<AppKind>,
    /// The host app a plugin or pack attaches to (`--for`).
    pub host: Option<String>,
    /// The extension point of the host (`--point`); default `<host name>.extension`.
    pub point: Option<String>,
    /// `widget`, `status` (and `view`, which an app always has).
    pub surfaces: Vec<String>,
    /// Packs only: `language` (default), `theme` or `skills`.
    pub pack_type: Option<String>,
    /// Services only (`--script`): one plain `worker.js` and a manifest, nothing to install or build.
    pub script: bool,
    /// One of [`STACKS`]: an app as a project of many files, most with a server of their own.
    pub stack: Option<String>,
    /// Apps only (`--start`): a fuller template of the kind, one of its `starts` in `kinds.json`.
    pub start: Option<String>,
    /// A project outside the Mini repository (`--sdk`): the folder `node tools/pack-sdk.mjs --out DIR` wrote.
    pub sdk: Option<PathBuf>,
}

fn title_case(name: &str) -> String {
    name.split('-')
        .map(|w| {
            let mut c = w.chars();
            c.next()
                .map(|f| f.to_uppercase().collect::<String>() + c.as_str())
                .unwrap_or_default()
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn templates_config() -> Result<Value> {
    let f = TEMPLATES
        .get_file("kinds.json")
        .ok_or_else(|| anyhow!("the embedded templates have no kinds.json"))?;
    serde_json::from_slice(f.contents()).context("the embedded kinds.json is not valid")
}

fn string_of<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or_default()
}

/// Lowercase letters, digits and dashes, starting with a letter: one segment of a dotted id.
fn point_ok(p: &str) -> bool {
    let parts: Vec<&str> = p.split('.').collect();
    p.len() <= 64
        && parts.len() >= 2
        && parts.iter().all(|s| {
            s.starts_with(|c: char| c.is_ascii_lowercase())
                && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        })
}

fn host_id_ok(id: &str) -> bool {
    (3..=100).contains(&id.len())
        && id.contains('.')
        && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '-')
}

/// A name that goes into JSON and code strings as it is: no quotes, backslashes or line breaks.
fn plain_text(what: &str, v: &str) -> Result<()> {
    if v.is_empty() || v.chars().any(|c| matches!(c, '"' | '\\') || c.is_control()) {
        bail!("{what} \"{v}\" cannot be empty or contain quotes, backslashes or line breaks.");
    }
    Ok(())
}

/// The packed `@mini/*` packages in `dir` (`mini-sdk.json`, written by `tools/pack-sdk.mjs`) as `file:` dependencies.
fn sdk_files(dir: &Path) -> Result<Vec<(String, String)>> {
    let shown = dir.display();
    let index: Value = std::fs::read(dir.join("mini-sdk.json"))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .filter(|v: &Value| v["schema"] == 1)
        .ok_or_else(|| anyhow!("--sdk \"{shown}\" has no packed Mini packages. Make them in a Mini checkout: node tools/pack-sdk.mjs --out {shown}"))?;
    let at = std::path::absolute(dir)?;
    let mut out = Vec::new();
    for (name, file) in index["packages"].as_object().into_iter().flatten() {
        let file = file.as_str().unwrap_or_default();
        let plain = file.ends_with(".tgz") && file.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
        if !plain || !at.join(file).is_file() {
            bail!("--sdk \"{shown}\" is missing {file}. Pack the packages again.");
        }
        out.push((name.clone(), format!("file:{}", at.join(file).to_string_lossy().replace('\\', "/"))));
    }
    Ok(out)
}

/// What a project of its own keeps out of git. The same text as in `tools/create-app.mjs`.
const OUTSIDE_GITIGNORE: &str = "node_modules/\ndist/\n*.minipkg\n";

/// A template file for a project outside the repository: the packed packages in `package.json`, and the base options in
/// `tsconfig.json`. The same edits as `outsideFile` in `tools/create-app.mjs`.
fn outside_file(rel: &str, mut text: String, sdk: &[(String, String)]) -> String {
    match rel {
        "package.json" => {
            for (name, at) in sdk {
                text = text.replace(&format!("\"{name}\": \"workspace:*\""), &format!("\"{name}\": {}", Value::from(at.as_str())));
            }
            // The preset's types name Node, which the workspace has at its root.
            text.replacen("\"devDependencies\": {\n", "\"devDependencies\": {\n    \"@types/node\": \"^22\",\n", 1)
        }
        "tsconfig.json" => text.replace("\"../../tsconfig.base.json\"", "\"@mini/sdk/tsconfig.app.json\""),
        _ => text,
    }
}

/// An app as a project of many files (docs/design/advanced-apps.md): what it is written in. The template is `app-server` with
/// `app-<id>` over it, and needs no Mini checkout.
pub struct Stack {
    pub id: &'static str,
    /// The program that runs the server, and the server's file in the built app's `server/`. None: the app is a page and a worker.
    server: Option<(&'static str, &'static str)>,
    test: &'static str,
}

pub const STACKS: [Stack; 3] = [
    Stack { id: "react-python", server: Some(("python3", "app.py")), test: "python3 -m unittest discover -s server" },
    Stack { id: "react-node", server: Some(("node", "app.mjs")), test: "node --test server/app.test.ts" },
    Stack { id: "react-web", server: None, test: "node --test \"src/**/*.test.ts\"" },
];

/// The files of `app-server` that are the way to a server.
const SERVER_ONLY: [&str; 2] = ["src/api.ts", "src/worker.js"];

/// Write `<parent>/<name>` from the template of the kind. Returns the folder and the files written.
pub fn scaffold(app: &NewApp, parent: &Path) -> Result<(PathBuf, Vec<String>)> {
    let name = app.name.as_str();
    let ok_name = (3..=40).contains(&name.len())
        && name.starts_with(|c: char| c.is_ascii_lowercase())
        && !name.ends_with('-')
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if !ok_name {
        bail!("App name \"{name}\" must be lowercase letters, digits and dashes (3-40 chars), starting with a letter.");
    }
    let id = app
        .id
        .clone()
        .unwrap_or_else(|| format!("dev.local.{name}"));
    if !host_id_ok(&id) {
        bail!(
            "App id \"{id}\" must be reverse-DNS ([a-z0-9.-], 3-100 chars, e.g. dev.acme.{name})."
        );
    }
    let raw = app.publisher.as_deref().unwrap_or("local:Local");
    let (pid, pname) = match raw.split_once(':') {
        Some((a, b)) if !b.is_empty() => (a.to_string(), b.to_string()),
        Some((a, _)) => (a.to_string(), a.to_string()),
        None => (raw.to_string(), raw.to_string()),
    };
    let title = app.title.clone().unwrap_or_else(|| title_case(name));
    plain_text("The title", &title)?;
    plain_text("The publisher", &pname)?;
    plain_text("The publisher id", &pid)?;

    let kind = app.kind.unwrap_or(AppKind::App);
    let cfg = templates_config()?;
    let kc = &cfg["kinds"][kind.as_str()];
    if kc.is_null() {
        bail!("there is no template for kind {kind}");
    }

    // --for / --point: plugins and packs attach to a host app; nothing else has one.
    let needs_host = string_of(kc, "host") == "required";
    let host = match (&app.host, needs_host) {
        (Some(h), true) if host_id_ok(h) => h.clone(),
        (Some(h), true) => bail!("--for \"{h}\" must be the id of the host app, like dev.mini.editor."),
        (None, true) => bail!("a {kind} attaches to a host app: add --for <host app id>, for example --for dev.mini.editor."),
        (Some(_), false) => bail!("--for does not apply to {} {kind}: only plugins and packs attach to a host app.", if kind == AppKind::App || kind == AppKind::Extension { "an" } else { "a" }),
        (None, false) => String::new(),
    };
    let point = match (&app.point, needs_host) {
        (Some(p), true) if point_ok(p) => p.clone(),
        (Some(p), true) => bail!("--point \"{p}\" must look like editor.keymap (lowercase, dotted)."),
        (Some(_), false) => bail!("--point only applies to a plugin or a pack."),
        (None, true) => {
            let short: String = host
                .rsplit('.')
                .next()
                .unwrap_or("host")
                .chars()
                .filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == '-')
                .collect();
            let short = if short.starts_with(|c: char| c.is_ascii_lowercase()) { short } else { "host".into() };
            // `points`: what Mini's own apps declare.
            kc["points"][host.as_str()].as_str().map(str::to_string).unwrap_or_else(|| format!("{short}.extension"))
        }
        (None, false) => String::new(),
    };

    // --start: a fuller template of the same kind.
    let start = match &app.start {
        None => &Value::Null,
        Some(_) if kc["starts"].is_null() => bail!("--start only applies to an app."),
        Some(s) => match &kc["starts"][s.as_str()] {
            Value::Null => {
                let known: Vec<&str> = kc["starts"].as_object().map(|m| m.keys().map(String::as_str).collect()).unwrap_or_default();
                bail!("unknown start \"{s}\": use {}, or leave --start out for a small app with one button.", known.join(" or "))
            }
            found => found,
        },
    };
    let has_surface = |s: &str| start["surfaces"].as_array().is_some_and(|a| a.iter().any(|v| v == s));

    // --surfaces: what the app shows besides its views. `view` is always there for an app.
    let known: Vec<&str> = cfg["surfaces"].as_object().map(|m| m.keys().map(String::as_str).collect()).unwrap_or_default();
    let mut surfaces: Vec<&str> = Vec::new();
    for s in &app.surfaces {
        let s = s.as_str();
        if s == "view" {
            if kind != AppKind::App {
                bail!("--surfaces view only applies to an app: a {kind} has no screen of its own.");
            }
            continue;
        }
        if !known.contains(&s) {
            bail!("unknown surface \"{s}\": use {} (an app always has its view).", known.join(" or "));
        }
        if kc["surfaces"] != true {
            bail!("--surfaces does not apply to a {kind}.");
        }
        if !surfaces.contains(&s) && !has_surface(s) {
            surfaces.push(s);
        }
    }

    // --script: a service as one plain worker.js (the template named by the kind's `script` entry).
    if app.script {
        if kc["script"].is_null() {
            bail!("--script only applies to a service: {} {kind} needs a build step of its own.", if kind == AppKind::App || kind == AppKind::Extension { "an" } else { "a" });
        }
        if !app.surfaces.is_empty() {
            bail!("--surfaces does not apply to a --script service: add the widget or status action to worker.js and manifest.json by hand.");
        }
    }

    // --pack-type
    let pack_type = match (&app.pack_type, kind) {
        (Some(t), AppKind::Pack) => t.clone(),
        (None, AppKind::Pack) => string_of(kc, "defaultPackType").to_string(),
        (Some(_), _) => bail!("--pack-type only applies to a pack."),
        (None, _) => String::new(),
    };
    let pack_cfg = &cfg["packTypes"][pack_type.as_str()];
    if kind == AppKind::Pack && pack_cfg.is_null() {
        let types: Vec<&str> = cfg["packTypes"].as_object().map(|m| m.keys().map(String::as_str).collect()).unwrap_or_default();
        bail!("unknown pack type \"{pack_type}\": use {}.", types.join(", "));
    }

    let ns: String = name
        .chars()
        .filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        .collect();
    let tokens = [
        ("__NAME__", name.to_string()),
        ("__ID__", id),
        ("__TITLE__", title),
        ("__PUBLISHER_ID__", pid),
        ("__PUBLISHER_NAME__", pname),
        ("__NS__", ns),
        ("__KIND__", kind.as_str().to_string()),
        ("__HOST__", host),
        ("__POINT__", point),
        ("__COUNTER_KEY__", string_of(kc, "counterKey").to_string()),
    ];
    // Text placeholders, filled before the tokens because the fragments use tokens too.
    let join = |field: &str| -> String { surfaces.iter().map(|s| string_of(&cfg["surfaces"][*s], field)).collect() };
    let placeholders = [
        ("__MANIFEST_ACTIONS__", join("manifestActions")),
        ("__MANIFEST_CAPABILITIES__", join("manifestCapabilities")),
        ("__MANIFEST_WIDGETS__", join("manifestWidgets")),
        ("__SURFACE_TYPES__", join("types")),
        ("__SURFACE_ACTIONS__", join("actions")),
        ("__PACK_SKILLS__", string_of(pack_cfg, "packSkills").to_string()),
        ("__PACK__", string_of(pack_cfg, "pack").to_string()),
        ("__CATEGORY__", string_of(pack_cfg, "category").to_string()),
    ];
    let render = |text: &str| -> String {
        let mut text = text.to_string();
        for (k, v) in &placeholders {
            text = text.replace(k, v);
        }
        for (k, v) in &tokens {
            text = text.replace(k, v);
        }
        text
    };

    let sdk = match &app.sdk {
        Some(dir) if !app.script => Some(sdk_files(dir)?),
        _ => None,
    };
    let target = parent.join(name);
    if target.exists() {
        bail!("{} already exists; pick another name.", target.display());
    }
    let stack = match (&app.stack, kind) {
        (None, _) => None,
        (Some(s), AppKind::App) if !STACKS.iter().any(|k| k.id == s) => bail!("unknown stack \"{s}\": use {}.", STACKS.map(|k| k.id).join(", ")),
        (Some(s), AppKind::App) if app.surfaces.is_empty() && start.is_null() => STACKS.iter().find(|k| k.id == s),
        (Some(_), _) => bail!("--stack only applies to an app, without --surfaces or --start."),
    };
    let template = match (stack, app.script, start.is_null()) {
        (Some(_), _, _) => "app-server",
        (None, true, _) => string_of(&kc["script"], "dir"),
        (None, false, false) => string_of(start, "dir"),
        (None, false, true) => string_of(kc, "dir"),
    };
    let dir = TEMPLATES
        .get_dir(template)
        .ok_or_else(|| anyhow!("the embedded templates have no folder for {kind}"))?;
    fn walk(d: &'static Dir<'static>, out: &mut Vec<&'static include_dir::File<'static>>) {
        out.extend(d.files());
        for s in d.dirs() {
            walk(s, out);
        }
    }
    let mut all = Vec::new();
    walk(dir, &mut all);
    let mut all: Vec<_> = all.into_iter().map(|f| (dir, f)).collect();
    // What the server is written in, over what every such app shares.
    if let Some(over) = stack.and_then(|k| TEMPLATES.get_dir(format!("app-{}", k.id))) {
        let mut own = Vec::new();
        walk(over, &mut own);
        all.extend(own.into_iter().map(|f| (over, f)));
    }
    let mut files: Vec<(String, String)> = Vec::new();
    for (dir, f) in all {
        let rel = f
            .path()
            .strip_prefix(dir.path())
            .unwrap_or(f.path())
            .to_string_lossy()
            .replace('\\', "/");
        if SERVER_ONLY.contains(&rel.as_str()) && stack.is_some_and(|k| k.server.is_none()) {
            continue;
        }
        // Mini's library for the page is kept packed, for the size of this program.
        if let Some(plain) = rel.strip_suffix(".gz") {
            let mut text = String::new();
            std::io::Read::read_to_string(&mut flate2::read::GzDecoder::new(f.contents()), &mut text)?;
            files.push((plain.to_string(), text));
            continue;
        }
        let text = f
            .contents_utf8()
            .ok_or_else(|| anyhow!("template file {rel} is not text"))?;
        let mut text = render(text);
        if let Some(k) = stack {
            let (command, server) = k.server.unwrap_or_default();
            text = text.replace("__COMMAND__", command).replace("__SERVER__", server);
            // In package.json the command is inside a JSON string.
            text = text.replace("__TEST__", &k.test.replace('"', "\\\""));
        }
        let text = match &sdk {
            Some(sdk) => outside_file(&rel, text, sdk),
            None => text,
        };
        files.push((rel, text));
    }
    if let Some(extra) = pack_cfg["files"].as_object() {
        for (path, text) in extra {
            files.push((render(path), render(text.as_str().unwrap_or_default())));
        }
    }
    if sdk.is_some() {
        files.push((".gitignore".into(), OUTSIDE_GITIGNORE.into()));
    }
    let mut written = Vec::new();
    for (rel, text) in files {
        debug_assert!(!text.contains("__SURFACE_") && !text.contains("__MANIFEST_"), "{rel} still has a placeholder");
        let dest = target.join(&rel);
        if let Some(p) = dest.parent() {
            std::fs::create_dir_all(p)?;
        }
        std::fs::write(&dest, text)?;
        written.push(rel);
    }
    written.sort();
    written.dedup();
    Ok((target, written))
}

// ---------------------------------------------------------------- check

/// The result of `mini app check`: the install errors for this package, and a few things worth a look.
#[derive(Debug)]
pub struct CheckReport {
    pub path: PathBuf,
    /// `package` (a `.minipkg`), `built` (a folder that is a package root, or a project's `dist/`) or `source`
    /// (a project that is not built yet: the manifest is checked, the built files are not).
    pub mode: &'static str,
    pub id: Option<String>,
    pub version: Option<String>,
    pub kind: Option<AppKind>,
    /// `(code, message)` exactly as an install would answer.
    pub errors: Vec<(String, String)>,
    pub warnings: Vec<String>,
    pub notes: Vec<String>,
}

impl CheckReport {
    pub fn ok(&self) -> bool {
        self.errors.is_empty()
    }

    pub fn to_json(&self) -> Value {
        json!({
            "ok": self.ok(),
            "path": self.path.display().to_string(),
            "mode": self.mode,
            "id": self.id,
            "version": self.version,
            "kind": self.kind,
            "errors": self.errors.iter().map(|(code, message)| json!({ "code": code, "message": message })).collect::<Vec<_>>(),
            "warnings": self.warnings,
            "notes": self.notes,
        })
    }
}

/// Check a package the way an install would: `path` is a `.minipkg`, a folder that is a package root, or an app project
/// (its `dist/` when built; the manifest alone when not). Every error is the one `mini_host::apps::parse_package`
/// gives, which is what the install dialog and `mini app install` show. Returns `Err` only when there is nothing to check.
pub fn check(path: &Path) -> Result<CheckReport> {
    let mut report = CheckReport { path: path.to_path_buf(), mode: "package", id: None, version: None, kind: None, errors: vec![], warnings: vec![], notes: vec![] };
    let bytes = if path.is_file() {
        std::fs::read(path).with_context(|| format!("cannot read {}", path.display()))?
    } else if path.is_dir() {
        let root = package_root(path);
        let manifest = root.join("manifest.json");
        if !manifest.is_file() {
            bail!("no manifest.json in {}: point `mini app check` at the app's folder or at a .minipkg file.", path.display());
        }
        let in_dist = root != path;
        // A project (it has a package.json) that is not built: check the manifest, and that the sources the build turns
        // into entry.ui, entry.worker and the icon exist. Anything else is a package root and is checked whole.
        let project = !in_dist && path.join("package.json").is_file();
        report.mode = if project { "source" } else { "built" };
        if in_dist {
            report.notes.push(format!("Checked {}.", root.display()));
            if mtime(&manifest).zip(mtime(&path.join("manifest.json"))).is_some_and(|(built, src)| src > built) {
                report.warnings.push("manifest.json is newer than dist/manifest.json: build again to check what you changed.".into());
            }
        }
        if project {
            report.notes.push("Not built yet: the manifest is checked, the built files are not. Build the app, then check again.".into());
            source_package(&root, project_listing(path, &root).or_else(|| Some(path.join("listing")).filter(|p| p.is_dir())).as_deref())?
        } else {
            let extra = project_listing(path, &root);
            let files = add_listing(list_files(&root)?, extra.as_deref())?;
            zip_files_with(&root, &files, extra.as_deref())?
        }
    } else {
        bail!("{} is not a folder or a .minipkg file.", path.display());
    };

    // Keep unknown fields advisory in the developer check.
    if let Some(m) = manifest_in(&bytes) {
        if let Some(o) = m.as_object() {
            for k in o.keys().filter(|k| !schema::KNOWN_FIELDS.contains(&k.as_str())) {
                report.warnings.push(format!("manifest.json has a field this version of Mini does not know: \"{k}\". Third-party installs refuse this field. Check the spelling."));
            }
            if o.get("icon").is_none() {
                report.warnings.push("manifest.json has no icon: the app gets a default one.".into());
            }
            if o.get("description").and_then(Value::as_str).is_none_or(|d| d.trim().is_empty()) {
                report.warnings.push("manifest.json has no description: the Library shows an empty line.".into());
            }
            report.warnings.extend(crate::appdev_advice::advice(&m, text_in(&bytes, m["entry"]["worker"].as_str().unwrap_or_default()).as_deref()));
            // AK17 / AK9: what the person will see of the new fields (the host's parser below judges their validity).
            let strip = o.get("topbar").and_then(|t| t["actions"].as_array()).map_or(0, Vec::len);
            if strip > mini_contract::topbar::TOPBAR_MAX_VISIBLE {
                report.notes.push(format!("topbar.actions: {strip} actions; the strip shows {} and the rest wait behind \"More\".", mini_contract::topbar::TOPBAR_MAX_VISIBLE));
            }
            let unmarked = o.get("widgets").and_then(Value::as_array).map_or(0, |w| w.iter().filter(|w| w.get("privacy").is_none()).count());
            if unmarked > 0 {
                report.notes.push(format!("{unmarked} widget(s) have no \"privacy\": they count as private (hidden from Presenting mode and the lock screen unless the data marks what is public)."));
            }
            // AK8: a widget without a preview shows an empty card in the Widget Gallery; without placements it is Dashboard-only.
            let bare = o.get("widgets").and_then(Value::as_array).map_or(0, |w| w.iter().filter(|w| w.get("preview").is_none()).count());
            if bare > 0 {
                report.notes.push(format!("{bare} widget(s) have no \"preview\": the Widget Gallery shows them without a sample. Add `preview` (sample WidgetData) and `placements` (topbar, sidebar, dashboard, menubar)."));
            }
        }
    }

    match mini_host::apps::parse_package(bytes) {
        Ok(p) => {
            report.id = Some(p.manifest.id.clone());
            report.version = Some(p.manifest.version.clone());
            report.kind = Some(p.manifest.effective_kind());
            // AK18: what the person will be asked, and what the host will hold back.
            let acts = p.manifest.proactive_activities();
            if !acts.is_empty() {
                use mini_contract::topbar_activities as ta;
                let n: usize = acts.iter().map(|a| a.triggers.len()).sum();
                report.notes.push(format!(
                    "topbar.activities: {} alert(s) with {n} trigger(s). The install review adds \"{}\". Do Not Disturb, mute and the rate limits (6 an hour, 30 a day, a minimum gap per trigger) decide what shows; an alert marked urgent shows as high unless the person allows urgent alerts for the app.",
                    acts.len(),
                    ta::CONSENT_LABEL
                ));
                if acts.iter().any(|a| a.priority == "urgent" || a.triggers.iter().any(|t| t.priority.as_deref() == Some("urgent"))) {
                    report.warnings.push("topbar.activities: \"urgent\" is lowered to \"high\" for an app Mini did not ship, unless the person allows urgent alerts for it.".into());
                }
                if acts.iter().any(|a| a.privacy == "public") {
                    report.notes.push("topbar.activities: an alert with privacy \"public\" keeps its words while Mini is locked or Presenting. Use it only for text that is safe on a shared screen.".into());
                }
                if acts.iter().any(|a| a.triggers.iter().any(|t| t.source == ta::Source::App)) && p.manifest.entry.ui.is_none() {
                    report.warnings.push("topbar.activities: a trigger on an app event needs the app to send it (mini.activities.trigger from a view). This app has no UI.".into());
                }
            }
            // AK11: what the person will be told about work in the background (the host's parser above judged the block itself).
            if let Some(b) = &p.manifest.background {
                report.notes.push(format!(
                    "background: {} trigger(s). The install review adds: {} Until the person turns it on in Settings › Advanced › Background tasks, a package from outside Mini does nothing.",
                    b.triggers.len(),
                    p.manifest.background_review_lines(false).join(" ")
                ));
                for t in b.triggers.iter().filter_map(|t| t.event_type()).filter(|e| mini_host::events_allowlist::lookup(e).is_some_and(|s| !s.emitted)) {
                    report.warnings.push(format!("background.triggers: the event \"{t}\" is reserved and does not fire yet."));
                }
            }
            // The host range is not an error here (a package can be published for another Mini), but say it plainly.
            let host = env!("CARGO_PKG_VERSION");
            if mini_host::apps::check_host_range(&p.manifest, host).is_err() {
                let declared = match (&p.manifest.min_host, &p.manifest.max_host) {
                    (Some(lo), Some(hi)) => format!("Mini {lo} to {hi}"),
                    (Some(lo), None) => format!("Mini {lo} or newer"),
                    (None, Some(hi)) => format!("Mini {hi} or older"),
                    (None, None) => String::new(),
                };
                report.notes.push(format!("This Mini ({host}) is outside the range this app declares ({declared}), so it could not be installed here."));
            }
            report.notes.push("Not checked offline: action ids another installed app already uses, and the permission review the person sees.".into());
        }
        Err(e) => {
            let code = serde_json::to_value(e.code).ok().and_then(|v| v.as_str().map(String::from)).unwrap_or_else(|| "invalid_input".into());
            report.errors.push((code, e.message));
        }
    }
    Ok(report)
}

fn mtime(p: &Path) -> Option<std::time::SystemTime> {
    std::fs::metadata(p).and_then(|m| m.modified()).ok()
}

/// `manifest.json` out of zip bytes, as JSON (None when it is missing or not JSON).
fn manifest_in(bytes: &[u8]) -> Option<Value> {
    serde_json::from_str(&text_in(bytes, "manifest.json")?).ok()
}

/// One text file out of zip bytes, up to its first 4 MB (None when it is missing or not text).
fn text_in(bytes: &[u8], name: &str) -> Option<String> {
    use std::io::Read;
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).ok()?;
    let mut f = z.by_name(name).ok()?;
    let mut text = String::new();
    (&mut f).take(4 * 1024 * 1024).read_to_string(&mut text).ok()?;
    Some(text)
}

/// A stand-in package for a project that is not built: its `manifest.json`, its icon, and an empty file for each
/// entry whose source exists, so the host's parser judges the manifest and nothing else.
fn source_package(dir: &Path, listing: Option<&Path>) -> Result<Vec<u8>> {
    let raw = std::fs::read(dir.join("manifest.json")).context("cannot read manifest.json")?;
    let m: Value = serde_json::from_slice(&raw).unwrap_or(Value::Null);
    let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let mut put = |name: &str, bytes: &[u8]| -> Result<()> {
        w.start_file(name, opts)?;
        w.write_all(bytes)?;
        Ok(())
    };
    put("manifest.json", &raw)?;
    let exists = |rels: &[&str]| rels.iter().any(|r| dir.join(r).is_file());
    let mut seen = vec!["manifest.json".to_string()];
    let mut add = |name: &str, present: bool, put: &mut dyn FnMut(&str, &[u8]) -> Result<()>| -> Result<()> {
        if present && !name.is_empty() && !name.starts_with('/') && !name.contains("..") && !seen.iter().any(|s| s == name) {
            seen.push(name.to_string());
            put(name, b"")?;
        }
        Ok(())
    };
    if let Some(ui) = m["entry"]["ui"].as_str() {
        add(ui, exists(&["index.html", ui]), &mut put)?;
    }
    if let Some(wk) = m["entry"]["worker"].as_str() {
        add(wk, exists(&["src/worker.ts", "src/worker.js", wk]), &mut put)?;
    }
    if let Some(wk) = m["entry"]["widgetWorker"].as_str() {
        add(wk, exists(&["src/widget-worker.ts", "src/widget-worker.js", wk]), &mut put)?;
    }
    if let Some(icon) = m["icon"].as_str() {
        add(icon, exists(&[icon]), &mut put)?;
    }
    // The listing is real, not a stand-in: its sizes and image types are what is checked.
    if let Some(x) = listing {
        for f in list_files(x)? {
            put(&format!("listing/{f}"), &std::fs::read(x.join(&f))?)?;
        }
    }
    Ok(w.finish()?.into_inner())
}

/// `mini app schema`: the manifest JSON Schema as text.
pub fn schema_text() -> String {
    schema::manifest_json_schema_text()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(name: &str) -> NewApp {
        NewApp {
            name: name.into(),
            ..Default::default()
        }
    }

    fn make(extra: impl FnOnce(&mut NewApp)) -> (tempfile::TempDir, PathBuf, Vec<String>) {
        let tmp = tempfile::tempdir().unwrap();
        let mut a = app("thing");
        a.id = Some("dev.acme.thing".into());
        extra(&mut a);
        let (dir, files) = scaffold(&a, tmp.path()).unwrap();
        (tmp, dir, files)
    }

    /// One template under test: its label, the kind it must scaffold as, and how it differs from a plain app.
    type TemplateCase = (&'static str, AppKind, Box<dyn Fn(&mut NewApp)>);

    #[test]
    fn every_template_passes_check_with_no_edits() {
        let editor = || Some("dev.mini.editor".to_string());
        let cases: Vec<TemplateCase> = vec![
            ("app", AppKind::App, Box::new(|_| {})),
            ("app that starts as a list", AppKind::App, Box::new(|a| a.start = Some("list".into()))),
            ("list+status", AppKind::App, Box::new(|a| { a.start = Some("list".into()); a.surfaces = vec!["widget".into(), "status".into()]; })),
            ("app+surfaces", AppKind::App, Box::new(|a| a.surfaces = vec!["widget".into(), "status".into()])),
            ("plugin", AppKind::Plugin, Box::new(move |a| { a.kind = Some(AppKind::Plugin); a.host = editor(); })),
            ("plugin+widget", AppKind::Plugin, Box::new(move |a| { a.kind = Some(AppKind::Plugin); a.host = editor(); a.surfaces = vec!["widget".into()]; })),
            ("service", AppKind::Service, Box::new(|a| a.kind = Some(AppKind::Service))),
            ("service+status", AppKind::Service, Box::new(|a| { a.kind = Some(AppKind::Service); a.surfaces = vec!["status".into()]; })),
            ("pack", AppKind::Pack, Box::new(move |a| { a.kind = Some(AppKind::Pack); a.host = editor(); })),
            ("theme", AppKind::Pack, Box::new(|a| { a.kind = Some(AppKind::Pack); a.host = Some("dev.mini.shell".into()); a.pack_type = Some("theme".into()); })),
            ("skills", AppKind::Pack, Box::new(|a| { a.kind = Some(AppKind::Pack); a.host = Some("dev.mini.agent".into()); a.pack_type = Some("skills".into()); })),
            ("extension", AppKind::Extension, Box::new(|a| a.kind = Some(AppKind::Extension))),
        ];
        for (label, kind, f) in cases {
            let (_tmp, dir, files) = make(|a| f(a));
            for file in &files {
                assert!(!std::fs::read_to_string(dir.join(file)).unwrap().contains("__"), "{label}: {file} has a placeholder");
            }
            let r = check(&dir).unwrap();
            assert!(r.ok(), "{label}: {:?}", r.errors);
            assert_eq!(r.mode, "source", "{label}");
            assert_eq!(r.kind, Some(kind), "{label}");
            assert!(r.warnings.is_empty(), "{label}: {:?}", r.warnings);
        }
    }

    #[test]
    fn new_refuses_options_that_do_not_fit() {
        let tmp = tempfile::tempdir().unwrap();
        let err = |f: &dyn Fn(&mut NewApp)| {
            let mut a = app("thing");
            f(&mut a);
            scaffold(&a, tmp.path()).unwrap_err().to_string()
        };
        assert!(err(&|a| a.kind = Some(AppKind::Plugin)).contains("--for"));
        assert!(err(&|a| a.host = Some("dev.mini.editor".into())).contains("only plugins and packs"));
        assert!(err(&|a| a.surfaces = vec!["sidebar".into()]).contains("unknown surface"));
        assert!(err(&|a| { a.kind = Some(AppKind::Pack); a.host = Some("dev.mini.editor".into()); a.surfaces = vec!["widget".into()]; }).contains("does not apply"));
        assert!(err(&|a| { a.kind = Some(AppKind::Pack); a.host = Some("dev.mini.editor".into()); a.pack_type = Some("engine".into()); }).contains("unknown pack type"));
        assert!(err(&|a| a.title = Some("Say \"hi\"".into())).contains("quotes"));
        assert!(err(&|a| a.script = true).contains("only applies to a service"));
        assert!(err(&|a| a.start = Some("game".into())).contains("unknown start \"game\": use list"));
        assert!(err(&|a| { a.kind = Some(AppKind::Service); a.start = Some("list".into()); }).contains("only applies to an app"));
        assert!(err(&|a| { a.kind = Some(AppKind::Service); a.script = true; a.surfaces = vec!["widget".into()]; }).contains("does not apply to a --script service"));
    }

    /// `--script` is a service that is one plain worker.js: no project files, checks, packs and loads as it is.
    #[test]
    fn script_service_is_a_folder_you_can_check_and_pack_without_building() {
        let (tmp, dir, files) = make(|a| { a.kind = Some(AppKind::Service); a.script = true; });
        assert_eq!(files, ["README.md", "icon.svg", "manifest.json", "worker.js"]);
        let manifest: Value = serde_json::from_str(&std::fs::read_to_string(dir.join("manifest.json")).unwrap()).unwrap();
        assert_eq!(manifest["entry"]["worker"], "worker.js");
        assert_eq!(manifest["kind"], "service");
        let worker = std::fs::read_to_string(dir.join("worker.js")).unwrap();
        assert!(worker.contains("\"thing.run.v1\"") && !worker.contains("import "), "{worker}");
        assert!(!worker.contains("__"), "placeholder left in worker.js");

        let r = check(&dir).unwrap();
        assert!(r.ok(), "{:?}", r.errors);
        assert_eq!(r.mode, "built");

        let out = tmp.path().join("thing.minipkg");
        let packed = pack(&dir, Some(&out)).unwrap();
        let mut zip = zip::ZipArchive::new(std::fs::File::open(&out).unwrap()).unwrap();
        let names: Vec<String> = (0..zip.len()).map(|i| zip.by_index(i).unwrap().name().unwrap().to_string()).collect();
        assert!(names.iter().any(|n| n == "worker.js") && names.iter().any(|n| n == "manifest.json"), "{names:?}");
        assert_eq!(packed.id, "dev.acme.thing");
        assert!(check(&out).unwrap().ok());
    }

    /// `check` answers with the host's own install errors, word for word.
    #[test]
    fn check_errors_are_the_install_errors() {
        let tmp = tempfile::tempdir().unwrap();
        let bad: Vec<(&str, Value)> = vec![
            ("screen", json!({"entry": {"ui": "ui/index.html"}, "views": [{"id": "m", "title": "M", "slots": ["pane"]}], "extends": [{"app": "dev.mini.editor", "point": "editor.panel", "range": "^1.0.0"}]})),
            ("nothing", json!({})),
            ("liar", json!({"kind": "plugin", "entry": {"ui": "ui/index.html"}, "views": [{"id": "m", "title": "M", "slots": ["pane"]}]})),
            ("packworker", json!({"entry": {"worker": "worker.js"}, "pack": {"type": "theme", "theme": {}}})),
        ];
        for (name, extra) in bad {
            let mut m = json!({"schema": "mini.app/v1", "id": "dev.t.x", "name": "X", "version": "1.0.0", "publisher": {"id": "t", "name": "T"}});
            m.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            let dir = tmp.path().join(name);
            std::fs::create_dir_all(dir.join("ui")).unwrap();
            std::fs::write(dir.join("manifest.json"), serde_json::to_vec(&m).unwrap()).unwrap();
            std::fs::write(dir.join("ui/index.html"), "x").unwrap();
            std::fs::write(dir.join("worker.js"), "x").unwrap();
            let r = check(&dir).unwrap();
            let files = list_files(&dir).unwrap();
            let install = mini_host::apps::parse_package(zip_files(&dir, &files).unwrap()).err().expect("must not install");
            assert_eq!(r.errors, vec![("invalid_input".to_string(), install.message)], "{name}");
            assert!(!r.ok());
        }
        // an app aimed at another Mini passes the check (publishing works for it) and says why it could not be installed here
        for (label, extra, say) in [
            ("far-newer", json!({"minHost": "99.0.0"}), "Mini 99.0.0 or newer"),
            ("far-older", json!({"maxHost": "0.0.1"}), "Mini 0.0.1 or older"),
            ("inside", json!({"minHost": "0.0.1"}), ""),
        ] {
            let mut m = json!({"schema": "mini.app/v1", "id": "dev.t.ranged", "name": "Ranged", "version": "1.0.0", "publisher": {"id": "t", "name": "T"}, "entry": {"ui": "ui/index.html"}, "views": [{"id": "m", "title": "M", "slots": ["pane"]}]});
            m.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            let dir = tmp.path().join(label);
            std::fs::create_dir_all(dir.join("ui")).unwrap();
            std::fs::write(dir.join("manifest.json"), serde_json::to_vec(&m).unwrap()).unwrap();
            std::fs::write(dir.join("ui/index.html"), "x").unwrap();
            let r = check(&dir).unwrap();
            assert!(r.ok(), "{label}: {:?}", r.errors);
            let lines: Vec<&String> = r.notes.iter().filter(|n| n.contains("outside the range this app declares")).collect();
            if say.is_empty() {
                assert!(lines.is_empty(), "{label}: {lines:?}");
            } else {
                assert_eq!(lines.len(), 1, "{label}: {:?}", r.notes);
                assert!(lines[0].contains(env!("CARGO_PKG_VERSION")) && lines[0].contains(say) && lines[0].contains("could not be installed here"), "{label}: {}", lines[0]);
            }
        }
        // a broken manifest.json and a folder with none
        let d = tmp.path().join("broken");
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("manifest.json"), "{ nope").unwrap();
        assert!(check(&d).unwrap().errors[0].1.starts_with("manifest.json is not valid"));
        assert!(check(&tmp.path().join("missing")).is_err());
    }

    /// `check` knows `topbar.actions` (AK17) and widget `privacy` (AK9): the install errors name the path, the notes say what the person will see.
    #[test]
    fn check_knows_topbar_actions_and_widget_privacy() {
        let tmp = tempfile::tempdir().unwrap();
        let act = |id: &str, handler: &str| json!({"id": id, "title": id, "description": "d", "input": {"type": "object"}, "output": {"type": "object"}, "sideEffect": "local", "handler": handler});
        let run = |name: &str, extra: Value| {
            let mut m = json!({"schema": "mini.app/v1", "id": "dev.t.x", "name": "X", "version": "1.0.0", "publisher": {"id": "t", "name": "T"},
                "entry": {"ui": "ui/index.html"}, "views": [{"id": "m", "title": "M", "slots": ["pane"]}],
                "actions": [act("x.one.v1", "ui"), {"id": "x.read.v1", "title": "r", "description": "d", "input": {"type": "object"}, "output": {"type": "object"}, "sideEffect": "none", "handler": "ui"}]});
            m.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            let dir = tmp.path().join(name);
            std::fs::create_dir_all(dir.join("ui")).unwrap();
            std::fs::write(dir.join("manifest.json"), serde_json::to_vec(&m).unwrap()).unwrap();
            std::fs::write(dir.join("ui/index.html"), "x").unwrap();
            check(&dir).unwrap()
        };
        let ok = run("ok", json!({"topbar": {"actions": [{"id": "one", "title": "One", "icon": "plus", "action": "x.one.v1"}]}}));
        assert!(ok.ok(), "{:?}", ok.errors);
        let bad = run("bad", json!({"topbar": {"actions": [{"id": "one", "title": "One", "icon": "plus", "action": "x.nope.v1"}]}}));
        assert!(bad.errors.iter().any(|(_, m)| m.contains("topbar.actions[0].action")), "{:?}", bad.errors);
        assert!(bad.warnings.iter().all(|w| !w.contains("topbar")), "topbar is a known field: {:?}", bad.warnings);
        let many: Vec<Value> = (0..7).map(|i| json!({"id": format!("a{i}"), "title": "A", "icon": "plus", "action": "x.one.v1"})).collect();
        let r = run("many", json!({"topbar": {"actions": many}}));
        assert!(r.notes.iter().any(|n| n.contains("More")), "{:?} {:?}", r.errors, r.notes);
        let w = run("widget", json!({"widgets": [{"id": "w", "title": "W", "action": "x.read.v1", "privacy": "private"}]}));
        assert!(w.errors.is_empty() || w.errors.iter().all(|(_, m)| !m.contains("privacy")), "{:?}", w.errors);
        assert!(w.notes.iter().any(|n| n.contains("preview")), "a widget with no preview is noted: {:?}", w.notes);
        let p = run("preview", json!({"widgets": [{"id": "w", "title": "W", "action": "x.read.v1", "placements": ["sidebar", "dashboard"], "preview": {"kind": "metric", "value": 3}}]}));
        assert!(p.notes.iter().all(|n| !n.contains("preview")), "{:?}", p.notes);
        assert!(p.warnings.iter().all(|w| !w.contains("placements") && !w.contains("preview")), "the new widget fields are known: {:?}", p.warnings);
        // AK18: proactive activities. The install errors name the path; the notes say what the person is asked and what is held back.
        let alert = |extra: Value| {
            let mut a = json!({"id": "done", "title": "Done: {name}", "priority": "normal", "triggers": [{"on": "app:job.done"}]});
            a.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            json!({"topbar": {"activities": [a]}})
        };
        let good = run("alert", alert(json!({"actions": [{"id": "go", "label": "Go", "action": "x.one.v1"}]})));
        assert!(good.ok(), "{:?}", good.errors);
        assert!(good.warnings.iter().all(|w| !w.contains("topbar")), "topbar.activities is a known field: {:?}", good.warnings);
        assert!(good.notes.iter().any(|n| n.contains("Can show alerts in the top bar when something happens") && n.contains("1 alert(s) with 1 trigger(s)")), "{:?}", good.notes);
        let urgent = run("urgent", alert(json!({"priority": "urgent"})));
        assert!(urgent.warnings.iter().any(|w| w.contains("urgent") && w.contains("lowered")), "{:?}", urgent.warnings);
        let nothing = run("notrig", alert(json!({"triggers": []})));
        assert!(nothing.errors.iter().any(|(_, m)| m.contains("topbar.activities[0].triggers")), "{:?}", nothing.errors);
        let nohost = run("hostevent", alert(json!({"triggers": [{"on": "host:vault.unlocked"}]})));
        assert!(nohost.errors.iter().any(|(_, m)| m.contains("topbar.activities[0].triggers[0]")), "an event the allowlist does not have is refused: {:?}", nohost.errors);
        let badact = run("badaction", alert(json!({"actions": [{"id": "go", "label": "Go", "action": "x.nope.v1"}]})));
        assert!(badact.errors.iter().any(|(_, m)| m.contains("topbar.activities[0].actions[0].action")), "{:?}", badact.errors);
        let toomany = run("toomany", alert(json!({"expiresSec": 5})));
        assert!(toomany.errors.iter().any(|(_, m)| m.contains("expiresSec")), "{:?}", toomany.errors);
        let bad = run("badplace", json!({"widgets": [{"id": "w", "title": "W", "action": "x.read.v1", "placements": ["sidebar", "lock"]}]}));
        assert!(bad.errors.iter().any(|(_, m)| m.contains("unknown placement lock")), "{:?}", bad.errors);
    }

    #[test]
    fn check_reads_the_built_worker_for_what_the_manifest_does_not_allow() {
        let (_tmp, dir, _) = make(|a| { a.kind = Some(AppKind::Service); a.script = true; });
        std::fs::write(dir.join("worker.js"), r#"export default{"x":async(i,c)=>c.cap("net.fetch","request",{})}"#).unwrap();
        let r = check(&dir).unwrap();
        assert!(r.ok(), "advice never fails a check: {:?}", r.errors);
        assert!(r.warnings.iter().any(|w| w.contains("worker.js uses net.fetch")), "{:?}", r.warnings);
    }

    #[test]
    fn check_warns_about_unknown_fields_and_checks_a_built_dist() {
        let (_tmp, dir, _) = make(|_| {});
        // built: dist/ holds the package; the source manifest is older or equal
        let dist = dir.join("dist");
        std::fs::create_dir_all(dist.join("ui")).unwrap();
        let mut m: Value = serde_json::from_slice(&std::fs::read(dir.join("manifest.json")).unwrap()).unwrap();
        m["viewz"] = json!([]);
        std::fs::write(dist.join("manifest.json"), serde_json::to_vec(&m).unwrap()).unwrap();
        for f in ["ui/index.html", "worker.js", "icon.svg"] {
            std::fs::write(dist.join(f), "x").unwrap();
        }
        let r = check(&dir).unwrap();
        assert!(r.ok(), "{:?}", r.errors);
        assert_eq!(r.mode, "built");
        assert!(r.warnings.iter().any(|w| w.contains("viewz")));
        assert_eq!(r.to_json()["kind"], "app");
        // the same files as a .minipkg
        let out = dir.join("x.minipkg");
        let p = pack(&dir, Some(&out)).unwrap();
        assert_eq!(p.id, "dev.acme.thing");
        assert_eq!(check(&out).unwrap().mode, "package");
    }

    /// Each stack's starter is whole: no placeholder left, the page library unpacked, and its manifest installs.
    #[test]
    fn every_stack_makes_a_whole_project() {
        let tmp = tempfile::tempdir().unwrap();
        for k in &STACKS {
            let app = NewApp { name: k.id.into(), stack: Some(k.id.into()), ..Default::default() };
            let (dir, files) = scaffold(&app, tmp.path()).unwrap();
            // What a coding agent reads: the rules once, and Claude Code's file only points to them.
            assert!(std::fs::read_to_string(dir.join("AGENTS.md")).unwrap().contains(if k.server.is_some() { k.test } else { "npm test" }));
            assert_eq!(std::fs::read_to_string(dir.join("CLAUDE.md")).unwrap(), "@AGENTS.md\n");
            assert!(files.iter().any(|f| f == "src/mini.js") && !files.iter().any(|f| f.ends_with(".gz")), "{files:?}");
            for f in files.iter().filter(|f| *f != "src/mini.js") {
                let text = std::fs::read_to_string(dir.join(f)).unwrap();
                assert!(!["__COMMAND__", "__SERVER__", "__TEST__", "__TITLE__", "__ID__", "__NS__"].iter().any(|p| text.contains(p)), "{f} still has a placeholder");
            }
            let manifest: Value = serde_json::from_slice(&std::fs::read(dir.join("manifest.json")).unwrap()).unwrap();
            let package: Value = serde_json::from_slice(&std::fs::read(dir.join("package.json")).unwrap()).unwrap();
            assert_eq!(package["scripts"]["test"], k.test);
            match k.server {
                Some((command, _)) => assert_eq!(manifest["capabilities"][0]["commands"], json!([command])),
                None => {
                    assert_eq!(manifest["capabilities"].as_array().map(|c| c.iter().map(|c| c["id"].clone()).collect::<Vec<_>>()), Some(vec![json!("storage.kv")]));
                    assert!(!files.iter().any(|f| f.starts_with("server/") || SERVER_ONLY.contains(&f.as_str())), "{files:?}");
                }
            }
            assert!(check(&dir).unwrap().ok(), "{:?}", check(&dir).unwrap().errors);
        }
        let e = scaffold(&NewApp { name: "nope".into(), stack: Some("cobol".into()), ..Default::default() }, tmp.path()).unwrap_err().to_string();
        assert!(e.contains("react-python, react-node, react-web"), "{e}");
    }

    #[test]
    fn schema_text_is_the_committed_file() {
        let committed = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../sdk/types/manifest.schema.json")).unwrap();
        assert_eq!(schema_text(), committed);
    }

    #[test]
    fn new_writes_the_template_with_names_filled_in() {
        let tmp = tempfile::tempdir().unwrap();
        let (dir, files) = scaffold(
            &NewApp {
                id: Some("dev.acme.my-app".into()),
                publisher: Some("acme:Acme Co".into()),
                ..app("my-app")
            },
            tmp.path(),
        )
        .unwrap();
        assert!(
            files.iter().any(|f| f == "manifest.json")
                && files.iter().any(|f| f == "src/worker.ts")
        );
        let m: Value =
            serde_json::from_str(&std::fs::read_to_string(dir.join("manifest.json")).unwrap())
                .unwrap();
        assert_eq!(m["id"], "dev.acme.my-app");
        assert_eq!(m["name"], "My App");
        assert_eq!(m["publisher"]["name"], "Acme Co");
        assert_eq!(m["actions"][0]["id"], "myapp.greet.v1");
        for f in &files {
            assert!(
                !std::fs::read_to_string(dir.join(f)).unwrap().contains("__"),
                "{f} still has a placeholder"
            );
        }
        assert!(scaffold(&app("my-app"), tmp.path())
            .unwrap_err()
            .to_string()
            .contains("already exists"));
        assert!(scaffold(&app("Bad_Name"), tmp.path()).is_err());
        assert!(scaffold(
            &NewApp {
                id: Some("nodots".into()),
                ..app("fine-name")
            },
            tmp.path()
        )
        .is_err());
    }

    #[test]
    fn new_with_sdk_depends_on_the_packed_files_and_no_workspace() {
        let tmp = tempfile::tempdir().unwrap();
        let sdk = tmp.path().join("sdk");
        let with = |name: &str| NewApp { sdk: Some(sdk.clone()), ..app(name) };
        assert!(scaffold(&with("far-away"), tmp.path()).unwrap_err().to_string().contains("node tools/pack-sdk.mjs"));
        std::fs::create_dir_all(&sdk).unwrap();
        std::fs::write(sdk.join("mini-sdk.json"), r#"{"schema":1,"packages":{"@mini/kit":"mini-kit-0.1.0.tgz","@mini/sdk":"mini-sdk-0.1.0.tgz","@mini/types":"mini-types-0.1.0.tgz"}}"#).unwrap();
        assert!(scaffold(&with("far-away"), tmp.path()).unwrap_err().to_string().contains("is missing"));
        for p in ["kit", "sdk", "types"] {
            std::fs::write(sdk.join(format!("mini-{p}-0.1.0.tgz")), "x").unwrap();
        }
        let (dir, _) = scaffold(&with("far-away"), tmp.path()).unwrap();
        let package = std::fs::read_to_string(dir.join("package.json")).unwrap();
        assert!(!package.contains("workspace:"), "{package}");
        let package: Value = serde_json::from_str(&package).unwrap();
        assert!(package["dependencies"]["@mini/kit"].as_str().unwrap().starts_with("file:"));
        assert_eq!(package["devDependencies"]["@types/node"], "^22");
        assert!(std::fs::read_to_string(dir.join(".gitignore")).unwrap().contains("node_modules/"));
        assert!(std::fs::read_to_string(dir.join("tsconfig.json")).unwrap().contains("@mini/sdk/tsconfig.app.json"));
    }

    fn built(tmp: &Path) -> PathBuf {
        let d = tmp.join("dist");
        std::fs::create_dir_all(d.join("ui")).unwrap();
        std::fs::write(d.join("manifest.json"), r#"{"schema":"mini.app/v1","id":"dev.t.x","version":"1.2.3","icon":"icon.svg","entry":{"ui":"ui/index.html"}}"#).unwrap();
        std::fs::write(d.join("icon.svg"), "<svg/>").unwrap();
        std::fs::write(d.join("ui/index.html"), "<p>hi</p>").unwrap();
        d
    }

    #[test]
    fn pack_is_deterministic_and_installable_shape() {
        let tmp = tempfile::tempdir().unwrap();
        let d = built(tmp.path());
        let a = pack(&d, Some(&tmp.path().join("a.minipkg"))).unwrap();
        let b = pack(tmp.path(), Some(&tmp.path().join("b.minipkg"))).unwrap(); // finds dist/ itself
        assert_eq!((a.id.as_str(), a.version.as_str()), ("dev.t.x", "1.2.3"));
        assert_eq!(a.sha256, b.sha256);
        let mut z = zip::ZipArchive::new(std::fs::File::open(&a.path).unwrap()).unwrap();
        let names: Vec<_> = (0..z.len())
            .map(|i| z.by_index(i).unwrap().name().unwrap().to_string())
            .collect();
        assert_eq!(names, ["icon.svg", "manifest.json", "ui/index.html"]);
    }

    #[test]
    fn pack_refuses_bad_folders() {
        let tmp = tempfile::tempdir().unwrap();
        let d = built(tmp.path());
        std::fs::remove_file(d.join("ui/index.html")).unwrap();
        assert!(pack(&d, Some(&tmp.path().join("x.minipkg")))
            .unwrap_err()
            .to_string()
            .contains("entry.ui"));
        std::fs::write(d.join("manifest.json"), r#"{"schema":"nope"}"#).unwrap();
        assert!(pack(&d, Some(&tmp.path().join("x.minipkg"))).is_err());
        assert!(pack(&tmp.path().join("missing"), None).is_err());
        #[cfg(unix)]
        {
            let d = built(
                &tmp.path()
                    .join("..")
                    .canonicalize()
                    .unwrap()
                    .join(tmp.path().file_name().unwrap())
                    .join("s"),
            );
            std::os::unix::fs::symlink("/etc/hostname", d.join("link")).unwrap();
            assert!(pack(&d, Some(&tmp.path().join("y.minipkg")))
                .unwrap_err()
                .to_string()
                .contains("symlink"));
        }
    }

    #[test]
    fn listing_is_checked_and_packed_like_an_install() {
        let tmp = tempfile::tempdir().unwrap();
        let (_t, dir, _f) = make(|_| {});
        let _ = tmp;
        std::fs::create_dir_all(dir.join("dist")).unwrap();
        std::fs::create_dir_all(dir.join("dist/ui")).unwrap();
        std::fs::copy(dir.join("manifest.json"), dir.join("dist/manifest.json")).unwrap();
        std::fs::copy(dir.join("index.html"), dir.join("dist/ui/index.html")).unwrap();
        std::fs::copy(dir.join("icon.svg"), dir.join("dist/icon.svg")).unwrap();
        std::fs::write(dir.join("dist/worker.js"), "// worker").unwrap();
        let png = [&[0x89u8, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, b'I', b'H', b'D', b'R', 0, 0, 5, 0, 0, 0, 3, 0][..], &[0u8; 16][..]].concat();
        std::fs::create_dir_all(dir.join("listing/screenshots")).unwrap();
        std::fs::write(dir.join("listing/screenshots/home.png"), &png).unwrap();
        std::fs::write(dir.join("listing/listing.json"), r#"{"summary":"A thing.","screenshots":[{"file":"screenshots/home.png","alt":"The home screen."}]}"#).unwrap();
        let r = check(&dir).unwrap();
        assert!(r.errors.is_empty(), "{:?}", r.errors);
        let out = dir.join("t.minipkg");
        pack(&dir, Some(&out)).unwrap();
        let mut z = zip::ZipArchive::new(std::fs::File::open(&out).unwrap()).unwrap();
        assert!(z.by_name("listing/listing.json").is_ok() && z.by_name("listing/screenshots/home.png").is_ok());
        // no alt text: the same refusal for check and pack
        std::fs::write(dir.join("listing/listing.json"), r#"{"summary":"A thing.","screenshots":[{"file":"screenshots/home.png"}]}"#).unwrap();
        assert!(!check(&dir).unwrap().errors.is_empty());
        assert!(pack(&dir, Some(&out)).unwrap_err().to_string().contains("listing"));
    }
}
