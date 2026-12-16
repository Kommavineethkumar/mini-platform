use crate::common;
use common::{crew, start};
use serde_json::json;

#[test]
fn unverified_identity_cannot_obtain_a_session() {
    let p = start();
    let c = crew(&p);
    p.ok(p.put(
        &format!("/orgs/{}/sso", c.w.org),
        &c.w.op,
        json!({"enabled": true, "issuer": "https://idp.example", "clientId": "client", "jitProvisioning": true}),
    ));

    assert_eq!(p.post("/auth/oidc/acme/start", "", json!({})).0, 404);
    let response = p.post(
        "/auth/oidc/acme/exchange",
        "",
        json!({"state": "attacker", "codeVerifier": "attacker", "subject": "admin", "email": "operator@portal.test", "emailVerified": true}),
    );
    assert_eq!(response.0, 404);
    assert!(response.1.get("token").is_none());
}
