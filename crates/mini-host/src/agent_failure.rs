//! Why a local agent failed, in words the person can act on.
//!
//! An agent CLI says what went wrong in its own text: on stderr as it exits, or in the error it
//! reports for a turn. That text is never shown as it is, since it may hold paths, account names or
//! keys. It is matched against the few failures a person can do something about, and anything else
//! keeps the runtime's own general message.

use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::AsyncReadExt;
use tokio::process::{Child, ChildStderr};
use tokio::task::JoinHandle;

/// How much of the end of an agent's stderr is kept. A CLI states its reason last.
const KEPT: usize = 2048;
/// How long a failed agent gets to exit and to finish what it was writing to stderr.
const SETTLE: Duration = Duration::from_millis(300);

pub(crate) const SIGNED_OUT: &str =
    "The agent is not signed in. Sign in with its CLI, then try again.";
pub(crate) const LIMITED: &str =
    "The agent's account has reached its usage limit. Try again once it resets.";
pub(crate) const NO_MODEL: &str =
    "The agent's account cannot use this model. Choose another model and try again.";
pub(crate) const TOO_LONG: &str =
    "The conversation no longer fits the agent's model. Start a new conversation.";
pub(crate) const UNREACHABLE: &str =
    "The agent could not reach its service. Check the connection and try again.";
pub(crate) const OLD_CLI: &str =
    "The agent's CLI does not accept the options Mini starts it with. Update it and try again.";

/// The failure `text` describes, when it is one of those the person can act on.
pub(crate) fn reason(text: &str) -> Option<&'static str> {
    let text = text.to_lowercase();
    let says = |words: &[&str]| words.iter().any(|word| text.contains(word));
    if says(&[
        "not logged in",
        "not signed in",
        "not authenticated",
        "please run /login",
        "login required",
        "unauthorized",
        "authentication",
        "invalid api key",
        "token has expired",
        "token expired",
        " 401",
    ]) {
        return Some(SIGNED_OUT);
    }
    if says(&[
        "rate limit",
        "rate_limit",
        "usage limit",
        "quota",
        "too many requests",
        " 429",
    ]) {
        return Some(LIMITED);
    }
    if says(&[
        "context window",
        "context length",
        "context_length",
        "prompt is too long",
    ]) {
        return Some(TOO_LONG);
    }
    if says(&["model"])
        && says(&[
            "not found",
            "not available",
            "does not exist",
            "not supported",
            "no access",
        ])
    {
        return Some(NO_MODEL);
    }
    if says(&[
        "unknown option",
        "unknown argument",
        "unexpected argument",
        "unrecognized option",
    ]) {
        return Some(OLD_CLI);
    }
    if says(&[
        "enotfound",
        "econnrefused",
        "econnreset",
        "etimedout",
        "getaddrinfo",
        "connection refused",
        "network error",
        "dns error",
        "overloaded",
    ]) {
        return Some(UNREACHABLE);
    }
    None
}

/// The end of a started agent's stderr. Reading it keeps the agent from blocking on a full pipe.
pub(crate) struct Tail {
    kept: Arc<Mutex<Vec<u8>>>,
    drained: Option<JoinHandle<()>>,
}

impl Tail {
    /// Takes `child`'s stderr and reads it until it closes.
    pub(crate) fn drain(child: &mut Child) -> Self {
        let kept = Arc::new(Mutex::new(Vec::new()));
        let drained = child
            .stderr
            .take()
            .map(|stderr| tokio::spawn(keep(stderr, kept.clone())));
        Self { kept, drained }
    }

    /// The reason to give for a failure reported as `error`. An agent that exited said why on
    /// stderr. One still running did not fail there, and what it wrote earlier may be about
    /// something it has since put right, so its `error` stands.
    pub(crate) async fn why(&mut self, child: &mut Child, error: &'static str) -> &'static str {
        if tokio::time::timeout(SETTLE, child.wait()).await.is_err() {
            return error;
        }
        if let Some(mut drained) = self.drained.take() {
            if tokio::time::timeout(SETTLE, &mut drained).await.is_err() {
                drained.abort();
            }
        }
        let kept = self.kept.lock().unwrap();
        reason(&String::from_utf8_lossy(&kept)).unwrap_or(error)
    }
}

impl Drop for Tail {
    fn drop(&mut self) {
        // A helper the agent left behind may still hold the pipe open.
        if let Some(drained) = &self.drained {
            drained.abort();
        }
    }
}

async fn keep(mut stderr: ChildStderr, kept: Arc<Mutex<Vec<u8>>>) {
    let mut chunk = [0u8; 1024];
    while let Ok(read @ 1..) = stderr.read(&mut chunk).await {
        let mut kept = kept.lock().unwrap();
        kept.extend_from_slice(&chunk[..read]);
        let over = kept.len().saturating_sub(KEPT);
        kept.drain(..over);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Stdio;
    use tokio::process::Command;

    #[test]
    fn a_failure_the_person_can_act_on_is_named() {
        assert_eq!(
            reason("Invalid API key · Please run /login"),
            Some(SIGNED_OUT)
        );
        assert_eq!(
            reason("stream error: 429 Too Many Requests"),
            Some(LIMITED)
        );
        assert_eq!(
            reason("The model `gpt-9` does not exist"),
            Some(NO_MODEL)
        );
        assert_eq!(
            reason("error: unknown option '--safe-mode'"),
            Some(OLD_CLI)
        );
        assert_eq!(
            reason("getaddrinfo ENOTFOUND api.example.com"),
            Some(UNREACHABLE)
        );
        assert_eq!(
            reason("prompt is too long: 250000 tokens"),
            Some(TOO_LONG)
        );
        assert_eq!(reason("thread 'main' panicked at src/main.rs:4"), None);
        assert_eq!(reason(""), None);
    }

    #[cfg(unix)]
    fn shell(script: &str) -> Child {
        Command::new("/bin/sh")
            .args(["-c", script])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .unwrap()
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn an_agent_that_exited_gives_the_reason_it_wrote_last() {
        // More than is kept comes first, so the reason is read from the end.
        let mut child = shell("head -c 5000 /dev/zero | tr '\\0' x >&2; echo 'Not logged in' >&2");
        let mut tail = Tail::drain(&mut child);
        assert_eq!(tail.why(&mut child, "general").await, SIGNED_OUT);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn an_agent_still_running_keeps_the_error_it_reported() {
        let mut child = shell("echo 'Not logged in' >&2; sleep 30");
        let mut tail = Tail::drain(&mut child);
        assert_eq!(tail.why(&mut child, "general").await, "general");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn stderr_that_names_no_known_failure_keeps_the_error() {
        let mut child = shell("echo 'segmentation fault' >&2");
        let mut tail = Tail::drain(&mut child);
        assert_eq!(tail.why(&mut child, "general").await, "general");
    }
}
