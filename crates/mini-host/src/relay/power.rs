//! An owned idle-sleep assertion; never changes power-management preferences.
use std::process::{Child, Command, Stdio};

pub(super) struct KeepAwake(Child);

impl KeepAwake {
    pub fn acquire() -> anyhow::Result<Self> {
        anyhow::ensure!(
            cfg!(target_os = "macos"),
            "Keep awake is available on macOS only."
        );
        let child = Command::new("/usr/bin/caffeinate")
            .args(["-i", "-w", &std::process::id().to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()?;
        Ok(Self(child))
    }

    pub fn is_active(&mut self) -> bool {
        matches!(self.0.try_wait(), Ok(None))
    }
}

impl Drop for KeepAwake {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn owned_assertion_is_reaped_on_drop() {
        let mut guard = KeepAwake::acquire().unwrap();
        let pid = guard.0.id();
        assert!(guard.is_active());
        drop(guard);
        // No process is left to hold an assertion after the guard is released.
        assert_eq!(unsafe { libc::kill(pid as i32, 0) }, -1);
    }
}
