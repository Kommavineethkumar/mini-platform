//! Offline package-content inspection for signed releases. Normal package installs do not call it.

use std::collections::{BTreeMap, BTreeSet};
use std::io::{Cursor, Read};

use mini_contract::MiniResult;
use sha2::{Digest, Sha256};

use super::{bad, parse_package, ParsedPackage};

const SIGNATURE_FILE: &str = "signature.json";
const MAX_SIGNATURE_BYTES: u64 = 64 * 1024;
const CONTENT_DOMAIN: &[u8] = b"mini.package-files/v1\0";

pub struct PackageContent {
    pub digest: [u8; 32],
    pub detached: Option<Vec<u8>>,
}

/// Validate the same bytes with the existing host parser before inspecting content. The signed
/// digest is independent of ZIP packing, and covers sorted regular-file names and content hashes.
/// Exact container bytes must still match the signed catalog. Nothing is extracted or installed.
pub fn inspect_package_content(bytes: Vec<u8>) -> MiniResult<PackageContent> {
    let checked = parse_package(bytes)?;
    inspect_parsed_package_content(&checked)
}

pub(super) fn inspect_parsed_package_content(
    checked: &ParsedPackage,
) -> MiniResult<PackageContent> {
    let mut zip = zip::ZipArchive::new(Cursor::new(&checked.bytes))
        .map_err(|_| bad("Could not read package contents for release verification."))?;
    let mut names = BTreeSet::new();
    let mut files = BTreeMap::<String, [u8; 32]>::new();
    let mut detached = None;
    for i in 0..zip.len() {
        let mut entry = zip
            .by_index(i)
            .map_err(|_| bad("Could not read a package entry."))?;
        let path = entry
            .name()
            .map_err(|_| bad("Invalid package entry name."))?
            .into_owned();
        if !names.insert(path.trim_end_matches('/').to_owned()) {
            return Err(bad("Signed packages must have unique entry paths."));
        }
        if entry.is_dir() {
            continue;
        }
        if path == SIGNATURE_FILE {
            if !(1..=MAX_SIGNATURE_BYTES).contains(&entry.size()) {
                return Err(bad("Invalid package signature file size."));
            }
            let mut sig = Vec::new();
            (&mut entry)
                .take(MAX_SIGNATURE_BYTES + 1)
                .read_to_end(&mut sig)
                .map_err(|_| bad("Could not read the package signature."))?;
            if sig.len() as u64 != entry.size() {
                return Err(bad("Invalid package signature file size."));
            }
            detached = Some(sig);
        } else {
            let expected = entry.size();
            let mut file = Sha256::new();
            let read = std::io::copy(&mut (&mut entry).take(expected + 1), &mut file)
                .map_err(|_| bad("Could not hash a package entry."))?;
            if read != expected {
                return Err(bad("Package entry size changed during verification."));
            }
            files.insert(path, file.finalize().into());
        }
    }
    let mut content = Sha256::new();
    content.update(CONTENT_DOMAIN);
    for (path, hash) in files {
        let size = u32::try_from(path.len()).map_err(|_| bad("Package entry name is too long."))?;
        content.update(size.to_be_bytes());
        content.update(path.as_bytes());
        content.update(hash);
    }
    Ok(PackageContent {
        digest: content.finalize().into(),
        detached,
    })
}
