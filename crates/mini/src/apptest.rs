//! `mini app test [folder]`: the check an install would do, then the app's own tests.
//!
//! The tests are the `test` script of the folder's `package.json` (the templates of `mini app new` have one), run through the
//! shell in that folder with `node_modules/.bin` on the path, which is how `pnpm test` and `npm test` run it. `--run COMMAND`
//! runs something else. Both steps always run, so the author sees everything at once; the exit status is 1 when either failed.
use crate::appdev;
use anyhow::{bail, Context as _, Result};
use lexopt::prelude::*;
use std::path::{Path, PathBuf};
use std::process::Command;

const USAGE: &str = "usage: mini app test [<folder>] [--run COMMAND]";

/// The `test` script of `folder/package.json`, when there is one.
pub fn test_script(folder: &Path) -> Result<Option<String>> {
    let path = folder.join("package.json");
    let Ok(text) = std::fs::read_to_string(&path) else { return Ok(None) };
    let v: serde_json::Value = serde_json::from_str(&text).with_context(|| format!("{} is not valid JSON", path.display()))?;
    Ok(v["scripts"]["test"].as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string))
}

/// `PATH` with the `node_modules/.bin` of `folder` and of every folder above it first, nearest first.
fn path_with_bins(folder: &Path) -> Option<std::ffi::OsString> {
    let folder = folder.canonicalize().ok()?;
    let bins = folder.ancestors().map(|a| a.join("node_modules").join(".bin")).filter(|b| b.is_dir());
    let current = std::env::var_os("PATH").unwrap_or_default();
    std::env::join_paths(bins.chain(std::env::split_paths(&current))).ok()
}

/// Run `command` in `folder` through the platform shell, on this terminal. `Ok(true)` when it exited with 0.
pub fn run_tests(folder: &Path, command: &str) -> Result<bool> {
    let mut shell = if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.arg("/C").arg(command);
        c
    } else {
        let mut c = Command::new("sh");
        c.arg("-c").arg(command);
        c
    };
    if let Some(path) = path_with_bins(folder) {
        shell.env("PATH", path);
    }
    let status = shell.current_dir(folder).status().with_context(|| format!("cannot run the test command `{command}`"))?;
    Ok(status.success())
}

pub fn run(mut p: lexopt::Parser) -> Result<()> {
    let mut folder: Option<PathBuf> = None;
    let mut command: Option<String> = None;
    while let Some(arg) = p.next()? {
        match arg {
            Long("run") => command = Some(p.value()?.string()?),
            Value(v) if folder.is_none() => folder = Some(v.into()),
            other => return Err(other.unexpected().into()),
        }
    }
    let folder = folder.unwrap_or_else(|| PathBuf::from("."));
    if !folder.is_dir() {
        bail!("{} is not a folder. `mini app test` runs in an app's folder; check a .minipkg with `mini app check`.\n\n{USAGE}", folder.display());
    }
    let report = appdev::check(&folder)?;
    crate::print_check(&report);
    let command = match command {
        Some(c) => Some(c),
        None => test_script(&folder)?,
    };
    // The check's lines are out before the tests write theirs.
    std::io::Write::flush(&mut std::io::stdout())?;
    let tests = match &command {
        Some(c) => {
            println!("\nRunning the tests: {c}");
            std::io::Write::flush(&mut std::io::stdout())?;
            Some(run_tests(&folder, c)?)
        }
        None => None,
    };
    let word = |ok: bool| if ok { "passed" } else { "failed" };
    match tests {
        Some(ok) => println!("\ncheck {}, tests {}.", word(report.ok()), word(ok)),
        None => println!("\ncheck {}. No tests ran: {} has no test script. Add one to package.json, or pass --run COMMAND.", word(report.ok()), folder.display()),
    }
    std::io::Write::flush(&mut std::io::stdout())?;
    if !report.ok() || tests == Some(false) {
        std::process::exit(1);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_test_script_comes_from_package_json() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(test_script(dir.path()).unwrap(), None, "no package.json");
        std::fs::write(dir.path().join("package.json"), r#"{"scripts":{"build":"vite build"}}"#).unwrap();
        assert_eq!(test_script(dir.path()).unwrap(), None, "no test script");
        std::fs::write(dir.path().join("package.json"), r#"{"scripts":{"test":" vitest run "}}"#).unwrap();
        assert_eq!(test_script(dir.path()).unwrap().as_deref(), Some("vitest run"));
        std::fs::write(dir.path().join("package.json"), "{").unwrap();
        assert!(test_script(dir.path()).unwrap_err().to_string().contains("not valid JSON"));
    }
}
