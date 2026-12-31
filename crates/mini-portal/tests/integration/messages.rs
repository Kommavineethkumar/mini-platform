//! Conversations and messages (docs/design/collaboration-framework.md): channels, direct messages, mail between people and
//! bots, mentions, idempotent retries, the hop cap, the org feed and a standalone install.

use crate::common;
use common::*;
use serde_json::{json, Value};

fn me(p: &TestPortal, t: &str) -> String {
    p.ok(p.get("/me", t))["user"]["id"].as_str().unwrap().to_string()
}

fn convs(c: &Crew) -> String {
    format!("/orgs/{}/conversations", c.w.org)
}

/// A channel in Engineering with rahul (the creator) and priya.
fn channel(p: &TestPortal, c: &Crew) -> (String, String) {
    let priya = me(p, &c.priya);
    let v = p.ok(p.post(&convs(c), &c.rahul, json!({"kind": "channel", "title": "eng", "scope": {"kind": "workspace", "id": c.w.eng}, "members": [format!("user:{priya}")]})));
    (v["conversation"]["id"].as_str().unwrap().to_string(), priya)
}

fn send(p: &TestPortal, c: &Crew, t: &str, id: &str, body: Value) -> Resp {
    p.post(&format!("{}/{id}/messages", convs(c)), t, body)
}

fn seqs(v: &Value) -> Vec<i64> {
    v["messages"].as_array().unwrap().iter().map(|m| m["seq"].as_i64().unwrap()).collect()
}

fn code(r: &Resp) -> (u16, Option<&str>) {
    (r.0, r.1["error"]["detail"]["code"].as_str())
}

#[test]
fn messages_are_numbered_and_history_resumes_after_a_seq() {
    let p = start();
    let c = crew(&p);
    let (id, priya) = channel(&p, &c);
    let conv = p.ok(p.get(&format!("{}/{id}", convs(&c)), &c.priya))["conversation"].clone();
    assert_eq!((conv["kind"].as_str(), conv["title"].as_str(), conv["head"].as_i64()), (Some("channel"), Some("eng"), Some(0)));
    assert_eq!(conv["scope"], json!({"kind": "workspace", "id": c.w.eng}));
    let mut members: Vec<String> = conv["members"].as_array().unwrap().iter().map(|m| m.as_str().unwrap().to_string()).collect();
    members.sort();
    let mut want = vec![format!("user:{priya}"), format!("user:{}", c.rahul_id)];
    want.sort();
    assert_eq!(members, want);

    for (i, body) in ["one", "two", "three"].iter().enumerate() {
        let m = p.ok(send(&p, &c, &c.rahul, &id, json!({"body": body})))["message"].clone();
        assert_eq!((m["seq"].as_i64(), m["from"].as_str(), m["hops"].as_i64()), (Some(i as i64 + 1), Some(format!("user:{}", c.rahul_id).as_str()), Some(0)));
    }
    let path = format!("{}/{id}/messages", convs(&c));
    assert_eq!(seqs(&p.ok(p.get(&format!("{path}?since=1"), &c.priya))), vec![2, 3]);
    assert_eq!(seqs(&p.ok(p.get(&format!("{path}?since=3"), &c.priya))), Vec::<i64>::new());
    let page = p.ok(p.get(&format!("{path}?since=0&limit=2"), &c.priya));
    assert_eq!((seqs(&page), page["more"].as_bool()), (vec![1, 2], Some(true)));
    let tail = p.ok(p.get(&format!("{path}?limit=2"), &c.priya));
    assert_eq!((seqs(&tail), tail["more"].as_bool(), tail["head"].as_i64()), (vec![2, 3], Some(true), Some(3)));

    // Sending reads up to there; priya has everything unread until she marks it.
    let list = p.ok(p.get(&convs(&c), &c.priya));
    assert_eq!(list["conversations"][0]["unread"], 3);
    assert_eq!(p.ok(p.get(&convs(&c), &c.rahul))["conversations"][0]["unread"], 0);
    let r = p.ok(p.post(&format!("{}/{id}/read", convs(&c)), &c.priya, json!({"seq": 2})));
    assert_eq!((r["readSeq"].as_i64(), r["unread"].as_i64()), (Some(2), Some(1)));
    // never backwards, never past the head
    assert_eq!(p.ok(p.post(&format!("{}/{id}/read", convs(&c)), &c.priya, json!({"seq": 1})))["readSeq"], 2);
    assert_eq!(p.ok(p.post(&format!("{}/{id}/read", convs(&c)), &c.priya, json!({"seq": 99})))["readSeq"], 3);

    // A workspace conversation goes with its workspace.
    p.ok(p.delete(&format!("/workspaces/{}", c.w.eng), &c.w.op));
    assert_eq!(p.ok(p.get(&convs(&c), &c.priya))["conversations"], json!([]));
}

#[test]
fn what_a_team_rule_writes_for_somebody_reads_nothing_for_them() {
    let p = start();
    let c = crew(&p);
    let (id, _) = channel(&p, &c);
    let unread = |t: &str| p.ok(p.get(&convs(&c), t))["conversations"][0]["unread"].as_i64().unwrap();
    p.ok(send(&p, &c, &c.rahul, &id, json!({"body": "which colour?"})));
    assert_eq!(unread(&c.priya), 1);
    p.ok(send(&p, &c, &c.priya, &id, json!({"body": "Team rule: Please look", "via": "Team rule"})));
    assert_eq!(unread(&c.priya), 2, "the question still waits for her");
    // Written by herself, it is a sign that she was there.
    p.ok(send(&p, &c, &c.priya, &id, json!({"body": "Blue."})));
    assert_eq!(unread(&c.priya), 0);
    p.ok(send(&p, &c, &c.priya, &id, json!({"body": "Team rule: Please look", "via": "Team rule"})));
    assert_eq!(unread(&c.priya), 0, "nothing of her own is news to her");
}

#[test]
fn a_retry_with_the_same_client_id_is_one_message_and_one_event() {
    let p = start();
    let c = crew(&p);
    let (id, _) = channel(&p, &c);
    let first = p.ok(send(&p, &c, &c.rahul, &id, json!({"body": "offline hello", "clientId": "c_1"})))["message"].clone();
    let again = p.ok(send(&p, &c, &c.rahul, &id, json!({"body": "offline hello", "clientId": "c_1"})))["message"].clone();
    assert_eq!(first, again);
    assert_eq!(first["clientId"], "c_1");
    // The key belongs to the sender: priya may use the same one.
    assert_eq!(p.ok(send(&p, &c, &c.priya, &id, json!({"body": "mine", "clientId": "c_1"})))["message"]["seq"], 2);
    let reused = send(&p, &c, &c.rahul, &id, json!({"body": "something else", "clientId": "c_1"}));
    assert_eq!(code(&reused), (409, Some("client_id_reused")));
    assert_eq!(seqs(&p.ok(p.get(&format!("{}/{id}/messages?since=0", convs(&c)), &c.priya))), vec![1, 2]);

    let events = p.ok(p.get(&format!("/orgs/{}/events?since=0", c.w.org), &c.priya));
    let created: Vec<i64> = events["events"].as_array().unwrap().iter().filter(|e| e["type"] == "message.created").map(|e| e["data"]["seq"].as_i64().unwrap()).collect();
    assert_eq!(created, vec![1, 2], "the retry announced nothing");

    // Creating a conversation is idempotent on its clientId too.
    let body = json!({"kind": "mail", "title": "Weekly", "members": [], "clientId": "conv_1"});
    let a = p.ok(p.post(&convs(&c), &c.rahul, body.clone()))["conversation"]["id"].clone();
    let b = p.ok(p.post(&convs(&c), &c.rahul, body))["conversation"]["id"].clone();
    assert_eq!(a, b);
    // …and a direct message between the same two people is always the same one.
    let priya = me(&p, &c.priya);
    let dm = |t: &str, who: &str| p.ok(p.post(&convs(&c), t, json!({"kind": "dm", "members": [format!("user:{who}")]})))["conversation"]["id"].clone();
    assert_eq!(dm(&c.rahul, &priya), dm(&c.priya, &c.rahul_id));
}

#[test]
fn recovering_a_message_receipt_is_exact_private_and_read_only() {
    let p = start();
    let c = crew(&p);
    let (id, priya) = channel(&p, &c);
    let room = format!("{}/{id}", convs(&c));
    let key = "canvas-draft-attempt-1";
    let path = format!("{room}/messages/receipts/{key}");
    assert_eq!(p.get(&path, &c.priya).0, 404);
    let sent = p.ok(send(&p, &c, &c.priya, &id, json!({"body":"Exact private sent content", "clientId":key})));
    assert_eq!(p.get(&path, &c.rahul).0, 404);
    let confirmation = p.ok(p.get(&path, &c.priya));
    assert_eq!(confirmation, json!({"receipt": {
        "messageId":sent["message"]["id"], "conversationId":id, "clientId":key, "from":format!("user:{priya}"),
        "seq":sent["message"]["seq"], "at":sent["message"]["at"],
    }}));
    assert!(!confirmation.to_string().contains("Exact private sent content"));
    let kar = p.ok(send(&p, &c, &c.rahul, &id, json!({"body":"Same ID, different author", "clientId":key})));
    assert_eq!(p.ok(p.get(&path, &c.rahul))["receipt"]["messageId"], kar["message"]["id"]);
    assert_eq!(p.ok(p.get(&path, &c.priya)), confirmation);
    assert_eq!(seqs(&p.ok(p.get(&format!("{room}/messages?limit=1"), &c.priya))), vec![2]);
    let (other, _) = {
        let v = p.ok(p.post(&convs(&c), &c.rahul, json!({"kind":"channel","title":"second review room",
            "scope":{"kind":"workspace","id":c.w.eng},"members":[format!("user:{priya}")]})));
        (v["conversation"]["id"].as_str().unwrap().to_owned(), v)
    };
    assert_eq!(p.get(&format!("{}/{other}/messages/receipts/{key}", convs(&c)), &c.priya).0, 404);
    assert_eq!(p.get(&format!("{room}/messages/receipts/bad%2Fid"), &c.priya).0, 400);
    let inbox = p.ok(p.get(&room, &c.priya));
    for _ in 0..2 {
        assert_eq!(p.ok(p.get(&path, &c.priya)), confirmation);
    }
    assert_eq!(p.ok(p.get(&room, &c.priya)), inbox);
    assert_eq!(seqs(&p.ok(p.get(&format!("{room}/messages"), &c.rahul))), vec![1, 2]);
    p.ok(p.post(&format!("{room}/members"), &c.priya, json!({"remove":[format!("user:{priya}")]})));
    assert_eq!(code(&p.get(&path, &c.priya)), (403, Some("not_a_member")));
}

#[test]
fn a_mention_notifies_members_who_can_read_it_and_nobody_else() {
    let p = start();
    let c = crew(&p);
    let (id, priya) = channel(&p, &c);
    let inbox = format!("/orgs/{}/notifications", c.w.org);
    // olga is in the org but not in the channel (nor in Engineering): she gets nothing, not even the text.
    let m = p.ok(send(&p, &c, &c.rahul, &id, json!({"body": "@{user:PRIYA} and @olga@acme.test, secret plan".replace("PRIYA", &priya)})))["message"].clone();
    assert_eq!(m["mentions"].as_array().unwrap().len(), 2, "both resolve to people: {m}");
    let got = p.ok(p.get(&inbox, &c.priya))["notifications"].clone();
    assert_eq!(got.as_array().unwrap().len(), 1, "{got}");
    assert_eq!((got[0]["kind"].as_str(), got[0]["conversationId"].as_str(), got[0]["messageId"].as_str()), (Some("message"), Some(id.as_str()), m["id"].as_str()));
    assert_eq!((got[0]["title"].as_str(), got[0]["workspaceId"].as_str()), (Some("eng"), Some(c.w.eng.as_str())));
    assert_eq!(p.ok(p.get(&inbox, &c.outsider))["notifications"], json!([]));
    assert_eq!(p.ok(p.get(&inbox, &c.rahul))["notifications"], json!([]), "no notification for mentioning yourself or nobody");
    let n = got[0]["id"].as_str().unwrap();
    p.ok(p.post(&format!("{inbox}/{n}/read"), &c.priya, json!({})));
    assert!(p.ok(p.get(&inbox, &c.priya))["notifications"][0]["readAt"].is_number());

    // A task mention still lands in the same inbox.
    let task = p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.eng), &c.rahul, json!({"title": "T"})))["task"]["id"].as_str().unwrap().to_string();
    p.ok(p.post(&format!("/tasks/{task}/comments"), &c.rahul, json!({"body": format!("@{{{priya}}} look")})));
    let kinds: Vec<String> = p.ok(p.get(&inbox, &c.priya))["notifications"].as_array().unwrap().iter().map(|n| n["kind"].as_str().unwrap().to_string()).collect();
    assert_eq!(kinds, vec!["task", "message"]);

    // Once priya leaves Engineering she can no longer read the channel, so its notification is hidden from her.
    let ws_members = format!("/workspaces/{}/members", c.w.eng);
    let keep: Vec<Value> = p.ok(p.get(&ws_members, &c.w.op))["members"].as_array().unwrap().iter().filter(|m| m["userId"] != json!(priya)).map(|m| json!({"userId": m["userId"], "role": m["role"]})).collect();
    p.ok(p.put(&ws_members, &c.w.op, json!({"members": keep})));
    let left: Vec<String> = p.ok(p.get(&inbox, &c.priya))["notifications"].as_array().unwrap().iter().map(|n| n["kind"].as_str().unwrap().to_string()).collect();
    assert!(!left.contains(&"message".to_string()), "{left:?}");
}

/// A reply reaches whoever it answers and a direct message reaches the other person, named or not; reading the conversation
/// anywhere reads those rows too.
#[test]
fn a_reply_and_a_direct_message_reach_the_inbox_and_reading_them_clears_it() {
    let p = start();
    let c = crew(&p);
    let (id, priya) = channel(&p, &c);
    let inbox = |t: &str| p.ok(p.get(&format!("/orgs/{}/notifications", c.w.org), t))["notifications"].as_array().unwrap().clone();
    let say = |t: &str, conv: &str, body: Value| p.ok(send(&p, &c, t, conv, body))["message"]["id"].as_str().unwrap().to_string();

    // An ordinary line tells nobody; a reply tells the one it answers, and says that it is one.
    let first = say(&c.priya, &id, json!({"body": "the draft is up"}));
    assert_eq!((inbox(&c.priya), inbox(&c.rahul)), (vec![], vec![]));
    let reply = say(&c.rahul, &id, json!({"body": "looks good", "replyTo": first}));
    let got = inbox(&c.priya);
    assert_eq!(got.len(), 1, "{got:?}");
    assert_eq!((got[0]["messageId"].as_str(), got[0]["why"].as_str()), (Some(reply.as_str()), Some("reply")));
    // Answering yourself tells nobody, and a reply that names the person tells them once.
    say(&c.rahul, &id, json!({"body": "and one more", "replyTo": reply}));
    assert_eq!(inbox(&c.rahul), Vec::<Value>::new());
    say(&c.rahul, &id, json!({"body": format!("@{{user:{priya}}} see"), "replyTo": first}));
    assert_eq!(inbox(&c.priya).len(), 2);
    // A mention alone has no `why`.
    say(&c.priya, &id, json!({"body": format!("@{{user:{}}} thanks", c.rahul_id)}));
    assert_eq!(inbox(&c.rahul)[0].get("why"), None);
    // Writing there read what came before it.
    assert!(inbox(&c.priya).iter().all(|n| n["readAt"].is_number()));

    // A direct message is one row, its latest, unread until the conversation is read.
    let dm = p.ok(p.post(&convs(&c), &c.rahul, json!({"kind": "dm", "members": [format!("user:{priya}")]})))["conversation"]["id"].as_str().unwrap().to_string();
    say(&c.rahul, &dm, json!({"body": "free at 4?"}));
    let last = say(&c.rahul, &dm, json!({"body": "or 5"}));
    let direct = |t: &str| inbox(t).into_iter().filter(|n| n["why"] == "direct").collect::<Vec<_>>();
    let got = direct(&c.priya);
    assert_eq!(got.len(), 1, "{got:?}");
    assert_eq!((got[0]["messageId"].as_str(), got[0]["body"].as_str(), got[0]["readAt"].is_null()), (Some(last.as_str()), Some("or 5"), true));
    // Read up to the first one only: the latest is still to be read.
    p.ok(p.post(&format!("{}/{dm}/read", convs(&c)), &c.priya, json!({"seq": 1})));
    assert!(direct(&c.priya)[0]["readAt"].is_null());
    p.ok(p.post(&format!("{}/{dm}/read", convs(&c)), &c.priya, json!({})));
    assert!(direct(&c.priya)[0]["readAt"].is_number());
    assert_eq!(direct(&c.rahul), Vec::<Value>::new(), "the writer hears nothing of their own message");
}

#[test]
fn the_inbox_says_which_message_has_answers_to_pick() {
    let p = start();
    let c = crew(&p);
    let (id, priya) = channel(&p, &c);
    let ask = |subject: Value, body: String| {
        p.ok(send(&p, &c, &c.rahul, &id, json!({"subject": subject, "body": body})));
        let all = p.ok(p.get(&format!("/orgs/{}/notifications", c.w.org), &c.priya));
        all["notifications"].as_array().unwrap().iter().max_by_key(|n| n["createdAt"].as_i64()).unwrap().clone()
    };
    let words = format!("@{{user:{priya}}} Blue or green?\n1. Blue\n2. Green");
    let got = ask(json!("question"), words.clone());
    assert_eq!((got["question"].as_bool(), got["body"].as_str()), (Some(true), Some(words.as_str())));
    assert_eq!(ask(Value::Null, words.replace("Blue or", "Red or")).get("question"), None, "the same words, sent as a message");
    // A question too long for the row to have all of its answers is only text there.
    let long = ask(json!("question"), format!("@{{user:{priya}}} {}\n1. Blue\n2. Green", "a".repeat(1200)));
    assert_eq!(long.get("question"), None);
}

#[test]
fn people_outside_a_conversation_are_refused() {
    let p = start();
    let c = crew(&p);
    let (id, _) = channel(&p, &c);
    let one = format!("{}/{id}", convs(&c));
    // lena is a guest in Engineering, olga an org member elsewhere: both see the org, neither is in the channel.
    for t in [&c.lena, &c.outsider] {
        assert_eq!(code(&p.get(&one, t)).0, if *t == c.lena { 403 } else { 404 });
        assert_eq!(code(&p.get(&format!("{one}/messages"), t)).0, if *t == c.lena { 403 } else { 404 });
    }
    assert_eq!(code(&p.get(&one, &c.lena)), (403, Some("not_a_member")));
    assert_eq!(code(&send(&p, &c, &c.lena, &id, json!({"body": "hi"}))), (403, Some("not_a_member")));
    assert_eq!(code(&p.post(&format!("{one}/read"), &c.lena, json!({}))), (403, Some("not_a_member")));
    assert_eq!(p.ok(p.get(&convs(&c), &c.lena))["conversations"], json!([]));
    // someone in another org does not learn it exists
    let (stranger, _) = p.register("x@other.test", "X", None);
    assert_eq!(p.get(&one, &stranger).0, 404);
    assert_eq!(p.get(&convs(&c), &stranger).0, 404);

    // Nobody can be added who could not read it.
    let olga = me(&p, &c.outsider);
    let r = p.post(&convs(&c), &c.rahul, json!({"kind": "channel", "title": "x", "scope": {"kind": "workspace", "id": c.w.eng}, "members": [format!("user:{olga}")]}));
    assert_eq!(code(&r), (400, Some("unknown_member")));
    let r = p.post(&convs(&c), &c.rahul, json!({"kind": "channel", "title": "x", "members": ["bot:usr_nobody/b"]}));
    assert_eq!(code(&r), (400, Some("unknown_member")));
    let r = p.post(&convs(&c), &c.rahul, json!({"kind": "channel", "title": "x", "members": ["rahul"]}));
    assert_eq!(r.0, 400, "not an address: {}", r.1);
    assert_eq!(p.post(&convs(&c), &c.rahul, json!({"kind": "channel", "members": []})).0, 400, "a channel needs a title");
    assert_eq!(code(&p.post(&convs(&c), &c.rahul, json!({"kind": "channel", "title": "x", "members": ["user:u@Other.test"]}))).0, 400, "not a canonical host");
}

/// Addresses on another portal parse, and messaging refuses each of them by name until federation is turned on.
#[test]
fn addresses_on_another_portal_are_refused_until_federation() {
    let p = start();
    let c = crew(&p);
    let rahul = c.rahul_id.clone();
    let remote = format!("bot:{rahul}/triage@other.test");
    let r = p.post(&convs(&c), &c.rahul, json!({"kind": "mail", "title": "Hi", "members": ["user:priya@other.test"]}));
    assert_eq!(code(&r), (400, Some("federation_disabled")));
    assert_eq!(r.1["error"]["detail"]["address"], "user:priya@other.test");
    // a remote bot with my id as its owner is not mine
    assert_eq!(code(&p.post(&convs(&c), &c.rahul, json!({"kind": "mail", "title": "Hi", "from": remote, "members": []}))), (400, Some("federation_disabled")));
    let (id, _) = channel(&p, &c);
    assert_eq!(code(&send(&p, &c, &c.rahul, &id, json!({"body": "hi", "from": remote}))), (400, Some("federation_disabled")));
    let members = format!("{}/{id}/members", convs(&c));
    assert_eq!(code(&p.post(&members, &c.rahul, json!({"add": ["user:x@other.test:8443"]}))), (400, Some("federation_disabled")));
    assert_eq!(code(&p.post(&format!("{}/{id}/read", convs(&c)), &c.rahul, json!({"as": remote}))), (400, Some("federation_disabled")));
    assert_eq!(code(&p.get(&format!("/orgs/{}/mailbox?as={}", c.w.org, remote.replace('/', "%2F").replace('@', "%40")), &c.rahul)), (400, Some("federation_disabled")));
}

#[test]
fn only_the_owner_sends_as_a_bot_and_mail_lists_unread_first() {
    let p = start();
    let c = crew(&p);
    let priya = me(&p, &c.priya);
    let triage = format!("bot:{}/triage", c.rahul_id);
    let mail = p.ok(p.post(&convs(&c), &c.rahul, json!({"kind": "mail", "title": "Build broke", "from": triage, "members": [format!("user:{priya}")]})))["conversation"].clone();
    let id = mail["id"].as_str().unwrap().to_string();
    assert_eq!(mail["mine"], json!([{"address": triage, "readSeq": 0, "unread": 0}]), "rahul answers for his bot");

    let m = p.ok(send(&p, &c, &c.rahul, &id, json!({"from": triage, "subject": "CI", "body": "main is red", "via": "Someone else"})))["message"].clone();
    assert_eq!((m["from"].as_str(), m["via"].as_str(), m["subject"].as_str()), (Some(triage.as_str()), Some("triage"), Some("CI")));
    // priya is in the conversation, but the bot is rahul's
    assert_eq!(code(&send(&p, &c, &c.priya, &id, json!({"from": triage, "body": "spoof"}))), (403, Some("not_your_address")));
    // rahul's person address is not a member, only his bot
    assert_eq!(code(&send(&p, &c, &c.rahul, &id, json!({"body": "as me"}))), (403, Some("not_a_member")));
    assert_eq!(code(&p.post(&convs(&c), &c.priya, json!({"kind": "mail", "from": triage, "members": []}))), (403, Some("not_your_address")));

    // A second, older-read thread: priya reads it, so the unread one comes first even though it is older.
    let other = p.ok(p.post(&convs(&c), &c.rahul, json!({"kind": "mail", "title": "Lunch", "members": [format!("user:{priya}")]})))["conversation"]["id"].as_str().unwrap().to_string();
    p.ok(send(&p, &c, &c.rahul, &other, json!({"subject": "Lunch", "body": "noon?"})));
    p.ok(p.post(&format!("{}/{other}/read", convs(&c)), &c.priya, json!({})));
    let mailbox = format!("/orgs/{}/mailbox", c.w.org);
    let box_ = p.ok(p.get(&mailbox, &c.priya))["mail"].clone();
    let order: Vec<(&str, i64)> = box_.as_array().unwrap().iter().map(|m| (m["id"].as_str().unwrap(), m["unread"].as_i64().unwrap())).collect();
    assert_eq!(order, vec![(id.as_str(), 1), (other.as_str(), 0)]);
    assert_eq!((box_[0]["last"]["subject"].as_str(), box_[0]["last"]["preview"].as_str()), (Some("CI"), Some("main is red")));

    // The bot's own mailbox; nobody else may ask for it.
    let enc = |s: &str| s.replace(':', "%3A").replace('/', "%2F");
    let bots = p.ok(p.get(&format!("{mailbox}?as={}", enc(&triage)), &c.rahul))["mail"].clone();
    assert_eq!(bots.as_array().unwrap().iter().map(|m| m["id"].as_str().unwrap()).collect::<Vec<_>>(), vec![id.as_str()]);
    assert_eq!(code(&p.get(&format!("{mailbox}?as={}", enc(&triage)), &c.priya)), (403, Some("not_your_address")));
    let r = p.ok(p.post(&format!("{}/{id}/read", convs(&c)), &c.rahul, json!({"as": triage})));
    assert_eq!(r["address"], json!(triage));
}

/// rahul's bot `a` and priya's bot `b`.
fn two_bots(p: &TestPortal, c: &Crew) -> (String, String) {
    // two people's bots write to each other only in an org that shares bots (each is its owner's alone otherwise)
    p.ok(p.patch(&format!("/orgs/{}", c.w.org), &c.w.op, json!({"sharedBots": true})));
    (format!("bot:{}/a", c.rahul_id), format!("bot:{}/b", me(p, &c.priya)))
}

/// The token of the person who answers for one of [`two_bots`].
fn owner<'a>(c: &'a Crew, bot: &str) -> &'a str {
    if bot.contains(&c.rahul_id) { &c.rahul } else { &c.priya }
}

#[test]
fn bots_answering_each_other_in_one_conversation_stop_after_eight() {
    let p = start();
    let c = crew(&p);
    let (a, b) = two_bots(&p, &c);
    let id = p.ok(p.post(&convs(&c), &c.rahul, json!({"kind": "mail", "from": a, "members": [b]})))["conversation"]["id"].as_str().unwrap().to_string();
    // Neither reply chain nor `replyTo` matters: eight bot messages in a row, whoever wrote them and however they point.
    let mut last = Value::Null;
    for n in 1..=8 {
        let from = if n % 2 == 1 { &a } else { &b };
        let body = if n % 3 == 0 { json!({"from": from, "body": "pong", "replyTo": last["id"]}) } else { json!({"from": from, "body": "pong", "clientId": format!("k{n}")}) };
        last = p.ok(send(&p, &c, owner(&c, from), &id, body))["message"].clone();
        assert_eq!(last["hops"].as_i64(), Some(n));
    }
    let over = send(&p, &c, &c.priya, &id, json!({"from": b, "body": "pong"}));
    assert_eq!(code(&over), (400, Some("hop_limit")));
    assert_eq!((over.1["error"]["detail"]["hops"].as_i64(), over.1["error"]["detail"]["maxHops"].as_i64()), (Some(9), Some(8)));
    // A retry of the eighth (the answer was lost) is still that message, not a ninth.
    let retry = p.ok(send(&p, &c, &c.priya, &id, json!({"from": b, "body": "pong", "clientId": "k8"})))["message"].clone();
    assert_eq!((retry["seq"].as_i64(), retry["hops"].as_i64()), (Some(8), Some(8)));
    assert_eq!(p.ok(p.get(&format!("{}/{id}", convs(&c)), &c.rahul))["conversation"]["head"], 8);
    // A reply must point into the same conversation.
    let (other, _) = channel(&p, &c);
    let elsewhere = p.ok(send(&p, &c, &c.rahul, &other, json!({"body": "x"})))["message"]["id"].clone();
    assert_eq!(send(&p, &c, &c.rahul, &id, json!({"from": a, "body": "x", "replyTo": elsewhere})).0, 404);
}

#[test]
fn bots_answering_each_other_with_fresh_mail_stop_after_eight() {
    let p = start();
    let c = crew(&p);
    let (a, b) = two_bots(&p, &c);
    let mail = |from: &str, to: &str, n: i64| {
        let t = owner(&c, from);
        let id = p.ok(p.post(&convs(&c), t, json!({"kind": "mail", "title": format!("round {n}"), "from": from, "members": [to]})))["conversation"]["id"].as_str().unwrap().to_string();
        send(&p, &c, t, &id, json!({"from": from, "subject": format!("round {n}"), "body": "your turn"}))
    };
    for n in 1..=8 {
        let (from, to) = if n % 2 == 1 { (&a, &b) } else { (&b, &a) };
        assert_eq!(p.ok(mail(from, to, n))["message"]["hops"].as_i64(), Some(n), "mail {n}");
    }
    assert_eq!(code(&mail(&a, &b, 9)), (400, Some("hop_limit")));
    // A bot that the others never wrote to starts its own count.
    let lone = format!("bot:{}/c", c.rahul_id);
    let id = p.ok(p.post(&convs(&c), &c.rahul, json!({"kind": "mail", "from": lone, "members": [b]})))["conversation"]["id"].as_str().unwrap().to_string();
    assert_eq!(p.ok(send(&p, &c, &c.rahul, &id, json!({"from": lone, "body": "hello"})))["message"]["hops"], 1);
}

#[test]
fn three_bots_mailing_each_other_in_a_ring_stop_after_eight() {
    let p = start();
    let c = crew(&p);
    let (a, b) = two_bots(&p, &c);
    let third = format!("bot:{}/c", c.rahul_id);
    let ring = [a.as_str(), b.as_str(), third.as_str()];
    let mail = |from: &str, to: &str, n: usize| {
        let t = owner(&c, from);
        let id = p.ok(p.post(&convs(&c), t, json!({"kind": "mail", "title": format!("ring {n}"), "from": from, "members": [to]})))["conversation"]["id"].as_str().unwrap().to_string();
        send(&p, &c, t, &id, json!({"from": from, "subject": format!("ring {n}"), "body": "pass it on"}))
    };
    // a → b → c → a → …, each a fresh mail to the next bot: no pair ever answers the other.
    for n in 1..=8 {
        let (from, to) = (ring[(n - 1) % 3], ring[n % 3]);
        assert_eq!(p.ok(mail(from, to, n))["message"]["hops"].as_i64(), Some(n as i64), "mail {n} from {from}");
    }
    assert_eq!(code(&mail(ring[8 % 3], ring[0], 9)), (400, Some("hop_limit")));
}

#[test]
fn a_person_writing_ends_the_bots_run() {
    let p = start();
    let c = crew(&p);
    let (a, b) = two_bots(&p, &c);
    let priya = me(&p, &c.priya);
    let id = p.ok(p.post(&convs(&c), &c.rahul, json!({"kind": "mail", "from": a, "members": [b, format!("user:{priya}")]})))["conversation"]["id"].as_str().unwrap().to_string();
    for n in 1..=8 {
        let from = if n % 2 == 1 { &a } else { &b };
        p.ok(send(&p, &c, owner(&c, from), &id, json!({"from": from, "body": "busy"})));
    }
    assert_eq!(code(&send(&p, &c, &c.rahul, &id, json!({"from": a, "body": "more"}))), (400, Some("hop_limit")));
    let human = p.ok(send(&p, &c, &c.priya, &id, json!({"body": "ok, carry on"})))["message"].clone();
    assert_eq!(human["hops"], 0);
    for n in 1..=8 {
        let from = if n % 2 == 1 { &a } else { &b };
        assert_eq!(p.ok(send(&p, &c, owner(&c, from), &id, json!({"from": from, "body": "again"})))["message"]["hops"].as_i64(), Some(n));
    }
    assert_eq!(code(&send(&p, &c, &c.rahul, &id, json!({"from": a, "body": "more"}))), (400, Some("hop_limit")));
}

#[test]
fn bodies_and_subjects_have_limits() {
    let p = start();
    let c = crew(&p);
    let (id, _) = channel(&p, &c);
    assert_eq!(send(&p, &c, &c.rahul, &id, json!({"body": "x".repeat(16 * 1024)})).0, 200);
    let r = send(&p, &c, &c.rahul, &id, json!({"body": "x".repeat(16 * 1024 + 1)}));
    assert_eq!((r.0, r.1["error"]["code"].as_str()), (413, Some("too_large")));
    let r = send(&p, &c, &c.rahul, &id, json!({"body": "x", "subject": "s".repeat(257)}));
    assert_eq!(r.0, 413);
    assert_eq!(send(&p, &c, &c.rahul, &id, json!({"body": "   "})).0, 400);
}

#[test]
fn new_messages_reach_the_feed_of_their_readers_only() {
    let p = start();
    let c = crew(&p);
    let (id, _) = channel(&p, &c);
    let org = &c.w.org;
    let events = format!("/orgs/{org}/events");
    let inside = p.sse(&events, &c.priya, None);
    let outside = p.sse(&events, &c.lena, None);
    assert_eq!(inside.next_event(WAIT).unwrap().event, "ready");
    assert_eq!(outside.next_event(WAIT).unwrap().event, "ready");

    p.ok(send(&p, &c, &c.rahul, &id, json!({"body": "small"})));
    p.ok(send(&p, &c, &c.rahul, &id, json!({"body": "y".repeat(12 * 1024)})));
    p.ok(p.post(&format!("/orgs/{org}/skills"), &c.w.op, json!({"name": "marker", "body": "b"})));

    let got = inside.collect_until("skill.published", WAIT).expect("events");
    let kinds: Vec<&str> = got.iter().map(|f| f.event.as_str()).collect();
    assert_eq!(kinds, vec!["message.created", "message.created", "skill.published"]);
    let small = got[0].json();
    assert_eq!((small["target"].clone(), small["scope"]["kind"].as_str()), (json!({"kind": "conversation", "id": id}), Some("workspace")));
    assert_eq!((small["data"]["conversation"].as_str(), small["data"]["seq"].as_i64(), small["data"]["message"]["body"].as_str()), (Some(id.as_str()), Some(1), Some("small")));
    let big = got[1].json();
    assert_eq!(big["data"]["seq"], 2);
    assert!(big["data"].get("message").is_none(), "a large message is fetched with ?since=");
    assert!(big["data"].to_string().len() <= 8 * 1024);

    let lena = outside.collect_until("skill.published", WAIT).expect("marker");
    assert_eq!(lena.iter().map(|f| f.event.as_str()).collect::<Vec<_>>(), vec!["skill.published"]);
    let polled = p.ok(p.get(&format!("{events}?since=0"), &c.lena));
    assert!(polled["events"].as_array().unwrap().iter().all(|e| e["type"] != "message.created"));
}

/// A standalone install: an account registered on an open portal makes its own org and talks in it.
#[test]
fn a_standalone_install_makes_its_own_org_and_chats_in_it() {
    let p = start();
    let _operator = p.register("it@portal.test", "IT", None);
    let (solo, v) = p.register("solo@indie.test", "Solo", None);
    assert_eq!(v["user"]["isOperator"], false);
    let org = p.ok(p.post("/orgs", &solo, json!({"name": "Indie", "slug": "indie"})))["org"]["id"].as_str().unwrap().to_string();
    let conv = p.ok(p.post(&format!("/orgs/{org}/conversations"), &solo, json!({"kind": "channel", "title": "notes", "members": []})))["conversation"].clone();
    assert_eq!(conv["scope"], json!({"kind": "org", "id": org}));
    let id = conv["id"].as_str().unwrap();
    let m = p.ok(p.post(&format!("/orgs/{org}/conversations/{id}/messages"), &solo, json!({"body": "first", "clientId": "c1"})))["message"].clone();
    assert_eq!(m["seq"], 1);
    let history = p.ok(p.get(&format!("/orgs/{org}/conversations/{id}/messages"), &solo));
    assert_eq!(history["messages"][0]["body"], "first");
}

fn member_list(v: &Value) -> Vec<String> {
    let mut m: Vec<String> = v["conversation"]["members"].as_array().unwrap().iter().map(|a| a.as_str().unwrap().to_string()).collect();
    m.sort();
    m
}

#[test]
fn the_creator_or_an_org_admin_changes_members_and_anyone_leaves() {
    let p = start();
    let c = crew(&p);
    let (id, priya) = channel(&p, &c);
    let members = format!("{}/{id}/members", convs(&c));
    let (lena, olga) = (format!("user:{}", me(&p, &c.lena)), format!("user:{}", me(&p, &c.outsider)));
    let rahul = format!("user:{}", c.rahul_id);
    let priya = format!("user:{priya}");

    // Before she is in it, a guest who sees the workspace learns nothing here, not even by "leaving".
    let outside = p.post(&members, &c.lena, json!({"remove": [lena]}));
    assert_eq!(code(&outside), (403, Some("not_a_member")));
    assert!(!outside.1.to_string().contains("eng") && !outside.1.to_string().contains(&priya), "{}", outside.1);
    // The creator adds her; she reads from then on. Adding her again changes nothing.
    let v = p.ok(p.post(&members, &c.rahul, json!({"add": [lena]})));
    let mut want = vec![lena.clone(), priya.clone(), rahul.clone()];
    want.sort();
    assert_eq!(member_list(&v), want);
    assert_eq!(member_list(&p.ok(p.post(&members, &c.rahul, json!({"add": [lena]})))), want);
    assert_eq!(p.get(&format!("{}/{id}/messages", convs(&c)), &c.lena).0, 200);
    // Nobody joins who could not read it.
    assert_eq!(code(&p.post(&members, &c.rahul, json!({"add": [olga]}))), (400, Some("unknown_member")));

    // Another member may not add or remove others; an outsider learns nothing.
    assert_eq!(code(&p.post(&members, &c.priya, json!({"remove": [rahul]}))), (403, Some("not_allowed")));
    assert_eq!(code(&p.post(&members, &c.priya, json!({"add": ["bot:x/y"]}))), (403, Some("not_allowed")));
    assert_eq!(p.post(&members, &c.outsider, json!({"remove": [olga]})).0, 404);

    // priya leaves, and from then on she is an outsider here as everywhere else in it.
    assert!(!member_list(&p.ok(p.post(&members, &c.priya, json!({"remove": [priya]})))).contains(&priya));
    assert_eq!(code(&p.post(&members, &c.priya, json!({"remove": [priya]}))), (403, Some("not_a_member")));
    assert_eq!(code(&p.get(&format!("{}/{id}", convs(&c)), &c.priya)), (403, Some("not_a_member")));
    assert_eq!(code(&p.post(&members, &c.priya, json!({"add": [priya]}))), (403, Some("not_a_member")));

    // An org admin who is not in it may change it.
    let v = p.ok(p.post(&members, &c.w.op, json!({"add": [priya], "remove": [lena]})));
    let mut want = vec![priya.clone(), rahul.clone()];
    want.sort();
    assert_eq!(member_list(&v), want);
    assert_eq!(code(&p.get(&format!("{}/{id}", convs(&c)), &c.lena)), (403, Some("not_a_member")));

    // A direct message keeps its two.
    let dm = p.ok(p.post(&convs(&c), &c.rahul, json!({"kind": "dm", "members": [priya]})))["conversation"]["id"].as_str().unwrap().to_string();
    assert_eq!(p.post(&format!("{}/{dm}/members", convs(&c)), &c.rahul, json!({"add": [lena]})).0, 400);
}

#[test]
fn everyone_in_a_channel_hears_who_is_in_it_changed_and_so_does_whoever_was_taken_out() {
    let p = start();
    let c = crew(&p);
    let lena = format!("user:{}", me(&p, &c.lena));
    let heard = |t: &str| p.ok(p.get(&format!("/orgs/{}/events?since=0", c.w.org), t))["events"].as_array().unwrap().iter().filter(|e| e["type"] == "conversation.members").cloned().collect::<Vec<_>>();
    // Whoever is put in a new channel hears of it before anybody wrote there.
    let (id, _) = channel(&p, &c);
    let members = format!("{}/{id}/members", convs(&c));
    assert_eq!((heard(&c.priya).len(), heard(&c.lena).len()), (1, 0));

    // Somebody new hears it, though nothing was written yet, and so do the people who were there.
    p.ok(p.post(&members, &c.rahul, json!({"add": [lena]})));
    let news = heard(&c.lena).pop().unwrap();
    assert_eq!((&news["target"]["id"], &news["data"]), (&json!(id), &json!({"conversation": id})));
    let there = heard(&c.priya).len();
    // Nobody new, no news.
    p.ok(p.post(&members, &c.rahul, json!({"add": [lena]})));
    assert_eq!(heard(&c.priya).len(), there);

    // Taken out, she hears that much and nothing more of it: not where it is, nor who did it. Afterwards it is not her news.
    p.ok(p.post(&members, &c.rahul, json!({"remove": [lena]})));
    let news = heard(&c.lena);
    assert_eq!(news.len(), 1, "{news:?}");
    assert_eq!(news[0]["data"], json!({"conversation": id}));
    assert!(news[0]["workspaceId"].is_null() && news[0]["actorId"].is_null(), "{news:?}");
    assert_eq!(heard(&c.priya).len(), there + 1);
    assert!(heard(&c.outsider).is_empty());
}

#[test]
fn whoever_may_change_who_is_in_a_channel_renames_it_for_everyone() {
    let p = start();
    let c = crew(&p);
    let (id, priya) = channel(&p, &c);
    let at = format!("{}/{id}", convs(&c));
    let rename = |t: &str, title: &str| p.patch(&at, t, json!({"title": title}));
    let events = |t: &str| p.ok(p.get(&format!("/orgs/{}/events?since=0", c.w.org), t))["events"].as_array().unwrap().iter().filter(|e| e["type"] == "conversation.renamed").cloned().collect::<Vec<_>>();
    let title = |t: &str| p.ok(p.get(&at, t))["conversation"]["title"].clone();
    let old = title(&c.rahul);

    // Before anybody wrote in it, everyone in it hears that the name changed, not what it is now; nobody else does.
    assert_eq!(p.ok(rename(&c.rahul, "  Posters "))["conversation"]["title"], "Posters");
    assert_eq!(title(&c.priya), "Posters");
    assert_eq!(events(&c.priya).len(), 1);
    assert_eq!(events(&c.priya)[0]["data"], json!({"conversation": id}));
    assert!(events(&c.lena).is_empty() && events(&c.outsider).is_empty());
    // The same name again changes nothing, and nothing in it became unread.
    p.ok(rename(&c.rahul, "Posters"));
    assert_eq!(events(&c.priya).len(), 1);
    assert_eq!(p.ok(p.get(&at, &c.priya))["conversation"]["unread"], 0);

    // Two at once: the second hears what the first called it, instead of writing over it. The same name is no clash.
    let from = |t: &str, was: &str, title: &str| p.patch(&at, t, json!({"title": title, "was": was}));
    p.ok(from(&c.w.op, "Posters", "Print"));
    let late = from(&c.rahul, "Posters", "Flyers");
    assert_eq!((code(&late), &late.1["error"]["detail"]["title"]), ((409, Some("renamed")), &json!("Print")));
    p.ok(from(&c.rahul, "Posters", "Print"));
    assert_eq!(title(&c.priya), "Print");
    p.ok(from(&c.rahul, "Print", "Posters"));

    // Another member does not, somebody outside learns nothing, and an org admin does, also from outside it.
    assert_eq!(code(&rename(&c.priya, "Mine")), (403, Some("not_allowed")));
    assert_eq!(code(&rename(&c.lena, "Mine")), (403, Some("not_a_member")));
    assert_eq!(rename(&c.outsider, "Mine").0, 404);
    assert!(![&c.priya, &c.lena, &c.outsider].iter().any(|t| rename(t, "Mine").1.to_string().contains("Posters")));
    p.ok(rename(&c.w.op, old.as_str().unwrap()));
    assert_eq!(title(&c.priya), old);
    // Taken out of it, not even the person who started it.
    let rahul = p.ok(p.get("/me", &c.rahul))["user"]["id"].as_str().unwrap().to_string();
    let members = |v: Value| p.ok(p.post(&format!("{at}/members"), &c.w.op, v));
    members(json!({"remove": [format!("user:{rahul}")]}));
    assert_eq!(code(&rename(&c.rahul, "Mine")), (403, Some("not_a_member")));
    members(json!({"add": [format!("user:{rahul}")]}));

    // A name is a name.
    assert_eq!((rename(&c.rahul, "  ").0, rename(&c.rahul, &"n".repeat(201)).0), (400, 400));
    // Only a channel has one that can change, and one that is joined by its name keeps it.
    let make = |v: Value| p.ok(p.post(&convs(&c), &c.rahul, v))["conversation"]["id"].as_str().unwrap().to_string();
    let mail = make(json!({"kind": "mail", "title": "Plan", "members": [format!("user:{priya}")]}));
    let open = make(json!({"kind": "channel", "title": "lobby", "open": true, "scope": {"kind": "workspace", "id": c.w.eng}}));
    for x in [mail, open] {
        assert_eq!(p.patch(&format!("{}/{x}", convs(&c)), &c.rahul, json!({"title": "Other"})).0, 400);
    }
}

#[test]
fn one_message_is_read_by_its_id_as_it_reads_now_by_whoever_may_read_it() {
    let p = start();
    let c = crew(&p);
    let (id, priya) = channel(&p, &c);
    let messages = format!("{}/{id}/messages", convs(&c));
    let said = p.ok(p.post(&messages, &c.rahul, json!({"body": "The hall is free on Monday."})))["message"]["id"].as_str().unwrap().to_string();
    let at = format!("{messages}/{said}");
    assert_eq!(p.ok(p.get(&at, &c.priya))["message"]["body"], "The hall is free on Monday.");

    // Whoever is not in the conversation learns nothing of it, and neither does an id from another one.
    for t in [&c.lena, &c.outsider] {
        let r = p.get(&at, t);
        assert!(matches!(r.0, 403 | 404) && !r.1.to_string().contains("hall"));
    }
    let other = p.ok(p.post(&convs(&c), &c.rahul, json!({"kind": "dm", "members": [format!("user:{priya}")]})))["conversation"]["id"].as_str().unwrap().to_string();
    assert_eq!(p.get(&format!("{}/{other}/messages/{said}", convs(&c)), &c.priya).0, 404);
    assert_eq!(p.get(&format!("{messages}/msg_none"), &c.priya).0, 404);

    // As it reads now: corrected, then taken back.
    p.ok(p.patch(&at, &c.rahul, json!({"body": "The hall is free on Tuesday."})));
    assert_eq!(p.ok(p.get(&at, &c.priya))["message"]["body"], "The hall is free on Tuesday.");
    p.ok(p.delete(&at, &c.rahul));
    let gone = p.ok(p.get(&at, &c.priya))["message"].clone();
    assert!(gone["removed"].is_number() && !gone.to_string().contains("hall"));
}

#[test]
fn an_open_channel_is_joined_by_asking_for_it_again() {
    let p = start();
    let c = crew(&p);
    let eng = json!({"kind": "workspace", "id": c.w.eng});
    let ask = |t: &str, title: &str, scope: &Value, open: bool| p.post(&convs(&c), t, json!({"kind": "channel", "title": title, "scope": scope, "members": [], "open": open}));
    let first = p.ok(ask(&c.rahul, "canvas:canvas", &eng, true))["conversation"].clone();
    let id = first["id"].as_str().unwrap().to_string();
    assert_eq!(first["open"], true);
    p.ok(send(&p, &c, &c.rahul, &id, json!({"body": "welcome"})));

    // priya asks for the same title in the same workspace: she is in it, once, however often she asks.
    let joined = p.ok(ask(&c.priya, "canvas:canvas", &eng, true));
    assert_eq!(joined["conversation"]["id"].as_str(), Some(id.as_str()));
    p.ok(ask(&c.priya, "canvas:canvas", &eng, true));
    assert_eq!(member_list(&joined).len(), 2);
    let priya = me(&p, &c.priya);
    assert_eq!(joined["conversation"]["names"][format!("user:{priya}")], "priya");
    assert_eq!(joined["conversation"]["names"][format!("user:{}", c.rahul_id)], "rahul");
    assert_eq!(p.ok(p.get(&format!("{}/{id}/messages", convs(&c)), &c.priya))["messages"][0]["body"], "welcome");

    // Another scope is another channel; a guest cannot join; someone who cannot see the workspace cannot either.
    let support = json!({"kind": "workspace", "id": c.w.support});
    assert_ne!(p.ok(ask(&c.outsider, "canvas:canvas", &support, true))["conversation"]["id"].as_str(), Some(id.as_str()));
    assert_eq!(code(&ask(&c.lena, "canvas:canvas", &eng, true)), (403, Some("read_only")));
    assert_eq!(ask(&c.outsider, "canvas:canvas", &eng, true).0, 404);
    assert_eq!(p.post(&convs(&c), &c.rahul, json!({"kind": "mail", "title": "x", "members": [], "open": true})).0, 400);

    // A mention brings someone who can see the workspace in, guests too (to read); nobody else.
    let lena = me(&p, &c.lena);
    p.ok(send(&p, &c, &c.rahul, &id, json!({"body": format!("@{{user:{lena}}} and @olga@acme.test, have a look")})));
    let got = p.ok(p.get(&format!("/orgs/{}/notifications", c.w.org), &c.lena))["notifications"].clone();
    assert_eq!((got.as_array().map(Vec::len), got[0]["conversationId"].as_str()), (Some(1), Some(id.as_str())));
    assert_eq!(p.ok(p.get(&format!("{}/{id}/messages", convs(&c)), &c.lena))["messages"].as_array().unwrap().len(), 2);
    assert_eq!(code(&send(&p, &c, &c.lena, &id, json!({"body": "thanks"}))), (403, Some("read_only")));
    assert_eq!(p.ok(p.get(&format!("/orgs/{}/notifications", c.w.org), &c.outsider))["notifications"], json!([]));
    assert_eq!(p.get(&format!("{}/{id}", convs(&c)), &c.outsider).0, 404);

    // An ordinary channel is never joined by its title: asking makes another one, open or not, and the first stays closed.
    let secret = p.ok(ask(&c.priya, "secret", &eng, false))["conversation"]["id"].as_str().unwrap().to_string();
    p.ok(send(&p, &c, &c.priya, &secret, json!({"body": "just me"})));
    for open in [false, true] {
        let other = p.ok(ask(&c.rahul, "secret", &eng, open));
        assert_ne!(other["conversation"]["id"].as_str(), Some(secret.as_str()));
        assert_eq!(member_list(&other), vec![format!("user:{}", c.rahul_id)]);
    }
    assert_eq!(code(&p.get(&format!("{}/{secret}/messages", convs(&c)), &c.rahul)), (403, Some("not_a_member")));
}

#[test]
fn a_mark_answers_a_message_for_those_who_read_it_and_tells_nobody() {
    let p = start();
    let c = crew(&p);
    let (id, priya) = channel(&p, &c);
    let said = |body: &str| p.ok(send(&p, &c, &c.rahul, &id, json!({"body": body})))["message"]["id"].as_str().unwrap().to_string();
    let (first, second) = (said("who can check the phones?"), said("and the florist?"));
    let marks = |t: &str, q: &str| p.get(&format!("{}/{id}/reactions{q}", convs(&c)), t);
    let mark = |t: &str, m: &str, emoji: &str, on: bool| p.post(&format!("{}/{id}/messages/{m}/reactions", convs(&c)), t, json!({"emoji": emoji, "on": on}));
    let events = || p.ok(p.get(&format!("/orgs/{}/events?since=0", c.w.org), &c.rahul))["events"].as_array().unwrap().iter().filter(|e| e["type"] == "message.reacted").cloned().collect::<Vec<_>>();
    assert_eq!(p.ok(marks(&c.priya, "")), json!({"conversation": id, "canReact": true, "canChange": true, "reactions": []}));

    // On, on again (the same answer, no second event), someone else's, another kind.
    let one = p.ok(mark(&c.priya, &first, "👍", true));
    assert_eq!(one, json!({"message": first, "seq": 1, "marks": [{"emoji": "👍", "by": [priya]}]}));
    assert_eq!(p.ok(mark(&c.priya, &first, "👍", true)), one);
    p.ok(mark(&c.rahul, &first, "👍", true));
    p.ok(mark(&c.priya, &second, "✅", true));
    assert_eq!(p.ok(marks(&c.rahul, ""))["reactions"], json!([
        {"message": first, "seq": 1, "marks": [{"emoji": "👍", "by": [priya, c.rahul_id]}]},
        {"message": second, "seq": 2, "marks": [{"emoji": "✅", "by": [priya]}]},
    ]));
    assert_eq!(p.ok(marks(&c.rahul, "?since=1&limit=1"))["reactions"].as_array().unwrap().len(), 1);
    // Off takes only one's own.
    assert_eq!(p.ok(mark(&c.priya, &first, "👍", false))["marks"], json!([{"emoji": "👍", "by": [c.rahul_id]}]));
    // The event names the message and nothing about the mark.
    let got = events();
    assert_eq!(got.len(), 4, "{got:?}");
    assert_eq!(got[0]["data"], json!({"conversation": id, "message": first, "seq": 1}));
    // Nobody is told, and the conversation is as unread as it was.
    assert_eq!(p.ok(p.get(&format!("/orgs/{}/notifications", c.w.org), &c.rahul))["notifications"], json!([]));
    assert_eq!(p.ok(p.get(&convs(&c), &c.priya))["conversations"][0]["unread"], 2);

    // Not any mark, not a message of elsewhere, not from outside the conversation.
    assert_eq!(mark(&c.priya, &first, "💣", true).0, 400);
    assert_eq!(mark(&c.priya, "msg_nowhere", "👍", true).0, 404);
    let other = p.ok(p.post(&convs(&c), &c.rahul, json!({"kind": "dm", "members": [format!("user:{priya}")]})))["conversation"]["id"].as_str().unwrap().to_string();
    assert_eq!(p.post(&format!("{}/{other}/messages/{first}/reactions", convs(&c)), &c.priya, json!({"emoji": "👍", "on": true})).0, 404);
    assert_eq!(code(&mark(&c.lena, &first, "👍", true)).0, 403);
    assert_eq!(marks(&c.lena, "").0, 403);

    // A viewer reads the marks but puts none.
    let (vik, vik_id) = add_viewer(&p, &c, "vik@acme.test");
    p.ok(p.post(&format!("{}/{id}/members", convs(&c)), &c.rahul, json!({"add": [format!("user:{vik_id}")]})));
    let seen = p.ok(marks(&vik, "?since=1"));
    assert_eq!((seen["canReact"].as_bool(), seen["reactions"][0]["message"].as_str()), (Some(false), Some(second.as_str())));
    assert_eq!(code(&mark(&vik, &second, "👍", true)), (403, Some("read_only")));

    // Someone added to a mail later neither sees nor marks what was written before.
    let mail = p.ok(p.post(&convs(&c), &c.rahul, json!({"kind": "mail", "title": "Plan", "members": [format!("user:{priya}")]})))["conversation"]["id"].as_str().unwrap().to_string();
    let old = p.ok(send(&p, &c, &c.rahul, &mail, json!({"subject": "Plan", "body": "between us"})))["message"]["id"].as_str().unwrap().to_string();
    let room = format!("{}/{mail}", convs(&c));
    p.ok(p.post(&format!("{room}/messages/{old}/reactions"), &c.priya, json!({"emoji": "👀", "on": true})));
    p.ok(p.post(&format!("{room}/members"), &c.rahul, json!({"add": [format!("user:{vik_id}")]})));
    assert_eq!(p.ok(p.get(&format!("{room}/reactions?since=0"), &vik)), json!({"conversation": mail, "canReact": true, "canChange": false, "reactions": []}));
    assert_eq!(p.post(&format!("{room}/messages/{old}/reactions"), &vik, json!({"emoji": "👍", "on": true})).0, 404);
}

#[test]
fn a_message_is_kept_at_the_top_for_everyone_in_the_conversation() {
    let p = start();
    let c = crew(&p);
    let (id, priya) = channel(&p, &c);
    let say = |body: &str| p.ok(send(&p, &c, &c.rahul, &id, json!({"body": body})))["message"]["id"].as_str().unwrap().to_string();
    let (first, second) = (say("The door code changes on Friday"), say(&"word ".repeat(100)));
    let pins = |t: &str| p.get(&format!("{}/{id}/pins", convs(&c)), t);
    let pin = |t: &str, m: &str, on: bool| p.post(&format!("{}/{id}/messages/{m}/pin", convs(&c)), t, json!({"on": on}));
    let events = || p.ok(p.get(&format!("/orgs/{}/events?since=0", c.w.org), &c.rahul))["events"].as_array().unwrap().iter().filter(|e| e["type"] == "message.pinned").cloned().collect::<Vec<_>>();
    assert_eq!(p.ok(pins(&c.priya)), json!({"conversation": id, "canPin": true, "pins": []}));

    // Up, up again (the same answer, no second event), and a long one is cut at a word.
    let one = p.ok(pin(&c.priya, &first, true));
    let up = &one["pins"][0];
    assert_eq!((up["message"].as_str(), up["text"].as_str(), up["by"].as_str(), up.get("cut")), (Some(first.as_str()), Some("The door code changes on Friday"), Some(priya.as_str()), None));
    assert_eq!(p.ok(pin(&c.rahul, &first, true)), one);
    std::thread::sleep(std::time::Duration::from_millis(3));
    p.ok(pin(&c.rahul, &second, true));
    let both = p.ok(pins(&c.priya))["pins"].clone();
    assert_eq!((both[0]["message"].as_str(), both[1]["message"].as_str(), both[0]["cut"].as_bool()), (Some(second.as_str()), Some(first.as_str()), Some(true)));
    assert!(both[0]["text"].as_str().unwrap().ends_with("word") && both[0]["text"].as_str().unwrap().len() <= 300);
    assert_eq!(events().len(), 2);
    assert_eq!(events()[0]["data"], json!({"conversation": id, "message": first, "seq": 1}));
    // Nobody is told, and the conversation is as unread as it was.
    assert_eq!(p.ok(p.get(&format!("/orgs/{}/notifications", c.w.org), &c.rahul))["notifications"], json!([]));
    assert_eq!(p.ok(p.get(&convs(&c), &c.priya))["conversations"][0]["unread"], 2);
    // Corrected words are the ones kept; taken back, it is gone from the top and cannot go up again. Anyone takes one down.
    p.ok(p.patch(&format!("{}/{id}/messages/{first}", convs(&c)), &c.rahul, json!({"body": "The door code changes on Monday"})));
    assert_eq!(p.ok(pins(&c.priya))["pins"][1]["text"], "The door code changes on Monday");
    p.ok(p.delete(&format!("{}/{id}/messages/{first}", convs(&c)), &c.rahul));
    assert_eq!(p.ok(pins(&c.priya))["pins"].as_array().unwrap().len(), 1);
    assert_eq!(pin(&c.priya, &first, true).0, 400);
    assert_eq!(p.ok(pin(&c.priya, &second, false))["pins"], json!([]));

    // Ten at most; one that is there already is no eleventh.
    let many: Vec<String> = (0..11).map(|n| say(&format!("Line {n}"))).collect();
    for m in &many[..10] {
        p.ok(pin(&c.priya, m, true));
    }
    assert_eq!(pin(&c.priya, &many[10], true).0, 400);
    p.ok(pin(&c.priya, &many[0], true));
    // One of the ten is taken back by who wrote it: its place is free.
    p.ok(p.delete(&format!("{}/{id}/messages/{}", convs(&c), many[9]), &c.rahul));
    p.ok(pin(&c.priya, &many[10], true));

    // Not a message of elsewhere, not from outside the conversation; a viewer reads the list and changes nothing.
    assert_eq!(pin(&c.priya, "msg_nowhere", true).0, 404);
    assert_eq!((code(&pin(&c.lena, &many[0], false)).0, pins(&c.lena).0), (403, 403));
    let (vik, vik_id) = add_viewer(&p, &c, "vik@acme.test");
    p.ok(p.post(&format!("{}/{id}/members", convs(&c)), &c.rahul, json!({"add": [format!("user:{vik_id}")]})));
    let seen = p.ok(pins(&vik));
    assert_eq!((seen["canPin"].as_bool(), seen["pins"].as_array().unwrap().len()), (Some(false), 10));
    assert_eq!(code(&pin(&vik, &many[0], false)), (403, Some("read_only")));

    // Someone added to a mail later neither sees what was kept from before nor keeps it.
    let mail = p.ok(p.post(&convs(&c), &c.rahul, json!({"kind": "mail", "members": [format!("user:{priya}")], "title": "Plans"})))["conversation"]["id"].as_str().unwrap().to_string();
    let room = format!("{}/{mail}", convs(&c));
    let old = p.ok(send(&p, &c, &c.rahul, &mail, json!({"body": "before", "subject": "Plans"})))["message"]["id"].as_str().unwrap().to_string();
    p.ok(p.post(&format!("{room}/messages/{old}/pin"), &c.priya, json!({"on": true})));
    p.ok(p.post(&format!("{room}/members"), &c.rahul, json!({"add": [format!("user:{vik_id}")]})));
    assert_eq!(p.ok(p.get(&format!("{room}/pins"), &vik))["pins"], json!([]));
    assert_eq!(p.post(&format!("{room}/messages/{old}/pin"), &vik, json!({"on": false})).0, 404);

    // The list is full of what somebody who came later cannot see: they hear why they cannot keep one.
    let line = |n: usize| p.ok(send(&p, &c, &c.rahul, &mail, json!({"body": format!("Line {n}")})))["message"]["id"].as_str().unwrap().to_string();
    for n in 1..10 {
        p.ok(p.post(&format!("{room}/messages/{}/pin", line(n)), &c.priya, json!({"on": true})));
    }
    let (noor, noor_id) = p.join(&c.w.op, &c.w.org, "noor@acme.test", "member", &[&c.w.eng]);
    p.ok(p.post(&format!("{room}/members"), &c.rahul, json!({"add": [format!("user:{noor_id}")]})));
    let new = line(10);
    let full = |t: &str| p.post(&format!("{room}/messages/{new}/pin"), t, json!({"on": true}));
    assert_eq!(p.ok(p.get(&format!("{room}/pins"), &noor))["pins"], json!([]));
    assert!(full(&noor).1.to_string().contains("All of them are from before you joined"), "{:?}", full(&noor));
    assert!(full(&c.priya).1.to_string().contains("pinned already. Unpin one first.\""), "{:?}", full(&c.priya));
}

#[test]
fn a_person_corrects_or_takes_back_what_they_wrote_and_everyone_reads_the_same() {
    let p = start();
    let c = crew(&p);
    let (id, priya) = channel(&p, &c);
    let say = |body: Value| p.ok(send(&p, &c, &c.rahul, &id, body))["message"]["id"].as_str().unwrap().to_string();
    let first = say(json!({"body": "Doors open at 9", "clientId": "c_1"}));
    let second = say(json!({"body": "Lena brings the badges"}));
    let one = |m: &str| format!("{}/{id}/messages/{m}", convs(&c));
    let history = |t: &str| p.ok(p.get(&format!("{}/{id}/messages", convs(&c)), t))["messages"].as_array().unwrap().clone();
    let events = |kind: &str| p.ok(p.get(&format!("/orgs/{}/events?since=0", c.w.org), &c.rahul))["events"].as_array().unwrap().iter().filter(|e| e["type"] == kind).cloned().collect::<Vec<_>>();
    let inbox = |t: &str| p.ok(p.get(&format!("/orgs/{}/notifications", c.w.org), t))["notifications"].as_array().unwrap().clone();

    // Its place, time and who has read it stay; the words and who they name change.
    let was = history(&c.priya)[0].clone();
    let now = p.ok(p.patch(&one(&first), &c.rahul, json!({"body": format!("Doors open at 8, @{{user:{priya}}}")})))["message"].clone();
    assert_eq!((now["seq"].clone(), now["at"].clone(), now["mentions"].clone()), (was["seq"].clone(), was["at"].clone(), json!([format!("user:{priya}")])));
    assert!(now["edited"].as_i64().unwrap() >= was["at"].as_i64().unwrap() && was.get("edited").is_none());
    assert_eq!(history(&c.priya)[0], now);
    assert_eq!(p.ok(p.get(&convs(&c), &c.priya))["conversations"][0]["unread"], 2);
    // Someone named only now is told, once, and reads the words as they are.
    assert_eq!(inbox(&c.priya).len(), 1);
    p.ok(p.patch(&one(&first), &c.rahul, json!({"body": format!("Doors open at 8:30, @{{user:{priya}}}")})));
    let told = inbox(&c.priya);
    assert_eq!((told.len(), told[0]["body"].as_str().unwrap().contains("8:30")), (1, true), "{told:?}");
    // No longer named: it is not in their inbox either.
    let last = p.ok(p.patch(&one(&first), &c.rahul, json!({"body": "Doors open at 8:30"})))["message"].clone();
    assert_eq!(inbox(&c.priya), Vec::<Value>::new());
    // The same words again say nothing to anyone, and the send that made it is still that send.
    assert_eq!(p.ok(p.patch(&one(&first), &c.rahul, json!({"body": "Doors open at 8:30"})))["message"], last);
    assert_eq!(p.ok(send(&p, &c, &c.rahul, &id, json!({"body": "Doors open at 9", "clientId": "c_1"})))["message"], last);
    // The event names the message, never its words; the old ones left the log.
    let changed = events("message.changed");
    assert_eq!(changed.len(), 3, "{changed:?}");
    assert_eq!(changed[0]["data"], json!({"conversation": id, "message": first, "seq": 1}));
    let made = events("message.created");
    assert_eq!((made[0]["data"].get("message"), made[1]["data"]["message"]["id"].as_str()), (None, Some(second.as_str())));

    // Taken back: a sentence in its place, its marks gone, found by nobody, and it stays that way.
    p.ok(p.post(&format!("{}/reactions", one(&second)), &c.priya, json!({"emoji": "👍", "on": true})));
    let reply = p.ok(send(&p, &c, &c.priya, &id, json!({"body": "thanks", "replyTo": second})))["message"]["id"].as_str().unwrap().to_string();
    let gone = p.ok(p.delete(&one(&second), &c.rahul))["message"].clone();
    assert_eq!((gone["body"].as_str(), gone["seq"].as_i64(), gone["removed"].is_i64()), (Some("This message was taken back."), Some(2), true));
    assert_eq!(p.ok(p.delete(&one(&second), &c.rahul))["message"], gone);
    assert_eq!((history(&c.priya)[1].clone(), history(&c.priya)[2]["replyTo"].as_str()), (gone, Some(second.as_str())));
    assert_eq!(p.ok(p.get(&format!("{}/{id}/reactions", convs(&c)), &c.priya))["reactions"], json!([]));
    assert_eq!(p.ok(p.get(&format!("{}/search?q=badges", convs(&c)), &c.priya))["matches"], json!([]));
    assert_eq!(p.ok(p.get(&format!("{}/search?q=taken", convs(&c)), &c.priya))["matches"], json!([]));
    assert_eq!(events("message.changed").len(), 4);
    assert_eq!(p.patch(&one(&second), &c.rahul, json!({"body": "again"})).0, 400);
    assert_eq!(p.post(&format!("{}/reactions", one(&second)), &c.priya, json!({"emoji": "👍", "on": true})).0, 400);
    // An answer that is taken back leaves the inbox of whoever it answered.
    let answer = p.ok(send(&p, &c, &c.priya, &id, json!({"body": "at 8:30?", "replyTo": first})))["message"]["id"].as_str().unwrap().to_string();
    assert!(inbox(&c.rahul).iter().any(|n| n["body"] == "at 8:30?"));
    p.ok(p.delete(&one(&answer), &c.priya));
    assert!(!inbox(&c.rahul).iter().any(|n| n["body"] == "at 8:30?"));

    // Only one's own, only here, with something in it, and not a question others have answered.
    assert_eq!(p.patch(&one(&first), &c.priya, json!({"body": "Doors open at 7"})).0, 403);
    assert_eq!(p.delete(&one(&reply), &c.rahul).0, 403);
    assert_eq!(p.delete(&one(&first), &c.lena).0, 403);
    assert_eq!(p.patch(&one(&first), &c.rahul, json!({"body": "  "})).0, 400);
    assert_eq!(p.patch(&one("msg_nowhere"), &c.rahul, json!({"body": "x"})).0, 404);
    let question = say(json!({"subject": "question", "body": "Which door?\n1. Front\n2. Back"}));
    assert_eq!(p.patch(&one(&question), &c.rahul, json!({"body": "Which door?\n1. Back\n2. Front"})).0, 400);
    assert!(p.ok(p.delete(&one(&question), &c.rahul))["message"].get("subject").is_none());

    // Mail stays as it was sent.
    let mail = p.ok(p.post(&convs(&c), &c.rahul, json!({"kind": "mail", "title": "Plan", "members": [format!("user:{priya}")]})))["conversation"]["id"].as_str().unwrap().to_string();
    let sent = p.ok(send(&p, &c, &c.rahul, &mail, json!({"body": "as agreed"})))["message"]["id"].as_str().unwrap().to_string();
    let letter = format!("{}/{mail}/messages/{sent}", convs(&c));
    assert_eq!((p.patch(&letter, &c.rahul, json!({"body": "as not agreed"})).0, p.delete(&letter, &c.rahul).0), (400, 400));
}

/// The questions somebody asked come back with who was asked and what people picked, and only to them.
#[test]
fn questions_you_asked_come_with_what_people_picked() {
    let p = start();
    let c = crew(&p);
    let (priya, asked) = (me(&p, &c.priya), format!("{}/questions", convs(&c)));
    let eng = json!({"kind": "workspace", "id": c.w.eng});
    let id = p.ok(p.post(&convs(&c), &c.rahul, json!({"kind": "channel", "title": "comments:notes:n1", "scope": eng, "open": true, "members": []})))["conversation"]["id"].as_str().unwrap().to_string();
    p.ok(send(&p, &c, &c.rahul, &id, json!({"body": "hello"})));
    let body = format!("@{{user:{priya}}} Which door?\n1. Front\n2. Back");
    let question = p.ok(send(&p, &c, &c.rahul, &id, json!({"subject": "question", "body": body})))["message"]["id"].as_str().unwrap().to_string();
    let theirs = p.ok(send(&p, &c, &c.priya, &id, json!({"subject": "question", "body": "Tea?\n1. Yes\n2. No"})))["message"]["id"].as_str().unwrap().to_string();

    let ops = format!("/orgs/{}/collab/workspace/{}/core/picks/ops", c.w.org, c.w.eng);
    let value = |picks: Value| json!({"v": 1, "conversation": id, "place": 2, "picks": picks});
    p.ok(p.post(&ops, &c.priya, json!({"session": "s", "ops": [
        {"op": "set", "id": format!("pick:{question}:{priya}"), "value": value(json!([1]))},
        {"op": "set", "id": format!("pick:{theirs}:{priya}"), "value": value(json!([0]))},
    ]})));

    let got = p.ok(p.get(&asked, &c.rahul));
    let all = got["questions"].as_array().unwrap();
    assert_eq!(all.len(), 1, "only one's own, and only questions: {got}");
    assert_eq!((&all[0]["message"]["id"], &all[0]["title"], &all[0]["workspaceId"], &all[0]["projectId"]), (&json!(question), &json!("comments:notes:n1"), &json!(c.w.eng), &Value::Null));
    let entries = all[0]["entries"].as_object().unwrap();
    assert_eq!(entries.len(), 1, "what is about another question is not in it");
    let pick = &entries[&format!("pick:{question}:{priya}")];
    assert_eq!((&pick["by"], &pick["value"]["picks"]), (&json!(priya), &json!([1])));
    assert!(got["names"][&priya].is_string());
    assert_eq!(p.ok(p.get(&asked, &c.priya))["questions"][0]["message"]["id"], json!(theirs));
    assert_eq!(p.ok(p.get(&asked, &c.outsider))["questions"], json!([]));
    let (stranger, _) = p.register("x@other.test", "X", None);
    assert_eq!(p.get(&asked, &stranger).0, 404);
    // Taken back, it is no question any more.
    p.ok(p.delete(&format!("{}/{id}/messages/{question}", convs(&c)), &c.rahul));
    assert_eq!(p.ok(p.get(&asked, &c.rahul))["questions"], json!([]));
}

/// What a person picked in a discussion's question is theirs, and so is the question of whoever asked it.
#[test]
fn what_people_picked_is_theirs() {
    let p = start();
    let c = crew(&p);
    let priya = me(&p, &c.priya);
    let id = p.ok(p.post(&convs(&c), &c.rahul, json!({"kind": "channel", "title": "comments:notes:n1", "scope": {"kind": "workspace", "id": c.w.eng}, "open": true, "members": []})))["conversation"]["id"].as_str().unwrap().to_string();
    let m = p.ok(send(&p, &c, &c.rahul, &id, json!({"subject": "question", "body": "Which door?\n1. Front\n2. Back"})))["message"]["id"].as_str().unwrap().to_string();
    let room = format!("/orgs/{}/collab/workspace/{}/core/picks", c.w.org, c.w.eng);
    let write = |who: &str, ops: Value| -> Vec<String> {
        let a = p.ok(p.post(&format!("{room}/ops"), who, json!({"session": "s", "ops": ops})));
        a["rejected"].as_array().unwrap().iter().map(|r| format!("{} {}", r["i"], r["code"].as_str().unwrap())).collect()
    };
    let none: [&str; 0] = [];
    let value = |more: Value| { let mut v = json!({"v": 1, "conversation": id, "place": 1}); v.as_object_mut().unwrap().extend(more.as_object().unwrap().clone()); v };
    let (pick, ask) = (format!("pick:{m}:{priya}"), format!("ask:{m}"));
    assert_eq!(write(&c.rahul, json!([{"op": "set", "id": ask, "value": value(json!({}))}])), none);
    assert_eq!(write(&c.priya, json!([{"op": "set", "id": pick, "value": value(json!({"picks": [1]}))}])), none);
    let not = json!([{"op": "set", "id": pick, "value": value(json!({"picks": [0]}))}, {"op": "del", "id": pick}]);
    assert_eq!(write(&c.rahul, not.clone()), ["0 not_yours", "1 not_yours"]);
    assert_eq!(write(&c.w.op, not), ["0 not_yours", "1 not_yours"]);
    assert_eq!(write(&c.priya, json!([{"op": "set", "id": ask, "value": value(json!({"closed": 1}))}, {"op": "del", "id": ask}])), ["0 not_yours", "1 not_yours"]);

    // Closed and answered again: that answer never counted, so whoever asked takes it out and opens the question again.
    assert_eq!(write(&c.rahul, json!([{"op": "set", "id": ask, "value": value(json!({"closed": 1}))}, {"op": "del", "id": pick}])), ["1 not_yours"]);
    assert_eq!(write(&c.priya, json!([{"op": "set", "id": pick, "value": value(json!({"picks": [0]}))}])), none);
    assert_eq!(write(&c.rahul, json!([{"op": "del", "id": pick}, {"op": "set", "id": ask, "value": value(json!({}))}])), none);
    // Once the question is taken back, anybody clears what is left of it.
    assert_eq!(write(&c.priya, json!([{"op": "set", "id": pick, "value": value(json!({"picks": [0]}))}])), none);
    p.ok(p.delete(&format!("{}/{id}/messages/{m}", convs(&c)), &c.rahul));
    assert_eq!(write(&c.w.op, json!([{"op": "del", "id": pick}, {"op": "del", "id": ask}])), none);
}

/// Joins `email` to Engineering and makes them a workspace `viewer` (the member list is replaced as a whole).
fn add_viewer(p: &TestPortal, c: &Crew, email: &str) -> (String, String) {
    let (t, id) = p.join(&c.w.op, &c.w.org, email, "member", &[&c.w.eng]);
    let path = format!("/workspaces/{}/members", c.w.eng);
    let members: Vec<Value> = p.ok(p.get(&path, &c.w.op))["members"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| json!({"userId": m["userId"], "role": if m["userId"] == json!(id) { json!("viewer") } else { m["role"].clone() }}))
        .collect();
    p.ok(p.put(&path, &c.w.op, json!({"members": members})));
    (t, id)
}

#[test]
fn guests_and_viewers_read_what_they_are_in_but_do_not_write() {
    let p = start();
    let c = crew(&p);
    let (vik, vik_id) = add_viewer(&p, &c, "vik@acme.test");
    let lena_id = me(&p, &c.lena);
    let eng = json!({"kind": "workspace", "id": c.w.eng});
    let id = p.ok(p.post(&convs(&c), &c.rahul, json!({"kind": "channel", "title": "eng", "scope": eng, "members": [format!("user:{vik_id}"), format!("user:{lena_id}")]})))["conversation"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    p.ok(send(&p, &c, &c.rahul, &id, json!({"body": "hello all"})));
    let mail = p.ok(p.post(&convs(&c), &c.rahul, json!({"kind": "mail", "title": "Org news", "members": [format!("user:{lena_id}")]})))["conversation"]["id"].as_str().unwrap().to_string();
    p.ok(send(&p, &c, &c.rahul, &mail, json!({"subject": "Org news", "body": "hi"})));

    for (who, t) in [("viewer", &vik), ("guest", &c.lena)] {
        let history = p.ok(p.get(&format!("{}/{id}/messages", convs(&c)), t));
        assert_eq!(history["messages"][0]["body"], "hello all", "{who}");
        assert_eq!(p.ok(p.post(&format!("{}/{id}/read", convs(&c)), t, json!({})))["unread"], 0, "{who} marks read");
        assert_eq!(code(&send(&p, &c, t, &id, json!({"body": "can I?"}))), (403, Some("read_only")), "{who}");
        let start = p.post(&convs(&c), t, json!({"kind": "channel", "title": "mine", "scope": eng, "members": []}));
        assert_eq!(code(&start), (403, Some("read_only")), "{who}");
    }
    // A guest reads org mail too but does not answer it or start any; a workspace viewer is a full org member elsewhere.
    assert_eq!(p.ok(p.get(&format!("{}/{mail}/messages", convs(&c)), &c.lena))["messages"][0]["body"], "hi");
    assert_eq!(code(&send(&p, &c, &c.lena, &mail, json!({"body": "thanks"}))), (403, Some("read_only")));
    assert_eq!(code(&p.post(&convs(&c), &c.lena, json!({"kind": "dm", "members": [format!("user:{}", c.rahul_id)]}))), (403, Some("read_only")));
    p.ok(p.post(&convs(&c), &vik, json!({"kind": "dm", "members": [format!("user:{}", c.rahul_id)]})));
    // Nothing they tried was stored.
    assert_eq!(seqs(&p.ok(p.get(&format!("{}/{id}/messages", convs(&c)), &c.rahul))), vec![1]);

    // A project viewer likewise, in the project's conversations.
    let (pia, pia_id) = p.join(&c.w.op, &c.w.org, "pia@acme.test", "member", &[]);
    p.ok(p.put(&format!("/projects/{}/members", c.w.project), &c.w.op, json!({"members": [{"userId": pia_id, "role": "viewer"}]})));
    let plan = p.ok(p.post(&convs(&c), &c.rahul, json!({"kind": "channel", "title": "plan", "scope": {"kind": "project", "id": c.w.project}, "members": [format!("user:{pia_id}")]})))["conversation"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    p.ok(send(&p, &c, &c.rahul, &plan, json!({"body": "kickoff"})));
    assert_eq!(p.ok(p.get(&format!("{}/{plan}/messages", convs(&c)), &pia))["messages"][0]["body"], "kickoff");
    assert_eq!(code(&send(&p, &c, &pia, &plan, json!({"body": "me too"}))), (403, Some("read_only")));
}

#[test]
fn a_client_id_names_one_request_and_is_checked_after_access() {
    let p = start();
    let c = crew(&p);
    let priya = me(&p, &c.priya);
    let eng = json!({"kind": "workspace", "id": c.w.eng});
    let body = json!({"kind": "channel", "title": "launch", "scope": eng, "members": [format!("user:{priya}")], "clientId": "k1"});
    let first = p.ok(p.post(&convs(&c), &c.rahul, body.clone()))["conversation"]["id"].clone();
    assert_eq!(p.ok(p.post(&convs(&c), &c.rahul, body.clone()))["conversation"]["id"], first);
    for (field, other) in [("title", json!("other")), ("kind", json!("mail")), ("members", json!([])), ("scope", json!({"kind": "org"}))] {
        let mut changed = body.clone();
        changed[field] = other;
        let r = p.post(&convs(&c), &c.rahul, changed);
        assert_eq!((code(&r), r.1["error"]["detail"]["conversationId"].clone()), ((409, Some("client_id_reused")), first.clone()), "{field}");
    }
    // Once rahul cannot see Engineering, a retry tells him nothing about the channel.
    let ws_members = format!("/workspaces/{}/members", c.w.eng);
    let keep: Vec<Value> = p.ok(p.get(&ws_members, &c.w.op))["members"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|m| m["userId"] != json!(c.rahul_id))
        .map(|m| json!({"userId": m["userId"], "role": m["role"]}))
        .collect();
    p.ok(p.put(&ws_members, &c.w.op, json!({"members": keep})));
    let r = p.post(&convs(&c), &c.rahul, body);
    assert_eq!(r.0, 404);
    assert!(!r.1.to_string().contains("launch"), "{}", r.1);
}

/// Shareable layouts (docs/superpowers/specs/2026-11-21-shareable-layouts-design.md) use these routes exactly as Mini's shell sends
/// them (ui/shell/src/state/sharedLayouts.ts): a direct message to `user:<id>`, a layout bundle in the body read back byte for byte,
/// `?kind=dm`, the latest page with `?limit=`, and the open "Mini layouts" channel that a second member joins by asking again.
#[test]
fn a_layout_travels_in_a_message_as_it_was_sent() {
    let p = start();
    let c = crew(&p);
    let priya = me(&p, &c.priya);
    let dm = p.ok(p.post(&convs(&c), &c.rahul, json!({"kind": "dm", "members": [format!("user:{priya}")]})))["conversation"].clone();
    assert_eq!(dm["kind"], "dm");
    let id = dm["id"].as_str().unwrap();
    let again = p.ok(p.post(&convs(&c), &c.rahul, json!({"kind": "dm", "members": [format!("user:{priya}")]})));
    assert_eq!(again["conversation"]["id"], dm["id"], "the same pair reuses the same conversation");

    let bundle = r#"{"format":"mini.layout","v":1,"name":"Release @week","parts":{"shell":{"shell":{"shell.sidebar.widgets":{"gap":6}},"apps":{}},"dashboard":{"items":[{"widget":"builtin:clock"}]}}}"#;
    let body = format!("A Mini layout, \"Release @week\" (sidebar and top bar, dashboard). Open the layout picker in Mini to use it.\n\n{bundle}");
    p.ok(send(&p, &c, &c.rahul, id, json!({"subject": "mini.layout: Release @week", "body": body})));

    let list = p.ok(p.get(&format!("{}?kind=dm", convs(&c)), &c.priya));
    assert!(list["conversations"].as_array().unwrap().iter().any(|x| x["id"] == dm["id"]), "{list}");
    let one = p.ok(p.get(&format!("{}/{id}", convs(&c)), &c.priya));
    assert!(one["conversation"]["names"][format!("user:{}", c.rahul_id)].is_string(), "the reader names the sender: {one}");
    let page = p.ok(p.get(&format!("{}/{id}/messages?limit=100", convs(&c)), &c.priya));
    let m = &page["messages"][0];
    assert_eq!(m["body"].as_str().unwrap(), body, "the body comes back exactly as sent");
    assert_eq!(m["subject"], "mini.layout: Release @week");
    assert_eq!(m["from"], format!("user:{}", c.rahul_id));

    // proposals: the workspace's open channel, joined by asking for it again
    let ask = json!({"kind": "channel", "title": "Mini layouts", "open": true, "scope": {"kind": "workspace", "id": c.w.eng}});
    let ch = p.ok(p.post(&convs(&c), &c.rahul, ask.clone()))["conversation"].clone();
    let joined = p.ok(p.post(&convs(&c), &c.priya, ask))["conversation"].clone();
    assert_eq!(joined["id"], ch["id"]);
    let cid = ch["id"].as_str().unwrap();
    p.ok(send(&p, &c, &c.rahul, cid, json!({"subject": "mini.layout.proposal: Release @week", "body": body})));
    let seen = p.ok(p.get(&format!("{}/{cid}/messages?limit=100", convs(&c)), &c.priya));
    assert_eq!(seen["messages"][0]["body"].as_str().unwrap(), body);
}


/// Searching finds what opening each conversation would show, and nothing else.
#[test]
fn a_search_finds_only_messages_its_caller_could_open() {
    let p = start();
    let c = crew(&p);
    let (id, priya) = channel(&p, &c);
    let say = |t: &str, conv: &str, body: &str| { p.ok(send(&p, &c, t, conv, json!({"body": body}))); };
    say(&c.rahul, &id, "We decided on Postgres for the Übersicht");
    say(&c.priya, &id, &format!("@{{user:{}}} SQLite would do", c.rahul_id));
    say(&c.priya, &id, "so postgres it is, decided");
    let find = |t: &str, q: &str| p.get(&format!("{}/search?{q}", convs(&c)), t);
    let found = |t: &str, q: &str| seqs(&json!({"messages": p.ok(find(t, q))["matches"]}));

    // Every word, in any order and case, newest first.
    assert_eq!(found(&c.rahul, "q=decided%20POSTGRES"), vec![3, 1]);
    assert_eq!(found(&c.rahul, "q=%C3%BCbersicht"), vec![1]);
    assert_eq!(found(&c.rahul, "q=postgres%20sqlite"), Vec::<i64>::new());
    // An id in a mention is not something anyone wrote.
    assert_eq!(found(&c.rahul, "q=user"), Vec::<i64>::new());
    assert_eq!(found(&c.rahul, &format!("q=postgres&by={priya}")), vec![3]);
    let v = p.ok(find(&c.rahul, "q=postgres&limit=1"));
    assert_eq!((v["matches"].as_array().unwrap().len(), v["more"].as_bool(), v["partial"].as_bool()), (1, Some(true), Some(false)));
    let m = &v["matches"][0];
    assert_eq!((m["conversation"].as_str(), m["title"].as_str(), m["text"].as_str()), (Some(id.as_str()), Some("eng"), Some("so postgres it is, decided")));
    let v = p.ok(find(&c.rahul, "q=sqlite"));
    assert_eq!((v["names"][format!("user:{priya}")].as_str(), v["names"][format!("user:{}", c.rahul_id)].as_str()), (Some("priya"), Some("rahul")), "{v}");

    // One scope alone, and one kind.
    let wide = p.ok(p.post(&convs(&c), &c.rahul, json!({"kind": "dm", "members": [format!("user:{priya}")]})))["conversation"]["id"].as_str().unwrap().to_string();
    say(&c.rahul, &wide, "postgres, between us");
    assert_eq!(found(&c.rahul, "q=postgres").len(), 3);
    assert_eq!(found(&c.rahul, &format!("q=postgres&workspace={}", c.w.eng)), vec![3, 1]);
    assert_eq!(found(&c.rahul, "q=postgres&project=prj_nowhere"), Vec::<i64>::new());
    assert_eq!(found(&c.rahul, "q=postgres&kind=channel"), vec![3, 1]);

    // Lena sees Engineering but is not in the channel, olga does not see Engineering at all. Neither is told that anything is there.
    for t in [&c.lena, &c.outsider] {
        let v = p.ok(find(t, "q=postgres"));
        assert_eq!((&v["matches"], v["partial"].as_bool()), (&json!([]), Some(false)));
    }
    // Added to mail later, she finds what was said from then on.
    let olga = me(&p, &c.outsider);
    let mail = p.ok(p.post(&convs(&c), &c.rahul, json!({"kind": "mail", "title": "Plan", "members": [format!("user:{priya}")]})))["conversation"]["id"].as_str().unwrap().to_string();
    say(&c.rahul, &mail, "the budget before olga");
    p.ok(p.post(&format!("{}/{mail}/members", convs(&c)), &c.rahul, json!({"add": [format!("user:{olga}")]})));
    say(&c.rahul, &mail, "the budget after olga");
    assert_eq!(found(&c.outsider, "q=budget"), vec![2]);
    assert_eq!(found(&c.priya, "q=budget"), vec![2, 1]);

    let long = "a".repeat(201);
    for q in ["", "q=", "q=%20%20", &format!("q={long}"), "q=a%00b"] {
        assert_eq!(find(&c.rahul, q).0, 400, "{q}");
    }
    // Looking moved nobody's read mark.
    let unread: Vec<i64> = p.ok(p.get(&convs(&c), &c.priya))["conversations"].as_array().unwrap().iter().map(|c| c["unread"].as_i64().unwrap()).collect();
    assert!(unread.iter().sum::<i64>() > 0, "{unread:?}");
    // It goes with the workspace.
    p.ok(p.delete(&format!("/workspaces/{}", c.w.eng), &c.w.op));
    assert_eq!(found(&c.rahul, "q=postgres"), vec![1], "only the direct message is left");
}

#[test]
fn whoever_started_a_channel_and_was_taken_out_does_not_add_themself_back() {
    let p = start();
    let c = crew(&p);
    let (id, _) = channel(&p, &c);
    let me = format!("user:{}", c.rahul_id);
    let members = format!("{}/{id}/members", convs(&c));
    p.ok(p.post(&members, &c.w.op, json!({"remove": [me]})));
    p.ok(send(&p, &c, &c.priya, &id, json!({"body": "Not for Rahul"})));
    assert_eq!(code(&p.post(&members, &c.rahul, json!({"add": [me]}))), (403, Some("not_a_member")));
    assert_eq!(code(&p.get(&format!("{}/{id}/messages", convs(&c)), &c.rahul)), (403, Some("not_a_member")));
    // An admin of the org still brings them back, and then they manage it as before.
    p.ok(p.post(&members, &c.w.op, json!({"add": [me]})));
    p.ok(p.post(&members, &c.rahul, json!({"add": [me]})));
}

#[test]
fn somebody_removed_from_the_org_is_not_in_its_channels_when_they_are_back() {
    let p = start();
    let c = crew(&p);
    let (rahul, priya) = (format!("user:{}", c.rahul_id), format!("user:{}", c.priya_id));
    let start = |body: Value| p.ok(p.post(&convs(&c), &c.priya, body))["conversation"]["id"].as_str().unwrap().to_string();
    let private = start(json!({"kind": "channel", "title": "Pay", "members": [rahul]}));
    let dm = start(json!({"kind": "dm", "members": [rahul]}));
    p.ok(send(&p, &c, &c.priya, &private, json!({"body": "Before"})));
    p.ok(send(&p, &c, &c.priya, &dm, json!({"body": "Hello"})));
    let member = format!("/orgs/{}/members/{}", c.w.org, c.rahul_id);
    p.ok(p.delete(&member, &c.w.op));
    p.ok(send(&p, &c, &c.priya, &private, json!({"body": "Said while he was gone"})));
    p.ok(p.post(&format!("{member}/restore"), &c.w.op, json!({})));

    let back = p.login("rahul@acme.test");
    assert_eq!(code(&p.get(&format!("{}/{private}/messages", convs(&c)), &back)), (403, Some("not_a_member")));
    let there = p.ok(p.get(&format!("{}/{private}", convs(&c)), &c.priya));
    let who: Vec<&str> = there["conversation"]["members"].as_array().unwrap().iter().map(|m| m.as_str().unwrap()).collect();
    assert_eq!(who, [priya.as_str()], "{there}");
    assert_eq!(seqs(&p.ok(p.get(&format!("{}/{dm}/messages", convs(&c)), &back))), [1], "a direct message keeps its two people");
}

#[test]
fn somebody_taken_off_a_workspace_is_not_in_its_channels_when_they_are_added_again() {
    let p = start();
    let c = crew(&p);
    let rahul = format!("user:{}", c.rahul_id);
    let ws = &c.w.eng;
    let start = |scope: Value, title: &str| {
        p.ok(p.post(&convs(&c), &c.priya, json!({"kind": "channel", "title": title, "scope": scope, "members": [rahul]})))["conversation"]["id"].as_str().unwrap().to_string()
    };
    let staff = |on: bool| {
        let members = format!("/workspaces/{ws}/members");
        if on {
            p.ok(p.post(&members, &c.w.op, json!({"userId": c.rahul_id, "role": "member"})));
        } else {
            p.ok(p.delete(&format!("{members}/{}", c.rahul_id), &c.w.op));
        }
    };
    let (pay, plan) = (start(json!({"kind": "workspace", "id": ws}), "Pay"), start(json!({"kind": "project", "id": c.w.project}), "Plan"));
    let everywhere = start(json!({"kind": "org"}), "Everybody");
    staff(false);
    p.ok(send(&p, &c, &c.priya, &pay, json!({"body": "Said while he was gone"})));
    staff(true);
    for id in [&pay, &plan] {
        assert_eq!(code(&p.get(&format!("{}/{id}/messages", convs(&c)), &c.rahul)), (403, Some("not_a_member")), "{id}");
    }
    p.ok(p.get(&format!("{}/{everywhere}/messages", convs(&c)), &c.rahul));

    // Whoever sees the workspace without a seat there, as an admin of the org does, stays in its channels.
    p.ok(p.post(&format!("{}/{pay}/members", convs(&c)), &c.priya, json!({"add": [rahul]})));
    p.ok(p.patch(&format!("/orgs/{}/members/{}", c.w.org, c.rahul_id), &c.w.op, json!({"role": "admin"})));
    staff(false);
    p.ok(p.get(&format!("{}/{pay}/messages", convs(&c)), &c.rahul));
    // Made a member again, they see it no more.
    p.ok(p.patch(&format!("/orgs/{}/members/{}", c.w.org, c.rahul_id), &c.w.op, json!({"role": "member"})));
    staff(true);
    assert_eq!(code(&p.get(&format!("{}/{pay}/messages", convs(&c)), &c.rahul)), (403, Some("not_a_member")));
}
