//! Browser downloads retain their owning page and use unique names without overwriting files.
use super::*;

pub(super) struct Download {
    page: String,
    app: String,
    pack: String,
    store: Store,
    fields: Value,
    directory: PathBuf,
    /// The page asked for the wait (`create {holdDownloads: true}`) and no answer came yet.
    waiting: bool,
    /// The transfer finished while it waited: the file keeps its temporary name (the download's id) until the answer.
    finished: bool,
    /// Denied (by the app or the backstop): the transfer is being cancelled and whatever it wrote is deleted.
    denied: bool,
    /// The app opens the address in a page of its own, which gets the file; this copy goes without a word.
    unwanted: bool,
}

pub(super) fn directory(root: &std::path::Path) -> PathBuf {
    crate::env::known_downloads_dir().unwrap_or_else(|| root.parent().and_then(|p| p.parent()).unwrap_or(root).join("downloads"))
}

fn filename(name: &str) -> String {
    let name = name.rsplit(['/', '\\']).next().unwrap_or("");
    let name: String = crate::engines::clean_download_name(name).chars().filter(|c| !"<>:\"|?*".contains(*c)).collect();
    let name = name.trim_matches(['.', ' ']);
    if name.is_empty() {
        "download".into()
    } else {
        shortened(name)
    }
}

/// At most 180 characters, and few enough bytes that a file system (255 at most) takes it with a number behind it. What is cut is the
/// name and not its ending: without that nothing opens the file.
fn shortened(name: &str) -> String {
    let ending = name.rfind('.').map(|at| &name[at..]).filter(|e| e.len() <= 20).unwrap_or("");
    let mut out = String::new();
    for c in name[..name.len() - ending.len()].chars().take(180 - ending.chars().count()) {
        if out.len() + c.len_utf8() + ending.len() > 240 {
            break;
        }
        out.push(c);
    }
    out.push_str(ending);
    out.trim_end_matches(['.', ' ']).to_string()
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

/// Delete what a denied download wrote under its temporary name. Chrome removes a cancelled transfer's file itself;
/// this also covers one that finished before the denial, and one that finished as the cancel went out.
fn discard(dir: &std::path::Path, guid: &str) {
    match std::fs::remove_file(dir.join(guid)) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => tracing::warn!(error = %e, "could not delete a denied download"),
    }
}

impl Chromium {
    /// How long a download waits for `answerDownload` before it is denied (CONTRACT § 3.1.1).
    fn download_wait(&self) -> Duration {
        self.download_wait.lock().unwrap().unwrap_or(Duration::from_millis(mini_contract::webview_download::ANSWER_TIMEOUT_MS))
    }

    #[cfg(test)]
    pub(super) fn set_download_wait(&self, wait: Duration) {
        *self.download_wait.lock().unwrap() = Some(wait);
    }

    /// The page whose download it is. A link or a script can open a window for what turns out to be a file: nothing ever shows in
    /// that window and no app has heard of it, so the file belongs to the page that opened it.
    fn page_downloading(&self, pack: &str, store: Store, frame: &str) -> Option<(String, Tab)> {
        let opener = self.popups.lock().unwrap().get(frame).map(|o| o.opener.clone());
        let tabs = self.tabs.lock().unwrap();
        if let Some(opener) = opener {
            return tabs.get(&opener).map(|t| (opener.clone(), t.clone()));
        }
        tabs.iter().find(|(_, t)| t.pack == pack && t.store == store && (t.main_frame.as_deref() == Some(frame) || t.auto.has_frame(frame))).map(|(id, t)| (id.clone(), t.clone()))
    }

    /// A window whose address the app opens itself went to a file. The app's own page asks for that file too.
    fn drop_window_file(&self, pack: &str, store: Store, window: &str, guid: &str) {
        if !self.windows_told.lock().unwrap().iter().any(|w| w == window) {
            return;
        }
        let Some(b) = self.browser_for(pack, store) else { return };
        self.downloads.lock().unwrap().insert(
            guid.into(),
            Download { page: String::new(), app: String::new(), pack: pack.into(), store, fields: json!({}), directory: b.downloads_dir.clone(), waiting: false, finished: false, denied: true, unwanted: true },
        );
        b.cdp.post("Browser.cancelDownload", json!({ "guid": guid }), None);
    }

    pub(super) fn download_event(self: &Arc<Self>, pack: &str, store: Store, ev: &CdpEvent) -> bool {
        if !matches!(ev.method.as_str(), "Browser.downloadWillBegin" | "Browser.downloadProgress") {
            return false;
        }
        let p = &ev.params;
        let Some(guid) = p["guid"].as_str().filter(|g| !g.is_empty() && g.len() < 128 && g.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')) else {
            return true;
        };
        if ev.method == "Browser.downloadWillBegin" {
            let frame = p["frameId"].as_str().unwrap_or("");
            let Some((id, t)) = self.page_downloading(pack, store, frame) else {
                self.drop_window_file(pack, store, frame, guid);
                return true;
            };
            let Ok(b) = self.browser_of(&t) else { return true };
            let fields = json!({"downloadId":guid,"url":p["url"],"suggestedFilename":p["suggestedFilename"],"path":b.downloads_dir.join(guid),"state":"started","receivedBytes":0,"totalBytes":0,"store":store.as_str()});
            let waiting = t.hold_downloads;
            // Recorded before the app hears of it, so an answer that comes straight back finds it.
            self.downloads.lock().unwrap().insert(
                guid.into(),
                Download { page: id.clone(), app: t.app_id.clone(), pack: pack.into(), store, fields: fields.clone(), directory: b.downloads_dir.clone(), waiting, finished: false, denied: false, unwanted: false },
            );
            let mut started = fields;
            if waiting {
                // CDP has no way to pause a transfer, so the page gets the wait it asked for on the file, not on the bytes.
                started["held"] = json!(false);
                started["awaitsAnswer"] = json!(true);
                let me = self.clone();
                let (guid, wait) = (guid.to_string(), self.download_wait());
                tokio::spawn(async move {
                    tokio::time::sleep(wait).await;
                    me.deny_download(&guid).await;
                });
            }
            self.page_event(&t.app_id, &id, "download", started);
        } else {
            let mut downloads = self.downloads.lock().unwrap();
            let Some(d) = downloads.get_mut(guid).filter(|d| d.pack == pack && d.store == store) else { return true };
            let state = match p["state"].as_str() {
                Some("completed") => "completed",
                Some("canceled") => "failed",
                _ => "progress",
            };
            d.fields["receivedBytes"] = p["receivedBytes"].clone();
            d.fields["totalBytes"] = p["totalBytes"].clone();
            if d.denied {
                // A denied download ends here whether the cancel or the last bytes got there first.
                if state == "progress" {
                    return true;
                }
                discard(&d.directory, guid);
                if !d.unwanted {
                    d.fields["state"] = json!("failed");
                    d.fields["denied"] = json!(true);
                    self.page_event(&d.app, &d.page, "download", d.fields.clone());
                }
                downloads.remove(guid);
                return true;
            }
            if state == "completed" && d.waiting {
                // Finished before the answer: it keeps its temporary name, and `completed` waits for an allow.
                d.finished = true;
                d.fields["state"] = json!("progress");
                self.page_event(&d.app, &d.page, "download", d.fields.clone());
                return true;
            }
            d.fields["state"] = json!(state);
            if state == "completed" {
                land(d, guid);
            }
            self.page_event(&d.app, &d.page, "download", d.fields.clone());
            if state != "progress" {
                downloads.remove(guid);
            }
        }
        true
    }

    /// `answerDownload {id, downloadId, allow}`: the answer to a download of a page that asked for the wait.
    pub async fn answer_download(self: &Arc<Self>, id: &str, app: &str, guid: &str, allow: bool) -> MiniResult<Value> {
        let t = self.tab_of(id, app)?;
        let waiting = self
            .downloads
            .lock()
            .unwrap()
            .get(guid)
            .is_some_and(|d| d.page == id && d.app == app && d.pack == t.pack && d.store == t.store && d.waiting);
        if !waiting {
            return Err(crate::engines::autoplan::err::not_found("That download is not waiting for an answer (answered, timed out, finished, or from another page)."));
        }
        if allow {
            let mut downloads = self.downloads.lock().unwrap();
            let Some(d) = downloads.get_mut(guid).filter(|d| d.waiting) else {
                return Err(crate::engines::autoplan::err::not_found("That download is not waiting for an answer any more."));
            };
            d.waiting = false;
            if d.finished {
                d.fields["state"] = json!("completed");
                land(d, guid);
                self.page_event(&d.app, &d.page, "download", d.fields.clone());
                downloads.remove(guid);
            }
        } else if !self.deny_download(guid).await {
            return Err(crate::engines::autoplan::err::not_found("That download is not waiting for an answer any more."));
        }
        Ok(json!({}))
    }

    /// Deny a download that still waits for its answer: cancel the transfer and delete what it wrote. `false` when it
    /// was not waiting (answered, or gone). Used by `answerDownload {allow: false}` and by the backstop.
    async fn deny_download(self: &Arc<Self>, guid: &str) -> bool {
        let (pack, store) = {
            let mut downloads = self.downloads.lock().unwrap();
            let Some(d) = downloads.get_mut(guid).filter(|d| d.waiting) else { return false };
            d.waiting = false;
            d.denied = true;
            if d.finished {
                discard(&d.directory, guid);
                d.fields["state"] = json!("failed");
                d.fields["denied"] = json!(true);
                self.page_event(&d.app, &d.page, "download", d.fields.clone());
                downloads.remove(guid);
                return true;
            }
            (d.pack.clone(), d.store)
        };
        let browser = self.browsers.lock().unwrap().get(&(pack, store)).cloned();
        let cancelled = match browser {
            Some(b) => b.cdp.send("Browser.cancelDownload", json!({ "guid": guid }), None).await.is_ok(),
            None => false,
        };
        if !cancelled {
            // The engine went away with the transfer: nothing will report its end, so say it here.
            if let Some(d) = self.downloads.lock().unwrap().remove(guid) {
                discard(&d.directory, guid);
                let mut fields = d.fields;
                fields["state"] = json!("failed");
                fields["denied"] = json!(true);
                self.page_event(&d.app, &d.page, "download", fields);
            }
        }
        true
    }

    pub async fn cancel_download(self: &Arc<Self>, id: &str, app: &str, guid: &str) -> MiniResult<Value> {
        // By the download's own record: it goes on after its tab is closed, and is cancelled then too.
        let (key, waiting) = {
            let downloads = self.downloads.lock().unwrap();
            let Some(d) = downloads.get(guid).filter(|d| d.page == id && d.app == app) else {
                return Err(MiniError::not_found("This page has no such active download."));
            };
            ((d.pack.clone(), d.store), d.waiting)
        };
        // A download that waits for its answer may already be finished under its temporary name; a cancel is a denial.
        if waiting && self.deny_download(guid).await {
            return Ok(json!({"ok":true}));
        }
        let browser = self.browsers.lock().unwrap().get(&key).cloned().ok_or_else(|| MiniError::not_found("This page has no such active download."))?;
        browser.cdp.send("Browser.cancelDownload", json!({"guid":guid}), None).await?;
        Ok(json!({"ok":true}))
    }
}

/// Give a finished download its own name in the downloads folder; a failure to do so makes it a failed download.
fn land(d: &mut Download, guid: &str) {
    match finish(&d.directory, guid, d.fields["suggestedFilename"].as_str().unwrap_or("download")) {
        Ok(path) => d.fields["path"] = json!(path),
        Err(e) => {
            tracing::warn!(error=%e,"could not name completed download");
            d.fields["state"] = json!("failed");
        }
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
    fn a_long_name_is_cut_before_its_ending_and_fits_the_disk() {
        assert_eq!(filename(&format!("{}.pdf", "a".repeat(300))), format!("{}.pdf", "a".repeat(176)));
        assert_eq!(filename(&"a".repeat(300)), "a".repeat(180));
        // Three bytes a letter: 100 of them are more than a Linux disk takes.
        let long = format!("{}.pdf", "न".repeat(100));
        let dir = tempfile::tempdir().unwrap();
        for guid in ["one", "two"] {
            std::fs::write(dir.path().join(guid), "new").unwrap();
            let path = finish(dir.path(), guid, &long).unwrap();
            assert!(path.extension().is_some_and(|e| e == "pdf"), "{path:?}");
            assert_eq!(std::fs::read_to_string(path).unwrap(), "new");
        }
    }

    #[test]
    fn saved_names_have_no_hidden_or_right_to_left_characters() {
        assert_eq!(filename("photo\u{202E}gpj.exe"), "photogpj.exe");
        assert_eq!(filename("in\u{200B}voice\u{FEFF}.pdf"), "invoice.pdf");
        assert_eq!(filename("\u{202E}\u{2066}"), "download");
        assert_eq!(filename("résumé 📄.pdf"), "résumé 📄.pdf");
    }
}
