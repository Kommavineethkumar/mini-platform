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

    // watch is not supported yet, unknown ops are rejected
    assert_eq!(
        f.call("watch", json!({"path": "."}))
            .await
            .unwrap_err()
            .code,
        ErrorCode::UnsupportedRole
    );
    assert_eq!(
        f.call("chmod", json!({"path": "."}))
            .await
            .unwrap_err()
            .code,
        ErrorCode::InvalidInput
    );
}
