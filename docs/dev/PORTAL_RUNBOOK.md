# Portal runbook (admin)

Evidence: every step below was run against a disposable portal on port 7434 with a host on 7424
(`mini portal --data <dir> --closed`, `mini serve --port 7424 --profile <dir>`). Anything not run is marked **UNVERIFIED**.

## 1. Deploy (once)

1. `mini portal --data <dir> --public-url https://portal.example.com --closed`
   (`--closed` or `MINI_PORTAL_CLOSED=1`: nobody can register without an invite, except the first operator.)
2. The server prints a one-time **setup code** (25 chars, e.g. `ABCDE-FGHJK-…`). It expires after 24 h, is stored hashed, and is
   consumed by the first registration. Lost it? `mini portal setup-code --rotate --data <dir>` (only while there is no operator).
3. Before a code is used, `/auth/register` answers 403 `setup_code_required` / `setup_code_invalid`.
4. In Mini: Onboarding → "A portal" → paste the portal URL, then register with the setup code. That account is the operator.
5. Check: `GET /health` returns `ok`; `GET /me` with the operator token lists the account. A healthy process alone is not
   enough; step 4 must succeed.

## 2. First organization and first client

1. Operator creates an org (`POST /orgs`), a workspace (`POST /orgs/{id}/workspaces`), optionally a template (apps installed on join).
2. `POST /orgs/{id}/invites {email, role, workspaceIds}` returns a `token` **once** (lists never show it).
3. Teammate opens Mini → Onboarding → "My org" → pastes portal URL and invite token → registers with the same email.
   Accepting also works for an existing account (`POST /invites/accept`).
4. Verified outcomes: membership with the invited role, workspace access, template apps listed under `installs`.

## 3. Failure behaviour (all verified)

| Case | Result |
|---|---|
| Unknown invite token | 404 "This invite link is not valid." |
| Expired invite | 400 "This invite is expired." |
| Revoked invite | 400 "This invite is revoked." |
| Invite used by a different email | 403 "sent to a different email address" |
| Same person replays an accepted link | **200, same answer** (fixed in this branch; nothing is re-granted, no second audit row) |
| Someone else replays a spent link | 400 "This invite is accepted." |
| Removed member replays their link | 401/400, never back in |
| Registering twice with one email | 409; the client then signs in and accepts |
| Portal unreachable (client) | account shows offline, 502 `upstream_error` "Could not reach the portal" |
| Too many bad logins | 429 `rate_limited` with `retryAfterSec` |
| Another org's ids | 403/404; orgs never see each other's workspaces, members or invites |

## 4. Backup / restore

The whole portal is one directory (`<dir>`, SQLite `portal.db` plus package blobs).
Backup: stop the portal (or use `sqlite3 <dir>/portal.db ".backup <file>"` while running), then copy `<dir>`.
Restore: stop, replace `<dir>`, start with the same `--data` and `--public-url`. **UNVERIFIED end to end**: a restore drill and a
client reconnect after restore have not been run.

## 5. Upgrade

Stop, back up (section 4), swap the `mini` binary, start with the same flags. Schema migrations run on start. **UNVERIFIED**:
no old-to-new binary upgrade or rollback was run. Prefer a rehearsal on a copy of the backup first.

## 6. Federation

Off by default. `MINI_PORTAL_FEDERATION=1` plus `--public-url`; `--federation-insecure-local` only for localhost testing.
Rotate or revoke keys: `mini portal federation-key --rotate|--revoke <id> --data <dir>`, then restart.

## Known gaps / recommendations

- No backup/restore/upgrade drill exists; script one into `tests/` before calling this supported.
- The setup code is only on the server console; the onboarding screen should say where to find it.
- A rate-limit 429 on first-run login is easy to hit while testing; the UI shows the message but not the countdown.
