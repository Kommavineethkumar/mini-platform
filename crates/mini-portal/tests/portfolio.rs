//! Prompt 50 slice: a portfolio over two projects, single shared commitments, cross-project dependencies with a
//! cycle check, and a limited viewer who sees only what was shared.

mod common;
use common::*;
use serde_json::{json, Value};

fn milestone(p: &TestPortal, token: &str, project: &str, title: &str, due: &str) -> String {
    let v = p.ok(p.post(
        &format!("/projects/{project}/milestones"),
        token,
        json!({"title": title, "description": "secret detail", "dueDate": due}),
    ));
    v["milestone"]["id"].as_str().unwrap().to_string()
}

#[test]
fn portfolio_shares_single_commitments_and_checks_cycles_across_projects() {
    let p = start();
    let c = crew(&p);
    let (org, eng, op) = (&c.w.org, &c.w.eng, &c.w.op);
    let a = c.w.project.clone();
    let b = p.ok(p.post(&format!("/workspaces/{eng}/projects"), op, json!({"name": "Billing"})))["project"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    let a_ms = milestone(&p, op, &a, "Ship API", "2020-01-01");
    let a_hidden = milestone(&p, op, &a, "Internal cleanup", "2030-01-01");
    let b_ms = milestone(&p, op, &b, "Launch billing", "2030-02-01");

    // Olga (outside Engineering) is a limited viewer; Rahul is not on the portfolio at all.
    let olga_id = p.ok(p.get("/me", &c.outsider))["user"]["id"].as_str().unwrap().to_string();
    let made = p.ok(p.post(
        &format!("/orgs/{org}/portfolios"),
        op,
        json!({"name": "Q3 delivery", "projectIds": [a, b], "viewerUserIds": [olga_id]}),
    ));
    let pf = made["portfolio"]["id"].as_str().unwrap().to_string();
    assert_eq!(p.get(&format!("/portfolios/{pf}"), &c.rahul).0, 404);

    let share_a = p.ok(p.post(&format!("/portfolios/{pf}/shares"), op, json!({"kind": "milestone", "itemId": a_ms})));
    let sa = share_a["share"]["id"].as_str().unwrap().to_string();
    let sb = p.ok(p.post(&format!("/portfolios/{pf}/shares"), op, json!({"kind": "milestone", "itemId": b_ms})))["share"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    // Sharing needs the project's manager, not just sight of the portfolio.
    assert_eq!(p.post(&format!("/portfolios/{pf}/shares"), &c.rahul, json!({"kind": "milestone", "itemId": a_hidden})).0, 403);

    // Billing's launch depends on the (late) API milestone; the reverse would be a cycle.
    p.ok(p.post(
        &format!("/portfolios/{pf}/dependencies"),
        op,
        json!({"dependentKind": "milestone", "dependentId": b_ms, "shareId": sa}),
    ));
    let cyc = p.post(
        &format!("/portfolios/{pf}/dependencies"),
        op,
        json!({"dependentKind": "milestone", "dependentId": a_ms, "shareId": sb}),
    );
    assert_eq!(cyc.0, 400);
    assert_eq!(cyc.1["error"]["detail"]["reason"], "dependency_cycle", "{}", cyc.1);

    let lead_view = p.ok(p.get(&format!("/portfolios/{pf}"), op));
    assert_eq!(lead_view["view"], "lead");
    assert_eq!(lead_view["items"].as_array().unwrap().len(), 2);
    assert_eq!(lead_view["atRisk"].as_array().unwrap().len(), 1);

    let seen: Value = p.ok(p.get(&format!("/portfolios/{pf}"), &c.outsider));
    let text = seen.to_string();
    assert_eq!(seen["view"], "limited");
    assert!(!text.contains("secret detail") && !text.contains("Internal cleanup"), "{text}");
    assert_eq!(seen["items"].as_array().unwrap().len(), 2);
    assert_eq!(seen["dependencies"].as_array().unwrap().len(), 1);

    // Withdrawing hides the commitment from the viewer, who then sees no dependency on it.
    p.ok(p.delete(&format!("/portfolios/{pf}/shares/{sa}"), op));
    let after = p.ok(p.get(&format!("/portfolios/{pf}"), &c.outsider));
    assert_eq!(after["items"].as_array().unwrap().len(), 1);
    assert!(after["dependencies"].as_array().unwrap().is_empty());
    assert_eq!(p.ok(p.get(&format!("/portfolios/{pf}"), op))["withdrawn"].as_array().unwrap().len(), 1);
}
