//! `mini app new` and `mini app pack` (PL-7): the developer steps that need no running host.
//!
//! `pack` mirrors `tools/pack-apps.mjs` (same checks, sorted entries, fixed timestamps and level-9
//! deflate, so the same folder always gives the same bytes). `new` writes the template that
//! `tools/create-app.mjs` uses, embedded at build time.
use anyhow::{anyhow, bail, Context as _, Result};
use include_dir::{include_dir, Dir};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::{Path, PathBuf};

static TEMPLATE: Dir<'static> = include_dir!("$CARGO_MANIFEST_DIR/../../tools/templates/app");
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
            if name == ".DS_Store" {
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

/// Zip a built app folder (the one holding `manifest.json`, usually `dist/`) into `out`
/// (default `<id>.minipkg` in the current folder).
pub fn pack(dir: &Path, out: Option<&Path>) -> Result<Packed> {
    // `mini app pack .` in an app's source folder: use its dist/ when it has no manifest of its own.
    let dir = if !dir.join("manifest.json").is_file() && dir.join("dist/manifest.json").is_file() {
        dir.join("dist")
    } else {
        dir.to_path_buf()
    };
    if !dir.is_dir() {
        bail!("{} is not a folder", dir.display());
    }
    let files = list_files(&dir)?;
    let manifest: Value = serde_json::from_slice(
        &std::fs::read(dir.join("manifest.json"))
            .context("no manifest.json in that folder (build the app first)")?,
    )
    .context("manifest.json is not valid JSON")?;
    validate(&files, &manifest)?;
    let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let time = zip::DateTime::from_date_and_time(2020, 1, 1, 0, 0, 0)
        .map_err(|_| anyhow!("bad timestamp"))?;
    let opts = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .compression_level(Some(9))
        .last_modified_time(time)
        .unix_permissions(0o644);
    for f in &files {
        w.start_file(f.as_str(), opts)?;
        w.write_all(&std::fs::read(dir.join(f))?)?;
    }
    let bytes = w.finish()?.into_inner();
    if bytes.len() > MAX_PACKAGE {
        bail!("package is {} bytes (max {MAX_PACKAGE})", bytes.len());
    }
    let id = manifest["id"].as_str().unwrap_or_default().to_string();
    let path = out
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from(format!("{id}.minipkg")));
    let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
    std::fs::write(&tmp, &bytes)
        .and_then(|_| std::fs::rename(&tmp, &path))
        .with_context(|| format!("cannot write {}", path.display()))?;
    Ok(Packed {
        path,
        id,
        version: manifest["version"].as_str().unwrap_or_default().to_string(),
        size: bytes.len(),
        sha256: hex::encode(Sha256::digest(&bytes)),
    })
}

pub struct NewApp {
    pub name: String,
    pub id: Option<String>,
    pub title: Option<String>,
    pub publisher: Option<String>,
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

/// Write `<parent>/<name>` from the template. Returns the folder and the files written.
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
    if !(3..=100).contains(&id.len())
        || !id.contains('.')
        || !id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '-')
    {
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
    let ns: String = name
        .chars()
        .filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        .collect();
    let subs = [
        ("__NAME__", name.to_string()),
        ("__ID__", id),
        ("__TITLE__", title),
        ("__PUBLISHER_ID__", pid),
        ("__PUBLISHER_NAME__", pname),
        ("__NS__", ns),
    ];
    let target = parent.join(name);
    if target.exists() {
        bail!("{} already exists; pick another name.", target.display());
    }
    let mut written = Vec::new();
    fn walk(d: &'static Dir<'static>, out: &mut Vec<&'static include_dir::File<'static>>) {
        out.extend(d.files());
        for s in d.dirs() {
            walk(s, out);
        }
    }
    let mut all = Vec::new();
    walk(&TEMPLATE, &mut all);
    for f in all {
        let rel = f.path().to_string_lossy().replace('\\', "/");
        let mut text = f
            .contents_utf8()
            .ok_or_else(|| anyhow!("template file {rel} is not text"))?
            .to_string();
        for (k, v) in &subs {
            text = text.replace(k, v);
        }
        let dest = target.join(&rel);
        if let Some(p) = dest.parent() {
            std::fs::create_dir_all(p)?;
        }
        std::fs::write(&dest, text)?;
        written.push(rel);
    }
    written.sort();
    Ok((target, written))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(name: &str) -> NewApp {
        NewApp {
            name: name.into(),
            id: None,
            title: None,
            publisher: None,
        }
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
}
