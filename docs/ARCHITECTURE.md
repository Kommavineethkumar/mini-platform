# Mini platform architecture

Mini is a small native core plus installable **mini apps**. The core (the *shell* and the *host*) owns identity, context switching, layout, permissions, data stores and the package manager. Everything else — Browser, Agent, Terminal, Editor, Voice, Portal, Notes and any app a person vibe-codes — is a package that is installed, configured, run, disabled or uninstalled through the same path, from a catalog served by a portal or from a local file.

The design that this implements is the canvas "Mini — final design" (66 boards). Board ids (S1, A3, PA6 …) are referenced throughout.

## One binary, several roles

Everything ships as one Rust binary, `mini`, with the shell UI and first-party packages embedded.

| Command | Role | What runs |
| --- | --- | --- |
| `mini [--profile DIR] [--dev]` | desktop | Host (in-process) + native window (WRY/Tao) showing the shell; native child webviews for browser tabs |
| `mini serve [--port N] [--profile DIR] [--dev]` | headless host | Host only, on `127.0.0.1` (default port 7410); open the shell in any browser. `--dev` enables `GET /api/v1/dev/shell-token` and `POST /api/v1/dev/link` |
| `mini portal [--data DIR] [--listen ADDR] [--public-url URL] [--seed-demo]` | portal server | Multi-org Portal server (on-prem or hosted), SQLite, blob store on disk; default `127.0.0.1:7420`, data in `<profile>/portal`. `--seed-demo` creates the Acme org, publishes the bundled packages and prints the demo accounts `admin`, `priya`, `sara`, `rahul`, `lena`, `vinny` `@acme.test` once |
| `mini mcp [--name NAME]` | MCP bridge | stdio Model Context Protocol server that connects external agents to a running host |
| `mini call <action> [json] [--as-agent NAME] [--no-wait]` | CLI client | Invokes a typed action on the running host |
| `mini app install <file.minipkg> [--scope user\|workspace\|project] [--yes]` | CLI client | Installs a package through the host; shows the permission review and asks y/N (`--yes` accepts) |
| `mini --version` | | |

`mini app new`, `dev`, `pack` and `publish` are **not implemented**. Use `node tools/create-app.mjs` (scaffold), `node tools/pack-apps.mjs` (pack), `POST /api/v1/packages/publish` or Library › Publish (publish) and `POST /api/v1/dev/link` on a `--dev` host (hot reload). Regression scripts: `python3 tools/e2e-demo.py [mini]` (real binary: portal + host + apps + agents + MCP over HTTP) and `node tools/shell-shots.mjs [mini]` (screenshots of the real shell with a seeded portal; fails on console errors).

Resource budget (targets): binary ≤ 25 MB (25 MiB = 26,214,400 bytes of the stripped release `target/release/mini`, as `tools/binary-budget.mjs` checks; 26,011,392 bytes on 2026-12-05, macOS arm64, see the root Cargo.toml `[profile.release]` notes), host idle RSS ≤ 40 MB (excluding webviews), idle CPU ≈ 0. Prefer small crates; no Node runtime in production; no Electron.

## Components

```
crates/
  mini-contract   Shared types: manifest, actions, capabilities, scopes, actors, grants, requests, events, errors. No I/O.
  mini-store      Local SQLite store (host): schema, migrations, repositories.
  mini-caps       Capability providers: storage.kv, host.fs, host.pty, host.process, net.fetch, vault, model, notify.
  mini-host       Local host service: HTTP API + WebSocket events, package manager, catalog, dispatch, grants,
                  requests (approvals), activity, layout, auth tokens, static serving of shell and app assets.
  mini-runtime    Headless JS worker runtime (QuickJS via rquickjs) for app actions (worker.js).
  mini-mcp        MCP server (stdio + streamable HTTP) for external agents.
  mini-portal     Portal server: users, orgs, workspaces, projects, roles, invites, packages, listings,
                  approvals, templates, policies, devices, audit.
  mini-desktop    WRY/Tao window, native webviews for the host.webview capability, menus (macOS, Linux).
  mini            The binary: argument parsing and role selection (desktop, serve, portal, mcp, call, app install).
ui/
  kit             Design tokens + Preact components shared by shell and first-party apps (from the canvas).
  shell           The core interface (Preact + Vite), embedded into the binary.
sdk/
  js              @mini/sdk — app-side bridge, typed host client, view helpers, worker typings.
  types           TypeScript mirror of mini-contract.
apps/
  <name>/         One folder per first-party app: manifest.json, ui/ (Vite), optional worker.js, icon.svg.
tools/            pack-apps.mjs, create-app.mjs, e2e-demo.py, shell-shots.mjs, e2e/ (per-app browser tests), dev-host/.
```

## Process and data model

* **Host** runs in the desktop process (or `mini serve`). It listens on `127.0.0.1:<port>` (default 7410, next free port if taken) and writes `<profile>/runtime.json` with `{port, pid, shellToken, cliToken}` (file mode 0600) so the CLI and `mini mcp` can find it.
* **Profile dir**: `$MINI_HOME` or `~/Library/Application Support/Mini` (macOS) / `~/.local/share/mini` (Linux). Contains `mini.db` (SQLite, WAL), `packages/<app_id>/<version>/` (unpacked), `blobs/`, `vault.key` handling (see vault), `logs/`.
* **Portal** keeps its own `portal.db` and `blobs/` under its data dir. A host connects to zero or more portals (accounts).

## Context: portal → organization → workspace → project

* The sidebar's context switcher (S1, PM4) lists **Local** workspaces (personal, never leave the Mac) and, per connected portal account, its organizations → workspaces → projects.
* The **active context** is `{account?, org?, workspace, project?}`. Apps visible in a context = personal installs (scope `user`) ∪ apps installed for the active workspace ∪ org-required apps (templates) ∪ apps for the active project.
* Catalog visibility inherits downward: a project sees public + org + workspace + project listings; a workspace sees public + org + workspace; etc.

## Apps

* A package (`.minipkg`, zip) has `manifest.json`, `ui/` (static web bundle), optional `worker.js`, `icon.svg`, `README.md`.
* **UI** runs in a sandboxed iframe in the shell (`sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads"`, no same-origin). It talks to the shell through `postMessage` and to the host through HTTP with its own **app token** (CORS allowed for the opaque origin). See CONTRACT.md § Bridge.
* **Worker** (`worker.js`) runs headless in the host (QuickJS) to implement actions, so agents, the CLI and external agents can call app actions without any window.
* **Actions** are typed, versioned (`notes.create.v1`) and carry a side-effect class. People, the built-in agent, external agents and the CLI all call the same actions through one dispatcher, which checks grants and raises **requests** when needed (A3).
* **Capabilities** are host services an app may use only after it declares them in its manifest and they are granted (install review L2, runtime requests A3).

## Security model

* Every call carries an **actor**: `user`, `app:<id>`, `agent:<run>` (built-in agent acting for a user), `external:<agent_id>` (MCP/CLI agent), `system`.
* Dispatch order: authenticate token → resolve actor → check the action/capability is declared → check grants and rules (local rules, then org policy when in an org context) → allow, deny, or create a request and wait (with expiry).
* Secrets never reach apps or models: the vault fills credentials into native webviews or injects provider keys inside `model.*` calls.
* App iframes have no same-origin access; app tokens only reach the host API with that app's identity.
* Every allow/deny/request decision and every action invocation by an agent is written to the activity log (A5); org-context events are also sent to the portal audit (PA9).

## Portal

* `mini portal` runs the portal server (SQLite now, schema kept portable to Postgres). First registered user becomes the portal operator.
* Publishing: a developer uploads a `.minipkg` (catalog and install-review `publisher` is the publisher's display-name string) and requests a scope (`user` (private), `project`, `workspace`, `org`, `public`). Approval routing: project → project manager, or workspace/org admin; workspace → workspace admin or org admin; org → org admin/owner; public → portal operator. Approved listings become visible in the catalog of that scope and below.
* **Templates**: an org (or workspace) template lists apps to install by default (required or suggested) when someone joins the org/workspace or a workspace is created. The demo org template requires Agent (and Team board) and suggests Notes, Terminal, Editor and Browser.
* Admin features (PA1–PA11) are served by the Portal **app**, which calls the portal API through the host proxy (capability `portal.api`).

## Desktop

* `mini-desktop` opens a Tao window with a WRY webview on the shell URL (shell token injected by an initialization script, never in the URL).
* `host.webview`: the Browser app asks for native webviews; the shell reports the app iframe's rectangle; the desktop places child WKWebViews (macOS) / WebKitGTK views (Linux) over it and forwards navigation events. In `mini serve` (any browser), the SDK falls back to an iframe.

## External agents

* `mini mcp` (stdio) and the host's `/mcp` endpoint (streamable HTTP, mounted by the `mini` binary) expose every invocable action as an MCP tool plus four core tools (`mini_list_apps`, `mini_list_actions`, `mini_recent_activity`, `mini_wait_request`). A new external agent must be approved once in the shell (a request of kind `agent_connect`); it then gets an agent token and acts as `external:<id>` under the same rules. Views are opened with `POST /api/v1/views/open`, which also accepts `appId: "core"` for Mini's own pages (`settings`, `library`, `requests`, `activity`, `onboarding`, `map`, `vault`).

## Channels

The owner talks to Mini's agent from a chat app. Telegram and Discord are the platforms built; nothing has been run against the real Telegram API or the real Agent app yet. Discord (`discord.rs`) is a bot for direct messages: inbound is the Gateway WebSocket, held by a task the adapter owns, with `poll` taking from its buffer; what is sent while Mini is not running is lost once Discord drops the gateway session (minutes); nothing has been run against the real Discord API either. Routes, JSON shapes, limits and chat copy: `docs/HOST_API.md` § Channels. Design: `docs/superpowers/specs/2026-12-10-channels-design.md` (the code differs from it in places; HOST_API.md describes the code). Decisions: `docs/DECISIONS.md` D52 to D59.

* **A host module, not an app**: `crates/mini-host/src/channels/`. `mod.rs` is the engine (`Channels` in `HostState`: configure, forget, pair, connect, remove, send; `spawn` starts the tasks). `adapter.rs` is the `ChannelAdapter` trait and the message types. `telegram.rs` is the one adapter; `shipped()` in `mod.rs` lists the adapters Mini ships. `bridge.rs` is the poll loop, the inbound rules (`route`) and the per-chat workers. `pairing.rs` is the one-time codes, `state.rs` the saved state, `secret.rs` the credential (a bot token, or several fields packed into one text), `text.rs` reply chunking and the cleaning of names other people chose, `routes.rs` the HTTP API.
* **Adapter trait** (`adapter.rs`, where each method is documented): `id()`, `name()`, `max_text()` (in UTF-16 units); what the platform says about itself, each with a default: `credentials()` (the secrets the owner saves, as `CredentialField { key, label, help }`; default one field `token` labelled "Bot token"; empty when it needs none), `unavailable()` (`None`, or a short reason such as "Needs macOS": the channel is listed, stays off and cannot be turned on), `setup_help()` (plain text for Settings, one step per line), `account_label()` (what it calls a sender's id; default "`<name>` ID"); four calls that take the credential as one `token: &str`: `identify` (the bot's handle), `poll(cursor)` → `Batch { messages, cursor }`, `send(chat_id, text)`, `typing(chat_id)`; and `session_ended()`. `token` is the field's value for one field, a JSON object of key to value for several (read one with `adapter::credential(token, "key")`), and `""` for none. Errors are `ChannelError::Unauthorized` (stop and show an error), `RateLimited { retry_after }` (honoured up to 5 minutes) and `Transient` (back off and retry); none may carry a credential. An `Inbound` may carry `sent_at_ms`, the platform's own time for the message.
* **Poll contract.** The bridge only ever calls `poll`; there is no webhook path into the host. A platform that pushes (a gateway WebSocket, Socket Mode, a relay) keeps its connection inside the adapter and has `poll` hand over what arrived since the last call. `poll` must return within 30 seconds with `Batch::default()` when nothing arrived (every return is the tick that drops lapsed pending accounts); the bridge drops a poll that has not returned after 60 seconds and treats it as an empty batch. `poll` must be safe to drop at any `.await`: the bridge drops it when the channel is switched off, reconfigured or forgotten, when the host stops, and at the 60 second limit, so a message leaves the adapter's buffer only in the step that returns it. Polls of one channel never overlap; `send` and `typing` run concurrently with them. Returning a message twice is harmless (the bridge drops the last 512 ids it has seen); never returning it is not. `session_ended()` is called once when the session that `identify` began is over (switched off, credential replaced or forgotten, refused by the platform, host stopping, or the poll task dropped), after its last `poll`; it is not async and must not block. That is where a held connection is closed; the next `identify` starts from nothing.
* **Inbound flow**, in order: (1) `spawn` runs one poll loop per adapter, idle until the channel is on and has a token; it calls `identify`, then `poll` repeatedly. (2) `accept` drops pending accounts older than 9 minutes, drops message ids already in the de-dup window and saves the new ids **before** acting, then moves the cursor after, so a crash re-delivers and the window drops the repeats. (3) `route` ignores anything that is not a private chat, and anything the platform says was sent more than 10 minutes before it arrived (the backlog of a channel that was off); a sender who is not connected can only redeem a live pairing code (becoming pending) or be refused; a connected sender's `/new`, `/stop`, `/help`, YES/NO and over-long text are answered without the agent; anything else is queued (5 per chat). (4) One worker per chat takes the queue in order, checks the sender is still connected, and calls `agent.ask.v1` through the dispatcher as `Actor::User` with `via: "channel"` and input `mode: "ask"`, sending `typing` every 4 s as a separate task that is never waited for. (5) The sender is checked once more, then the answer is chunked and sent, and the chat's `conversationId` is saved.
* **Trust rule: a chat is a remote, never a key.** A connected account runs the agent as the owner, so the allowlist in `route` (checked again in `answer` before and after the run) is the only barrier between a stranger and the agent. Connecting takes a code minted in Mini and then Connect pressed in Mini within 9 minutes; the chat alone cannot connect itself. The sender's name and handle are theirs to choose, so Settings shows the platform's numeric id on every account and the bot tells the sender the same id to compare. Every route is refused to a relay session and to a surface token, so a remote session cannot connect an account that would outlive it, and `channels.` settings are neither listed nor writable through the settings API. A run started from chat is asked for in `ask` mode, so it asks before any action with a side effect even when the owner's agent mode is `full`. From chat a request can be allowed once at low risk or denied, nothing more (`DECIDE_SURFACES` and `check_surface` in `dispatch.rs`), and only when the `agent.ask.v1` call itself came back pending; that offer is the account's it was made to and ends with its request or with the next message that is not YES or NO. Requests raised inside a run are decided in Mini. `/stop` cannot cancel a run, and disconnecting an account mid-run drops the reply without cancelling the run.
* **State**: the credential is in the OS keystore, one entry per channel however many fields it has (nothing for a platform with none), with only the keystore account name in setting `channels.<id>.credential`. Setting `channels.<id>.state` holds `enabled`, cursor, accounts, conversations and the de-dup window. Pairing codes, lockouts, refusal throttling, queued messages, a pending YES/NO offer and app send limits are in memory and reset on restart. A credential different from the saved one in any field clears the accounts, conversations, cursor and de-dup window: another bot is another trust relationship. Every change sends `channels.changed {id}`.
* **Apps** get two capabilities and no more: `channels.read` (which channels are connected, no identities and not the bot's handle) and `channels.send` (a message to the owner's connected accounts, `From the app <name>:` at the top of every chat message it makes, 10 per minute). Apps do not receive inbound chat messages. SDK: `mini.channels`.
* **iMessage** (`imessage.rs`, DECISIONS D60) has no bot and no API. It reads the Mac's own Messages database (`~/Library/Messages/chat.db`, opened read-only, once a second while a poll waits) and sends by handing the text to Messages through `/usr/bin/osascript` as an argument, never as script. Requirements: macOS; Full Disk Access for Mini (without it the channel is listed as unavailable and says where to grant it); the Automation permission for Messages, which macOS asks for on the first send (a refusal stops the channel). The channel is the owner's own Apple ID, so `silent_to_strangers()` is true and the bridge keeps **the quiet rule**: a sender who is not connected is answered only when the message is a live pairing code, and otherwise hears nothing (no "private" notice, nothing to a wrong code, a lockout or a full account list); a group hears nothing. Delivered: iMessage text from one person to the owner, including text held only in `attributedBody`. Not delivered: SMS and RCS, group chats, reactions, attachments, what the owner sends from their own devices, anything older than the first time the channel was turned on, and the typing indicator. Never run against real Messages.
* **WhatsApp** (`whatsapp.rs`) is the one platform that needs the portal. The Cloud API delivers inbound messages only by webhook to a public HTTPS address, which a desktop does not have, so the adapter keeps a webhook inbox on the portal this Mini is signed in to: Meta posts there, the portal stores each delivery untouched, and `poll` drains them. The portal holds none of WhatsApp's secrets; the host checks every delivery's `x-hub-signature-256` against the app secret and drops what fails. A delivery is acknowledged only once its number comes back as a poll's cursor, which the bridge hands over after saving it, so nothing is lost if the host stops in between. The adapter is built with `channels::host::Host` (host.rs): the signed-in accounts, `portal::call`, and a keystore entry for the inbox's address and verify token, which the owner sees as `webhook` on the `Channel` and gives to Meta. The trait gained two defaulted methods for this, `webhook()` and `forget()` (delete the inbox when the channel is forgotten). Credentials are the access token, the phone number ID and the app secret. Text only; replies only within 24 hours of the person's last message (WhatsApp's rule). Not run against the real API or a deployed portal.
* **Adding a platform** is one new file and two lines; the engine, the routes and the Settings page are not edited.
  1. **The file**: `crates/mini-host/src/channels/<id>.rs` with a `pub struct` that implements `ChannelAdapter` and has a `new()`. Copy `telegram.rs`: build errors without the request URL, redact the credential from anything the platform said, return the next cursor from `poll`, set `private: false` for group chats. Override `credentials()`, `unavailable()`, `setup_help()`, `account_label()` and `session_ended()` only where the default is wrong for the platform.
  2. **The two lines**, both in `channels/mod.rs`, each in the place already marked with the platform's name (`// discord`, `// imessage`, `// slack`, `// whatsapp`; the marks have a line between them so that two people adding platforms do not edit the same lines): `pub mod <id>;` among the `mod` lines at the top, and `Arc::new(<id>::<Name>::new()),` in `shipped()`. The order in `shipped()` is the order in Settings.
  3. **Credentials.** One field: nothing to do, `token` is its value. Several: return them from `credentials()` and read each with `adapter::credential(token, "appToken")`, which gives `Option<Zeroizing<String>>` (`None` if the text is not that shape; answer `ChannelError::Unauthorized`). None: return `&[]` from `credentials()`; `token` is `""` and the owner turns the channel on with nothing saved; answer `Unauthorized` from `identify` when the computer has not allowed what the platform needs.
  4. **Messages.** Build each as `Inbound { message_id, chat_id, private, sender: Sender { id, ..Default::default() }, text, ..Default::default() }` so a field added later does not break the file. `message_id` must be unique within the channel (it is the de-dup key), `chat_id` is what `send` is later given, `private` must be `true` only for a one-to-one chat (the default `false` is refused as a group), and `sender.id` is the stable id the owner compares in Settings, named by `account_label()`.
  5. **Tests**, in the same file. Against the platform: stand a local server up on `127.0.0.1:0` and point the adapter at it through a `with_base`-style constructor, as `telegram.rs` does with its test `Fake` (`reply` to script an answer, `serve()` to start the server and get the adapter, `body` to read what was called); assert that no error text holds a credential. Against the engine, nothing new is needed: the `Fake` adapters and rigs in `bridge.rs` (`rig()`, `rig_of(adapter, runner)`, `pair`, `accept`, `message`, `batch`, `until`) and `routes.rs` (`rig()`, `rig_with(&[Like::TwoTokens, Like::Nowhere])`) already cover a platform with one field, several, none, and one that cannot run here; `HostBuilder::channel_adapters` (test builds only) puts any adapter into a whole host.
