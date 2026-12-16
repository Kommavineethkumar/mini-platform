//! A team bot's tagline and look: given on create, changed or cleared on patch, always checked against the limits the
//! Agent uses (`apps/agent/src/core/bot-limits.ts`).

use crate::common;
use common::*;
use serde_json::{json, Value};

fn body(extra: Value) -> Value {
    let mut b = json!({"name": "Release bot", "role": "Release manager", "instructions": "Check the board every morning."});
    b.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
    b
}

struct Setup {
    p: TestPortal,
    path: String,
    dev: String,
    rahul: String,
}

fn setup() -> Setup {
    let p = start();
    let c = crew(&p);
    let path = format!("/orgs/{}/bots", c.w.org);
    let (dev, _) = p.join(&c.w.op, &c.w.org, "dev@acme.test", "developer", &[&c.w.eng]);
    Setup { p, path, dev, rahul: c.rahul.clone() }
}

fn refused(s: &Setup, extra: Value, message: &str) {
    let (status, v) = s.p.post(&s.path, &s.dev, body(extra.clone()));
    assert_eq!(status, 400, "{extra}");
    assert_eq!(v["error"]["message"], message, "{extra}");
}

#[test]
fn created_with_an_identity_and_listed_back() {
    let s = setup();
    let made = s.p.ok(s.p.post(&s.path, &s.dev, body(json!({"tagline": "  Ships on Fridays ", "look": {"seed": "release", "hue": 0, "glyph": "R"}}))));
    assert_eq!(made["bot"]["tagline"], "Ships on Fridays");
    assert_eq!(made["bot"]["look"], json!({"seed": "release", "hue": 0, "glyph": "R"}));
    let list = s.p.ok(s.p.get(&s.path, &s.rahul));
    assert_eq!(list["bots"][0]["tagline"], "Ships on Fridays");
    assert_eq!(list["bots"][0]["look"], json!({"seed": "release", "hue": 0, "glyph": "R"}));
    // A look with only a seed keeps only the seed; an emoji made of several parts is one character.
    let plain = s.p.ok(s.p.post(&s.path, &s.dev, body(json!({"look": {"seed": "x"}}))));
    assert_eq!(plain["bot"]["look"], json!({"seed": "x"}));
    let family = s.p.ok(s.p.post(&s.path, &s.dev, body(json!({"look": {"seed": "x", "glyph": "👨‍👩‍👧"}}))));
    assert_eq!(family["bot"]["look"]["glyph"], "👨‍👩‍👧");
}

#[test]
fn created_without_one_has_an_empty_tagline_and_no_look() {
    let s = setup();
    let made = s.p.ok(s.p.post(&s.path, &s.dev, body(json!({}))));
    assert_eq!(made["bot"]["tagline"], "");
    assert!(made["bot"].as_object().unwrap().get("look").is_none(), "{made}");
    let list = s.p.ok(s.p.get(&s.path, &s.rahul));
    assert_eq!(list["bots"][0]["tagline"], "");
    assert!(list["bots"][0].as_object().unwrap().get("look").is_none());
}

#[test]
fn patch_sets_leaves_alone_and_clears() {
    let s = setup();
    let made = s.p.ok(s.p.post(&s.path, &s.dev, body(json!({}))));
    let one = format!("{}/{}", s.path, made["bot"]["id"].as_str().unwrap());
    let set = s.p.ok(s.p.patch(&one, &s.dev, json!({"tagline": "Hello", "look": {"seed": "abc", "hue": 359}})));
    assert_eq!((set["bot"]["tagline"].as_str(), &set["bot"]["look"]), (Some("Hello"), &json!({"seed": "abc", "hue": 359})));
    // Leaving both out leaves both as they are.
    let same = s.p.ok(s.p.patch(&one, &s.dev, json!({"role": "Release lead"})));
    assert_eq!((same["bot"]["tagline"].as_str(), &same["bot"]["look"]), (Some("Hello"), &json!({"seed": "abc", "hue": 359})));
    // One at a time: the look can change while the tagline stays.
    let look_only = s.p.ok(s.p.patch(&one, &s.dev, json!({"look": {"seed": "new"}})));
    assert_eq!((look_only["bot"]["tagline"].as_str(), &look_only["bot"]["look"]), (Some("Hello"), &json!({"seed": "new"})));
    // `null` clears the look, and an empty tagline or null clears the tagline.
    let cleared = s.p.ok(s.p.patch(&one, &s.dev, json!({"look": null, "tagline": ""})));
    assert_eq!(cleared["bot"]["tagline"], "");
    assert!(cleared["bot"].as_object().unwrap().get("look").is_none());
    s.p.ok(s.p.patch(&one, &s.dev, json!({"tagline": "Back"})));
    let nulled = s.p.ok(s.p.patch(&one, &s.dev, json!({"tagline": null})));
    assert_eq!(nulled["bot"]["tagline"], "");
    // The list shows what was stored.
    let list = s.p.ok(s.p.get(&s.path, &s.rahul));
    assert_eq!(list["bots"][0]["tagline"], "");
    assert!(list["bots"][0].as_object().unwrap().get("look").is_none());
    // A refused change leaves the bot as it was.
    s.p.ok(s.p.patch(&one, &s.dev, json!({"tagline": "Kept"})));
    let (status, v) = s.p.patch(&one, &s.dev, json!({"tagline": "Changed", "look": {"seed": ""}}));
    assert_eq!((status, v["error"]["message"].as_str()), (400, Some("The look needs a seed of 1 to 64 characters.")));
    assert_eq!(s.p.ok(s.p.get(&s.path, &s.rahul))["bots"][0]["tagline"], "Kept");
}

#[test]
fn every_limit_is_refused_in_plain_words_and_nothing_is_cut() {
    let s = setup();
    refused(&s, json!({"tagline": "x".repeat(81)}), "The tagline is at most 80 characters.");
    refused(&s, json!({"tagline": "two\nlines"}), "The tagline must be one line.");
    refused(&s, json!({"tagline": 5}), "The tagline must be text.");
    // Exactly at the limits is fine.
    s.p.ok(s.p.post(&s.path, &s.dev, body(json!({"tagline": "x".repeat(80), "look": {"seed": "s".repeat(64)}}))));
    let seed = "The look needs a seed of 1 to 64 characters.";
    refused(&s, json!({"look": {}}), seed);
    refused(&s, json!({"look": {"seed": ""}}), seed);
    refused(&s, json!({"look": {"seed": "s".repeat(65)}}), seed);
    refused(&s, json!({"look": {"seed": 3}}), seed);
    let hue = "The look's hue must be a whole number from 0 to 359.";
    for h in [json!(-1), json!(360), json!(1.5), json!("12")] {
        refused(&s, json!({"look": {"seed": "a", "hue": h}}), hue);
    }
    let glyph = "The look's glyph must be one character or emoji.";
    refused(&s, json!({"look": {"seed": "a", "glyph": "ab"}}), glyph);
    refused(&s, json!({"look": {"seed": "a", "glyph": 7}}), glyph);
    for not_object in [json!("seed"), json!([]), json!(3), json!(true)] {
        refused(&s, json!({"look": not_object}), "The look must be an object with a seed.");
    }
}

#[test]
fn a_member_who_may_not_edit_bots_is_still_refused() {
    let s = setup();
    let made = s.p.ok(s.p.post(&s.path, &s.dev, body(json!({"tagline": "Mine"}))));
    let one = format!("{}/{}", s.path, made["bot"]["id"].as_str().unwrap());
    assert_eq!(s.p.post(&s.path, &s.rahul, body(json!({"tagline": "Nope"}))).0, 403);
    assert_eq!(s.p.patch(&one, &s.rahul, json!({"tagline": "Hijack", "look": null})).0, 403);
    assert_eq!(s.p.ok(s.p.get(&s.path, &s.dev))["bots"][0]["tagline"], "Mine");
}
