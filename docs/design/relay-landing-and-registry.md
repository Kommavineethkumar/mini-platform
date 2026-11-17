# Relay launcher page and persistent links

Status: **live** at https://mini-relay.web.app, with an encrypted registry (Firebase project `mini-relay-web`) and host-side publishing implemented. Verified end to end against production. Code: `tools/relay-web/`. Free-tier numbers were read from the vendors' own pages on 2026-11-17 and change; re-check before relying on a limit.

## The problem

A Quick Tunnel gets a new random `*.trycloudflare.com` address on every start (`TUNNEL.md`), and stopping Relay revokes every remote session (`sessions.rs`, 12 h TTL, 5 min one-use pairing codes). So a bookmark to a Quick Tunnel dies on restart. A named tunnel already has a fixed hostname.

## Do we need a KV store?

| Case | Needs a registry? | Why |
|---|---|---|
| Named tunnel | **No** | The hostname is already persistent. The launcher can hold it in a link (`#/h/<host>`) and in `localStorage`. |
| Quick tunnel | **Yes, and only for this case** | The address is the only thing that changes. Something must map a stable id to the current address. Nothing client-side can do it: the phone is not online when the address changes. |

Two things the registry deliberately does **not** do: it does not store credentials (the pairing code still goes straight to the computer, in a URL fragment), and it does not proxy traffic. Knowing a computer's address grants nothing; the gateway still requires a session.

Product note: `TUNNEL.md` already says Quick Tunnels lack SSE and have no uptime guarantee. If Quick Tunnel is a stopgap, the cheapest honest answer is "ship the page with named-tunnel links first, add the registry when Quick Tunnel persistence is wanted". The page works in both modes (`config.js` registry empty = link-only).

## Cloudflare Workers KV vs Firebase

| | Workers KV (+ Worker) | Firebase RTDB (Spark) | Firestore (Spark) |
|---|---|---|---|
| Free writes | **1,000/day**, whole account | no op quota | 20,000/day |
| Free reads | 100,000/day | no op quota | 50,000/day |
| Other free limits | 1 GB; Worker 100k req/day, 10 ms CPU | 1 GB stored, **10 GB/month download**, 100 simultaneous connections | 1 GiB, 10 GiB/month egress |
| Consistency | Eventual (edge-cached; minimum `cacheTtl` 30 s) | Strong | Strong |
| Server code | **Required** (Worker holds the write auth) | **None** (rules + anonymous Auth) | None |
| Fits our shape | Writes are the scarce thing, and each tunnel start is a write | A JSON tree keyed by id, one `GET /i/<id>.json` | Works, but daily op caps |

Cloud Functions are "Not applicable" on Spark, which is why a Firebase design must avoid them. That is what drives the rules-based design below.

**Recommendation: Firebase Realtime Database on Spark, and no Worker.** Same platform and one `firebase deploy` as the Hosting site; strongly consistent so a restarted tunnel is visible immediately; the 1,000 writes/day KV cap would be the first limit we hit. A record is about 350 bytes, so 10 GB/month is on the order of tens of millions of reads. Choose Cloudflare only if you later need edge compute for something else, or want everything on the account that already owns the tunnels.

Hosting on Spark: 10 GB storage, 360 MB/day transfer, multiple sites per project. Measured page weight is about 28 KB gzipped plus 71 KB of fonts. Fonts are immutable-cached, so roughly 3,600 cold loads/day fit and repeat visits are far cheaper.

## Names (claimed 2026-11-17)

Deployed as site `mini-relay` in Firebase project `mini-relay-web` (display name "Mini Relay"). The project id `mini-relay` was already taken by someone else, but site ids are a separate global namespace, so `mini-relay.web.app` was still available. `mini.web.app` was not claimed.

Before the claim:

`mini.web.app`, `mini-relay.web.app` and their `firebaseapp.com` twins all returned "Site Not Found" on 2026-11-17, so they look unclaimed. The check is not a reservation. Site ids are global, first come first served. `mini` is short and likely to be taken any day; `mini-relay` is the one the config targets. Created with `firebase hosting:sites:create mini-relay --project mini-relay-web`.

## Design (end-to-end encrypted)

```
Mini host ── seal(name, address, online) with a key only the link holds ──► registry: { owner, v, iv, ct, updatedAt }
phone ── https://mini-relay.web.app/#/k/<secret> ──► page derives id + key from <secret>, GETs /i/<id>.json, decrypts
phone ── https://<tunnel host>/#pair=<code> ──► Mini gateway (existing pair page)
```

- **One secret**: 256 random bits (base64url, 43 chars) generated on the host. It lives in the link (a `#` fragment, so Hosting logs never see it) and in the host's platform keystore, nowhere else.
- **Derivation** (identical in `relay/registry.rs` and `public/model.js`): `id = base32(SHA-256("mini-relay/v1/id" || secret)[..16])`; `key = HKDF-SHA256(secret, info "mini-relay/v1/enc")`; AES-256-GCM, fresh random 96-bit IV per write, the id as associated data so a record cannot be moved to another id. A fixed vector is asserted in both languages; the HKDF is also checked against RFC 5869 test case 3.
- **What the registry holds**: `owner` (an anonymous Firebase uid), `v`, `iv`, `ct`, a server timestamp. The name, the address, the tunnel mode and the online flag are all inside `ct`. Not hidden: that a record exists, its size, when it changes, and the anonymous account. The Firebase project owner sees the same ciphertext (checked with an admin `firebase database:get /i`).
- **Writes**: the host signs in anonymously over REST (Spark plan, no Cloud Functions), keeps the refresh token with the secret in the keystore, and writes on tunnel start, stop, and every 5 minutes while online. Rules (`database.rules.json`, 13 checks): `/i` cannot be listed, one id is readable, only the owner writes or deletes, and nothing but the five sealed fields is accepted, so a plaintext address cannot even be stored by mistake.
- **Whoever holds the link can read the address.** It is a capability, like an unlisted URL: treat it as a password. It still does not sign anyone in; a pairing code is required.
- **No open redirect**: records can be created by anyone, so the page never auto-redirects. It shows the destination host, warns on first sight of a computer or a changed named host, requires Quick hosts to be `*.trycloudflare.com`, and only ever writes registry data with `textContent`.
- **Controls**: Relay → Persistent link (off by default). Replace link and Turn off delete the record first; the old link stops resolving immediately.
- **CSP** (`firebase.json`): `default-src 'none'`, self-only scripts, styles and fonts, `connect-src` limited to Firebase database hosts, `no-referrer`, no framing.

## UI

Built from `@mini/kit` itself: `scripts/sync-kit.mjs` copies `tokens.css`, the Google Sans / Google Sans Code fonts (OFL texts included) and the icons, so the page cannot drift from the app. Layout follows the shell: 48 px band with the Mini mark, a `--side` plane with a computer list, a `--ground` pane with hairlines and the canvas shadow, 13 px body, `.btn` / `.inp` / `.row` from the kit, themed by `prefers-color-scheme` through the same `.dark` class. Below 760 px the list and the pane become two screens with a back button. The pairing page the host serves at the tunnel root (`pair.html`) uses the same tokens and typeface, so the whole flow reads as one product.

## Remembered devices (reconnect without a new code)

Sessions stay short-lived (12 h) and in memory, and a Quick Tunnel restart changes the address, so a returning device used to need a fresh pairing code every time. Now the person at the computer can allow a device to be remembered, per pairing link (Relay → Pair another device → "Let this device reconnect without a new code", off by default).

- **Host** (`relay/devices.rs`): the redeeming device receives a random `mdev_…` key once; the host stores only its SHA-256. A key opens a normal session with the scope it was granted (read-only stays read-only), expires 30 days after last use, at most 8 at a time, and is forgotten when its session is revoked in Paired devices, when it is forgotten in Remembered devices, or when connection settings change. Stopping or restarting Relay does not forget it, which is the point.
- **Pair page** (`relay/pair.html`, served by the host at the tunnel root): restyled with Mini's tokens and typeface (a host test fails if any colour drifts from `ui/kit/src/tokens.css`; the fonts are served from `/_relay/font/*` before pairing). It stores the key in its own origin's `localStorage` (enough for a named tunnel, whose address never changes) and, when the launcher passed a `return` link on `mini-relay.web.app`, offers "Remember this device on Mini Relay".
- **Launcher**: stores the key on the device next to that computer's link. "Reconnect" navigates to `https://<host>/#device=<key>`; the key travels only in the fragment, only to the address the encrypted registry record names. The pair page accepts `return` only for the Mini Relay origin and a well-formed persistent-link route.
- **Trade-off**: a remembered key is a bearer credential on that device for up to 30 days of inactivity. It cannot be replayed from the registry or the Firebase console (neither has it), but anyone holding the device can use it until you forget it.

## Resolved and declined

- **Stale "online"**: while online the host refreshes the record every 5 minutes; the page shows an online record silent for more than 12 minutes as "Not responding" with the last-heard time. Stop and quit still write "offline" at once.
- **`cargo deny`**: advisories, bans, licences and sources pass with `aes-gcm` added (its crates are `Apache-2.0 OR MIT`).
- **App Check: not applicable.** It needs an attestation provider. App Attest and Play Integrity are mobile-only, reCAPTCHA is web-only, and a custom provider needs a server to mint tokens, which on this plan means Cloud Functions (paid). The worst case for abuse is junk records filling the free quota, not data exposure. If that ever happens, the next lever is one record per anonymous account, enforced in the rules with a `/u/<uid>` pointer; it was left out to keep the working write path simple. Restricting the Firebase web API key adds little, since it must ship in the client.
- **Binary size**: embedding the two fonts adds 71 KB to a 19.0 MB release binary (budget 25 MiB).

## Remaining

1. Anonymous accounts let anyone write records up to the storage cap (see above).
2. A crash is shown as silence after 12 minutes rather than instantly.
3. The remembered-device lifetime (30 days, sliding) and cap (8) are constants in `devices.rs`.

## Run it

```
cd tools/relay-web
npm run sync        # refresh tokens/fonts/icons from ui/kit
npm test            # crypto, parser, validation, lookup, device handoff (11 tests)
JAVA_HOME=<JDK 21+> npm run test:rules   # RTDB rules in the emulator (13 checks)
npm run deploy      # firebase deploy (project from .firebaserc: mini-relay-web)
npm run serve       # Hosting emulator on :5057; add ?registry=<url> on localhost to point at a mock
```
