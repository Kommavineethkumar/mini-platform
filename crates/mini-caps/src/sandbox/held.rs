//! A program that goes on running behind the walls, and not one command: an outside tool source the person added
//! (`mini-host/src/mcp_client.rs`). It gets what an online command gets (web addresses, a home and temp folder of its own,
//! the system's programs), a folder of its own, and the places its own command line names, which the person reads before
//! they agree. The same rule holds: no wall, no program.
//!
//! What is different from a command: nothing watches the protected files of a folder it may change ([`super::Guard`]). It
//! would undo what the person does there themselves while the program runs. Where namespaces hold them, those that exist
//! are read-only.
use super::*;

/// Keeps the program's own temp folder for as long as it runs.
pub struct Held {
    _plan: Plan,
}

/// What a held program may open beyond its own folder. Real paths that exist.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Opens {
    /// Folders and files it may change.
    pub change: Vec<PathBuf>,
    /// Folders and files it may only read.
    pub read: Vec<PathBuf>,
}

/// Whether this computer can hold a program in. The first call starts a small command to find out, so not on an async thread.
pub fn can_hold(profile: &Path) -> MiniResult<()> {
    support(profile, Reach::Online).map(|_| ())
}

/// Why `path` cannot be opened to a held program, or `None`: a place this wide or this private leaves nothing to hold it from.
pub fn too_much(path: &Path, profile: &Path) -> Option<&'static str> {
    let home = home_dir().and_then(|h| h.canonicalize().ok());
    too_much_for(path, profile, home.as_deref())
}

fn too_much_for(path: &Path, profile: &Path, person: Option<&Path>) -> Option<&'static str> {
    if path.parent().is_none() || person.is_some_and(|h| holds(path, h)) {
        return Some("your whole home folder");
    }
    if holds(path, profile) || holds(profile, path) {
        return Some("Mini's own files");
    }
    // `~/.config`, `~/.ssh`: sign-ins and keys. The three folders of documents are the person's to name.
    let private = SECRETS.iter().filter(|s| !matches!(**s, "Documents" | "Desktop" | "Downloads"));
    if person.is_some_and(|h| private.clone().any(|s| holds(path, &h.join(s)) || holds(&h.join(s), path))) {
        return Some("a place where keys and sign-ins are kept");
    }
    None
}

/// The program, ready to start behind the walls, working in `cwd`. `folder` is its own folder; both are real paths.
/// The caller sets the streams and any environment of its own, and calls [`end_held`] when it is over.
pub fn hold(profile: &Path, folder: &Path, cwd: &Path, opens: &Opens, program: &str, args: &[String]) -> MiniResult<(tokio::process::Command, Held)> {
    let mode = support(profile, Reach::Online)?;
    let real = profile.canonicalize().map_err(|e| io_err(e, "Mini's folder"))?;
    for p in opens.change.iter().chain(&opens.read) {
        if let Some(what) = too_much(p, &real) {
            return Err(MiniError::forbidden(format!("Not started: {} is {what}, so a limit would hold nothing back.", p.display())).with_detail(json!({ "reason": "sandbox_folder_too_wide" })));
        }
    }
    let mut plan = Plan::new(folder, folder, profile, Reach::Online)?;
    plan.cwd = cwd.to_path_buf();
    // Its stand-in for a shared folder must not cover a place it was given there.
    plan.stand_in.retain(|(_, to)| !opens.change.iter().chain(&opens.read).any(|p| holds(to, p)));
    plan.keep.extend(opens.change.iter().filter(|p| p.is_dir()).flat_map(|p| guard::kept_places(p)));
    plan.write.extend(opens.change.iter().cloned());
    plan.read.extend(opens.read.iter().cloned());
    let cmd = plan.start(mode, program, args, true)?;
    Ok((cmd, Held { _plan: plan }))
}

/// End all of it. Reads the list of processes, so not on an async thread.
pub fn end_held(leader: Option<u32>) {
    end_all(leader);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_place_too_wide_or_too_private_is_never_opened() {
        let (home, profile) = (Path::new("/home/ann"), Path::new("/home/ann/.local/share/mini"));
        for (path, open) in [
            ("/", false), ("/home", false), ("/home/ann", false), ("/home/ann/.ssh", false), ("/home/ann/.ssh/id_ed25519", false),
            ("/home/ann/.config/gh", false), ("/home/ann/.local/share/mini/mcp", false), ("/home/ann/.local/share", false),
            ("/home/ann/Documents", true), ("/home/ann/Documents/tax", true), ("/home/ann/code/server", true), ("/srv/data", true),
        ] {
            assert_eq!(too_much_for(Path::new(path), profile, Some(home)).is_none(), open, "{path}");
        }
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn a_held_program_answers_and_opens_only_what_it_was_given() {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let at = |n: &str| base.join(n);
        for d in ["profile/mcp/tool", "given/.git", "shown", "closed"] {
            std::fs::create_dir_all(at(d)).unwrap();
        }
        for f in ["given/a", "given/.git/config", "shown/b", "closed/c"] {
            std::fs::write(at(f), f).unwrap();
        }
        if can_hold(&at("profile")).is_err() {
            return; // this computer cannot hold a program in, and then none starts (said by `support`'s own tests)
        }
        let script = format!(
            "while read -r line; do echo \"got $line\"; cat {0}/given/a {0}/shown/b {0}/closed/c 2>/dev/null | tr -d '\\n'; echo; \
             echo x > {0}/given/new 2>/dev/null; echo x > {0}/shown/new 2>/dev/null; echo x > {0}/closed/new 2>/dev/null; echo x > {0}/given/.git/config 2>/dev/null; \
             echo x > own; echo \"$HOME\"; echo done; done",
            base.display()
        );
        let own = at("profile/mcp/tool");
        let opens = Opens { change: vec![at("given")], read: vec![at("shown")] };
        let (mut cmd, held) = hold(&at("profile"), &own, &own, &opens, "/bin/sh", &["-c".into(), script]).unwrap();
        cmd.stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null()).kill_on_drop(true);
        let mut child = cmd.spawn().unwrap();
        let mut stdin = child.stdin.take().unwrap();
        let mut out = BufReader::new(child.stdout.take().unwrap()).lines();
        // It keeps running and answers more than once.
        for word in ["one", "two"] {
            stdin.write_all(format!("{word}\n").as_bytes()).await.unwrap();
            assert_eq!(out.next_line().await.unwrap().unwrap(), format!("got {word}"));
            assert_eq!(out.next_line().await.unwrap().unwrap(), "given/ashown/b", "reads what it was given and nothing else");
            let home = out.next_line().await.unwrap().unwrap();
            assert!(home.starts_with(at("profile/sandbox").to_str().unwrap()), "a home of its own: {home}");
            assert_eq!(out.next_line().await.unwrap().unwrap(), "done");
        }
        assert!(at("given/new").is_file() && own.join("own").is_file());
        assert!(!at("shown/new").exists() && !at("closed/new").exists());
        if support(&at("profile"), Reach::Online).unwrap() == Mode::Namespaces {
            assert_eq!(std::fs::read_to_string(at("given/.git/config")).unwrap(), "given/.git/config");
        }
        let pid = child.id();
        tokio::task::spawn_blocking(move || end_held(pid)).await.unwrap();
        assert!(!child.wait().await.unwrap().success(), "ended from outside");
        drop(held);
    }
}
