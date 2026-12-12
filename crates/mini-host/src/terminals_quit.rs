//! Terminals at quit: when a profile's "keep terminals" setting is `ask` (see `mini_caps::pty::KeepMode`), the desktop
//! asks the person whether the running shells stay. This is the host's half: whether to ask, and what an answer does.
use mini_caps::pty::{end_shells_on_quit, keep_mode, KeepMode, PtyManager};
use std::path::Path;

/// How many shells the quit prompt is about: `Some(n)` only when the setting is `ask` and `n > 0` shells that can
/// outlive Mini (they live in the detached host) are running. `None` means quit without asking.
pub fn quit_prompt(profile: &Path) -> Option<usize> {
    let (_, in_host) = PtyManager::global().running_for(profile);
    prompt_for(keep_mode(profile), in_host)
}

fn prompt_for(mode: KeepMode, in_host: usize) -> Option<usize> {
    (mode == KeepMode::Ask && in_host > 0).then_some(in_host)
}

/// The argument that makes the `mini` binary the detached terminal host (`mini pty-host <folder>`).
pub use mini_caps::pty::HELPER_SUBCOMMAND as PTY_HOST_SUBCOMMAND;

/// `mini pty-host <folder>`: run the detached terminal host in this process until it has nothing left to keep.
#[cfg(unix)]
pub fn run_pty_host(dir: &Path) -> std::io::Result<()> {
    mini_caps::pty_host::run_detached(dir)
}

/// The person said "end them": this quit ends the detached shells too. Without it they stay, as the setting says.
pub fn end_terminals_on_quit() {
    end_shells_on_quit();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_ask_setting_with_shells_to_keep_prompts() {
        assert_eq!(prompt_for(KeepMode::Ask, 3), Some(3));
        assert_eq!(prompt_for(KeepMode::Ask, 0), None, "nothing to keep, nothing to ask");
        assert_eq!(prompt_for(KeepMode::On, 3), None, "on keeps without asking");
        assert_eq!(prompt_for(KeepMode::Off, 3), None, "off ends them as it always did");
    }
}
