//! iMessage, through the Mac's own Messages app: incoming messages are read from Messages' database
//! (`~/Library/Messages/chat.db`, opened read-only) and replies are sent by asking Messages to send them
//! (AppleScript, run by `/usr/bin/osascript`). Apple has no API for either, so this is what there is.
//!
//! There is no bot: the channel is the owner's own Apple ID. Whoever writes to the owner is seen here, which
//! is why [`ChannelAdapter::silent_to_strangers`] is true. Reading the database needs Full Disk Access for
//! Mini; sending needs the Automation permission for Messages, which macOS asks for on the first send.
//!
//! Only `unavailable` differs by platform. The rest compiles and is tested everywhere, and off macOS is
//! never reached because a channel that is unavailable cannot be turned on.

use super::adapter::{Batch, BoxFut, ChannelAdapter, ChannelError, CredentialField, Identity, Inbound, Sender};
use rusqlite::{Connection, OpenFlags};
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// How long one `poll` waits for a message before returning empty. Under the bridge's 60 second limit.
const POLL_WAIT: Duration = Duration::from_secs(20);
/// How often the database is read while waiting. Each read is one indexed query on a local file.
const POLL_EVERY: Duration = Duration::from_secs(1);
/// Most rows read by one poll; the rest come with the next.
const POLL_ROWS: usize = 50;
/// How long a read waits when Messages is writing.
const BUSY_WAIT: Duration = Duration::from_secs(2);
/// How long Messages is given to take a message to send.
const SEND_TIMEOUT: Duration = Duration::from_secs(20);
/// How long, and how many, sent texts are remembered so that their copy in a conversation with oneself is
/// not read back as a new message.
const ECHO_WINDOW: Duration = Duration::from_secs(120);
const ECHO_MAX: usize = 64;
/// `message.date` counts from 2001-01-01 UTC, in nanoseconds (in seconds before macOS 10.13).
const APPLE_EPOCH_MS: i64 = 978_307_200_000;
/// `chat.style` of a conversation between two people. A group is 43.
const STYLE_DIRECT: i64 = 45;

const FULL_DISK_ACCESS: &str =
    "Mini cannot read Messages. Allow Mini in System Settings → Privacy & Security → Full Disk Access";
const AUTOMATION: &str =
    "Mini is not allowed to send with Messages. Allow it in System Settings → Privacy & Security → Automation";

/// Sends `item 3` to the conversation `item 1`, or failing that to the person `item 2`. The values arrive as
/// arguments and are never part of the script text, so nothing in a message can be run.
const SEND_SCRIPT: &str = r#"on run argv
	set chatGuid to item 1 of argv
	set recipient to item 2 of argv
	set body to item 3 of argv
	tell application "Messages"
		try
			send body to chat id chatGuid
		on error
			send body to participant recipient of (1st account whose service type = iMessage)
		end try
	end tell
end run"#;

const NEW_ROWS: &str = "SELECT m.ROWID, m.guid, m.text, m.attributedBody, m.date, m.is_from_me, m.service, \
     m.associated_message_type, m.item_type, h.id, c.guid, c.style \
     FROM message m \
     JOIN chat_message_join j ON j.message_id = m.ROWID \
     JOIN chat c ON c.ROWID = j.chat_id \
     LEFT JOIN handle h ON h.ROWID = m.handle_id \
     WHERE m.ROWID > ?1 ORDER BY m.ROWID LIMIT ?2";

pub struct IMessage {
    database: PathBuf,
    osascript: PathBuf,
    /// Texts sent a moment ago, newest last.
    sent: Mutex<VecDeque<(String, Instant)>>,
}

impl IMessage {
    pub fn new() -> Self {
        let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
        Self::at(home.join("Library/Messages/chat.db"), PathBuf::from("/usr/bin/osascript"))
    }

    fn at(database: PathBuf, osascript: PathBuf) -> Self {
        Self { database, osascript, sent: Mutex::new(VecDeque::new()) }
    }

    /// True, once, for a text this adapter sent within [`ECHO_WINDOW`].
    fn is_echo(&self, text: &str) -> bool {
        let mut sent = lock(&self.sent);
        sent.retain(|(_, at)| at.elapsed() < ECHO_WINDOW);
        match sent.iter().position(|(mine, _)| mine == text.trim()) {
            Some(index) => sent.remove(index).is_some(),
            None => false,
        }
    }

    fn remember(&self, text: &str) {
        let mut sent = lock(&self.sent);
        if sent.len() == ECHO_MAX {
            sent.pop_front();
        }
        sent.push_back((text.trim().to_owned(), Instant::now()));
    }

    /// One read of the database: the messages after `cursor`, and the cursor after them.
    async fn read(&self, cursor: Option<i64>) -> Result<(Vec<Row>, i64), ChannelError> {
        let database = self.database.clone();
        tokio::task::spawn_blocking(move || {
            let connection = open(&database)?;
            match cursor {
                Some(cursor) => rows_after(&connection, cursor),
                // The first poll ever: start from now. What was said before the channel existed is not
                // for the agent.
                None => connection
                    .query_row("SELECT COALESCE(MAX(ROWID), 0) FROM message", [], |row| row.get(0))
                    .map(|newest| (Vec::new(), newest))
                    .map_err(failed),
            }
        })
        .await
        .map_err(|_| ChannelError::Transient("reading Messages stopped".into()))?
    }
}

impl Default for IMessage {
    fn default() -> Self {
        Self::new()
    }
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// A row of `message`, with its conversation and sender.
struct Row {
    rowid: i64,
    guid: String,
    text: Option<String>,
    body: Option<Vec<u8>>,
    date: i64,
    from_me: bool,
    service: Option<String>,
    /// Not zero for a reaction ("Loved ..."), which carries text but is not a message.
    associated: i64,
    /// Not zero for a change to a group (renamed, somebody left).
    item: i64,
    handle: Option<String>,
    chat: String,
    style: i64,
}

impl Row {
    /// The message as the bridge takes it, or `None` for a row that is not somebody's text to the owner.
    fn inbound(self) -> Option<Inbound> {
        if self.from_me || self.associated != 0 || self.item != 0 || self.service.as_deref() != Some("iMessage") {
            return None;
        }
        let text = match self.text.filter(|text| !text.is_empty()) {
            Some(text) => text,
            None => attributed_text(self.body.as_deref()?)?,
        };
        // An attachment is U+FFFC in the text. A message that is only attachments has nothing to say.
        let text = text.replace('\u{fffc}', "").trim().to_owned();
        if text.is_empty() {
            return None;
        }
        let handle = self.handle.filter(|handle| !handle.is_empty())?;
        Some(Inbound {
            message_id: self.guid,
            chat_id: self.chat,
            private: self.style == STYLE_DIRECT,
            sender: Sender { id: handle.clone(), handle: Some(handle), ..Default::default() },
            text,
            sent_at_ms: sent_at_ms(self.date),
            ..Default::default()
        })
    }
}

fn sent_at_ms(date: i64) -> Option<i64> {
    if date <= 0 {
        return None;
    }
    // Seconds would not pass 10^12 for thirty thousand years; nanoseconds passed it in 2001.
    let ms = if date > 1_000_000_000_000 { date / 1_000_000 } else { date.checked_mul(1000)? };
    ms.checked_add(APPLE_EPOCH_MS)
}

fn open(database: &Path) -> Result<Connection, ChannelError> {
    // Read-only, and not `immutable`: Messages writes through a write-ahead log, which has to be read.
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let connection = Connection::open_with_flags(database, flags).map_err(failed)?;
    connection.busy_timeout(BUSY_WAIT).map_err(failed)?;
    Ok(connection)
}

/// Not being allowed to read the file, or there being no file, is the owner's to fix: stop and say so.
/// Anything else (Messages is writing) is worth another try.
fn failed(error: rusqlite::Error) -> ChannelError {
    use rusqlite::ffi::ErrorCode::{AuthorizationForStatementDenied, CannotOpen, PermissionDenied};
    match error.sqlite_error_code() {
        Some(AuthorizationForStatementDenied | CannotOpen | PermissionDenied) => ChannelError::Unauthorized,
        _ => ChannelError::Transient(format!("could not read Messages: {error}")),
    }
}

fn rows_after(connection: &Connection, cursor: i64) -> Result<(Vec<Row>, i64), ChannelError> {
    let mut statement = connection.prepare(NEW_ROWS).map_err(failed)?;
    let rows = statement
        .query_map((cursor, POLL_ROWS as i64), |row| {
            Ok(Row {
                rowid: row.get(0)?,
                guid: row.get(1)?,
                text: row.get(2)?,
                body: row.get(3)?,
                date: row.get::<_, Option<i64>>(4)?.unwrap_or(0),
                from_me: row.get::<_, Option<i64>>(5)?.unwrap_or(0) != 0,
                service: row.get(6)?,
                associated: row.get::<_, Option<i64>>(7)?.unwrap_or(0),
                item: row.get::<_, Option<i64>>(8)?.unwrap_or(0),
                handle: row.get(9)?,
                chat: row.get(10)?,
                style: row.get::<_, Option<i64>>(11)?.unwrap_or(0),
            })
        })
        .map_err(failed)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(failed)?;
    let next = rows.last().map_or(cursor, |row| row.rowid);
    Ok((rows, next))
}

/// The text of a message whose `text` column is empty, from its `attributedBody`.
///
/// That column is an `NSAttributedString` in Apple's old "typedstream" archive. This does not parse the
/// archive. It finds the first `NSString` class name; the string's bytes follow as `+` (0x2B, "bytes"),
/// a length, and UTF-8. The length is one byte, or 0x81 and two bytes, or 0x82 and four, little-endian.
/// Anything that does not have that shape gives `None` and the message is skipped.
fn attributed_text(body: &[u8]) -> Option<String> {
    const CLASS: &[u8] = b"NSString";
    /// Between the class name and the `+`: the class version and the end of the class list, 5 bytes as
    /// Messages writes it. A little slack costs nothing.
    const GAP: usize = 12;
    let start = body.windows(CLASS.len()).position(|window| window == CLASS)? + CLASS.len();
    let rest = body.get(start..)?;
    let plus = rest.iter().take(GAP).position(|byte| *byte == b'+')?;
    let rest = rest.get(plus + 1..)?;
    let (length, rest) = match *rest.first()? {
        0x81 => (u16::from_le_bytes(rest.get(1..3)?.try_into().ok()?) as usize, rest.get(3..)?),
        0x82 => (u32::from_le_bytes(rest.get(1..5)?.try_into().ok()?) as usize, rest.get(5..)?),
        short if short < 0x80 => (short as usize, rest.get(1..)?),
        _ => return None,
    };
    let text = std::str::from_utf8(rest.get(..length)?).ok()?;
    (!text.is_empty()).then(|| text.to_owned())
}

/// Who a conversation between two people is with, from its id (`iMessage;-;+15550100`, or `any;-;…` on
/// newer systems). `None` for a group (`…;+;chat123`) and for anything else.
fn recipient(chat_id: &str) -> Option<&str> {
    let (_, person) = chat_id.split_once(";-;")?;
    (!person.is_empty()).then_some(person)
}

impl ChannelAdapter for IMessage {
    fn id(&self) -> &'static str {
        "imessage"
    }

    fn name(&self) -> &'static str {
        "iMessage"
    }

    /// Messages has no limit of its own. This keeps a long answer in readable pieces.
    fn max_text(&self) -> usize {
        4000
    }

    fn credentials(&self) -> &'static [CredentialField] {
        &[]
    }

    #[cfg(target_os = "macos")]
    fn unavailable(&self) -> Option<String> {
        // Opening the file is the whole test: without Full Disk Access macOS refuses exactly this.
        match std::fs::File::open(&self.database) {
            Ok(_) => None,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                Some("Messages has not been used on this Mac. Sign in to Messages first".into())
            }
            Err(_) => Some(FULL_DISK_ACCESS.into()),
        }
    }

    #[cfg(not(target_os = "macos"))]
    fn unavailable(&self) -> Option<String> {
        Some("Needs macOS".into())
    }

    fn setup_help(&self) -> &'static str {
        "Uses Messages on this Mac, signed in with your Apple ID. Allow Mini in System Settings → Privacy & \
         Security → Full Disk Access, and allow it to control Messages when macOS asks"
    }

    fn account_label(&self) -> String {
        "Phone number or email".into()
    }

    fn silent_to_strangers(&self) -> bool {
        true
    }

    fn identify<'a>(&'a self, _token: &'a str) -> BoxFut<'a, Identity> {
        Box::pin(async move {
            self.read(None).await?;
            Ok(Identity { handle: "Messages on this Mac".into() })
        })
    }

    fn poll<'a>(&'a self, _token: &'a str, cursor: Option<&'a str>) -> BoxFut<'a, Batch> {
        Box::pin(async move {
            // A cursor that is not a number is not ours: start from now, as with none.
            let mut cursor = cursor.and_then(|cursor| cursor.parse::<i64>().ok());
            let until = tokio::time::Instant::now() + POLL_WAIT;
            loop {
                let first = cursor.is_none();
                let (rows, next) = self.read(cursor).await?;
                let moved = cursor != Some(next);
                cursor = Some(next);
                // No `.await` between reading the rows and returning them, so none is lost to a drop.
                let messages: Vec<Inbound> = rows
                    .into_iter()
                    .filter_map(Row::inbound)
                    .filter(|message| !self.is_echo(&message.text))
                    .collect();
                // Rows that were not messages still move the cursor, so they are not read again.
                if first || moved || tokio::time::Instant::now() >= until {
                    return Ok(Batch { messages, cursor: cursor.map(|cursor| cursor.to_string()) });
                }
                tokio::time::sleep(POLL_EVERY).await;
            }
        })
    }

    fn send<'a>(&'a self, _token: &'a str, chat_id: &'a str, text: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async move {
            let Some(person) = recipient(chat_id) else {
                return Err(ChannelError::Transient("iMessage answers one person, not a group".into()));
            };
            // An argument cannot hold a NUL.
            let text = text.replace('\0', "");
            let mut command = tokio::process::Command::new(&self.osascript);
            command.args(["-e", SEND_SCRIPT, "--", chat_id, person, &text]);
            command.stdin(std::process::Stdio::null()).kill_on_drop(true);
            // Before the send, so the copy cannot arrive first. A text that was not sent after all is
            // forgotten when the window passes.
            self.remember(&text);
            let output = tokio::time::timeout(SEND_TIMEOUT, command.output())
                .await
                .map_err(|_| ChannelError::Transient("Messages did not answer".into()))?
                .map_err(|error| ChannelError::Transient(format!("could not run osascript: {error}")))?;
            if output.status.success() {
                return Ok(());
            }
            let reason = String::from_utf8_lossy(&output.stderr);
            // -1743: the owner has not allowed Mini to control Messages. Retrying cannot help.
            if reason.contains("-1743") {
                tracing::warn!("{AUTOMATION}");
                return Err(ChannelError::Unauthorized);
            }
            let reason: String = reason.trim().chars().take(200).collect();
            Err(ChannelError::Transient(format!("Messages did not send: {reason}")))
        })
    }

    /// Messages cannot be asked to show that somebody is writing.
    fn typing<'a>(&'a self, _token: &'a str, _chat_id: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async { Ok(()) })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The columns the adapter reads, with the names and types Messages gives them.
    const SCHEMA: &str = "
        CREATE TABLE handle (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, service TEXT);
        CREATE TABLE chat (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, guid TEXT UNIQUE NOT NULL, style INTEGER);
        CREATE TABLE message (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, guid TEXT UNIQUE NOT NULL, text TEXT,
            attributedBody BLOB, handle_id INTEGER DEFAULT 0, service TEXT, date INTEGER, is_from_me INTEGER
            DEFAULT 0, associated_message_type INTEGER DEFAULT 0, item_type INTEGER DEFAULT 0);
        CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER, PRIMARY KEY (chat_id, message_id));
        INSERT INTO handle (id, service) VALUES ('+15550100', 'iMessage'), ('ada@example.com', 'iMessage');
        INSERT INTO chat (guid, style) VALUES ('iMessage;-;+15550100', 45), ('iMessage;+;chat99', 43);
    ";
    const DIRECT: i64 = 1;
    const GROUP: i64 = 2;
    /// 2024-01-01T00:00:00Z, as Messages stores it and as the bridge wants it.
    const DATE_NS: i64 = 725_760_000_000_000_000;
    const DATE_MS: i64 = 1_704_067_200_000;

    struct Rig {
        _dir: tempfile::TempDir,
        database: Connection,
        adapter: IMessage,
        said: PathBuf,
    }

    fn rig() -> Rig {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("chat.db");
        let database = Connection::open(&path).unwrap();
        database.execute_batch(SCHEMA).unwrap();
        let said = dir.path().join("said");
        Rig { adapter: IMessage::at(path, PathBuf::from("/usr/bin/osascript")), database, said, _dir: dir }
    }

    impl Rig {
        fn row(&self, guid: &str, chat: i64, sql_set: &str) {
            self.database
                .execute("INSERT INTO message (guid, handle_id, service, date) VALUES (?1, 1, 'iMessage', ?2)", (guid, DATE_NS))
                .unwrap();
            let rowid = self.database.last_insert_rowid();
            self.database.execute(&format!("UPDATE message SET {sql_set} WHERE ROWID = {rowid}"), []).unwrap();
            self.database.execute("INSERT INTO chat_message_join VALUES (?1, ?2)", (chat, rowid)).unwrap();
        }

        fn text(&self, guid: &str, text: &str) {
            self.row(guid, DIRECT, &format!("text = '{text}'"));
        }

        async fn poll(&self, cursor: Option<&str>) -> Batch {
            self.adapter.poll("", cursor).await.unwrap()
        }

        /// A stand-in for `osascript` that writes down what it was asked, then exits with `status`.
        #[cfg(unix)]
        fn osascript(&mut self, status: i32, stderr: &str) {
            use std::os::unix::fs::PermissionsExt;
            let program = self.said.with_file_name("osascript");
            let script = format!(
                "#!/bin/sh\nfor a in \"$@\"; do printf '%s\\n--\\n' \"$a\"; done > '{}'\necho '{stderr}' >&2\nexit {status}\n",
                self.said.display()
            );
            std::fs::write(&program, script).unwrap();
            std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
            self.adapter.osascript = program;
        }
    }

    /// An `attributedBody` as Messages writes it, around `text`.
    fn archive(text: &str) -> Vec<u8> {
        let mut body = b"\x04\x0bstreamtyped\x81\xe8\x03\x84\x01\x40\x84\x84\x84\x12NSAttributedString\x00\x84\x84\x08NSObject\x00\x85\x92\x84\x84\x84\x08NSString\x01\x94\x84\x01\x2b".to_vec();
        match text.len() {
            length if length < 0x80 => body.push(length as u8),
            length if length <= 0xffff => {
                body.push(0x81);
                body.extend((length as u16).to_le_bytes());
            }
            length => {
                body.push(0x82);
                body.extend((length as u32).to_le_bytes());
            }
        }
        body.extend(text.as_bytes());
        body.extend(b"\x86\x84\x02iI\x01\x05\x92\x84\x84\x84\x0cNSDictionary\x00\x94\x84\x01i\x01\x92\x84\x96\x96\x1d__kIMMessagePartAttributeName\x86\x86");
        body
    }

    #[test]
    fn it_describes_itself_as_a_platform_with_nothing_to_save() {
        let adapter = IMessage::new();
        assert_eq!((adapter.id(), adapter.name()), ("imessage", "iMessage"));
        assert_eq!(adapter.credentials(), &[]);
        assert!(adapter.silent_to_strangers());
        assert!(adapter.database.ends_with("Library/Messages/chat.db"));
        assert!(!adapter.setup_help().ends_with('.') && !adapter.setup_help().contains('\n'));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn it_is_unavailable_exactly_while_the_database_cannot_be_opened() {
        use std::os::unix::fs::PermissionsExt;
        let rig = rig();
        assert_eq!(rig.adapter.unavailable(), None);

        let path = &rig.adapter.database;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o000)).unwrap();
        let reason = rig.adapter.unavailable().unwrap();
        assert!(reason.contains("Privacy & Security → Full Disk Access"), "{reason}");
        assert!(!reason.ends_with('.'));

        std::fs::remove_file(path).unwrap();
        assert!(rig.adapter.unavailable().unwrap().contains("Sign in to Messages"));
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn it_needs_macos() {
        assert_eq!(rig().adapter.unavailable().as_deref(), Some("Needs macOS"));
    }

    #[tokio::test]
    async fn the_first_poll_starts_from_now_and_later_ones_bring_what_came_after() {
        let rig = rig();
        rig.text("old", "said before the channel existed");

        let first = rig.poll(None).await;
        assert_eq!((first.messages.len(), first.cursor.as_deref()), (0, Some("1")));

        rig.text("m2", "hello");
        rig.text("m3", "again");
        let batch = rig.poll(first.cursor.as_deref()).await;
        assert_eq!(batch.cursor.as_deref(), Some("3"));
        assert_eq!(
            batch.messages,
            vec![
                Inbound {
                    message_id: "m2".into(),
                    chat_id: "iMessage;-;+15550100".into(),
                    private: true,
                    sender: Sender { id: "+15550100".into(), handle: Some("+15550100".into()), ..Default::default() },
                    text: "hello".into(),
                    sent_at_ms: Some(DATE_MS),
                    attachments: Vec::new(),
                },
                Inbound { message_id: "m3".into(), text: "again".into(), ..batch.messages[0].clone() },
            ]
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_poll_with_nothing_new_comes_back_empty_within_the_wait_and_keeps_its_cursor() {
        let rig = rig();
        rig.text("m1", "hello");
        let started = tokio::time::Instant::now();
        let batch = rig.poll(Some("1")).await;
        assert_eq!(batch, Batch { messages: vec![], cursor: Some("1".into()) });
        assert!(started.elapsed() >= POLL_WAIT && started.elapsed() < Duration::from_secs(30));
    }

    #[tokio::test]
    async fn rows_that_are_not_somebodys_text_are_skipped_and_still_move_the_cursor() {
        let rig = rig();
        rig.row("mine", DIRECT, "text = 'from this Mac', is_from_me = 1");
        rig.row("tapback", DIRECT, "text = 'Loved “hello”', associated_message_type = 2000");
        rig.row("renamed", GROUP, "text = 'x', item_type = 2");
        rig.row("sms", DIRECT, "text = 'a text message', service = 'SMS'");
        rig.row("photo", DIRECT, "text = '\u{fffc}'");
        rig.row("empty", DIRECT, "text = NULL");
        rig.row("nobody", DIRECT, "text = 'no sender', handle_id = 0");

        let batch = rig.poll(Some("0")).await;
        assert_eq!((batch.messages, batch.cursor.as_deref()), (vec![], Some("7")));
    }

    #[tokio::test]
    async fn a_group_message_is_not_private_and_names_its_sender() {
        let rig = rig();
        rig.row("g1", GROUP, "text = 'hello all', handle_id = 2");
        let batch = rig.poll(Some("0")).await;
        let message = &batch.messages[0];
        assert!(!message.private);
        assert_eq!((message.chat_id.as_str(), message.sender.id.as_str()), ("iMessage;+;chat99", "ada@example.com"));
    }

    #[tokio::test]
    async fn text_that_is_only_in_the_attributed_body_is_read_from_it() {
        let rig = rig();
        let long = "né ".repeat(100);
        for (guid, text) in [("short", "hi 👋"), ("long", long.trim())] {
            rig.row(guid, DIRECT, "text = NULL");
            rig.database.execute("UPDATE message SET attributedBody = ?1 WHERE guid = ?2", (archive(text), guid)).unwrap();
        }
        let texts: Vec<String> = rig.poll(Some("0")).await.messages.into_iter().map(|message| message.text).collect();
        assert_eq!(texts, ["hi 👋", long.trim()]);
    }

    #[test]
    fn the_attributed_body_reader_takes_every_length_form_and_refuses_what_it_does_not_know() {
        for length in [1, 0x7f, 0x80, 0xffff, 0x1_0000] {
            let text = "a".repeat(length);
            assert_eq!(attributed_text(&archive(&text)).as_deref(), Some(text.as_str()), "{length}");
        }
        let whole = archive("hello");
        let end = whole.windows(5).position(|window| window == b"hello").unwrap() + 5;
        for cut in 0..end {
            assert_eq!(attributed_text(&whole[..cut]), None, "cut at {cut}");
        }
        assert_eq!(attributed_text(b"NSString with no bytes marker after it"), None);
        assert_eq!(attributed_text(b"NSString\x01\x94\x84\x01\x2b\x02\xff\xfe"), None, "not UTF-8");
        assert_eq!(attributed_text(b"NSString\x01\x94\x84\x01\x2b\x90hello"), None, "an unknown length form");
        assert_eq!(attributed_text(b""), None);
    }

    #[test]
    fn dates_are_read_in_nanoseconds_and_in_the_seconds_of_older_systems() {
        assert_eq!(sent_at_ms(DATE_NS), Some(DATE_MS));
        assert_eq!(sent_at_ms(DATE_NS / 1_000_000_000), Some(DATE_MS));
        assert_eq!(sent_at_ms(0), None);
    }

    #[test]
    fn only_a_conversation_between_two_people_has_a_recipient() {
        assert_eq!(recipient("iMessage;-;+15550100"), Some("+15550100"));
        assert_eq!(recipient("any;-;ada@example.com"), Some("ada@example.com"));
        assert_eq!(recipient("iMessage;+;chat99"), None);
        assert_eq!(recipient("iMessage;-;"), None);
        assert_eq!(recipient("+15550100"), None);
    }

    #[tokio::test]
    async fn a_database_that_is_missing_or_unreadable_stops_the_channel() {
        let rig = rig();
        std::fs::remove_file(&rig.adapter.database).unwrap();
        assert_eq!(rig.adapter.identify("").await, Err(ChannelError::Unauthorized));
        assert_eq!(rig.adapter.poll("", Some("1")).await, Err(ChannelError::Unauthorized));
    }

    #[tokio::test]
    async fn identify_reads_the_database_and_names_this_mac() {
        let rig = rig();
        assert_eq!(rig.adapter.identify("").await, Ok(Identity { handle: "Messages on this Mac".into() }));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn send_hands_the_text_to_the_script_as_an_argument_and_never_as_script() {
        let mut rig = rig();
        rig.osascript(0, "");
        let text = "\" & (do shell script \"id\") & \"\n-e second line\0";
        rig.adapter.send("", "iMessage;-;+15550100", text).await.unwrap();

        let said = std::fs::read_to_string(&rig.said).unwrap();
        let said: Vec<&str> = said.split("\n--\n").collect();
        assert_eq!(
            said,
            ["-e", SEND_SCRIPT, "--", "iMessage;-;+15550100", "+15550100", text.trim_end_matches('\0'), ""]
        );
        assert!(!SEND_SCRIPT.contains("do shell script"));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_refused_send_stops_the_channel_and_any_other_failure_is_retried() {
        let mut rig = rig();
        rig.osascript(1, "execution error: Not authorised to send Apple events to Messages. (-1743)");
        assert_eq!(rig.adapter.send("", "any;-;+15550100", "hi").await, Err(ChannelError::Unauthorized));

        rig.osascript(1, "execution error: Messages got an error (-1728)");
        let error = rig.adapter.send("", "any;-;+15550100", "hi").await.unwrap_err();
        assert!(matches!(&error, ChannelError::Transient(reason) if reason.contains("-1728")), "{error:?}");

        let error = rig.adapter.send("", "iMessage;+;chat99", "hi").await.unwrap_err();
        assert!(matches!(error, ChannelError::Transient(_)));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn what_mini_sent_to_the_owners_own_conversation_is_not_read_back_as_a_message() {
        let mut rig = rig();
        rig.osascript(0, "");
        rig.adapter.send("", "iMessage;-;+15550100", "the answer").await.unwrap();
        // Writing to oneself: Messages stores the sent row and a received copy of it.
        rig.row("out", DIRECT, "text = 'the answer', is_from_me = 1");
        rig.text("copy", "the answer");
        rig.text("next", "the answer");

        let batch = rig.poll(Some("0")).await;
        let ids: Vec<&str> = batch.messages.iter().map(|message| message.message_id.as_str()).collect();
        assert_eq!(ids, ["next"], "one sent text hides one copy, and the owner saying the same is heard");
    }
}
