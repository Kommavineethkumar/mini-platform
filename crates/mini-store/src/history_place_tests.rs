//! Which workspace a visit was in (Labs: History by workspace; docs/design/history-by-workspace.md): the optional column, what an
//! older Mini still does with the table, and deletes of one workspace's visits.
use super::*;

fn store() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let s = Store::open(&dir.path().join("mini.db")).unwrap();
    (dir, s)
}

fn visit(id: &str, at: i64, workspace: Option<&str>) -> HistoryEntry {
    HistoryEntry {
        id: id.into(),
        url: format!("https://{id}.example/"),
        title: id.into(),
        visited_at: at,
        actor: HistoryActor { kind: "person".into(), run: None, app: None, profile: None },
        workspace: workspace.map(String::from),
    }
}

fn ids(s: &Store, q: Option<&str>) -> Vec<String> {
    let q = HistoryQuery { q: q.map(String::from), limit: 100, ..Default::default() };
    s.history_query(&q).unwrap().into_iter().map(|e| e.id).collect()
}

/// What Minis from before this column run on the table, word for word.
const OLD_INSERT: &str = "INSERT INTO history (id, visited_at, actor_kind, run_id, app_id, url, title, profile) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)";
const OLD_SELECT: &str = "SELECT id, visited_at, actor_kind, run_id, app_id, url, title, profile FROM history ORDER BY visited_at";

#[test]
fn a_profile_where_no_visit_says_its_workspace_stays_as_it_was() {
    let (dir, s) = store();
    s.history_insert(&visit("a", 1, None)).unwrap();
    assert!(!sealed::has_history_places(&s.conn()).unwrap());
    assert_eq!(s.history_query(&HistoryQuery::default()).unwrap()[0].workspace, None);
    assert_eq!(s.history_delete_workspace("ws_a", None).unwrap(), 0);
    assert_eq!(s.history_count_unplaced(None).unwrap(), 1);
    drop(s);
    assert!(!sealed::has_history_places(&Store::open(&dir.path().join("mini.db")).unwrap().conn()).unwrap());
}

#[test]
fn a_visit_keeps_its_workspace_in_the_list_the_index_and_after_reopening() {
    let (dir, s) = store();
    s.history_insert(&visit("old", 1, None)).unwrap();
    s.history_insert(&visit("work", 2, Some("ws_work"))).unwrap();
    let read = |s: &Store, q: Option<&str>| -> Vec<Option<String>> {
        s.history_query(&HistoryQuery { q: q.map(String::from), ..Default::default() }).unwrap().into_iter().map(|e| e.workspace).collect()
    };
    let want = vec![Some("ws_work".to_string()), None];
    assert_eq!(read(&s, None), want);
    assert_eq!(read(&s, Some("example")), want, "from the index");
    assert!(s.history_index_built());
    drop(s);
    let s = Store::open(&dir.path().join("mini.db")).unwrap();
    assert_eq!(read(&s, None), want);
}

/// The schema version stays, so an older Mini opens the profile, and its own statements still work on it.
#[test]
fn an_older_mini_still_reads_and_writes_the_table() {
    let (_dir, s) = store();
    let before = s.schema_version().unwrap();
    s.history_insert(&visit("work", 1, Some("ws_work"))).unwrap();
    assert_eq!(s.schema_version().unwrap(), before);
    {
        let conn = s.conn();
        conn.execute(OLD_INSERT, params!["older", 2, "person", None::<String>, None::<String>, "https://older.example/", "Older", None::<String>]).unwrap();
        let mut st = conn.prepare(OLD_SELECT).unwrap();
        let got: Vec<String> = st.query_map([], |r| r.get(0)).unwrap().collect::<Result<_, _>>().unwrap();
        assert_eq!(got, ["work", "older"]);
    }
    let rows = s.history_query(&HistoryQuery::default()).unwrap();
    assert_eq!(rows[0].workspace, None, "a visit an older Mini wrote says no workspace");
}

#[test]
fn a_backup_with_and_without_workspaces_comes_back() {
    let (_dir, s) = store();
    // A row from an older backup has no such field.
    let old: HistoryEntry = serde_json::from_value(serde_json::json!({ "id": "o", "url": "https://o.example/", "title": "", "visitedAt": 1, "actor": { "kind": "person" } })).unwrap();
    assert_eq!(old.workspace, None);
    assert!(!serde_json::to_string(&old).unwrap().contains("workspace"), "said only when it is known");
    assert!(s.history_import(&old).unwrap());
    assert!(s.history_import(&visit("w", 2, Some("ws_work"))).unwrap());
    let got: Vec<Option<String>> = s.history_query(&HistoryQuery::default()).unwrap().into_iter().map(|e| e.workspace).collect();
    assert_eq!(got, [Some("ws_work".to_string()), None]);
}

#[test]
fn one_workspaces_visits_go_and_the_others_stay() {
    let (_dir, s) = store();
    for (id, at, ws) in [("w1", 10, Some("ws_work")), ("w2", 20, Some("ws_work")), ("p1", 20, Some("ws_home")), ("o1", 20, None)] {
        s.history_insert(&visit(id, at, ws)).unwrap();
    }
    assert_eq!(ids(&s, Some("example")).len(), 4);
    assert_eq!(s.history_delete_workspace("ws_work", Some(15)).unwrap(), 1);
    assert_eq!(ids(&s, None), ["p1", "o1", "w1"]);
    assert_eq!(ids(&s, Some("example")), ["p1", "o1", "w1"], "the index forgets them too");
    assert_eq!(s.history_delete_workspace("ws_work", None).unwrap(), 1);
    assert_eq!(ids(&s, None), ["p1", "o1"]);
    assert_eq!(s.history_count_unplaced(None).unwrap(), 1);
    assert_eq!(s.history_count_unplaced(Some(21)).unwrap(), 0);
}

#[test]
fn an_unplaced_visit_goes_only_when_all_of_it_matches() {
    let (_dir, s) = store();
    s.history_insert(&visit("a", 10, None)).unwrap();
    s.history_insert(&visit("placed", 10, Some("ws_home"))).unwrap();
    let mut profile = visit("a", 10, None);
    profile.id = "b".into();
    profile.actor.profile = Some("project-k".into());
    s.history_insert(&profile).unwrap();
    let find = |url: &str, visited_at: i64, kind: &'static str| UnplacedVisit { url: url.into(), visited_at, kind, profile: None };
    let miss = [find("https://a.example/", 11, "person"), find("https://a.example/", 10, "agent"), find("https://other.example/", 10, "person"), find("https://placed.example/", 10, "person")];
    assert_eq!(s.history_delete_unplaced(&miss).unwrap(), 0);
    assert_eq!(s.history_delete_unplaced(&[find("https://a.example/", 10, "person")]).unwrap(), 1);
    assert_eq!(ids(&s, None), ["placed", "b"]);
}
