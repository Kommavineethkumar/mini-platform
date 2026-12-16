//! Browser downloads retain their owning page and use unique names without overwriting files.
use super::*;

pub(super) struct Download {
    page: String,
    app: String,
    pack: String,
    store: Store,
    fields: Value,
    directory: PathBuf,
}

pub(super) fn directory(root: &std::path::Path) -> PathBuf {
    std::env::var_os("XDG_DOWNLOAD_DIR")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(|| std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(|h| PathBuf::from(h).join("Downloads")))
        .unwrap_or_else(|| root.parent().and_then(|p| p.parent()).unwrap_or(root).join("downloads"))
}

fn filename(name: &str) -> String {
    let name = name.rsplit(['/', '\\']).next().unwrap_or("");
    let name: String = crate::engines::clean_download_name(name).chars().filter(|c| !"<>:\"|?*".contains(*c)).collect();
    let name = name.trim_matches(['.', ' ']);
    if name.is_empty() {
        "download".into()
    } else {
        name.chars().take(180).collect()
    }
}

fn copy_to_new(source: &std::path::Path, dest: &std::path::Path) -> std::io::Result<()> {
    let mut source = std::fs::File::open(source)?;
    let mut target = std::fs::OpenOptions::new().write(true).create_new(true).open(dest)?;
    if let Err(error) = std::io::copy(&mut source, &mut target) {
        drop(target);
        let _ = std::fs::remove_file(dest);
        return Err(error);
    }
    Ok(())
}

fn finish(dir: &std::path::Path, guid: &str, name: &str) -> std::io::Result<PathBuf> {
    let source = dir.join(guid);
    let name = filename(name);
    let path = std::path::Path::new(&name);
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let ext = path.extension().map(|s| format!(".{}", s.to_string_lossy())).unwrap_or_default();
    for i in 0..1000 {
        let dest = dir.join(if i == 0 { name.clone() } else { format!("{stem} ({i}){ext}") });
        let result = std::fs::hard_link(&source, &dest).or_else(|error| {
            if error.kind() == std::io::ErrorKind::AlreadyExists { Err(error) } else { copy_to_new(&source, &dest) }
        });
        match result {
            Ok(()) => {
                std::fs::remove_file(source)?;
                return Ok(dest);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
    Err(std::io::Error::new(std::io::ErrorKind::AlreadyExists, "Too many files with this name"))
}

impl Chromium {
    pub(super) fn download_event(&self, pack: &str, store: Store, ev: &CdpEvent) -> bool {
        if !matches!(ev.method.as_str(), "Browser.downloadWillBegin" | "Browser.downloadProgress") {
            return false;
        }
        let p = &ev.params;
        let Some(guid) = p["guid"].as_str().filter(|g| !g.is_empty() && g.len() < 128 && g.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')) else {
            return true;
        };
        if ev.method == "Browser.downloadWillBegin" {
            let owner = self
                .tabs
                .lock()
                .unwrap()
                .iter()
                .find(|(_, t)| {
                    t.pack == pack
                        && t.store == store
                        && p["frameId"].as_str().is_some_and(|frame| t.main_frame.as_deref() == Some(frame) || t.auto.has_frame(frame))
                })
                .map(|(id, t)| (id.clone(), t.clone()));
            let Some((id, t)) = owner else { return true };
            let Ok(b) = self.browser_of(&t) else { return true };
            let fields = json!({"downloadId":guid,"url":p["url"],"suggestedFilename":p["suggestedFilename"],"path":b.downloads_dir.join(guid),"state":"started","receivedBytes":0,"totalBytes":0});
            self.page_event(&t.app_id, &id, "download", fields.clone());
            self.downloads
                .lock()
                .unwrap()
                .insert(guid.into(), Download { page: id, app: t.app_id, pack: pack.into(), store, fields, directory: b.downloads_dir.clone() });
        } else {
            let mut downloads = self.downloads.lock().unwrap();
            let Some(d) = downloads.get_mut(guid).filter(|d| d.pack == pack && d.store == store) else { return true };
            let state = match p["state"].as_str() {
                Some("completed") => "completed",
                Some("canceled") => "failed",
                _ => "progress",
            };
            d.fields["state"] = json!(state);
            d.fields["receivedBytes"] = p["receivedBytes"].clone();
            d.fields["totalBytes"] = p["totalBytes"].clone();
            if state == "completed" {
                match finish(&d.directory, guid, d.fields["suggestedFilename"].as_str().unwrap_or("download")) {
                    Ok(path) => d.fields["path"] = json!(path),
                    Err(e) => {
                        tracing::warn!(error=%e,"could not name completed download");
                        d.fields["state"] = json!("failed");
                    }
                }
            }
            self.page_event(&d.app, &d.page, "download", d.fields.clone());
            if state != "progress" {
                downloads.remove(guid);
            }
        }
        true
    }

    pub async fn cancel_download(&self, id: &str, app: &str, guid: &str) -> MiniResult<Value> {
        let (t, b) = self.owned(id, app)?;
        let allowed = self.downloads.lock().unwrap().get(guid).is_some_and(|d| d.page == id && d.app == app && d.pack == t.pack && d.store == t.store);
        if !allowed {
            return Err(MiniError::not_found("This page has no such active download."));
        }
        b.cdp.send("Browser.cancelDownload", json!({"guid":guid}), None).await?;
        Ok(json!({"ok":true}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fallback_copy_preserves_source_and_never_overwrites() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("guid");
        let dest = dir.path().join("file.txt");
        std::fs::write(&source, "new").unwrap();
        std::fs::write(&dest, "old").unwrap();
        assert_eq!(copy_to_new(&source, &dest).unwrap_err().kind(), std::io::ErrorKind::AlreadyExists);
        assert_eq!(std::fs::read_to_string(&dest).unwrap(), "old");
        let fresh = dir.path().join("file (1).txt");
        copy_to_new(&source, &fresh).unwrap();
        assert_eq!(std::fs::read_to_string(&fresh).unwrap(), "new");
        assert_eq!(std::fs::read_to_string(&source).unwrap(), "new");
    }

    #[test]
    fn completed_downloads_preserve_existing_files_and_confine_names() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("a.txt"), "old").unwrap();
        std::fs::write(dir.path().join("guid"), "new").unwrap();
        let path = finish(dir.path(), "guid", "../../a.txt").unwrap();
        assert_eq!(path, dir.path().join("a (1).txt"));
        assert_eq!(std::fs::read_to_string(dir.path().join("a.txt")).unwrap(), "old");
        assert_eq!(std::fs::read_to_string(path).unwrap(), "new");
    }

    #[test]
    fn saved_names_have_no_hidden_or_right_to_left_characters() {
        assert_eq!(filename("photo\u{202E}gpj.exe"), "photogpj.exe");
        assert_eq!(filename("in\u{200B}voice\u{FEFF}.pdf"), "invoice.pdf");
        assert_eq!(filename("\u{202E}\u{2066}"), "download");
        assert_eq!(filename("résumé 📄.pdf"), "résumé 📄.pdf");
    }
}
