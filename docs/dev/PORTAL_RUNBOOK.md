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
Backup: stop the portal, then copy `<dir>`. Restore: stop, replace `<dir>` with the copy, start with the same `--data` and `--public-url`.

**VERIFIED (cold copy)** by `tools/portal-drill/drill.py` (19/19): after deleting the data dir and restoring the copy, the portal starts,
the operator's old token and members survive, data written after the backup is gone (expected), a connected client's
`POST /api/v1/accounts/{id}/refresh` succeeds with no re-login, and a teammate can sign in. **UNVERIFIED**: the live
`sqlite3 <dir>/portal.db ".backup <file>"` variant (and blobs consistency while running).

## 5. Upgrade

Stop, back up (section 4), swap the `mini` binary, start with the same flags. Schema migrations run on start.

**VERIFIED** by the same drill: a binary built from this worktree before the invite-replay change (same portal schema as fa4799f) was
seeded, then the current binary started on the same data dir: no new setup code, tokens and members intact, the client reconnects,
new writes work. Limits: the two binaries share a schema, so this does not exercise a real migration; downgrade (new data under the
old binary) was **not run**. Rehearse on a copy of the backup before any release that changes the schema.

Run the drills: put the old and new binaries at `<scratch>/bin/mini-old` and `mini-new`, then
`python3 -I tools/portal-drill/drill.py <scratch>` (ports 7434 portal / 7424 host; edit the constants to change) and
`python3 -I tools/portal-drill/solo.py <scratch> <mini-binary>` (solo first launch on a blank profile).

## 6. Federation

Off by default. `MINI_PORTAL_FEDERATION=1` plus `--public-url`; `--federation-insecure-local` only for localhost testing.
Rotate or revoke keys: `mini portal federation-key --rotate|--revoke <id> --data <dir>`, then restart.

## Known gaps / recommendations

- Add the drill to CI once a release binary pair is available; add a live-backup and a downgrade case.
- The setup-code field hint now says it is printed in the terminal where the portal started (and expires after 24 hours). The onboarding
  "start local portal" path fills it in for you.
- A rate-limit 429 shows "Try again in N seconds" as static text; a live countdown on the button was not built (larger UI change).
- Solo first launch was walked headlessly (`solo.py`, 11 checks): a blank profile has a Personal workspace and no account, the recovery key is
  shown once then acknowledged, discovery answers, 23 catalog entries, rename works, the four starter apps install. Not walked in a browser.
