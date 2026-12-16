//! Save a page as PDF (everyday basics, lane 11): `host.webview/print` for a page a downloadable Chromium draws. The
//! engine renders the PDF itself (CDP `Page.printToPDF`); the host writes it to the Downloads folder under a new name
//! and never over a file that is already there. These engines draw off screen and have no print dialog, so this is
//! "Save as PDF", not sending the page to a printer.
use super::*;

/// The largest PDF the host keeps from one page. A page that renders to more is refused rather than cut short.
const MAX_PDF_BYTES: usize = 256 << 20;
/// Rendering a long page takes longer than an ordinary CDP call.
const PRINT_TIMEOUT: Duration = Duration::from_secs(120);

/// A file name for the PDF of a page with this title: no path, no characters a file system refuses, never empty.
fn pdf_name(title: &str) -> String {
    let stem: String = title.chars().filter(|c| !c.is_control() && !"<>:\"|?*/\\".contains(*c)).collect();
    let stem = stem.split_whitespace().collect::<Vec<_>>().join(" ");
    let stem: String = stem.trim_matches(['.', ' ']).chars().take(120).collect();
    let stem = stem.trim_matches(['.', ' ']);
    format!("{}.pdf", if stem.is_empty() { "Page" } else { stem })
}

/// What `Page.printToPDF` answered, as bytes. Anything that is not a PDF, or is larger than the limit, is refused.
fn decode_pdf(data: &str) -> MiniResult<Vec<u8>> {
    use base64::Engine as _;
    if data.len() / 4 * 3 > MAX_PDF_BYTES {
        return Err(MiniError::new(ErrorCode::Conflict, "This page is too large to save as one PDF.").with_detail(json!({ "reason": "pdf_too_large" })));
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|_| MiniError::new(ErrorCode::UpstreamError, "The engine did not return a PDF for this page."))?;
    if !bytes.starts_with(b"%PDF-") {
        return Err(MiniError::new(ErrorCode::UpstreamError, "The engine did not return a PDF for this page."));
    }
    Ok(bytes)
}

/// Write `bytes` as a new file in `dir`: `name`, or `name (1)`, `name (2)`… when taken. Never replaces a file.
fn write_new(dir: &std::path::Path, name: &str, bytes: &[u8]) -> std::io::Result<PathBuf> {
    use std::io::Write as _;
    std::fs::create_dir_all(dir)?;
    let path = std::path::Path::new(name);
    let stem = path.file_stem().unwrap_or_default().to_string_lossy().into_owned();
    let ext = path.extension().map(|s| format!(".{}", s.to_string_lossy())).unwrap_or_default();
    for i in 0..1000 {
        let dest = dir.join(if i == 0 { name.to_string() } else { format!("{stem} ({i}){ext}") });
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&dest) {
            Ok(mut file) => {
                if let Err(e) = file.write_all(bytes).and_then(|()| file.sync_all()) {
                    drop(file);
                    let _ = std::fs::remove_file(&dest);
                    return Err(e);
                }
                return Ok(dest);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
    Err(std::io::Error::new(std::io::ErrorKind::AlreadyExists, "too many files with this name"))
}

impl Chromium {
    /// `print`: save the page as a PDF in the Downloads folder. Answers `{ path, name, bytes }`.
    pub async fn print_pdf(&self, id: &str, app: &str) -> MiniResult<Value> {
        let dir = self.owned(id, app)?.1.downloads_dir.clone();
        self.print_pdf_into(id, app, dir).await
    }

    async fn print_pdf_into(&self, id: &str, app: &str, dir: PathBuf) -> MiniResult<Value> {
        let (t, b) = self.owned(id, app)?;
        // A dialog stops the page: the engine would wait for it instead of rendering.
        if t.auto.dialog_open() {
            return Err(crate::engines::autoplan::err::dialog_open());
        }
        let session = Some(t.session.as_str());
        let title = match b.cdp.send("Runtime.evaluate", json!({ "expression": "String(document.title || '')", "returnByValue": true }), session).await {
            Ok(r) => r["result"]["value"].as_str().unwrap_or("").to_string(),
            Err(_) => String::new(),
        };
        let r = b
            .cdp
            .send_timeout("Page.printToPDF", json!({ "printBackground": true, "preferCSSPageSize": true, "transferMode": "ReturnAsBase64" }), session, PRINT_TIMEOUT)
            .await?;
        let bytes = decode_pdf(r["data"].as_str().unwrap_or(""))?;
        let name = pdf_name(&title);
        let len = bytes.len();
        let path = tokio::task::spawn_blocking(move || write_new(&dir, &name, &bytes))
            .await
            .map_err(|_| MiniError::internal("saving the PDF stopped"))?
            .map_err(|e| MiniError::new(ErrorCode::Conflict, "Mini could not write the PDF to your Downloads folder.").with_detail(json!({ "reason": "write_failed", "io": e.kind().to_string() })))?;
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        Ok(json!({ "path": path, "name": name, "bytes": len }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_the_pdf_after_the_page_without_a_path_or_refused_characters() {
        assert_eq!(pdf_name("Quarterly report"), "Quarterly report.pdf");
        assert_eq!(pdf_name("  a/b\\c: <d>|?*\"e  "), "abc de.pdf");
        assert_eq!(pdf_name("../../etc/passwd"), "etcpasswd.pdf");
        assert_eq!(pdf_name("line\nbreak\ttab"), "linebreaktab.pdf");
        assert_eq!(pdf_name(""), "Page.pdf");
        assert_eq!(pdf_name(" ... "), "Page.pdf");
        let long = pdf_name(&"x".repeat(500));
        assert_eq!(long.len(), 124);
        assert!(!pdf_name("résumé — 2026").contains('/'));
    }

    #[test]
    fn takes_only_a_pdf_from_the_engine() {
        use base64::Engine as _;
        let b64 = |b: &[u8]| base64::engine::general_purpose::STANDARD.encode(b);
        assert_eq!(decode_pdf(&b64(b"%PDF-1.7 body")).unwrap(), b"%PDF-1.7 body");
        for bad in [String::new(), "not base64 !!".to_string(), b64(b"<html>not a pdf</html>")] {
            let e = decode_pdf(&bad).unwrap_err();
            assert_eq!(e.code, ErrorCode::UpstreamError);
            assert_eq!(e.message, "The engine did not return a PDF for this page.");
        }
    }

    #[test]
    fn writes_a_new_file_and_never_replaces_one() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("Downloads");
        let first = write_new(&folder, "Report.pdf", b"%PDF-one").unwrap();
        let second = write_new(&folder, "Report.pdf", b"%PDF-two").unwrap();
        let third = write_new(&folder, "Report.pdf", b"%PDF-three").unwrap();
        assert_eq!(first.file_name().unwrap(), "Report.pdf");
        assert_eq!(second.file_name().unwrap(), "Report (1).pdf");
        assert_eq!(third.file_name().unwrap(), "Report (2).pdf");
        assert_eq!(std::fs::read(&first).unwrap(), b"%PDF-one");
        assert_eq!(std::fs::read(&second).unwrap(), b"%PDF-two");
        // A folder that cannot be made is an error, not a file somewhere else.
        std::fs::write(dir.path().join("file"), b"x").unwrap();
        assert!(write_new(&dir.path().join("file").join("sub"), "a.pdf", b"%PDF-").is_err());
    }

    /// The real engine: a page rendered by Chrome through `Page.printToPDF`, written under the page's title, twice
    /// without replacing the first. Skipped where Chrome is not installed.
    #[tokio::test]
    async fn real_chromium_saves_the_page_as_a_pdf_under_its_title_and_never_over_a_file() {
        let exe = PathBuf::from("/usr/bin/google-chrome");
        if !exe.exists() {
            eprintln!("skipped: /usr/bin/google-chrome is not installed");
            return;
        }
        std::env::set_var("MINI_ENGINE_NO_SANDBOX", "1");
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().ui_dir(None).build().unwrap();
        let cr = host.engines.chromium.clone();
        let launch = Launch { pack: "real-chrome-print".into(), version: "1".into(), exe, root: dir.path().join("engine") };
        let (id, nav_err) = cr
            .create(&launch, "app", &Context::default(), Store::Personal, "pane-1", "about:blank", (800, 600), 1.0, true, 82, false)
            .await
            .unwrap();
        assert!(nav_err.is_none());
        let html = "<!doctype html><html><head><title>Trip plan: day 1/2</title></head><body><h1>Trip plan</h1><p>Pack a coat.</p></body></html>";
        cr.navigate(&id, "app", Some("pane-1"), &format!("data:text/html;charset=utf-8,{html}")).await.unwrap();
        tokio::time::sleep(Duration::from_millis(400)).await;

        let out = dir.path().join("pdfs");
        let first = cr.print_pdf_into(&id, "app", out.clone()).await.unwrap();
        assert_eq!(first["name"], "Trip plan day 12.pdf");
        let path = PathBuf::from(first["path"].as_str().unwrap());
        assert_eq!(path.parent().unwrap(), out);
        let bytes = std::fs::read(&path).unwrap();
        assert!(bytes.starts_with(b"%PDF-"), "a PDF file");
        assert_eq!(bytes.len() as u64, first["bytes"].as_u64().unwrap());
        assert!(bytes.len() > 500, "a rendered page, not an empty file: {} bytes", bytes.len());

        let second = cr.print_pdf_into(&id, "app", out.clone()).await.unwrap();
        assert_eq!(second["name"], "Trip plan day 12 (1).pdf");
        assert_eq!(std::fs::read(&path).unwrap(), bytes, "the first file is untouched");

        // Another app cannot print this page.
        assert_eq!(cr.print_pdf_into(&id, "other", out).await.unwrap_err().code, ErrorCode::Forbidden);
        eprintln!("REAL_CHROMIUM_PRINT | bytes={} | name={}", bytes.len(), first["name"]);
    }
}
