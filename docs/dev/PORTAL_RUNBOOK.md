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
Backup: stop the portal, then run `python3 tools/portal-drill/backup.py <dir> <copy>` (a plain copy of `<dir>` that also writes `<dir>/backup-report.json`; this is the step the Server screen's backup health reads, and `drill.py` uses the same step). A hand-made `cp -r` works as a backup but records nothing, so the console keeps reading backup health `unknown` until `backup.py` has been run. Restore: stop, replace `<dir>` with the copy, start with the same `--data` and `--public-url`.

**VERIFIED (cold copy)** by `tools/portal-drill/drill.py` (19/19): after deleting the data dir and restoring the copy, the portal starts,
the operator's old token and members survive, data written after the backup is gone (expected), a connected client's
`POST /api/v1/accounts/{id}/refresh` succeeds with no re-login, and a teammate can sign in. **UNVERIFIED**: the live
`sqlite3 <dir>/portal.db ".backup <file>"` variant (and blobs consistency while running).

## 5. Upgrade

Stop, back up (section 4), swap the `mini` binary, start with the same flags. Schema migrations run on start.

**VERIFIED** by the same drill (24/24): a `mini` built from `main` (0.1.0) seeded the portal, and the client it hosts created a
shared task and moved it to review. Then the current binary (0.1.1-beta.1) started on the same data dir. Results: no new setup code,
tokens and members intact, and the client reconnects. The old client can still reopen the task (it appears once, in review) and
patch it; the edit lands on the new portal and shows up exactly once in the audit log under the teammate. New writes work.
Limits: `main` and this branch have the same 33 portal migrations, so the drill does not exercise a real migration. Downgrade (new
data under the old binary) was **not run**. Before any release that changes the schema, rehearse on a copy of the backup.

Run the drills against a scratch dir under a temp location (`S=$(mktemp -d)`). Put the old and new binaries at `$S/bin/mini-old`
and `$S/bin/mini-new` (or pass `--old`/`--new`), then run `python3 -I tools/portal-drill/drill.py $S` (ports 7434 portal / 7424 host,
or `--portal-port`/`--host-port`). For solo first launch on a blank profile, run `python3 -I tools/portal-drill/solo.py $S <mini-binary>`.
The drills refuse a scratch dir outside the temp locations and only delete work dirs they created (marked `.mini-portal-drill`).
`--self-test` exercises that guard. Exit status 0 means every check passed.

## 5a. Rollout rehearsal (shared work across a restart and a restore)

`node tools/e2e/collab.e2e.mjs --binary target/debug/mini --only rollout-rehearsal` (after `cargo build -p mini` and
`pnpm build`; localhost only, no models). The setup is a disposable portal with two people on fresh profiles. Rita is a guest
(an external teammate), invited to one workspace. Sam is a member who joins second. Olly is an org member outside the workspace.
Rita creates one shared task and moves it to review. She also keeps one private item in her local kv. Each stage checks the
same four things:

| Check | Expected |
|---|---|
| Rita and Sam reopen the shared task | it appears once for each, same id, in review |
| Audience | Olly gets 403/404 on the workspace board |
| Audit history | exactly the original `task.create` + `task.move` rows, with nothing added by the restart |
| Private local item | still in Rita's profile, and its marker appears nowhere in the portal data dir (SQLite, WAL, blobs) or in Sam's profile |

Stages and **verified** results:

1. **Joined.** All four checks pass.
2. **Restart with queued work.** The portal is stopped. Sam writes to a shared room, and the write is queued (`pending`). A task
   PATCH while the portal is down **fails** (502); it is not queued, and the person must redo it. After the portal starts again,
   the queued write reaches the portal **exactly once** and all four checks still pass.
3. **Cold restore.** A cold copy is taken, then Sam writes another room value. The portal is stopped and the data dir is
   replaced with the copy. On start, the portal epoch changes and all four checks pass. The pre-backup queued write is present
   once. The restore drops Sam's post-backup room write, but his host sees the epoch change and **re-sends it; it lands exactly
   once**, and both Sam and A see it once. Writes the backup already held are not sent again. New writes after the restore work.
   A guest's comment is refused (403), as documented.

Before a restore, tell the team which work after the backup time must be redone, because the clients cannot replay it:
task edits, comments, invites and other REST changes; room messages; and room writes made in a room that is not open on its
host when that host next reaches the portal (an offline host catches up when it reconnects), or whose writes are older than 7 days or beyond its last 200 per room. Shared room
writes (Notes, Canvas, Team Board rooms) come back on their own from the host that made them. If someone changed the same
item in the meantime, the re-send shows that person a conflict to redo instead of overwriting the newer value. The details
are in docs/PORTAL_API.md, "Restore and resend".

## 5b. Rollout checklist (for a small team)

**Preflight.** Note the running version (`mini --version`) and the new one. Read the release notes for schema changes. Check that the
disk has room for a second copy of `<dir>`. Pick a quiet window, because members' clients go offline for the length of the
restart.

**Backup.** Stop the portal, run `python3 tools/portal-drill/backup.py <dir> <dated location>` (records when the backup was taken for the Server screen's backup health), and keep the old binary next to it.

**Upgrade.** Swap the binary and start it with the same `--data`/`--public-url`. The console must **not** print a new setup code.

**Verify (proceed criteria; all must hold within ~5 minutes of start):**
- `GET /health` returns 200. The operator's existing token answers `GET /me` with 200.
- `GET /orgs/{o}/members` matches the list taken before the upgrade.
- A member's Mini shows the account online again without signing in.
- One known shared task opens once, in the same column. Its `GET /orgs/{o}/audit` rows are unchanged, with no duplicates.
- One test write (an invite, a task comment) succeeds, and a second member sees it.

**Roll back** if any proceed check fails, if a new setup code is printed (the binary started on an empty or wrong dir), or if
the portal exits on start (a migration error in the log). To roll back: stop, put the old binary back, replace `<dir>` with the
backup, start, and run the same verify list. Writes made on the new version are lost, so tell the team.

**Restore** (data loss or corruption) follows the same steps with the latest good backup. Expect the epoch to change. Clients
resync on their own. Each host, once it reaches the portal with the room open, re-sends its own shared room writes the backup lost. Everything
else saved after the backup must be redone (see the list in 5a).

**Version skew.** Tested: a client from 0.1.0 against a portal from 0.1.1-beta.1 can reconnect, read, and patch a shared task,
and its audit row is written (same schema). Untested: a newer client against an older portal, any release that adds a portal
migration, downgrade on upgraded data, and a live `sqlite3 .backup` copy.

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
