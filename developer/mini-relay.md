# Mini Relay

Mini Relay is a host service with a launchable shell page and a shared panel in
**Settings → Devices and remote access → Use Mini remotely**. Open it from the command palette or Settings. Removing
the standalone page does not remove the service or its Settings controls.

## Start and pair

1. Keep **Temporary address (easiest)** (a quick tunnel) for a temporary `trycloudflare.com`
   URL. No Cloudflare account is needed. A first run discovers a bundled/existing `cloudflared`, or
   downloads a pinned official binary, checks SHA-256, and installs it privately
   under the Mini profile. No package manager or system service is installed.
2. Optionally, under **More options**, enable **Use Cloudflare DNS in Mini**. Choose a DNS protocol and
   save. **Test connection** probes that saved Cloudflare DNS protocol even if
   the use toggle is off; it does not activate the tunnel.
3. Press **Turn on remote access**. A URL alone does not indicate connectivity: On means
   cloudflared has registered an edge connection.
4. Under **Connect another device**, choose the access level and select **Create
   pairing link**. On the other device, scan the QR code or open the full link
   from **Copy pairing link**. With a Quick tunnel it looks like
   `https://<tunnel>.trycloudflare.com/#pair=<code>`. A named tunnel uses your
   configured hostname. Either link signs in one browser and expires after five
   minutes. Creating a new link invalidates the previous code.
5. A paired browser loads the full Mini shell and assets from the public origin.
   Its session expires after twelve hours. Stop revokes paired credentials and
   kills/reaps the owned connector. Each paired device has its own **Revoke**
   button. Revocation invalidates its browser cookie, bearer, derived app tokens,
   asset grants and live events, terminal and service WebSockets without
   disturbing other devices.
   Changing connection settings while active restarts the connector and revokes
   sessions; auto-start and keep-awake preference changes preserve them.

### Connect through mini-relay.web.app

1. On the host computer, open **Use Mini remotely** in Settings, press
   **Turn on remote access**, and wait for **On**. Enable **Persistent link** and select
   **Copy persistent link**.
2. On the other device, open and bookmark that entire link, including
   `/#/k/<key>`. It finds this computer even when a Quick tunnel changes
   address. If you already opened the [Mini Relay homepage](https://mini-relay.web.app/),
   paste the persistent link under **Add a computer** and select **Add**.
3. On the host, select **Create pairing link**, then **Copy pairing link**.
   Send it to the other device. On that device’s bookmarked page, paste the
   whole tunnel link into **Pairing code** and select **Connect** (or
   **Reconnect** in a remembered browser). After pairing, select **Open full Mini** or **Open
   Remote Control**. Treat both links as private.

For code-free return visits on a trusted browser, enable **Let this device
reconnect without a new code** before creating the pairing link. Pair through
the bookmark, then select **Remember this device on Mini Relay** on the
connected screen. Next time, open the bookmark and select **Reconnect**.

The **Address** shown on the host is the current tunnel address. It opens
Mini for an active session or shows a pairing prompt to a new browser.

Mini generates the QR code locally. The pairing code travels in the URL
fragment, which the browser removes before exchanging it. **Copy mini:// link**
and **Copy JSON bundle** are for compatible native clients. For a browser,
choose **Copy pairing link**.

### Named tunnels

For a **named tunnel**, enter the public hostname (without a scheme/path) and its
Cloudflare token. In the Cloudflare dashboard, point that hostname's service to
the gateway displayed in Mini, normally `http://127.0.0.1:17411`. Do not point it
at Mini's main local port. The token does not grant permission to change remote
ingress automatically. Its value is saved in Mini's platform credential store, scoped to the canonical
profile path, and restored on restart. On macOS this uses Security.framework
and the login Keychain without putting secrets on a command line. Status
reports only whether a token is configured. Omitted token fields preserve it;
an explicit empty token clears it. Tests share Mini's in-memory keystore, and
weak plaintext key-file backends cannot persist relay tokens.
`originPort` is configurable through the local API if the default is occupied.
Named connectors on macOS run under its built-in process network sandbox, which
allows only the dedicated loopback gateway and external port 7844. Dashboard
ingress overrides therefore cannot expose the main Mini port. Named mode fails
closed on other platforms until an equivalent sandbox is implemented.

Quick tunnels support HTTP and WebSockets but Cloudflare does **not** support
SSE on them. Use a named tunnel for SSE or a fixed public hostname. Mini's gateway
serves the same Axum router as the local host, without buffering or rewriting
API bodies or WebSocket frames. Cloudflare limits and account policies still
apply. See [Quick Tunnel limitations](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/#limitations).

The shell and JavaScript SDK reuse `wss://<relay>/_relay/rpc` for small JSON API
calls once its connection is ready. Each operation runs through the same gateway,
authentication and capability checks as HTTP. Initial calls, unsupported URL or
fetch options, streams, files, and long model/process operations use HTTP.
Unavailable sockets fall back to HTTP before sending; a write already sent over
WSS is never automatically replayed after a disconnect or deadline. Browser tabs
and Focus follow app-scoped storage invalidations, with slow reconciliation for
missed events and older hosts. See [transport and verification details](mini-relay-efficiency.md).

## Daily operation and reconnects

The shell top bar shows **Relay** while starting, running or in error, with the
paired session count; click it to open Mini Relay. **Turn on remote access when
Mini starts** starts the configured relay once the local host is listening. An explicit Stop keeps it
stopped until the next host launch or manual Start.

**Keep this computer awake while remote access is on** holds off idle sleep while
starting, running or reconnecting: `caffeinate -i -w <pid>` on macOS, and the
desktop portal plus logind's idle inhibitor on Linux. Disabling it, stopping the
relay, connector failure or Mini exit releases it. It does not change power
preferences, keep the screen on, or prevent explicit sleep or lid closure. On a
Linux system with neither a desktop portal nor logind, Relay says it could not
keep the computer awake. Windows builds reject this option.

Cloudflared reconnects preserve valid paired sessions while its tunnel remains
alive. A named connector restarted at the same configured origin can preserve
sessions too. An explicit Stop, connection configuration/token change, or new
Quick Tunnel hostname ends the session. A complete Mini host restart also ends
the session. Reconnect with a remembered device or create a fresh pairing link.

## DNS and traffic scope

DNS and tunnel transports are independent:

| Control | Implemented transport |
|---|---|
| DNS UDP | DNS wire format to `1.1.1.1` / `1.0.0.1` on port 53; truncated responses retry TCP |
| DNS TCP | Length-prefixed DNS on TCP 53 |
| DNS over HTTPS | Verified TLS and HTTP/2 on 443 |
| DNS HTTP/3 | Native QUIC and HTTP/3 on UDP 443 using Hickory/h3/quinn |
| DNS Auto | HTTP/3 → HTTP/2 → UDP → TCP, across configured resolver addresses |
| Tunnel QUIC | cloudflared's encrypted UDP transport on 7844; this is not HTTP/3 DoH |
| Tunnel HTTP/2 | cloudflared's encrypted TCP transport on 7844 |
| Tunnel Auto | cloudflared's QUIC with HTTP/2 fallback |

The native DNS engine accepts literal IPv4 and IPv6 resolver socket addresses;
the product defaults to Cloudflare's IPv4 pair. Enable **Use Cloudflare IPv6
resolvers** for `2606:4700:4700::1111` / `2606:4700:4700::1001`. Explicit encrypted modes never
downgrade. Auto can fall back to plaintext DNS. Query IDs, questions, response
types, CNAME chains and bounded packet sizes are checked; results report actual
protocols and failed attempts. TLS checks the Cloudflare resolver hostname while
dialing literal IPs, so encrypted DNS has no system-DNS bootstrap dependency.

When enabled, Mini resolves tunnel edge hosts and passes explicit IP addresses
to cloudflared. Quick-tunnel provisioning also uses a fixed-destination HTTPS
client with those scoped DNS results. Cloudflared's ancillary management,
feature and diagnostic lookups, and first-time binary download, may still use
system DNS. This feature does not intercept every outbound request from every
Mini app. It does not implement an authenticated WARP, WireGuard or MASQUE
traffic overlay, or an IP-block bypass.
No OS DNS, network service, route, TUN device, proxy environment, or WARP setting
is changed. The installed WARP application's help/version/status were inspected
passively; it is not invoked by this implementation.

The installed WARP was connected during network validation. Passing probes
therefore do not establish reachability on a network with WARP disabled or with
Cloudflare IP ranges blocked. See [connector investigation](../crates/mini-host/src/relay/TUNNEL.md)
for source references and the distinction between connector discovery and
cloudflared's unrelated `--dns-resolver-addrs` virtual-DNS option.

## WARP endpoint diagnostic and routing boundary

**Test WARP endpoint** uses native Mini sockets for a bounded HTTPS HEAD and
QUIC/h3 handshake against `162.159.197.3:443`, with certificate validation for
`engage.cloudflareclient.com`. This is Cloudflare's documented outside-tunnel
connectivity-check address, not a registered consumer's assigned tunnel peer.
No system DNS lookup, proxy discovery, redirects, registration, installed WARP
credentials, CONNECT-IP request or forwarded traffic is involved. The default
per-transport deadline is three seconds, with four simultaneous diagnostic calls
maximum. The result always says `authenticatedTunnel:false` and
`cloudflaredRouted:false`. An HTTP 403 establishes HTTPS transport reachability,
not WARP authorization; a failed QUIC handshake is reported as a failure.
[Cloudflare endpoint documentation](https://developers.cloudflare.com/cloudflare-one/team-and-resources/devices/cloudflare-one-client/deployment/firewall/#connectivity-checks).

Stock cloudflared uses direct TCP/UDP edge sockets on 7844. Its edge dialers do
not use HTTP/SOCKS proxy environment variables. WARP's MASQUE service on 443 is
a different protocol; changing the destination port does not route a connector
through WARP. A native WireGuard or MASQUE implementation would also need a
registered identity, tunnel authorization/peer configuration, packet forwarding,
a user-space IP stack, and integration with both connector socket paths.
[TCP edge dialer](https://github.com/cloudflare/cloudflared/blob/2026.10.0/edgediscovery/dial.go),
[QUIC edge dialer](https://github.com/cloudflare/cloudflared/blob/2026.10.0/connection/quic.go).

The installed arm64 cloudflared 2026.10.0 is ad-hoc signed without hardened
runtime. A narrow experiment successfully interposed one owned loopback
`connect` call. This disproves a blanket claim that signing or Go necessarily
prevents interposition here. It does **not** validate a reliable TCP/QUIC socket
router, reconnect behavior, IPv6, or compatibility with future hardened builds.
Mini does not inject a socket shim or expose a WARP traffic toggle. No clean,
supported production routing path was established within the required scope.
The native diagnostic is the implemented fallback. See the verification record
for measured results and protocol/source boundaries.

## Local management API

All paths are under `/api/v1/relay` and require Mini's local shell/CLI bearer.
They are blocked through the public gateway, including for paired users.

| Method/path | Contract |
|---|---|
| `GET /` | `{config,status,capabilities}`; no token values |
| `PUT /` | Flat `{mode,publicHostname,dnsEnabled,dnsProtocol,dnsIpv6?,tunnelProtocol,originPort?,autoStart?,preventSleep?,tunnelToken?}`. Omitted token preserves it; empty token clears it. Connection changes restart active tunnels; preference-only changes do not. |
| `POST /start` | Start idempotently; inspect status for connected readiness |
| `POST /stop` | Stop connector and revoke paired credentials |
| `POST /test` | `{ok,protocol,addresses,elapsedMs,systemDnsUntouched,error?,attempts}` |
| `POST /warp/test` | Native HTTPS/QUIC endpoint connectivity results; `authenticatedTunnel:false`, `cloudflaredRouted:false` |
| `POST /pair` | Optional `{scope:"full"\|"read-only"}` → `{token,url,expiresAt,scope}`; default full, expiry Unix milliseconds |
| `GET /sessions` | `{sessions:[{id,label,createdAt,lastSeenAt,expiresAt,scope}]}`; metadata only |
| `DELETE /sessions/:id` | `{revoked:true}`; unknown ID returns 404 |

## Android, iOS and programmatic clients

1. Receive a one-use pairing code from the local user. POST
   `{"token":"<pairing-code>","deviceName":"My phone"}` to
   `https://<relay>/_relay/session`. `deviceName` is optional, bounded and
   sanitized; without it Mini derives a coarse label from User-Agent. It is a
   display label, not trusted device identity.
2. Save the returned `{token,expiresAt,api,events}` in platform secure storage.
   The grant fixes the access scope; the exchange cannot upgrade it. Browser clients also receive a Secure, HttpOnly
   `__Host-mini-relay` cookie. HTTP responses containing credentials are no-store.
3. Call existing `/api/v1/*` endpoints using `Authorization: Bearer <token>`.
   For example, GET `/api/v1/status` and `/api/v1/actions`, then POST
   `/api/v1/actions/invoke` using the ordinary Mini action contract. Text/model
   requests continue through existing capability APIs and permission handling.
4. Connect to `wss://<relay>/api/v1/events`. Native clients can send the bearer
   header; browser WebSockets use the existing `?token=` convention. A `hello`
   event identifies the connection. Reconnect with backoff after disconnection;
   HTTP 401 means re-pair. Do not log tokens or WebSocket query strings.
5. Read-only pairing uses a conservative server-side allowlist of read routes
   and events. It denies actions, capability calls, terminal sockets and writes;
   apps whose reads use capability POSTs may show permission errors. Derived
   app tokens inherit the restriction even on the loopback API. For fine-grained
   capability grants use Mini's existing external-agent tokens, enrolled locally.
   Paired relay callers cannot preauthorize permanent agents or approve agent
   connection requests. `/mcp` remains available only if the host enabled it and
   the caller is authorized.

Public Host and browser Origin are validated. The public bootstrap returns only
the paired session credential, never the local shell token. Sandboxed app assets
use expiring package-scoped path grants, allowing their credential-free module
graphs to load without exposing an API credential. Sandboxed app tokens inherit
the issuing session's expiry and revocation and retain their original capability
restrictions. Events, terminal and service sockets check token validity while
connected.
Bulk revocation invalidates the session generation before database cleanup, so
a failed credential deletion cannot revive an old session or its descendants.
The app sandbox CSP is adjusted to the public origin so scripts, styles, API
calls and WebSockets can load remotely.

## Terminal workflows

Run these against the active local profile (append `--profile DIR` to select
another profile; `MINI_HOME` is also supported):

```sh
mini relay status
mini relay start
mini relay pair --scope read-only
mini relay test
mini relay sessions
mini relay revoke <session-id>
mini relay stop
```

Commands discover the running profile's local API and CLI bearer. Pair output is
a one-use secret: share it only with the intended device. `sessions` exposes device
metadata without session bearers. Commands print JSON (`--json` is accepted).
Relay management paths and the reserved
`relay.*` settings namespace cannot be used through the public gateway or
bypassed through the generic core settings API.

## Verification commands

```sh
pnpm typecheck
pnpm build
pnpm test
cargo check --workspace --locked
cargo test -p mini --locked
cargo test -p mini-host relay:: --lib --locked
cargo test -p mini-host cloudflare_live_all_protocols --lib -- --ignored --nocapture
cargo test -p mini-host public_quick_tunnel_ui_api_and_websocket --lib -- --ignored --nocapture
```

The public test uses a temporary profile, checks anonymous API denial, pairing,
HTML and JavaScript assets, session bootstrap, authenticated API access and a
WebSocket hello, then stops its connector. It never exposes an existing profile.

See [the implementation and verification record](mini-relay-verification.md)
for the changed-file inventory, executed checks, and unverified scenarios.
