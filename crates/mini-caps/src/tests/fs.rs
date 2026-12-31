use crate::fs::FsCap;
use crate::testutil::*;
use mini_contract::*;
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

struct Fx {
    env: Arc<FakeEnv>,
    _tmp: tempfile::TempDir,
    ws: std::path::PathBuf,
    outside: std::path::PathBuf,
}

fn fx() -> Fx {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().canonicalize().unwrap();
    let ws = root.join("ws");
    let outside = root.join("outside");
    std::fs::create_dir_all(&ws).unwrap();
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::write(outside.join("secret.txt"), "top secret").unwrap();
    let env = FakeEnv::new(root.join("profile"), Some(ws.clone()));
    Fx {
        env,
        _tmp: tmp,
        ws,
        outside,
    }
}

impl Fx {
    async fn call(&self, op: &str, args: Value) -> MiniResult<Value> {
        self.call_with(op, args, json!({"roots": ["${workspace}"], "mode": "rw"}))
            .await
    }
    async fn call_with(&self, op: &str, args: Value, constraints: Value) -> MiniResult<Value> {
        call_cap(
            &self.env,
            &FsCap,
            Some("dev.fs"),
            "local:ws_1",
            op,
            args,
            constraints,
        )
        .await
    }
}

fn s(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

#[test]
fn only_a_known_unbound_default_root_certifies_no_workspace_folder() {
    let f = fx();
    let portal = Context { workspace: "account/workspace".into(), account: Some("account".into()), ..Default::default() };
    let missing = |ctx: &Context, roots: Value| {
        crate::roots::Roots::from_constraints(&json!({"roots": roots}), f.env.as_ref(), ctx, true)
            .err().expect("fixture must refuse filesystem access")
    };
    *f.env.workspace.lock().unwrap() = None;
    let e = missing(&portal, json!(["${workspace}"]));
    assert_eq!(e.code, ErrorCode::Forbidden);
    assert_eq!(e.detail.unwrap(), json!({"reason":"no_workspace_folder","unboundWorkspace":"account/workspace"}));
    let mixed = missing(&portal, json!(["${workspace}", s(&f.ws.join("missing"))]));
    assert_eq!(mixed.detail.unwrap(), json!({"reason":"no_workspace_folder"}));
    let local = Context { workspace: "local:workspace".into(), ..Default::default() };
    // Not proven: the host could not say whether this personal workspace has a folder.
    let e = missing(&local, json!(["${workspace}"]));
    assert_eq!(e.detail.unwrap(), json!({"reason":"no_workspace_folder"}));
    *f.env.personal_unbound.lock().unwrap() = true;
    let e = missing(&local, json!(["${workspace}"]));
    assert_eq!(e.detail.unwrap(), json!({"reason":"no_workspace_folder","unboundWorkspace":"local:workspace"}));
    let mixed = missing(&local, json!(["${workspace}", s(&f.ws.join("missing"))]));
    assert_eq!(mixed.detail.unwrap(), json!({"reason":"no_workspace_folder"}));
    *f.env.personal_unbound.lock().unwrap() = false;
    *f.env.workspace.lock().unwrap() = Some(f.ws.join("removed"));
    let e = missing(&portal, json!(["${workspace}"]));
    assert_eq!(e.detail.unwrap(), json!({"reason":"no_workspace_folder"}));
}

/// Windows sets USERPROFILE, not HOME, and writes paths with `\`: `~\code` is the profile's `code` folder.
#[cfg(windows)]
#[test]
fn windows_home_paths_resolve_from_the_profile() {
    let f = fx();
    let ctx = Context::default();
    let profile = std::path::PathBuf::from(std::env::var_os("USERPROFILE").expect("Windows sets USERPROFILE"));
    let home = crate::util::home_dir().expect("the home folder is known on Windows");
    assert!(home.is_absolute());
    if std::env::var_os("HOME").is_none() {
        assert_eq!(home, profile);
    }
    assert_eq!(crate::roots::expand(r"~\code", f.env.as_ref(), &ctx), Some(home.join("code")));
    assert_eq!(crate::roots::expand("${home}", f.env.as_ref(), &ctx), Some(home.clone()));
    let roots = crate::roots::Roots::from_constraints(&json!({"roots": ["~"]}), f.env.as_ref(), &ctx, false)
        .expect("the home folder is a root")
        .expect("roots were given");
    assert_eq!(roots.first(), home.canonicalize().unwrap());
}

#[tokio::test]
async fn create_is_exclusive_and_preserves_existing_content() {
    let f = fx();
    let args = json!({"path": "nested/a.txt", "content": "first", "createDirs": true});
    f.call("create", args.clone()).await.unwrap();
    let e = f.call("create", args).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::Conflict);
    assert_eq!(std::fs::read_to_string(f.ws.join("nested/a.txt")).unwrap(), "first");

    let (a, b) = tokio::join!(
        f.call("create", json!({"path": "race.txt", "content": "a"})),
        f.call("create", json!({"path": "race.txt", "content": "b"}))
    );
    assert_ne!(a.is_ok(), b.is_ok());
    assert_eq!(a.err().or_else(|| b.err()).unwrap().code, ErrorCode::Conflict);
    let content = std::fs::read_to_string(f.ws.join("race.txt")).unwrap();
    assert!(content == "a" || content == "b");

    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(f.ws.join("missing"), f.ws.join("link")).unwrap();
        assert_eq!(f.call("create", json!({"path": "link", "content": "x"})).await.unwrap_err().code, ErrorCode::Conflict);
        assert!(!f.ws.join("missing").exists());
    }
    f.call("write", json!({"path": "nested/a.txt", "content": "updated"})).await.unwrap();
    assert_eq!(std::fs::read_to_string(f.ws.join("nested/a.txt")).unwrap(), "updated");
}

#[tokio::test]
async fn write_read_list_stat_mkdir_remove() {
    let f = fx();
    f.call("mkdir", json!({"path": "docs/deep"})).await.unwrap();
    f.call("write", json!({"path": "docs/a.txt", "content": "héllo"}))
        .await
        .unwrap();
    f.call(
        "write",
        json!({"path": "docs/a.txt", "content": " world", "append": true}),
    )
    .await
    .unwrap();
    f.call(
        "write",
        json!({"path": "b.bin", "content": "AAEC/w==", "encoding": "base64"}),
    )
    .await
    .unwrap();
    f.call(
        "write",
        json!({"path": "new/dir/c.txt", "content": "c", "createDirs": true}),
    )
    .await
    .unwrap();

    let r = f.call("read", json!({"path": "docs/a.txt"})).await.unwrap();
    assert_eq!(r["content"], "héllo world");
    assert_eq!(r["encoding"], "utf8");
    let r = f
        .call("read", json!({"path": "b.bin", "encoding": "base64"}))
        .await
        .unwrap();
    assert_eq!(r["content"], "AAEC/w==");
    assert_eq!(r["size"], 4);
    // not UTF-8 as text
    let e = f.call("read", json!({"path": "b.bin"})).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
    // absolute path inside the root works too
    let r = f
        .call("read", json!({"path": s(&f.ws.join("docs/a.txt"))}))
        .await
        .unwrap();
    assert_eq!(r["content"], "héllo world");
    // template path
    let r = f
        .call("read", json!({"path": "${workspace}/docs/a.txt"}))
        .await
        .unwrap();
    assert_eq!(r["content"], "héllo world");

    // dirs first, then files, case-insensitive
    std::fs::write(f.ws.join("Zed.txt"), "z").unwrap();
    std::fs::write(f.ws.join("alpha.txt"), "a").unwrap();
    let l = f.call("list", json!({"path": "."})).await.unwrap();
    let names: Vec<(&str, &str)> = l["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| (e["name"].as_str().unwrap(), e["kind"].as_str().unwrap()))
        .collect();
    assert_eq!(
        names,
        vec![
            ("docs", "dir"),
            ("new", "dir"),
            ("alpha.txt", "file"),
            ("b.bin", "file"),
            ("Zed.txt", "file")
        ]
    );
    assert!(l["entries"][2]["mtime"].as_i64().unwrap() > 0);
    assert_eq!(l["entries"][2]["size"], 1);

    let st = f.call("stat", json!({"path": "docs/a.txt"})).await.unwrap();
    assert_eq!(
        (st["exists"].clone(), st["kind"].clone(), st["size"].clone()),
        (json!(true), json!("file"), json!(12))
    );
    assert_eq!(
        f.call("stat", json!({"path": "nope"})).await.unwrap()["exists"],
        false
    );

    // non-empty dir needs recursive
    let e = f.call("remove", json!({"path": "docs"})).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
    f.call("remove", json!({"path": "docs", "recursive": true}))
        .await
        .unwrap();
    assert!(!f.ws.join("docs").exists());
    f.call("remove", json!({"path": "b.bin"})).await.unwrap();
    assert_eq!(
        f.call("remove", json!({"path": "b.bin"}))
            .await
            .unwrap_err()
            .code,
        ErrorCode::NotFound
    );
    assert_eq!(
        f.call("read", json!({"path": "b.bin"}))
            .await
            .unwrap_err()
            .code,
        ErrorCode::NotFound
    );
    // refuses to remove the root itself
    assert_eq!(
        f.call("remove", json!({"path": ".", "recursive": true}))
            .await
            .unwrap_err()
            .code,
        ErrorCode::Forbidden
    );
    assert!(f.ws.exists());
}

#[tokio::test]
async fn read_supports_bounded_ranges_on_large_files() {
    let f = fx();
    let path = f.ws.join("large.bin");
    let file_size = 300 * 1024 * 1024u64;
    let file = std::fs::File::create(&path).unwrap();
    file.set_len(file_size).unwrap();
    use std::io::{Seek, SeekFrom, Write};
    let mut file = std::fs::OpenOptions::new().write(true).open(&path).unwrap();
    file.seek(SeekFrom::Start(file_size - 3)).unwrap();
    file.write_all(&[0x00, 0x7f, 0xff]).unwrap();

    let result = f
        .call(
            "read",
            json!({"path": "large.bin", "offset": file_size - 3, "length": 3, "encoding": "base64"}),
        )
        .await
        .unwrap();
    assert_eq!(result["size"], file_size);
    assert_eq!(result["offset"], file_size - 3);
    assert_eq!(result["length"], 3);
    assert_eq!(result["eof"], true);
    assert_eq!(result["content"], "AH//");
    assert_eq!(result["data"], "AH//");
    assert_eq!(result["encoding"], "base64");

    let result = f
        .call(
            "read",
            json!({"path": "large.bin", "offset": file_size, "length": 10}),
        )
        .await
        .unwrap();
    assert_eq!(result["size"], file_size);
    assert_eq!(result["length"], 0);
    assert_eq!(result["eof"], true);

    let error = f
        .call(
            "read",
            json!({"path": "large.bin", "length": 10 * 1024 * 1024 + 1}),
        )
        .await
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::InvalidInput);
}

#[tokio::test]
async fn read_refuses_credential_paths_and_symlink_aliases() {
    let f = fx();
    let ssh = f.ws.join(".ssh");
    std::fs::create_dir_all(&ssh).unwrap();
    std::fs::write(ssh.join("key"), "private key").unwrap();
    assert_eq!(
        f.call("read", json!({"path": ".ssh/key"}))
            .await
            .unwrap_err()
            .code,
        ErrorCode::Forbidden
    );

    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(ssh.join("key"), f.ws.join("key-alias")).unwrap();
        assert_eq!(
            f.call("read", json!({"path": "key-alias"}))
                .await
                .unwrap_err()
                .code,
            ErrorCode::Forbidden
        );
    }
}

/// Every op that takes a path, with arguments that would work on an ordinary one.
fn every_op(path: &str) -> Vec<(&'static str, Value)> {
    vec![
        ("read", json!({"path": path})),
        ("write", json!({"path": path, "content": "x"})),
        ("write", json!({"path": path, "content": "x", "createDirs": true})),
        ("write", json!({"path": path, "content": "x", "append": true})),
        ("create", json!({"path": path, "content": "x"})),
        ("list", json!({"path": path})),
        ("stat", json!({"path": path})),
        ("mkdir", json!({"path": path})),
        ("remove", json!({"path": path, "recursive": true})),
        ("rename", json!({"from": path, "to": "taken.txt"})),
        ("rename", json!({"from": "plain.txt", "to": path, "overwrite": true})),
    ]
}

/// Everything under `dir`, with the content of its files, to show that a refused call changed nothing.
fn tree(dir: &Path) -> Vec<(std::path::PathBuf, Option<Vec<u8>>)> {
    let mut out = Vec::new();
    let mut next = vec![dir.to_path_buf()];
    while let Some(d) = next.pop() {
        for e in std::fs::read_dir(&d).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() && !p.is_symlink() {
                next.push(p.clone());
                out.push((p, None));
            } else {
                out.push((p.clone(), std::fs::read(&p).ok()));
            }
        }
    }
    out.sort();
    out
}

#[tokio::test]
async fn minis_own_folder_is_closed_to_a_root_that_holds_it() {
    let f = fx();
    let home = f.ws.parent().unwrap().to_path_buf();
    let profile = home.join("profile");
    std::fs::create_dir_all(profile.join("keys")).unwrap();
    std::fs::write(profile.join("runtime.json"), "token").unwrap();
    std::fs::write(home.join("plain.txt"), "mine").unwrap();
    let before = tree(&home);
    // The home folder, as `${home}` or in full, is above it; the last two name it or a part of it outright.
    let wide = json!({"roots": [s(&home)], "mode": "rw"});
    for at in ["profile", "profile/runtime.json", "profile/keys", "profile/new/file", "ws/../profile/runtime.json"] {
        for (op, args) in every_op(at) {
            let e = f.call_with(op, args, wide.clone()).await.unwrap_err();
            assert_eq!(e.code, ErrorCode::Forbidden, "{op} {at}: {e:?}");
        }
    }
    for root in [&profile, &profile.join("keys")] {
        let e = f.call_with("list", json!({"path": s(root)}), json!({"roots": [s(root)], "mode": "rw"})).await.unwrap_err();
        assert_eq!(e.detail.unwrap()["reason"], "mini_profile");
    }
    let roots = crate::fs::folder_to_watch(&wide, f.env.as_ref(), &ctx("local:ws_1"), &s(&profile));
    assert_eq!(roots.unwrap_err().code, ErrorCode::Forbidden);
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&profile, f.ws.join("way-in")).unwrap();
        let e = f.call_with("read", json!({"path": "ws/way-in/runtime.json"}), wide.clone()).await.unwrap_err();
        assert_eq!(e.detail.unwrap()["reason"], "mini_profile");
        std::fs::remove_file(f.ws.join("way-in")).unwrap();
    }
    assert_eq!(tree(&home), before, "nothing was changed");
    // What lies beside it stays open.
    assert_eq!(f.call_with("read", json!({"path": "plain.txt"}), wide).await.unwrap()["content"], "mine");
}

#[tokio::test]
async fn a_folder_that_holds_minis_own_is_not_moved_or_removed() {
    let f = fx();
    let home = f.ws.parent().unwrap().to_path_buf();
    let nested = home.join("share/mini");
    std::fs::create_dir_all(&nested).unwrap();
    std::fs::write(nested.join("runtime.json"), "token").unwrap();
    let env = FakeEnv::new(nested.clone(), Some(f.ws.clone()));
    for (op, args) in [("rename", json!({"from": "share", "to": "ws/share"})), ("remove", json!({"path": "share", "recursive": true}))] {
        let e = call_cap(&env, &FsCap, Some("dev.fs"), "local:ws_1", op, args, json!({"roots": [s(&home)], "mode": "rw"})).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden, "{op}: {e:?}");
    }
    assert!(nested.join("runtime.json").exists());
}

/// A person can put a workspace's folder inside Mini's own. Its `${workspace}` root reaches that folder and nothing beside it.
#[tokio::test]
async fn a_workspace_inside_minis_own_folder_reaches_only_itself() {
    let f = fx();
    let profile = f.ws.parent().unwrap().join("profile");
    let ws = profile.join("workspaces/one");
    std::fs::create_dir_all(&ws).unwrap();
    std::fs::write(profile.join("runtime.json"), "token").unwrap();
    let env = FakeEnv::new(profile.clone(), Some(ws.clone()));
    let grant = json!({"roots": ["${workspace}", "${workspace}/../..", s(&profile)], "mode": "rw"});
    let call = |op: &'static str, args: Value| call_cap(&env, &FsCap, Some("dev.fs"), "local:ws_1", op, args, grant.clone());
    call("write", json!({"path": "note.txt", "content": "hello"})).await.unwrap();
    assert_eq!(call("read", json!({"path": "note.txt"})).await.unwrap()["content"], "hello");
    for path in ["../../runtime.json".to_string(), s(&profile.join("runtime.json")), s(&profile)] {
        assert_eq!(call("stat", json!({"path": path})).await.unwrap_err().code, ErrorCode::Forbidden, "{path}");
    }
}

#[tokio::test]
async fn sign_in_keys_are_closed_to_every_op() {
    let f = fx();
    std::fs::write(f.ws.join("plain.txt"), "mine").unwrap();
    for (file, text) in [(".ssh/key", "private"), (".config/gh/hosts.yml", "token"), (".npmrc", "token"), (".Cargo/Credentials.toml", "token")] {
        let at = f.ws.join(file);
        std::fs::create_dir_all(at.parent().unwrap()).unwrap();
        std::fs::write(at, text).unwrap();
    }
    let before = tree(&f.ws);
    for at in [".ssh", ".ssh/key", ".ssh/authorized_keys", ".config/gh", ".config/gh/hosts.yml", ".npmrc", ".Cargo/Credentials.toml"] {
        for (op, args) in every_op(at) {
            let e = f.call(op, args).await.unwrap_err();
            assert_eq!(e.detail.unwrap()["reason"], "credential_store", "{op} {at}");
        }
    }
    let grant = json!({"roots": ["${workspace}"]});
    assert_eq!(crate::fs::folder_to_watch(&grant, f.env.as_ref(), &ctx("local:ws_1"), ".ssh").unwrap_err().code, ErrorCode::Forbidden);
    assert_eq!(tree(&f.ws), before, "nothing was changed");
    // Their names may be seen, and what only looks like one is an ordinary file.
    assert!(f.call("list", json!({"path": "."})).await.unwrap()["entries"].as_array().unwrap().iter().any(|e| e["name"] == ".ssh"));
    for path in ["ssh.txt", ".sshrc", "credentials.toml", ".config/ghost.txt"] {
        f.call("write", json!({"path": path, "content": "x"})).await.unwrap();
    }
}

/// `host.git` runs what git's own files name (hooks, filters, a pager), so an app that could write them could run any program.
#[tokio::test]
async fn gits_own_files_can_be_read_but_not_changed() {
    let f = fx();
    let git = f.ws.join("repo/.git");
    std::fs::create_dir_all(git.join("hooks")).unwrap();
    std::fs::write(git.join("config"), "[core]\n").unwrap();
    std::fs::write(f.ws.join("plain.txt"), "[alias]\n").unwrap();
    std::fs::create_dir_all(f.ws.join("made")).unwrap();
    let before = tree(&f.ws);
    for at in ["repo/.git", "repo/.git/config", "repo/.git/hooks/pre-commit", "repo/.git/new/deep", "new/.git", "new/.GIT/config", "new/.git. ", "new/git~1/config", "new/.g\u{200c}it/config"] {
        for (op, args) in every_op(at) {
            if matches!(op, "read" | "list" | "stat") {
                continue;
            }
            let e = f.call(op, args).await.unwrap_err();
            assert_eq!(e.detail.unwrap()["reason"], "git_metadata", "{op} {at}");
        }
    }
    let e = f.call("rename", json!({"from": "made", "to": "repo2.git/../.git"})).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    assert_eq!(tree(&f.ws), before, "nothing was changed");
    assert_eq!(f.call("read", json!({"path": "repo/.git/config"})).await.unwrap()["content"], "[core]\n");
    assert!(f.call("list", json!({"path": "repo/.git"})).await.is_ok());
    // Files that only belong to a repository are ordinary ones, and so is the repository's folder.
    for path in ["repo/.gitignore", "repo/.github/ci.yml", "repo/git.txt"] {
        f.call("write", json!({"path": path, "content": "x", "createDirs": true})).await.unwrap();
    }
    f.call("rename", json!({"from": "repo", "to": "renamed"})).await.unwrap();
    f.call("remove", json!({"path": "renamed", "recursive": true})).await.unwrap();
}

#[tokio::test]
async fn refuses_paths_outside_the_roots() {
    let f = fx();
    let secret = f.outside.join("secret.txt");
    let cases = [
        ("absolute outside", s(&secret)),
        ("dot dot", "../outside/secret.txt".to_string()),
        (
            "dot dot via absolute",
            s(&f.ws.join("../outside/secret.txt")),
        ),
        ("dot dot deep", "a/../../outside/secret.txt".to_string()),
        ("outside, missing", s(&f.outside.join("missing.txt"))),
        (
            "sibling with same prefix",
            s(&f.ws.with_file_name("ws-evil").join("x")),
        ),
    ];
    for (name, p) in cases {
        for op in ["read", "stat", "list", "write", "mkdir", "remove"] {
            let e = f.call(op, json!({"path": p, "content": "x"})).await;
            match e {
                Err(e) => assert_eq!(e.code, ErrorCode::Forbidden, "{name} / {op}: {e:?}"),
                Ok(v) => panic!("{name} / {op} was allowed: {v}"),
            }
        }
    }
    assert_eq!(std::fs::read_to_string(&secret).unwrap(), "top secret");
    assert!(!f.outside.join("missing.txt").exists());
}

#[cfg(unix)]
#[tokio::test]
async fn symlinks_cannot_escape() {
    use std::os::unix::fs::symlink;
    let f = fx();
    symlink(&f.outside, f.ws.join("linkdir")).unwrap();
    symlink(f.outside.join("secret.txt"), f.ws.join("linkfile")).unwrap();
    symlink(f.outside.join("not-there"), f.ws.join("dangling")).unwrap();
    symlink(&f.ws, f.ws.join("inside")).unwrap(); // harmless loop back inside

    for (op, p) in [
        ("read", "linkdir/secret.txt"),
        ("read", "linkfile"),
        ("list", "linkdir"),
        ("write", "linkdir/new.txt"),
        ("write", "linkfile"),
        ("mkdir", "linkdir/sub"),
        ("write", "dangling"),
    ] {
        let e = f
            .call(op, json!({"path": p, "content": "pwn"}))
            .await
            .unwrap_err();
        assert!(
            matches!(e.code, ErrorCode::Forbidden | ErrorCode::InvalidInput),
            "{op} {p}: {e:?}"
        );
    }
    assert_eq!(
        std::fs::read_to_string(f.outside.join("secret.txt")).unwrap(),
        "top secret"
    );
    assert!(!f.outside.join("new.txt").exists());
    assert!(!f.outside.join("not-there").exists());

    // stat describes the link itself; remove deletes the link, never the target.
    let st = f.call("stat", json!({"path": "linkdir"})).await.unwrap();
    assert_eq!(st["kind"], "symlink");
    f.call("remove", json!({"path": "linkdir"})).await.unwrap();
    assert!(!f.ws.join("linkdir").exists());
    assert!(f.outside.join("secret.txt").exists());
    // the harmless internal link works
    f.call("write", json!({"path": "inside/ok.txt", "content": "ok"}))
        .await
        .unwrap();
    assert!(f.ws.join("ok.txt").exists());
}

#[tokio::test]
async fn a_granted_folder_can_be_described_but_not_removed() {
    let f = fx();
    std::fs::write(f.ws.join("keep.txt"), "keep").unwrap();

    // The folder's parent is outside the roots; the folder itself is not.
    for path in ["${workspace}".to_string(), s(&f.ws)] {
        let st = f.call("stat", json!({"path": path})).await.unwrap();
        assert_eq!(st["exists"], true, "{path}");
        assert_eq!(st["kind"], "dir", "{path}");
        assert_eq!(st["name"], "ws", "{path}");
    }

    let e = f
        .call("remove", json!({"path": "${workspace}", "recursive": true}))
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    assert!(e.message.contains("cannot be removed"), "{e:?}");
    assert!(f.ws.join("keep.txt").exists());

    // Its parent and its siblings stay out of reach.
    for path in [s(f.ws.parent().unwrap()), s(&f.outside)] {
        let e = f.call("stat", json!({"path": path})).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden, "{path}");
    }
}

#[cfg(unix)]
#[tokio::test]
async fn a_link_to_a_granted_folder_is_not_the_folder() {
    use std::os::unix::fs::symlink;
    let f = fx();
    std::fs::write(f.ws.join("keep.txt"), "keep").unwrap();
    symlink(&f.ws, f.outside.join("alias")).unwrap();
    symlink(&f.ws, f.ws.join("self")).unwrap();

    // A link that lives outside the roots is outside, wherever it points.
    for op in ["stat", "remove"] {
        let e = f
            .call(op, json!({"path": s(&f.outside.join("alias"))}))
            .await
            .unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden, "{op}");
    }
    assert!(f.outside.join("alias").exists());

    // One inside the roots is described and removed as a link.
    let st = f.call("stat", json!({"path": "self"})).await.unwrap();
    assert_eq!(st["kind"], "symlink");
    f.call("remove", json!({"path": "self"})).await.unwrap();
    assert!(f.ws.join("keep.txt").exists());
}

#[tokio::test]
async fn modes_roots_and_limits() {
    let f = fx();
    let ro = json!({"roots": ["${workspace}"], "mode": "r"});
    f.call("write", json!({"path": "x.txt", "content": "x"}))
        .await
        .unwrap();
    assert_eq!(
        f.call_with(
            "write",
            json!({"path": "y.txt", "content": "y"}),
            ro.clone()
        )
        .await
        .unwrap_err()
        .code,
        ErrorCode::Forbidden
    );
    assert_eq!(
        f.call_with("mkdir", json!({"path": "d"}), ro.clone())
            .await
            .unwrap_err()
            .code,
        ErrorCode::Forbidden
    );
    assert_eq!(
        f.call_with("remove", json!({"path": "x.txt"}), ro.clone())
            .await
            .unwrap_err()
            .code,
        ErrorCode::Forbidden
    );
    assert_eq!(
        f.call_with("read", json!({"path": "x.txt"}), ro)
            .await
            .unwrap()["content"],
        "x"
    );
    // mode defaults to read-only
    let e = f
        .call_with(
            "write",
            json!({"path": "y.txt", "content": "y"}),
            json!({"roots": ["${workspace}"]}),
        )
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);

    // explicit absolute root other than the workspace
    let abs = json!({"roots": [s(&f.outside)], "mode": "r"});
    assert_eq!(
        f.call_with("read", json!({"path": "secret.txt"}), abs.clone())
            .await
            .unwrap()["content"],
        "top secret"
    );
    assert_eq!(
        f.call_with("read", json!({"path": s(&f.ws.join("x.txt"))}), abs)
            .await
            .unwrap_err()
            .code,
        ErrorCode::Forbidden
    );

    // no constraints at all -> the workspace folder, read-only
    assert_eq!(
        f.call_with("read", json!({"path": "x.txt"}), json!({}))
            .await
            .unwrap()["content"],
        "x"
    );

    // a workspace without a folder has nothing to expose
    *f.env.workspace.lock().unwrap() = None;
    assert_eq!(
        f.call("read", json!({"path": "x.txt"}))
            .await
            .unwrap_err()
            .code,
        ErrorCode::Forbidden
    );
    *f.env.workspace.lock().unwrap() = Some(f.ws.clone());

    // 10 MB read limit (sparse file, so this is instant)
    let big = std::fs::File::create(f.ws.join("big.bin")).unwrap();
    big.set_len(10 * 1024 * 1024 + 1).unwrap();
    let e = f
        .call("read", json!({"path": "big.bin", "encoding": "base64"}))
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
    big.set_len(1024).unwrap();
    assert_eq!(
        f.call("read", json!({"path": "big.bin", "encoding": "base64"}))
            .await
            .unwrap()["size"],
        1024
    );

    // unknown ops are rejected (watch is covered by its own test)
    assert_eq!(
        f.call("chmod", json!({"path": "."}))
            .await
            .unwrap_err()
            .code,
        ErrorCode::InvalidInput
    );
}

// ---------------------------------------------------------------- rename, watch, no-folder reason (PL-5, PL-15)

#[tokio::test]
async fn rename_is_atomic_within_roots_and_guards_overwrite() {
    let f = fx();
    f.call("write", json!({"path": "a.txt", "content": "new"}))
        .await
        .unwrap();
    f.call("write", json!({"path": "b.txt", "content": "old"}))
        .await
        .unwrap();
    // Existing destination without overwrite: conflict with a reason, both files untouched.
    let e = f
        .call("rename", json!({"from": "a.txt", "to": "b.txt"}))
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::Conflict);
    assert_eq!(e.detail.as_ref().unwrap()["reason"], "destination_exists");
    assert_eq!(std::fs::read_to_string(f.ws.join("b.txt")).unwrap(), "old");
    // With overwrite the file replaces the destination.
    f.call(
        "rename",
        json!({"path": "a.txt", "to": "b.txt", "overwrite": true}),
    )
    .await
    .unwrap();
    assert_eq!(std::fs::read_to_string(f.ws.join("b.txt")).unwrap(), "new");
    assert!(!f.ws.join("a.txt").exists());
    // Plain move into an existing folder; missing destination folder is not_found.
    f.call("mkdir", json!({"path": "sub"})).await.unwrap();
    f.call("rename", json!({"from": "b.txt", "to": "sub/c.txt"}))
        .await
        .unwrap();
    assert!(f.ws.join("sub/c.txt").is_file());
    let e = f
        .call("rename", json!({"from": "sub/c.txt", "to": "nope/c.txt"}))
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::NotFound);
    // Folders are never overwritten and cannot move into themselves.
    f.call("mkdir", json!({"path": "d1"})).await.unwrap();
    f.call("mkdir", json!({"path": "d2"})).await.unwrap();
    let e = f
        .call(
            "rename",
            json!({"from": "d1", "to": "d2", "overwrite": true}),
        )
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::Conflict);
    let e = f
        .call("rename", json!({"from": "d1", "to": "d1/inner"}))
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
}

#[tokio::test]
async fn rename_over_a_file_that_somebody_saved_meanwhile_is_refused() {
    let f = fx();
    f.call("write", json!({"path": "a.csv", "content": "one"})).await.unwrap();
    let st = f.call("stat", json!({"path": "a.csv"})).await.unwrap();
    let was = json!({"size": st["size"], "mtime": st["mtime"]});
    f.call("write", json!({"path": ".a.tmp", "content": "mine"})).await.unwrap();
    // A colleague saves between the app's last look and the rename.
    std::fs::write(f.ws.join("a.csv"), "one, and theirs").unwrap();
    let put = |was: Value| json!({"from": ".a.tmp", "to": "a.csv", "overwrite": true, "was": was});
    let e = f.call("rename", put(was.clone())).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::Conflict);
    assert_eq!(e.detail.as_ref().unwrap()["reason"], "changed");
    assert_eq!(std::fs::read_to_string(f.ws.join("a.csv")).unwrap(), "one, and theirs");
    assert!(f.ws.join(".a.tmp").exists(), "nothing was moved");
    let st = f.call("stat", json!({"path": "a.csv"})).await.unwrap();
    f.call("rename", put(json!({"size": st["size"], "mtime": st["mtime"]}))).await.unwrap();
    assert_eq!(std::fs::read_to_string(f.ws.join("a.csv")).unwrap(), "mine");
    // The file is gone meanwhile: it is not made again.
    f.call("write", json!({"path": ".a.tmp", "content": "mine"})).await.unwrap();
    std::fs::remove_file(f.ws.join("a.csv")).unwrap();
    let e = f.call("rename", put(was)).await.unwrap_err();
    assert_eq!(e.detail.as_ref().unwrap()["reason"], "changed");
}

/// Two windows of the same app, or an app and the person's own rule, at the same moment.
#[tokio::test]
async fn two_renames_to_one_name_at_once_never_cost_a_file() {
    let f = fx();
    let conflict = |r: MiniResult<Value>| r.err().map(|e| (e.code, e.detail.unwrap()["reason"].clone()));
    for n in 0..400 {
        for name in ["one", "two"] {
            std::fs::write(f.ws.join(name), name).unwrap();
        }
        // To a name that nothing has: one gets it, and the other's file stays where it was.
        let new = format!("new {n}");
        let (a, b) = tokio::join!(f.call("rename", json!({"from": "one", "to": new})), f.call("rename", json!({"from": "two", "to": new})));
        let (left, refused) = if a.is_err() { ("one", a) } else { ("two", b) };
        assert_eq!(conflict(refused), Some((ErrorCode::Conflict, json!("destination_exists"))), "round {n}");
        assert_eq!(std::fs::read_to_string(f.ws.join(left)).unwrap(), left);

        // Two safe saves that both read the same file: the second is told that it changed.
        for name in ["one", "two"] {
            std::fs::write(f.ws.join(name), format!("saved by {name}")).unwrap();
        }
        std::fs::write(f.ws.join("sheet.csv"), "before").unwrap();
        let st = f.call("stat", json!({"path": "sheet.csv"})).await.unwrap();
        let put = |from: &str| json!({"from": from, "to": "sheet.csv", "overwrite": true, "was": {"size": st["size"], "mtime": st["mtime"]}});
        let (a, b) = tokio::join!(f.call("rename", put("one")), f.call("rename", put("two")));
        assert_eq!(conflict(if a.is_err() { a } else { b }), Some((ErrorCode::Conflict, json!("changed"))), "round {n}");
    }
}

#[cfg(unix)]
#[tokio::test]
async fn rename_over_a_file_keeps_who_may_read_it() {
    use std::os::unix::fs::PermissionsExt;
    let f = fx();
    let mode = |name: &str| std::fs::metadata(f.ws.join(name)).unwrap().permissions().mode() & 0o777;
    f.call("write", json!({"path": "pay.xlsx", "content": "old"})).await.unwrap();
    std::fs::set_permissions(f.ws.join("pay.xlsx"), std::fs::Permissions::from_mode(0o600)).unwrap();
    f.call("write", json!({"path": ".pay.tmp", "content": "new"})).await.unwrap();
    std::fs::set_permissions(f.ws.join(".pay.tmp"), std::fs::Permissions::from_mode(0o644)).unwrap();
    f.call("rename", json!({"from": ".pay.tmp", "to": "pay.xlsx", "overwrite": true})).await.unwrap();
    assert_eq!(std::fs::read_to_string(f.ws.join("pay.xlsx")).unwrap(), "new");
    assert_eq!(mode("pay.xlsx"), 0o600, "a private file stays private after a save");
    // A plain move to a new name keeps the file's own.
    f.call("write", json!({"path": "run.sh", "content": "x"})).await.unwrap();
    std::fs::set_permissions(f.ws.join("run.sh"), std::fs::Permissions::from_mode(0o755)).unwrap();
    f.call("rename", json!({"from": "run.sh", "to": "go.sh"})).await.unwrap();
    assert_eq!(mode("go.sh"), 0o755);
}

#[tokio::test]
async fn rename_cannot_leave_the_roots_or_touch_a_root_or_write_read_only() {
    let f = fx();
    f.call("write", json!({"path": "a.txt", "content": "x"}))
        .await
        .unwrap();
    let out = s(&f.outside.join("stolen.txt"));
    let e = f
        .call("rename", json!({"from": "a.txt", "to": out}))
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    let e = f
        .call(
            "rename",
            json!({"from": s(&f.outside.join("secret.txt")), "to": "in.txt"}),
        )
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    assert!(f.outside.join("secret.txt").exists());
    let e = f
        .call("rename", json!({"from": s(&f.ws), "to": "x"}))
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    let e = f
        .call_with(
            "rename",
            json!({"from": "a.txt", "to": "b.txt"}),
            json!({"roots": ["${workspace}"], "mode": "r"}),
        )
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    assert!(f.ws.join("a.txt").exists());
}

#[tokio::test]
async fn no_folder_error_carries_a_reason() {
    let f = fx();
    *f.env.workspace.lock().unwrap() = None;
    let e = f.call("list", json!({"path": "."})).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    assert_eq!(e.detail.as_ref().unwrap()["reason"], "no_workspace_folder");
}

#[tokio::test]
async fn watch_reports_file_and_folder_changes_and_unwatch_stops_them() {
    let f = fx();
    f.call("write", json!({"path": "n.txt", "content": "1"}))
        .await
        .unwrap();
    let w = f.call("watch", json!({"path": "n.txt"})).await.unwrap();
    let wid = w["watchId"].as_str().unwrap().to_string();
    std::fs::write(f.ws.join("n.txt"), "changed, longer").unwrap();
    let ev = f
        .env
        .wait_event("fs.changed", Duration::from_secs(5))
        .expect("file change event");
    assert_eq!(ev.app_id.as_deref(), Some("dev.fs"));
    assert_eq!(ev.payload["watchId"], wid);
    assert_eq!(ev.payload["changes"][0]["kind"], "modified");
    f.call("unwatch", json!({"watchId": wid})).await.unwrap();

    f.env.events.lock().unwrap().clear();
    let d = f.call("watch", json!({"path": "."})).await.unwrap();
    std::fs::write(f.ws.join("fresh.txt"), "x").unwrap();
    let ev = f
        .env
        .wait_event("fs.changed", Duration::from_secs(5))
        .expect("folder change event");
    assert_eq!(ev.payload["changes"][0]["name"], "fresh.txt");
    assert_eq!(ev.payload["changes"][0]["kind"], "created");
    let stopped = f
        .call("unwatch", json!({"watchId": d["watchId"]}))
        .await
        .unwrap();
    assert_eq!(stopped["stopped"], true);
    // Stopped watches stay quiet.
    std::thread::sleep(Duration::from_millis(700));
    f.env.events.lock().unwrap().clear();
    std::fs::write(f.ws.join("later.txt"), "x").unwrap();
    std::thread::sleep(Duration::from_millis(800));
    assert!(f.env.events_of("fs.changed").is_empty());
}

/// A page can outlive the Mini that gave it its watch: the next Mini must not give another view the same id.
#[tokio::test]
async fn a_watch_id_is_not_one_that_an_earlier_run_gave_out() {
    let f = fx();
    let now = mini_contract::now_ms() as u64;
    let w = f.call("watch", json!({"path": "."})).await.unwrap();
    let id = w["watchId"].as_str().unwrap().to_string();
    f.call("unwatch", json!({"watchId": id})).await.unwrap();
    let n: u64 = id.strip_prefix("fsw_").unwrap().parse().unwrap();
    // Counted from when this run began. An earlier one would have had to give out a thousand ids for each millisecond since.
    assert!(n >> 10 > now - 60 * 60 * 1000, "{id}");
}

#[tokio::test]
async fn watch_refuses_paths_outside_roots_and_missing_paths() {
    let f = fx();
    let e = f
        .call("watch", json!({"path": s(&f.outside)}))
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
    let e = f
        .call("watch", json!({"path": "missing.txt"}))
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::NotFound);
}

// ---------------------------------------------------------------- folders the host watches (schedule/set with `when`)

fn told() -> (Arc<std::sync::atomic::AtomicUsize>, impl Fn() + Send + Sync + 'static) {
    let n = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let m = n.clone();
    (n, move || {
        m.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    })
}

fn until(n: &std::sync::atomic::AtomicUsize, more_than: usize) -> usize {
    let t = std::time::Instant::now();
    loop {
        let now = n.load(std::sync::atomic::Ordering::SeqCst);
        if now > more_than {
            return now;
        }
        assert!(t.elapsed() < Duration::from_secs(5), "the watch said nothing");
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn a_host_watch_tells_of_files_and_of_a_folder_that_goes_and_comes_back() {
    use crate::fs::{folder_files, FolderFile, FolderWatch, Listing};
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().canonicalize().unwrap().join("in");
    std::fs::create_dir(&dir).unwrap();
    let (n, tell) = told();
    let watch = FolderWatch::start(&dir, tell).unwrap();
    std::fs::create_dir(dir.join("sub")).unwrap();
    std::fs::write(dir.join("a.txt"), "abc").unwrap();
    until(&n, 0);
    assert_eq!(folder_files(&dir), Listing::Files(vec![FolderFile { name: "a.txt".into(), size: 3 }]), "no folders");
    // empty, gone and empty again are three different things to hear of
    std::fs::remove_dir_all(&dir).unwrap();
    std::thread::sleep(Duration::from_millis(600));
    assert_eq!(folder_files(&dir), Listing::Missing);
    let before = n.load(std::sync::atomic::Ordering::SeqCst);
    std::fs::create_dir(&dir).unwrap();
    let before = until(&n, before);
    std::fs::write(dir.join("b.txt"), "x").unwrap();
    until(&n, before);
    drop(watch);
    std::thread::sleep(Duration::from_millis(300));
    let end = n.load(std::sync::atomic::Ordering::SeqCst);
    std::fs::write(dir.join("c.txt"), "x").unwrap();
    std::thread::sleep(Duration::from_millis(600));
    assert_eq!(n.load(std::sync::atomic::Ordering::SeqCst), end, "a dropped watch is over");
}

#[tokio::test]
async fn host_watches_take_none_of_an_apps_own() {
    let f = fx();
    let _host: Vec<_> = (0..20).map(|_| crate::fs::FolderWatch::start(&f.ws, || {}).unwrap()).collect();
    let mut ids = Vec::new();
    for _ in 0..16 {
        ids.push(f.call("watch", json!({"path": "."})).await.unwrap()["watchId"].clone());
    }
    let e = f.call("watch", json!({"path": "."})).await.unwrap_err();
    assert_eq!(e.detail.unwrap()["reason"], "too_many_watches");
    for id in ids {
        f.call("unwatch", json!({"watchId": id})).await.unwrap();
    }
}

#[tokio::test]
async fn a_window_that_loads_again_takes_over_the_watches_its_crashed_page_left() {
    let f = fx();
    let watch = |window: &str, load: &str| f.call("watch", json!({ "path": ".", "window": window, "load": load }));
    let other = watch("v2", "p1").await.unwrap()["watchId"].clone();
    let mut left = Vec::new();
    for n in 1..16 {
        left.push(watch("v1", &format!("p{n}")).await.unwrap()["watchId"].clone());
    }
    // Another window cannot know that those pages are gone, and a load keeps its own.
    assert_eq!(watch("v3", "p1").await.unwrap_err().detail.unwrap()["reason"], "too_many_watches");
    let last = left.pop().unwrap();
    let mine = watch("v1", "p15").await.unwrap()["watchId"].clone();
    let gone = left.into_iter().map(|id| (id, false));
    for (id, there) in gone.chain([other, last, mine].map(|id| (id, true))) {
        assert_eq!(f.call("unwatch", json!({ "watchId": id })).await.unwrap()["stopped"], there);
    }
}

#[tokio::test]
async fn an_id_from_an_earlier_run_of_mini_names_no_watch_of_this_one() {
    let f = fx();
    let id = f.call("watch", json!({"path": "."})).await.unwrap()["watchId"].as_str().unwrap().to_string();
    // The first ids of a run begin at the time it started, not at 1 again.
    assert!(id.strip_prefix("fsw_").unwrap().parse::<u64>().unwrap() > 1_700_000_000_000, "{id}");
    assert_eq!(f.call("unwatch", json!({"watchId": "fsw_1"})).await.unwrap()["stopped"], false);
    assert_eq!(f.call("unwatch", json!({"watchId": id})).await.unwrap()["stopped"], true);
}

#[test]
fn a_folder_to_watch_follows_the_grant_and_says_where_it_is() {
    let f = fx();
    let ctx = ctx("local:ws_1");
    std::fs::create_dir_all(f.ws.join("in/deep")).unwrap();
    std::fs::write(f.ws.join("file"), "x").unwrap();
    let both = json!({"roots": [s(&f.outside), "${workspace}"]});
    let at = |raw: &str| crate::fs::folder_to_watch(&both, f.env.as_ref(), &ctx, raw).map(|w| (w.path, w.shown, w.exists));
    assert_eq!(at("${workspace}/in/deep").unwrap(), (f.ws.join("in/deep"), "in/deep".into(), true));
    assert_eq!(at("in/../in").unwrap(), (f.ws.join("in"), "in".into(), true), "a bare name is in the workspace, whichever root is first");
    assert_eq!(at("${workspace}").unwrap(), (f.ws.clone(), String::new(), true));
    assert_eq!(at(&s(&f.outside)).unwrap(), (f.outside.clone(), s(&f.outside), true));
    assert_eq!(at("later").unwrap(), (f.ws.join("later"), "later".into(), false));
    assert_eq!(at("file").unwrap_err().code, ErrorCode::InvalidInput);
    let own = json!({"roots": ["${workspace}"]});
    for raw in ["../outside", "${workspace}/../outside", "/", "~"] {
        assert_eq!(crate::fs::folder_to_watch(&own, f.env.as_ref(), &ctx, raw).unwrap_err().code, ErrorCode::Forbidden, "{raw}");
    }
}

// ---------------------------------------------------------------- a write that fails leaves the file as it was

/// A disk of 256 KB, mounted for this one test in a name space of its own. Needs no root rights, but a system may forbid
/// it; then only the disks that fill up in `fs/replace_tests.rs` stand for it.
#[cfg(target_os = "linux")]
#[test]
fn a_full_disk_leaves_every_file_as_it_was() {
    let disk = tempfile::tempdir().unwrap();
    let mount = "mount -t tmpfs -o size=256k tmpfs \"$TMPDIR\"";
    let in_its_own = |script: &str| {
        let mut c = std::process::Command::new("unshare");
        c.args(["-Urm", "sh", "-c", script])
            .env("TMPDIR", disk.path())
            .env("TEST", std::env::current_exe().unwrap());
        c.output()
    };
    if !in_its_own(mount).is_ok_and(|o| o.status.success()) {
        eprintln!("skipped: this system does not let a test mount a disk");
        return;
    }
    let run = "exec \"$TEST\" --exact tests::fs::on_a_disk_of_256_kb --ignored --nocapture";
    let out = in_its_own(&format!("{mount} && {run}")).unwrap();
    let said = String::from_utf8_lossy(&out.stdout);
    assert!(
        out.status.success() && said.contains("1 passed"),
        "{said}{}",
        String::from_utf8_lossy(&out.stderr)
    );
}

#[cfg(target_os = "linux")]
#[tokio::test]
#[ignore = "run by a_full_disk_leaves_every_file_as_it_was, on the disk it mounts"]
async fn on_a_disk_of_256_kb() {
    let f = fx();
    let old = "The only copy. ".repeat(4000);
    let more = "x".repeat(250_000);
    std::fs::write(f.ws.join("notes.md"), &old).unwrap();
    std::fs::write(f.ws.join("two.md"), &old).unwrap();
    std::fs::hard_link(f.ws.join("two.md"), f.ws.join("two again.md")).unwrap();
    // A file that is a mount of its own cannot be swapped.
    let mounted = f.ws.join("mounted.md");
    std::fs::write(&mounted, &old).unwrap();
    let bound = std::process::Command::new("mount")
        .arg("--bind")
        .args([&mounted, &mounted])
        .status()
        .unwrap();
    assert!(bound.success());
    let names = || {
        let mut names: Vec<_> = std::fs::read_dir(&f.ws)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    };
    let before = names();
    for (name, args) in [
        ("notes.md", json!({ "path": "notes.md", "content": more })),
        ("two.md", json!({ "path": "two.md", "content": more })),
        (
            "mounted.md",
            json!({ "path": "mounted.md", "content": more }),
        ),
        (
            "notes.md",
            json!({ "path": "notes.md", "content": more, "append": true }),
        ),
        ("new.md", json!({ "path": "new.md", "content": more })),
        (
            "new.md",
            json!({ "path": "new.md", "content": more, "op": "create" }),
        ),
    ] {
        let op = args["op"].as_str().unwrap_or("write").to_string();
        let e = f
            .call(&op, args)
            .await
            .expect_err("there is no room for it");
        assert!(
            e.message.contains("No space left on device"),
            "{}",
            e.message
        );
        if name != "new.md" {
            let now = std::fs::read_to_string(f.ws.join(name)).unwrap();
            assert!(
                now == old,
                "{name} holds {} bytes of its {}",
                now.len(),
                old.len()
            );
        }
        assert_eq!(names(), before, "nothing half written is left behind");
    }
    // What there is room for saves, each in its own way.
    for name in ["notes.md", "two.md", "mounted.md"] {
        f.call("write", json!({ "path": name, "content": "shorter" }))
            .await
            .unwrap();
        assert_eq!(
            std::fs::read_to_string(f.ws.join(name)).unwrap(),
            "shorter",
            "{name}"
        );
    }
    assert_eq!(
        std::fs::read_to_string(f.ws.join("two again.md")).unwrap(),
        "shorter"
    );
    assert_eq!(names(), before);
}

/// A save shows as one change of the file, to the app that watches its folder and to a routine that waits for a file there.
#[tokio::test]
async fn a_save_is_no_new_file_to_those_who_watch() {
    let f = fx();
    std::fs::write(f.ws.join("n.txt"), "0").unwrap();
    // An app of its own: the others here count the watches of theirs.
    let watch = call_cap(
        &f.env,
        &FsCap,
        Some("dev.saves"),
        "local:ws_1",
        "watch",
        json!({ "path": "." }),
        json!({ "roots": ["${workspace}"] }),
    );
    watch.await.unwrap();
    let (looks, tell) = told();
    let _host = crate::fs::FolderWatch::start(&f.ws, tell).unwrap();
    // One that a crash left behind, and saves for long enough that a look falls into many of them.
    std::fs::write(f.ws.join(".mini-save-0123456789abcdef.tmp"), "half").unwrap();
    let end = std::time::Instant::now() + Duration::from_millis(900);
    let mut n = 0;
    while std::time::Instant::now() < end {
        n += 1;
        f.call(
            "write",
            json!({ "path": "n.txt", "content": "x".repeat(n) }),
        )
        .await
        .unwrap();
        let crate::fs::Listing::Files(files) = crate::fs::folder_files(&f.ws) else {
            panic!("the folder is there")
        };
        assert_eq!(
            files.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(),
            ["n.txt"]
        );
    }
    until(&looks, 0);
    f.env
        .wait_event("fs.changed", Duration::from_secs(5))
        .expect("the save is told");
    for event in f.env.events_of("fs.changed") {
        assert_eq!(
            event.payload["changes"],
            json!([{ "name": "n.txt", "kind": "modified" }])
        );
    }
}
