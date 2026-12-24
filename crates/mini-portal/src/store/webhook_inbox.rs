//! Storage rows for webhook inboxes and the deliveries waiting in them (`service::webhook_inbox`). The SQLite
//! implementation lives in `sqlite/webhook_inbox.rs`; `Tx` has this trait as a supertrait.


/// A public address one account receives a third party's webhooks at. Neither the address nor the owner's verify
/// token is kept: only their SHA-256, so reading the database opens no inbox.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WebhookInbox {
    pub id: String,
    pub user_id: String,
    pub key_hash: String,
    pub verify_hash: String,
    pub label: String,
    pub created_at: i64,
    /// The sequence number of the newest delivery ever stored (0 before the first). Never goes down.
    pub last_seq: i64,
    /// The highest sequence number a drain has returned to the owner (0 before the first). Never goes down, and an
    /// acknowledgement cannot pass it: `acked_seq <= read_seq <= last_seq`.
    pub read_seq: i64,
    /// The highest sequence number the owner acknowledged.
    pub acked_seq: i64,
    pub last_received_at: Option<i64>,
}

/// One request as it arrived: the bytes of its body untouched, and the few headers the owner's host needs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WebhookDelivery {
    pub seq: i64,
    pub received_at: i64,
    /// A JSON object of lower-case header names to values.
    pub headers: String,
    pub body: Vec<u8>,
}
