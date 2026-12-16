//! Writing a fake program (a `#!/bin/sh` script) that a test then runs, without "Text file busy" (ETXTBSY).
//!
//! `execve` refuses a file that any process still holds open for writing. `std::fs::write` keeps a write handle open
//! for a moment, and when another test thread spawns any process in that moment, the forked child inherits a copy and
//! keeps it until its own `exec` closes it (`O_CLOEXEC` acts at exec, not at fork). On a busy machine that child can
//! sit between fork and exec long enough for this test's own spawn of the file to fail with ETXTBSY. Writing to a
//! temporary name and renaming or hard-linking it into place does not help: the busy state belongs to the inode, which
//! the rename keeps.
//!
//! So the file is written by a short-lived `/bin/sh` child: the only write handle is that child's own, which no thread
//! of this process forks from, and it is gone once the child has exited. When [`write_executable`] returns, no process
//! holds the file open for writing, nor can any come to, so every later exec of it finds it idle.
use std::io::Write as _;
use std::os::unix::fs::PermissionsExt as _;
use std::path::Path;
use std::process::{Command, Stdio};

/// Create (or replace) `path` with `body` and mode 0700, safe to execute at once from any thread.
pub(crate) fn write_executable(path: &Path, body: &str) {
    let mut child = Command::new("/bin/sh")
        .args(["-c", "cat > \"$1\"", "sh"])
        .arg(path)
        .stdin(Stdio::piped())
        .spawn()
        .expect("start /bin/sh to write the fake program");
    child
        .stdin
        .take()
        .expect("piped stdin")
        .write_all(body.as_bytes())
        .expect("write the fake program");
    let status = child.wait().expect("wait for /bin/sh");
    assert!(
        status.success(),
        "writing {} failed: {status}",
        path.display()
    );
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o700))
        .expect("make the fake program executable");
}
