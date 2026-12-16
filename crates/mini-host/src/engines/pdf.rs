//! Saving a page as a PDF: the name of the file, the limits on its size, and writing it without replacing anything.
//! Shared by the engines that can make a PDF themselves (the system webview on macOS and the Chromium pack).

use std::io::Write;
use std::path::{Path, PathBuf};

/// The tallest page saved, in points. A longer page is cut here and the person is told (a 200 000 pt page would not open).
pub const MAX_PDF_HEIGHT_PT: f64 = 14_400.0;
/// The largest PDF written. A bigger one is refused, with a plain message, rather than filling the disk.
pub const MAX_PDF_BYTES: usize = 96 << 20;
/// The longest title the Browser may send as a name hint (the host cuts the name itself, below).
pub const MAX_PDF_NAME_CHARS: usize = 200;
/// The longest part of a file name that comes from a page title.
const MAX_STEM_CHARS: usize = 120;
/// How many "(1)", "(2)" … names are tried before giving up.
const MAX_SUFFIX: u32 = 1000;

/// The file name for a page: its title with hidden characters, path separators and reserved characters taken out,
/// then `.pdf`. A title with nothing usable left (or one Windows reserves, like `CON`) is named "page".
pub fn pdf_file_name(title: Option<&str>) -> String {
    let spaced: String = title.unwrap_or("").chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let cleaned: String = super::clean_download_name(&spaced)
        .chars()
        .map(|c| if "/\\:*?\"<>|".contains(c) { ' ' } else { c })
        .collect();
    let squeezed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut stem = squeezed.trim_end_matches(' ').to_string();
    if stem.len() >= 4 && stem.is_char_boundary(stem.len() - 4) && stem[stem.len() - 4..].eq_ignore_ascii_case(".pdf") {
        stem.truncate(stem.len() - 4);
    }
    let stem = stem.trim_matches(['.', ' ']).to_string();
    let stem: String = stem.chars().take(MAX_STEM_CHARS).collect();
    let stem = stem.trim_end_matches(['.', ' ']);
    if stem.is_empty() || is_reserved(stem) {
        return "page.pdf".into();
    }
    format!("{stem}.pdf")
}

/// DOS device names (with or without an extension in the title), which no folder on Windows can hold.
fn is_reserved(stem: &str) -> bool {
    let base = stem.split('.').next().unwrap_or(stem).trim_end().to_ascii_uppercase();
    matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ["COM", "LPT"].iter().any(|p| base.strip_prefix(p).is_some_and(|n| n.len() == 1 && n.as_bytes()[0].is_ascii_digit() && n != "0"))
}

/// The size to save a page at, in points: `None` when the page has no size to speak of, otherwise the width, the
/// height (cut at [`MAX_PDF_HEIGHT_PT`]) and whether it was cut.
pub fn page_extent(width: f64, height: f64) -> Option<(f64, f64, bool)> {
    if !width.is_finite() || !height.is_finite() || width < 1.0 || height < 1.0 {
        return None;
    }
    let cut = height > MAX_PDF_HEIGHT_PT;
    Some((width.ceil(), height.min(MAX_PDF_HEIGHT_PT).ceil(), cut))
}

/// Write `bytes` to a new file named `name` in `dir`, or "name (1).pdf", "name (2).pdf" … when that is taken. Nothing
/// is ever replaced or written through a link, and a failed write leaves no part of a file behind.
pub fn save_new_pdf(dir: &Path, name: &str, bytes: &[u8]) -> std::io::Result<PathBuf> {
    let path = Path::new(name);
    let stem = path.file_stem().unwrap_or_default().to_string_lossy().into_owned();
    let ext = path.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    for n in 0..MAX_SUFFIX {
        let dest = dir.join(if n == 0 { name.to_string() } else { format!("{stem} ({n}){ext}") });
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&dest) {
            Ok(mut file) => {
                if let Err(e) = file.write_all(bytes).and_then(|()| file.flush()) {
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

/// Save a PDF an engine made, and describe it for the Browser: `{path, name, bytes, truncated}` (the name is the one
/// the file got, "(1)" and all). Refuses data that is not a PDF or is too large, with a plain message.
pub fn save_pdf_result(dir: &Path, title: Option<&str>, bytes: &[u8], truncated: bool) -> mini_contract::MiniResult<serde_json::Value> {
    use mini_contract::MiniError;
    if !bytes.starts_with(b"%PDF-") {
        return Err(MiniError::internal("Could not make the PDF: the page gave nothing to save."));
    }
    if bytes.len() > MAX_PDF_BYTES {
        return Err(MiniError::invalid("This page makes too large a PDF to save."));
    }
    let wanted = pdf_file_name(title);
    let path = save_new_pdf(dir, &wanted, bytes).map_err(|e| {
        MiniError::internal(match e.kind() {
            std::io::ErrorKind::NotFound => "Couldn't save the file: your Downloads folder is missing.".to_string(),
            std::io::ErrorKind::PermissionDenied => "Couldn't save the file: Mini may not write to your Downloads folder.".to_string(),
            _ => "Couldn't save the file in your Downloads folder. Check that the disk has room.".to_string(),
        })
    })?;
    let name = path.file_name().map_or(wanted, |n| n.to_string_lossy().into_owned());
    Ok(serde_json::json!({ "path": path.display().to_string(), "name": name, "bytes": bytes.len(), "truncated": truncated }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_saved_pdf_is_described_with_the_name_it_got() {
        let dir = tempfile::tempdir().unwrap();
        let a = save_pdf_result(dir.path(), Some("Report"), b"%PDF-1.4 a", false).unwrap();
        assert_eq!((a["name"].clone(), a["bytes"].clone(), a["truncated"].clone()), (serde_json::json!("Report.pdf"), serde_json::json!(10), serde_json::json!(false)));
        let b = save_pdf_result(dir.path(), Some("Report"), b"%PDF-1.4 b", true).unwrap();
        assert_eq!((b["name"].clone(), b["truncated"].clone()), (serde_json::json!("Report (1).pdf"), serde_json::json!(true)));
        assert_eq!(std::fs::read(a["path"].as_str().unwrap()).unwrap(), b"%PDF-1.4 a");
    }

    #[test]
    fn something_that_is_not_a_pdf_or_is_too_big_is_refused_and_leaves_no_file() {
        let dir = tempfile::tempdir().unwrap();
        let e = save_pdf_result(dir.path(), None, b"<html>", false).unwrap_err();
        assert!(e.message.contains("nothing to save"), "{}", e.message);
        let mut big = b"%PDF-".to_vec();
        big.resize(MAX_PDF_BYTES + 1, 0);
        let e = save_pdf_result(dir.path(), None, &big, false).unwrap_err();
        assert!(e.message.contains("too large"), "{}", e.message);
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[test]
    fn a_missing_downloads_folder_says_so() {
        let dir = tempfile::tempdir().unwrap();
        let e = save_pdf_result(&dir.path().join("gone"), None, b"%PDF-1", false).unwrap_err();
        assert!(e.message.contains("Downloads folder is missing"), "{}", e.message);
    }

    #[test]
    fn the_name_comes_from_the_title_and_is_safe() {
        assert_eq!(pdf_file_name(Some("Quarterly report")), "Quarterly report.pdf");
        assert_eq!(pdf_file_name(Some("a/b\\c:d*e?f\"g<h>i|j")), "a b c d e f g h i j.pdf");
        assert_eq!(pdf_file_name(Some("../../etc/passwd")), "etc passwd.pdf");
        assert_eq!(pdf_file_name(Some("  ..hidden.. ")), "hidden.pdf");
        assert_eq!(pdf_file_name(Some("report.PDF")), "report.pdf");
        assert_eq!(pdf_file_name(Some("photo\u{202E}gpj")), "photogpj.pdf");
        assert_eq!(pdf_file_name(Some("line one\nline two")), "line one line two.pdf");
    }

    #[test]
    fn a_title_with_nothing_usable_is_named_page() {
        for title in [None, Some(""), Some("   "), Some("..."), Some("///"), Some("\u{200B}"), Some("CON"), Some("nul.txt"), Some("com1"), Some("LPT9"), Some(".pdf")] {
            assert_eq!(pdf_file_name(title), "page.pdf", "{title:?}");
        }
        assert_eq!(pdf_file_name(Some("COM0")), "COM0.pdf");
        assert_eq!(pdf_file_name(Some("console")), "console.pdf");
    }

    #[test]
    fn a_long_title_is_cut_and_stays_whole_characters() {
        let name = pdf_file_name(Some(&"é".repeat(500)));
        assert_eq!(name.chars().count(), MAX_STEM_CHARS + 4);
        assert!(name.ends_with(".pdf"));
    }

    #[test]
    fn a_very_long_page_is_cut_and_a_flat_one_is_refused() {
        assert_eq!(page_extent(800.4, 1200.2), Some((801.0, 1201.0, false)));
        assert_eq!(page_extent(800.0, 200_000.0), Some((800.0, MAX_PDF_HEIGHT_PT, true)));
        assert_eq!(page_extent(800.0, MAX_PDF_HEIGHT_PT), Some((800.0, MAX_PDF_HEIGHT_PT, false)));
        for bad in [(0.0, 10.0), (10.0, 0.0), (f64::NAN, 10.0), (10.0, f64::INFINITY), (-5.0, 10.0)] {
            assert_eq!(page_extent(bad.0, bad.1), None, "{bad:?}");
        }
    }

    #[test]
    fn a_file_never_replaces_another() {
        let dir = tempfile::tempdir().unwrap();
        let a = save_new_pdf(dir.path(), "r.pdf", b"one").unwrap();
        let b = save_new_pdf(dir.path(), "r.pdf", b"two").unwrap();
        let c = save_new_pdf(dir.path(), "r.pdf", b"three").unwrap();
        assert_eq!(a.file_name().unwrap(), "r.pdf");
        assert_eq!(b.file_name().unwrap(), "r (1).pdf");
        assert_eq!(c.file_name().unwrap(), "r (2).pdf");
        assert_eq!(std::fs::read(&a).unwrap(), b"one");
        assert_eq!(std::fs::read(&b).unwrap(), b"two");
    }

    #[cfg(unix)]
    #[test]
    fn a_link_in_the_way_is_not_written_through() {
        let dir = tempfile::tempdir().unwrap();
        let elsewhere = dir.path().join("elsewhere");
        std::os::unix::fs::symlink(&elsewhere, dir.path().join("r.pdf")).unwrap();
        let saved = save_new_pdf(dir.path(), "r.pdf", b"x").unwrap();
        assert_eq!(saved.file_name().unwrap(), "r (1).pdf");
        assert!(!elsewhere.exists());
    }

    #[test]
    fn a_missing_folder_is_an_error_and_leaves_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let gone = dir.path().join("nope");
        assert!(save_new_pdf(&gone, "r.pdf", b"x").is_err());
        assert!(!gone.exists());
    }
}
