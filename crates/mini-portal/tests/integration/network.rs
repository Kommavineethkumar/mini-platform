//! The people network (docs/superpowers/specs/2026-11-19-people-network-design.md): who may see it, what it counts, and
//! which task titles it shows.

use crate::common;
use common::*;
use serde_json::{json, Value};

fn bot<'a>(net: &'a Value, address: &str) -> &'a Value {
    net["bots"].as_array().unwrap().iter().find(|b| b["address"] == address).unwrap()
}

#[test]
fn the_network_counts_every_task_but_titles_only_what_the_caller_reads() {
    let p = start();
    let c = crew(&p);
    let (org, rahul) = (c.w.org.clone(), c.rahul_id.clone());
    // Priya hands work to Rahul's bot, which needs the org to share bots (the org setting people turn on).
    p.ok(p.patch(&format!("/orgs/{org}"), &c.w.op, json!({"sharedBots": true})));
    let (triage, writer) = (format!("bot:{rahul}/triage"), format!("bot:{rahul}/writer"));
    for (a, name) in [(&triage, "Triage"), (&writer, "Writer")] {
        p.ok(p.put(&format!("/orgs/{org}/bots/members"), &c.rahul, json!({"address": a, "name": name, "workspaceId": c.w.eng, "acceptsFrom": "org"})));
    }
    let tasks = format!("/workspaces/{}/tasks", c.w.eng);
    // the lead bot splits a part off for the writer, which starts on it
    let lead = p.ok(p.post(&tasks, &c.priya, json!({"title": "Plan the launch", "assignee": triage})))["task"]["id"].as_str().unwrap().to_string();
    let part = p.ok(p.post(&tasks, &c.rahul, json!({"title": "Part one", "assignee": writer, "parentId": lead, "as": triage})))["task"]["id"].as_str().unwrap().to_string();
    for (from, to) in [("queued", "claimed"), ("claimed", "running")] {
        p.ok(p.post(&format!("/tasks/{part}/work"), &c.rahul, json!({"from": from, "to": to, "host": "h"})));
    }

    let net = p.ok(p.get(&format!("/orgs/{org}/network"), &c.rahul));
    assert_eq!(net["canManage"], false, "a plain member does not manage reporting lines");
    assert!(net["people"].as_array().unwrap().iter().any(|m| m["userId"] == rahul.as_str()));
    let w = bot(&net, &writer);
    assert_eq!((w["work"]["running"].as_u64(), w["workspaceName"].as_str()), (Some(1), Some("Engineering")));
    assert_eq!(w["score"]["explain"].as_str().map(|s| !s.is_empty()), Some(true));
    let links = net["links"].as_array().unwrap();
    assert_eq!(links.len(), 1);
    let l = &links[0];
    assert_eq!((l["from"].as_str(), l["to"].as_str(), l["kind"].as_str()), (Some(triage.as_str()), Some(writer.as_str()), Some("delegates")));
    assert_eq!((l["live"].as_bool(), l["state"].as_str(), l["count90"].as_u64()), (Some(true), Some("running"), Some(1)));
    assert_eq!(l["latest"]["title"], "Part one");
    assert_eq!(w["recent"][0]["title"], "Part one");
    assert!(bot(&net, &triage)["badges"].as_array().unwrap().iter().any(|b| b["id"] == "team_player" && b["earned"] == true));

    // olga is not in Engineering: the same counts and link, but no titles and no places
    let theirs = p.ok(p.get(&format!("/orgs/{org}/network"), &c.outsider));
    let w = bot(&theirs, &writer);
    assert_eq!(w["work"]["running"], 1);
    assert_eq!(w["recent"], json!([]));
    assert_eq!(w["worksOn"], json!([]));
    assert_eq!(theirs["links"][0]["live"], true);
    assert_eq!(theirs["links"][0]["latest"], Value::Null);

    // the operator may move reporting lines
    assert_eq!(p.ok(p.get(&format!("/orgs/{org}/network"), &c.w.op))["canManage"], true);
}

#[test]
fn guests_and_strangers_cannot_see_the_network() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    assert_eq!(p.get(&format!("/orgs/{org}/network"), &c.lena).0, 403, "guests");
    let (stranger, _) = p.register("stranger@else.test", "Stranger", None);
    let r = p.get(&format!("/orgs/{org}/network"), &stranger).0;
    assert!(r == 403 || r == 404, "not a member: {r}");
}

#[test]
fn the_network_lists_the_bots_the_register_lists() {
    let p = start();
    let c = crew(&p);
    let (org, rahul) = (c.w.org.clone(), c.rahul_id.clone());
    let open = |on: bool| p.ok(p.patch(&format!("/orgs/{org}"), &c.w.op, json!({"sharedBots": on})));
    open(true);
    let kinds = [("mine", "owner", "ask"), ("team", "team", "ask"), ("all", "org", "ask"), ("busy", "org", "never")];
    for (id, from, colleagues) in kinds {
        let body = json!({"address": format!("bot:{rahul}/{id}"), "name": id, "acceptsFrom": from, "colleagues": colleagues});
        p.ok(p.put(&format!("/orgs/{org}/bots/members"), &c.rahul, body));
    }
    let names = |path: &str, who: &str| {
        let v = p.ok(p.get(&format!("/orgs/{org}/{path}"), who));
        let mut n: Vec<String> = v["bots"].as_array().unwrap().iter().map(|b| b["name"].as_str().unwrap().to_string()).collect();
        n.sort();
        n
    };
    assert_eq!(names("network", &c.rahul), ["all", "busy", "mine", "team"], "their own, all of them");
    assert_eq!(names("network", &c.priya), ["all", "team"], "a teammate");
    assert_eq!(names("network", &c.outsider), ["all"], "someone of another team");
    for who in [&c.rahul, &c.priya, &c.outsider] {
        assert_eq!(names("network", who), names("bots/members", who));
    }
    open(false);
    assert_eq!(names("network", &c.priya), Vec::<String>::new(), "bots are not shared");
    assert_eq!(names("network", &c.rahul).len(), 4);
}
