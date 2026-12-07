# Whole Mini in a browser, behind a sign-in — design

Status: draft, awaiting approval.

Code paths below come from this session's survey of the repo. Treat them as pointers and confirm line-level detail
when planning.

## Intent

Mini runs on a remote machine with no screen. From a browser on any other machine, the person opens that machine's
HTTPS address, signs in with their email and password, and uses the whole Mini shell with all its apps, the same one
the desktop window shows.

Why: today the only thing a remote deployment shows in a browser is the accounts server's "Mini / Remote Control"
pairing page. Getting to the real shell needs a one-time pairing link created on the machine itself and a Cloudflare
tunnel. A person who deployed a server wants to open a URL and log in.

Decided in conversation:

- The whole shell, not the accounts-management pages and not the narrow "Remote Control" view.
- Entry is by user credentials.
- Approach B below: the Relay answers at the deployer's own HTTPS address, behind their own reverse proxy.

## What exists today

- `mini serve` runs the host with no window (`crates/mini/src/main.rs`), and the Relay task starts with it.
- The Relay gateway (`crates/mini-host/src/relay/gateway.rs`) wraps the host's own router and serves the full shell
  to a browser. A session is a `__Host-mini-relay` cookie (Secure, HttpOnly, 12 hours). The shell fetches its token
  from `/api/v1/dev/shell-token`, which the gateway answers from the cookie. Relay admin (`/api/v1/relay*`) and this
  machine's environment settings (`/api/v1/environments*`) are refused through the gateway.
- A session can only start from a pairing token (`mpair_…`, 256-bit, single use, 5 minutes) posted to
  `/_relay/session`, or from a remembered-device secret.
- The gateway listens on `127.0.0.1:17411`. It answers 503 unless a Cloudflare tunnel is up, and it refuses any
  request whose Host or Origin is not the tunnel's `https://` hostname. Named tunnels are refused outside macOS.
- The host has no logins of its own. It signs in to an accounts server ("portal") with `connect`
  (`crates/mini-host/src/portal.rs`), which posts email and password to `/portal/v1/auth/login` and stores a token.
- `packaging/docker` and `packaging/systemd` deploy `mini-portal` only.

## Goals, non-goals, anti-goals

Goals

1. A headless Mini host is reachable at one configured `https://` address without Cloudflare.
2. That address shows a sign-in form; a correct email and password opens the full shell.
3. Password guessing is throttled.
4. A documented, tested way to deploy the host next to the accounts server.

Non-goals (this version)

- Several people signing in to one Mini host. One host is still one person's Mini.
- TLS inside Mini. The reverse proxy provides it.
- Listening on anything but loopback.
- Replacing desktop-only features in the browser (tray, global shortcuts, window tiling, native file picker).
- Changing the tunnel path, pairing links, remembered devices or remote environments.

Anti-goals

- The shell reachable over plain `http://`, or from an address other than the configured one.
- A password check that leaves new devices or tokens behind on the accounts server at every sign-in.
- A sign-in that reaches Relay admin or this machine's environment settings.
- Wrong passwords able to lock out pairing links or already-signed-in sessions.

## Approaches

- **A. Sign-in form, still through Cloudflare.** Add the form and allow named tunnels on Linux. Smallest change, but
  keeps the Cloudflare dependency and needs a domain set up there.
- **B. Sign-in form, behind the deployer's own HTTPS address. Chosen.** A "direct" Relay mode plus the form and host
  packaging. No Cloudflare; matches how the accounts server is already meant to be deployed. It crosses the existing
  "tunnel only" decision, so the Host/Origin checks and loopback binding must be kept.
- **C. The accounts server forwards to a Mini host.** Most work, and blurs two servers with different jobs. Dropped.

## Design

### 1. Direct mode

- Relay config (`relay/config.rs`) gains `mode: "direct"` and `publicUrl`. `publicUrl` must be `https://` with a
  host and no path, query or fragment. A port is allowed and so is an IP address. `http://` is refused always,
  `localhost` included; tests use a local TLS proxy. Anything else is refused when it is set. *(My call.)*
- The reverse proxy must pass the browser's Host header through unchanged (Caddy does by default; nginx needs
  `proxy_set_header Host $host`). The gateway does not read or trust any `X-Forwarded-*` header.
- In direct mode no tunnel process is started. The gateway counts as up while the Relay is started and `publicUrl`
  is set.
- The gateway still binds `127.0.0.1` on `originPort`. The reverse proxy runs on the same machine.
- The Host and Origin checks stay, compared against `publicUrl` instead of the tunnel hostname. The cookie, the CSP
  rewrite and the blocked paths are unchanged.
- Settable without the UI: `mini relay` gains a way to set direct mode and the address, and `autoStart` makes it come
  up with `mini serve`. *(My call: flags on `mini relay start`, exact names left to the builder.)*

### 2. Sign-in

- The Relay entry page (`relay/pair.html`) shows an email and password form when no pairing link is present in the
  URL. The existing pairing-link path stays as it is.
- New gateway route `POST /_relay/login` with `{ email, password, deviceName?, remember? }`. On success it creates a
  `Full` session exactly as a redeemed pairing token does, sets the same cookie, and honours "remember this device"
  the same way.
- Offered in both direct and tunnel modes. *(My call: one entry page, less to explain.)*
- If the host is not connected to an accounts server, the form is replaced by a line saying sign-in is not set up,
  and the route answers 503.

### 3. Who may sign in, and how the password is checked

*(My call; the question was asked and not answered. Easy to widen later, hard to narrow.)*

- Only one account may sign in: an accounts-server account this Mini is already connected as. A host can hold
  several such accounts (`portal.rs` `account(state, id)`), so Relay config gains `signInAccount`, the id of the one
  that counts. If it is unset and the host has exactly one account, that one is used; if it is unset and there are
  several, sign-in is not set up (503) until one is chosen.
- The typed email must equal that account's stored user email, compared trimmed and case-insensitively. Any other
  email is refused with the same message as a wrong password, without calling the accounts server.
- The host's token for that account lives in the vault (`portal.rs` `token()` reads `state.vault()`), which is sealed
  while the host is locked. A locked host answers 503 "Mini is locked" on the route and the form says so. See
  Deployment for unattended unlock.
- The accounts server gains `POST /portal/v1/auth/verify-password`. It is called with the host's stored token and
  `{ password }`, checks the password for that token's account, and returns yes or no. It creates no device and no
  token, so the device-approval step never comes into it. It sits under the accounts server's existing login rate
  limit.
- The host never stores the password.

### 4. Throttling

- Failed sign-ins are counted in the host. After 5 failures the wait before the next attempt doubles from 30
  seconds up to 15 minutes; a success resets it. During a wait the route answers 429 with the time left.
  *(My call on the numbers.)*
- The count is global, not per address: only one account can sign in, and the client address behind a proxy is
  whatever the proxy says.
- Pairing links, remembered devices and live sessions are not affected by the count. Someone hammering the form can
  therefore keep the owner out of password sign-in, and that is accepted: the owner's ways round it are a remembered
  device, or `mini relay pair` on the machine. There is no other bypass and no reset command.
- Each failure and lockout is written to the host log.

### 5. Deployment

- `packaging/systemd/mini-host.service` running `mini serve` as an unprivileged user.
- The Docker packaging gains a Mini host image or stage, and a compose example with the accounts server, the host and
  a Caddy front end that proxies the two hostnames. The proxy must pass WebSockets and must not buffer event
  streams.
- The compose file and Caddyfile ship as an example under `packaging/`. They are not run in CI; the end-to-end
  script brings its own small TLS proxy.
- Unattended unlock: a host with a data-protection passphrase starts locked and does not prompt. `protect.rs` already
  reads the passphrase from the file named by `MINI_PASSPHRASE_FILE` for a headless host. The systemd unit and the
  compose example set it, pointing at a root-owned file or a secret, and the deploy page says a host without it
  stays locked and cannot sign anyone in.
- A short deploy page: start the accounts server, `mini portal` connect, set direct mode, start.

### 6. What the browser does not get

No change in behaviour, stated on the deploy page: tray, global shortcuts, window tiling and the native file picker
are absent; embedded web pages show the existing preview frame; notifications are off by default on a headless host.

## Testing

- Unit: `publicUrl` validation; Host/Origin checks in direct mode; throttle timing; other-account email refused.
- Accounts server: `verify-password` right, wrong, missing token, and that no device or token row appears.
- End to end, new script in `tools/e2e/` added to `gate-list.txt`: a host in direct mode behind a local TLS proxy;
  wrong password refused; right password loads the full shell in Chrome; plain `http://` and a wrong Host refused;
  Relay admin still unreachable; lockout after repeated failures while a pairing link still works.
- `relay-pairing.e2e.mjs` and `relay-efficiency.e2e.mjs` keep passing unchanged.

## Left to the builder

- Flag and field names, the exact wording of the form, and where the throttle state lives.
- Whether throttle state survives a restart (either is acceptable).
- Phasing. Each phase touches at most five files and is verified (`cargo check`/`clippy`, `tsc`, tests) and
  approved before the next. Suggested order: accounts-server endpoint; direct mode; sign-in route and form;
  packaging and docs; end-to-end script.

## Open

Nothing. The earlier question, whether a locked headless host can start unattended, is settled under Deployment.
