//! ACP agents kept between the turns of one conversation. A kept agent still has what it read and did,
//! so its next turn sends it only what is new instead of the whole conversation as text.
use crate::acp_turn::Session;
use crate::harness::{End, Harness, ProcessId};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::time::Instant;

/// How long a kept agent waits for its conversation's next turn before its process is ended.
const IDLE: Duration = Duration::from_secs(10 * 60);
/// The most agents kept at once. Past it, the one that has waited longest is ended.
const MOST: usize = 4;

/// The account an agent runs under and the caller's name for the conversation.
pub(crate) type Thread = (String, String);

/// Where a kept agent stands in its conversation: what it was sent and what it replied.
#[derive(Debug)]
pub(crate) struct Place {
    /// How many messages the conversation had when the agent took its turn.
    count: usize,
    /// A mark of those messages without the newest. The newest is left out because a caller may add
    /// notes to it for one turn only, so it need not read the same next time.
    earlier: [u8; 32],
    /// The agent's reply to that turn.
    reply: String,
}

impl Place {
    /// The place of an agent that was sent `messages` and replied `reply`.
    pub(crate) fn after(messages: &[(String, String)], reply: &str) -> Self {
        Self {
            count: messages.len(),
            earlier: mark(&messages[..messages.len().saturating_sub(1)]),
            reply: reply.trim().to_owned(),
        }
    }

    /// What the agent has not seen of `messages`, when they carry on from this place: the same earlier
    /// messages, then the agent's own reply, then only new messages from the person. `None` when the
    /// conversation was edited, rewound or summarised since, so the agent would remember another one.
    pub(crate) fn news(&self, messages: &[(String, String)]) -> Option<String> {
        if self.count == 0 || self.reply.is_empty() || messages.len() < self.count + 2 {
            return None;
        }
        let (role, reply) = &messages[self.count];
        if role != "assistant" || reply.trim() != self.reply {
            return None;
        }
        if mark(&messages[..self.count - 1]) != self.earlier {
            return None;
        }
        let new = &messages[self.count + 1..];
        if new.iter().any(|(role, _)| role != "user") {
            return None;
        }
        let new: Vec<&str> = new.iter().map(|(_, text)| text.as_str()).collect();
        Some(new.join("\n\n"))
    }
}

fn mark(messages: &[(String, String)]) -> [u8; 32] {
    let mut hash = Sha256::new();
    for part in messages.iter().flat_map(|(role, text)| [role, text]) {
        // Each part's length goes first, so two different lists never read as the same bytes.
        hash.update((part.len() as u64).to_le_bytes());
        hash.update(part);
    }
    hash.finalize().into()
}

struct Kept {
    session: Session,
    place: Place,
    /// The model and registration the agent was started with.
    started: String,
    since: Instant,
}

/// The agents kept for their conversations' next turns. An agent is ended when it has waited too long,
/// when more are kept than [`MOST`], when the person strikes a lasting yes it keeps, and with the host.
#[derive(Default)]
pub(crate) struct Sessions {
    kept: Arc<Mutex<HashMap<Thread, Kept>>>,
    /// Every agent process a turn started, and the lasting yeses each keeps (TRUST-HOST.md Part 3).
    harness: Harness,
}

impl Sessions {
    /// Takes the agent kept for `thread` and what to send it, when it is still running, was started
    /// the same way and `messages` carry on from its place. An agent that does not fit is ended: it
    /// would not fit a later turn either.
    pub(crate) fn resume(
        &self,
        thread: &Thread,
        started: &str,
        messages: &[(String, String)],
    ) -> Option<(Session, String)> {
        let kept = self.kept.lock().unwrap().remove(thread)?;
        let Kept {
            mut session,
            place,
            started: was,
            since,
        } = kept;
        let news = place.news(messages)?;
        let ending = self.harness.ends_after_turn(session.process());
        (was == started && since.elapsed() < IDLE && !ending && session.running()).then_some((session, news))
    }

    /// The agent processes and the lasting yeses they keep.
    pub(crate) fn harness(&self) -> &Harness {
        &self.harness
    }

    /// Ends the agent process `process` of a conversation (TRUST-SPEC.md 6.5): a kept agent has no turn running, so it
    /// ends now; an agent in a turn ends when the turn finishes ([`End::AfterTurn`]) or now, failing the turn
    /// ([`End::Now`]). What the agent already did stays.
    pub(crate) fn end_thread(&self, process: ProcessId, when: End) {
        // `strike` marked the process; the mark is set before the kept agents are looked at, so an agent `keep` takes in
        // meanwhile is either seen here or sees the mark itself.
        self.harness.end(process, when);
        let ended: Vec<Kept> = self
            .kept
            .lock()
            .unwrap()
            .extract_if(|_, kept| kept.session.process() == process)
            .map(|(_, kept)| kept)
            .collect();
        drop(ended);
    }

    /// Keeps `session` for the next turn of `thread`, unless Mini is ending it.
    pub(crate) fn keep(&self, thread: Thread, session: Session, started: String, place: Place) {
        let process = session.process();
        let kept = Kept {
            session,
            place,
            started,
            since: Instant::now(),
        };
        let mut ended: Vec<Kept> = Vec::new();
        {
            let mut all = self.kept.lock().unwrap();
            ended.extend(all.insert(thread.clone(), kept));
            // Looked at after the agent is in the map, so `end_thread` either finds it there or is seen here.
            if self.harness.ends_after_turn(process) {
                ended.extend(all.remove(&thread));
            }
            while all.len() > MOST {
                let oldest = all.iter().min_by_key(|(_, kept)| kept.since);
                let Some(oldest) = oldest.map(|(thread, _)| thread.clone()) else {
                    break;
                };
                ended.extend(all.remove(&oldest));
            }
        }
        // Ended with the lock released: ending a process and removing its directory can take a moment.
        drop(ended);
        let all = Arc::downgrade(&self.kept);
        tokio::spawn(async move {
            tokio::time::sleep(IDLE).await;
            if let Some(all) = all.upgrade() {
                let idle: Vec<Kept> = all
                    .lock()
                    .unwrap()
                    .extract_if(|_, kept| kept.since.elapsed() >= IDLE)
                    .map(|(_, kept)| kept)
                    .collect();
                drop(idle);
            }
        });
    }

    /// Ends every agent kept for `account`, for when the account is removed or may no longer take turns.
    pub(crate) fn end_account(&self, account: &str) {
        let ended: Vec<Kept> = self
            .kept
            .lock()
            .unwrap()
            .extract_if(|thread, _| thread.0 == account)
            .map(|(_, kept)| kept)
            .collect();
        drop(ended);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn said(messages: &[(&str, &str)]) -> Vec<(String, String)> {
        messages
            .iter()
            .map(|(role, text)| (role.to_string(), text.to_string()))
            .collect()
    }

    #[test]
    fn the_next_turn_sends_only_what_the_person_added() {
        let place = Place::after(&said(&[("user", "First")]), "Reply one\n");
        let next = said(&[
            ("user", "First"),
            ("assistant", "Reply one"),
            ("user", "Second"),
            ("user", "And a note"),
        ]);
        assert_eq!(place.news(&next).as_deref(), Some("Second\n\nAnd a note"));
    }

    #[test]
    fn notes_the_caller_added_to_its_newest_message_for_one_turn_do_not_matter() {
        let place = Place::after(&said(&[("user", "First\n\nChecklist: none")]), "Reply one");
        let next = said(&[
            ("user", "First"),
            ("assistant", "Reply one"),
            ("user", "Second"),
        ]);
        assert_eq!(place.news(&next).as_deref(), Some("Second"));
    }

    #[test]
    fn a_conversation_that_changed_since_is_not_carried_on() {
        let sent = said(&[
            ("user", "First"),
            ("assistant", "Reply one"),
            ("user", "Second"),
        ]);
        let place = Place::after(&sent, "Reply two");
        let carried = |first: &str, reply: &str, last: (&str, &str)| {
            place.news(&said(&[
                ("user", first),
                ("assistant", "Reply one"),
                ("user", "Second"),
                ("assistant", reply),
                last,
            ]))
        };
        assert_eq!(
            carried("First", "Reply two", ("user", "Third")).as_deref(),
            Some("Third")
        );
        // An earlier message was edited, the reply is not the one this agent gave, or what follows is
        // not from the person.
        assert_eq!(
            carried("First, edited", "Reply two", ("user", "Third")),
            None
        );
        assert_eq!(carried("First", "Another reply", ("user", "Third")), None);
        assert_eq!(carried("First", "Reply two", ("assistant", "Third")), None);
    }

    #[test]
    fn nothing_is_carried_on_without_a_reply_or_without_anything_new() {
        let sent = said(&[("user", "First")]);
        // The same turn sent again, and a turn that stops at the agent's reply.
        let place = Place::after(&sent, "Reply one");
        assert_eq!(place.news(&sent), None);
        assert_eq!(
            place.news(&said(&[("user", "First"), ("assistant", "Reply one")])),
            None
        );
        // An agent that said nothing has no reply to be recognised by.
        let silent = Place::after(&sent, "  ");
        assert_eq!(
            silent.news(&said(&[
                ("user", "First"),
                ("assistant", ""),
                ("user", "Second")
            ])),
            None
        );
    }
}
