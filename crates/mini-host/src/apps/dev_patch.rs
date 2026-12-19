//! Session-only development builds. Never persist the override or use its manifest to grant access.
use super::*;
use ed25519_dalek::{Signature, VerifyingKey};

pub(crate) struct Patch {
    _temp: tempfile::TempDir,
    base: String,
    installed_at: i64,
    scope: Scope,
    dir: PathBuf,
    digest: String,
}

impl Patch {
    pub(crate) fn apply(&self, app: &mut InstalledApp) {
        if app.sha256 == self.base
            && app.scope == self.scope
            && app.installed_at == self.installed_at
            && !is_first_party(app)
            && app.source != DEV_SOURCE
        {
            app.dir.clone_from(&self.dir);
            app.sha256.clone_from(&self.digest);
            app.source = DEV_SOURCE.into();
        }
    }
}

/// Both hashes are lowercase SHA-256 over the complete archives, including their manifests.
pub fn payload(base: &str, digest: &str) -> String {
    format!("mini.dev-patch/v1\0{base}\0{digest}")
}

fn authorized(keys: &[String], base: &str, digest: &str, proof: &Value) -> bool {
    if keys == ["*"] {
        return true;
    }
    let Some(signature) = proof
        .as_str()
        .and_then(|s| hex::decode(s).ok())
        .and_then(|b| Signature::from_slice(&b).ok())
    else {
        return false;
    };
    let message = payload(base, digest);
    keys.iter().any(|key| {
        let mut bytes = [0; 32];
        hex::decode_to_slice(key, &mut bytes).is_ok()
            && VerifyingKey::from_bytes(&bytes)
                .is_ok_and(|k| k.verify_strict(message.as_bytes(), &signature).is_ok())
    })
}

pub(crate) fn activate(state: &HostState, request: &Value) -> MiniResult<Value> {
    if !state.dev {
        return Err(MiniError::forbidden(
            "Start the host with --dev to patch an app.",
        ));
    }
    let path = Path::new(request["path"].as_str().unwrap_or_default());
    if !path.is_absolute() || !path.is_file() {
        return Err(bad("Supply an absolute path to a development build."));
    }
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .and_then(|f| f.take(MAX_PACKAGE_BYTES as u64 + 1).read_to_end(&mut bytes))
        .map_err(|_| bad("Could not read the development build."))?;
    let pkg = parse_package(bytes)?;
    let id = &pkg.manifest.id;
    let lock = app_lock(id);
    let _guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    let installs = state.store.apps_by_id(id)?;
    let [app] = installs.as_slice() else {
        return Err(MiniError::forbidden(
            "Patch an app installed in exactly one scope.",
        ));
    };
    if !app.enabled
        || is_first_party(app)
        || app.source == DEV_SOURCE
        || violates_namespace(app)
        || request["base"] != app.sha256
        || !authorized(
            &app.manifest.dev_keys,
            &app.sha256,
            &pkg.sha256,
            &request["signature"],
        )
    {
        return Err(MiniError::forbidden(
            "Check the installed package and the publisher’s development permissions.",
        ));
    }
    if json!(app.manifest) != json!(pkg.manifest) {
        return Err(bad(
            "Keep the installed manifest unchanged when patching an app.",
        ));
    }
    let temp = tempfile::tempdir()
        .map_err(|_| MiniError::internal("Could not stage the development build."))?;
    let dir = unpack_into(temp.path(), &pkg)?;
    let patch = Patch {
        _temp: temp,
        base: app.sha256.clone(),
        scope: app.scope.clone(),
        installed_at: app.installed_at,
        dir,
        digest: pkg.sha256,
    };
    let old = state
        .caches
        .patches
        .write()
        .unwrap_or_else(|e| e.into_inner())
        .insert(id.clone(), patch);
    state.store.invalidate_app_cache();
    drop(old);
    state.emit(Event::new(
        "apps.changed",
        json!({"appId": id, "change": "relinked"}),
    ));
    Ok(json!({"status": "patched", "appId": id}))
}
