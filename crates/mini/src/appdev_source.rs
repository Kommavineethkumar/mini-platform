//! Source initialization and per-build development signatures. No publisher key is needed.
use crate::{appdev, appsign, Client};
use anyhow::{bail, Context, Result};
use ed25519_dalek::{Signer, SigningKey};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;

pub fn clone_into(url: &str, reference: Option<&str>, folder: &Path) -> Result<()> {
    if folder.try_exists()? {
        bail!(
            "Choose a new folder for --git. To resume watching an existing checkout, omit --git."
        );
    }
    let mut git = Command::new("git");
    git.env("GIT_ALLOW_PROTOCOL", "https:ssh:file").args([
        "clone",
        "--no-local",
        "--single-branch",
    ]);
    if let Some(name) = reference {
        git.arg("--branch").arg(name);
    }
    if !git
        .arg("--")
        .arg(url)
        .arg(folder)
        .status()
        .context("Could not start Git")?
        .success()
    {
        bail!("Git could not clone the app.");
    }
    Ok(())
}

pub struct Patch {
    base: String,
    key: Option<SigningKey>,
    key_path: Option<PathBuf>,
}

impl Patch {
    pub fn load(file: Option<PathBuf>, key: Option<PathBuf>) -> Result<Option<Self>> {
        let Some(file) = file else {
            if key.is_some() {
                bail!("--dev-key requires --patch");
            }
            return Ok(None);
        };
        let base = match file.to_str() {
            Some(hash) if hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit()) => {
                hash.to_ascii_lowercase()
            }
            _ => {
                mini_host::apps::parse_package(std::fs::read(file)?)
                    .map_err(|e| anyhow::anyhow!("{}", e.message))?
                    .sha256
            }
        };
        let key_path = key.map(std::fs::canonicalize).transpose()?;
        let key = key_path.as_deref().map(appsign::read_key).transpose()?;
        Ok(Some(Self {
            base,
            key,
            key_path,
        }))
    }

    pub fn send(&self, root: &Path, client: &Client) -> Result<(u16, Value)> {
        let canonical = root.canonicalize()?;
        if self
            .key_path
            .as_ref()
            .is_some_and(|path| path.starts_with(&canonical))
        {
            bail!("Move your development key outside the build folder.");
        }
        let tmp = tempfile::tempdir()?;
        let build = appdev::pack(root, Some(&tmp.path().join("build.minipkg")))?;
        let message = mini_host::apps::dev_patch::payload(&self.base, &build.sha256);
        let signature = self
            .key
            .as_ref()
            .map(|key| hex::encode(key.sign(message.as_bytes()).to_bytes()));
        client.send(
            "POST",
            "/api/v1/dev/patch",
            Some(&json!({
                "path": build.path.canonicalize()?, "base": self.base, "signature": signature
            })),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clone_selects_the_requested_ref_and_preserves_local_edits() {
        let tmp = tempfile::tempdir().unwrap();
        let repo = tmp.path();
        let git = |args: &[&str]| {
            assert!(Command::new("git")
                .current_dir(repo)
                .args(args)
                .status()
                .unwrap()
                .success());
        };
        git(&["init", "-q", "-b", "main"]);
        std::fs::write(repo.join("index.html"), "original").unwrap();
        git(&["add", "index.html"]);
        git(&[
            "-c",
            "user.email=test@example.org",
            "-c",
            "user.name=Test",
            "-c",
            "commit.gpgSign=false",
            "commit",
            "-qm",
            "initial",
        ]);
        git(&["branch", "review"]);
        let dest = repo.join("new app");
        let url = repo.to_str().unwrap();
        clone_into(url, Some("review"), &dest).unwrap();
        assert_eq!(
            std::fs::read_to_string(dest.join(".git/HEAD"))
                .unwrap()
                .trim(),
            "ref: refs/heads/review"
        );
        let file = dest.join("index.html");
        std::fs::write(&file, "edited").unwrap();
        assert!(clone_into(url, None, &dest).is_err());
        assert_eq!(std::fs::read_to_string(file).unwrap(), "edited");
    }
}
