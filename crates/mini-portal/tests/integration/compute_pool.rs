//! Shared compute pool (Prompt 53): two teams share one scarce runner pool without blocking each other or inheriting access.

use crate::common;
use common::*;
use serde_json::{json, Value};
use std::time::Duration;

struct Fx {
    p: TestPortal,
    owner: String,
    owner_org: String,
    alice: String,
    team_a: String,
    bob: String,
    team_b: String,
}

fn org(p: &TestPortal, token: &str, name: &str, slug: &str) -> String {
    p.ok(p.post("/orgs", token, json!({"name": name, "slug": slug})))["org"]["id"].as_str().unwrap().to_string()
}

fn fx() -> Fx {
    fixture_portal(start())
}

fn fixture_portal(p: TestPortal) -> Fx {
    let (owner, _) = p.register("ops@pool.test", "Ops", None);
    let (alice, _) = p.register("alice@a.test", "Alice", None);
    let (bob, _) = p.register("bob@b.test", "Bob", None);
    let owner_org = org(&p, &owner, "Pool Co", "poolco");
    let team_a = org(&p, &alice, "Team A", "team-a");
    let team_b = org(&p, &bob, "Team B", "team-b");
    Fx { p, owner, owner_org, alice, team_a, bob, team_b }
}

impl Fx {
    fn pool(&self, max_queue: i64, lease_ms: i64, a: (i64, i64), b: (i64, i64)) -> String {
        let made = self.p.ok(self.p.post(&format!("/orgs/{}/compute/pools", self.owner_org), &self.owner, json!({"name": "Shared", "maxQueue": max_queue, "leaseMs": lease_ms})));
        let id = made["pool"]["id"].as_str().unwrap().to_string();
        for (team, (conc, queued)) in [(&self.team_a, a), (&self.team_b, b)] {
            self.p.ok(self.p.put(&format!("/compute/pools/{id}/grants"), &self.owner, json!({"team": team, "maxConcurrent": conc, "maxQueued": queued})));
        }
        id
    }
    fn runner(&self, pool: &str, name: &str) -> (String, String) {
        let r = self.p.ok(self.p.post(&format!("/compute/pools/{pool}/runners"), &self.owner, json!({"name": name})));
        (r["runner"]["id"].as_str().unwrap().to_string(), r["runner"]["token"].as_str().unwrap().to_string())
    }
    fn submit(&self, who: &str, team: &str, pool: &str, n: i64) -> Resp {
        self.p.post(&format!("/orgs/{team}/compute/pools/{pool}/jobs"), who, json!({"kind": "data.summarize", "input": {"values": [n, 1], "op": "sum"}}))
    }
    fn job(&self, who: &str, team: &str, id: &str) -> Value {
        self.p.ok(self.p.get(&format!("/orgs/{team}/compute/jobs/{id}"), who))["job"].clone()
    }
    fn claim(&self, token: &str) -> Value {
        self.p.ok(self.p.post("/compute/runner/claim", token, json!({})))
    }
    fn finish(&self, token: &str, job: &Value) -> Resp {
        let result = mini_portal::compute_pool::run_fixture(job["kind"].as_str().unwrap(), &job["input"]).unwrap();
        self.p.post(&format!("/compute/runner/jobs/{}/finish", job["id"].as_str().unwrap()), token, json!({"leaseToken": job["leaseToken"], "result": result}))
    }
    fn clean(&self, token: &str, job_id: &str) -> Resp {
        self.p.post(&format!("/compute/runner/jobs/{job_id}/clean"), token, json!({}))
    }
    /// Claims, runs and wipes one job; returns the job id.
    fn serve(&self, token: &str) -> String {
        let c = self.claim(token);
        let job = &c["job"];
        assert!(job.is_object(), "nothing to serve: {c}");
        self.p.ok(self.finish(token, job));
        let id = job["id"].as_str().unwrap().to_string();
        self.p.ok(self.clean(token, &id));
        id
    }
}

#[test]
fn a_pool_takes_data_jobs_and_the_mock_provider_only() {
    let f = fx();
    let pool = f.pool(6, 60_000, (1, 3), (1, 3));
    // the runner shows what it accepts and what it never takes
    let (_, tok) = f.runner(&pool, "r1");
    let me = f.p.ok(f.p.get("/compute/runner", &tok));
    assert_eq!(me["runner"]["accepts"].as_array().unwrap().len(), 2);
    assert!(me["runner"]["refuses"].to_string().contains("remote shells"));
    assert!(me["runner"]["refuses"].to_string().contains("private memories"));
    // a runner cannot be registered, or re-advertised, for a shell
    assert_eq!(f.p.post(&format!("/compute/pools/{pool}/runners"), &f.owner, json!({"name": "x", "kinds": ["shell.exec"]})).0, 400);
    assert_eq!(f.p.put("/compute/runner/kinds", &tok, json!({"kinds": ["repo.clone"]})).0, 400);
    // a job names no shell, repository, memory or personal host: the kind and every field are checked
    let url = format!("/orgs/{}/compute/pools/{pool}/jobs", f.team_a);
    for body in [
        json!({"kind": "shell.exec", "input": {"command": "ls"}}),
        json!({"kind": "data.summarize", "input": {"values": [1], "op": "sum", "command": "ls"}}),
        json!({"kind": "data.summarize", "input": {"values": [1], "op": "sum", "repo": "git@private"}}),
        json!({"kind": "mock.complete", "input": {"prompt": "hi", "memory": "private"}}),
        json!({"kind": "mock.complete", "input": {"prompt": "hi"}, "fallback": "personal-host"}),
        json!({"kind": "data.summarize", "input": {"values": [], "op": "sum"}}),
    ] {
        assert_eq!(f.p.post(&url, &f.alice, body.clone()).0, 400, "{body}");
    }
    let ok = f.p.ok(f.p.post(&url, &f.alice, json!({"kind": "mock.complete", "input": {"prompt": "hello shared world"}})));
    assert_eq!(ok["job"]["state"], "queued");
}

#[test]
fn admission_is_fair_under_a_burst_and_each_team_keeps_its_queue_share() {
    let f = fx();
    let pool = f.pool(6, 60_000, (1, 4), (1, 2));
    // shares may not add up to more than the queue holds
    assert_eq!(f.p.put(&format!("/compute/pools/{pool}/grants"), &f.owner, json!({"team": f.team_b, "maxConcurrent": 1, "maxQueued": 3})).0, 409);

    // team A bursts: four are admitted, the fifth is told to wait (429 with a hint), none of it touches B's share
    let a: Vec<String> = (0..4).map(|i| f.p.ok(f.submit(&f.alice, &f.team_a, &pool, i))["job"]["id"].as_str().unwrap().to_string()).collect();
    let (code, body) = f.submit(&f.alice, &f.team_a, &pool, 9);
    assert_eq!(code, 429, "{body}");
    assert!(body.to_string().contains("retryAfterMs"), "{body}");
    // team B, arriving after the burst, is admitted at once
    let b: Vec<String> = (0..2).map(|i| f.p.ok(f.submit(&f.bob, &f.team_b, &pool, i))["job"]["id"].as_str().unwrap().to_string()).collect();
    assert_eq!(f.submit(&f.bob, &f.team_b, &pool, 7).0, 429);
    // the position is the team's own: B's second job waits behind B's first only
    assert_eq!(f.job(&f.bob, &f.team_b, &b[1])["ahead"], 1);

    // one scarce runner serves the teams in turn: B does not wait for A's whole burst
    let (_, tok) = f.runner(&pool, "only");
    let order: Vec<String> = (0..6).map(|_| f.serve(&tok)).collect();
    assert_eq!(order, vec![a[0].clone(), b[0].clone(), a[1].clone(), b[1].clone(), a[2].clone(), a[3].clone()]);
    assert_eq!(f.job(&f.alice, &f.team_a, &a[3])["result"]["value"], 4.0);
    assert_eq!(f.claim(&tok)["reason"], "no_work");
}

#[test]
fn a_team_at_its_concurrency_limit_does_not_hold_back_the_other() {
    let f = fx();
    let pool = f.pool(8, 60_000, (1, 4), (1, 4));
    for i in 0..3 {
        f.p.ok(f.submit(&f.alice, &f.team_a, &pool, i));
    }
    let (_, r1) = f.runner(&pool, "r1");
    let (_, r2) = f.runner(&pool, "r2");
    let first = f.claim(&r1);
    assert!(first["job"].is_object());
    // A holds its one slot, so the second runner has nothing to take while only A is waiting
    assert_eq!(f.claim(&r2)["reason"], "no_work");
    // B shows up: the second runner takes B's job, not A's second
    let b = f.p.ok(f.submit(&f.bob, &f.team_b, &pool, 5))["job"]["id"].as_str().unwrap().to_string();
    let second = f.claim(&r2);
    assert_eq!(second["job"]["id"], b.as_str());
    // a runner holding a job cannot claim another
    assert_eq!(f.p.post("/compute/runner/claim", &r1, json!({})).0, 409);
}

#[test]
fn a_run_sees_only_its_own_input_and_one_team_cannot_read_the_others() {
    let f = fx();
    let pool = f.pool(6, 60_000, (2, 3), (2, 3));
    let a = f.p.ok(f.submit(&f.alice, &f.team_a, &pool, 11))["job"]["id"].as_str().unwrap().to_string();
    f.p.ok(f.submit(&f.bob, &f.team_b, &pool, 22));
    let (_, r1) = f.runner(&pool, "r1");
    let (_, r2) = f.runner(&pool, "r2");
    let c1 = f.claim(&r1);
    let c2 = f.claim(&r2);
    // each run gets its approved input, its own lease and scratch name; nothing names a team, an org or a user
    assert_eq!(c1["job"]["input"], json!({"values": [11, 1], "op": "sum"}));
    assert_eq!(c2["job"]["input"], json!({"values": [22, 1], "op": "sum"}));
    assert_ne!(c1["job"]["scratch"], c2["job"]["scratch"]);
    for secret in [f.team_a.as_str(), f.team_b.as_str(), "alice", "bob", "team-a", "team-b"] {
        assert!(!c1.to_string().contains(secret) && !c2.to_string().contains(secret), "claim leaks {secret}");
    }
    // another runner's lease token opens nothing, and neither does a lapsed or forged one
    let (id1, id2) = (c1["job"]["id"].as_str().unwrap(), c2["job"]["id"].as_str().unwrap());
    assert_eq!(f.p.post(&format!("/compute/runner/jobs/{id1}/heartbeat"), &r2, json!({"leaseToken": c1["job"]["leaseToken"]})).0, 409);
    assert_eq!(f.p.post(&format!("/compute/runner/jobs/{id1}/heartbeat"), &r1, json!({"leaseToken": c2["job"]["leaseToken"]})).0, 409);
    assert_eq!(f.p.post(&format!("/compute/runner/jobs/{id2}/finish"), &r1, json!({"leaseToken": c1["job"]["leaseToken"], "result": {}})).0, 409);
    assert_eq!(f.p.post(&format!("/compute/runner/jobs/{id1}/clean"), &r2, json!({})).0, 409);
    // a runner token is not a person's and a person's is not a runner's
    assert_eq!(f.p.get(&format!("/orgs/{}/compute/jobs", f.team_a), &r1).0, 401);
    assert_eq!(f.p.get("/compute/runner", &f.alice).0, 401);
    assert_eq!(f.p.get("/compute/runner", &f.owner).0, 401);
    assert_eq!(f.p.get(&format!("/orgs/{}", f.team_a), &r1).0, 401);

    // team B cannot read or cancel team A's job, even by id, nor use team A's org path
    assert_eq!(f.p.get(&format!("/orgs/{}/compute/jobs/{a}", f.team_b), &f.bob).0, 404);
    assert_eq!(f.p.post(&format!("/orgs/{}/compute/jobs/{a}/cancel", f.team_b), &f.bob, json!({})).0, 404);
    assert_eq!(f.p.get(&format!("/orgs/{}/compute/jobs", f.team_a), &f.bob).0, 404);
    assert_eq!(f.p.post(&format!("/orgs/{}/compute/pools/{pool}/jobs", f.team_a), &f.bob, json!({"kind": "mock.complete", "input": {"prompt": "x"}})).0, 404);
    // the lists are per team
    let la = f.p.ok(f.p.get(&format!("/orgs/{}/compute/jobs", f.team_a), &f.alice));
    assert_eq!(la["jobs"].as_array().unwrap().len(), 1);
    assert!(!la.to_string().contains(id2), "team A sees only its own job");
    // the pool owner sees counts per team, never an input or a result; a team sees its own share and the pool's depth
    f.p.ok(f.finish(&r1, &c1["job"]));
    let owned = f.p.ok(f.p.get(&format!("/orgs/{}/compute/pools", f.owner_org), &f.owner));
    let text = owned["owned"].to_string();
    assert!(text.contains("\"done\":1") && !text.contains("\"values\"") && !text.contains("\"value\""), "{text}");
    let mine = f.p.ok(f.p.get(&format!("/orgs/{}/compute/pools", f.team_b), &f.bob));
    assert!(mine["owned"].as_array().unwrap().is_empty());
    assert_eq!(mine["granted"][0]["share"]["maxQueued"], 3);
    assert!(!mine.to_string().contains("Team A"));
    // a team without a grant does not even learn the pool exists; a non-admin cannot run it
    let (carol, _) = f.p.register("carol@c.test", "Carol", None);
    let team_c = org(&f.p, &carol, "Team C", "team-c");
    assert_eq!(f.p.post(&format!("/orgs/{team_c}/compute/pools/{pool}/jobs"), &carol, json!({"kind": "mock.complete", "input": {"prompt": "x"}})).0, 404);
    assert_eq!(f.p.post(&format!("/compute/pools/{pool}/runners"), &f.alice, json!({"name": "mine"})).0, 404);
    assert_eq!(f.p.put(&format!("/compute/pools/{pool}/grants"), &f.alice, json!({"team": f.team_a, "maxConcurrent": 9, "maxQueued": 1})).0, 404);
}

#[test]
fn cleanup_is_required_between_jobs() {
    let f = fx();
    let pool = f.pool(6, 60_000, (1, 3), (1, 3));
    let j1 = f.p.ok(f.submit(&f.alice, &f.team_a, &pool, 1))["job"]["id"].as_str().unwrap().to_string();
    f.p.ok(f.submit(&f.alice, &f.team_a, &pool, 2));
    let (_, tok) = f.runner(&pool, "r");
    let c = f.claim(&tok);
    assert!(f.p.ok(f.p.get("/compute/runner", &tok))["runner"]["needsCleanup"].as_bool().unwrap());
    f.p.ok(f.finish(&tok, &c["job"]));
    // done, but the scratch space is not yet attested wiped: nothing more is handed out
    assert_eq!(f.job(&f.alice, &f.team_a, &j1)["state"], "done");
    assert_eq!(f.job(&f.alice, &f.team_a, &j1)["cleanedUp"], false);
    assert_eq!(f.claim(&tok)["reason"], "cleanup_pending");
    // it cannot attest for a job it never held
    assert_eq!(f.clean(&tok, "job_nope").0, 409);
    f.p.ok(f.clean(&tok, &j1));
    assert_eq!(f.job(&f.alice, &f.team_a, &j1)["cleanedUp"], true);
    assert!(f.claim(&tok)["job"].is_object());
}

#[test]
fn a_draining_runner_finishes_what_it_holds_and_takes_nothing_new() {
    let f = fx();
    let pool = f.pool(6, 60_000, (2, 3), (2, 3));
    // no runner at all: the job waits and says so; it is not run anywhere else
    let id = f.p.ok(f.submit(&f.alice, &f.team_a, &pool, 1))["job"]["id"].as_str().unwrap().to_string();
    assert_eq!(f.job(&f.alice, &f.team_a, &id)["waiting"], "no_eligible_runner");
    f.p.ok(f.submit(&f.alice, &f.team_a, &pool, 2));
    let (rid, tok) = f.runner(&pool, "r");
    assert_eq!(f.job(&f.alice, &f.team_a, &id)["waiting"], Value::Null);
    let held = f.claim(&tok);
    // the pool owner drains it mid-job: draining, not drained
    let d = f.p.ok(f.p.post(&format!("/compute/pools/{pool}/runners/{rid}/drain"), &f.owner, json!({})));
    assert_eq!(d["runner"]["status"], "draining");
    assert!(f.p.ok(f.p.post("/compute/runner/claim", &tok, json!({})))["job"].is_null());
    f.p.ok(f.finish(&tok, &held["job"]));
    f.p.ok(f.clean(&tok, held["job"]["id"].as_str().unwrap()));
    let me = f.p.ok(f.p.get("/compute/runner", &tok));
    assert_eq!(me["runner"]["status"], "drained");
    assert_eq!(f.claim(&tok)["reason"], "drained");
    // the second job has no eligible runner again and waits
    let jobs = f.p.ok(f.p.get(&format!("/orgs/{}/compute/jobs", f.team_a), &f.alice));
    assert!(jobs["jobs"].as_array().unwrap().iter().any(|j| j["waiting"] == "no_eligible_runner"));
    // an idle runner drains itself at once
    let (_, t2) = f.runner(&pool, "r2");
    assert_eq!(f.p.ok(f.p.post("/compute/runner/drain", &t2, json!({})))["runner"]["status"], "drained");

    // a draining pool admits nothing new, but its queue is still served
    let (_, t3) = f.runner(&pool, "r3");
    f.p.ok(f.p.post(&format!("/compute/pools/{pool}/status"), &f.owner, json!({"status": "draining"})));
    assert_eq!(f.submit(&f.bob, &f.team_b, &pool, 3).0, 409);
    f.serve(&t3);
    f.p.ok(f.p.post(&format!("/compute/pools/{pool}/status"), &f.owner, json!({"status": "open"})));
    f.p.ok(f.submit(&f.bob, &f.team_b, &pool, 3));
}

#[test]
fn an_interrupted_lease_returns_the_job_to_its_team_and_the_old_runner_is_shut_out() {
    let f = fx();
    let pool = f.pool(6, 500, (1, 3), (1, 3));
    let id = f.p.ok(f.submit(&f.alice, &f.team_a, &pool, 1))["job"]["id"].as_str().unwrap().to_string();
    let (_, r1) = f.runner(&pool, "r1");
    let (_, r2) = f.runner(&pool, "r2");
    let first = f.claim(&r1);
    // heartbeats keep a lease alive past its first deadline
    std::thread::sleep(Duration::from_millis(300));
    f.p.ok(f.p.post(&format!("/compute/runner/jobs/{id}/heartbeat"), &r1, json!({"leaseToken": first["job"]["leaseToken"]})));
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(f.job(&f.alice, &f.team_a, &id)["state"], "leased");
    // r1 goes silent: the lease lapses and the job is queued again, attempt one on record
    std::thread::sleep(Duration::from_millis(700));
    let j = f.job(&f.alice, &f.team_a, &id);
    assert_eq!((j["state"].as_str().unwrap(), j["attempts"].as_i64().unwrap()), ("queued", 1));
    // the stale runner can neither finish nor renew, and takes nothing until it has wiped its scratch space
    assert_eq!(f.finish(&r1, &first["job"]).0, 409);
    assert_eq!(f.p.post(&format!("/compute/runner/jobs/{id}/heartbeat"), &r1, json!({"leaseToken": first["job"]["leaseToken"]})).0, 409);
    assert_eq!(f.claim(&r1)["reason"], "cleanup_pending");
    // another runner picks the job up (a new lease) and a late result from the first one cannot replace its result
    let second = f.claim(&r2);
    assert_eq!(second["job"]["id"], id.as_str());
    assert_eq!(second["job"]["attempt"], 2);
    assert_eq!(f.finish(&r1, &first["job"]).0, 409);
    f.p.ok(f.finish(&r2, &second["job"]));
    assert_eq!(f.job(&f.alice, &f.team_a, &id)["state"], "done");
    f.p.ok(f.clean(&r1, &id));
    f.p.ok(f.clean(&r2, &id));

    // the last attempt lapsing fails the job: it does not loop forever
    let id2 = f.p.ok(f.submit(&f.alice, &f.team_a, &pool, 2))["job"]["id"].as_str().unwrap().to_string();
    for _ in 0..2 {
        let c = f.claim(&r2);
        assert_eq!(c["job"]["id"], id2.as_str());
        std::thread::sleep(Duration::from_millis(700));
        f.job(&f.alice, &f.team_a, &id2);
        f.p.ok(f.clean(&r2, &id2));
    }
    let j = f.job(&f.alice, &f.team_a, &id2);
    assert_eq!((j["state"].as_str().unwrap(), j["error"].as_str().unwrap()), ("failed", "lease_expired"));
    // the pool owner's audit trail has the lapses, without any input
    let audit = f.p.ok(f.p.get(&format!("/orgs/{}/audit?action=compute&limit=100", f.owner_org), &f.owner)).to_string();
    assert!(audit.contains("compute.job.lease_expired") && !audit.contains("\"values\""));

    // cancelling a running job drops its lease
    let id3 = f.p.ok(f.submit(&f.alice, &f.team_a, &pool, 3))["job"]["id"].as_str().unwrap().to_string();
    let c3 = f.claim(&r2);
    f.p.ok(f.p.post(&format!("/orgs/{}/compute/jobs/{id3}/cancel", f.team_a), &f.alice, json!({})));
    assert_eq!(f.finish(&r2, &c3["job"]).0, 409);
    assert_eq!(f.job(&f.alice, &f.team_a, &id3)["state"], "cancelled");
}

#[test]
fn removing_a_grant_cancels_that_teams_queue_and_nothing_else() {
    let f = fx();
    let pool = f.pool(6, 60_000, (1, 3), (1, 3));
    let a = f.p.ok(f.submit(&f.alice, &f.team_a, &pool, 1))["job"]["id"].as_str().unwrap().to_string();
    let b = f.p.ok(f.submit(&f.bob, &f.team_b, &pool, 1))["job"]["id"].as_str().unwrap().to_string();
    assert_eq!(f.p.delete(&format!("/compute/pools/{pool}/grants/{}", f.team_a), &f.alice).0, 404);
    let r = f.p.ok(f.p.delete(&format!("/compute/pools/{pool}/grants/{}", f.team_a), &f.owner));
    assert_eq!(r["cancelled"], 1);
    assert_eq!(f.job(&f.alice, &f.team_a, &a)["state"], "cancelled");
    assert_eq!(f.job(&f.bob, &f.team_b, &b)["state"], "queued");
    assert_eq!(f.submit(&f.alice, &f.team_a, &pool, 2).0, 404);
}

#[test]
fn direct_submission_receipt_recovers_one_admission_after_portal_restart() {
    let tmp = tempfile::tempdir().unwrap();
    let x = fixture_portal(start_at(tmp.path(), false, vec![]));
    let pool = x.pool(12, 10_000, (1, 6), (1, 6));
    let other_pool = x.pool(12, 10_000, (1, 6), (1, 6));
    let request = format!("{}-{:032x}", mini_contract::now_ms(), 1);
    let path = format!("/orgs/{}/compute/pools/{pool}/submissions/{request}", x.team_a);
    let team_b_path = format!("/orgs/{}/compute/pools/{pool}/submissions/{request}", x.team_b);
    let other_path = format!("/orgs/{}/compute/pools/{other_pool}/submissions/{request}", x.team_a);
    let jobs_path = format!("/orgs/{}/compute/jobs", x.team_a);
    let (teammate, _) = x.p.join(&x.alice, &x.team_a, "reader@a.test", "member", &[]);
    let body = json!({"kind":"data.summarize","input":{"op":"sum","values":[12,14]}});
    assert_eq!(x.p.ok(x.p.get(&path, &x.alice))["state"], "unconfirmed");
    assert_eq!(x.p.ok(x.p.get(&jobs_path, &x.alice))["jobs"], json!([]));
    // Treat the first successful reply as lost. The only job identity used below is recovered by GET.
    std::thread::scope(|scope| {
        let left = scope.spawn(|| x.p.put(&path, &x.alice, body.clone()).0);
        let right = scope.spawn(|| x.p.put(&path, &x.alice, body.clone()).0);
        assert_eq!(left.join().unwrap(), 200);
        assert_eq!(right.join().unwrap(), 200);
    });
    assert_eq!(x.p.ok(x.p.get(&other_path, &x.alice))["state"], "unconfirmed");
    assert_eq!(x.p.put(&other_path, &x.alice, body.clone()).0, 409);
    assert_eq!(x.p.ok(x.p.get(&path, &teammate))["state"], "unconfirmed");
    assert_eq!(x.p.ok(x.p.get(&team_b_path, &x.bob))["state"], "unconfirmed");
    let Fx { p, alice, owner, team_a, .. } = x;
    drop(p);
    let p = start_at(tmp.path(), false, vec![]);
    let seen = p.ok(p.get(&path, &alice));
    let jobs = p.ok(p.get(&jobs_path, &alice));
    assert_eq!(jobs["jobs"].as_array().unwrap().len(), 1);
    assert_eq!(seen["jobId"], jobs["jobs"][0]["id"]);
    assert_eq!(seen["state"], "admitted");
    assert_eq!(seen["receiptVersion"], 1);
    assert_eq!(seen["poolId"], pool);
    assert_eq!(seen["submissionId"], request);
    assert_eq!(seen.as_object().unwrap().len(), 6);
    assert_eq!(p.ok(p.put(&path, &alice, body.clone())), seen);
    assert_eq!(p.ok(p.get(&jobs_path, &alice))["jobs"].as_array().unwrap().len(), 1);
    assert_eq!(p.put(&path, &alice, json!({"kind":"data.summarize","input":{"op":"sum","values":[99]}})).0, 409);
    let stale = format!("{}-{:032x}", mini_contract::now_ms() - 8 * 86_400_000, 3);
    let old = format!("/orgs/{team_a}/compute/pools/{pool}/submissions/{stale}");
    assert_eq!(p.ok(p.get(&old, &alice))["state"], "expired");
    assert_eq!(p.put(&old, &alice, body.clone()).0, 409);
    let other = format!("{}-{:032x}", mini_contract::now_ms(), 2);
    let intentional = format!("/orgs/{team_a}/compute/pools/{pool}/submissions/{other}");
    assert_ne!(p.ok(p.put(&intentional, &alice, body))["jobId"], seen["jobId"]);
    assert_eq!(p.ok(p.get(&jobs_path, &alice))["jobs"].as_array().unwrap().len(), 2);
    p.ok(p.delete(&format!("/compute/pools/{pool}/grants/{team_a}"), &owner));
    assert_eq!(p.get(&path, &alice).0, 404);
}

#[test]
#[ignore = "requires installed Portal JS dependencies and Corepack"]
fn rendered_direct_submission_recovers_after_lost_reply() {
    let x = fx();
    let pool = x.pool(8, 10_000, (1, 4), (1, 4));
    let workspace = x.p.ok(x.p.post(&format!("/orgs/{}/workspaces", x.team_a), &x.alice, json!({"name":"Compute fixture"})));
    let workspace = workspace["workspace"]["id"].as_str().unwrap();
    let (teammate, _) = x.p.join(&x.alice, &x.team_a, "reviewer@a.test", "member", &[workspace]);
    let test = if std::env::var_os("MINI_P119_TEST_HOST").is_some() {
        "recovers an installed Portal submission after a Mini host restart"
    } else {
        "reopens an exact locally saved submission"
    };
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run",
            "src/compute.test.ts", "-t", test])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P119_LOOPBACK", &x.p.base)
        .env("MINI_P119_TEAM", &x.team_a)
        .env("MINI_P119_WORKSPACE", workspace)
        .env("MINI_P119_POOL", pool)
        .env("MINI_P119_SUBMITTER", &x.alice)
        .env("MINI_P119_TEAMMATE", teammate)
        .status().unwrap();
    assert!(status.success());
    let jobs = x.p.ok(x.p.get(&format!("/orgs/{}/compute/jobs", x.team_a), &x.alice));
    assert_eq!(jobs["jobs"].as_array().unwrap().len(), 1);
    assert_eq!(jobs["jobs"][0]["state"], "queued");
}

#[test]
fn closing_unadmitted_submission_is_durable_and_cannot_turn_into_a_job() {
    let db = tempfile::tempdir().unwrap();
    let x = fixture_portal(start_at(db.path(), false, vec![]));
    let pool = x.pool(12, 10_000, (1, 6), (1, 6));
    let now = mini_contract::now_ms();
    let old = format!("{}-{:032x}", now - 11 * 60_000, 31);
    let fresh = format!("{}-{:032x}", now, 32);
    let base = format!("/orgs/{}/compute/pools/{pool}/submissions", x.team_a);
    let path = format!("{base}/{old}");
    let close = format!("{path}/close");
    let teammate = x.p.join(&x.alice, &x.team_a, "close-reader@a.test", "member", &[]).0;
    let body = json!({"kind":"data.summarize","input":{"op":"sum","values":[3,5]}});
    assert_eq!(x.p.post(&format!("{base}/{fresh}/close"), &x.alice, json!({})).0, 409);
    let before = x.p.ok(x.p.get(&path, &x.alice));
    assert_eq!(before["state"], "unconfirmed");
    assert_eq!(before["canClose"], true);
    assert!(x.p.ok(x.p.get(&format!("{base}/{fresh}"), &x.alice)).get("canClose").is_none());
    let closed = x.p.ok(x.p.post(&close, &x.alice, json!({})));
    assert_eq!(closed["state"], "closed_without_admission");
    assert_eq!(closed["submissionId"], old);
    assert!(closed.get("jobId").is_none());
    assert_eq!(x.p.ok(x.p.post(&close, &x.alice, json!({}))), closed);
    assert_eq!(x.p.ok(x.p.get(&path, &teammate))["state"], "unconfirmed");
    let person = x.p.ok(x.p.get("/me", &x.alice))["user"]["id"].as_str().unwrap().to_owned();
    let Fx { p, alice, team_a, .. } = x;
    drop(p);
    let p = start_at(db.path(), false, vec![]);
    assert_eq!(p.ok(p.get(&path, &alice)), closed);

    // Simulate a clock returning to the earlier admission window after a durable close.
    let (org_c, pool_c) = (team_a.clone(), pool.clone());
    let caught = p.portal.as_ref().unwrap().state().store.write_blocking(move |tx| {
        let who = tx.user_by_id(&person)?.unwrap();
        mini_portal::compute_pool::service::submit_with_receipt(
            tx, &who, &org_c, &pool_c, &old,
            mini_portal::compute_pool::service::JobIn { kind: "data.summarize".into(), input: json!({"op":"sum","values":[3,5]}) },
            now - 10 * 60_000,
        )
    });
    assert!(matches!(caught, Err(ref error) if error.code == mini_contract::ErrorCode::Conflict));
    let jobs = format!("/orgs/{team_a}/compute/jobs");
    assert_eq!(p.ok(p.get(&jobs, &alice))["jobs"], json!([]));
    let admitted_path = format!("{base}/{fresh}");
    let admitted = p.ok(p.put(&admitted_path, &alice, body));
    assert_eq!(p.ok(p.post(&format!("{admitted_path}/close"), &alice, json!({}))), admitted);
    assert_eq!(p.ok(p.get(&jobs, &alice))["jobs"].as_array().unwrap().len(), 1);
}

#[test]
#[ignore = "requires installed Portal JS dependencies and Corepack"]
fn rendered_close_recovers_without_admitting() {
    let x = fx();
    let pool = x.pool(8, 10_000, (1, 4), (1, 4));
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run",
            "src/compute.test.ts", "-t", "closes the exact aged submission"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P119_CLOSE_LOOPBACK", &x.p.base)
        .env("MINI_P119_CLOSE_TEAM", &x.team_a)
        .env("MINI_P119_CLOSE_POOL", &pool)
        .env("MINI_P119_CLOSE_ACTOR", &x.alice)
        .status().unwrap();
    assert!(status.success());
    let jobs = x.p.ok(x.p.get(&format!("/orgs/{}/compute/jobs", x.team_a), &x.alice));
    assert_eq!(jobs["jobs"], json!([]));
}

#[test]
fn exact_wait_observations_explain_team_slots_and_runner_state_without_exposing_other_jobs() {
    let dir = tempfile::TempDir::new().unwrap();
    let f = fixture_portal(start_at(dir.path(), false, vec![]));
    let pool = f.pool(8, 60_000, (1, 4), (1, 4));
    let first = f.p.ok(f.submit(&f.alice, &f.team_a, &pool, 11))["job"]["id"].as_str().unwrap().to_owned();
    let waiting_a = f.p.ok(f.submit(&f.alice, &f.team_a, &pool, 22))["job"]["id"].as_str().unwrap().to_owned();
    let waiting_b = f.p.ok(f.submit(&f.bob, &f.team_b, &pool, 33))["job"]["id"].as_str().unwrap().to_owned();
    let a = || f.job(&f.alice, &f.team_a, &waiting_a);
    let b = || f.job(&f.bob, &f.team_b, &waiting_b);
    assert_eq!(a()["waitDetail"], "no_eligible_runner");
    assert_eq!(a()["waiting"], "no_eligible_runner");
    let (runner_id, token) = f.runner(&pool, "Pool runner");
    assert_eq!(a()["waitDetail"], "awaiting_claim");
    let leased = f.claim(&token)["job"].clone();
    assert_eq!(leased["id"], first);
    assert_eq!(a()["waitDetail"], "team_limit");
    assert_eq!(b()["waitDetail"], "runners_in_use");
    assert_eq!(b()["ahead"], 0);
    assert!(!b().to_string().contains(&first));
    assert!(!b().to_string().contains(&runner_id));
    assert!(!b().to_string().contains(&f.team_a));
    let b_list = f.p.ok(f.p.get(&format!("/orgs/{}/compute/jobs", f.team_b), &f.bob));
    assert_eq!(b_list["jobs"], json!([b()]));
    assert_eq!(f.p.get(&format!("/orgs/{}/compute/jobs/{waiting_a}", f.team_b), &f.bob).0, 404);

    f.p.ok(f.finish(&token, &leased));
    assert_eq!(a()["waitDetail"], "runner_cleanup");
    assert_eq!(b()["waitDetail"], "runner_cleanup");
    f.p.ok(f.clean(&token, &first));
    assert_eq!(b()["waitDetail"], "awaiting_claim");
    let db = rusqlite::Connection::open(dir.path().join("portal.db")).unwrap();
    db.execute("UPDATE compute_runners SET last_seen=?1 WHERE id=?2",
        rusqlite::params![mini_contract::now_ms() - 180_000, runner_id]).unwrap();
    assert_eq!(a()["waitDetail"], "no_recent_runner");
    assert_eq!(b()["waitDetail"], "no_recent_runner");
    assert_eq!(b()["attempts"], 0);
    assert_eq!(b()["state"], "queued");
    f.p.ok(f.p.get("/compute/runner", &token));
    assert_eq!(b()["waitDetail"], "awaiting_claim");

    let leased_b = f.claim(&token)["job"].clone();
    assert_eq!(leased_b["id"], waiting_b, "fair turn ordering was not changed by reads");
    assert!(b().get("waitDetail").is_none());
    assert_eq!(b()["state"], "leased");
}

#[test]
#[ignore = "requires the offline Portal app dependencies"]
fn rendered_shared_compute_distinguishes_whose_slot_is_blocked() {
    let f = fx();
    let pool = f.pool(8, 60_000, (1, 4), (1, 4));
    let first = f.p.ok(f.submit(&f.alice, &f.team_a, &pool, 11))["job"]["id"].as_str().unwrap().to_owned();
    let a = f.p.ok(f.submit(&f.alice, &f.team_a, &pool, 22))["job"]["id"].as_str().unwrap().to_owned();
    let b = f.p.ok(f.submit(&f.bob, &f.team_b, &pool, 33))["job"]["id"].as_str().unwrap().to_owned();
    let (_, runner) = f.runner(&pool, "Pool runner");
    assert_eq!(f.claim(&runner)["job"]["id"], first);
    let fixture = json!({"base":f.p.base,"a":f.alice,"b":f.bob,"orgA":f.team_a,"orgB":f.team_b,"jobA":a,"jobB":b});
    let status = std::process::Command::new("corepack")
        .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/compute.test.ts",
            "-t","shows live wait reasons for two teams without exposing the other job"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P152_WAITS", fixture.to_string())
        .status().unwrap();
    assert!(status.success());
}

#[test]
#[ignore = "requires the offline Portal app dependencies"]
fn rendered_shared_compute_recovers_after_missing_a_runner_transition() {
    let f = fx();
    let pool = f.pool(8, 60_000, (1, 4), (1, 4));
    let first = f.p.ok(f.submit(&f.alice, &f.team_a, &pool, 11))["job"]["id"].as_str().unwrap().to_owned();
    let a = f.p.ok(f.submit(&f.alice, &f.team_a, &pool, 22))["job"]["id"].as_str().unwrap().to_owned();
    let b = f.p.ok(f.submit(&f.bob, &f.team_b, &pool, 33))["job"]["id"].as_str().unwrap().to_owned();
    let (_, runner) = f.runner(&pool, "Disposable test runner");
    let leased = f.claim(&runner)["job"].clone();
    assert_eq!(leased["id"], first);
    let result = mini_portal::compute_pool::run_fixture(leased["kind"].as_str().unwrap(), &leased["input"]).unwrap();
    let fixture = json!({"base":f.p.base,"a":f.alice,"b":f.bob,"orgA":f.team_a,"orgB":f.team_b,
        "leasedA":first,"waitingA":a,"waitingB":b,"runner":runner,"lease":leased["leaseToken"],"result":result});
    let output = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run",
            "src/compute.test.ts", "-t", "labels a stale queue reason until a real Portal confirms the runner transition"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P156_RUNNER", fixture.to_string())
        .output().unwrap();
    let stdout = String::from_utf8_lossy(&output.stdout);
    assert!(output.status.success() && stdout.lines().any(|line| line.contains("Tests") && line.contains("1 passed")),
        "{stdout}\n{}", String::from_utf8_lossy(&output.stderr));
    assert_eq!(f.job(&f.alice, &f.team_a, &a)["state"], "queued");
    assert_eq!(f.job(&f.bob, &f.team_b, &b)["state"], "leased");
    assert_eq!(f.p.get(&format!("/orgs/{}/compute/jobs/{a}", f.team_b), &f.bob).0, 404);
    println!("P156: withheld jobs reply stayed historical; the real runner next served the other team's exact job");
}

#[test]
fn a_teams_jobs_are_for_its_members_and_a_guest_gets_an_empty_list() {
    let f = fx();
    let pool = f.pool(6, 60_000, (1, 3), (1, 3));
    let id = f.p.ok(f.submit(&f.alice, &f.team_a, &pool, 5))["job"]["id"].as_str().unwrap().to_string();
    let (mia, _) = f.p.join(&f.alice, &f.team_a, "mia@a.test", "member", &[]);
    let (gus, _) = f.p.join(&f.alice, &f.team_a, "gus@a.test", "guest", &[]);
    let list = |who: &str| f.p.ok(f.p.get(&format!("/orgs/{}/compute/jobs", f.team_a), who))["jobs"].clone();
    assert_eq!(list(&mia)[0]["id"], id.as_str());
    assert_eq!(f.job(&mia, &f.team_a, &id)["state"], "queued");
    assert_eq!(list(&gus), json!([]));
    assert_eq!(f.p.get(&format!("/orgs/{}/compute/jobs/{id}", f.team_a), &gus).0, 403);
}
