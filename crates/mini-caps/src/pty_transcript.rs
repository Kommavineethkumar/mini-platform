//! `host.pty` `transcript`: the conversation file Claude Code keeps for the run in a terminal session, so the
//! Terminal app can show that run as a chat (docs/CONTRACT.md § 3, `host.pty`).
//!
//! Claude Code writes each conversation to `<config>/projects/<slug>/<uuid>.jsonl`, where `<slug>` is the folder it
//! was started in with every character that is not an ASCII letter or digit turned into `-`. This module owns
//! finding that file and reading its tail; who may ask is decided in [`crate::pty`].

use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

use crate::util::home_dir;

/// The agent id (see [`crate::agent_cli`]) whose transcripts this module can find.
pub const CLAUDE_ID: &str = "claude";
/// The most of a transcript one call returns: its newest part.
pub const TAIL_BYTES: u64 = 1024 * 1024;
/// A file counts as this run's when it changed no earlier than this long before the agent was first seen (the
/// command line is noticed a moment after the program starts, and clocks are coarse).
const START_SLACK_MS: i64 = 5_000;

/// The folder name Claude Code gives a working directory: every character that is not an ASCII letter or digit
/// becomes `-` (`/Users/me/my.app` → `-Users-me-my-app`). Claude Code replaces per UTF-16 unit, so a character
/// outside the basic plane becomes two dashes; this does the same.
pub fn project_slug(cwd: &str) -> String {
    let mut out = String::with_capacity(cwd.len());
    for c in cwd.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else {
            (0..c.len_utf16()).for_each(|_| out.push('-'));
        }
    }
    out
}

/// Where Claude Code keeps its per-project folders: `$CLAUDE_CONFIG_DIR/projects`, else `~/.claude/projects`.
pub fn projects_root() -> Option<PathBuf> {
    let base = match std::env::var_os("CLAUDE_CONFIG_DIR").filter(|v| !v.is_empty()) {
        Some(dir) => PathBuf::from(dir),
        None => home_dir()?.join(".claude"),
    };
    Some(base.join("projects"))
}

/// The most recently changed `*.jsonl` file directly inside `dir`, or `None`. With `not_before_ms` (unix
/// milliseconds), only files changed at or after it count. A link that leads out of the folder is skipped: the file
/// read must be one that lives in `dir` itself.
pub fn pick_latest(dir: &Path, not_before_ms: Option<i64>) -> Option<PathBuf> {
    let dir = fs::canonicalize(dir).ok()?;
    let mut best: Option<(SystemTime, PathBuf)> = None;
    for entry in fs::read_dir(&dir).ok()?.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
            continue;
        }
        let Ok(real) = fs::canonicalize(&path) else { continue };
        if real.parent() != Some(dir.as_path()) {
            continue;
        }
        let Ok(meta) = fs::metadata(&real) else { continue };
        if !meta.is_file() {
            continue;
        }
        let Ok(modified) = meta.modified() else { continue };
        if not_before_ms.is_some_and(|min| unix_ms(modified) < min) {
            continue;
        }
        if best.as_ref().is_none_or(|(t, _)| modified > *t) {
            best = Some((modified, real));
        }
    }
    best.map(|(_, p)| p)
}

fn unix_ms(t: SystemTime) -> i64 {
    match t.duration_since(UNIX_EPOCH) {
        Ok(d) => i64::try_from(d.as_millis()).unwrap_or(i64::MAX),
        Err(e) => -i64::try_from(e.duration().as_millis()).unwrap_or(i64::MAX),
    }
}

/// The last `max` bytes of `path` as text, starting at a whole line: when the read began inside the file, what is
/// left of the line it landed in is dropped (so is everything, if those bytes hold no line end). Bytes that are not
/// UTF-8 become the replacement character.
pub fn read_tail(path: &Path, max: u64) -> std::io::Result<String> {
    let mut file = fs::File::open(path)?;
    let len = file.metadata()?.len();
    let start = len.saturating_sub(max);
    file.seek(SeekFrom::Start(start))?;
    let mut buf = Vec::with_capacity((len - start).min(max) as usize);
    file.take(max).read_to_end(&mut buf)?;
    Ok(String::from_utf8_lossy(whole_lines(&buf, start > 0)).into_owned())
}

/// `buf` from its first complete line on. `mid_file`: `buf` does not start at the file's start, so its first line
/// may be the end of a longer one.
fn whole_lines(buf: &[u8], mid_file: bool) -> &[u8] {
    if !mid_file {
        return buf;
    }
    match buf.iter().position(|b| *b == b'\n') {
        Some(i) => &buf[i + 1..],
        None => &[],
    }
}

/// The `transcript` answer for a Claude Code run in `cwd` under `root` (see [`projects_root`]), first seen at
/// `agent_started_ms`: `{agent, path, lines}`, or null when no file qualifies. Blocking: call it off the async
/// threads.
pub fn claude_transcript(root: &Path, cwd: &str, agent_started_ms: Option<i64>) -> Value {
    let dir = root.join(project_slug(cwd));
    let not_before = agent_started_ms.map(|t| t.saturating_sub(START_SLACK_MS));
    let Some(file) = pick_latest(&dir, not_before) else { return Value::Null };
    let (Some(name), Ok(lines)) = (file.file_name().and_then(|n| n.to_str()), read_tail(&file, TAIL_BYTES)) else {
        return Value::Null;
    };
    json!({ "agent": CLAUDE_ID, "path": name, "lines": lines })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn write_at(path: &Path, text: &str, modified_ms: u64) {
        fs::write(path, text).unwrap();
        let f = fs::File::options().write(true).open(path).unwrap();
        f.set_modified(UNIX_EPOCH + Duration::from_millis(modified_ms)).unwrap();
    }

    #[test]
    fn transcript_slug_replaces_everything_but_ascii_letters_and_digits() {
        assert_eq!(project_slug("/Users/me/my.app"), "-Users-me-my-app");
        assert_eq!(project_slug("/home/a_b/c d/É9"), "-home-a-b-c-d--9");
        assert_eq!(project_slug("C:\\Users\\me"), "C--Users-me");
        // One character outside the basic plane is two UTF-16 units, so two dashes, as Claude Code writes it.
        assert_eq!(project_slug("/x/😀"), "-x---");
        assert_eq!(project_slug(""), "");
    }

    #[test]
    fn transcript_pick_latest_takes_the_newest_jsonl_in_the_folder_itself() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("proj");
        fs::create_dir_all(dir.join("sub")).unwrap();
        write_at(&dir.join("old.jsonl"), "a\n", 10_000);
        write_at(&dir.join("new.jsonl"), "b\n", 30_000);
        write_at(&dir.join("newer.txt"), "c\n", 90_000);
        write_at(&dir.join("sub").join("deep.jsonl"), "d\n", 90_000);
        fs::create_dir(dir.join("folder.jsonl")).unwrap();

        let name = |p: Option<PathBuf>| p.map(|p| p.file_name().unwrap().to_string_lossy().into_owned());
        assert_eq!(name(pick_latest(&dir, None)).as_deref(), Some("new.jsonl"));
        assert_eq!(name(pick_latest(&dir, Some(30_000))).as_deref(), Some("new.jsonl"));
        assert_eq!(name(pick_latest(&dir, Some(20_000))).as_deref(), Some("new.jsonl"));
        assert_eq!(pick_latest(&dir, Some(30_001)), None);
        assert_eq!(pick_latest(&tmp.path().join("missing"), None), None);
        assert_eq!(pick_latest(&dir.join("sub").join("deep.jsonl"), None), None);
    }

    #[cfg(unix)]
    #[test]
    fn transcript_pick_latest_skips_a_link_that_leaves_the_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("proj");
        fs::create_dir(&dir).unwrap();
        let outside = tmp.path().join("secret.jsonl");
        write_at(&outside, "secret\n", 90_000);
        std::os::unix::fs::symlink(&outside, dir.join("link.jsonl")).unwrap();
        assert_eq!(pick_latest(&dir, None), None);

        write_at(&dir.join("mine.jsonl"), "mine\n", 10_000);
        std::os::unix::fs::symlink(dir.join("mine.jsonl"), dir.join("alias.jsonl")).unwrap();
        let got = pick_latest(&dir, None).unwrap();
        assert_eq!(got.file_name().unwrap(), "mine.jsonl");
        // The folder itself may be reached through a link: the answer is still a file inside the real folder.
        std::os::unix::fs::symlink(&dir, tmp.path().join("via")).unwrap();
        assert_eq!(pick_latest(&tmp.path().join("via"), None), Some(got));
    }

    #[test]
    fn transcript_tail_starts_at_a_whole_line() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("t.jsonl");
        fs::write(&path, "one\ntwo\nthree\n").unwrap();
        // The whole file fits: nothing is dropped, not even when the size is exact.
        assert_eq!(read_tail(&path, 1024).unwrap(), "one\ntwo\nthree\n");
        assert_eq!(read_tail(&path, 14).unwrap(), "one\ntwo\nthree\n");
        // The tail starts inside "two": the rest of that line goes.
        assert_eq!(read_tail(&path, 8).unwrap(), "three\n");
        // The tail starts exactly at a line start; it cannot know, so that line goes too.
        assert_eq!(read_tail(&path, 10).unwrap(), "three\n");
        // No line end in reach: nothing complete to show.
        assert_eq!(read_tail(&path, 3).unwrap(), "");
        assert_eq!(read_tail(&path, 0).unwrap(), "");

        fs::write(&path, b"ab\n\xff\xfe ok").unwrap();
        assert_eq!(read_tail(&path, 1024).unwrap(), "ab\n\u{fffd}\u{fffd} ok");
        fs::write(&path, "").unwrap();
        assert_eq!(read_tail(&path, 1024).unwrap(), "");
        assert!(read_tail(&tmp.path().join("missing"), 8).is_err());
    }

    #[test]
    fn transcript_answer_names_the_file_only_and_is_null_without_one() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("projects");
        let dir = root.join("-Users-me-my-app");
        fs::create_dir_all(&dir).unwrap();
        assert_eq!(claude_transcript(&root, "/Users/me/my.app", None), Value::Null);

        write_at(&dir.join("1111.jsonl"), "{\"a\":1}\n", 100_000);
        write_at(&dir.join("2222.jsonl"), "{\"b\":2}\n{\"c\":3}\n", 200_000);
        let want = json!({ "agent": "claude", "path": "2222.jsonl", "lines": "{\"b\":2}\n{\"c\":3}\n" });
        assert_eq!(claude_transcript(&root, "/Users/me/my.app", None), want);
        // Changed within five seconds before the agent was first seen still counts; anything older does not.
        assert_eq!(claude_transcript(&root, "/Users/me/my.app", Some(205_000)), want);
        assert_eq!(claude_transcript(&root, "/Users/me/my.app", Some(205_001)), Value::Null);
        assert_eq!(claude_transcript(&root, "/Users/me/other", None), Value::Null);
    }
}
