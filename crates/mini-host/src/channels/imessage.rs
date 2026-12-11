//! iMessage, through the Mac's own Messages app: incoming messages, and what its tables say of the files
//! sent with them, are read from Messages' database (`~/Library/Messages/chat.db`, opened read-only) and
//! replies are sent by asking Messages to send them (AppleScript, run by `/usr/bin/osascript`). Apple has
//! no API for either, so this is what there is. A file is opened only when it is asked for by its id, and
//! only where Messages keeps what it received (`~/Library/Messages/Attachments`).
//!
//! There is no bot: the channel is the owner's own Apple ID. Whoever writes to the owner is seen here, which
//! is why [`ChannelAdapter::silent_to_strangers`] is true. Reading the database needs Full Disk Access for
//! Mini; sending needs the Automation permission for Messages, which macOS asks for on the first send.
//!
//! Nothing sent can be changed afterwards, and no file is sent ([`ChannelAdapter::edits`] and
//! [`ChannelAdapter::sends_files`] stay false). Messages can be asked to send a file with its path passed
//! as an argument, as the text is, but the rest cannot be made safe and dependable from here: the bytes
//! would have to be written to a file first, `osascript` returns when Messages has taken the request and
//! not when it has read the file, and nothing says when it has, so a file removed afterwards may be removed
//! before it is sent and one removed late enough to be sure is one left behind; Messages is sandboxed and
//! may not read a folder only the owner's own programs can; and a file sent to the owner's own address
//! comes back as a file received, which the echo memory, keyed on text, would not know for its own.
//!
//! Only `unavailable` differs by platform. The rest compiles and is tested everywhere, and off macOS is
//! never reached because a channel that is unavailable cannot be turned on.

use super::adapter::{Attachment, AttachmentKind, Batch, BoxFut, ChannelAdapter, ChannelError, CredentialField, Identity, Inbound, Sender};
use rusqlite::{Connection, OpenFlags};
use std::collections::{HashMap, VecDeque};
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

/// The files of the messages in a range of rows, in the order Messages lists them. Only what the tables
/// say of a file is read: never the file. A link's preview is stored as a hidden attachment and is not one.
const NEW_FILES: &str = "SELECT j.message_id, a.guid, a.transfer_name, a.mime_type, a.total_bytes \
     FROM message_attachment_join j \
     JOIN attachment a ON a.ROWID = j.attachment_id \
     WHERE j.message_id > ?1 AND j.message_id <= ?2 AND COALESCE(a.hide_attachment, 0) = 0 \
     ORDER BY j.message_id, a.ROWID";
/// What Messages names the stored preview of a link, whether or not it marked it hidden.
const LINK_PREVIEW: &str = ".pluginPayloadAttachment";

/// Where one file is and how large Messages says it is, by the `guid` of its `attachment` row, and only
/// as a file of the message and the conversation it was reported in: the same file asked for under any
/// other message or conversation is not found.
const ONE_FILE: &str = "SELECT a.filename, a.total_bytes FROM attachment a \
     JOIN message_attachment_join j ON j.attachment_id = a.ROWID \
     JOIN message m ON m.ROWID = j.message_id \
     JOIN chat_message_join cj ON cj.message_id = m.ROWID \
     JOIN chat c ON c.ROWID = cj.chat_id \
     WHERE a.guid = ?1 AND m.guid = ?2 AND c.guid = ?3 LIMIT 1";
/// What `attachment.filename` starts with when Messages writes it against the home folder, as it does.
const KEPT_UNDER: &str = "~/Library/Messages/";
/// The folder, beside the database, that Messages keeps received files in. Nothing outside it is opened.
const ATTACHMENTS: &str = "Attachments";
/// The longest of Messages' ids looked up. Its own are a short prefix and a UUID.
const MAX_GUID_CHARS: usize = 256;
/// What is between the three ids in the id of a file: see [`file_id`].
const ID_BREAK: char = '|';
const NOT_AN_ID: &str = "not a Messages file id";

const NO_SUCH_FILE: &str = "Messages has no such file";
const NOT_ON_THIS_MAC: &str = "the file is not on this Mac; Messages may not have downloaded it yet";
const ELSEWHERE: &str = "the file is not where Messages keeps what it receives";
const UNREADABLE: &str = "could not read the file from Messages";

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
    /// The files sent with it, from [`files_between`].
    attachments: Vec<Attachment>,
}

impl Row {
    /// The message as the bridge takes it, or `None` for a row that is not somebody's text or file to the
    /// owner.
    fn inbound(self) -> Option<Inbound> {
        if self.from_me || self.associated != 0 || self.item != 0 || self.service.as_deref() != Some("iMessage") {
            return None;
        }
        let text = self.text.filter(|text| !text.is_empty()).or_else(|| attributed_text(self.body.as_deref()?)).unwrap_or_default();
        // An attachment is U+FFFC in the text, and what is left is its caption. A message with neither a
        // file nor anything said is not one.
        let text = text.replace('\u{fffc}', "").trim().to_owned();
        if text.is_empty() && self.attachments.is_empty() {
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
            attachments: self.attachments,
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

fn too_large(max_bytes: u64) -> ChannelError {
    ChannelError::Transient(format!("the Messages file is larger than {max_bytes} bytes"))
}

/// The id a file is reported and asked for by: Messages' ids for the file, for the message it came with
/// and for the conversation that message is in, in that order. The bridge hands it back as it was given.
///
/// The first two are read back up to the next break, so a file whose own id or whose message's has one
/// in it is given no id, and cannot be asked for. A conversation's id is the rest and may hold anything.
fn file_id(file: &str, message: &str, chat: &str) -> String {
    if file.contains(ID_BREAK) || message.contains(ID_BREAK) {
        return String::new();
    }
    format!("{file}{ID_BREAK}{message}{ID_BREAK}{chat}")
}

/// The three ids in an id [`file_id`] made, or `None` for anything else: a part missing, empty or longer
/// than Messages' ids are.
fn file_id_parts(id: &str) -> Option<[&str; 3]> {
    let mut parts = id.splitn(3, ID_BREAK);
    let parts = [parts.next()?, parts.next()?, parts.next()?];
    parts.iter().all(|part| !part.is_empty() && part.len() <= MAX_GUID_CHARS).then_some(parts)
}

/// The bytes of the file Messages calls `guid`, as a file of the message `message` in the conversation
/// `chat`, refusing one longer than `max_bytes`: by what the database says of it, by what the disk says
/// of it, and again as it is read.
///
/// `database` is Messages' own, and the folder it is in is Messages': a path written against the home
/// folder is read against that folder, and a file is opened only if, with every link followed, it is
/// inside the `Attachments` folder there. No error says where the file is.
fn file_bytes(database: &Path, [guid, message, chat]: [&str; 3], max_bytes: u64) -> Result<Vec<u8>, ChannelError> {
    let transient = |message: &str| ChannelError::Transient(message.to_owned());
    let (filename, declared) = {
        let connection = open(database)?;
        let mut statement = match connection.prepare(ONE_FILE) {
            Ok(statement) => statement,
            // No attachment table that this can read: the file cannot be found.
            Err(error) if error.sqlite_error_code() == Some(rusqlite::ffi::ErrorCode::Unknown) => return Err(transient(NO_SUCH_FILE)),
            Err(error) => return Err(failed(error)),
        };
        let found = statement.query_row([guid, message, chat], |row| Ok((row.get::<_, Option<String>>(0)?, row.get::<_, Option<i64>>(1)?)));
        match found {
            Ok(found) => found,
            Err(rusqlite::Error::QueryReturnedNoRows) => return Err(transient(NO_SUCH_FILE)),
            Err(error) => return Err(failed(error)),
        }
    };
    if declared.and_then(|bytes| u64::try_from(bytes).ok()).is_some_and(|bytes| bytes > max_bytes) {
        return Err(too_large(max_bytes));
    }
    // No path: Messages knows of the file and has not fetched it (it is still in iCloud).
    let filename = filename.filter(|filename| !filename.is_empty()).ok_or_else(|| transient(NOT_ON_THIS_MAC))?;
    let messages = database.parent().ok_or_else(|| transient(ELSEWHERE))?;
    let path = match filename.strip_prefix(KEPT_UNDER) {
        Some(rest) => messages.join(rest),
        None => PathBuf::from(filename),
    };
    if !path.is_absolute() {
        return Err(transient(ELSEWHERE));
    }
    // With `..` and every link resolved, so a path that only looks as if it were inside is seen for what it is.
    let root = messages.join(ATTACHMENTS).canonicalize().map_err(unread)?;
    let path = path.canonicalize().map_err(unread)?;
    if !path.starts_with(&root) {
        return Err(transient(ELSEWHERE));
    }
    read_capped(open_plain(&path, max_bytes)?, max_bytes)
}

/// No error says where the file is, or what the system said of it.
fn unread(error: std::io::Error) -> ChannelError {
    ChannelError::Transient(if error.kind() == std::io::ErrorKind::NotFound { NOT_ON_THIS_MAC } else { UNREADABLE }.to_owned())
}

/// Open the plain file at `path`, which was just found to be inside Messages' folder, refusing one longer
/// than `max_bytes`.
///
/// The path is opened once, and what it is and how long it is are asked of the open file, never of the path
/// again: whatever replaces the file after the check is then either what is judged here or not opened. A link
/// put where the file was is not followed (`O_NOFOLLOW`), and a pipe put there does not hold the open until
/// somebody writes to it (`O_NONBLOCK`, which changes nothing for a plain file): neither is a plain file, so
/// both are refused. A folder above the file that is swapped for a link is still followed.
fn open_plain(path: &Path, max_bytes: u64) -> Result<std::fs::File, ChannelError> {
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = options.open(path).map_err(unread)?;
    let found = file.metadata().map_err(unread)?;
    if !found.is_file() {
        return Err(ChannelError::Transient(UNREADABLE.to_owned()));
    }
    if found.len() > max_bytes {
        return Err(too_large(max_bytes));
    }
    Ok(file)
}

/// The bytes of `file`, refusing one longer than `max_bytes`.
fn read_capped(file: std::fs::File, max_bytes: u64) -> Result<Vec<u8>, ChannelError> {
    use std::io::Read;
    // One byte more than is allowed, so a file that grew since it was measured is caught.
    let mut bytes = Vec::new();
    file.take(max_bytes.saturating_add(1)).read_to_end(&mut bytes).map_err(unread)?;
    if bytes.len() as u64 > max_bytes {
        return Err(too_large(max_bytes));
    }
    Ok(bytes)
}

fn rows_after(connection: &Connection, cursor: i64) -> Result<(Vec<Row>, i64), ChannelError> {
    let mut statement = connection.prepare(NEW_ROWS).map_err(failed)?;
    let mut rows = statement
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
                attachments: Vec::new(),
            })
        })
        .map_err(failed)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(failed)?;
    let next = rows.last().map_or(cursor, |row| row.rowid);
    if !rows.is_empty() {
        let mut files = files_between(connection, cursor, next)?;
        for row in &mut rows {
            row.attachments = files.remove(&row.rowid).unwrap_or_default();
            for file in &mut row.attachments {
                file.id = file_id(&file.id, &row.guid, &row.chat);
            }
        }
    }
    Ok((rows, next))
}

/// The files of the messages after row `after`, up to and including row `last`, by message row.
///
/// What is kept of a file is the name it was sent with, its type, its size and Messages' id for it (the
/// `guid` of its `attachment` row), which the caller makes the id it is asked for by ([`file_id`]). That
/// is how the file can be found later (`attachment.filename`, a path under
/// `~/Library/Messages/Attachments`); the path itself is not read here and is kept nowhere.
///
/// A database whose attachment tables are not the ones this reads (the statement cannot be prepared) is
/// read for its text alone: its files are not seen, as they were not before files were read at all.
fn files_between(connection: &Connection, after: i64, last: i64) -> Result<HashMap<i64, Vec<Attachment>>, ChannelError> {
    let mut statement = match connection.prepare(NEW_FILES) {
        Ok(statement) => statement,
        Err(error) if error.sqlite_error_code() == Some(rusqlite::ffi::ErrorCode::Unknown) => {
            tracing::debug!(channel = "imessage", "the attachment tables of Messages cannot be read; files are not seen");
            return Ok(HashMap::new());
        }
        Err(error) => return Err(failed(error)),
    };
    let listed = statement
        .query_map((after, last), |row| {
            let (message, guid): (i64, String) = (row.get(0)?, row.get(1)?);
            let name = row.get::<_, Option<String>>(2)?.filter(|name| !name.is_empty());
            let mime = row.get::<_, Option<String>>(3)?.filter(|mime| !mime.is_empty());
            let size = row.get::<_, Option<i64>>(4)?.and_then(|bytes| u64::try_from(bytes).ok()).filter(|bytes| *bytes > 0);
            let kind = mime.as_deref().map_or(AttachmentKind::File, AttachmentKind::from_mime);
            Ok((message, Attachment { kind, name, mime, size, id: guid }))
        })
        .map_err(failed)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(failed)?;
    let mut files: HashMap<i64, Vec<Attachment>> = HashMap::new();
    for (message, file) in listed {
        if !file.name.as_deref().is_some_and(|name| name.ends_with(LINK_PREVIEW)) {
            files.entry(message).or_default().push(file);
        }
    }
    Ok(files)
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

    /// The file as Messages keeps it on this Mac, found by the id `poll` gave it, which says the message
    /// and the conversation it came in: no other id finds it. Nothing is asked of Apple: a file Messages
    /// has not downloaded is not fetched for it.
    fn fetch<'a>(&'a self, _token: &'a str, attachment: &'a Attachment, max_bytes: u64) -> BoxFut<'a, Vec<u8>> {
        Box::pin(async move {
            if attachment.size.is_some_and(|size| size > max_bytes) {
                return Err(too_large(max_bytes));
            }
            let id = attachment.id.clone();
            if file_id_parts(&id).is_none() {
                return Err(ChannelError::Transient(NOT_AN_ID.into()));
            }
            let database = self.database.clone();
            let read = move || file_bytes(&database, file_id_parts(&id).ok_or_else(|| ChannelError::Transient(NOT_AN_ID.into()))?, max_bytes);
            tokio::task::spawn_blocking(read)
                .await
                .map_err(|_| ChannelError::Transient("reading Messages stopped".into()))?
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
        CREATE TABLE attachment (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, guid TEXT UNIQUE NOT NULL, filename TEXT,
            uti TEXT, mime_type TEXT, transfer_name TEXT, total_bytes INTEGER DEFAULT 0, hide_attachment INTEGER
            DEFAULT 0);
        CREATE TABLE message_attachment_join (message_id INTEGER, attachment_id INTEGER, UNIQUE(message_id, attachment_id));
        INSERT INTO handle (id, service) VALUES ('+15550100', 'iMessage'), ('ada@example.com', 'iMessage');
        INSERT INTO chat (guid, style) VALUES ('iMessage;-;+15550100', 45), ('iMessage;+;chat99', 43);
    ";
    const DIRECT: i64 = 1;
    const GROUP: i64 = 2;
    const DIRECT_CHAT: &str = "iMessage;-;+15550100";
    const GROUP_CHAT: &str = "iMessage;+;chat99";
    /// 2024-01-01T00:00:00Z, as Messages stores it and as the bridge wants it.
    const DATE_NS: i64 = 725_760_000_000_000_000;
    const DATE_MS: i64 = 1_704_067_200_000;

    struct Rig {
        dir: tempfile::TempDir,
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
        Rig { adapter: IMessage::at(path, PathBuf::from("/usr/bin/osascript")), database, said, dir }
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

        /// A file on the newest message, kept by Messages at a path that does not exist: nothing may open it.
        fn attach(&self, guid: &str, name: &str, mime: Option<&str>, bytes: i64, hidden: bool) {
            let message: i64 = self.database.query_row("SELECT MAX(ROWID) FROM message", [], |row| row.get(0)).unwrap();
            let path = format!("~/Library/Messages/Attachments/ab/11/{guid}/{name}");
            self.database
                .execute(
                    "INSERT INTO attachment (guid, filename, mime_type, transfer_name, total_bytes, hide_attachment) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    (guid, path, mime, name, bytes, hidden),
                )
                .unwrap();
            self.database.execute("INSERT INTO message_attachment_join VALUES (?1, ?2)", (message, self.database.last_insert_rowid())).unwrap();
        }

        /// The folder that stands for `~/Library/Messages`: the one the database is in.
        fn messages(&self) -> &Path {
            self.dir.path()
        }

        /// Put `bytes` where [`Rig::attach`] says the file `guid` is.
        fn store(&self, guid: &str, name: &str, bytes: &[u8]) {
            let folder = self.messages().join("Attachments/ab/11").join(guid);
            std::fs::create_dir_all(&folder).unwrap();
            std::fs::write(folder.join(name), bytes).unwrap();
        }

        /// An `attachment` row for `guid` that says the file is at `filename`, on the newest message (one is
        /// made when there is none).
        fn kept_at(&self, guid: &str, filename: Option<&str>, bytes: i64) {
            if self.database.query_row("SELECT COUNT(*) FROM message", [], |row| row.get::<_, i64>(0)).unwrap() == 0 {
                self.row("holder", DIRECT, "text = '\u{fffc}'");
            }
            let message: i64 = self.database.query_row("SELECT MAX(ROWID) FROM message", [], |row| row.get(0)).unwrap();
            self.database.execute("INSERT INTO attachment (guid, filename, total_bytes) VALUES (?1, ?2, ?3)", (guid, filename, bytes)).unwrap();
            self.database.execute("INSERT INTO message_attachment_join VALUES (?1, ?2)", (message, self.database.last_insert_rowid())).unwrap();
        }

        /// The id `poll` gives the file `guid`: with the message and the conversation it is in, or, for a file
        /// that is in none, with ones that exist.
        fn id_of(&self, guid: &str) -> String {
            let found = self.database.query_row(
                "SELECT m.guid, c.guid FROM attachment a JOIN message_attachment_join j ON j.attachment_id = a.ROWID \
                 JOIN message m ON m.ROWID = j.message_id JOIN chat_message_join cj ON cj.message_id = m.ROWID \
                 JOIN chat c ON c.ROWID = cj.chat_id WHERE a.guid = ?1",
                [guid],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            );
            let (message, chat) = found.unwrap_or_else(|_| ("holder".into(), DIRECT_CHAT.into()));
            format!("{guid}|{message}|{chat}")
        }

        async fn fetch(&self, guid: &str, max_bytes: u64) -> Result<Vec<u8>, ChannelError> {
            let file = Attachment { id: self.id_of(guid), ..Default::default() };
            self.adapter.fetch("", &file, max_bytes).await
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

    /// Neither can be done dependably through Messages: see the notes at the top of the file.
    #[test]
    fn it_edits_nothing_and_sends_no_files() {
        let adapter = IMessage::new();
        assert!(!adapter.edits() && !adapter.sends_files());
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
    async fn a_file_is_one_message_with_its_attachments_and_its_caption() {
        let rig = rig();
        // A photo with a caption: the text holds U+FFFC where the photo is.
        rig.row("captioned", DIRECT, "text = '\u{fffc}what is this?'");
        rig.attach("at_0_AAAA", "IMG_0001.HEIC", Some("image/heic"), 2048, false);
        // Two files and nothing said.
        rig.row("bare", DIRECT, "text = '\u{fffc}\u{fffc}'");
        rig.attach("at_0_BBBB", "memo.m4a", Some("audio/x-m4a"), 512, false);
        rig.attach("at_1_BBBB", "notes", None, 0, false);
        // A file with no text column at all, in a group, and one this Mac sent.
        rig.row("grouped", GROUP, "text = NULL, handle_id = 2");
        rig.attach("at_0_CCCC", "clip.mov", Some("video/quicktime"), 9000, false);
        rig.row("mine", DIRECT, "text = '\u{fffc}', is_from_me = 1");
        rig.attach("at_0_DDDD", "sent.png", Some("image/png"), 1, false);

        let batch = rig.poll(Some("0")).await;
        assert_eq!(batch.cursor.as_deref(), Some("4"));
        let file = |kind, name: &str, mime: Option<&str>, size, id: &str| Attachment {
            kind,
            name: Some(name.into()),
            mime: mime.map(str::to_owned),
            size,
            id: id.into(),
        };
        let seen: Vec<_> = batch.messages.iter().map(|m| (m.message_id.as_str(), m.text.as_str(), m.private, m.attachments.clone())).collect();
        assert_eq!(
            seen,
            [
                ("captioned", "what is this?", true, vec![file(AttachmentKind::Image, "IMG_0001.HEIC", Some("image/heic"), Some(2048), "at_0_AAAA|captioned|iMessage;-;+15550100")]),
                (
                    "bare",
                    "",
                    true,
                    vec![
                        file(AttachmentKind::Audio, "memo.m4a", Some("audio/x-m4a"), Some(512), "at_0_BBBB|bare|iMessage;-;+15550100"),
                        file(AttachmentKind::File, "notes", None, None, "at_1_BBBB|bare|iMessage;-;+15550100"),
                    ]
                ),
                ("grouped", "", false, vec![file(AttachmentKind::Video, "clip.mov", Some("video/quicktime"), Some(9000), "at_0_CCCC|grouped|iMessage;+;chat99")]),
            ]
        );
        // Where Messages keeps the file on this Mac is kept nowhere: only its id is.
        assert!(!format!("{:?}", batch.messages).contains("Library"));
    }

    const TOO_LARGE: &str = "the Messages file is larger than 1024 bytes";

    fn refused(message: &str) -> Result<Vec<u8>, ChannelError> {
        Err(ChannelError::Transient(message.into()))
    }

    #[tokio::test]
    async fn fetch_reads_the_file_messages_keeps_for_the_id() {
        let rig = rig();
        rig.row("photo", DIRECT, "text = '\u{fffc}'");
        rig.attach("at_0_AAAA", "IMG_0001.HEIC", Some("image/heic"), 5, false);
        rig.store("at_0_AAAA", "IMG_0001.HEIC", b"hello");
        // As `poll` hands it over, size and all.
        let batch = rig.poll(Some("0")).await;
        assert_eq!(rig.adapter.fetch("", &batch.messages[0].attachments[0], 5).await.unwrap(), b"hello");
        // A path Messages wrote in full, not against the home folder.
        rig.store("at_0_BBBB", "memo.m4a", b"voice");
        let whole = rig.messages().join("Attachments/ab/11/at_0_BBBB/memo.m4a");
        rig.kept_at("at_0_BBBB", whole.to_str(), 5);
        assert_eq!(rig.fetch("at_0_BBBB", 1024).await.unwrap(), b"voice");
        // An empty file is a file.
        rig.store("at_0_CCCC", "empty", b"");
        rig.kept_at("at_0_CCCC", Some("~/Library/Messages/Attachments/ab/11/at_0_CCCC/empty"), 0);
        assert_eq!(rig.fetch("at_0_CCCC", 1024).await.unwrap(), b"");
    }

    #[tokio::test]
    async fn a_file_larger_than_the_cap_is_refused_however_it_is_found_out() {
        let rig = rig();
        rig.row("big", DIRECT, "text = '\u{fffc}'");
        // The message said so: the database is not read, which here does not even have the row.
        let said = Attachment { size: Some(1025), id: "at_0_NONE".into(), ..Default::default() };
        assert_eq!(rig.adapter.fetch("", &said, 1024).await, refused(TOO_LARGE));
        // The database says so: the file, which is small, is not opened.
        rig.attach("at_0_AAAA", "a.bin", None, 1025, false);
        rig.store("at_0_AAAA", "a.bin", b"small");
        assert_eq!(rig.fetch("at_0_AAAA", 1024).await, refused(TOO_LARGE));
        // The database says less than the truth, or nothing: the disk says so.
        for (guid, declared) in [("at_0_BBBB", 5), ("at_0_CCCC", 0), ("at_0_DDDD", -1)] {
            rig.attach(guid, "b.bin", None, declared, false);
            rig.store(guid, "b.bin", &[0; 1025]);
            assert_eq!(rig.fetch(guid, 1024).await, refused(TOO_LARGE), "{guid}");
            // Exactly the cap is allowed.
            assert_eq!(rig.fetch(guid, 1025).await.unwrap().len(), 1025);
        }
    }

    #[tokio::test]
    async fn a_file_messages_does_not_have_is_a_clear_error() {
        let rig = rig();
        rig.row("photo", DIRECT, "text = '\u{fffc}'");
        // Not an id, and an id Messages does not know.
        assert_eq!(rig.fetch("", 1024).await, refused("not a Messages file id"));
        assert_eq!(rig.fetch(&"a".repeat(MAX_GUID_CHARS + 1), 1024).await, refused("not a Messages file id"));
        assert_eq!(rig.fetch("at_0_NONE", 1024).await, refused(NO_SUCH_FILE));
        assert_eq!(rig.fetch("' OR 1=1 --", 1024).await, refused(NO_SUCH_FILE));
        // Known, and not downloaded: no path, an empty one, or a path with nothing at it.
        rig.kept_at("at_0_AAAA", None, 2048);
        rig.kept_at("at_0_BBBB", Some(""), 2048);
        rig.attach("at_0_CCCC", "IMG_0001.HEIC", Some("image/heic"), 2048, false);
        for guid in ["at_0_AAAA", "at_0_BBBB", "at_0_CCCC"] {
            assert_eq!(rig.fetch(guid, 4096).await, refused(NOT_ON_THIS_MAC), "{guid}");
        }
        // A folder is not a file.
        rig.store("at_0_DDDD", "inside", b"x");
        rig.kept_at("at_0_DDDD", Some("~/Library/Messages/Attachments/ab/11/at_0_DDDD"), 1);
        assert_eq!(rig.fetch("at_0_DDDD", 1024).await, refused(UNREADABLE));
        // A database with no attachment table, and no database.
        rig.database.execute_batch("DROP TABLE message_attachment_join; DROP TABLE attachment;").unwrap();
        assert_eq!(rig.fetch("at_0_CCCC", 4096).await, refused(NO_SUCH_FILE));
        let nowhere = IMessage::at(rig.messages().join("missing/chat.db"), PathBuf::from("/usr/bin/osascript"));
        let file = Attachment { id: format!("at_0_CCCC|photo|{DIRECT_CHAT}"), ..Default::default() };
        assert_eq!(nowhere.fetch("", &file, 1024).await, Err(ChannelError::Unauthorized));
    }

    #[tokio::test]
    async fn only_a_file_inside_messages_attachments_is_opened() {
        let rig = rig();
        rig.store("at_0_AAAA", "in.txt", b"inside");
        // Files that are there to be read, beside the folder and outside it.
        std::fs::write(rig.messages().join("secret.txt"), b"outside").unwrap();
        std::fs::create_dir_all(rig.messages().join("Attachments-old")).unwrap();
        std::fs::write(rig.messages().join("Attachments-old/x"), b"outside").unwrap();
        let outside = rig.messages().join("secret.txt");
        let dotted = rig.messages().join("Attachments/../secret.txt");
        let paths = [
            "~/Library/Messages/secret.txt",
            "~/Library/Messages/chat.db",
            "~/Library/Messages/Attachments/../secret.txt",
            "~/Library/Messages/Attachments/ab/11/at_0_AAAA/../../../../secret.txt",
            "~/Library/Messages/Attachments-old/x",
            "/etc/hosts",
            "Attachments/ab/11/at_0_AAAA/in.txt",
            "secret.txt",
            "~other/Library/Messages/Attachments/ab/11/at_0_AAAA/in.txt",
            "~/secret.txt",
            outside.to_str().unwrap(),
            dotted.to_str().unwrap(),
        ];
        for (n, path) in paths.iter().enumerate() {
            let guid = format!("at_{n}_OUT");
            rig.kept_at(&guid, Some(path), 7);
            assert_eq!(rig.fetch(&guid, 1024).await, refused(ELSEWHERE), "{path}");
        }
        // A link inside the folder to a file outside it is followed before it is judged.
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&outside, rig.messages().join("Attachments/ab/11/at_0_AAAA/link.txt")).unwrap();
            rig.kept_at("at_0_LINK", Some("~/Library/Messages/Attachments/ab/11/at_0_AAAA/link.txt"), 7);
            assert_eq!(rig.fetch("at_0_LINK", 1024).await, refused(ELSEWHERE));
            // And one that stays inside is read.
            let inside = rig.messages().join("Attachments/ab/11/at_0_AAAA/in.txt");
            std::os::unix::fs::symlink(inside, rig.messages().join("Attachments/ab/11/at_0_AAAA/same.txt")).unwrap();
            rig.kept_at("at_0_SAME", Some("~/Library/Messages/Attachments/ab/11/at_0_AAAA/same.txt"), 6);
            assert_eq!(rig.fetch("at_0_SAME", 1024).await.unwrap(), b"inside");
        }
        // The folder itself is inside, and is not a file.
        rig.kept_at("at_0_ROOT", Some("~/Library/Messages/Attachments"), 7);
        assert_eq!(rig.fetch("at_0_ROOT", 1024).await, refused(UNREADABLE));
        // `..` that comes back inside is inside.
        rig.kept_at("at_0_BACK", Some("~/Library/Messages/Attachments/ab/../ab/11/at_0_AAAA/in.txt"), 6);
        assert_eq!(rig.fetch("at_0_BACK", 1024).await.unwrap(), b"inside");
    }

    /// A file is asked for by the id `poll` gave it, which says the message and the conversation it came in.
    /// Messages' own id for the file is not enough, and neither is that id under another message or chat.
    #[tokio::test]
    async fn a_file_is_fetched_only_as_part_of_the_message_and_chat_it_came_in() {
        let rig = rig();
        rig.row("photo", DIRECT, "text = '\u{fffc}'");
        rig.attach("at_0_AAAA", "IMG_0001.HEIC", Some("image/heic"), 5, false);
        rig.store("at_0_AAAA", "IMG_0001.HEIC", b"hello");
        rig.text("later", "and another thing");
        rig.row("elsewhere", GROUP, "text = 'in a group', handle_id = 2");
        let batch = rig.poll(Some("0")).await;
        let reported = batch.messages[0].attachments[0].clone();
        assert_eq!(reported.id, format!("at_0_AAAA|photo|{DIRECT_CHAT}"));
        assert_eq!(rig.adapter.fetch("", &reported, 1024).await.unwrap(), b"hello");
        let adapter = &rig.adapter;
        let asked_as = |id: String| {
            let file = Attachment { id, ..reported.clone() };
            async move { adapter.fetch("", &file, 1024).await }
        };
        // The same file under another conversation, another message of the same conversation, and a message
        // of another conversation: none of them is where it came in.
        for id in [
            reported.id.replace(DIRECT_CHAT, GROUP_CHAT),
            reported.id.replace("|photo|", "|later|"),
            reported.id.replace("|photo|", "|elsewhere|").replace(DIRECT_CHAT, GROUP_CHAT),
            format!("at_0_AAAA|photo|{DIRECT_CHAT}x"),
            "at_0_AAAA|photo|%".to_owned(),
        ] {
            assert_ne!(id, reported.id);
            assert_eq!(asked_as(id.clone()).await, refused(NO_SUCH_FILE), "{id}");
        }
        // Not an id `poll` gives: Messages' id alone, a part missing or empty, and a part too long.
        let long = "a".repeat(MAX_GUID_CHARS + 1);
        for id in [
            "at_0_AAAA".to_owned(),
            "at_0_AAAA|photo".to_owned(),
            "at_0_AAAA|photo|".to_owned(),
            format!("|photo|{DIRECT_CHAT}"),
            format!("at_0_AAAA||{DIRECT_CHAT}"),
            format!("{long}|photo|{DIRECT_CHAT}"),
            format!("at_0_AAAA|{long}|{DIRECT_CHAT}"),
            format!("at_0_AAAA|photo|{long}"),
        ] {
            assert_eq!(asked_as(id.clone()).await, refused("not a Messages file id"), "{id}");
        }
    }

    /// An id is three of Messages' ids with `|` between. One of the first two with a `|` of its own would be
    /// read back as other ids, so its file is given no id and cannot be asked for.
    #[tokio::test]
    async fn a_file_whose_ids_could_be_read_as_other_ids_is_given_none() {
        let rig = rig();
        rig.row("pho|to", DIRECT, "text = '\u{fffc}'");
        rig.attach("at_0_AAAA", "a.png", Some("image/png"), 1, false);
        rig.row("photo", DIRECT, "text = '\u{fffc}'");
        rig.attach("at_0|BBBB", "b.png", Some("image/png"), 1, false);
        let batch = rig.poll(Some("0")).await;
        let ids: Vec<_> = batch.messages.iter().map(|message| message.attachments[0].id.as_str()).collect();
        assert_eq!(ids, ["", ""]);
        assert_eq!(rig.adapter.fetch("", &batch.messages[0].attachments[0], 1024).await, refused("not a Messages file id"));
    }

    /// What is opened is the path that was checked and nothing a link at its end points to: a file swapped
    /// for a link after the check is refused, not followed.
    #[cfg(unix)]
    #[test]
    fn a_link_where_the_file_was_checked_is_not_followed() {
        let rig = rig();
        rig.store("at_0_AAAA", "in.txt", b"inside");
        let folder = rig.messages().join("Attachments/ab/11/at_0_AAAA");
        std::fs::write(rig.messages().join("secret.txt"), b"outside").unwrap();
        for (name, target) in [("out.txt", rig.messages().join("secret.txt")), ("same.txt", folder.join("in.txt")), ("gone.txt", folder.join("nothing"))] {
            std::os::unix::fs::symlink(target, folder.join(name)).unwrap();
            assert_eq!(open_plain(&folder.join(name), 1024).map(drop), Err(ChannelError::Transient(UNREADABLE.into())), "{name}");
        }
        assert_eq!(read_capped(open_plain(&folder.join("in.txt"), 1024).unwrap(), 1024).unwrap(), b"inside");
    }

    /// A pipe with nobody writing to it would hold an ordinary open for ever.
    #[cfg(unix)]
    #[test]
    fn a_pipe_where_the_file_was_checked_is_refused_without_waiting() {
        let rig = rig();
        rig.store("at_0_AAAA", "in.txt", b"inside");
        let pipe = rig.messages().join("Attachments/ab/11/at_0_AAAA/pipe");
        let c_path = std::ffi::CString::new(pipe.to_str().unwrap()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(c_path.as_ptr(), 0o600) }, 0);
        let (done, opened) = std::sync::mpsc::channel();
        // On its own thread, which is left behind if the open never returns.
        std::thread::spawn(move || done.send(open_plain(&pipe, 1024).map(drop)));
        let opened = opened.recv_timeout(Duration::from_secs(5)).expect("opening a pipe must not wait for a writer");
        assert_eq!(opened, Err(ChannelError::Transient(UNREADABLE.into())));
    }

    #[test]
    fn a_file_that_grows_after_it_was_measured_is_cut_off_and_refused() {
        use std::io::Write;
        let rig = rig();
        rig.store("at_0_AAAA", "log.txt", b"12345");
        let path = rig.messages().join("Attachments/ab/11/at_0_AAAA/log.txt");
        // Measured at five bytes, under the cap of eight; then it grows.
        let file = open_plain(&path, 8).unwrap();
        std::fs::OpenOptions::new().append(true).open(&path).unwrap().write_all(&[b'x'; 4096]).unwrap();
        assert_eq!(read_capped(file, 8), Err(ChannelError::Transient("the Messages file is larger than 8 bytes".into())));
        // One that is over the cap when it is opened is refused there, and exactly the cap is read.
        assert_eq!(open_plain(&path, 4100).map(drop), Err(ChannelError::Transient("the Messages file is larger than 4100 bytes".into())));
        assert_eq!(read_capped(open_plain(&path, 4101).unwrap(), 4101).unwrap().len(), 4101);
    }

    #[tokio::test]
    async fn no_fetch_error_says_where_a_file_is() {
        let rig = rig();
        rig.store("at_0_AAAA", "big.bin", &[0; 2048]);
        rig.kept_at("at_0_AAAA", Some("~/Library/Messages/Attachments/ab/11/at_0_AAAA/big.bin"), 0);
        rig.kept_at("at_0_BBBB", Some("~/Library/Messages/Attachments/ab/11/at_0_BBBB/gone.bin"), 0);
        rig.kept_at("at_0_CCCC", Some("/etc/hosts"), 0);
        rig.kept_at("at_0_DDDD", Some("~/Library/Messages/Attachments/ab"), 0);
        let here = rig.messages().to_str().unwrap().to_owned();
        for guid in ["at_0_AAAA", "at_0_BBBB", "at_0_CCCC", "at_0_DDDD", "at_0_NONE"] {
            let error = rig.fetch(guid, 1024).await.unwrap_err();
            for text in [error.to_string(), format!("{error:?}")] {
                for place in [here.as_str(), "Library", "Attachments", "/etc", ".bin", "ab/11", guid] {
                    assert!(!text.contains(place), "{place} in {text}");
                }
            }
        }
    }

    #[tokio::test]
    async fn a_link_preview_is_not_a_file() {
        let rig = rig();
        rig.text("link", "https://example.com/page");
        rig.attach("at_0_EEEE", "5F3A.pluginPayloadAttachment", None, 4096, true);
        rig.text("link2", "https://example.com/other");
        // One that an older Messages did not mark as hidden.
        rig.attach("at_0_FFFF", "9C1B.pluginPayloadAttachment", None, 4096, false);
        let batch = rig.poll(Some("0")).await;
        let seen: Vec<_> = batch.messages.iter().map(|m| (m.text.as_str(), m.attachments.len())).collect();
        assert_eq!(seen, [("https://example.com/page", 0), ("https://example.com/other", 0)]);
    }

    #[tokio::test]
    async fn a_database_without_the_attachment_tables_is_read_for_its_text() {
        let rig = rig();
        rig.database.execute_batch("DROP TABLE message_attachment_join; DROP TABLE attachment;").unwrap();
        rig.text("m1", "hello");
        let batch = rig.poll(Some("0")).await;
        assert_eq!(batch.messages.iter().map(|m| (m.text.as_str(), m.attachments.len())).collect::<Vec<_>>(), [("hello", 0)]);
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
