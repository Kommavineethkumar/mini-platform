# Channels: talk to Mini's agents from a messaging app

Date: 2026-12-10. Status: approved by the owner ("proceed with all the phases";
"evolve this as a platform capability in Mini"). Roadmap item H27, design AGT-76.

After this design was built, a security review changed several of its trust rules
(relay sessions refused, chat-started runs in `ask` mode, pending accounts and
YES/NO offers that expire, a new bot token clearing the accounts, and more). Those
are recorded in `docs/DECISIONS.md` D58 and described as built in
`docs/HOST_API.md` § Channels; where this document differs, they are right.

## Intent

A person should be able to give Mini's agent a task from a chat app they already
use, and get the answer back there, without the desktop window in front of them.
Photon's Spectrum SDK is the model: one inbound stream of (conversation, message)
pairs, one `send`, and a small adapter per platform. Mini gets the same shape as a
host engine, and exposes it to apps as a capability so it is a platform feature and
not a one-off Telegram integration.

## Goals

- One adapter trait. Telegram is the first adapter; adding another platform means
  one new file plus one registry line.
- Pair by one-time code; only connected accounts can give tasks ("Only me").
- A chat message runs the agent in a conversation that persists per chat, and the
  final answer comes back in the chat, split to the platform's length limit.
- A chat is a remote, never a key: it can allow once, deny or answer, and nothing
  lasting. Anything the main window must show in full says "Open Mini to approve".
- Apps can declare `channels.send` to message the owner's connected chats, and
  `channels.read` to see which channels are connected.
- Settings page to add a bot token, pair, and disconnect.

## Non-goals (this build)

- iMessage. The roadmap marks it blocked (BL4). Photon's route (read `chat.db`,
  send through AppleScript) needs Full Disk Access and is macOS-only; it fits the
  adapter trait and can follow as a second adapter.
- Slack, Discord, WhatsApp adapters.
- Webhook transports. They need a public URL; long-poll does not.
- Streaming partial text into the chat. The agent returns final text only.
- Delivering inbound chat messages to third-party apps. Chat content is private
  and untrusted; apps get send and status only until a design for that exists.
- Attachments, reactions, groups. Group chats are refused.

## Anti-goals

- A chat that can grant a lasting yes, or approve a send, payment or delete.
- A bot token in settings, logs, events, or any HTTP response.
- An unpaired sender's text reaching the agent, even quoted.
- A platform SDK crate. Headroom under the 25 MiB binary budget is about 198 KiB.

## Constraints (verified on `main` at 50b59c4cd unless noted)

- `reqwest` (rustls) and `tokio` are already dependencies of `mini-host`. No new
  crates. `openssl` and `native-tls` are banned by `deny.toml`.
- The agent loop is the `dev.mini.agent` app; Rust reaches it through
  `dispatch::invoke_via`. `agent.ask.v1` takes `prompt` and optional
  `conversationId`, returns final `text`, `runId`, `conversationId`, `status`.
  Worker timeout is 600 s. A second ask into a running conversation fails
  `conflict` / `chat_busy`.
- `dispatch::DECIDE_SURFACES` lists the surfaces that may decide a request; each
  may allow once, deny or answer only. `dashboard` may allow once only at low risk.
- Secrets follow `relay/credentials.rs`: OS keystore entry, a non-secret reference
  in settings, protection level Standard or better.
- Subsystems are `mini-host` modules with `router(state)` and
  `spawn(state, stop_rx)`, wired in `crates/mini-host/src/lib.rs`.
- Any change to dispatch or token handling needs a refusal test in
  `crates/mini-host/tests/security.rs`.

## Approaches considered

1. **Host module `crates/mini-host/src/channels/` (chosen).** Long-poll needs a
   long-lived task, the keystore, `dispatch` and the event bus, all inside
   `mini-host`. Every comparable subsystem (relay, remote, botwork, schedule) is a
   host module. Deviates from `PARITY_PLAN.md`, which names `apps/channels/`;
   recorded in `docs/DECISIONS.md`.
2. **App `apps/channels/`.** App workers start fresh per call and cannot hold a
   long poll; it would need a helper process for the same result.
3. **Webhooks through the portal or relay.** Needs a public URL and a server in
   the path.

## Design

### Module layout (`crates/mini-host/src/channels/`)

| File | Responsibility |
|---|---|
| `mod.rs` | `Channels` state, adapter registry, `router`, `spawn`, status snapshot |
| `adapter.rs` | `ChannelAdapter` trait and the shared message types |
| `text.rs` | Reply chunking and inbound text limits; pure |
| `state.rs` | Persisted state: accounts, conversation map, cursor, de-dup window |
| `pairing.rs` | One-time codes: mint, expire, redeem; pure plus a clock |
| `secret.rs` | Bot token in the OS keystore, reference in settings |
| `telegram.rs` | Bot API over `reqwest`: `getMe`, `getUpdates`, `sendMessage`, `sendChatAction` |
| `bridge.rs` | Inbound message to agent run to reply; per-chat queue; approvals |
| `routes.rs` | HTTP routes |

### Adapter trait

```rust
pub struct Inbound {
    pub message_id: String,     // platform id, unique per channel; the de-dup key
    pub chat_id: String,        // where to reply
    pub private: bool,          // false for groups; groups are refused
    pub sender: Sender,         // { id, handle: Option<String>, name: Option<String> }
    pub text: String,
}
pub struct Batch { pub messages: Vec<Inbound>, pub cursor: Option<String> }
pub struct Identity { pub handle: String }   // the bot's own name, for Settings

#[async_trait-free: use boxed futures or `impl Future` as the crate already does]
pub trait ChannelAdapter: Send + Sync {
    fn id(&self) -> &'static str;                 // "telegram"
    fn max_text(&self) -> usize;                  // 4096 for Telegram
    async fn identify(&self, token: &str) -> Result<Identity, ChannelError>;
    async fn poll(&self, token: &str, cursor: Option<&str>) -> Result<Batch, ChannelError>;
    async fn send(&self, token: &str, chat_id: &str, text: &str) -> Result<(), ChannelError>;
    async fn typing(&self, token: &str, chat_id: &str) -> Result<(), ChannelError>;
}
```

`ChannelError` distinguishes `Unauthorized` (bad token: stop and show an error),
`RateLimited { retry_after }`, and `Transient` (back off and retry). The adapter
takes a base URL at construction so tests point it at a local server.

### Inbound flow

1. The poll loop calls `poll` with the saved cursor. The cursor is saved after the
   batch is accepted, so a crash re-delivers; the de-dup window (last 512 message
   ids per channel) drops repeats.
2. Group message: ignored. Text over 100,000 characters: refused with a reply.
3. Sender not connected:
   - text is a live pairing code: the account becomes `pending`, the code is
     spent, the chat is told "Open Mini to finish connecting", and
     `channels.changed` is emitted;
   - otherwise one polite refusal, at most once per sender per hour, and nothing
     else happens.
4. Sender connected: `/new` starts a fresh conversation; `/stop` cancels the
   running one (`agent.run.cancel.v1`); a pending-approval reply is handled (see
   Approvals); anything else is queued for that chat.
5. One worker per chat drains its queue in order, so `chat_busy` cannot happen
   from two messages in the same chat. For each message: send `typing`, invoke
   `agent.ask.v1` as `Actor::User` with `via = "channel"`, `triggerSource =
   "channel:telegram"`, and the stored `conversationId`; store the returned
   `conversationId`; send the reply in chunks. Errors become a short plain reply.
   A queue holds at most 5 messages; beyond that the sender is told to wait.

`Actor::User` is deliberate: a connected account is the owner. That makes the
allowlist the only barrier, so step 3 is tested as a refusal case.

### Pairing ("Only me")

- Settings mints a code: 8 characters from an unambiguous alphabet, shown as
  `MINI-XXXX-XXXX`, valid 9 minutes, single use, one live code per channel. Only
  its hash is kept. Five wrong codes from one sender in an hour locks that sender
  out for the hour.
- Sending the code puts the account in `pending`. It becomes `connected` only when
  the person presses Connect in Mini. So the code proves the sender has the
  owner's screen, and the Connect press proves the owner saw which account.
- Accounts are per channel, at most 5.

### Approvals

- `"channel"` joins `DECIDE_SURFACES` with the same rule as `dashboard`: allow
  once only at low risk; deny always; answer for questions; never a lasting yes.
- When a run started from a chat returns `Pending`, or raises a request that can
  be tied to that run with certainty, the chat gets the summary and either
  "Reply YES to allow once or NO to deny" (low risk) or "Open Mini to approve".
- If a request cannot be tied to the run with certainty, the chat is not offered
  a decision. No guessing by timing.

### Secrets

Token in the OS keystore under a profile-scoped `channels-` prefix; settings hold
only the reference under `channels.<id>.credential`. Same create, publish, retire
order as the relay credential. Never returned by any route; `GET` reports
`hasToken`.

### HTTP API (under `/api/v1`)

| Route | Who | Body / result |
|---|---|---|
| `GET /channels` | shell; apps with `channels.read` | `{ channels: [Channel] }`; apps do not see `pairing` |
| `PUT /channels/{id}` | shell | `{ token?: string, enabled?: boolean }` → `Channel` |
| `DELETE /channels/{id}` | shell | removes token, accounts, conversations |
| `POST /channels/{id}/pair` | shell | → `{ code, expiresAt }` |
| `POST /channels/{id}/accounts/{accountId}/connect` | shell | pending → connected |
| `DELETE /channels/{id}/accounts/{accountId}` | shell | disconnect or decline |
| `POST /channels/send` | shell; apps with `channels.send` | `{ text, channel?: string }` → `{ sent: number }` |

```ts
type Channel = {
  id: string;                                  // "telegram"
  name: string;                                // "Telegram"
  state: "off" | "connecting" | "on" | "error";
  error?: string;
  hasToken: boolean;
  enabled: boolean;
  bot?: { handle: string };
  accounts: { id: string; handle?: string; name?: string;
              state: "pending" | "connected"; since: string }[];
  pairing?: { expiresAt: string };             // the code is returned once, by POST /pair
};
```

`POST /channels/send` reaches connected accounts only, text at most 4,000
characters, at most 10 per app per minute. Event `channels.changed` carries no
message content.

### Platform surface

- Capabilities `channels.read` and `channels.send` in `mini-contract`, with twins
  in `sdk/types` and the manifest schema.
- `mini.channels.list()` and `mini.channels.send(text, { channel? })` in `sdk/js`.

### Settings

A "Channels" page in the shell next to Relay: paste token, turn on, show the bot's
handle and state, "Pair an account" (shows the code and its expiry), pending
accounts with Connect / Don't connect, connected accounts with Disconnect.

## Testing

- Pure units: chunking, pairing codes, de-dup, state round-trip.
- Telegram adapter against a local HTTP stub: happy path, 401, 429, cursor.
- Bridge with a fake adapter: unpaired sender never reaches dispatch; pairing
  flow; queue order; reply chunking.
- `tests/security.rs`: `via = "channel"` cannot give a lasting yes; cannot allow
  above low risk; an app without `channels.send` is refused; the token never
  appears in `GET /channels`.
- UI: page tests in the same style as the relay page.

## Left to the builder

- The persistence call for `state.rs` (settings key or store table), matching what
  neighbouring modules do.
- Whether a pending approval can be tied to a channel run with certainty; if not,
  ship without chat decisions and say so in the docs.
- Exact wording of chat replies, kept short and plain.
