//! Official asset hashes: https://github.com/cloudflare/cloudflared/releases/expanded_assets/2026.11.0
//! macOS release-body hashes describe the extracted binary, not its .tgz asset.
//! No package manager, service installation, global PATH or OS settings writes.

use super::{private_dir, private_file};
use anyhow::{bail, Context, Result};
use sha2::{Digest, Sha256};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

const VERSION: &str = "2026.11.0";
const MAX_BINARY: usize = 100 * 1024 * 1024;

/// Prefer an app-bundled binary, then the private profile copy, then an existing
/// installation. Bootstrap from the pinned official release only if none exists.
pub async fn ensure_cloudflared(profile_dir: &Path, bundled: Option<&Path>) -> Result<PathBuf> {
    let executable = if cfg!(windows) {
        "cloudflared.exe"
    } else {
        "cloudflared"
    };
    let bin_dir = profile_dir
        .join("bin")
        .join(format!("cloudflared-{VERSION}"));
    let target = bin_dir.join(executable);
    let mut candidates = Vec::new();
    if let Some(path) = bundled {
        candidates.push(path.to_path_buf());
    }
    candidates.push(target.clone());
    if let Ok(app) = std::env::current_exe() {
        if let Some(dir) = app.parent() {
            candidates.push(dir.join(executable));
        }
    }
    if let Some(path) = std::env::var_os("PATH") {
        candidates.extend(
            std::env::split_paths(&path)
                .filter(|p| p.is_absolute())
                .map(|p| p.join(executable)),
        );
    }
    #[cfg(unix)]
    candidates.extend(
        [
            "/opt/homebrew/bin/cloudflared",
            "/usr/local/bin/cloudflared",
            "/usr/bin/cloudflared",
        ]
        .map(PathBuf::from),
    );
    for path in candidates {
        if usable(&path).await {
            return Ok(std::fs::canonicalize(path)?);
        }
    }
    let (asset, hash) = release_asset(std::env::consts::OS, std::env::consts::ARCH)?;
    let url =
        format!("https://github.com/cloudflare/cloudflared/releases/download/{VERSION}/{asset}");
    let client = reqwest::Client::builder()
        .no_proxy()
        .https_only(true)
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(120))
        .redirect(reqwest::redirect::Policy::limited(3))
        .build()?;
    let mut response = client
        .get(url)
        .send()
        .await
        .context("download official cloudflared release")?
        .error_for_status()?;
    if response
        .content_length()
        .is_some_and(|n| n > MAX_BINARY as u64)
    {
        bail!("cloudflared release exceeds size limit");
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        if bytes.len() + chunk.len() > MAX_BINARY {
            bail!("cloudflared release exceeds size limit");
        }
        bytes.extend_from_slice(&chunk);
    }
    verify_hash(&bytes, hash)?;
    let target_copy = target.clone();
    tokio::task::spawn_blocking(move || {
        install(&bin_dir, &target_copy, asset.ends_with(".tgz"), &bytes)
    })
    .await??;
    if !usable(&target).await {
        bail!("verified cloudflared binary could not execute on this machine");
    }
    Ok(target)
}

async fn usable(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    let mut command = tokio::process::Command::new(path);
    command
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let Ok(mut child) = command.spawn() else {
        return false;
    };
    match tokio::time::timeout(Duration::from_secs(5), child.wait()).await {
        Ok(Ok(status)) => status.success(),
        _ => {
            let _ = child.kill().await;
            let _ = child.wait().await;
            false
        }
    }
}

fn verify_hash(bytes: &[u8], expected: &str) -> Result<()> {
    if hex::encode(Sha256::digest(bytes)) != expected {
        bail!("cloudflared release SHA-256 mismatch; refusing to execute");
    }
    Ok(())
}

fn install(bin_dir: &Path, target: &Path, compressed: bool, bytes: &[u8]) -> Result<()> {
    private_dir(bin_dir)?;
    let staging = bin_dir.join(format!(".download-{:016x}", rand::random::<u64>()));
    struct Staging(PathBuf);
    impl Drop for Staging {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }
    let _cleanup = Staging(staging.clone());
    if compressed {
        // Read only the expected regular file: never unpack arbitrary archive paths.
        let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(bytes));
        let mut binary = None;
        for entry in archive.entries()? {
            let entry = entry?;
            if entry.path()?.as_ref() == Path::new("cloudflared")
                && entry.header().entry_type().is_file()
            {
                let mut extracted = Vec::new();
                entry
                    .take(MAX_BINARY as u64 + 1)
                    .read_to_end(&mut extracted)?;
                if extracted.len() > MAX_BINARY {
                    bail!("extracted cloudflared exceeds size limit");
                }
                if binary.replace(extracted).is_some() {
                    bail!("duplicate executable in cloudflared archive");
                }
            }
        }
        private_file(
            &staging,
            &binary.context("official archive has no cloudflared executable")?,
        )?;
    } else {
        private_file(&staging, bytes)?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&staging, std::fs::Permissions::from_mode(0o700))?;
    }
    std::fs::rename(&staging, target).context("install cloudflared in private profile bin")?;
    Ok(())
}

fn release_asset(os: &str, arch: &str) -> Result<(&'static str, &'static str)> {
    Ok(match (os, arch) {
        ("macos", "aarch64") => (
            "cloudflared-darwin-arm64.tgz",
            "8c2f90277ef06a6080bb40b964d33f09f1188102f8798f2e344174b6cf41accf",
        ),
        ("macos", "x86_64") => (
            "cloudflared-darwin-amd64.tgz",
            "8a59d51120cebbe902f0a8d6e1b7a7fd4f9a5bb4dcb3e0f05872483e75e7db6b",
        ),
        ("linux", "x86_64") => (
            "cloudflared-linux-amd64",
            "51f7c68b57ed7269164075d7e789efce5b59355982f06392deeb037d982a51fd",
        ),
        ("linux", "aarch64") => (
            "cloudflared-linux-arm64",
            "abe54a006acf9faf2d19ee9d953cb0d0804e92f59c5382a162e57b84d086f56f",
        ),
        ("windows", "x86_64") => (
            "cloudflared-windows-amd64.exe",
            "d5c1d82031da6253dcdcff64c944cd0fe063016edeb2e4fd088075fc9bd52d0a",
        ),
        _ => {
            bail!("no pinned cloudflared release for {os}/{arch}; supply an app-bundled executable")
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn checksum_mismatch_never_installs() {
        assert!(verify_hash(b"tampered", &"0".repeat(64)).is_err());
        assert!(verify_hash(b"known", &hex::encode(Sha256::digest(b"known"))).is_ok());
        assert!(release_asset("windows", "aarch64").is_err());
    }
    #[test]
    fn extracts_only_verified_regular_executable() {
        let temp = tempfile::tempdir().unwrap();
        let encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        let mut archive = tar::Builder::new(encoder);
        let mut header = tar::Header::new_gnu();
        header.set_size(3);
        header.set_mode(0o755);
        header.set_cksum();
        archive
            .append_data(&mut header, "cloudflared", &b"bin"[..])
            .unwrap();
        let compressed = archive.into_inner().unwrap().finish().unwrap();
        let target = temp.path().join("cloudflared");
        install(temp.path(), &target, true, &compressed).unwrap();
        assert_eq!(std::fs::read(target).unwrap(), b"bin");
        assert_eq!(std::fs::read_dir(temp.path()).unwrap().count(), 1);
    }
}
