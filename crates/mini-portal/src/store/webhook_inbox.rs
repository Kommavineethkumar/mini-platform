//! Storage rows for webhook inboxes and the deliveries waiting in them (`service::webhook_inbox`). The SQLite
//! implementation lives in `sqlite/webhook_inbox.rs`; `Tx` has this trait as a supertrait.

use mini_contract::MiniResult;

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

pub trait WebhookInboxTx {
    fn webhook_inbox_insert(&mut self, inbox: &WebhookInbox) -> MiniResult<()>;
    fn webhook_inbox(&mut self, id: &str) -> MiniResult<Option<WebhookInbox>>;
    fn webhook_inbox_by_key(&mut self, key_hash: &str) -> MiniResult<Option<WebhookInbox>>;
    /// One account's inboxes, oldest first.
    fn webhook_inboxes_of(&mut self, user_id: &str) -> MiniResult<Vec<WebhookInbox>>;
    /// Removes the inbox and every delivery in it; `false` when there was none.
    fn webhook_inbox_delete(&mut self, id: &str) -> MiniResult<bool>;
    /// `(deliveries, bytes)` waiting in an inbox that were received after `after`.
    fn webhook_inbox_usage(&mut self, inbox_id: &str, after: i64) -> MiniResult<(u64, u64)>;
    /// Stores a delivery under the inbox's next sequence number and returns it; `None` when the inbox is gone.
    fn webhook_delivery_push(&mut self, inbox_id: &str, received_at: i64, headers: &str, body: &[u8]) -> MiniResult<Option<i64>>;
    /// The oldest `limit` deliveries received after `after`, in sequence order.
    fn webhook_inbox_deliveries(&mut self, inbox_id: &str, after: i64, limit: usize) -> MiniResult<Vec<WebhookDelivery>>;
    /// Records that a drain returned the deliveries up to and including `seq`. The mark only ever goes up.
    fn webhook_inbox_mark_read(&mut self, inbox_id: &str, seq: i64) -> MiniResult<()>;
    /// Removes the deliveries up to and including `up_to` and remembers it; returns how many went.
    fn webhook_deliveries_ack(&mut self, inbox_id: &str, up_to: i64) -> MiniResult<u64>;
    /// Whether any inbox holds a delivery received at or before `cutoff`.
    fn webhook_delivery_expired(&mut self, cutoff: i64) -> MiniResult<bool>;
    /// Removes up to `limit` deliveries received at or before `cutoff`, of one inbox or of all.
    fn webhook_deliveries_expire(&mut self, inbox_id: Option<&str>, cutoff: i64, limit: usize) -> MiniResult<u64>;
}
