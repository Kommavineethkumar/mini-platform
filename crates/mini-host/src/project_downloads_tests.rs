use super::*;
use std::fs;

struct Desk {
    _dir: tempfile::TempDir,
    downloads: PathBuf,
    workspace: PathBuf,
}
fn desk() -> Desk {
    let dir = tempfile::tempdir().unwrap();
    let (downloads, workspace) = (dir.path().join("Downloads"), dir.path().join("ws"));
    fs::create_dir_all(&downloads).unwrap();
    fs::create_dir_all(&workspace).unwrap();
    Desk { _dir: dir, downloads, workspace }
}
impl Desk {
    fn file(&self, name: &str, text: &str) -> Value {
        fs::write(self.downloads.join(name), text).unwrap();
        self.row(name, self.downloads.join(name))
    }
    fn row(&self, id: &str, path: impl AsRef<Path>) -> Value {
        json!({ "id": id, "name": id, "state": "completed", "mine": true, "path": path.as_ref() })
    }
    fn take(&self, rows: &[Value], folder: &str) -> MiniResult<(Value, Option<Done>)> {
        let ids: Vec<String> = rows.iter().map(|r| r["id"].as_str().unwrap().to_string()).collect();
        take(rows, &ids, &self.downloads, &self.workspace, folder)
    }
    fn in_ws(&self, path: &str) -> String {
        fs::read_to_string(self.workspace.join(path)).unwrap()
    }
}
fn why(answer: &Value) -> Vec<&str> {
    answer["left"].as_array().unwrap().iter().map(|l| l["reason"].as_str().unwrap()).collect()
}

#[test]
fn moves_into_a_folder_it_makes_and_undo_puts_everything_back() {
    let d = desk();
    let rows = [d.file("map.pdf", "map"), d.file("plan.txt", "plan")];
    let (r, done) = d.take(&rows, "Trips/Lisbon").unwrap();
    assert_eq!(r["moved"][0], json!({ "id": "map.pdf", "name": "map.pdf", "item": "Trips/Lisbon/map.pdf", "path": d.workspace.join("Trips/Lisbon/map.pdf") }));
    assert_eq!((d.in_ws("Trips/Lisbon/map.pdf"), d.in_ws("Trips/Lisbon/plan.txt")), ("map".into(), "plan".into()));
    assert_eq!(fs::read_dir(&d.downloads).unwrap().count(), 0);

    let back = put_back(done.unwrap());
    assert_eq!((back["moved"].as_array().unwrap().len(), back["moved"][0]["path"].clone()), (2, json!(d.downloads.canonicalize().unwrap().join("map.pdf"))));
    assert_eq!(fs::read_to_string(d.downloads.join("map.pdf")).unwrap(), "map");
    assert!(!d.workspace.join("Trips").exists(), "the folders it made are gone again");
}

#[test]
fn never_replaces_a_file_either_way() {
    let d = desk();
    fs::create_dir(d.workspace.join("Lisbon")).unwrap();
    fs::write(d.workspace.join("Lisbon/map.pdf"), "mine").unwrap();
    let rows = [d.file("map.pdf", "new")];
    let (r, done) = d.take(&rows, "Lisbon").unwrap();
    assert_eq!(r["moved"][0]["item"], "Lisbon/map 2.pdf");
    assert_eq!((d.in_ws("Lisbon/map.pdf"), d.in_ws("Lisbon/map 2.pdf")), ("mine".into(), "new".into()));
    // Another map.pdf was downloaded in the meantime.
    fs::write(d.downloads.join("map.pdf"), "later").unwrap();
    let back = put_back(done.unwrap());
    assert_eq!(back["moved"][0]["name"], "map 2.pdf");
    assert_eq!(fs::read_to_string(d.downloads.join("map.pdf")).unwrap(), "later");
    assert_eq!(d.in_ws("Lisbon/map.pdf"), "mine", "a folder that was there stays");
}

#[test]
fn undo_leaves_alone_what_changed_or_went_since() {
    let d = desk();
    let rows = [d.file("a.txt", "a"), d.file("b.txt", "b")];
    let (_, done) = d.take(&rows, "Lisbon").unwrap();
    fs::write(d.workspace.join("Lisbon/a.txt"), "worked on").unwrap();
    fs::remove_file(d.workspace.join("Lisbon/b.txt")).unwrap();
    let back = put_back(done.unwrap());
    assert_eq!((back["moved"].as_array().unwrap().len(), why(&back)), (0, vec!["changed", "changed"]));
    assert_eq!(d.in_ws("Lisbon/a.txt"), "worked on");
}

#[test]
fn takes_only_the_persons_own_finished_downloads() {
    let d = desk();
    let with = |id: &str, more: Value| {
        let mut row = d.file(id, "x");
        row.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        row
    };
    let rows = [
        with("private", json!({ "private": true })),
        with("blocked", json!({ "blocked": true })),
        with("running", json!({ "state": "started" })),
        with("agents", json!({ "mine": null })),
        json!({ "id": "nowhere", "state": "completed", "mine": true }),
    ];
    let (r, done) = d.take(&rows, "Lisbon").unwrap();
    assert_eq!(why(&r), ["refused"; 5]);
    assert!(done.is_none() && !d.workspace.join("Lisbon").exists(), "no folder is made for nothing");
    // An id that is in no row, one that reads as a path too.
    let (r, _) = take(&rows, &["../../etc/passwd".into()], &d.downloads, &d.workspace, "Lisbon").unwrap();
    assert_eq!(why(&r), ["unknown"]);
}

#[test]
fn a_file_outside_downloads_is_never_touched() {
    let d = desk();
    let outside = d.downloads.parent().unwrap().join("secret.txt");
    fs::write(&outside, "secret").unwrap();
    fs::create_dir(d.downloads.join("sub")).unwrap();
    fs::write(d.downloads.join("sub/deep.txt"), "deep").unwrap();
    fs::write(d.downloads.join(".hidden"), "hidden").unwrap();
    let rows = [
        d.row("abs", &outside),
        d.row("dots", d.downloads.join("../secret.txt")),
        d.row("deep", d.downloads.join("sub/deep.txt")),
        d.row("hidden", d.downloads.join(".hidden")),
        d.row("relative", "secret.txt"),
        d.row("folder", d.downloads.join("sub")),
        d.row("up", d.downloads.join("..")),
        d.row("gone", d.downloads.join("gone.txt")),
    ];
    let (r, _) = d.take(&rows, "Lisbon").unwrap();
    assert_eq!(why(&r), ["elsewhere", "elsewhere", "elsewhere", "elsewhere", "elsewhere", "refused", "elsewhere", "gone"]);
    assert_eq!(fs::read_to_string(&outside).unwrap(), "secret");
}

#[test]
fn the_folder_is_always_inside_the_workspace() {
    let d = desk();
    let rows = [d.file("map.pdf", "map")];
    for folder in ["", ".", "..", "../out", "a/../../out", "/tmp/out", "a//b", "a/", ".ssh", "a/.git", "a\\..\\b", "C:/x", "a\nb", "a ", "a.", &"x".repeat(300)] {
        let e = d.take(&rows, folder).err().unwrap_or_else(|| panic!("{folder:?} was taken"));
        assert_eq!(e.code, ErrorCode::InvalidInput, "{folder:?}");
    }
    fs::write(d.workspace.join("taken"), "a file").unwrap();
    assert_eq!(d.take(&rows, "taken").err().unwrap().code, ErrorCode::Conflict);
    assert!(d.downloads.join("map.pdf").exists());
    assert_eq!(fs::read_dir(&d.workspace).unwrap().count(), 1, "nothing was made on the way");
}

#[cfg(unix)]
#[test]
fn links_lead_nowhere_else() {
    let d = desk();
    let out = d.downloads.parent().unwrap().join("out");
    fs::create_dir(&out).unwrap();
    fs::write(out.join("secret.txt"), "secret").unwrap();
    std::os::unix::fs::symlink(out.join("secret.txt"), d.downloads.join("link.txt")).unwrap();
    std::os::unix::fs::symlink(&out, d.workspace.join("away")).unwrap();
    std::os::unix::fs::symlink(out.join("nowhere"), d.workspace.join("dangling")).unwrap();
    let rows = [d.row("link", d.downloads.join("link.txt")), d.file("map.pdf", "map")];
    for folder in ["away", "away/new", "dangling"] {
        assert_eq!(d.take(&rows[1..], folder).err().unwrap().code, ErrorCode::Conflict, "{folder}");
    }
    assert_eq!(fs::read_dir(&out).unwrap().count(), 1);
    // A dangling link in the folder counts as a taken name, and is not written through.
    fs::create_dir(d.workspace.join("Lisbon")).unwrap();
    std::os::unix::fs::symlink(out.join("nowhere"), d.workspace.join("Lisbon/map.pdf")).unwrap();
    let (r, _) = d.take(&rows, "Lisbon").unwrap();
    assert_eq!((why(&r), r["moved"][0]["name"].clone()), (vec!["refused"], json!("map 2.pdf")));
    assert!(!out.join("nowhere").exists());
}

#[cfg(unix)]
#[test]
fn odd_names_are_kept_or_made_ones_files_can_open() {
    let d = desk();
    let names = ["résumé 📄.pdf", "a\\b.txt", "two\nlines.txt", "archive.tar.gz", " spaced "];
    let rows: Vec<Value> = names.iter().map(|n| d.file(n, "x")).collect();
    let (r, _) = d.take(&rows, "Q3 & plans (new)").unwrap();
    let got: Vec<&str> = r["moved"].as_array().unwrap().iter().map(|m| m["name"].as_str().unwrap()).collect();
    assert_eq!(got, ["résumé 📄.pdf", "a_b.txt", "twolines.txt", "archive.tar.gz", "spaced"]);
    // A path that could not be a row in the sidebar stays in Downloads.
    let long = format!("{}.txt", "x".repeat(200));
    let (r, _) = d.take(&[d.file(&long, "x")], "Lisbon").unwrap();
    assert_eq!(why(&r), ["long"]);
    assert!(d.downloads.join(&long).exists());
}

#[test]
fn names_are_numbered_as_files_does() {
    assert_eq!(["a.pdf", "a.tar.gz", "README", "x.y"].map(|n| numbered(n, 2)), ["a 2.pdf", "a.tar 2.gz", "README 2", "x 2.y"]);
    assert_eq!(numbered("a.pdf", 1), "a.pdf");
}
