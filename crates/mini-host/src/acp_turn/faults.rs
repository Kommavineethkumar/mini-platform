//! What a turn does when its agent, or the person, does not keep to the happy path. Each agent here is a small shell script
//! that speaks just enough of its protocol.
#![cfg(unix)]
use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};

fn shell(name: &str, script: String) -> Registration {
    Registration {
        name: name.into(),
        command: "/bin/sh".into(),
        args: vec!["-c".into(), script],
        profile: None,
        allow_turns: true,
    }
}

/// An ACP agent. `start` runs before it reads anything and `prompt` for each prompt, with the prompt's id in `$id`.
fn acp(start: &str, prompt: &str) -> Registration {
    shell(
        "Fake",
        format!(
            r#"say() {{ printf '%s\n' "$1"; }}
text() {{ say '{{"jsonrpc":"2.0","method":"session/update","params":{{"sessionId":"s1","update":{{"sessionUpdate":"agent_message_chunk","content":{{"type":"text","text":"'"$1"'"}}}}}}}}'; }}
end() {{ say '{{"jsonrpc":"2.0","id":'"$id"',"result":{{"stopReason":"end_turn"}}}}'; }}
{start}
while IFS= read -r line; do
  case "$line" in
    *'"initialize"'*) say '{{"jsonrpc":"2.0","id":1,"result":{{"protocolVersion":1}}}}' ;;
    *'"session/new"'*) say '{{"jsonrpc":"2.0","id":2,"result":{{"sessionId":"s1"}}}}' ;;
    *'"session/prompt"'*) id=$(printf '%s' "$line" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')
      {prompt} ;;
  esac
done"#
        ),
    )
}

/// A script named `claude` with no arguments is what speaks Claude Code's protocol.
fn claude(dir: &Path, prompt: &str) -> Registration {
    use std::os::unix::fs::PermissionsExt;
    let path = dir.join("claude");
    let script = format!(
        r#"#!/bin/sh
say() {{ printf '%s\n' "$1"; }}
text() {{ say '{{"type":"stream_event","event":{{"type":"content_block_delta","delta":{{"type":"text_delta","text":"'"$1"'"}}}}}}'; }}
end() {{ say '{{"type":"result","subtype":"success","result":"","usage":{{}}}}'; }}
n=0
while IFS= read -r line; do
  case "$line" in
    *'"initialize"'*) say '{{"type":"control_response","response":{{"subtype":"success","request_id":"initialize","response":{{"models":[]}}}}}}' ;;
    *'"type":"user"'*) n=$((n+1))
      {prompt} ;;
  esac
done
"#
    );
    std::fs::write(&path, script).unwrap();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    Registration {
        command: path.display().to_string(),
        args: Vec::new(),
        ..shell("Claude", String::new())
    }
}

/// Codex's app server, with the prompt's request id in `$id`.
fn codex(dir: &Path, prompt: &str) -> Registration {
    use std::os::unix::fs::PermissionsExt;
    let path = dir.join("codex");
    let script = format!(
        r#"#!/bin/sh
say() {{ printf '%s\n' "$1"; }}
while IFS= read -r line; do
  case "$line" in
    *'"initialize"'*) say '{{"id":1,"result":{{}}}}' ;;
    *'"thread/start"'*) say '{{"id":2,"result":{{"thread":{{"id":"t1"}}}}}}' ;;
    *'"turn/start"'*) id=$(printf '%s' "$line" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')
      say '{{"id":'"$id"',"result":{{"turn":{{"id":"u1"}}}}}}'
      {prompt} ;;
  esac
done
"#
    );
    std::fs::write(&path, script).unwrap();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    Registration {
        command: path.display().to_string(),
        args: vec!["app-server".into()],
        ..shell("Codex", String::new())
    }
}

struct Told {
    result: TurnResult,
    text: String,
    took: Duration,
}

/// One turn, and what came of it. It fails the test when it takes longer than `limit`.
async fn turn_in(
    kept: &Sessions,
    registration: Registration,
    turn: &LocalTurn,
    permit: Option<Permit>,
    limit: Duration,
) -> Told {
    let (tx, mut rx) = mpsc::channel::<Value>(64);
    let began = std::time::Instant::now();
    let read = async {
        let mut text = String::new();
        while let Some(chunk) = rx.recv().await {
            if chunk["type"] == "text" {
                text.push_str(chunk["text"].as_str().unwrap_or_default());
            }
        }
        text
    };
    let work = async {
        let result = run(
            kept,
            "acct",
            registration,
            "default",
            turn,
            &tx,
            permit,
            &[],
        )
        .await;
        drop(tx);
        result
    };
    let (result, text) = tokio::time::timeout(limit, async { tokio::join!(work, read) })
        .await
        .expect("the turn ends in time");
    Told {
        result,
        text,
        took: began.elapsed(),
    }
}

fn hello() -> LocalTurn {
    LocalTurn {
        prompt: "hello".into(),
        ..LocalTurn::default()
    }
}

/// A card nobody answers. `up` counts the cards that were shown, `down` those that went away again.
fn unanswered(up: &Arc<AtomicUsize>, down: &Arc<AtomicUsize>) -> Permit {
    struct Card(Arc<AtomicUsize>);
    impl Drop for Card {
        fn drop(&mut self) {
            self.0.fetch_add(1, Ordering::SeqCst);
        }
    }
    let (up, down) = (up.clone(), down.clone());
    Arc::new(move |_| {
        up.fetch_add(1, Ordering::SeqCst);
        let card = Card(down.clone());
        Box::pin(async move {
            let _card = card;
            std::future::pending().await
        })
    })
}

const SOON: Duration = Duration::from_secs(8);

/// CLIs print a line of their own now and then: a new version, a deprecation, a blank line. That is not the agent failing.
#[tokio::test]
async fn a_line_that_is_no_frame_does_not_end_the_turn() {
    let noise = r"say 'Update available: 2.0 -> 2.1'; say ''; printf 'caf\351\n'";
    let agent = acp(noise, &format!("text one; {noise}; text ' two'; end"));
    let told = turn_in(&Sessions::default(), agent, &hello(), None, SOON).await;
    assert!(told.result.is_ok(), "{:?}", told.result);
    assert_eq!(told.text, "one two");

    let dir = tempfile::tempdir().unwrap();
    let agent = claude(dir.path(), &format!("text one; {noise}; end"));
    let told = turn_in(&Sessions::default(), agent, &hello(), None, SOON).await;
    assert!(told.result.is_ok(), "{:?}", told.result);
    assert_eq!(told.text, "one");
}

/// The agent crashed while its question was on the screen: no answer can reach it, so the card goes and the turn ends.
#[tokio::test]
async fn a_question_goes_away_with_the_agent_that_asked_it() {
    let (up, down) = (Arc::new(AtomicUsize::new(0)), Arc::new(AtomicUsize::new(0)));
    let agent = acp(
        "",
        r#"say '{"jsonrpc":"2.0","id":90,"method":"session/request_permission","params":{"sessionId":"s1","toolCall":{"toolCallId":"c1","title":"Run"},"options":[{"optionId":"y","name":"Allow","kind":"allow_once"}]}}'; exit 1"#,
    );
    let told = turn_in(
        &Sessions::default(),
        agent,
        &hello(),
        Some(unanswered(&up, &down)),
        SOON,
    )
    .await;
    assert!(told.result.is_err());
    assert_eq!(
        (up.load(Ordering::SeqCst), down.load(Ordering::SeqCst)),
        (1, 1)
    );
}

/// Claude Code takes a question back (`control_cancel_request`), for instance when a hook decided it. The card goes, and
/// the turn carries on without an answer.
#[tokio::test]
async fn a_question_claude_takes_back_goes_away() {
    let dir = tempfile::tempdir().unwrap();
    let (up, down) = (Arc::new(AtomicUsize::new(0)), Arc::new(AtomicUsize::new(0)));
    let agent = claude(
        dir.path(),
        r#"say '{"type":"control_request","request_id":"r1","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"ls"}}}'
      say '{"type":"control_cancel_request","request_id":"r1"}'; text done; end"#,
    );
    let told = turn_in(
        &Sessions::default(),
        agent,
        &hello(),
        Some(unanswered(&up, &down)),
        SOON,
    )
    .await;
    assert!(told.result.is_ok(), "{:?}", told.result);
    assert_eq!(told.text, "done");
    assert_eq!(
        (up.load(Ordering::SeqCst), down.load(Ordering::SeqCst)),
        (1, 1)
    );
}

/// Two calls asked about at once: each gets its own answer, in the order they came.
#[tokio::test]
async fn two_questions_at_once_are_each_answered() {
    let dir = tempfile::tempdir().unwrap();
    let log = dir.path().join("answers");
    let asks = |id: &str, tool: &str| {
        format!(
            r#"say '{{"type":"control_request","request_id":"{id}","request":{{"subtype":"can_use_tool","tool_name":"{tool}","input":{{}}}}}}'"#
        )
    };
    let agent = claude(
        dir.path(),
        &format!(
            "{}; {}; read -r a; read -r b; printf '%s\\n%s\\n' \"$a\" \"$b\" > {}; end",
            asks("r1", "Bash"),
            asks("r2", "Edit"),
            log.display()
        ),
    );
    let permit: Permit = Arc::new(|ask| {
        Box::pin(async move {
            if ask.tool.as_deref() == Some("Bash") {
                Permission::Once
            } else {
                Permission::Refused
            }
        })
    });
    let told = turn_in(&Sessions::default(), agent, &hello(), Some(permit), SOON).await;
    assert!(told.result.is_ok(), "{:?}", told.result);
    let answers: Vec<Value> = std::fs::read_to_string(&log)
        .unwrap()
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    let said: Vec<_> = answers
        .iter()
        .map(|a| {
            (
                a["response"]["request_id"].as_str().unwrap(),
                a["response"]["response"]["behavior"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(said, [("r1", "allow"), ("r2", "deny")]);
}

/// Claude Code's question form cannot be filled in on an approval card. Allowed there, it would count as answered with
/// nothing. The question goes into the chat instead, and no card is shown.
#[tokio::test]
async fn claudes_question_form_becomes_words_in_the_chat() {
    let dir = tempfile::tempdir().unwrap();
    let (up, down) = (Arc::new(AtomicUsize::new(0)), Arc::new(AtomicUsize::new(0)));
    let agent = claude(
        dir.path(),
        r#"say '{"type":"control_request","request_id":"r1","request":{"subtype":"can_use_tool","tool_name":"AskUserQuestion","input":{"questions":[{"question":"Which one?"}]}}}'
      read -r a; case "$a" in *'"deny"'*'in your reply'*|*'in your reply'*'"deny"'*) text 'Which one?' ;; esac; end"#,
    );
    let told = turn_in(
        &Sessions::default(),
        agent,
        &hello(),
        Some(unanswered(&up, &down)),
        SOON,
    )
    .await;
    assert_eq!(told.text, "Which one?");
    assert_eq!(up.load(Ordering::SeqCst), 0);
}

/// Stop while the agent still starts (a CLI that loads for long, or hangs): nothing is left to wait for.
#[tokio::test]
async fn a_stop_while_the_agent_starts_ends_it_at_once() {
    let agent = shell("Fake", "while IFS= read -r line; do :; done".into());
    let (tx, rx) = mpsc::channel::<Value>(8);
    let (kept, turn) = (Sessions::default(), hello());
    let stop = async {
        tokio::time::sleep(Duration::from_millis(100)).await;
        drop(rx);
    };
    let work = run(&kept, "acct", agent, "default", &turn, &tx, None, &[]);
    let (result, ()) = tokio::time::timeout(SOON, async { tokio::join!(work, stop) })
        .await
        .expect("the stop reaches a starting agent");
    assert_eq!(result.unwrap_err(), STOPPED);
}

/// A project turn may take 30 minutes. An agent that does not even start must not take that long to say so.
#[tokio::test(start_paused = true)]
async fn an_agent_that_never_starts_in_a_project_folder_is_given_up_after_three_minutes() {
    let dir = tempfile::tempdir().unwrap();
    let turn = LocalTurn {
        prompt: "hello".into(),
        project: Some(LocalProject {
            folder: dir.path().to_path_buf(),
            edit: true,
        }),
        ..LocalTurn::default()
    };
    let (tx, _rx) = mpsc::channel(8);
    let began = Instant::now();
    let agent = shell("Fake", "while IFS= read -r line; do :; done".into());
    let error = run(
        &Sessions::default(),
        "acct",
        agent,
        "default",
        &turn,
        &tx,
        None,
        &[],
    )
    .await
    .unwrap_err();
    assert_eq!(began.elapsed().as_secs() / 60, 3, "{error}");
}

/// What an ACP agent says after a step is a new paragraph, as with Claude Code and Codex, not glued to what it said before.
#[tokio::test]
async fn an_acp_reply_after_a_step_starts_a_new_paragraph() {
    let step = r#"say '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"tool_call","toolCallId":"c1","title":"Read a.txt","status":"completed"}}}'"#;
    let agent = acp(
        "",
        &format!("text 'Let me '; text look.; {step}; text 'It is '; text empty.; end"),
    );
    let told = turn_in(&Sessions::default(), agent, &hello(), None, SOON).await;
    assert_eq!(told.text, "Let me look.\n\nIt is empty.");
}

/// Codex reports the threads of its helpers on the same connection. Their end is not the end of this turn, and their words
/// are not its reply.
#[tokio::test]
async fn another_codex_threads_turn_does_not_end_this_one() {
    let delta = |thread: &str, text: &str| {
        format!(
            r#"say '{{"method":"item/agentMessage/delta","params":{{"threadId":"{thread}","turnId":"x","delta":"{text}"}}}}'"#
        )
    };
    let end = |thread: &str| {
        format!(
            r#"say '{{"method":"turn/completed","params":{{"threadId":"{thread}","turn":{{"id":"x","status":"completed"}}}}}}'"#
        )
    };
    let dir = tempfile::tempdir().unwrap();
    let agent = codex(
        dir.path(),
        &[
            delta("t1", "Asking a helper."),
            delta("t2", "Helper notes."),
            end("t2"),
            delta("t1", " Done."),
            end("t1"),
        ]
        .join("; "),
    );
    let told = turn_in(&Sessions::default(), agent, &hello(), None, SOON).await;
    assert!(told.result.is_ok(), "{:?}", told.result);
    assert_eq!(told.text, "Asking a helper. Done.");
}

/// What a kept agent wrote after its turn (a background command that ended, say) belongs to no turn. The next one must not
/// take it for its own answer.
#[tokio::test]
async fn what_a_kept_agent_wrote_between_turns_is_not_the_next_reply() {
    let dir = tempfile::tempdir().unwrap();
    let agent = || {
        claude(
            dir.path(),
            r#"text "reply $n"; end; if [ $n = 1 ]; then text late; end; fi"#,
        )
    };
    let kept = Sessions::default();
    let said = |role: &str, text: &str| (role.to_owned(), text.to_owned());
    let mut turn = LocalTurn {
        prompt: "one".into(),
        conversation: Some("c1".into()),
        messages: vec![said("user", "one")],
        ..LocalTurn::default()
    };
    let first = turn_in(&kept, agent(), &turn, None, SOON).await;
    assert_eq!(first.text, "reply 1");
    tokio::time::sleep(Duration::from_millis(200)).await;
    turn.messages
        .extend([said("assistant", "reply 1"), said("user", "two")]);
    let second = turn_in(&kept, agent(), &turn, None, SOON).await;
    assert_eq!(second.text, "reply 2");
}

/// An agent that refuses to open says why, and a request it makes meanwhile gets an answer instead of silence.
#[tokio::test]
async fn an_agent_that_refuses_to_open_says_why() {
    let agent = shell(
        "Fake",
        r#"say() { printf '%s\n' "$1"; }
read -r line; say '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}'
read -r line; say '{"jsonrpc":"2.0","id":7,"method":"fs/read_text_file","params":{}}'
read -r line; case "$line" in *-32601*) ;; *) exit 3 ;; esac
say '{"jsonrpc":"2.0","id":2,"error":{"code":-32603,"message":"You are not logged in"}}'
read -r line"#
            .into(),
    );
    let told = turn_in(&Sessions::default(), agent, &hello(), None, SOON).await;
    assert_eq!(told.result.unwrap_err(), agent_failure::SIGNED_OUT);
    assert!(told.took < Duration::from_secs(5));
}

/// Stop while the agent does not take the prompt in (it hangs, and a long conversation fills the pipe).
#[tokio::test]
async fn a_stop_while_the_agent_does_not_read_ends_it_at_once() {
    let agent = shell(
        "Fake",
        r#"read -r line; printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}'
read -r line; printf '%s\n' '{"jsonrpc":"2.0","id":2,"result":{"sessionId":"s1"}}'
exec /bin/sleep 60"#
            .into(),
    );
    let (tx, rx) = mpsc::channel::<Value>(8);
    let kept = Sessions::default();
    let turn = LocalTurn {
        prompt: "x".repeat(1024 * 1024),
        ..LocalTurn::default()
    };
    let stop = async {
        tokio::time::sleep(Duration::from_millis(300)).await;
        drop(rx);
    };
    let work = run(&kept, "acct", agent, "default", &turn, &tx, None, &[]);
    let (result, ()) = tokio::time::timeout(SOON, async { tokio::join!(work, stop) })
        .await
        .expect("the stop reaches an agent that does not read");
    assert_eq!(result.unwrap_err(), STOPPED);
}

/// A CLI that writes a great deal on standard error does not block on it, and a frame that comes in pieces is one frame.
#[tokio::test]
async fn a_flood_on_stderr_and_a_frame_in_pieces_are_no_trouble() {
    let flood = "head -c 3000000 /dev/zero | tr '\\0' 'e' >&2";
    let pieces = r#"printf '{"jsonrpc":"2.0","method":"session/upd'; sleep 0.2; printf 'ate","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"whole"}}}}\n'"#;
    let agent = acp(flood, &format!("{flood}; {pieces}; end"));
    let told = turn_in(&Sessions::default(), agent, &hello(), None, SOON).await;
    assert!(told.result.is_ok(), "{:?}", told.result);
    assert_eq!(told.text, "whole");
}

/// A kept agent that exited between the turns (the computer slept, it was ended by hand) is started again, and gets the
/// whole conversation.
#[tokio::test]
async fn a_kept_agent_that_exited_is_started_again_with_the_whole_conversation() {
    let dir = tempfile::tempdir().unwrap();
    let agent = || claude(dir.path(), r#"case "$line" in *everything*) text whole ;; *) text first ;; esac; end; exit 0"#);
    let kept = Sessions::default();
    let said = |role: &str, text: &str| (role.to_owned(), text.to_owned());
    let mut turn = LocalTurn {
        prompt: "one".into(),
        conversation: Some("c1".into()),
        messages: vec![said("user", "one")],
        ..LocalTurn::default()
    };
    assert_eq!(turn_in(&kept, agent(), &turn, None, SOON).await.text, "first");
    tokio::time::sleep(Duration::from_millis(100)).await;
    turn.prompt = "everything".into();
    turn.messages.extend([said("assistant", "first"), said("user", "two")]);
    assert_eq!(turn_in(&kept, agent(), &turn, None, SOON).await.text, "whole");
}
