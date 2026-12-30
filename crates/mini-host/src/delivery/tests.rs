//! Delivery decisions with an explicit clock: focused vs unfocused vs no window, privacy level to text, coalescing, rate limits,
//! Do Not Disturb, the event-to-candidate rules and click routing.

use super::*;

const T0: i64 = 1_000_000_000_000;

fn on() -> Prefs {
    Prefs { enabled: true, ..Prefs::default() }
}

/// A computer where the person is away: no window.
fn away(now: i64) -> Env {
    Env { now, ..Env::default() }
}

fn approval(id: &str, n: usize) -> Candidate {
    Candidate {
        source: Source::Approval,
        app_id: Some("dev.t.notes".into()),
        app_name: Some("Notes".into()),
        priority: Priority::High,
        key: format!("req:{id}"),
        detail: Some("Delete the folder Taxes 2026".into()),
        absolute_count: Some(n),
        route: Route::Requests,
    }
}

fn toast(app: &str, key: &str, text: &str) -> Candidate {
    Candidate {
        source: Source::Toast,
        app_id: Some(app.into()),
        app_name: Some("Mail".into()),
        priority: Priority::Normal,
        key: key.into(),
        detail: Some(text.into()),
        absolute_count: None,
        route: Route::App { app_id: app.into(), view_id: Some("inbox".into()), params: Some(json!({"thread": 7})) },
    }
}

fn shown(d: Decision) -> Notification {
    match d {
        Decision::Deliver(n) => n,
        other => panic!("expected a notification, got {other:?}"),
    }
}

#[test]
fn nothing_is_delivered_until_the_person_turns_notifications_on() {
    let mut e = Engine::new();
    assert_eq!(e.decide(&approval("1", 1), &Prefs::default(), &away(T0)), Decision::Skip(Skip::Off));
}

#[test]
fn no_window_delivers_but_a_focused_window_does_not() {
    let mut e = Engine::new();
    // background Mini: no window at all
    let n = shown(e.decide(&approval("1", 1), &on(), &away(T0)));
    assert_eq!((n.title.as_str(), n.body.as_str()), ("Notes", "1 approval waiting"));
    // a window is open and has the keyboard
    let focused = Env { now: T0 + 1, windows: 1, focused: true, last_focused_at: T0 + 1, ..Env::default() };
    assert_eq!(e.decide(&approval("2", 2), &on(), &focused), Decision::Skip(Skip::Focused));
    // a window is open but another app has the keyboard (Mini unfocused), and it has been a while
    let unfocused = Env { now: T0 + 60_000, windows: 1, focused: false, last_focused_at: T0 + 1, ..Env::default() };
    assert!(matches!(e.decide(&approval("3", 2), &on(), &unfocused), Decision::Deliver(_) | Decision::Hold));
}

#[test]
fn leaving_mini_a_moment_ago_still_counts_as_looking() {
    let mut e = Engine::new();
    let just_left = Env { now: T0 + 2_000, windows: 1, focused: false, last_focused_at: T0, ..Env::default() };
    assert_eq!(e.decide(&approval("1", 1), &on(), &just_left), Decision::Skip(Skip::Focused));
    let later = Env { now: T0 + FOCUS_GRACE_MS + 1, ..just_left };
    assert!(matches!(e.decide(&approval("1", 1), &on(), &later), Decision::Deliver(_)));
}

#[test]
fn the_privacy_level_decides_the_text() {
    let mut e = Engine::new();
    let c = toast("dev.mini.mail", "t1", "Alice: your tax refund is ready");
    // default: glance, app name and a neutral line, never the text
    let n = shown(e.decide(&c, &on(), &away(T0)));
    assert_eq!((n.title.as_str(), n.body.as_str(), n.level), ("Mail", "1 new notification", Level::Glance));
    assert!(!n.body.contains("tax"));
    // details on
    let mut e = Engine::new();
    let with = Prefs { details: true, ..on() };
    let n = shown(e.decide(&c, &with, &away(T0)));
    assert_eq!((n.body.as_str(), n.level), ("Alice: your tax refund is ready", Level::Full));
    // the organisation says never
    let mut e = Engine::new();
    let org = Prefs { details: true, org_details: false, ..on() };
    let n = shown(e.decide(&c, &org, &away(T0)));
    assert_eq!(n.level, Level::Glance);
    assert_eq!(n.body, "1 new notification");
    // locked or presenting: nothing but "Mini"
    for env in [Env { locked: true, ..away(T0) }, Env { presenting: true, ..away(T0) }] {
        let mut e = Engine::new();
        let n = shown(e.decide(&c, &with, &env));
        assert_eq!((n.title.as_str(), n.body.as_str(), n.level), ("Mini", "Something needs you", Level::Hidden));
    }
}

#[test]
fn a_per_app_choice_overrides_the_global_one() {
    let mut e = Engine::new();
    let c = toast("dev.mini.mail", "t1", "Secret text");
    let mut p = Prefs { details: true, ..on() };
    p.apps.insert("dev.mini.mail".into(), AppPref { enabled: None, details: Some(false) });
    assert_eq!(shown(e.decide(&c, &p, &away(T0))).level, Level::Glance, "this app opted out of details");
    let mut e = Engine::new();
    let mut p = on();
    p.apps.insert("dev.mini.mail".into(), AppPref { enabled: None, details: Some(true) });
    assert_eq!(shown(e.decide(&c, &p, &away(T0))).level, Level::Full, "this app opted in");
    let mut e = Engine::new();
    let mut p = on();
    p.apps.insert("dev.mini.mail".into(), AppPref { enabled: Some(false), details: None });
    assert_eq!(e.decide(&c, &p, &away(T0)), Decision::Skip(Skip::AppMuted));
}

#[test]
fn third_party_apps_are_off_until_allowed_but_approvals_and_first_party_apps_are_on() {
    let mut e = Engine::new();
    let third = toast("com.acme.crm", "t1", "x");
    assert_eq!(e.decide(&third, &on(), &away(T0)), Decision::Skip(Skip::AppMuted));
    let mut p = on();
    p.apps.insert("com.acme.crm".into(), AppPref { enabled: Some(true), details: None });
    assert!(matches!(e.decide(&third, &p, &away(T0)), Decision::Deliver(_)));
    let mut ap = approval("1", 1);
    ap.app_id = Some("com.acme.crm".into());
    assert!(matches!(e.decide(&ap, &on(), &away(T0 + 1)), Decision::Deliver(_)), "a request from any app needs the person");
}

#[test]
fn details_are_cut_and_cleaned() {
    let mut e = Engine::new();
    let long = format!("line one\nline two\u{7}{}", "x".repeat(300));
    let c = toast("dev.mini.mail", "t1", &long);
    let n = shown(e.decide(&c, &Prefs { details: true, ..on() }, &away(T0)));
    assert!(n.body.starts_with("line one line two "));
    assert!(n.body.chars().count() <= DETAIL_MAX);
    assert!(n.body.ends_with('…'));
    assert!(!n.body.chars().any(|c| c.is_control()));
}

#[test]
fn the_same_thing_is_announced_once() {
    let mut e = Engine::new();
    let c = approval("1", 1);
    assert!(matches!(e.decide(&c, &on(), &away(T0)), Decision::Deliver(_)));
    assert_eq!(e.decide(&c, &on(), &away(T0 + 60_000)), Decision::Skip(Skip::Duplicate));
}

#[test]
fn several_approvals_become_one_notification_that_updates_in_place() {
    let mut e = Engine::new();
    let first = shown(e.decide(&approval("1", 1), &on(), &away(T0)));
    assert!(!first.replaces);
    // a second inside the update gap is held, not shown
    assert_eq!(e.decide(&approval("2", 2), &on(), &away(T0 + 2_000)), Decision::Hold);
    assert_eq!(e.decide(&approval("3", 3), &on(), &away(T0 + 4_000)), Decision::Hold);
    assert!(e.flush(&on(), &away(T0 + 5_000)).is_empty(), "still inside the gap");
    let out = e.flush(&on(), &away(T0 + MIN_UPDATE_GAP_MS + 1));
    assert_eq!(out.len(), 1);
    assert_eq!(out[0].id, first.id, "the same banner");
    assert!(out[0].replaces);
    assert_eq!(out[0].body, "3 approvals waiting");
    assert!(e.flush(&on(), &away(T0 + 60_000)).is_empty(), "delivered once");
    // after the gap a fourth replaces at once
    let n = shown(e.decide(&approval("4", 4), &on(), &away(T0 + 60_000)));
    assert_eq!((n.id.as_str(), n.replaces, n.body.as_str()), (first.id.as_str(), true, "4 approvals waiting"));
}

#[test]
fn toasts_from_one_app_coalesce_by_counting() {
    let mut e = Engine::new();
    let a = shown(e.decide(&toast("dev.mini.mail", "a", "1"), &on(), &away(T0)));
    assert_eq!(e.decide(&toast("dev.mini.mail", "b", "2"), &on(), &away(T0 + 1_000)), Decision::Hold);
    let n = shown(e.decide(&toast("dev.mini.mail", "c", "3"), &on(), &away(T0 + 20_000)));
    assert_eq!((n.id, n.body.as_str()), (a.id, "3 new notifications"));
    // another app is another banner
    let other = shown(e.decide(&toast("dev.mini.chat", "d", "4"), &on(), &away(T0 + 20_001)));
    assert!(!other.replaces);
}

#[test]
fn a_held_update_is_dropped_if_the_person_came_back() {
    let mut e = Engine::new();
    shown(e.decide(&approval("1", 1), &on(), &away(T0)));
    assert_eq!(e.decide(&approval("2", 2), &on(), &away(T0 + 1_000)), Decision::Hold);
    let back = Env { now: T0 + 12_000, windows: 1, focused: true, last_focused_at: T0 + 12_000, ..Env::default() };
    assert!(e.flush(&on(), &back).is_empty());
}

#[test]
fn resolving_the_last_request_closes_the_banner_and_the_next_one_is_new() {
    let mut e = Engine::new();
    let n = shown(e.decide(&approval("1", 1), &on(), &away(T0)));
    assert!(e.resolved(Source::Approval, None, 2).is_empty(), "others still wait: the banner stays");
    assert_eq!(e.resolved(Source::Approval, None, 0), vec![n.id.clone()]);
    let next = shown(e.decide(&approval("2", 1), &on(), &away(T0 + 1_000)));
    assert!(!next.replaces);
    assert_ne!(next.id, n.id);
}

#[test]
fn an_app_may_raise_six_banners_an_hour_and_all_apps_twenty() {
    let mut e = Engine::new();
    let mut p = on();
    p.apps.insert("dev.t.noisy".into(), AppPref { enabled: Some(true), details: None });
    // distinct groups per call: use distinct sources so nothing coalesces
    let mut delivered = 0;
    for i in 0..10 {
        let mut c = toast("dev.t.noisy", &format!("k{i}"), "x");
        // a banner that was closed does not coalesce the next: forget it
        let _ = e.resolved(Source::Toast, Some("dev.t.noisy"), 0);
        c.key = format!("k{i}");
        if matches!(e.decide(&c, &p, &away(T0 + i * 1_000)), Decision::Deliver(_)) {
            delivered += 1;
        }
    }
    assert_eq!(delivered, PER_APP_PER_HOUR);
    let c = toast("dev.t.noisy", "late", "x");
    assert_eq!(e.decide(&c, &p, &away(T0 + 30 * 60_000)), Decision::Skip(Skip::RateLimited));
    assert!(matches!(e.decide(&toast("dev.t.noisy", "later", "x"), &p, &away(T0 + HOUR_MS + 1_000)), Decision::Deliver(_)), "an hour later it is allowed again");
}

#[test]
fn the_global_limit_stops_many_apps_and_urgent_goes_beyond_it() {
    let mut e = Engine::new();
    let mut p = on();
    let mut delivered = 0;
    for i in 0..30 {
        let app = format!("dev.mini.app{i}");
        p.apps.insert(app.clone(), AppPref { enabled: Some(true), details: None });
        if matches!(e.decide(&toast(&app, &format!("g{i}"), "x"), &p, &away(T0 + i * 100)), Decision::Deliver(_)) {
            delivered += 1;
        }
    }
    assert_eq!(delivered, GLOBAL_PER_HOUR);
    let mut urgent = toast("dev.mini.urgent", "u", "x");
    urgent.priority = Priority::Urgent;
    assert!(matches!(e.decide(&urgent, &p, &away(T0 + 5_000)), Decision::Deliver(_)), "urgent has its own ceiling");
}

#[test]
fn do_not_disturb_lets_only_urgent_through() {
    let mut e = Engine::new();
    let c = approval("1", 1);
    let mini = Env { mini_dnd: true, ..away(T0) };
    assert_eq!(e.decide(&c, &on(), &mini), Decision::Skip(Skip::Dnd));
    // the mirror switch off: Mini's own Do Not Disturb is not applied to the computer
    assert!(matches!(e.decide(&c, &Prefs { dnd_mirror: false, ..on() }, &mini), Decision::Deliver(_)));
    // the operating system's is always respected where it can be read
    let mut e = Engine::new();
    let os = Env { os_dnd: Some(true), ..away(T0) };
    assert_eq!(e.decide(&c, &Prefs { dnd_mirror: false, ..on() }, &os), Decision::Skip(Skip::Dnd));
    // unknown is not on
    let mut e = Engine::new();
    assert!(matches!(e.decide(&c, &on(), &Env { os_dnd: None, ..away(T0) }), Decision::Deliver(_)));
    // urgent passes
    let mut e = Engine::new();
    let mut u = approval("2", 1);
    u.priority = Priority::Urgent;
    let n = shown(e.decide(&u, &on(), &Env { mini_dnd: true, os_dnd: Some(true), ..away(T0) }));
    assert!(n.urgent);
}

#[test]
fn a_test_notification_ignores_focus_limits_and_settings() {
    let mut e = Engine::new();
    let c = Candidate { source: Source::Test, app_id: None, app_name: Some("Mini".into()), priority: Priority::Normal, key: "test:1".into(), detail: None, absolute_count: None, route: Route::Settings };
    let busy = Env { now: T0, windows: 1, focused: true, last_focused_at: T0, mini_dnd: true, os_dnd: Some(true), ..Env::default() };
    let n = shown(e.decide(&c, &Prefs::default(), &busy));
    assert_eq!((n.title.as_str(), n.body.as_str()), ("Mini", "This is a test notification"));
    assert_eq!(e.route_of(&n.id), Some(Route::Settings));
}

#[test]
fn a_click_goes_to_the_right_place() {
    let mut e = Engine::new();
    let a = shown(e.decide(&approval("1", 1), &on(), &away(T0)));
    assert_eq!(e.route_of(&a.id), Some(Route::Requests));
    assert_eq!(Route::Requests.view_open(), json!({"appId": "core", "viewId": "requests"}));
    let t = shown(e.decide(&toast("dev.mini.mail", "t", "x"), &on(), &away(T0)));
    let r = e.route_of(&t.id).unwrap();
    assert_eq!(r.view_open(), json!({"appId": "dev.mini.mail", "viewId": "inbox", "params": {"thread": 7}}));
    assert_eq!(Route::App { app_id: "dev.mini.notes".into(), view_id: None, params: None }.view_open(), json!({"appId": "dev.mini.notes"}));
    assert_eq!(e.route_of("n999"), None, "an unknown notification goes nowhere");
}

// ---- events to candidates

fn names(app: &str) -> Option<String> {
    Some(match app {
        "dev.mini.agent" => "Agent".to_string(),
        _ => return None,
    })
}

fn ev(kind: &str, at: i64, payload: Value) -> Event {
    let mut e = Event::new(kind, payload);
    e.at = at;
    e
}

fn start(id: &str, kind: &str, priority: &str, at: i64) -> Event {
    ev("island.activity", at, json!({"v": 1, "appId": "dev.mini.agent", "op": "start", "id": id, "activity": {"id": id, "kind": kind, "title": "Refactor notes", "subtitle": "step 2", "priority": priority}}))
}

fn end(id: &str, at: i64) -> Event {
    ev("island.activity", at, json!({"v": 1, "appId": "dev.mini.agent", "op": "end", "id": id, "final": {}, "dismissAfterMs": 5000}))
}

#[test]
fn only_toasts_marked_deliver_are_candidates() {
    let t = Tracker::default();
    let plain = ev("toast", T0, json!({"appId": "dev.mini.agent", "text": "Saved", "action": null}));
    assert!(t.toast(&plain, &names).is_none());
    let marked = ev("toast", T0, json!({"appId": "dev.mini.agent", "text": "Build failed", "action": null, "deliver": true, "view": {"appId": "dev.mini.agent", "viewId": "log", "params": {"run": 3}}}));
    let c = t.toast(&marked, &names).unwrap();
    assert_eq!((c.source, c.priority, c.app_name.as_deref()), (Source::Toast, Priority::Normal, Some("Agent")));
    assert_eq!(c.route, Route::App { app_id: "dev.mini.agent".into(), view_id: Some("log".into()), params: Some(json!({"run": 3})) });
    // a view of another app is never followed
    let other = ev("toast", T0, json!({"appId": "dev.mini.agent", "text": "x", "deliver": true, "view": {"appId": "dev.other", "viewId": "v"}}));
    assert_eq!(t.toast(&other, &names).unwrap().route, Route::App { app_id: "dev.mini.agent".into(), view_id: None, params: None });
}

#[test]
fn a_new_mini_version_is_one_notification_that_opens_about() {
    let t = Tracker::default();
    let c = t.app_update(&ev("app.update.available", T0, json!({"version": "0.2.0", "url": "https://example.test/x"}))).unwrap();
    assert_eq!((c.source, c.app_id.as_deref(), c.key.as_str()), (Source::Update, None, "update:0.2.0"));
    assert_eq!(c.route.view_open(), json!({"appId": "core", "viewId": "settings", "params": {"section": "about"}}));
    assert_eq!(render(Level::Glance, &c, 1).1, "A new version of Mini is available");
    assert!(t.app_update(&ev("app.update.available", T0, json!({}))).is_none());
}

#[test]
fn failing_backups_are_one_notification_that_opens_their_row() {
    let t = Tracker::default();
    let c = t.backup_failed(&ev("backup.auto.failed", T0, json!({"reason": "folder_missing", "message": "The folder Backups is not there."}))).unwrap();
    assert_eq!(c.route.view_open(), json!({"appId": "core", "viewId": "settings", "params": {"section": "privacy", "row": "backup-auto"}}));
    assert_eq!(render(Level::Glance, &c, 1).1, "Automatic backups are not working");
    assert_eq!(render(Level::Full, &c, 1).1, "Automatic backups are not working. The folder Backups is not there.");
}

#[test]
fn high_and_urgent_activities_are_candidates_but_not_recordings() {
    let mut t = Tracker::default();
    assert!(t.activity(&start("a", "agent", "normal", T0), &names).is_empty());
    let c = t.activity(&start("b", "agent", "high", T0), &names);
    assert_eq!(c.len(), 1);
    assert_eq!((c[0].source, c[0].priority), (Source::Activity, Priority::High));
    assert_eq!(c[0].detail.as_deref(), Some("Refactor notes: step 2"));
    assert!(t.activity(&start("rec", "recording", "urgent", T0), &names).is_empty(), "the person started the recording");
    assert!(t.activity(&start("m", "media", "high", T0), &names).is_empty());
    // an update that raises the priority announces once
    let up = ev("island.activity", T0 + 1, json!({"v": 1, "appId": "dev.mini.agent", "op": "update", "id": "a", "patch": {"priority": "urgent"}}));
    assert_eq!(t.activity(&up, &names).len(), 1);
    assert!(t.activity(&up, &names).is_empty(), "not twice");
}

/// An app may use one id for its card every day (a reminder does). Each day's is told; the same card, started again by a page that
/// loaded anew, is not.
#[test]
fn a_card_with_the_same_id_the_next_day_is_told_again() {
    const DAY: i64 = 86_400_000;
    let (mut t, mut e) = (Tracker::default(), Engine::new());
    let first = t.activity(&start("reminder", "generic", "high", T0), &names).remove(0);
    assert!(matches!(e.decide(&first, &on(), &away(T0)), Decision::Deliver(_)));
    assert!(t.activity(&start("reminder", "generic", "high", T0 + 5_000), &names).is_empty(), "the same card");
    t.activity(&end("reminder", T0 + 60_000), &names);
    let second = t.activity(&start("reminder", "generic", "high", T0 + DAY), &names).remove(0);
    assert!(matches!(e.decide(&second, &on(), &away(T0 + DAY)), Decision::Deliver(_)));
    // One that only ran out never said that it ended.
    let third = t.activity(&start("reminder", "generic", "high", T0 + 2 * DAY), &names).remove(0);
    assert!(matches!(e.decide(&third, &on(), &away(T0 + 2 * DAY)), Decision::Deliver(_)));
}

#[test]
fn a_long_activity_ending_is_a_finished_task() {
    let mut t = Tracker::default();
    t.activity(&start("a", "agent", "normal", T0), &names);
    let done = t.activity(&end("a", T0 + 45_000), &names);
    assert_eq!(done.len(), 1);
    assert_eq!(done[0].source, Source::TaskDone);
    // a short one is not worth a banner
    t.activity(&start("s", "progress", "normal", T0), &names);
    assert!(t.activity(&end("s", T0 + 5_000), &names).is_empty());
    // an activity the tracker never saw start says nothing
    assert!(t.activity(&end("ghost", T0 + 99_000), &names).is_empty());
    // a long timer is not a "task"
    t.activity(&start("tm", "timer", "normal", T0), &names);
    assert!(t.activity(&end("tm", T0 + 99_000), &names).is_empty());
}

#[test]
fn the_old_island_call_needs_is_urgent_and_working_then_done_is_a_task() {
    let mut t = Tracker::default();
    let island = |state: &str, at: i64| ev("island", at, json!({"appId": "dev.mini.agent", "state": state, "text": "Review the plan", "progress": null}));
    let c = t.activity(&island("needs", T0), &names);
    assert_eq!((c.len(), c[0].priority), (1, Priority::Urgent));
    assert!(t.activity(&island("needs", T0 + 1_000), &names).is_empty(), "announced once");
    let mut t = Tracker::default();
    assert!(t.activity(&island("working", T0), &names).is_empty());
    assert_eq!(t.activity(&island("done", T0 + 60_000), &names)[0].source, Source::TaskDone);
}

#[test]
fn only_pending_requests_are_candidates() {
    let t = Tracker::default();
    let mk = |status: &str| ev("request.created", T0, json!({"request": {"id": "r1", "status": status, "appId": "dev.mini.agent", "summary": "Delete X"}}));
    let c = t.request(&mk("pending"), 3, &names, None).unwrap();
    assert_eq!((c.key.as_str(), c.absolute_count, c.route.clone()), ("req:r1", Some(3), Route::Requests));
    assert!(t.request(&mk("approved"), 1, &names, None).is_none());
}

#[test]
fn a_remote_notice_is_gated_by_this_computers_switch_and_do_not_disturb_and_hidden_while_presenting() {
    let env = away(T0);
    assert_eq!(remote_level(&on(), &env, false), Some(Level::Full), "on, nothing in the way: as the server wrote it");
    assert_eq!(remote_level(&Prefs::default(), &env, true), None, "notifications off here: never, even urgent");
    let mini_dnd = Env { mini_dnd: true, ..away(T0) };
    assert_eq!(remote_level(&on(), &mini_dnd, false), None, "Mini's Do Not Disturb");
    assert_eq!(remote_level(&on(), &mini_dnd, true), Some(Level::Full), "urgent goes through Do Not Disturb, as locally");
    assert_eq!(remote_level(&Prefs { dnd_mirror: false, ..on() }, &mini_dnd, false), Some(Level::Full), "not mirrored");
    let os_dnd = Env { os_dnd: Some(true), ..away(T0) };
    assert_eq!(remote_level(&on(), &os_dnd, false), None, "the system's Do Not Disturb");
    for env in [Env { presenting: true, ..away(T0) }, Env { locked: true, ..away(T0) }] {
        assert_eq!(remote_level(&on(), &env, false), Some(Level::Hidden), "{env:?}");
    }
    assert_eq!(render(Level::Hidden, &toast("dev.t.mail", "k", "secret"), 1), (HIDDEN_TITLE.to_string(), HIDDEN_BODY.to_string()));
}

/// A served host: a notification its delivery shows is announced once as `notification.shown` with the route to open,
/// and the announcement on the bus is not itself something to notify about.
#[tokio::test]
async fn a_shown_notification_is_announced_with_its_route_and_raises_nothing_more() {
    use std::time::Duration;
    let dir = tempfile::tempdir().unwrap();
    let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).build().unwrap().serve().await.unwrap();
    host.state.store.setting_set(ENABLED_SETTING, &json!(true)).unwrap();
    let d = host.delivery();
    let mut sink = d.subscribe();
    let mut events = host.state.events.subscribe();
    let view = json!({"appId": "dev.mini.agent", "viewId": "runs", "params": {"run": 9}});
    host.state.emit(Event::new("toast", json!({"appId": "dev.mini.agent", "text": "Saved", "deliver": true, "view": view})).for_app("dev.mini.agent"));
    let shown = tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            if let Outgoing::Show(n) = sink.recv().await.unwrap() {
                return n;
            }
        }
    })
    .await
    .expect("the toast is shown");
    let announced = tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            let ev = events.recv().await.unwrap();
            if ev.kind == SHOWN_EVENT {
                return ev;
            }
        }
    })
    .await
    .expect("it is announced");
    assert_eq!(announced.app_id, None, "not addressed to an app (ws::visible keeps it to user callers)");
    let p = Value::Object(announced.payload.clone());
    assert_eq!(p["id"], json!(shown.id));
    assert_eq!((p["title"].clone(), p["body"].clone()), (json!(shown.title), json!(shown.body)));
    assert_eq!((p["urgent"].clone(), p["count"].clone(), p["group"].clone()), (json!(false), json!(1), json!(shown.group)));
    assert_eq!(p["open"], view);
    // Longer than the settle wait and a few ticks: the announcement raised no second banner.
    let more = tokio::time::timeout(Duration::from_millis(SETTLE_MS as u64 + 1_500), async {
        loop {
            if let Outgoing::Show(n) = sink.recv().await.unwrap() {
                return n;
            }
        }
    })
    .await;
    assert!(more.is_err(), "nothing more was shown: {more:?}");
}

// ---------------------------------------------------------------- who the decision runs for

/// A delivery on a built (not served) host of `role` with notifications on: no runtime runs it, so a test feeds it
/// events and passes the settle time to `tick_at`.
fn delivery_on(role: &str) -> (tempfile::TempDir, Delivery) {
    delivery_with(role, Some(true))
}

/// A delivery on a built host of `role` with `notifications.enabled` stored as `enabled` (`None`: never set).
fn delivery_with(role: &str, enabled: Option<bool>) -> (tempfile::TempDir, Delivery) {
    let dir = tempfile::tempdir().unwrap();
    let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).role(role).build().unwrap();
    if let Some(on) = enabled {
        host.state.store.setting_set(ENABLED_SETTING, &json!(on)).unwrap();
    }
    let d = Delivery::new(host.state.clone(), Background::new(host.state.clone(), host.services.clone()));
    (dir, d)
}

fn delivered_toast() -> Event {
    let view = json!({"appId": "dev.mini.agent", "viewId": "runs"});
    Event::new("toast", json!({"appId": "dev.mini.agent", "text": "Build failed", "deliver": true, "view": view})).for_app("dev.mini.agent")
}

/// The `notification.shown` events on `events` so far.
fn announced(events: &mut broadcast::Receiver<Arc<Event>>) -> Vec<Arc<Event>> {
    std::iter::from_fn(|| events.try_recv().ok()).filter(|e| e.kind == SHOWN_EVENT).collect()
}

/// The toast fed in, and the settle time passed.
fn toast_settles(d: &Delivery) {
    d.handle_event(&delivered_toast());
    d.tick_at(now_ms() + SETTLE_MS);
}

#[test]
fn a_headless_host_with_a_remote_reader_announces_a_notification() {
    let (_dir, d) = delivery_on("server");
    assert_eq!(d.core.out.receiver_count(), 0, "no notifier of its own");
    let mut events = d.events();
    let _reader = d.remote_reader();
    toast_settles(&d);
    let shown = announced(&mut events);
    assert_eq!(shown.len(), 1, "{shown:?}");
    let p = Value::Object(shown[0].payload.clone());
    let keys: HashSet<&str> = p.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(keys, HashSet::from(["id", "title", "body", "urgent", "count", "group", "open"]), "the Task 11 payload");
    assert_eq!((p["urgent"].clone(), p["count"].clone()), (json!(false), json!(1)));
    assert_eq!(p["open"], json!({"appId": "dev.mini.agent", "viewId": "runs"}));
    assert_eq!(shown[0].app_id, None, "addressed to user callers, not to the app");
}

#[test]
fn a_headless_host_with_no_reader_tracks_nothing() {
    let (_dir, d) = delivery_on("server");
    let mut events = d.events();
    d.handle_event(&delivered_toast());
    assert!(d.inner().waiting.is_empty(), "nothing waits");
    d.tick_at(now_ms() + SETTLE_MS);
    assert!(announced(&mut events).is_empty());
}

#[test]
fn a_remote_reader_leaving_stops_the_decision() {
    let (_dir, d) = delivery_on("server");
    let mut events = d.events();
    let reader = d.remote_reader();
    let second = d.remote_reader();
    assert_eq!(d.remote_readers(), 2);
    drop(second);
    d.handle_event(&delivered_toast());
    assert_eq!(d.inner().waiting.len(), 1, "one reader left is still a reader");
    d.tick_at(now_ms() + SETTLE_MS);
    assert_eq!(announced(&mut events).len(), 1);
    drop(reader);
    assert_eq!(d.remote_readers(), 0);
    d.handle_event(&ev("toast", now_ms(), json!({"appId": "dev.mini.agent", "text": "Another", "deliver": true})));
    assert!(d.inner().waiting.is_empty(), "back to the early return");
    d.tick_at(now_ms() + SETTLE_MS);
    assert!(announced(&mut events).is_empty());
}

#[test]
fn a_desktop_host_with_a_remote_reader_shows_a_notification_once() {
    for with_reader in [false, true] {
        let (_dir, d) = delivery_on("desktop");
        let mut sink = d.subscribe();
        let mut events = d.events();
        let _reader = with_reader.then(|| d.remote_reader());
        toast_settles(&d);
        let shows = std::iter::from_fn(|| sink.try_recv().ok()).filter(|o| matches!(o, Outgoing::Show(_))).count();
        assert_eq!(shows, 1, "one native notice (reader: {with_reader})");
        assert_eq!(announced(&mut events).len(), 1, "one announcement (reader: {with_reader})");
    }
}

// ---------------------------------------------------------------- the not-set default follows the role

#[test]
fn a_headless_host_with_no_setting_announces_to_a_remote_reader() {
    let (_dir, d) = delivery_with("server", None);
    let mut events = d.events();
    let _reader = d.remote_reader();
    toast_settles(&d);
    assert_eq!(announced(&mut events).len(), 1, "not set counts as on for a headless host's remote readers");
    assert_eq!(d.status()["supported"], json!(false), "still no local notifier");
    assert_eq!(d.status()["enabled"], json!(true), "the effective remote default");
}

#[test]
fn a_headless_host_with_notifications_set_off_announces_nothing() {
    let (_dir, d) = delivery_with("server", Some(false));
    let mut events = d.events();
    let _reader = d.remote_reader();
    toast_settles(&d);
    assert!(announced(&mut events).is_empty(), "an explicit false turns it off");
    assert_eq!(d.status()["enabled"], json!(false));
}

#[test]
fn a_headless_host_with_a_non_boolean_setting_announces_nothing() {
    // The settings API stores any JSON value for this key; only a stored `true` turns it on.
    for stored in [json!("true"), json!(1), json!({})] {
        let (_dir, d) = delivery_with("server", None);
        d.core.state.store.setting_set(ENABLED_SETTING, &stored).unwrap();
        let mut events = d.events();
        let _reader = d.remote_reader();
        toast_settles(&d);
        assert!(announced(&mut events).is_empty(), "{stored} counts as off");
        assert_eq!(d.status()["enabled"], json!(false), "{stored} counts as off");
    }
}

#[test]
fn a_desktop_host_with_no_setting_shows_nothing() {
    let (_dir, d) = delivery_with("desktop", None);
    let mut sink = d.subscribe();
    let mut events = d.events();
    let _reader = d.remote_reader();
    toast_settles(&d);
    assert_eq!(std::iter::from_fn(|| sink.try_recv().ok()).filter(|o| matches!(o, Outgoing::Show(_))).count(), 0);
    assert!(announced(&mut events).is_empty(), "a desktop stays off until the person turns it on");
    assert_eq!(d.status()["enabled"], json!(false));
}

#[test]
fn a_headless_host_with_no_reader_does_nothing() {
    let (_dir, d) = delivery_with("server", None);
    let mut events = d.events();
    d.handle_event(&delivered_toast());
    assert!(d.inner().waiting.is_empty(), "nothing waits");
    d.tick_at(now_ms() + SETTLE_MS);
    assert!(announced(&mut events).is_empty());
}

#[test]
fn the_runtime_has_no_timer_until_something_waits_and_a_reader_or_sink_decides() {
    let (_dir, d) = delivery_on("server");
    assert_eq!(d.next_wake(), None, "idle: no timer");
    d.handle_event(&delivered_toast());
    assert_eq!(d.next_wake(), None, "nothing decides: nothing waits, no timer");
    let reader = d.remote_reader();
    let before = now_ms();
    d.handle_event(&delivered_toast());
    let at = d.next_wake().expect("a remote reader alone arms the timer (headless relay hosts deliver)");
    assert!(at >= before + SETTLE_MS && at <= now_ms() + SETTLE_MS, "exactly when the candidate settles");
    d.tick_at(at);
    assert_eq!(d.next_wake(), None, "settled: back to no timer");
    drop(reader);
}

#[test]
fn a_held_live_update_arms_the_timer_for_its_release() {
    let mut e = Engine::new();
    assert_eq!(e.next_flush_at(), None);
    shown(e.decide(&approval("1", 1), &on(), &away(T0)));
    assert_eq!(e.next_flush_at(), None, "shown, nothing held");
    assert_eq!(e.decide(&approval("2", 2), &on(), &away(T0 + 2_000)), Decision::Hold);
    let at = e.next_flush_at().expect("held: the runtime must wake for it even if nothing else arrives");
    assert_eq!(at, T0 + MIN_UPDATE_GAP_MS, "one gap after the last shown update");
    assert!(e.flush(&on(), &away(at - 1)).is_empty());
    assert_eq!(e.flush(&on(), &away(at)).len(), 1, "flush releases it exactly then");
    assert_eq!(e.next_flush_at(), None);
}

#[tokio::test]
async fn attaching_a_sink_or_reader_wakes_the_runtime() {
    let (_dir, d) = delivery_on("server");
    let wait = || tokio::time::timeout(std::time::Duration::from_millis(200), d.core.wake.notified());
    assert!(wait().await.is_err(), "idle");
    let _rx = d.subscribe();
    assert!(wait().await.is_ok(), "subscribe pokes");
    let _reader = d.remote_reader();
    assert!(wait().await.is_ok(), "a remote reader pokes");
}

// ---------------------------------------------------------------- Labs Stain: the hint on an approval's notification

const STAIN_RAW: &str = "refunds@claims.example";
const STAIN_HINT: &str = "Carries a value from harbourferries.example";

/// A pending agent send whose input carries a value a page showed (the host's `detail.stain` with `values`).
fn stained_request(summary: &str) -> mini_contract::ApprovalRequest {
    let site = "harbourferries.example";
    let detail = json!({
        "input": { "to": STAIN_RAW },
        "stain": { "from": [site], "foundBy": "host", "values": [{ "kind": "address", "value": STAIN_RAW, "at": "to", "from": [site] }] },
    });
    let actor = mini_contract::Actor::Agent { app_id: "dev.mini.agent".into(), run_id: "run_1".into() };
    crate::dispatch::new_request(mini_contract::RequestKind::Action, &actor, Some("dev.mini.agent"), Some("mail.send.v1"), None, summary.into(), detail, mini_contract::Risk::Medium, None)
}

#[test]
fn an_approvals_detail_ends_in_the_stain_hint_whole_and_only_details_show_it() {
    let t = Tracker::default();
    let r = stained_request("Send the claim form");
    let ev = Event::new("request.created", json!({ "request": r }));
    let c = t.request(&ev, 1, &names, Some(STAIN_HINT)).unwrap();
    assert_eq!(c.detail.as_deref(), Some(format!("Send the claim form · {STAIN_HINT}").as_str()));
    // A long summary gives way: the hint is never cut, and the whole detail stays within its limit.
    let long = Event::new("request.created", json!({ "request": stained_request(&"Send it ".repeat(30)) }));
    let d = t.request(&long, 1, &names, Some(STAIN_HINT)).unwrap().detail.unwrap();
    assert!(d.ends_with(&format!(" · {STAIN_HINT}")) && d.chars().count() <= DETAIL_MAX, "{d}");
    // Without the hint (lab off), the summary as before.
    assert_eq!(t.request(&ev, 1, &names, None).unwrap().detail.as_deref(), Some("Send the claim form"));
    // Details off: the neutral line, no site; locked or presenting: nothing.
    let n = shown(Engine::new().decide(&c, &on(), &away(T0)));
    assert_eq!((n.body.as_str(), n.level), ("1 approval waiting", Level::Glance));
    let n = shown(Engine::new().decide(&c, &Prefs { details: true, ..on() }, &away(T0)));
    assert!(n.body.ends_with(STAIN_HINT) && !n.body.contains(STAIN_RAW), "{}", n.body);
    let n = shown(Engine::new().decide(&c, &Prefs { details: true, ..on() }, &Env { presenting: true, ..away(T0) }));
    assert!(!n.body.contains("Carries"));
}

#[test]
fn the_stain_hint_reaches_an_approvals_notification_only_with_the_lab_on() {
    for lab in [true, false] {
        let (_dir, d) = delivery_on("server");
        let state = d.core.state.clone();
        state.store.setting_set(DETAILS_SETTING, &json!(true)).unwrap();
        state.store.kv_set("core:app-settings", crate::stain_origins::AGENT_APP, &json!({ crate::stain_origins::LAB_KEY: lab })).unwrap();
        crate::stain_origins::settings_changed(&state, crate::stain_origins::AGENT_APP);
        let r = stained_request("Send the claim form");
        state.store.request_insert(&r).unwrap();
        let mut events = d.events();
        let _reader = d.remote_reader();
        d.handle_event(&Event::new("request.created", json!({ "request": r })));
        d.tick_at(now_ms() + SETTLE_MS);
        let shown = announced(&mut events);
        assert_eq!(shown.len(), 1, "{shown:?}");
        let body = shown[0].payload["body"].as_str().unwrap().to_string();
        assert!(!body.contains(STAIN_RAW), "{body}");
        if lab {
            assert_eq!(body, format!("Send the claim form · {STAIN_HINT}"));
        } else {
            assert_eq!(body, "Send the claim form");
        }
    }
}
