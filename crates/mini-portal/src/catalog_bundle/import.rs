//! Importing a signed catalog bundle into this Portal's catalog (docs/design/app-distribution.md § 3.7 "Air-gapped
//! bundle"). The decision is `verify_bundle` and nothing here can overrule it: a bundle that does not verify changes
//! no catalog row, no stored state and no blob. Only the operator's last result is written, so the Catalog screen can
//! say why an app is unavailable.
//!
//! Layout of a bundle folder, as exported on the connected machine:
//!
//! ```text
//! bundle.json          the signed manifest, exactly the signed bytes
//! bundle.json.sig      the detached Ed25519 signature, 64 raw bytes
//! packages/<sha256>.minipkg
//! ```
//!
//! Nothing here opens a network connection: the folder is read from disk and the packages go through the same
//! `publish_bytes` path as an upload, so scan, namespace and listing rules still apply.

use super::*;
use crate::http::{publish_bytes, PortalState};
use crate::model::{Availability, User};
use crate::scan;
use crate::service::packages::PublishIn;
use mini_contract::{now_ms, MiniError, MiniResult, ScopeKind};
use std::path::Path;

/// `portal_settings` key holding what the portal has already imported (rollback and immutability floors).
pub const STATE_KEY: &str = "catalog_bundle.state";
/// `portal_settings` key holding the operator-visible result of the last import attempt, accepted or not.
pub const RESULT_KEY: &str = "catalog_bundle.last_result";

/// `portal_settings` key holding where one package version came from.
pub fn origin_key(app_id: &str, version: &str) -> String {
    format!("catalog_bundle.origin.{app_id}@{version}")
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredState {
    highest: Option<u64>,
    last_verified_at: Option<i64>,
    known: Vec<KnownVersion>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct KnownVersion {
    app_id: String,
    version: String,
    sha256: String,
}

impl StoredState {
    fn into_import_state(self) -> ImportState {
        ImportState {
            highest_imported: self.highest,
            last_verified_at: self.last_verified_at,
            known: self.known.into_iter().map(|k| ((k.app_id, k.version), k.sha256)).collect(),
        }
    }

    fn from_import_state(s: &ImportState) -> Self {
        StoredState {
            highest: s.highest_imported,
            last_verified_at: s.last_verified_at,
            known: s
                .known
                .iter()
                .map(|((app_id, version), sha256)| KnownVersion { app_id: app_id.clone(), version: version.clone(), sha256: sha256.clone() })
                .collect(),
        }
    }
}

fn json_err(e: serde_json::Error) -> MiniError {
    MiniError::internal(e.to_string())
}

/// What the portal has already imported. Missing or unreadable state is treated as "nothing imported yet" only when it
/// is missing; an unreadable row is an error, because guessing here would weaken the rollback rule.
pub fn load_state(tx: &mut dyn crate::store::Tx) -> MiniResult<ImportState> {
    match tx.portal_setting(STATE_KEY)? {
        None => Ok(ImportState::default()),
        Some(raw) => Ok(serde_json::from_str::<StoredState>(&raw).map_err(json_err)?.into_import_state()),
    }
}

/// The operator-visible result of the last import attempt, if any.
pub fn last_result(tx: &mut dyn crate::store::Tx) -> MiniResult<Option<ImportResult>> {
    match tx.portal_setting(RESULT_KEY)? {
        None => Ok(None),
        Some(raw) => Ok(Some(serde_json::from_str(&raw).map_err(json_err)?)),
    }
}

/// Where a package version came from, when it came from a bundle.
pub fn origin_of(tx: &mut dyn crate::store::Tx, app_id: &str, version: &str) -> MiniResult<Option<PackageOrigin>> {
    match tx.portal_setting(&origin_key(app_id, version))? {
        None => Ok(None),
        Some(raw) => Ok(Some(serde_json::from_str(&raw).map_err(json_err)?)),
    }
}

/// What the Catalog screen shows: where each imported version came from (everyone signed in may see this, it is the
/// answer to "where did this app come from"), and the last import attempt with its reason (operator only).
pub fn status(tx: &mut dyn crate::store::Tx, user: &User) -> MiniResult<serde_json::Value> {
    let state = load_state(tx)?;
    let mut origins = serde_json::Map::new();
    for (app_id, version) in state.known.keys() {
        if let Some(o) = origin_of(tx, app_id, version)? {
            origins.insert(format!("{app_id}@{version}"), serde_json::to_value(o).map_err(json_err)?);
        }
    }
    let last = if user.is_operator { last_result(tx)? } else { None };
    Ok(serde_json::json!({"origins": origins, "lastImport": last, "highestBundleVersion": state.highest_imported}))
}

struct Loaded {
    manifest: Vec<u8>,
    signature: Vec<u8>,
    packages: BTreeMap<String, Vec<u8>>,
}

fn load_dir(dir: &Path) -> MiniResult<Loaded> {
    let read = |p: std::path::PathBuf| std::fs::read(&p).map_err(|e| MiniError::invalid(format!("cannot read {}: {e}", p.display())));
    let manifest = read(dir.join("bundle.json"))?;
    // A missing signature file is a broken signature, not a crash: the verifier gives the operator the reason.
    let signature = std::fs::read(dir.join("bundle.json.sig")).unwrap_or_default();
    let mut packages = BTreeMap::new();
    if let Ok(entries) = std::fs::read_dir(dir.join("packages")) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().is_some_and(|e| e == "minipkg") {
                if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                    packages.insert(stem.to_ascii_lowercase(), read(path.clone())?);
                }
            }
        }
    }
    Ok(Loaded { manifest, signature, packages })
}

async fn record_result(s: &PortalState, result: &ImportResult) -> MiniResult<()> {
    let raw = serde_json::to_string(result).map_err(json_err)?;
    s.store.write(move |tx| tx.put_portal_setting(RESULT_KEY, &raw)).await
}

/// Verify the bundle in `dir` and, only when it verifies, write its packages into the Public catalog.
///
/// `operator` must be the portal operator (Public listings and the reserved `dev.mini.*` namespace are theirs).
/// `now` is the portal's clock in unix ms. Every refusal is returned as an `ImportResult`, recorded for the operator,
/// and leaves the catalog untouched. An `Err` is an operator-side problem (no folder, no permission, storage).
pub async fn import_bundle(s: &PortalState, operator: &User, dir: &Path, key: &VerifyingKey, host: &Version, now: i64) -> MiniResult<ImportResult> {
    if !operator.is_operator {
        return Err(MiniError::forbidden("Only the portal operator can import a catalog bundle."));
    }
    let loaded = load_dir(dir)?;
    let state = s.store.read(|tx| load_state(tx)).await?;
    let result = verify_bundle(
        &BundleInput { manifest: &loaded.manifest, signature: &loaded.signature, packages: &loaded.packages },
        &Trust { key, host_version: host, now, state: state.clone() },
    );
    if !result.accepted() {
        record_result(s, &result).await?;
        return Ok(result);
    }
    let manifest: BundleManifest = serde_json::from_slice(&loaded.manifest).map_err(json_err)?;

    // Same-as-the-index rule (§ 3.5 step 7): the package must say what the signed manifest says it is. Everything is
    // checked before the first write so a mismatch cannot leave half a bundle in the catalog.
    for p in &manifest.packages {
        let bytes = &loaded.packages[&p.sha256];
        let scanned = scan::scan(bytes);
        let reason = match (&scanned.manifest, scanned.ok()) {
            (_, false) => Some(format!("{}@{} did not pass the package scan", p.app_id, p.version)),
            (Some(m), true) if m.id == p.app_id && m.version == p.version => None,
            _ => Some(format!("catalog_mismatch: the package named {}@{} says it is something else", p.app_id, p.version)),
        };
        if let Some(reason) = reason {
            let refused = ImportResult { outcome: Outcome::PackageDigestMismatch, reason, ..result.clone() };
            record_result(s, &refused).await?;
            return Ok(refused);
        }
    }

    let mut next = state;
    for p in &manifest.packages {
        let (id, version) = (p.app_id.clone(), p.version.clone());
        let already = s.store.read(move |tx| Ok(tx.version(&id, &version)?.map(|v| v.sha256))).await?;
        if already.as_deref() != Some(p.sha256.as_str()) {
            let input = PublishIn { scope_kind: ScopeKind::Public, scope_id: None, availability: Availability::Available };
            publish_bytes(s, operator, loaded.packages[&p.sha256].clone(), input).await?;
        }
        let raw = serde_json::to_string(&result.origin).map_err(json_err)?;
        let key = origin_key(&p.app_id, &p.version);
        s.store.write(move |tx| tx.put_portal_setting(&key, &raw)).await?;
        next.known.insert((p.app_id.clone(), p.version.clone()), p.sha256.clone());
    }
    next.highest_imported = Some(manifest.bundle_version);
    next.last_verified_at = Some(result.checked_at);
    let raw = serde_json::to_string(&StoredState::from_import_state(&next)).map_err(json_err)?;
    s.store.write(move |tx| tx.put_portal_setting(STATE_KEY, &raw)).await?;

    let done = ImportResult { reason: format!("imported {} package(s) from {}", manifest.packages.len(), manifest.source), ..result };
    record_result(s, &done).await?;
    Ok(done)
}

/// `mini portal import-bundle <dir> --trusted-key HEX --operator EMAIL`: opens the data directory locally, so it works
/// with the portal stopped or running, and never touches the network. Returns what the operator should see.
pub fn import_bundle_dir(data_dir: &Path, bundle_dir: &Path, trusted_key_hex: &str, operator_email: &str) -> anyhow::Result<ImportResult> {
    if !data_dir.join("portal.db").exists() {
        anyhow::bail!("no portal data found in {}; start the portal once first, or pass --data", data_dir.display());
    }
    let raw: [u8; 32] = hex::decode(trusted_key_hex.trim())?
        .try_into()
        .map_err(|_| anyhow::anyhow!("--trusted-key must be a 32-byte Ed25519 public key in hex"))?;
    let key = VerifyingKey::from_bytes(&raw)?;
    let host = Version::parse(env!("CARGO_PKG_VERSION"))?;
    let state = crate::open_state(data_dir, None, None)?;
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
    rt.block_on(async {
        let email = operator_email.to_string();
        let user = state
            .store
            .read(move |tx| Ok(tx.user_by_email(&email)?.map(|(u, _)| u)))
            .await
            .map_err(|e| anyhow::anyhow!(e.message))?
            .ok_or_else(|| anyhow::anyhow!("no account for {operator_email}"))?;
        import_bundle(&state, &user, bundle_dir, &key, &host, now_ms()).await.map_err(|e| anyhow::anyhow!(e.message))
    })
}
