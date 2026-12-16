# Portal runbook (admin)

Evidence: every step below was run against a disposable portal on port 7434 with a host on 7424
(`mini portal --data <dir> --closed`, `mini serve --port 7424 --profile <dir>`). Anything not run is marked **UNVERIFIED**.

## 1. Deploy (once)

1. `mini portal --data <dir> --public-url https://portal.example.com --closed`
   (`--closed` or `MINI_PORTAL_CLOSED=1`: nobody can register without an invite, except the first operator.)
   Use the proxy’s dedicated HTTPS origin, including its port if non-default, not a path such as
   `https://example.com/team`. Mini derives the Portal address from the invite’s origin, so a proxy
   that only serves the API under a path prefix cannot be reached from Mini. Portal warns at startup
   and returns invite codes without links for an invalid configured address. Existing service paths
   keep running. Correct the proxy and public address before asking a teammate to enroll.
2. The server prints a one-time **setup code** (25 chars, e.g. `ABCDE-FGHJK-…`). It expires after 24 h, is stored hashed, and is
   consumed by the first registration. Lost it? `mini portal setup-code --rotate --data <dir>` (only while there is no operator).
3. Before a code is used, `/auth/register` answers 403 `setup_code_required` / `setup_code_invalid`.
4. In Mini: Onboarding → "A portal" → paste the portal URL, then register with the setup code. That account is the operator. A new portal has no organisation and no workspace, so the next screen (the "Set up your team" step) asks for a team name and a first workspace name, creates both, and switches to the workspace. In Settings › Workspaces the same form appears for any signed-in portal that has none.
5. Check: `GET /portal/v1/health` returns `ok`; `GET /portal/v1/me` with the operator token lists the account. A healthy process alone is not
   enough; step 4 must succeed.

### Check public routes before sending invitations

For a Portal you operate, run this from the repo root using Node.js 20 or newer.
Run from a network comparable to the invitee's:

```sh
node tools/portal-drill/portal-public-preflight.mjs https://portal.example.com
```

The command checks the Portal's public API health and the script and stylesheet
used by invitation pages. It reports the exact failed path, such as an API-only
proxy returning 404 for the invite script. It requires HTTPS, does not follow
redirects, does not use credentials, and does not call any individual invitation URL.
If health passes but an invitation asset fails, check the reverse proxy's route
rules, not Portal registration or setup codes. On the **same HTTPS origin**, route
`/invite/*` (both the invitation page and its script) and `/review/app.css` (the
shared stylesheet) to the same Portal upstream as `/portal/v1/*`. Preserve the
paths: do not strip their first segment, put them under a subpath, or send them to
a frontend's HTML fallback. A 404 suggests a route is missing or rewritten; an
unexpected content type suggests a fallback page. Check any redirect at the
reported path rather than following it. Rerun the preflight at that same origin
before asking a teammate to join.

A passing result does **not** verify invitation links, enrollment, workspace access,
or app launch. Check those separately with a disposable invitee as described below.
This command's route handling is covered by simulated responses; no deployed proxy
was verified by those tests.

## 2. First organization and first client

1. Operator creates an org (`POST /orgs`), a workspace (`POST /orgs/{id}/workspaces`), optionally a template (apps installed on join).
2. `POST /orgs/{id}/invites {email, role, workspaceIds}` returns a `token` **once** (lists never show it).
3. Share the returned invitation link privately with the intended teammate. If Portal
   returned only a code, give them the address of that same Portal separately.

   - **Not enrolled yet:** At **Working with a team?** during first run, choose
     **Join my organisation** and **Continue**. If Mini is already set up, go to
     **Settings → Accounts and organisations → Connect a portal → I have an invite**.
     Paste the link or code into **Invite link or token**. The link fills in the
     **Portal address**; for a bare code, enter the address separately. Use the invited
     email and choose **Join and register**.
   - **Already enrolled in a browser:** Use the **Portal address** shown on the
     invitation success page. In Mini, go to **Settings → Accounts and organisations →
     Connect a portal → Sign in**, then sign in with the same account. Do not paste
     the invitation link or code again.

4. Open the invited team workspace and verify the member's role, workspace access
   and any template apps listed under `installs`.
   The opt-in [Shell invite rehearsal](../../tools/e2e/onboarding-template-first-use.e2e.mjs)
   and [browser enrollment and Shell sign-in rehearsal](../../tools/e2e/org-enrollment-browser.e2e.mjs)
   exercise the two paths separately on disposable test setups. The public-route
   preflight above does not verify either path.

### Recover a lost invitation reply (Portal API)

When creating a batch through the API, give every reviewed recipient a unique
`operationId`. Keep that ID with the request, not the one-time code. If the reply
is lost, look up that exact operation as the issuing administrator. Do not send
the whole batch again; a successful lookup confirms creation but never returns its code.

If the recovered invitation is still pending and the code is unavailable, review
the recipient, role and destination in the response, then explicitly POST
`/orgs/{org}/invites/{inviteId}/replacement`. Only that invitation is retired.
The new link has the original grants and expiry. Copy the code from the first
successful response only; don't paste it into a log or ticket. If that response
is also missing, GET the same replacement path and review the new receipt
before deciding whether to replace the new pending invitation. If enrollment
already won, no replacement is issued and access stays as granted.

In Portal's **Members** screen, a batch with a missing reply shows **Check invitation**
for just that recipient. If Portal verifies it is pending, **Replace pending
invitation** stops the old link and issues a fresh one. If the replacement reply is
missing, check it again before doing anything else. A missing or unsupported lookup
does not prove nothing was issued. Codes and replacement-reply checks are held
in the open dialog only; copy the code when shown.

To check a batch after closing the dialog, open **Members** in the original
workspace as the issuing administrator and choose **Resume saved batch**. The
dialog distinguishes confirmed, uncertain and not-attempted recipients by order.
**Check recipient** only looks for the exact original create operation. It never
creates or replaces an invite. **Forget saved batch** removes those device-local
references without changing any invitation. Use it before starting a new batch
when you no longer need the old checks.

## 3. Failure behaviour (all verified)

| Case | Result |
|---|---|
| Unknown invite token | 404 "This invite link is not valid." |
| Expired invite | 400 "This invite has expired. Ask the person who invited you to send a new one." (`tests/api.rs` `an_expired_invite_is_refused_in_plain_words`; it names no team or person) |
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

**Cold backup.** Stop the portal and run `python3 tools/portal-drill/backup.py DATA_DIR BACKUP_DIR` to copy the whole data directory.
Run the helper as the portal account. Both modes require a new backup directory outside the data directory. After a successful copy, the helper writes
`DATA_DIR/backup-report.json` with the backup time for the Server screen's backup health check.

**VERIFIED (cold copy)** by `tools/portal-drill/drill.py` (19/19): after deleting the data dir and restoring the copy, the portal starts,
the operator's old token and members survive, data written after the backup is gone (expected), a connected client's
`POST /api/v1/accounts/{id}/refresh` succeeds with no re-login, and a teammate can sign in.

**Online backup.** Keep the portal running and use the same helper:

```sh
python3 tools/portal-drill/backup.py --online DATA_DIR BACKUP_DIR
```

The helper uses SQLite's online backup API for a consistent `portal.db` snapshot in WAL mode and runs `PRAGMA integrity_check`
on the snapshot. It then copies `blobs/`, `federation-keys.json`, `knowledge/local/`, `knowledge/keys/` and
`knowledge/known_hosts` when present. The database contains the Knowledge connection settings and index. The Portal can rebuild
`knowledge/clones/` from the configured repositories. Copying the write-once blobs after the database snapshot includes the blobs
it references. SQLite may retry the snapshot under sustained writes. Use a cold backup if that takes too long.

The filesystem inputs are copied after the database snapshot. Pause federation key changes, Knowledge connection changes,
local repository writes and SSH key or host trust changes until the copy completes. Store these inputs in the data directory.
Links inside copied trees must be relative and stay within the tree. Keep local Git repositories self-contained, including
their Git metadata and object store.

**Restore.** Stop the portal and copy the backup into an empty data directory, preserving ownership for the portal account
and file permissions. Start with the same `--data`, `--public-url` and federation settings. The helper creates the backup
directory with mode `0700` and removes group and other permissions from copied files. Keep the restore directory and the
backup private. Both contain credentials, including federation signing keys or Knowledge SSH keys when configured.

**VERIFIED** by `drill.py --mode live-backup` (19/19) with local fixtures and Git 2.31 or newer. The copy passed `integrity_check` and
`foreign_key_check`, kept comments acknowledged before the backup and excluded a comment created afterward. The restored
Portal published the same federation identity and public keys, indexed a new commit from the restored local repository,
and retained the SSH connection settings, key file and `known_hosts`.

## 5. Upgrade

Stop, back up (section 4), swap the `mini` binary, start with the same flags. Schema migrations run on start.

**VERIFIED** by the same drill (24/24): a `mini` built from `main` (0.1.0) seeded the portal, and the client it hosts created a
shared task and moved it to review. Then the current binary (0.1.1-beta.1) started on the same data dir. Results: no new setup code,
tokens and members intact, and the client reconnects. The old client can still reopen the task (it appears once, in review) and
patch it; the edit lands on the new portal and shows up exactly once in the audit log under the teammate. New writes work.
`main` and this branch share all 33 portal migrations, so that run applies none (the drill prints `migrations applied: none`).

**VERIFIED with a migration** by `drill.py --mode migrate` (25/25). The "new" side is a throwaway build of this branch with one
extra harmless migration (`drill_probe`: a new table plus a new column on `tasks`). The drill checks that the migration was
applied, then runs the same 24 checks: shared task, audit row and members all survive. Before any release that changes the schema,
still rehearse on a copy of the backup.

**Downgrade guard.** On startup, a portal refuses a database whose `schema_migrations` lists a migration the portal doesn't know.
It exits with: `the database was migrated by a newer portal (unknown migrations: …); refusing to open it. Run the newer binary
or restore the backup taken before the upgrade`. `drill.py --mode downgrade --expect-refuse` (5/5) checks the refusal, that the
refused start changed nothing, and that the newer binary still opens the data. The guard only protects downgrades *to* a
binary that has it (this branch onward). A `main` (0.1.0) binary started on 0.1.1-beta.1 data **runs without a warning**
(recorded by the same mode, 3/4 with the refusal check failing as expected). With identical schemas that is harmless. Once a
release adds a migration, an older binary would silently ignore it. Rolling back therefore means restoring the backup, never just
swapping the binary.

Run the drills against a scratch dir under a temp location (`S=$(mktemp -d)`). Put the old and new binaries at `$S/bin/mini-old`
and `$S/bin/mini-new` (or pass `--old`/`--new`), then run `python3 -I tools/portal-drill/drill.py $S` (ports 7434 portal / 7424 host,
or `--portal-port`/`--host-port`). `--mode migrate|skew|downgrade|live-backup` picks one of the cases in the matrix in 5b.
For `migrate`, and for `downgrade --expect-refuse`, "new" must be a build with a migration "old" lacks. For solo first launch on a blank profile, run `python3 -I tools/portal-drill/solo.py $S <mini-binary>`.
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

To rehearse an upgrade while the writer's Mini is closed, run the same disposable rollout with Canvas installed as the fixture app:

```sh
node tools/e2e/collab.e2e.mjs --app dev.mini.canvas --binary "$NEW_TEST_MINI" \
  --only rollout-rehearsal --provider-discovery-disabled --upgrade-from "$OLD_TEST_MINI" \
  --upgrade-from-sha256 "$OLD_SHA256" --reopen-writer-after-upgrade
```

Use two distinct test releases and the pinned local Canvas package. This checks that the writer's exact queued edit is still
in the same profile after a clean quit, that it arrives only after the writer reopens the app room, and that both teammates
see it once with the same sequence and author. It does not perform a restore or prove native desktop behavior.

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

**Version skew matrix** (`drill.py --mode …`; "old" = `main` 0.1.0, "new" = 0.1.1-beta.1):

| Case | Result | Mode, checks |
|---|---|---|
| Old client → new portal | **works**: reconnect, reopen, patch; audit row written once | `upgrade` 24/24 |
| New client → old portal | **works**: join, board, read, patch, comment, room message | `skew` 13/13 |
| …the new server-side rules | **degrade**: the old portal lets an agent finish a task and accepts a cross-board dependency. Both are stored as ordinary data. After an upgrade those rows still read, and the rules apply to new writes | `skew` |
| Upgrade that adds a migration | **works**: shared task, audit and members survive | `migrate` 25/25 |
| Downgrade, new → binary with the guard | **guarded**: refuses to start, data untouched | `downgrade --expect-refuse` 5/5 |
| Downgrade, new → `main` 0.1.0 | **runs silently** (pre-guard binary); restore the backup instead | `downgrade` (refusal check fails, as expected) |
| Online backup + restore | **works** with federation and Knowledge fixtures (section 4) | `live-backup` 19/19 |

The fallback in docs/design/portal-collaboration-and-pm.md is confirmed for these flows: the newer client never needed an
endpoint the old portal lacked. Still untested: Team Board, Projects and roadmap UIs in a real browser against an older portal
(only the API paths were driven); online backup of a large database under heavy writes; blob writes during an online backup.

## 6. Federation

Off by default. `MINI_PORTAL_FEDERATION=1` plus `--public-url`; `--federation-insecure-local` only for localhost testing.
Rotate or revoke keys: `mini portal federation-key --rotate|--revoke <id> --data <dir>`, then restart.

## Known gaps / recommendations

- Add the drill to CI (all five modes) once a release binary pair is available.
- The setup-code field hint now says it is printed in the terminal where the portal started (and expires after 24 hours). The onboarding
  "start local portal" path fills it in for you.
- A rate-limit 429 shows "Try again in N seconds" as static text; a live countdown on the button was not built (larger UI change).
- Solo first launch was walked headlessly (`solo.py`, 11 checks): a blank profile has a Personal workspace and no account, the recovery key is
  shown once then acknowledged, discovery answers, 23 catalog entries, rename works, the four starter apps install. Not walked in a browser.


## Recover an existing local-password account

This is a Portal-wide identity. An organization administrator does not have authority to recover it merely by holding an organization role. Only a trusted operator with interactive access to the Portal server and its data directory can issue a code. Independently verify that the requester is the account owner, using your organization's identity-check procedure and a channel other than the request. If you cannot do that, do not issue a code. The software records console issuance; it cannot verify a person's identity.

On the server, run `mini portal recover-account person@example.test --data /path/to/portal-data`. Type VERIFIED only after the identity check. A 15-minute single-use code appears once on the terminal; deliver it privately through a trusted channel. Do not paste it into tickets, logs, screenshots, or group chats. Reissuing invalidates the previous code. Access to the server console and database is security-sensitive; this command requires a terminal, not a pipe.

The person opens Mini → Connect a portal → Recover account, enters the same Portal address and email, code, and a new password. Remote recovery requires HTTPS; loopback HTTP is allowed for a local test. On success existing Portal sessions are revoked and the user signs in again. Their account ID, organization memberships and work remain; permissions still apply. If the connection fails after submitting the code, first try normal sign-in with the new password. Never retry a code blindly: the reset may have succeeded before the response was lost. If necessary, independently verify identity again and issue a fresh code.

Recovery attempts have a separate limit from sign-in. This limit is local to each Portal process and resets on restart;
it is not a shared limit across replicas. After a reset, requests already authorized and in flight may finish; renewed
requests with old sessions are refused.

This is for an existing local-password account. For an identity-provider-only account contact the identity provider. This code is not the Mini local-data recovery key or a Relay pairing code.
