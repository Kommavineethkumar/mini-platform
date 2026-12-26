//! What people asked for at a time, when it comes: a message to send (`service::message_later`) and a reminder of one they
//! saved (`service::message_saved`). Every [`INTERVAL`] it asks in a read whether anything is due, so a portal with nothing
//! waiting never takes the writer lock from here. Each message goes in a transaction of its own: one that cannot go leaves
//! the others, and a portal that stops half way sends the rest when it is back, none twice.

use crate::http::PortalState;
use crate::service::{message_later, message_saved};
use std::time::Duration;

pub const INTERVAL: Duration = Duration::from_secs(10);
/// How many of each go in one round.
const BATCH: usize = 100;

/// How many messages went, how many could not, and how many people were reminded.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Done {
    pub sent: usize,
    pub failed: usize,
    pub reminded: usize,
}

/// One round at `now`.
pub async fn run_once(state: &PortalState, now: i64) -> Done {
    let mut done = Done::default();
    let store = state.store.clone();
    let (later, saved) = match store.read(move |tx| Ok((tx.later_due(now, BATCH)?, !tx.saved_due(now, 1)?.is_empty()))).await {
        Ok(x) => x,
        Err(e) => {
            tracing::warn!(error = %e.message, "could not look for messages that are due");
            return done;
        }
    };
    for id in later {
        let fed = state.federation().ctx();
        let (due, inner) = (id.clone(), state.clone());
        let sent = store
            .write_after_commit(
                move |tx| message_later::send_due(tx, &due, now, &fed),
                move |hub, went| {
                    let Some((event, told)) = went else { return false };
                    if let Some(event) = event {
                        hub.publish_message_created(event);
                        inner.federation().wake();
                    }
                    hub.publish_own("message.later", &told.org, &told.user);
                    true
                },
            )
            .await;
        match sent {
            Ok(true) => done.sent += 1,
            Ok(false) => {}
            Err(e) => {
                // Only the code: the words are its writer's.
                tracing::info!(code = ?e.code, "a message that was due did not go");
                let told = store
                    .write_after_commit(
                        move |tx| message_later::give_up(tx, &id, now, &e),
                        |hub, told| {
                            if let Some(t) = &told {
                                hub.publish_own("message.later", &t.org, &t.user);
                            }
                            told.is_some()
                        },
                    )
                    .await;
                done.failed += usize::from(matches!(told, Ok(true)));
            }
        }
    }
    if saved {
        let told = store
            .write_after_commit(
                move |tx| message_saved::remind(tx, now, BATCH),
                |hub, told| {
                    for (org, user) in &told {
                        hub.publish_own("message.saved", org, user);
                    }
                    told.len()
                },
            )
            .await;
        match told {
            Ok(n) => done.reminded = n,
            Err(e) => tracing::warn!(error = %e.message, "reminders failed"),
        }
    }
    done
}

/// Rounds until `stop` changes (or its sender is gone).
pub async fn run(state: PortalState, mut stop: tokio::sync::watch::Receiver<bool>) {
    loop {
        tokio::select! {
            _ = tokio::time::sleep(INTERVAL) => {}
            _ = stop.changed() => break,
        }
        run_once(&state, mini_contract::now_ms()).await;
    }
}
