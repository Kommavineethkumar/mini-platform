//! The quit prompt: "N terminals are still running. Keep them running?" Shown by `Finisher::finish` when the profile's
//! keep-terminals setting is `ask` and shells live in the detached host (`mini_host::terminals_quit`).
//!
//! Only an explicit "End them" ends the shells. A dismissed dialog (Escape, the window closed), one nobody answers within
//! [`GIVE_UP_SECS`], or a system with no way to show one, keeps them: the person chose `ask` to have terminals outlive Mini,
//! and nothing here destroys work without being told to. "Keep running" is the default (Return) on every system.

use std::process::{Command, Stdio};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Answer {
    Keep,
    End,
}

/// How long the prompt waits for an answer before it keeps the terminals and lets the quit go on. The quit's own safety
/// deadline only starts after the prompt, so an unattended quit still finishes.
const GIVE_UP_SECS: u32 = 60;

/// The question, the prompt's headline.
pub fn text(count: usize) -> String {
    if count == 1 {
        "1 terminal is still running. Keep it running in the background after Mini quits?".to_string()
    } else {
        format!("{count} terminals are still running. Keep them running in the background after Mini quits?")
    }
}

/// What "End them" does, under the headline.
pub fn consequence(count: usize) -> &'static str {
    if count == 1 {
        "Ending it stops whatever is running in it."
    } else {
        "Ending them stops whatever is running in them."
    }
}

/// macOS: an alert with the question as its headline and the consequence as its message. "Keep running" is both the
/// default (Return) and the cancel button (Escape, which makes `osascript` exit with error -128 and print nothing).
fn osascript(count: usize) -> String {
    format!(
        "display alert \"{}\" message \"{}\" as warning buttons {{\"End them\", \"Keep running\"}} default button \"Keep running\" cancel button \"Keep running\" giving up after {GIVE_UP_SECS}",
        text(count),
        consequence(count)
    )
}

/// macOS: what `osascript` printed for the clicked button. Escape prints nothing, and giving up prints `gave up:true` with no
/// button, so both keep.
fn parse_osascript(stdout: &str) -> Answer {
    if stdout.contains("button returned:End them") {
        Answer::End
    } else {
        Answer::Keep
    }
}

/// Linux: a warning with "Keep running" as its only standard button (the default) and "End them" as an extra one. A
/// warning has no Cancel button, so there are exactly two choices on every zenity (a question would add a second
/// "keep" button, and only zenity 3.90+ can hide it).
fn zenity_args(count: usize) -> Vec<String> {
    vec![
        "--warning".into(),
        "--title=Mini".into(),
        format!("--text={}\n\n{}", text(count), consequence(count)),
        "--ok-label=Keep running".into(),
        "--extra-button=End them".into(),
        format!("--timeout={GIVE_UP_SECS}"),
    ]
}

/// `zenity --warning --extra-button "End them"`: the extra button prints its label on stdout (and exits 1). "Keep running"
/// exits 0, and closing the window, Esc or the timeout exit non-zero, all printing nothing, so only the printed label counts
/// as "End them"; everything else keeps.
fn parse_zenity(stdout: &str) -> Answer {
    if stdout.trim() == "End them" {
        Answer::End
    } else {
        Answer::Keep
    }
}

pub fn ask(count: usize) -> Answer {
    #[cfg(target_os = "macos")]
    {
        return match Command::new("osascript").args(["-e", &osascript(count)]).stdin(Stdio::null()).stderr(Stdio::null()).output() {
            Ok(out) => parse_osascript(&String::from_utf8_lossy(&out.stdout)),
            Err(_) => Answer::Keep,
        };
    }
    #[cfg(target_os = "linux")]
    {
        let out = Command::new("zenity").args(zenity_args(count)).stdin(Stdio::null()).stderr(Stdio::null()).output();
        return match out {
            Ok(out) => parse_zenity(&String::from_utf8_lossy(&out.stdout)),
            Err(_) => Answer::Keep,
        };
    }
    #[allow(unreachable_code)]
    {
        let _ = (count, osascript, parse_osascript, zenity_args, parse_zenity);
        Answer::Keep
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_question_counts_the_terminals() {
        assert_eq!(text(1), "1 terminal is still running. Keep it running in the background after Mini quits?");
        assert_eq!(text(3), "3 terminals are still running. Keep them running in the background after Mini quits?");
    }

    #[test]
    fn the_prompt_says_what_ending_them_does() {
        assert_eq!(consequence(1), "Ending it stops whatever is running in it.");
        assert_eq!(consequence(3), "Ending them stops whatever is running in them.");
        let mac = osascript(3);
        assert!(mac.starts_with(&format!("display alert \"{}\" message \"{}\" as warning", text(3), consequence(3))));
        assert!(mac.contains("default button \"Keep running\" cancel button \"Keep running\" giving up after 60"), "Return and Escape keep, and it never waits forever");
        let linux = zenity_args(3);
        assert_eq!(linux[0], "--warning", "a warning has no Cancel button, so 'Keep running' appears once");
        assert!(linux.contains(&format!("--text={}\n\n{}", text(3), consequence(3))));
        assert_eq!(linux.iter().filter(|a| a.contains("Keep running")).count(), 1);
        assert!(linux.contains(&"--extra-button=End them".to_string()) && linux.contains(&"--timeout=60".to_string()));
    }

    #[test]
    fn only_an_explicit_end_them_ends_the_shells() {
        assert_eq!(parse_osascript("button returned:End them\n"), Answer::End);
        assert_eq!(parse_osascript("button returned:Keep running\n"), Answer::Keep);
        assert_eq!(parse_osascript(""), Answer::Keep, "a dismissed dialog prints nothing");
        assert_eq!(parse_osascript("button returned:, gave up:true\n"), Answer::Keep, "an unanswered prompt keeps them");
        assert_eq!(parse_zenity("End them\n"), Answer::End);
        assert_eq!(parse_zenity(""), Answer::Keep, "Esc or a closed window exits 1 with no output");
        assert_eq!(parse_zenity("Keep running\n"), Answer::Keep);
    }
}
