//! Package contents and the signature a package carries (`signature.json`).
//!
//! An install judges the signature with [`judge`]: the publisher keys are the ones the host was given when it was built
//! ([`built_in_publishers`], or the builder in tests), never anything from the package, a catalog or a Portal. A signature
//! under a known key id that does not match the contents is refused; a signature by a key this Mini was not given proves
//! nothing and is reported as an unknown publisher; a package without one is unsigned.

use std::collections::{BTreeMap, BTreeSet};
use std::io::{Cursor, Read};

use ed25519_dalek::VerifyingKey;
use mini_contract::{MiniError, MiniResult};
use mini_contract::{Manifest, Scope};
use mini_trust::package::{PackageSignature, PackageSignatureError, PublisherBinding, PublisherKeys};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use super::{bad, parse_package, ParsedPackage, DEV_SOURCE};
use crate::state::HostState;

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

/// The publisher keys compiled into this build: `MINI_PUBLISHER_KEYS`, a comma-separated list of `keyid=hex@publisher.id`
/// (the key id a signer passes to `mini app sign --key-id`, the 32-byte Ed25519 public key that command prints, and the
/// `publisher.id` the key belongs to). The older form `keyid=hex` is still read: such a key verifies a package's bytes
/// but is tied to no publisher, so the publisher a package names is never said to be checked. It is set where the
/// release key (`MINI_MINISIGN_PUBKEY`) is set: by whoever builds Mini. A build without it knows no publisher.
pub fn built_in_publishers() -> PublisherKeys {
    parse_publishers(option_env!("MINI_PUBLISHER_KEYS").unwrap_or_default()).unwrap_or_else(|| {
        tracing::warn!("MINI_PUBLISHER_KEYS of this build is not a list of keyid=hex@publisher.id; no publisher key is trusted");
        PublisherKeys::none()
    })
}

/// `keyid=hex[@publisher.id][,...]`. One bad entry voids the list: a half-read list of trusted keys is worse than none.
pub fn parse_publishers(list: &str) -> Option<PublisherKeys> {
    let mut keys = BTreeMap::new();
    let mut publishers = BTreeMap::new();
    for item in list.split(',').map(str::trim).filter(|i| !i.is_empty()) {
        let (id, rest) = item.split_once('=')?;
        let id = id.trim();
        let (hex_key, publisher) = match rest.split_once('@') {
            Some((hex_key, publisher)) => (hex_key, Some(publisher.trim())),
            None => (rest, None),
        };
        let mut raw = [0u8; 32];
        hex::decode_to_slice(hex_key.trim(), &mut raw).ok()?;
        if keys.insert(id.to_owned(), VerifyingKey::from_bytes(&raw).ok()?).is_some() {
            return None;
        }
        if let Some(publisher) = publisher {
            // An empty or malformed publisher id is refused by `with_publishers` below.
            publishers.insert(id.to_owned(), publisher.to_owned());
        }
    }
    PublisherKeys::with_publishers(keys, publishers).ok()
}

fn refused(reason: &str, message: &str) -> MiniError {
    MiniError::invalid(message).with_detail(json!({ "reason": reason }))
}

/// How many entries named exactly `signature.json` the archive's own records list: `(central directory, local headers)`.
/// The zip reader keeps one entry per name, so a second one would be invisible to the check and visible to another tool.
/// A stored (uncompressed) archive inside the package that has its own `signature.json` is counted too; such a package is
/// refused rather than guessed at.
fn signature_entries(bytes: &[u8]) -> (usize, usize) {
    let named = |at: usize, len_at: usize, name_at: usize| {
        bytes.get(at + len_at..at + len_at + 2) == Some(&(SIGNATURE_FILE.len() as u16).to_le_bytes()[..])
            && bytes.get(at + name_at..at + name_at + SIGNATURE_FILE.len()) == Some(SIGNATURE_FILE.as_bytes())
    };
    let (mut central, mut local) = (0, 0);
    for at in (0..bytes.len().saturating_sub(1)).filter(|&at| bytes[at] == b'P' && bytes[at + 1] == b'K') {
        match bytes.get(at + 2..at + 4) {
            Some([1, 2]) if named(at, 28, 46) => central += 1,
            Some([3, 4]) if named(at, 26, 30) => local += 1,
            _ => {}
        }
    }
    (central, local)
}

/// Judge the signature a parsed package carries. `Err` is a refusal in plain words: the package must not be installed.
pub fn judge(keys: &PublisherKeys, checked: &ParsedPackage) -> MiniResult<PackageSignature> {
    let (central, local) = signature_entries(&checked.bytes);
    if central > 1 || local > 1 {
        return Err(refused("signature_repeated", "This package has more than one signature file, so it was not installed."));
    }
    if central == 0 && local == 0 {
        // Nothing to check, so nothing is hashed (every bundled app goes through here at first start). The reader is asked
        // too, so a signature can never be present for it and absent for the count above.
        let zip = zip::ZipArchive::new(Cursor::new(&checked.bytes)).map_err(|_| bad("Could not read package contents for release verification."))?;
        if zip.index_for_name(SIGNATURE_FILE).is_none() {
            return Ok(PackageSignature::Unsigned);
        }
    }
    let content = inspect_parsed_package_content(checked)?;
    keys.check(content.digest, content.detached.as_deref()).map_err(|e| match e {
        PackageSignatureError::Malformed => refused("signature_unreadable", "The signature in this package cannot be read, so it was not installed."),
        PackageSignatureError::Mismatch => refused(
            "signature_mismatch",
            "This package was changed after it was signed, or was not signed by the publisher it names, so it was not installed.",
        ),
    })
}

/// A judged signature, and whether the key that verified is the one this Mini has for the publisher the package names.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Judged {
    pub signature: PackageSignature,
    /// `Some(publisher id)` only for a verified signature whose key is tied to exactly the manifest's `publisher.id`.
    pub publisher: Option<String>,
}

/// [`judge`], then the publisher: a verified signature says a known key signed these bytes, and nothing about the
/// publisher the manifest names. A key tied to another publisher on this package is a borrowed name and is refused; a
/// key tied to no publisher leaves the name unchecked (`publisher: None`), and [`describe`] says so.
pub fn judge_for(keys: &PublisherKeys, checked: &ParsedPackage) -> MiniResult<Judged> {
    let signature = judge(keys, checked)?;
    let publisher = match &signature {
        PackageSignature::Publisher { key_id } => match keys.binding(key_id, &checked.manifest.publisher.id) {
            PublisherBinding::Bound => Some(checked.manifest.publisher.id.clone()),
            PublisherBinding::Unbound => None,
            PublisherBinding::Other(own) => {
                return Err(MiniError::invalid(format!(
                    "This package is signed with the key this Mini has for the publisher {own}, but it names the publisher {} ({}), so it was not installed.",
                    checked.manifest.publisher.name, checked.manifest.publisher.id
                ))
                .with_detail(json!({ "reason": "signature_publisher_mismatch", "keyId": key_id, "keyPublisher": own, "publisher": checked.manifest.publisher.id })));
            }
        },
        _ => None,
    };
    Ok(Judged { signature, publisher })
}

/// What the install review, the install answer and `mini app install` say about the signature: `state` is `verified`,
/// `unknown` or `unsigned`. `line` is the one plain sentence to show; a package from a catalog or a Portal that is not
/// signed has none, because its checksum was checked against the catalog instead.
///
/// `verified` means the package's bytes match a signature by a key this Mini was given, and no more. Whether that key is
/// the publisher's is a second fact, `publisherChecked`: true only when the key was given tied to the publisher id the
/// package names (`publisherId`). The sentence never says more than that.
pub fn describe(judged: &Judged, source: &str) -> Value {
    let from_a_file = matches!(source, "file" | DEV_SOURCE);
    match (&judged.signature, &judged.publisher) {
        (PackageSignature::Publisher { key_id }, Some(publisher)) => json!({
            "state": "verified", "keyId": key_id, "publisherChecked": true, "publisherId": publisher,
            "line": format!("Signed with the key this Mini has for the publisher {publisher}."),
        }),
        (PackageSignature::Publisher { key_id }, None) => json!({
            "state": "verified", "keyId": key_id, "publisherChecked": false,
            "line": format!("Signed with a key this Mini knows ({key_id}). The key is not tied to a publisher, so Mini did not check the publisher named here."),
        }),
        (PackageSignature::UnknownPublisher, _) => json!({ "state": "unknown", "line": "Signed by an unknown publisher. Mini cannot check who made it." }),
        (PackageSignature::Unsigned, _) if from_a_file => json!({ "state": "unsigned", "line": "Not signed. Mini cannot check who made it." }),
        (PackageSignature::Unsigned, _) => json!({ "state": "unsigned" }),
    }
}

/// Does this signature make the install wait for the person? Only a signed file whose signer Mini does not know.
pub fn must_ask(signature: &PackageSignature, source: &str) -> bool {
    matches!(signature, PackageSignature::UnknownPublisher) && matches!(source, "file" | DEV_SOURCE)
}

// ---------------------------------------------------------------- what an install was, for the next one

/// Host-only storage (apps cannot read or write a `core:` namespace): one record per installed copy.
const RECORD_NS: &str = "core:app-signatures";

/// What was verified when a copy of an app was installed: `verified` (with the key id), `unknown` or `unsigned`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Recorded {
    pub state: String,
    pub key_id: Option<String>,
}

fn state_of(signature: &PackageSignature) -> (&'static str, Option<&str>) {
    match signature {
        PackageSignature::Publisher { key_id } => ("verified", Some(key_id.as_str())),
        PackageSignature::UnknownPublisher => ("unknown", None),
        PackageSignature::Unsigned => ("unsigned", None),
    }
}

fn record_prefix(id: &str, scope: &Scope) -> String {
    format!("{id}|{}|", serde_json::to_string(scope).unwrap_or_default())
}

/// Keep what this install's signature was (every install and update passes here: `finish_authorized_install`). The
/// record is for these exact package bytes (`sha256`), so a copy that is rolled back to is still known for what it was;
/// records of any other bytes than this copy's and the one it replaced (`keep`) are dropped.
pub(super) fn record(state: &HostState, id: &str, scope: &Scope, sha256: &str, keep: Option<&str>, judged: &Judged) {
    let (kind, key_id) = state_of(&judged.signature);
    let value = json!({ "state": kind, "keyId": key_id, "publisherId": judged.publisher });
    let prefix = record_prefix(id, scope);
    if let Err(e) = state.store.kv_set(RECORD_NS, &format!("{prefix}{sha256}"), &value) {
        tracing::warn!("could not record the signature state of {id}: {}", e.message);
    }
    for key in state.store.kv_list(RECORD_NS, &prefix).unwrap_or_default() {
        let sha = &key[prefix.len().min(key.len())..];
        if sha != sha256 && Some(sha) != keep {
            let _ = state.store.kv_delete(RECORD_NS, &key);
        }
    }
}

pub(super) fn forget(state: &HostState, id: &str, scope: &Scope) {
    for key in state.store.kv_list(RECORD_NS, &record_prefix(id, scope)).unwrap_or_default() {
        let _ = state.store.kv_delete(RECORD_NS, &key);
    }
}

/// What was recorded for the installed copy `app` (these exact package bytes, in its scope). `None` for an install made
/// before records were kept: nothing is known to have been verified, so nothing can be said to have been lost.
pub fn recorded(state: &HostState, app: &mini_contract::InstalledApp) -> Option<Recorded> {
    let v = state.store.kv_get(RECORD_NS, &format!("{}{}", record_prefix(&app.id, &app.scope), app.sha256)).ok().flatten()?;
    Some(Recorded { state: v["state"].as_str()?.to_owned(), key_id: v["keyId"].as_str().map(str::to_owned) })
}

/// Would putting a package with signature `next` in place of an installed copy recorded as `prev` drop a verified
/// signature, or change the key? `Some` is what the review carries: `signatureChange` and the sentence for its warning.
/// Only a copy that was verified has something to lose; the same key again is no change.
pub fn change(prev: Option<&Recorded>, next: &PackageSignature, installed: &Manifest) -> Option<(Value, String)> {
    let prev = prev.filter(|p| p.state == "verified")?;
    let was = prev.key_id.as_deref().unwrap_or("unknown");
    let (to, new_key) = state_of(next);
    if new_key == Some(was) {
        return None;
    }
    let now = match next {
        PackageSignature::Unsigned => "This package is not signed".to_string(),
        PackageSignature::UnknownPublisher => "This package is signed with a key this Mini does not know".to_string(),
        PackageSignature::Publisher { key_id } => format!("This package is signed with a different key ({key_id})"),
    };
    let line = format!(
        "The {} you have was signed with a key this Mini knows ({was}). {now}, so Mini cannot tell that it comes from the same publisher. Install it only if you know where it came from.",
        installed.name
    );
    let mut detail = json!({ "from": "verified", "keyId": was, "to": to });
    if let Some(k) = new_key {
        detail["newKeyId"] = json!(k);
    }
    Some((detail, line))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_built_in_list_is_keyid_equals_hex_and_one_bad_entry_voids_it() {
        let a = hex::encode(ed25519_dalek::SigningKey::from_bytes(&[1; 32]).verifying_key().to_bytes());
        let b = hex::encode(ed25519_dalek::SigningKey::from_bytes(&[2; 32]).verifying_key().to_bytes());
        assert!(parse_publishers("").is_some_and(|k| k.is_empty()), "a build with no list knows no publisher");
        let two = parse_publishers(&format!("acme={a}, mini-2026={b} ,")).unwrap();
        assert!(two.knows("acme") && two.knows("mini-2026") && !two.knows("other"));
        for bad in [format!("acme={a},mini=zz"), format!("acme:{a}"), format!("acme={a},acme={b}"), format!("acme={a},other={a}"), format!("a b={a}"), format!("acme={}", &a[..60])] {
            assert!(parse_publishers(&bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn only_a_file_gets_a_sentence_about_being_unsigned_and_only_a_file_waits_for_an_unknown_signer() {
        let known = PackageSignature::Publisher { key_id: "acme".into() };
        let of = |signature: &PackageSignature| Judged { signature: signature.clone(), publisher: None };
        for source in ["file", DEV_SOURCE] {
            assert_eq!(describe(&of(&PackageSignature::Unsigned), source)["line"], "Not signed. Mini cannot check who made it.");
            assert!(must_ask(&PackageSignature::UnknownPublisher, source));
            assert!(!must_ask(&PackageSignature::Unsigned, source) && !must_ask(&known, source));
        }
        // The bundled catalog and a Portal were checked against the catalog's checksum: no sentence, and no extra question.
        for source in ["local", "portal:acct_1"] {
            assert_eq!(describe(&of(&PackageSignature::Unsigned), source), json!({ "state": "unsigned" }));
            assert_eq!(describe(&of(&PackageSignature::UnknownPublisher), source)["state"], "unknown");
            assert!(!must_ask(&PackageSignature::UnknownPublisher, source));
        }
        // A verified key says the publisher's name only when it is tied to that publisher.
        let tied = describe(&Judged { signature: known.clone(), publisher: Some("com.acme".into()) }, "portal:acct_1");
        assert_eq!(tied, json!({ "state": "verified", "keyId": "acme", "publisherChecked": true, "publisherId": "com.acme", "line": "Signed with the key this Mini has for the publisher com.acme." }));
        let loose = describe(&of(&known), "file");
        assert_eq!(loose["publisherChecked"], false);
        assert!(loose["line"].as_str().unwrap().contains("did not check the publisher"), "{loose}");
    }

    #[test]
    fn signature_entries_are_counted_from_the_archives_own_records() {
        let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        for name in ["manifest.json", "signature.json", "lib/signature.json", "signature.jsonl"] {
            w.start_file(name, opts).unwrap();
            std::io::Write::write_all(&mut w, b"signature.json PK").unwrap();
        }
        let bytes = w.finish().unwrap().into_inner();
        // Only the entry named exactly `signature.json`, once in each record; the name inside file bytes does not count.
        assert_eq!(signature_entries(&bytes), (1, 1));
        assert_eq!(signature_entries(b"PK"), (0, 0));
        assert_eq!(signature_entries(b""), (0, 0));
    }
}
