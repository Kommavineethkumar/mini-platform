//! `mini app sign <file.minipkg> --key FILE`: put a publisher's signature into a package.
//!
//! The signature is the one `mini-trust` checks (`TrustedRoot::verify_package_content`): a `signature.json` at the package
//! root, a JSON list of `{keyid, sig}` where `sig` is the lowercase hex Ed25519 signature over
//! `"mini.package-content/v1\0"` followed by the package's content digest. The digest is the host's own
//! (`mini_host::apps::release_signature`): it covers every file's name and bytes except `signature.json`, so signing does not
//! change what was signed and packing the same files again keeps the signature valid.
//!
//! The list is written the way `tools/sign-catalog-metadata.mjs` writes one (two-space JSON and a final newline), and the key
//! is the file that tool takes: an Ed25519 private key as PKCS#8 PEM. The key is read, used and dropped; it is never printed.
use anyhow::{anyhow, bail, Context as _, Result};
use base64::Engine as _;
use ed25519_dalek::{Signer as _, SigningKey};
use serde_json::json;
use sha2::{Digest, Sha256};
use lexopt::prelude::*;
use std::io::{Cursor, Write as _};
use std::path::PathBuf;

const SIGNATURE_FILE: &str = "signature.json";
/// `mini_trust::root::package_signature_payload`: the bytes before the content digest.
const PAYLOAD_DOMAIN: &[u8] = b"mini.package-content/v1\0";
/// The PKCS#8 wrapping of an Ed25519 private key (RFC 8410): these bytes, then the 32-byte seed.
const PKCS8_ED25519: [u8; 16] = [0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20];

/// The key in a PEM file as `openssl genpkey -algorithm ed25519` writes it. The error never repeats the file's text.
pub fn signing_key(pem: &str) -> Result<SigningKey> {
    let wrong = || anyhow!("not an Ed25519 private key in PEM form (the file `openssl genpkey -algorithm ed25519` writes)");
    let mut lines = pem.lines().map(str::trim).skip_while(|l| *l != "-----BEGIN PRIVATE KEY-----").skip(1);
    let mut b64 = String::new();
    let mut ended = false;
    for line in &mut lines {
        if line == "-----END PRIVATE KEY-----" {
            ended = true;
            break;
        }
        b64.push_str(line);
    }
    let decoded = base64::engine::general_purpose::STANDARD.decode(&b64);
    wipe(&mut b64.into_bytes());
    let mut der = decoded.map_err(|_| wrong())?;
    let key = (ended && der.len() == PKCS8_ED25519.len() + 32 && der.starts_with(&PKCS8_ED25519)).then(|| {
        let mut seed = [0u8; 32];
        seed.copy_from_slice(&der[PKCS8_ED25519.len()..]);
        let key = SigningKey::from_bytes(&seed);
        wipe(&mut seed);
        key
    });
    wipe(&mut der);
    key.ok_or_else(wrong)
}

/// Best effort: do not leave key material in freed memory.
fn wipe(bytes: &mut [u8]) {
    bytes.fill(0);
    std::hint::black_box(bytes);
}

/// The key id used when none is given: the SHA-256 of the public key, in hex.
pub fn default_key_id(key: &SigningKey) -> String {
    hex::encode(Sha256::digest(key.verifying_key().to_bytes()))
}

/// The rule `mini-trust` applies to a key id.
pub fn valid_key_id(id: &str) -> bool {
    (1..=128).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

/// What a signer signs for a package with this content digest.
pub fn payload(digest: [u8; 32]) -> Vec<u8> {
    [PAYLOAD_DOMAIN, &digest[..]].concat()
}

/// The detached signature list for `document`, byte for byte what `tools/sign-catalog-metadata.mjs` writes for one key.
pub fn signature_list(document: &[u8], key_id: &str, key: &SigningKey) -> Vec<u8> {
    let list = json!([{ "keyid": key_id, "sig": hex::encode(key.sign(document).to_bytes()) }]);
    let mut text = serde_json::to_string_pretty(&list).expect("a list of strings is valid JSON");
    text.push('\n');
    text.into_bytes()
}

pub struct Signed {
    /// The package with its `signature.json`.
    pub bytes: Vec<u8>,
    pub id: String,
    pub version: String,
    pub content_digest: [u8; 32],
}

/// `package` with a `signature.json` by `key`. A signature that is already there is replaced. The package is checked the
/// way an install checks it first, so a broken package is never signed.
pub fn sign_package(package: Vec<u8>, key_id: &str, key: &SigningKey) -> Result<Signed> {
    if !valid_key_id(key_id) {
        bail!("a key id is 1 to 128 letters, digits, `-` or `_`");
    }
    let parsed = mini_host::apps::parse_package(package.clone()).map_err(|e| anyhow!("{}", e.message))?;
    let content = mini_host::apps::release_signature::inspect_package_content(package.clone()).map_err(|e| anyhow!("{}", e.message))?;
    let list = signature_list(&payload(content.digest), key_id, key);

    let mut zip = zip::ZipArchive::new(Cursor::new(&package)).context("cannot read the package")?;
    let mut out = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for i in 0..zip.len() {
        // Copied as stored, so the files keep their bytes, dates and compression.
        let entry = zip.by_index_raw(i)?;
        if entry.name().map_err(|_| anyhow!("the package has an entry with a bad name"))? != SIGNATURE_FILE {
            out.raw_copy_file(entry)?;
        }
    }
    // The same fixed date and mode `mini app pack` gives every file, so signing twice gives the same bytes.
    let time = zip::DateTime::from_date_and_time(2020, 1, 1, 0, 0, 0).map_err(|_| anyhow!("bad timestamp"))?;
    let opts = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .compression_level(Some(9))
        .last_modified_time(time)
        .unix_permissions(0o644);
    out.start_file(SIGNATURE_FILE, opts)?;
    out.write_all(&list)?;
    let bytes = out.finish()?.into_inner();
    // The signed package must still install, and must still have the content that was signed.
    let again = mini_host::apps::release_signature::inspect_package_content(bytes.clone()).map_err(|e| anyhow!("{}", e.message))?;
    if again.digest != content.digest || again.detached.as_deref() != Some(&list[..]) {
        bail!("the signed package does not match the one that was read; nothing was written");
    }
    Ok(Signed { bytes, id: parsed.manifest.id.clone(), version: parsed.manifest.version.clone(), content_digest: content.digest })
}

pub fn read_key(key_path: &std::path::Path) -> Result<SigningKey> {
    // Only the path is ever named in a message: the file's text and the key stay out of every line this prints.
    let mut raw = std::fs::read(key_path).map_err(|e| anyhow!("cannot read the key file {}: {}", key_path.display(), e.kind()))?;
    // A file that is not text is no PEM: the same refusal, with no copy of its bytes made.
    let key = signing_key(std::str::from_utf8(&raw).unwrap_or_default());
    wipe(&mut raw);
    let key = key.with_context(|| format!("{} cannot be used to sign", key_path.display()))?;
    Ok(key)
}

const USAGE: &str = "usage: mini app sign <file.minipkg> --key FILE [--key-id ID] [--out FILE]";

pub fn run(mut p: lexopt::Parser) -> Result<()> {
    let mut file: Option<PathBuf> = None;
    let mut key_path: Option<PathBuf> = None;
    let mut key_id: Option<String> = None;
    let mut out: Option<PathBuf> = None;
    while let Some(arg) = p.next()? {
        match arg {
            Long("key") => key_path = Some(p.value()?.into()),
            Long("key-id") => key_id = Some(p.value()?.string()?),
            Long("out") | Short('o') => out = Some(p.value()?.into()),
            Value(v) if file.is_none() => file = Some(v.into()),
            other => return Err(other.unexpected().into()),
        }
    }
    let file = file.ok_or_else(|| anyhow!("missing <file.minipkg>\n\n{USAGE}"))?;
    let key_path = key_path.ok_or_else(|| anyhow!("missing --key FILE: the Ed25519 private key to sign with, in PEM form\n\n{USAGE}"))?;
    let key = read_key(&key_path)?;
    let key_id = key_id.unwrap_or_else(|| default_key_id(&key));
    let package = std::fs::read(&file).with_context(|| format!("cannot read {}", file.display()))?;
    if out.is_none() && mini_host::apps::release_signature::inspect_package_content(package.clone())
        .is_ok_and(|content| content.detached.is_some()) {
        bail!("This package is already signed. Choose a new --out file.");
    }
    let signed = sign_package(package, &key_id, &key).with_context(|| format!("{} was not signed", file.display()))?;
    let in_place = out.is_none();
    let path = out.unwrap_or(file);
    crate::appdev::write_package(&path, &signed.bytes, in_place)?;
    println!(
        "Signed {} {} with key {key_id}\npublic key {}\ncontent sha256 {}\n-> {}",
        signed.id,
        signed.version,
        hex::encode(key.verifying_key().to_bytes()),
        hex::encode(signed.content_digest),
        path.display()
    );
    println!("note: Mini does not check this signature when a package is installed yet. A verifier needs your public key and key id.");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The PEM of the key whose seed is 32 bytes of 7, and what `tools/sign-catalog-metadata.mjs` (`signMetadata`) wrote for
    /// it, key id `test-key`, over `payload([0xab; 32])`. Made once with that tool; Ed25519 signatures do not vary.
    const PEM: &str = "-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIAcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcH\n-----END PRIVATE KEY-----\n";
    const FROM_THE_JS_TOOL: &str = "[\n  {\n    \"keyid\": \"test-key\",\n    \"sig\": \"295fde9572dc713de73aa047eaf58cb14feff7a4b1e10941321aaf768c014c244f92c259ac62eacbad5e40300143f2f90bb0fdbe0e2ce6fc9c40f4312537940b\"\n  }\n]\n";

    #[test]
    fn the_signature_list_is_byte_for_byte_what_the_js_signing_tool_writes() {
        let key = signing_key(PEM).unwrap();
        assert_eq!(hex::encode(key.verifying_key().to_bytes()), "ea4a6c63e29c520abef5507b132ec5f9954776aebebe7b92421eea691446d22c");
        assert_eq!(String::from_utf8(signature_list(&payload([0xab; 32]), "test-key", &key)).unwrap(), FROM_THE_JS_TOOL);
    }

    #[test]
    fn a_key_file_that_is_not_an_ed25519_pem_is_refused_without_repeating_it() {
        let rsa_like = "-----BEGIN PRIVATE KEY-----\nc2VjcmV0LXNlY3JldC1zZWNyZXQ=\n-----END PRIVATE KEY-----\n";
        for bad in ["", "hello", rsa_like, &PEM.replace("-----END PRIVATE KEY-----", ""), &PEM.replace("PRIVATE", "PUBLIC")] {
            let e = signing_key(bad).unwrap_err().to_string();
            assert!(e.contains("not an Ed25519 private key"), "{e}");
            assert!(!e.contains("c2VjcmV0") && !e.contains("MC4CAQ"), "the error repeats the key file: {e}");
        }
        // Windows line ends and a text header before the key are fine.
        assert!(signing_key(&format!("my key\r\n{}", PEM.replace('\n', "\r\n"))).is_ok());
    }

    #[test]
    fn key_ids_follow_the_verifiers_rule() {
        let key = signing_key(PEM).unwrap();
        assert!(valid_key_id(&default_key_id(&key)) && default_key_id(&key).len() == 64);
        assert!(valid_key_id("acme-2026_a") && !valid_key_id("") && !valid_key_id("a b") && !valid_key_id(&"k".repeat(129)));
    }
}
