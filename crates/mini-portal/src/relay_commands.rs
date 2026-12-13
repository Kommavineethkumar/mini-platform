use super::*;

pub(super) fn command_event(session: &RelaySession, device: &str, id: &str, lifecycle: &str) {
    let mut buf = Vec::with_capacity(96 + device.len() + id.len() + lifecycle.len());
    buf.extend_from_slice(b"event: command\ndata: ");
    let _ = serde_json::to_writer(
        &mut buf,
        &json!({"deviceId": device, "commandId": id, "lifecycle": lifecycle}),
    );
    buf.extend_from_slice(b"\n\n");
    let _ = session.updates.send(RelayUpdate::Command {
        device_id: device.to_string(),
        frame: axum::body::Bytes::from(buf),
    });
}

pub(super) async fn cancel_command(
    State(state): State<PortalState>,
    Path((id, command)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult {
    let session = state.inner.relay.get_session(&id)?;
    let (device, _) = verify_client_token(&session, &headers, None)?;
    let key = format!("{device}:{command}");
    let mut inner = session.inner.lock().unwrap_or_else(|e| e.into_inner());
    if !inner.commands.contains_key(&key) {
        return Err(ApiError(MiniError::not_found("Command not found.")));
    }
    if !inner.queued.iter().any(|c| c.command_id == key) {
        return Err(ApiError(MiniError::new(
            ErrorCode::Conflict,
            "This command has already started or completed; it cannot be cancelled.",
        )));
    }
    inner.queued.retain(|c| c.command_id != key);
    let result = json!({"ok":false,"lifecycle":"cancelled","error":{"code":"request_expired","message":"Cancelled before execution."}});
    if let Some(entry) = inner.commands.get_mut(&key) {
        entry.2 = Some(result.clone());
    }
    if let Some(waiter) = inner.waiters.remove(&key) {
        let _ = waiter.send(result.clone());
    }
    command_event(&session, &device, &key, "cancelled");
    Ok(Json(result))
}

pub(super) async fn client_command(
    State(state): State<PortalState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(command): Json<Value>,
) -> ApiResult {
    let session = state.inner.relay.get_session(&id)?;
    let (device_id, _) = verify_client_token(&session, &headers, None)?;
    let client_id = command
        .get("commandId")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .map(String::from)
        .unwrap_or_else(|| random_prefixed("rcmd"));
    let command_id = format!("{device_id}:{client_id}");
    let now = now_ms();
    let deadline = command
        .get("deadline")
        .and_then(Value::as_i64)
        .unwrap_or(now + 30_000)
        .min(now + 30_000);
    if deadline <= now {
        return Err(ApiError(MiniError::new(
            ErrorCode::RequestExpired,
            "This command has expired.",
        )));
    }
    let (tx, rx) = oneshot::channel();
    {
        let mut inner = session.inner.lock().unwrap_or_else(|e| e.into_inner());
        let inner_ref = &mut *inner;
        inner_ref.waiters.retain(|_, waiter| !waiter.is_closed());
        let waiters = &inner_ref.waiters;
        inner_ref
            .queued
            .retain(|queued| queued.deadline > now && waiters.contains_key(&queued.command_id));
        for (id, (_, _, result)) in &mut inner_ref.commands {
            if result.is_none() && !waiters.contains_key(id) {
                *result = Some(
                    json!({"ok":false,"lifecycle":"expired","error":{"code":"timeout","message":"The caller disconnected or its deadline elapsed. This command may already have started."}}),
                );
            }
        }
        let device = inner
            .devices
            .iter()
            .find(|d| d.info.id == device_id)
            .ok_or_else(|| ApiError(MiniError::forbidden("Device disconnected.")))?;
        if !allows(
            device.scope,
            &device.selected_apps,
            &inner.snapshot,
            &command,
        ) {
            return Err(ApiError(MiniError::forbidden(
                "This command is outside your paired access scope.",
            )));
        }
        if let Some((owner, original, result)) = inner.commands.get(&command_id) {
            if owner != &device_id || original != &command {
                return Err(ApiError(MiniError::invalid(
                    "Command id already used for a different command.",
                )));
            }
            return Ok(Json(result.clone().unwrap_or_else(
                || json!({"ok": true, "commandId": client_id, "lifecycle": "accepted"}),
            )));
        }
        if now_ms() - inner.host_seen_at >= 35_000 {
            return Err(ApiError(MiniError::new(
                ErrorCode::Timeout,
                "Your desktop is offline. Reconnect Mini before sending commands.",
            )));
        }
        if inner.waiters.len() >= MAX_PENDING_COMMANDS {
            return Err(ApiError(MiniError::new(
                ErrorCode::Conflict,
                "Too many commands waiting on the host.",
            )));
        }
        if inner.commands.len() >= 256 {
            let completed = inner
                .commands
                .iter()
                .find(|(_, (_, _, result))| result.is_some())
                .map(|(id, _)| id.clone());
            if let Some(id) = completed {
                inner.commands.remove(&id);
            }
        }
        inner.commands.insert(
            command_id.clone(),
            (device_id.clone(), command.clone(), None),
        );
        inner.queued.push_back(QueuedCommand {
            deadline,
            command_id: command_id.clone(),
            device_id: device_id.clone(),
            command,
        });
        inner.waiters.insert(command_id.clone(), tx);
    }
    command_event(&session, &device_id, &command_id, "accepted");
    session.host_notify.notify_waiters();

    match tokio::time::timeout(
        Duration::from_millis((deadline - now_ms()).max(1) as u64),
        rx,
    )
    .await
    {
        Ok(Ok(val)) => Ok(Json(val)),
        _ => {
            let mut inner = session.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.waiters.remove(&command_id);
            inner.queued.retain(|c| c.command_id != command_id);
            if let Some(entry) = inner.commands.get_mut(&command_id) {
                entry.2 = Some(
                    json!({"ok": false, "lifecycle": "expired", "error": {"code": "timeout", "message": "Command deadline elapsed; execution may already have started."}}),
                );
            }
            Err(ApiError(MiniError::new(
                ErrorCode::Timeout,
                "Your desktop Mini did not respond in time.",
            )))
        }
    }
}
