use super::*;

#[test]
fn bulk_revocation_rejects_stale_database_rows_and_their_descendants() {
    let (_dir, state) = host();
    let mut sessions = Sessions::default();
    let session = pair(&mut sessions, &state, Scope::Full);
    let hash = hash_token(&session.token);
    let old_row = state.store.token_lookup(&hash).unwrap().unwrap();
    let (child, _) = state
        .mint_token(
            TokenKind::App,
            Some("dev.test.relay"),
            None,
            json!({"parentToken":hash}),
            Some(60_000),
        )
        .unwrap();
    sessions.clear(&state);
    // Model a failed database DELETE: the old row still exists after bulk invalidation.
    state.store.token_insert(&old_row).unwrap();
    assert!(crate::auth::resolve(&state, &session.token).is_err());
    assert!(crate::auth::resolve(&state, &child).is_err());
    let replacement = pair(&mut sessions, &state, Scope::Full);
    assert!(crate::auth::resolve(&state, &replacement.token).is_ok());
}

fn host() -> (tempfile::TempDir, S) {
    let dir = tempfile::tempdir().unwrap();
    let state = crate::HostBuilder::new(dir.path())
        .memory_keystore()
        .build()
        .unwrap()
        .state;
    (dir, state)
}

fn pair(sessions: &mut Sessions, state: &S, scope: Scope) -> Session {
    let pair = sessions.pair("https://mini.example.com", scope);
    sessions
        .exchange(
            state,
            pair["token"].as_str().unwrap(),
            Some("My laptop"),
            None,
        )
        .unwrap()
}

#[test]
fn metadata_is_non_secret_labels_are_bounded_and_scope_is_strict() {
    let (_dir, state) = host();
    let mut sessions = Sessions::default();
    let full = pair(&mut sessions, &state, Scope::default());
    let readonly = pair(&mut sessions, &state, Scope::ReadOnly);
    let grant = sessions
        .asset_grant(&readonly, "/apps/dev.test.session/1.0.0/")
        .unwrap();
    let metadata = serde_json::to_value(sessions.list(&state)).unwrap();
    for row in metadata.as_array().unwrap() {
        assert_eq!(row.as_object().unwrap().len(), 7);
        // `remembered` is a plain flag; the device id and its key are never part of session metadata.
        assert!(row["remembered"].is_boolean() && row.get("device").is_none());
        for key in [
            "id",
            "label",
            "createdAt",
            "lastSeenAt",
            "expiresAt",
            "scope",
            "remembered",
        ] {
            assert!(row.get(key).is_some());
        }
        assert!(row["expiresAt"].as_i64().unwrap() > row["createdAt"].as_i64().unwrap());
    }
    let text = metadata.to_string();
    for secret in [
        &full.token,
        &readonly.token,
        &hash_token(&full.token),
        &hash_token(&readonly.token),
        &grant,
    ] {
        assert!(!text.contains(secret));
    }
    assert_ne!(full.metadata.id, readonly.metadata.id);
    assert_eq!(full.metadata.scope, Scope::Full);
    assert_eq!(readonly.metadata.scope, Scope::ReadOnly);
    assert!(serde_json::from_value::<Scope>(json!("root")).is_err());
    assert!(serde_json::from_value::<Scope>(json!(null)).is_err());
    assert_eq!(
        device_label(Some("  Alice\n<script>\"\u{202e}\t phone  "), None),
        "Alicescript phone"
    );
    assert_eq!(device_label(Some(&"a".repeat(10_000)), None).len(), 64);
    assert_eq!(
        device_label(
            Some("\u{202e}\r\n<>"),
            Some("private-id Mozilla/5.0 (iPhone) Safari/605.1")
        ),
        "Safari on iPhone"
    );
    assert_eq!(
        device_label(None, Some("private-id Chrome/100 Windows Edg/100")),
        "Edge on Windows"
    );
    assert_eq!(
        device_label(None, Some("attacker<script>private-id")),
        "Browser on device"
    );
}

#[test]
fn list_prunes_invalid_sessions_and_revoke_invalidates_only_owned_assets_and_tokens() {
    let (_dir, state) = host();
    let mut sessions = Sessions::default();
    let old = pair(&mut sessions, &state, Scope::Full);
    let live = pair(&mut sessions, &state, Scope::ReadOnly);
    let old_grant = sessions
        .asset_grant(&old, "/apps/dev.test.session/1/")
        .unwrap();
    let live_grant = sessions
        .asset_grant(&live, "/apps/dev.test.session/1/")
        .unwrap();
    sessions
        .sessions
        .get_mut(&hash_token(&live.token))
        .unwrap()
        .metadata
        .last_seen_at = 0;
    assert!(
        sessions
            .get(&state, &live.token)
            .unwrap()
            .metadata
            .last_seen_at
            > 0
    );
    assert!(
        !sessions.revoke(&state, &old.token).unwrap(),
        "a token is not a management ID"
    );
    assert!(sessions.revoke(&state, &old.metadata.id).unwrap());
    assert!(!sessions.revoke(&state, &old.metadata.id).unwrap());
    assert!(crate::auth::resolve(&state, &old.token).is_err());
    assert!(!sessions.asset_allowed(&state, &old_grant, "/apps/dev.test.session/1/a.js"));
    assert!(sessions
        .asset_grant(&old, "/apps/dev.test.session/1/")
        .is_none());
    assert!(sessions.asset_allowed(&state, &live_grant, "/apps/dev.test.session/1/a.js"));
    assert!(!sessions.asset_allowed(&state, &live_grant, "/apps/dev.test.other/1/a.js"));
    let rows = sessions.list(&state);
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].id, live.metadata.id);
    state.store.token_delete(&hash_token(&live.token)).unwrap();
    assert!(sessions.list(&state).is_empty());
    assert!(sessions.assets.is_empty());
}

#[test]
fn pairing_expiry_session_expiry_replacement_and_capacity_are_enforced() {
    let (_dir, state) = host();
    let mut sessions = Sessions::default();
    let invitation = sessions.pair("https://mini.example.com", Scope::ReadOnly);
    let token = invitation["token"].as_str().unwrap();
    sessions.pairs.get_mut(&hash_token(token)).unwrap().0 = now_ms() - 1;
    assert!(sessions.exchange(&state, token, None, None).is_err());
    assert!(sessions.exchange(&state, token, None, None).is_err());
    let old = sessions.pair("https://mini.example.com", Scope::Full);
    let new = sessions.pair("https://mini.example.com", Scope::ReadOnly);
    assert!(sessions
        .exchange(&state, old["token"].as_str().unwrap(), None, None)
        .is_err());
    let first = sessions
        .exchange(&state, new["token"].as_str().unwrap(), None, None)
        .unwrap();
    assert_eq!(first.metadata.scope, Scope::ReadOnly);
    for _ in 1..32 {
        pair(&mut sessions, &state, Scope::Full);
    }
    let pending = sessions.pair("https://mini.example.com", Scope::Full);
    assert!(sessions
        .exchange(&state, pending["token"].as_str().unwrap(), None, None)
        .is_err());
    let hash = hash_token(&first.token);
    let mut row = state.store.token_lookup(&hash).unwrap().unwrap();
    state.store.token_delete(&hash).unwrap();
    row.expires_at = Some(now_ms() - 1);
    state.store.token_insert(&row).unwrap();
    assert!(sessions.get(&state, &first.token).is_none());
    assert_eq!(sessions.list(&state).len(), 31);
    assert!(sessions
        .exchange(&state, pending["token"].as_str().unwrap(), None, None)
        .is_ok());
}

#[test]
fn descendants_cannot_override_scope_or_outlive_ancestors_and_cycles_fail_closed() {
    let (_dir, state) = host();
    let mut sessions = Sessions::default();
    let session = pair(&mut sessions, &state, Scope::ReadOnly);
    let mut token = session.token.clone();
    for _ in 0..3 {
        token = state
            .mint_token(
                TokenKind::App,
                Some("dev.test.session"),
                None,
                json!({"parentToken":hash_token(&token),"relayScope":"full"}),
                Some(2 * SESSION_TTL),
            )
            .unwrap()
            .0;
        let caller = crate::auth::resolve(&state, &token).unwrap();
        assert!(caller.read_only);
        assert_eq!(
            caller.relay_session.as_deref(),
            Some(session.metadata.id.as_str())
        );
        assert_eq!(
            crate::auth::live_token(&state, &hash_token(&token))
                .unwrap()
                .expires_at,
            Some(session.metadata.expires_at)
        );
    }
    sessions.revoke(&state, &session.metadata.id).unwrap();
    assert!(crate::auth::resolve(&state, &token).is_err());
    let (token, _) = state
        .mint_token(TokenKind::Shell, None, None, json!({}), Some(SESSION_TTL))
        .unwrap();
    let hash = hash_token(&token);
    let mut row = state.store.token_lookup(&hash).unwrap().unwrap();
    row.meta = json!({"parentToken":hash});
    state.store.token_delete(&hash).unwrap();
    state.store.token_insert(&row).unwrap();
    assert!(crate::auth::resolve(&state, &token).is_err());
}

#[test]
fn one_sessions_grants_never_evict_another_sessions_grant() {
    let (_dir, state) = host();
    let mut sessions = Sessions::default();
    let theirs = pair(&mut sessions, &state, Scope::Full);
    let mine = pair(&mut sessions, &state, Scope::Full);
    let their_grant = sessions.asset_grant(&theirs, "/apps/dev.test.session/1/").unwrap();
    for _ in 0..crate::grants::MAX_GRANTS + 1 {
        sessions.asset_grant(&mine, "/apps/dev.test.session/1/").unwrap();
    }
    assert_eq!(sessions.asset_count(), crate::grants::MAX_GRANTS_PER_OWNER + 1);
    assert!(sessions.asset_allowed(&state, &their_grant, "/apps/dev.test.session/1/a.js"));
}
