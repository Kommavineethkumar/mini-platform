use crate::fs::FsCap;
use crate::testutil::*;
use mini_contract::*;
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Arc;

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
fn only_unbound_default_portal_root_certifies_no_workspace_folder() {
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
    let e = missing(&local, json!(["${workspace}"]));
    assert_eq!(e.detail.unwrap(), json!({"reason":"no_workspace_folder"}));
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

/// A full vault export (`vault-logins-<date>.csv`, every password in plain text) lands in Downloads, a folder apps are
/// often granted. No app reads it through `host.fs`, whatever the letter case or the "(2)" a second export adds.
#[tokio::test]
async fn read_refuses_a_vault_export_file() {
    let f = fx();
    for name in ["vault-logins-2026-12-16.csv", "vault-logins-2026-12-16 (2).csv", "Vault-Logins-2026-12-16.CSV"] {
        std::fs::write(f.ws.join(name), "site,username,password\n").unwrap();
        assert_eq!(f.call("read", json!({ "path": name })).await.unwrap_err().code, ErrorCode::Forbidden, "{name}");
    }
    // Nor is it renamed to a name that reads freely.
    let moved = f.call("rename", json!({ "from": "vault-logins-2026-12-16.csv", "to": "notes.csv" })).await.unwrap_err();
    assert_eq!(moved.code, ErrorCode::Forbidden);
    assert!(f.ws.join("vault-logins-2026-12-16.csv").exists() && !f.ws.join("notes.csv").exists());
    // A file that only looks alike is an ordinary file.
    std::fs::write(f.ws.join("vault-logins-notes.txt"), "x").unwrap();
    assert!(f.call("read", json!({ "path": "vault-logins-notes.txt" })).await.is_ok());
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(f.ws.join("vault-logins-2026-12-16.csv"), f.ws.join("plain.csv")).unwrap();
        assert_eq!(f.call("read", json!({ "path": "plain.csv" })).await.unwrap_err().code, ErrorCode::Forbidden);
    }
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
    use std::time::Duration;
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

// ---------------------------------------------------------------- watch {recursive: true} (CONTRACT § 3.12)

/// A watch of a whole folder tree, held by its own app id so tests running side by side never share the per-app limit.
struct TreeWatch<'a> {
    f: &'a Fx,
    app: &'static str,
    id: String,
    started: Value,
}

async fn tree_call(f: &Fx, app: &str, op: &str, args: Value) -> MiniResult<Value> {
    let grant = json!({"roots": ["${workspace}"], "mode": "rw"});
    call_cap(&f.env, &FsCap, Some(app), "local:ws_1", op, args, grant).await
}

async fn tree_watch<'a>(f: &'a Fx, app: &'static str, mut args: Value) -> TreeWatch<'a> {
    args["recursive"] = json!(true);
    let started = tree_call(f, app, "watch", args).await.unwrap();
    let id = started["watchId"].as_str().unwrap().to_string();
    TreeWatch { f, app, id, started }
}

impl TreeWatch<'_> {
    /// Every change this watch has reported so far, in order.
    fn changes(&self) -> Vec<Value> {
        self.f
            .env
            .events_of("fs.changed")
            .into_iter()
            .filter(|e| e.payload["watchId"] == self.id.as_str())
            .flat_map(|e| e.payload["changes"].as_array().cloned().unwrap_or_default())
            .collect()
    }
    fn saw(&self, name: &str, kind: &str) -> bool {
        self.changes().iter().any(|c| c["name"] == name && c["kind"] == kind)
    }
    fn saw_overflow(&self, reason: &str) -> bool {
        self.changes().iter().any(|c| c["kind"] == "overflow" && c["reason"] == reason)
    }
    fn wait(&self, what: &str, done: impl Fn(&Self) -> bool) {
        let t = std::time::Instant::now();
        while !done(self) {
            assert!(
                t.elapsed() < std::time::Duration::from_secs(8),
                "no {what}; reported so far: {:?}",
                self.changes()
            );
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    }
    fn wait_for(&self, name: &str, kind: &str) {
        self.wait(&format!("{kind} {name}"), |w| w.saw(name, kind));
    }
    /// Let anything still on its way arrive, then forget what was reported.
    fn settle(&self) {
        std::thread::sleep(std::time::Duration::from_millis(600));
        self.f.env.events.lock().unwrap().clear();
    }
    async fn stop(self) {
        let r = tree_call(self.f, self.app, "unwatch", json!({"watchId": self.id})).await.unwrap();
        assert_eq!(r["stopped"], true);
    }
}

#[tokio::test]
async fn recursive_watch_reports_a_change_in_a_nested_folder() {
    let f = fx();
    std::fs::create_dir_all(f.ws.join("a/b/c")).unwrap();
    std::fs::write(f.ws.join("a/b/c/f.txt"), "1").unwrap();
    // A plain watch of the same folder keeps its old behaviour: direct entries only.
    let flat = tree_call(&f, "dev.tree.nested", "watch", json!({"path": "."})).await.unwrap();
    assert!(flat.get("recursive").is_none());
    let w = tree_watch(&f, "dev.tree.nested", json!({"path": "."})).await;
    assert_eq!(w.started["recursive"], true);
    assert!(w.started.get("overflow").is_none());
    std::fs::write(w.f.ws.join("a/b/c/f.txt"), "changed, longer").unwrap();
    w.wait_for("a/b/c/f.txt", "modified");
    std::thread::sleep(std::time::Duration::from_millis(600));
    let flat_events: Vec<_> = w
        .f
        .env
        .events_of("fs.changed")
        .into_iter()
        .filter(|e| e.payload["watchId"] == flat["watchId"])
        .collect();
    assert!(flat_events.is_empty(), "the plain watch reported a nested change: {flat_events:?}");
    tree_call(&f, "dev.tree.nested", "unwatch", json!({"watchId": flat["watchId"]})).await.unwrap();
    w.stop().await;
}

#[tokio::test]
async fn recursive_watch_follows_folders_created_later() {
    let f = fx();
    let w = tree_watch(&f, "dev.tree.later", json!({"path": "."})).await;
    std::fs::create_dir_all(w.f.ws.join("new/deep")).unwrap();
    std::fs::write(w.f.ws.join("new/deep/x.txt"), "1").unwrap();
    w.wait_for("new", "created");
    w.wait_for("new/deep", "created");
    w.wait_for("new/deep/x.txt", "created");
    w.settle();
    // The new folders are now followed like the ones that were there at the start.
    std::fs::write(w.f.ws.join("new/deep/x.txt"), "second, longer").unwrap();
    w.wait_for("new/deep/x.txt", "modified");
    std::fs::write(w.f.ws.join("new/deep/y.txt"), "1").unwrap();
    w.wait_for("new/deep/y.txt", "created");
    w.stop().await;
}

#[tokio::test]
async fn recursive_watch_of_a_deep_tree_stops_at_the_depth_cap_and_says_so() {
    let f = fx();
    // 12 folders deep, within the default cap: a change at the bottom is reported.
    let deep = (1..=12).map(|n| format!("d{n}")).collect::<Vec<_>>().join("/");
    std::fs::create_dir_all(f.ws.join(&deep)).unwrap();
    let w = tree_watch(&f, "dev.tree.deep", json!({"path": ".", "maxDepth": 1000})).await;
    assert_eq!(w.started["maxDepth"], 24, "a caller cannot raise the depth cap");
    assert!(w.started.get("overflow").is_none());
    std::fs::write(w.f.ws.join(&deep).join("bottom.txt"), "1").unwrap();
    w.wait_for(&format!("{deep}/bottom.txt"), "created");
    // A stricter cap: folders below it are not read, and the answer says the tree was cut.
    let cut = tree_watch(&f, "dev.tree.deep", json!({"path": ".", "maxDepth": 3})).await;
    assert_eq!(cut.started["maxDepth"], 3);
    assert_eq!(cut.started["overflow"], "depth");
    cut.settle();
    std::fs::write(w.f.ws.join("d1/d2/in.txt"), "1").unwrap();
    std::fs::write(w.f.ws.join("d1/d2/d3/d4/below.txt"), "1").unwrap();
    cut.wait_for("d1/d2/in.txt", "created");
    w.wait_for("d1/d2/d3/d4/below.txt", "created");
    std::thread::sleep(std::time::Duration::from_millis(400));
    assert!(!cut.saw("d1/d2/d3/d4/below.txt", "created"));
    // A tree that grows past the cap later is announced once, as an overflow.
    let shallow = tree_watch(
        &f,
        "dev.tree.deep",
        json!({"path": "d1/d2/d3/d4/d5/d6/d7/d8/d9/d10/d11", "maxDepth": 2}),
    )
    .await;
    assert!(shallow.started.get("overflow").is_none());
    std::fs::create_dir_all(w.f.ws.join(&deep).join("x/y")).unwrap();
    shallow.wait("depth overflow", |s| s.saw_overflow("depth"));
    shallow.stop().await;
    cut.stop().await;
    w.stop().await;
}

#[tokio::test]
async fn recursive_watch_is_bounded_on_a_huge_tree_and_says_so_instead_of_losing_changes() {
    // The real cap (20,000 entries) is what a 200,000-file tree meets; the same code path is driven here by a
    // stricter cap the caller asks for, so the test does not have to create that many files.
    let f = fx();
    std::fs::create_dir_all(f.ws.join("big")).unwrap();
    for n in 0..300 {
        std::fs::write(f.ws.join(format!("big/f{n:03}.txt")), "x").unwrap();
    }
    let asked = tree_call(&f, "dev.tree.huge", "watch", json!({"path": ".", "recursive": true, "maxEntries": 200_000}))
        .await
        .unwrap();
    assert_eq!(asked["maxEntries"], 20_000, "a caller cannot raise the entry cap");
    tree_call(&f, "dev.tree.huge", "unwatch", json!({"watchId": asked["watchId"]})).await.unwrap();

    let w = tree_watch(&f, "dev.tree.huge", json!({"path": ".", "maxEntries": 100})).await;
    assert_eq!(w.started["maxEntries"], 100);
    assert_eq!(w.started["overflow"], "entries");
    // A change in a tree too large to follow is one plain overflow notice, never a partial list.
    std::fs::write(w.f.ws.join("big/another.txt"), "x").unwrap();
    w.wait("entries overflow", |w| w.saw_overflow("entries"));
    assert!(w.changes().iter().all(|c| c["kind"] == "overflow"), "{:?}", w.changes());
    w.settle();
    // Back under the cap: said once, then changes are listed again.
    std::fs::remove_dir_all(w.f.ws.join("big")).unwrap();
    w.wait("recovery", |w| w.saw_overflow("recovered"));
    w.settle();
    std::fs::write(w.f.ws.join("small.txt"), "x").unwrap();
    w.wait_for("small.txt", "created");
    w.settle();
    // A burst too large for one event is an overflow notice too, and no event outgrows what the host hands on.
    let long = "n".repeat(100);
    for n in 0..60 {
        std::fs::write(w.f.ws.join(format!("{long}{n:03}")), "x").unwrap();
    }
    w.wait("changes overflow", |w| w.saw_overflow("changes"));
    for e in w.f.env.events_of("fs.changed") {
        assert!(e.payload["changes"].to_string().len() <= 4096);
    }
    w.stop().await;
}

/// L3: all of one app's recursive watches together follow a bounded number of folders (each one is an inotify watch on
/// Linux). A tree past the allowance is cut and says so in the answer; another app's allowance is its own.
#[tokio::test]
async fn recursive_watches_of_one_app_share_a_folder_allowance_and_say_when_it_runs_out() {
    use crate::fs::watch_limits::MAX_TREE_FOLDERS_PER_APP as PER_APP;
    let f = fx();
    // More folders than one app may follow, in a few wide levels.
    for n in 0..(PER_APP + 200) {
        std::fs::create_dir_all(f.ws.join(format!("wide/g{}/d{n}", n % 64))).unwrap();
    }
    std::fs::create_dir_all(f.ws.join("small/one")).unwrap();
    let big = tree_watch(&f, "dev.tree.folders", json!({"path": "wide"})).await;
    assert_eq!(big.started["overflow"], "folders", "{}", big.started);
    // What is left for the same app's next tree is the watched folder alone: it is cut too, and says so.
    let next = tree_watch(&f, "dev.tree.folders", json!({"path": "small"})).await;
    assert_eq!(next.started["overflow"], "folders", "{}", next.started);
    // Another app is not held back by this one.
    let other = tree_watch(&f, "dev.tree.folders.other", json!({"path": "small"})).await;
    assert!(other.started.get("overflow").is_none(), "{}", other.started);
    other.stop().await;
    next.stop().await;
    big.stop().await;
    // With the big tree gone the allowance is back.
    let again = tree_watch(&f, "dev.tree.folders", json!({"path": "small"})).await;
    assert!(again.started.get("overflow").is_none(), "{}", again.started);
    again.stop().await;
}

/// L3: the answer to `watch` says how often the path is rescanned when the OS cannot notify about it: more entries,
/// longer between rescans.
#[tokio::test]
async fn the_poll_interval_a_watch_reports_grows_with_the_tree() {
    use crate::fs::watch_limits::{POLL_ENTRIES_PER_STEP, POLL_MS};
    let f = fx();
    std::fs::create_dir_all(f.ws.join("few")).unwrap();
    std::fs::create_dir_all(f.ws.join("many")).unwrap();
    for n in 0..(POLL_ENTRIES_PER_STEP * 2 + 10) {
        std::fs::write(f.ws.join(format!("many/f{n}")), "").unwrap();
    }
    let few = tree_watch(&f, "dev.tree.pace", json!({"path": "few"})).await;
    let many = tree_watch(&f, "dev.tree.pace", json!({"path": "many"})).await;
    let ms = |w: &TreeWatch| w.started["pollMs"].as_u64().unwrap();
    assert!(ms(&few) >= POLL_MS && ms(&many) >= 3 * POLL_MS, "few {} many {}", ms(&few), ms(&many));
    assert!(ms(&many) > ms(&few) || ms(&few) > POLL_MS, "few {} many {}", ms(&few), ms(&many));
    few.stop().await;
    many.stop().await;
}

#[tokio::test]
async fn recursive_watch_ignores_build_and_trash_folders_and_only_takes_a_stricter_list() {
    let f = fx();
    for d in [".git/objects", "node_modules/pkg", "target/debug", ".mini-trash", "src/node_modules/inner", "dist", "src"] {
        std::fs::create_dir_all(f.ws.join(d)).unwrap();
    }
    let e = tree_call(&f, "dev.tree.ignore", "watch", json!({"path": ".", "recursive": true, "ignore": ["a/b"]}))
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
    let e = tree_call(&f, "dev.tree.ignore", "watch", json!({"path": ".", "recursive": true, "ignore": "dist"}))
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
    // The caller's names are added to the built-in ones; there is no way to take one away.
    let w = tree_watch(&f, "dev.tree.ignore", json!({"path": ".", "ignore": ["dist"]})).await;
    assert_eq!(w.started["ignore"], json!([".git", "node_modules", "target", ".mini-trash", "dist"]));
    for p in [
        ".git/objects/o",
        ".git/HEAD",
        "node_modules/pkg/index.js",
        "target/debug/out",
        ".mini-trash/gone.txt",
        "src/node_modules/inner/x.js",
        "dist/bundle.js",
    ] {
        std::fs::write(w.f.ws.join(p), "x").unwrap();
    }
    std::fs::create_dir_all(w.f.ws.join("src/target/later")).unwrap();
    std::fs::write(w.f.ws.join("src/target/later/z"), "x").unwrap();
    std::fs::write(w.f.ws.join("src/a.txt"), "x").unwrap();
    w.wait_for("src/a.txt", "created");
    std::thread::sleep(std::time::Duration::from_millis(500));
    assert_eq!(w.changes(), vec![json!({"name": "src/a.txt", "kind": "created"})]);
    w.stop().await;
}

#[cfg(unix)]
#[tokio::test]
async fn recursive_watch_never_follows_a_symlink_out_of_the_folder_or_round_a_loop() {
    let f = fx();
    std::fs::create_dir_all(f.ws.join("loop")).unwrap();
    std::os::unix::fs::symlink(&f.outside, f.ws.join("out")).unwrap();
    std::os::unix::fs::symlink(f.ws.join("loop"), f.ws.join("loop/self")).unwrap();
    std::os::unix::fs::symlink(&f.ws, f.ws.join("loop/up")).unwrap();
    // Starting ends (a followed loop would never end or would hit the entry cap).
    let w = tree_watch(&f, "dev.tree.links", json!({"path": "."})).await;
    assert!(w.started.get("overflow").is_none());
    std::fs::write(w.f.outside.join("new.txt"), "x").unwrap();
    std::fs::write(w.f.outside.join("secret.txt"), "changed, longer").unwrap();
    std::fs::write(w.f.ws.join("loop/real.txt"), "x").unwrap();
    w.wait_for("loop/real.txt", "created");
    // A link made later is reported as an entry and still not followed.
    std::os::unix::fs::symlink(&w.f.outside, w.f.ws.join("late")).unwrap();
    w.wait_for("late", "created");
    std::fs::write(w.f.outside.join("after.txt"), "x").unwrap();
    std::thread::sleep(std::time::Duration::from_millis(500));
    let names: Vec<String> = w.changes().iter().filter_map(|c| c["name"].as_str().map(String::from)).collect();
    assert_eq!(names, ["loop/real.txt", "late"]);
    w.stop().await;
}

#[tokio::test]
async fn recursive_watch_survives_rename_and_delete_of_a_watched_subfolder() {
    let f = fx();
    std::fs::create_dir_all(f.ws.join("sub/inner")).unwrap();
    std::fs::write(f.ws.join("sub/a.txt"), "x").unwrap();
    std::fs::write(f.ws.join("sub/inner/b.txt"), "x").unwrap();
    let w = tree_watch(&f, "dev.tree.moves", json!({"path": "."})).await;
    std::fs::rename(w.f.ws.join("sub"), w.f.ws.join("moved")).unwrap();
    w.wait_for("sub", "removed");
    w.wait_for("moved/inner/b.txt", "created");
    // A removed folder is one change, not one per file that was in it.
    let removed: Vec<Value> = w.changes().into_iter().filter(|c| c["kind"] == "removed").collect();
    assert_eq!(removed, vec![json!({"name": "sub", "kind": "removed"})]);
    w.settle();
    // The renamed folder is still followed under its new name.
    std::fs::write(w.f.ws.join("moved/inner/c.txt"), "x").unwrap();
    w.wait_for("moved/inner/c.txt", "created");
    w.settle();
    std::fs::remove_dir_all(w.f.ws.join("moved")).unwrap();
    w.wait_for("moved", "removed");
    w.settle();
    // A folder made again at the same path is followed again.
    std::fs::create_dir_all(w.f.ws.join("moved/inner")).unwrap();
    w.wait_for("moved/inner", "created");
    w.settle();
    std::fs::write(w.f.ws.join("moved/inner/d.txt"), "x").unwrap();
    w.wait_for("moved/inner/d.txt", "created");
    // The watched folder itself going away and coming back is survived too.
    w.settle();
    std::fs::rename(&w.f.ws, w.f.ws.with_extension("away")).unwrap();
    w.wait_for("moved", "removed");
    w.settle();
    std::fs::create_dir_all(w.f.ws.join("again")).unwrap();
    w.wait_for("again", "created");
    w.settle();
    std::fs::write(w.f.ws.join("again/e.txt"), "x").unwrap();
    w.wait_for("again/e.txt", "created");
    w.stop().await;
}

#[tokio::test]
async fn recursive_watch_needs_a_folder_and_counts_toward_the_per_app_limit() {
    let f = fx();
    std::fs::write(f.ws.join("n.txt"), "1").unwrap();
    let e = tree_call(&f, "dev.tree.limit", "watch", json!({"path": "n.txt", "recursive": true})).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
    let e = tree_call(&f, "dev.tree.limit", "watch", json!({"path": ".", "recursive": "yes"})).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
    let mut ids = Vec::new();
    for n in 0..16 {
        let w = tree_call(&f, "dev.tree.limit", "watch", json!({"path": ".", "recursive": n % 2 == 0})).await.unwrap();
        ids.push(w["watchId"].clone());
    }
    let e = tree_call(&f, "dev.tree.limit", "watch", json!({"path": ".", "recursive": true})).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::Conflict);
    assert_eq!(e.detail.as_ref().unwrap()["reason"], "too_many_watches");
    for id in ids {
        tree_call(&f, "dev.tree.limit", "unwatch", json!({"watchId": id})).await.unwrap();
    }
}
