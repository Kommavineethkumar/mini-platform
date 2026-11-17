# Mini Relay

Mini Relay is a host service with a launchable shell page and a shared panel in
**Settings → Mini Relay**. Open it from the command palette or Settings. Removing
the standalone page does not remove the service or its Settings controls.

## Start and pair

1. Select **Quick tunnel** for a temporary `trycloudflare.com` URL. No Cloudflare
   account is needed. A first run discovers a bundled/existing `cloudflared`, or
   downloads a pinned official binary, checks SHA-256, and installs it privately
   under the Mini profile. No package manager or system service is installed.
2. Optionally enable **Use Cloudflare DNS in Mini**. Choose a DNS protocol and
   save. **Test connection** probes that saved Cloudflare DNS protocol even if
   the use toggle is off; it does not activate the tunnel.
3. Start the tunnel. A URL alone does not indicate connectivity: Running means
   cloudflared has registered an edge connection.
4. Choose **Full access** or **Read-only**, then create a pairing link and scan
   the inline SVG QR code or copy the browser URL. QR encoding happens locally;
   no external QR service receives the invitation. Native-link and JSON bundle
   helpers support future mobile clients; this change does not register an OS
   handler for `mini://`. The random one-use code expires after five minutes;
   issuing a new code invalidates the previous one. It lives in the URL fragment
   and is removed before exchanging it, so it is not sent in HTTP request URLs.
5. A paired browser loads the full Mini shell and assets from the public origin.
   Its session expires after twelve hours. Stop revokes paired credentials and
   kills/reaps the owned connector. Each paired device has its own **Revoke**
   button. Revocation invalidates its browser cookie, bearer, derived app tokens,
   asset grants and live events, terminal and service WebSockets without
   disturbing other devices.
   Changing connection settings while active restarts the connector and revokes
   sessions; auto-start and keep-awake preference changes preserve them.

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
SSE on them. Use named tunnels for SSE and persistent access. Mini's gateway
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
paired session count; click it to open Mini Relay. **Start automatically** starts
the configured relay once the local host is listening. An explicit Stop keeps it
stopped until the next host launch or manual Start.

**Keep Mac awake while relay is active** holds an owned `caffeinate -i -w <pid>`
idle-sleep assertion while starting, running or reconnecting. Disabling it,
stopping the relay, connector failure or Mini exit releases the assertion. It
does not change macOS power preferences or prevent explicit sleep/lid closure.
Non-macOS builds reject this option.

Cloudflared reconnects preserve valid paired sessions while its tunnel remains
alive. A named connector restarted at the same configured origin can preserve
sessions too. An explicit Stop, connection configuration/token change, or new
Quick Tunnel hostname requires pairing again. Sessions are deliberately not
restored across a complete Mini host restart.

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
