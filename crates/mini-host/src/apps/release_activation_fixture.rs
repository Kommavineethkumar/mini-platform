//! In-process rehearsal of a signed Browser update; absent from every normal host build.
use std::io::{Cursor, Read, Write};

use ed25519_dalek::{Signer, SigningKey};
use mini_contract::{ScopeKind, MANIFEST_SCHEMA};
use mini_trust::{
    artifact::{ArtifactError, ReleaseRequest},
    catalog::SignedFile,
    root::{package_signature_payload, TrustedRoot},
};
use semver::Version;
use sha2::{Digest, Sha256};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

use super::{
    release_review::{CatalogJournal, ReviewError, ReviewFiles, ReviewedRelease},
    release_signature::inspect_package_content,
    *,
};

pub(super) const SOURCE: &str = "signed-release-rehearsal";
const NOW: &str = "2026-12-04T00:00:00Z";
const EXPIRES: &str = "2026-12-05T00:00:00Z";

struct Activation<'a> {
    state: &'a HostState,
    journal: &'a CatalogJournal<'a>,
    root: &'a TrustedRoot,
    request: &'a ReleaseRequest<'a>,
    scope: Scope,
}

/// A private rehearsal review. Dropping it (closing without deciding) has no installation effect.
struct PermissionReview<'a> {
    previous: &'a InstalledApp,
    staged: ReviewedRelease,
    added: Vec<Value>,
}

enum PermissionChoice {
    Decline,
    Accept,
}

impl Activation<'_> {
    fn confirm(
        &self,
        previous: &InstalledApp,
        staged: &ReviewedRelease,
        files: ReviewFiles<'_>,
        now: OffsetDateTime,
    ) -> Result<InstalledApp, ReviewError> {
        self.activate(previous, staged, files, now, &[])
    }

    fn review_permissions<'a>(
        &self,
        previous: &'a InstalledApp,
        files: ReviewFiles<'_>,
        now: OffsetDateTime,
    ) -> Result<PermissionReview<'a>, ReviewError> {
        let staged = self.journal.review(self.root, files, self.request, now, 0)?;
        let manifest = serde_json::to_value(staged.manifest())
            .map_err(|_| MiniError::internal("Cannot compute the manifest review."))?;
        let added = crate::updates::added_for(previous, &manifest);
        Ok(PermissionReview { previous, staged, added })
    }

    fn decide_permissions(
        &self,
        review: PermissionReview<'_>,
        choice: PermissionChoice,
        files: ReviewFiles<'_>,
        now: OffsetDateTime,
    ) -> Result<Option<InstalledApp>, ReviewError> {
        if matches!(choice, PermissionChoice::Decline) {
            return Ok(None);
        }
        self.activate(review.previous, &review.staged, files, now, &review.added).map(Some)
    }

    fn activate(
        &self,
        previous: &InstalledApp,
        staged: &ReviewedRelease,
        files: ReviewFiles<'_>,
        now: OffsetDateTime,
        approved_permissions: &[Value],
    ) -> Result<InstalledApp, ReviewError> {
        // A review receipt is not an install token. Reverify using the current authenticated catalog.
        let bytes = files.package;
        let current = self
            .journal
            .review(self.root, files, self.request, now, 0)?;
        if current.sha256() != staged.sha256() || current.manifest() != staged.manifest() {
            return Err(ReviewError::Artifact(ArtifactError::ManifestMismatch));
        }
        let parsed = parse_package(bytes.to_vec())?;
        check_host_range(&parsed.manifest, env!("CARGO_PKG_VERSION"))?;
        if parsed.manifest.publisher.id != previous.manifest.publisher.id
            || parsed.manifest.effective_kind() != previous.manifest.effective_kind()
            || !semver_gt(&parsed.manifest.version, &previous.version)
        {
            return Err(MiniError::invalid(
                "The rehearsal update must be a newer version of the same app and publisher.",
            )
            .into());
        }
        let manifest_json = serde_json::to_value(&parsed.manifest)
            .map_err(|_| MiniError::internal("Cannot compute the manifest review."))?;
        let ids = approved_permissions.iter().map(|permission| permission["id"].as_str().map(str::to_owned)
            .ok_or_else(|| MiniError::invalid("The permission review is incomplete."))).collect::<MiniResult<Vec<_>>>()?;
        let accepted = if ids.is_empty() { Accepted::Keep } else { Accepted::KeepAndAllowReviewed(&ids) };
        let info = crate::updates::UpdateInfo {
            from: previous.version.clone(),
            added: approved_permissions.to_vec(),
            via: "click".into(),
        };
        // Only this private fixture path can set the distinct source marker. Raw source admission
        // (including Portal requests) remains unchanged. Recheck the installed baseline under the app lock.
        Ok(finish_authorized_install(
            self.state,
            parsed,
            InstallTarget {
                scope: self.scope.clone(),
                source: SOURCE,
                required: previous.required,
                accepted,
                update: Some(info),
            },
            |active| {
                let active = active.ok_or_else(|| {
                    MiniError::not_found("The bundled baseline is not installed.")
                })?;
                if active.source != "local"
                    || active.id != previous.id
                    || active.scope != previous.scope
                    || active.sha256 != previous.sha256
                    || active.version != previous.version
                    || active.installed_at != previous.installed_at
                {
                    return Err(MiniError::invalid(
                        "The installed baseline changed after review.",
                    ));
                }
                if crate::updates::added_for(active, &manifest_json) != approved_permissions {
                    return Err(MiniError::invalid(
                        "A permission-changing release needs a separate review.",
                    ));
                }
                Ok(())
            },
        )?)
    }
}

fn signature(document: &[u8], ids: &[u8]) -> Vec<u8> {
    let rows: Vec<Value> = ids.iter().map(|&id| {
        let key = SigningKey::from_bytes(&[id; 32]);
        json!({"keyid":format!("fixture-{id}"),"sig":hex::encode(key.sign(document).to_bytes())})
    }).collect();
    serde_json::to_vec(&rows).unwrap()
}

fn pinned_root(now: OffsetDateTime) -> TrustedRoot {
    let keys: serde_json::Map<_, _> = (1..=5)
        .map(|n| {
            let key = SigningKey::from_bytes(&[n; 32]);
            (
                format!("fixture-{n}"),
                json!({"keytype":"ed25519","keyval":hex::encode(key.verifying_key().to_bytes())}),
            )
        })
        .collect();
    let bytes = serde_json::to_vec(&json!({
        "schema":"mini.root/1","version":1,"expires":EXPIRES,"keys":keys,
        "roles":{"root":{"threshold":2,"keyids":["fixture-1","fixture-2","fixture-3"]},
                 "catalog":{"threshold":1,"keyids":["fixture-4"]},"timestamp":{"threshold":1,"keyids":["fixture-5"]}}
    })).unwrap();
    TrustedRoot::bootstrap(
        SignedFile {
            bytes: &bytes,
            signatures: &signature(&bytes, &[1, 2]),
        },
        Sha256::digest(&bytes).into(),
        now,
    )
    .unwrap()
}

fn repack(bytes: &[u8], version: &str, embedded: Option<&[u8]>) -> Vec<u8> {
    repack_with_capability(bytes, version, embedded, None)
}

fn repack_with_capability(bytes: &[u8], version: &str, embedded: Option<&[u8]>, extra: Option<(&str, &str)>) -> Vec<u8> {
    let mut source = ZipArchive::new(Cursor::new(bytes)).unwrap();
    let mut out = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for i in 0..source.len() {
        let mut file = source.by_index(i).unwrap();
        let name = file.name().unwrap().into_owned();
        if file.is_dir() || name == "signature.json" {
            continue;
        }
        let mut contents = Vec::new();
        file.read_to_end(&mut contents).unwrap();
        // Embedding a test signature must preserve every original file byte, including
        // whitespace and key order in a separately built candidate's manifest.
        if name == "manifest.json" && embedded.is_none() {
            let mut data: Value = serde_json::from_slice(&contents).unwrap();
            assert_eq!(data["schema"], MANIFEST_SCHEMA);
            data["version"] = json!(version);
            if let Some((id, reason)) = extra {
                let capabilities = data["capabilities"].as_array_mut().unwrap();
                assert!(!capabilities.iter().any(|cap| cap["id"] == id));
                capabilities.push(json!({"id": id, "reason": reason}));
            }
            contents = serde_json::to_vec(&data).unwrap();
        }
        out.start_file(name, options).unwrap();
        out.write_all(&contents).unwrap();
    }
    if let Some(embedded) = embedded {
        out.start_file("signature.json", options).unwrap();
        out.write_all(embedded).unwrap();
    }
    out.finish().unwrap().into_inner()
}

struct CatalogFiles {
    ts: Vec<u8>,
    index: Vec<u8>,
    ts_sig: Vec<u8>,
    idx_sig: Vec<u8>,
}

impl CatalogFiles {
    fn new(package: &[u8], version: u64, status: &str) -> Self {
        let m = parse_package(package.to_vec()).unwrap().manifest;
        let hash = hex::encode(Sha256::digest(package));
        let index = serde_json::to_vec(&json!({
            "schema":"mini.catalog/1","version":version,"generated":NOW,"expires":EXPIRES,
            "apps":{(&m.id):{"publisher":m.publisher.id,"kind":m.effective_kind().as_str(),"minSafe":m.version,
                "versions":[{"version":m.version,"status":status,"channel":"stable","rollout":1,
                  "sha256":hash,"size":package.len(),"url":format!("apps/{}/{}/{hash}.minipkg",m.id,m.version),
                  "minHost":m.min_host,"maxHost":m.max_host,"hostApi":">=1.4.0 <2.0.0","permissions":m.capabilities}]}}
        })).unwrap();
        let ts = serde_json::to_vec(&json!({
            "schema":"mini.timestamp/1","version":version,"expires":EXPIRES,
            "index":{"version":version,"size":index.len(),"sha256":hex::encode(Sha256::digest(&index)),"url":format!("index.{version}.json")}
        })).unwrap();
        let ts_sig = signature(&ts, &[5]);
        let idx_sig = signature(&index, &[4]);
        Self {
            ts,
            index,
            ts_sig,
            idx_sig,
        }
    }

    fn with_package<'a>(&'a self, package: &'a [u8]) -> ReviewFiles<'a> {
        ReviewFiles {
            package,
            timestamp: SignedFile {
                bytes: &self.ts,
                signatures: &self.ts_sig,
            },
            catalog: SignedFile {
                bytes: &self.index,
                signatures: &self.idx_sig,
            },
        }
    }
}

#[tokio::test]
#[ignore = "set MINI_TEST_BROWSER_PACKAGE to the built unsigned Browser .minipkg"]
async fn signed_browser_fixture_activates_and_rolls_back_without_losing_tab_data() {
    rehearse_browser_rollback(false).await;
}

#[tokio::test]
#[ignore = "set MINI_TEST_BROWSER_PACKAGE to the built unsigned Browser .minipkg"]
async fn signed_browser_fixture_rolls_back_only_for_current_install_startup_failure() {
    rehearse_browser_rollback(true).await;
}

#[tokio::test]
#[ignore = "set MINI_TEST_BROWSER_PACKAGE to the built unsigned Browser .minipkg"]
async fn signed_browser_fixture_requires_a_fresh_review_of_the_exact_new_permission() {
    let base = std::fs::read(std::env::var_os("MINI_TEST_BROWSER_PACKAGE").unwrap()).unwrap();
    let mut version = Version::parse(&parse_package(base.clone()).unwrap().manifest.version).unwrap();
    version.patch += 1;
    let capability = "speech";
    let reason = "Read a selected rehearsal note aloud when asked.";
    let unsigned = repack_with_capability(&base, &version.to_string(), None, Some((capability, reason)));
    let digest = inspect_package_content(unsigned.clone()).unwrap().digest;
    let package = repack(&unsigned, &version.to_string(), Some(&signature(&package_signature_payload(digest), &[4])));
    let profile = tempfile::tempdir().unwrap();
    let state = crate::HostBuilder::new(profile.path()).detect_agents(false).memory_keystore().ui_dir(None).build().unwrap().state;
    let scope = Scope { kind: ScopeKind::User, id: None };
    let original = match begin_install(&state, base, scope.clone(), "local", false, false).unwrap() {
        InstallOutcome::Review(review) => confirm_install(&state, review["id"].as_str().unwrap(), &["actions.invoke".into()]).unwrap(),
        _ => panic!("the bundled Browser must expose its existing permission review"),
    };
    assert_eq!(original.id, "dev.mini.browser");
    let context = state.current_context().unwrap();
    let namespace = format!("app:{}:{}", original.id, context.workspace);
    let draft = json!({"selection": "Saved synthetic research draft", "revision": 1});
    let draft_key = format!("browser.packet.draft.v1.{}", "a".repeat(64));
    state.store.kv_set(&namespace, &draft_key, &draft).unwrap();
    let grant_decisions = || {
        state.store.grant_list(Some(&original.id)).unwrap().into_iter().filter(|g| g.scope == scope)
            .map(|g| (g.capability, (g.decision, g.constraints, g.granted_by, g.expires_at)))
            .collect::<std::collections::BTreeMap<_, _>>()
    };
    let grants_before = grant_decisions();
    assert_eq!(grants_before["actions.invoke"].0, RuleDecision::Allow);
    assert_eq!(grants_before["vault"].0, RuleDecision::Deny);
    let unchanged = || {
        let installed = state.store.app_get(&original.id, &scope).unwrap().unwrap();
        assert_eq!((installed.version, installed.sha256, installed.installed_at), (original.version.clone(), original.sha256.clone(), original.installed_at));
        assert_eq!(state.store.kv_get(&namespace, &draft_key).unwrap(), Some(draft.clone()));
        assert_eq!(grant_decisions(), grants_before);
    };
    let now = OffsetDateTime::parse(NOW, &Rfc3339).unwrap();
    let root = pinned_root(now);
    let journal = CatalogJournal::new(&state.store, "browser-permission-disposable").unwrap();
    let request = ReleaseRequest {
        app_id: &original.id, version: version.clone(), installed: Some(Version::parse(&original.version).unwrap()),
        host: Version::parse(env!("CARGO_PKG_VERSION")).unwrap(),
        host_api: Version::new(1, 5, 0), channel: "stable", bucket: 0,
    };
    let activation = Activation { state: &state, journal: &journal, root: &root, request: &request, scope: scope.clone() };
    let good = CatalogFiles::new(&package, 1, "ok");
    let files = || good.with_package(&package);
    let preview = || {
        let review = activation.review_permissions(&original, files(), now).unwrap();
        assert_eq!(review.added.len(), 1);
        assert_eq!(review.added[0]["id"], capability);
        assert_eq!(review.added[0]["reason"], reason);
        assert_eq!(review.added[0]["change"], "new");
        review
    };

    let dismissed = preview();
    assert!(activation.confirm(&original, &dismissed.staged, files(), now).is_err(), "the ordinary signed update must not accept an unreviewed new permission");
    drop(dismissed);
    unchanged();
    assert!(activation.decide_permissions(preview(), PermissionChoice::Decline, files(), now).unwrap().is_none());
    unchanged();

    let stale = preview();
    let blocked = CatalogFiles::new(&package, 2, "blocked");
    assert!(matches!(
        activation.decide_permissions(stale, PermissionChoice::Accept, blocked.with_package(&package), now),
        Err(ReviewError::Artifact(ArtifactError::Ineligible))
    ));
    unchanged();

    let reopened = CatalogFiles::new(&package, 3, "ok");
    let current = activation.review_permissions(&original, reopened.with_package(&package), now).unwrap();
    assert_eq!(current.added[0]["id"], capability);
    let expected_digest = current.staged.sha256().to_owned();
    let installed = activation.decide_permissions(current, PermissionChoice::Accept, reopened.with_package(&package), now).unwrap().unwrap();
    assert_eq!(installed.version, version.to_string());
    assert_eq!(installed.sha256, expected_digest);
    let mut after = grant_decisions();
    assert_eq!(after.remove(capability).unwrap().0, RuleDecision::Allow);
    assert_eq!(after, grants_before, "the new decision must not rewrite existing grant decisions");
    assert_eq!(state.store.kv_get(&namespace, &draft_key).unwrap(), Some(draft.clone()));

    let restored = crate::updates::rollback(&state, &original.id, &scope, "disposable permission rehearsal").unwrap();
    assert_eq!((restored.version, restored.sha256), (original.version.clone(), original.sha256.clone()));
    assert_eq!(grant_decisions(), grants_before, "the permission added by the newer release must not survive a rollback");
    assert_eq!(state.store.kv_get(&namespace, &draft_key).unwrap(), Some(draft));
}

/// Exercise the original neighboring view's guarded storage authority without mounting a native window.
async fn neighbor_kv(
    state: &crate::state::S,
    view: &crate::caps::ViewAuthority,
    op: &str,
    value: Option<&Value>,
) -> Value {
    let app_id = "dev.mini.canvas".to_owned();
    let mut args = json!({ "key": "release-fixture.canvas", "expectedWorkspace": view.context.workspace });
    if let Some(value) = value {
        args["value"] = value.clone();
    }
    let output = crate::caps::call_in(
        state, mini_contract::Actor::App { app_id: app_id.clone() }, app_id, None,
        "storage.kv", op, args, None, Some(view),
    ).await.expect("the original neighboring view must still work");
    let mini_contract::CapOutput::Json(result) = output else { panic!("expected a JSON storage response") };
    result
}

async fn rehearse_browser_rollback(startup_failure: bool) {
    let base = std::fs::read(std::env::var_os("MINI_TEST_BROWSER_PACKAGE").unwrap()).unwrap();
    let start = parse_package(base.clone()).unwrap();
    assert_eq!(start.manifest.id, "dev.mini.browser");
    let original_version = Version::parse(&start.manifest.version).unwrap();
    let unsigned = if let Some(path) = std::env::var_os("MINI_TEST_BROWSER_CANDIDATE") {
        let host = std::env::var("MINI_TEST_BROWSER_HOST_VERSION").unwrap();
        assert_eq!(host, env!("CARGO_PKG_VERSION"), "use a fixture built for the running host version");
        let bytes = std::fs::read(path).unwrap();
        let candidate = parse_package(bytes.clone()).unwrap();
        assert_eq!(candidate.manifest.id, start.manifest.id);
        assert_eq!(candidate.manifest.publisher.id, start.manifest.publisher.id);
        check_host_range(&candidate.manifest, &host).unwrap();
        bytes
    } else {
        let mut synthetic = original_version.clone();
        synthetic.patch += 1;
        repack(&base, &synthetic.to_string(), None)
    };
    let next_version = Version::parse(&parse_package(unsigned.clone()).unwrap().manifest.version).unwrap();
    assert!(next_version > original_version);
    let content = inspect_package_content(unsigned.clone()).unwrap();
    assert!(content.detached.is_none(), "supply an unsigned Browser package for the test-only signature");
    let digest = content.digest;
    let update = repack(
        &unsigned,
        &next_version.to_string(),
        Some(&signature(&package_signature_payload(digest), &[4])),
    );
    assert_eq!(inspect_package_content(update.clone()).unwrap().digest, digest);

    let profile = tempfile::tempdir().unwrap();
    // Explicit opt-in: allow the sibling JS harness's own disposable, already-stopped author host.
    // Never open arbitrary input paths or a user's normal profile for a signed rehearsal.
    let connected_profile = std::env::var_os("MINI_TEST_BROWSER_CONNECTED_PROFILE").map(|path| {
        let scratch = std::env::temp_dir().canonicalize().unwrap();
        assert!(scratch.file_name().unwrap().to_string_lossy().starts_with("mini-packet-e2e-"));
        let supplied = std::path::PathBuf::from(path);
        let expected = scratch.join("host-alice/profile");
        let canonical = supplied.canonicalize().unwrap();
        assert_eq!(canonical, expected);
        let marker = std::env::var("MINI_TEST_BROWSER_PROFILE_MARKER").unwrap();
        assert_eq!(marker.len(), 48);
        assert!(marker.bytes().all(|byte| byte.is_ascii_hexdigit()));
        assert_eq!(std::fs::read_to_string(scratch.join("release-rehearsal.marker")).unwrap(), marker);
        assert!(std::env::var_os("MINI_TEST_BROWSER_DRAFT_INPUT").is_some());
        canonical
    });
    let builder = crate::HostBuilder::new(connected_profile.as_deref().unwrap_or_else(|| profile.path()))
        .detect_agents(false)
        .ui_dir(None)
        .capability(std::sync::Arc::new(mini_caps::kv::KvCap));
    let builder = if connected_profile.is_some() {
        assert_eq!(std::env::var("MINI_KEYSTORE").as_deref(), Ok("keyfile"));
        builder
    } else {
        builder.memory_keystore()
    };
    let state = builder.build().unwrap().state;
    let scope = Scope {
        kind: ScopeKind::User,
        id: None,
    };
    let original = if connected_profile.is_some() {
        let installed = state.store.app_get(&start.manifest.id, &scope).unwrap().unwrap();
        assert_eq!(installed.source, "local");
        assert_eq!(installed.version, start.manifest.version);
        assert_eq!(installed.sha256, hex::encode(Sha256::digest(&base)));
        installed
    } else {
        match begin_install(&state, base, scope.clone(), "local", false, false).unwrap() {
            InstallOutcome::Installed(app) => *app,
            InstallOutcome::Review(review) => {
                confirm_install(&state, review["id"].as_str().unwrap(), &[]).unwrap()
            }
        }
    };
    let ctx = state.current_context().unwrap();
    let neighbor = std::env::var_os("MINI_TEST_BROWSER_NEIGHBOR_PACKAGE").map(|path| {
        assert!(connected_profile.is_none(), "the neighbor rehearsal uses only a fresh isolated profile");
        let bytes = std::fs::read(path).unwrap();
        assert_eq!(parse_package(bytes.clone()).unwrap().manifest.id, "dev.mini.canvas");
        let digest = hex::encode(Sha256::digest(&bytes));
        let app = match begin_install(&state, bytes, scope.clone(), "local", false, false).unwrap() {
            InstallOutcome::Installed(app) => *app,
            InstallOutcome::Review(review) => {
                confirm_install(&state, review["id"].as_str().unwrap(), &["storage.kv".into()]).unwrap()
            }
        };
        assert_eq!(app.sha256, digest);
        crate::caps::ViewAuthority { context: ctx.clone(), scope: app.scope, sha256: app.sha256, installed_at: app.installed_at }
    });
    let before_neighbor = json!({ "title": "Local Canvas fixture", "revision": 1 });
    let after_neighbor = json!({ "title": "Canvas still accepting edits", "revision": 2 });
    if let Some(view) = &neighbor {
        assert_eq!(neighbor_kv(&state, view, "setGuarded", Some(&before_neighbor)).await, json!({ "ok": true }));
    }
    let namespace = format!("app:{}:{}", original.id, ctx.workspace);
    // The opt-in JS harness prepares real P111 records. Without an adopted profile, use a
    // synthetic project workspace separate from the local tab rehearsal.
    let private_draft = std::env::var_os("MINI_TEST_BROWSER_DRAFT_INPUT").map(|input| {
        let fixture: Value = serde_json::from_slice(&std::fs::read(input).unwrap()).unwrap();
        let workspace = fixture["workspace"].as_str().unwrap();
        if connected_profile.is_some() {
            assert_eq!(workspace, ctx.workspace);
            assert_eq!(fixture["initial"]["scope"]["account"].as_str(), ctx.account.as_deref());
        } else {
            assert_eq!(workspace, "fixture-account/fixture-workspace");
        }
        let key = fixture["key"].as_str().unwrap();
        assert!(key.starts_with("browser.packet.draft.v1.") && key.len() == "browser.packet.draft.v1.".len() + 64);
        assert_eq!(fixture["initial"]["scope"]["workspace"], workspace);
        assert_eq!(fixture["updated"]["scope"], fixture["initial"]["scope"]);
        let namespace = format!("app:{}:{}", original.id, workspace);
        if connected_profile.is_some() {
            assert_eq!(state.store.kv_get(&namespace, key).unwrap().as_ref(), Some(&fixture["initial"]));
        } else {
            state.store.kv_set(&namespace, key, &fixture["initial"]).unwrap();
        }
        let key = key.to_owned();
        (namespace, key, fixture)
    });
    let mut tabs = json!({"tabs":[{"id":"release-before","url":"https://fixture.invalid/before","title":"Before","pinned":true,"private":false,"agent":false,"lastActive":1}],"groups":[],"activeId":"release-before","rev":1});
    state
        .store
        .kv_set(&namespace, "browser.tabs", &tabs)
        .unwrap();

    let now = OffsetDateTime::parse(NOW, &Rfc3339).unwrap();
    let root = pinned_root(now);
    let journal = CatalogJournal::new(&state.store, "browser-disposable").unwrap();
    let request = ReleaseRequest {
        app_id: &original.id,
        version: next_version.clone(),
        installed: Some(Version::parse(&original.version).unwrap()),
        host: Version::parse(env!("CARGO_PKG_VERSION")).unwrap(),
        host_api: Version::new(1, 5, 0),
        channel: "stable",
        bucket: 0,
    };
    let activation = Activation {
        state: &state,
        journal: &journal,
        root: &root,
        request: &request,
        scope: scope.clone(),
    };
    let good = CatalogFiles::new(&update, 1, "ok");
    let staged = journal
        .review(&root, good.with_package(&update), &request, now, 0)
        .unwrap();

    let blocked = CatalogFiles::new(&update, 2, "blocked");
    assert!(matches!(
        activation.confirm(&original, &staged, blocked.with_package(&update), now),
        Err(ReviewError::Artifact(ArtifactError::Ineligible))
    ));
    assert_eq!(
        visible_app(&state, &ctx, &original.id)
            .unwrap()
            .unwrap()
            .sha256,
        original.sha256
    );
    assert_eq!(
        state
            .store
            .kv_get(&namespace, "browser.tabs")
            .unwrap()
            .as_ref(),
        Some(&tabs)
    );
    assert!(
        crate::updates::begin_update(&state, update.clone(), scope.clone(), SOURCE, false).is_err(),
        "a public source string still cannot admit a first-party package"
    );

    if let Some(view) = &neighbor {
        assert_eq!(neighbor_kv(&state, view, "getGuarded", None).await["value"], before_neighbor);
    }
    let again = CatalogFiles::new(&update, 3, "ok");
    let upgraded = activation
        .confirm(&original, &staged, again.with_package(&update), now)
        .unwrap();
    assert_eq!(upgraded.version, next_version.to_string());
    assert_eq!(upgraded.sha256, staged.sha256());
    assert_eq!(upgraded.manifest.name, original.manifest.name);
    assert_eq!(
        visible_app(&state, &ctx, &original.id)
            .unwrap()
            .unwrap()
            .sha256,
        upgraded.sha256
    );
    assert_eq!(
        state
            .store
            .kv_get(&namespace, "browser.tabs")
            .unwrap()
            .as_ref(),
        Some(&tabs)
    );

    if let Some(view) = &neighbor {
        assert_eq!(neighbor_kv(&state, view, "getGuarded", None).await["value"], before_neighbor);
        assert_eq!(neighbor_kv(&state, view, "setGuarded", Some(&after_neighbor)).await, json!({ "ok": true }));
    }
    if let Some((namespace, key, fixture)) = &private_draft {
        assert_eq!(state.store.kv_get(namespace, key).unwrap().as_ref(), Some(&fixture["initial"]));
        state.store.kv_set(namespace, key, &fixture["updated"]).unwrap();
    }

    // Same Browser data shape: local work done after the update must also survive rollback.
    tabs["tabs"].as_array_mut().unwrap().push(json!({"id":"release-after","url":"https://fixture.invalid/after","title":"After","pinned":false,"private":false,"agent":false,"lastActive":2}));
    tabs["activeId"] = json!("release-after");
    tabs["rev"] = json!(2);
    state
        .store
        .kv_set(&namespace, "browser.tabs", &tabs)
        .unwrap();
    if startup_failure {
        // The previous installation's late report and this version's wrong install time cannot undo an update.
        for (hash, at) in [
            (original.sha256.as_str(), original.installed_at),
            (
                upgraded.sha256.as_str(),
                upgraded.installed_at.saturating_add(1),
            ),
        ] {
            let stale = crate::updates::report_started(
                &state,
                &original.id,
                &scope,
                hash,
                at,
                false,
                Some("stale rehearsal report"),
            )
            .unwrap();
            assert_eq!(stale, json!({ "probation": false }));
            assert_eq!(
                state
                    .store
                    .app_get(&original.id, &scope)
                    .unwrap()
                    .unwrap()
                    .sha256,
                upgraded.sha256
            );
        }
        let report = |ok| {
            crate::updates::report_started(
                &state,
                &original.id,
                &scope,
                &upgraded.sha256,
                upgraded.installed_at,
                ok,
                (!ok).then_some("disposable Browser startup failure"),
            )
            .unwrap()
        };
        assert_eq!(
            report(true),
            json!({ "probation": true, "kept": upgraded.version })
        );
        assert_eq!(
            report(false),
            json!({ "probation": false, "rolledBack": true, "version": original.version })
        );
        assert_eq!(report(false), json!({ "probation": false }));
    } else {
        let previous =
            crate::updates::rollback(&state, &original.id, &scope, "disposable verification")
                .unwrap();
        assert_eq!(
            (&previous.version, &previous.sha256),
            (&original.version, &original.sha256)
        );
    }
    if let Some(view) = &neighbor {
        assert_eq!(neighbor_kv(&state, view, "getGuarded", None).await["value"], after_neighbor);
    }
    let restored = visible_app(&state, &ctx, &original.id).unwrap().unwrap();
    assert_eq!(
        (&restored.version, &restored.sha256),
        (&original.version, &original.sha256)
    );
    if let Some((namespace, key, fixture)) = private_draft {
        let saved = state.store.kv_get(&namespace, &key).unwrap().expect("private draft survived rollback");
        assert_eq!(saved, fixture["updated"]);
        assert!(state.store.kv_get(&namespace, "browser.packet.pending.fixture-account").unwrap().is_none());
        let output = std::env::var_os("MINI_TEST_BROWSER_DRAFT_OUTPUT").expect("a dedicated scratch output file");
        std::fs::write(output, serde_json::to_vec(&json!({
            "draft": saved, "beforeVersion": original.version, "beforeDigest": original.sha256,
            "afterVersion": upgraded.version, "afterDigest": upgraded.sha256,
            "unsignedDigest": hex::encode(Sha256::digest(&unsigned)),
            "contentDigest": hex::encode(digest), "fixtureHostVersion": env!("CARGO_PKG_VERSION"),
        })).unwrap()).unwrap();
    }
    assert_eq!(
        state
            .store
            .kv_get(&namespace, "browser.tabs")
            .unwrap()
            .as_ref(),
        Some(&tabs)
    );
}
