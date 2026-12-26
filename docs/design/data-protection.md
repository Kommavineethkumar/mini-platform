# Data protection design (decision D7, PARITY Y3 and Y5)

Written 2026-11-08. Owner decision D7: agent visits appear in browsing history marked as the agent's; chats and terminal text are encrypted at rest so only Mini can decrypt them; Mini hands them to external tools (integrations, CLI, MCP) only per configuration and approval gates; retention is configurable, transcripts 30 days and audit logs 90 days by default.

This is a design, not code. I read `crates/mini-store`, `crates/mini-caps/src/vault.rs`, CONTRACT § 4, § 7 and the policy section; I did not run Mini. Operating-system facts were checked against the linked sources, and the ones I could not verify on a real Mac are marked **verify**.

## 1. Decisions in one table

| Topic | Decision |
| --- | --- |
| Scope | Everything a person said or saw: chats and agent runs, agent memory, terminal snapshots and saved scrollback, voice transcripts, browser history, activity and request detail. Settings, app list, grants, rules, layouts stay plain. |
| Mechanism | Field-level encryption inside `mini-store`, not SQLCipher. XChaCha20-Poly1305 (already a dependency, used by the vault). |
| Keys | One random data key per store, each sealed by a key-encryption key (KEK) held by the OS keystore; a second sealing under a recovery key. |
| Plaintext leaves the host only | Through the running host, to the shell freely and to CLI, MCP and other apps only through a release gate (§ 6). No tool reads the files. |
| Honest limit | Malware running as the same user can usually ask the keystore, read `runtime.json` and attach to the process. This protects files at rest, copies, backups and other accounts, not a compromised session. |

## 2. What is encrypted

Today all of it is plaintext JSON in SQLite: app data lives in `kv(namespace, key, value TEXT, updated_at)` (per app and workspace), history is a capped list the Browser keeps in kv, `activity` and `requests` hold JSON. The Terminal keeps scrollback in host memory only (256 KiB per session); G3/G9 would add saved snapshots.

| Data | Where | Class | Why |
| --- | --- | --- | --- |
| Chats, runs, recipes (Agent) | kv | **Sealed** | D7 |
| Agent memory (`memory.md` equivalent, H9) | kv | **Sealed** | It distils private chats; same risk as transcripts. Retention follows its own H9 setting, not the 30-day transcript rule. |
| Terminal text: snapshots, saved scrollback, OSC 133 command history | kv (future) | **Sealed** | D7; commands often hold tokens |
| Voice transcripts | kv (future, now memory only) | **Sealed** | Spoken content |
| Browser history (URL, title, actor) | kv | **Sealed** (recommended, beyond D7) | URLs are as revealing as chats. 5,000 entries decrypt in memory in milliseconds. Owner may veto. |
| Activity detail: `summary`, `json`; request `json` | tables | **Sealed** fields; `at`, `actor_kind`, `app_id`, `kind`, `action`, `result`, `task` stay plain | The retention sweeper and the activity filters need the plain columns. Summaries can carry URLs and prompts. |
| Notes | `.md` files | **Plain by design (D2)** | Other tools must open them. Offer "private note" later; not here. |
| Settings, apps, grants, rules, layouts, tokens (hashes) | tables | Plain | Needed before unlock; not personal content. |
| Vault | `vault.json.enc` | Already sealed | Keep; share the KEK code. |
| Website data (cookies, cache, local storage in WebKit/WebView2) | engine stores | **Out of scope** | Owned by the web engine. Say so in Settings. |
| Downloads, files the Agent writes | filesystem | Out of scope | Person's files. |

Rule that keeps it simple: **every value written through `storage.kv` is sealed by default**, except namespaces that begin `core:` and are listed as pre-unlock (badges, onboarding). Apps do not choose; a third-party app gets the same protection with no manifest change. Key names (conversation ids, timestamps in keys) stay visible: this is the metadata leak of field-level encryption (§ 5).

## 3. Threat model

| Threat | Protected? | How | Residual |
| --- | --- | --- | --- |
| Another local user account | Yes | Files are 0600 already; ciphertext adds a second wall; the KEK is in the owner's keystore | An administrator or root can read process memory or reset the account password |
| Same-user malware | **No** (limited) | Ciphertext helps only against file-grabbing malware. It can call the keystore (Windows DPAPI and Linux Secret Service give no per-app check; macOS prompts when the ACL is app-bound), read `runtime.json` (mode 0600, holds the CLI token), and inject into Mini | Release gates (§ 6) force an approval in the shell for CLI/MCP reads, but only the shell token can decide, and malware that drives the UI or the process is outside this design |
| Stolen laptop, powered off, **disk encryption on** | Already protected by FileVault/BitLocker/LUKS | Our layer adds little | None new |
| Stolen laptop, powered off, **no disk encryption** | Partly | Attacker gets `mini.db` ciphertext. The KEK sits behind the login password (login keychain, DPAPI master key, GNOME/KWallet keyring). Strength equals the login password; a blank password or auto-login keyring gives nothing | Plain: Notes, downloads, engine caches, swap and hibernation files, old freed SQLite pages (§ 8). Tell people to turn on disk encryption |
| Stolen laptop, running and unlocked | No | Keys are in memory | Optional auto-lock of sealed stores on screen lock or idle (DP9) |
| Backups, cloud-synced home folders, support bundles | Yes | Ciphertext only; keys are not in the profile folder in usable form | macOS Time Machine may include the login keychain; keep backups encrypted. Logs and bundles must never contain plaintext (DP10) |
| Crash dumps, swap | Partly | Zeroize keys; disable core dumps (`RLIMIT_CORE`); `mlock` best effort | Not guaranteed |
| Model provider, integrations | Out of scope | Egress receipts (Y2) and release gates | Whatever is sent leaves the device |

## 4. Key hierarchy

```
OS keystore ── KEK (32 random bytes, never written to the profile)
                 │ seals (XChaCha20-Poly1305, AAD "mini.key.v1:<store>:<kid>")
                 ▼
<profile>/keys/keyring.json ── slot "os":        DEK_kv, DEK_activity, DEK_history…
                               slot "recovery":  the same DEKs sealed by a recovery key (256 bits)
                               slot "passphrase" (optional / fallback): sealed by Argon2id(passphrase)
DEK per store ── seals records:  "mini-seal:1:<kid>:" + base64(nonce24 ‖ ciphertext ‖ tag)
                 AAD = table | namespace | key | schema version  (a record cannot be moved)
```

* Slots work like LUKS keyslots: any one slot opens the DEKs; the host can add or remove slots without rewriting data.
* Rotating the KEK rewraps a few small blobs. Rotating a DEK rewrites its store (background job, resumable).
* The vault keeps its own file but reuses the KEK code; its master key moves from "hex string in a Keychain item" to a DEK in the same keyring (DP2).
* Stores: `kv`, `activity`, `requests`. One DEK each, so a future export of one store does not reveal the others.

## 5. Crypto and storage choice

| Option | For | Against | Decision |
| --- | --- | --- | --- |
| **XChaCha20-Poly1305** (RustCrypto `chacha20poly1305`, already in `Cargo.toml` 0.11) | 24-byte random nonces are safe without counters; fast without AES hardware; same code as the vault | Not FIPS-approved | **Chosen.** Put behind a small `Sealer` trait so an org that needs AES-GCM can switch. |
| AES-256-GCM (RustCrypto `aes-gcm`) | Hardware speed; FIPS-friendly | 96-bit nonces need care at scale; one more dependency | Alternative behind the trait |
| **Field-level encryption** in `mini-store` | Plain `at`/`kind` columns keep retention and filters cheap; WAL already holds ciphertext; no new C code; no size cost on the 25 MB budget | Keys, ids, sizes and timestamps stay visible; no SQL search or FTS on sealed text (build an in-memory index after unlock); every writer must go through the store layer | **Chosen** |
| SQLCipher (`rusqlite` bundled-sqlcipher) | Encrypts everything including metadata, indexes, WAL | Community edition is BSD-style but requires attribution ([Zetetic](https://www.zetetic.net/sqlcipher/license/)); needs a crypto library built into every platform target, which complicates Windows and cross builds; the binary grows (I did not measure how much); the whole DB needs the key at start, so a locked keystore blocks settings too; replaces the `bundled` feature for both `mini-store` and `mini-portal` | Not now. Revisit if the owner wants metadata hidden; the sealed stores could then move to a second SQLCipher file. |

Palette and omnibox search over chats and history: after unlock the host decrypts into an in-memory index; nothing indexed is written to disk.

## 6. Plaintext only through the running host, and release gates

The CLI and MCP bridge do not open SQLite: they read `runtime.json` and call the host (`crates/mini-mcp/src/client.rs`, `crates/mini`). Keep that as an invariant and test it. A "release" is any time sealed content leaves the host process for something other than the shell.

| Receiver | Default | Gate and configuration |
| --- | --- | --- |
| Shell (shell token) | Plaintext | None |
| App reading its own kv | Plaintext | None (it wrote it) |
| App reading another app's data | Only through that app's declared actions | Action marked `reads: "sealed"`; dispatcher asks (risk medium) per existing grants and rules |
| Built-in Agent sending context to a model | Allowed, as today | Receipt per call (Y2); existing model rules |
| CLI (`mini call …`, token acts as `user`) | Metadata (titles, counts, ids) only | Content-returning actions raise a request with `via: "cli"`; shell approves `allow_once` or `allow_task`. Setting `privacy.release.cli`: `ask` (default), `allow`, `deny`. Reuses A3/A7 rules. |
| External agents via MCP (`external:<id>`) | Metadata only | Same, `via: "mcp"`, setting `privacy.release.mcp`; `allow_task` is the usual choice |
| Integrations (portal sync, audit upload) | Never sealed fields | Org audit gets structural columns only; Sync (S4) uses its own end-to-end key |
| Export | See § 9 | Shell only |

Contract changes this needs: a `via` field on requests and rule scopes; an action flag for sealed reads; a request `kind` of `action` is enough (no new kind). The decide endpoint is already shell-token only (HOST_API), which is what makes the gate meaningful. **Known gap:** the CLI token sits in `runtime.json`, so same-user malware can call `mini call` too; the gate then shows an approval to the real person, which is the best a local design can do.

## 7. The `actor` marker on history and how the Browser shows it

Today the Browser records `by: "you" | "agent"` (`apps/browser/src/core/history.ts`) and never records private tabs. D7 says agent visits appear in history marked as the agent's.

| Value | Stored? | Shown as |
| --- | --- | --- |
| `{kind:"person"}` | Yes | Normal row |
| `{kind:"agent", run:"run_42", app:"dev.mini.agent"}` | Yes, same list | Row with an "Agent" chip and the run title; grouped under the run in the History view |
| `private` | **No.** A private tab is never written; the marker exists only on the live tab (lock icon) | Tab strip only |

Behaviour: filter chips All, You, Agent; "Delete this run's visits" and "Delete all agent visits"; omnibox suggestions rank person visits above agent visits and show the chip; `browser.history.search.v1` keeps its `by` filter and gains `actor`. Migration: `by:"you"` becomes `person`, `by:"agent"` becomes `agent` with no run. A setting `browser.history.agent` = `record_marked` (default, per D7) or `off`. Org policy `browser` area may force `off`.

## 8. Retention

| Class | Default (D7) | Setting | Covers | Clock |
| --- | --- | --- | --- | --- |
| Transcripts | 30 days | `retention.transcripts.days` | chats and runs, terminal snapshots, voice transcripts | `kv.updated_at` of the conversation row (rewritten on each message, so it is "last activity") |
| Audit | 90 days | `retention.audit.days` | `activity`, decided `requests` | `at` |
| Browser history | 90 days (Y5; **not in D7, owner to confirm**) | `retention.history.days` | history rows | `visitedAt` |
| Agent memory | Not time-limited here | H9 setting | memory entries | n/a |

* `0` means keep until deleted. Apps declare which kv prefixes are transcripts (manifest `retention: [{prefix, class}]`); first-party apps are listed in host config meanwhile.
* **Org override** through a `data` policy area (CONTRACT's policy section lists `agent, browser, data, models, devices, dashboard, publishing`): `data.retention.<class>.maxDays` caps what the person can choose; `data.retention.<class>.minDays` is a hold. If they conflict, the hold wins and Settings says so. The person cannot edit org values (locked, like org rules).
* **Sweeper:** at start, hourly and after a setting change. Deletes in batches, then `PRAGMA wal_checkpoint(TRUNCATE)` and, weekly, `VACUUM`. `PRAGMA secure_delete=ON` zero-fills freed pages. On SSDs this is not a guarantee; only disk encryption is.
* **First run after upgrade:** a 30-day default would delete older chats at once. Show "N conversations older than 30 days will be deleted" with Keep and Delete, and sweep only after the answer or after 7 days. The sweep itself writes an activity entry (`retention.sweep`, counts only).
* **Agent storage** (the Browser's per-site notebook for agents) has no retention class: it stays until an agent or the person removes it, or until Delete Browsing Data with `agentStorage: true` (all history, all time); see CONTRACT.md 3.1.1.

## 9. Export, backup, key loss, migration

| Topic | Design |
| --- | --- |
| Encrypted backup (`.minibackup`) | `POST /api/v1/data/backup` (shell; the CLI `mini backup` asks the person first). The host reads the person's own data through the sealed stores (kv, activity, requests, history, and the vault unless left out) into one JSON document with counts and per-section SHA-256 digests, and seals it into a versioned container: 11-byte magic, header (format, version, producer, wrap, KDF parameters, salt, chunk size), then 1 MiB XChaCha20-Poly1305 frames whose AAD binds the header and the frame number, and a final flag so a truncated file is refused. The key is Argon2id of a chosen passphrase (m=64 MiB, t=3, p=1, NFKC-normalised, at least 8 characters) or a domain-tagged SHA-256 of the recovery key and the file's random salt (the key is already 256 bits, so no stretching is needed). It carries no SQLite file and no keyring, so a restore re-seals everything under the new machine's own keys. The header says which of the two opens it, so a restore asks for the right one. |
| What is in a backup | In: everything apps keep in `storage.kv` (notes, tasks, chats, terminal text, projects in Builder), local workspace names without folder paths, activity (the newest 20,000), decided requests (1,000), browsing history (50,000), the settings of the table below, the person's own skills (the one `SKILL.md` Mini reads of each), the names of the installed apps and where each came from, the pictures Mini keeps for apps and, unless left out, the vault. When older rows or pictures did not fit, the answer says so. Not in: the other files on disk (a workspace's folder is the person's own), the apps themselves, permissions, rules, web site data, which windows are open, and the host's records about this computer (`THIS_COMPUTER` in `crates/mini-host/src/backup.rs`: update and migration journals, receipts, trust notes, the way back of a restore). A restore skips those rows also in an older file that has them. |
| Pictures | A picture in a note is a file in `Pictures` in the workspace's folder, kept there by Files. That folder may hold the person's own photos too, so only files that some app's data in that workspace names come along (`crates/mini-host/src/backup/pictures.rs`): 10 MB each, as Files keeps them, and 100 MB together, the newest first. "Make a backup" says how many and how large, with a tick to leave them out; automatic backups always take them. Back they go to the same folder of the workspace. Nothing there is replaced: the same picture is left, another one of that name gives the restored one a new name ("Shelf 2.png"), which is put into the restored entries that name it, so the notes keep showing it. A workspace without a folder gets one in Mini's `workspaces` folder. A name is one file name, never a path; links are not followed; the bytes must be a picture and match their SHA-256. |
| Settings | Taken by name (`crates/mini-host/src/backup/carried.rs`, and the table below). What is set here stays. On a Mini that is still as it was installed (one workspace, and in it nothing but what apps put there when they are opened) the backup's settings win. |
| Apps | Only named. After the restore the page lists those that are not here; one press gets the ones Mini's own Library has, with their permissions in one review. Those from anywhere else are listed with where they came from. |
| Which workspace | Every Mini starts with a workspace called Personal, so a restore on a new computer used to end with two. The workspace the backup was made in can come into the one the person is in: its id is replaced by the one here in every row before anything is compared (`crates/mini-host/src/backup/place.rs`). That is the default on a Mini as it was installed, where the backup's copy also replaces what apps made by themselves (an empty Dashboard, a first Board); elsewhere its own workspace is, as before. It is remembered in `core:restored-into`, so the rest of the same backup goes to the same place later. Other workspaces come back as their own. |
| Versions | The document has a version of its own beside the container's: 1 had no workspaces, 2 has them, 3 has settings, skills, installed apps and pictures. Older ones still open. A Mini that meets a newer one says "This backup was made by a newer version of Mini. Update Mini to restore it." and writes nothing. |
| Room | The document is written as JSON text section by section and row by row, and read back dropping each form before the next (file, text, values), because a backup can be hundreds of megabytes. Pictures are read and written one at a time. |
| Look inside | `POST /api/v1/data/restore/preview` opens the file and answers app names and counts, never content: per app what would be added, what is the same, what differs and on which side the newer copy is; which apps are left out and why; counts for history, activity, requests and the vault. |
| Restore | `POST /api/v1/data/restore` (the CLI `mini restore` asks first). The person chooses apps and sections. What is here stays; only with `whenDifferent: "newer"` is a kv row replaced, and only when its value differs and the backup's `updated_at` is later. Activity, request, history and vault ids that exist are skipped. An app on another data version, or being updated, is left out with a reason. Everything but the vault goes in one transaction (`Store::restore_apply`), under the migration registry's read lock (`apps::migrate::steady`), so no app's data starts moving in the middle. A wrong secret, a damaged file, a file written by a newer version or a locked vault fails before anything is written. Mini does not restore its own keyring: a new machine has its own recovery key. |
| Deleted items and earlier passwords | An item deleted in Vault or in Settings stays sealed in the vault's file, in a list of its own (`deleted`), for 30 days: nothing lists, fills, rates or exports it (`crates/mini-caps/src/vault/bin.rs`). It is in no backup. A backup made before the delete brings the item back, in place of the deleted copy. The last ten passwords a login had are part of the login: a backup and a restore carry them, an exported list and an import from another password manager have none. |
| Undo a restore | In the same transaction the store keeps the way back in the sealed kv namespace `core:restore-undo` (`crates/mini-store/src/restore_undo.rs`): the names of added rows with a short digest of what was written, the earlier value and time of each replaced row or setting, the ids of workspaces, activity, requests, history and vault items added, and the paths and hashes of pictures and skills written, with the folders made for them. At most 16 MiB, five restores and 30 days (ended by the retention sweep); a restore that would need more is refused unless the person goes on without a way back, which also drops the earlier ones. `POST /api/v1/data/restore/undo` goes from the last restore backwards and touches a row only while it still holds what the restore wrote. A row that changed since, an app whose data moved to another version since, and a workspace that is in use stay and are counted; a row the person deleted stays deleted. The way back is in no backup and no export. |
| Automatic backups | `crates/mini-host/src/autobackup.rs`; off by default. `PUT /api/v1/data/backup/auto` (Mini's own window on this computer only) sets every day or every week, a folder, how many to keep (7) and whether the vault comes along. A look two minutes after start, then at the due time and at least hourly, each reading one row; a missed backup is made at the next look; not while Mini is locked (it looks again half a minute after an unlock) or an app's data is being moved; one at a time. The file is the same `.minibackup`. It is written under a temporary name with mode 0600, synced, read back, compared and opened, and only then renamed to a name that was free (held by an empty file made with "create only"). Older files go only after that, only from the chosen folder, only when they are on the host's own list and their length and header time are still those it wrote. The folder must exist outside Mini's data folder with links resolved, and must still resolve to itself at each run. The vault is in only when ticked and open at that moment; the status says when it was locked. A failure is said in the settings row with what to do and tried again hourly; the second in a row emits `backup.auto.failed` once until a backup works, which is one toast and one native notification. |
| Damage on the disk | Before the host opens `mini.db` (`crates/mini-store/src/damage.rs`): a journal (`mini.db-wal`) with saves after a damaged place, which SQLite would drop and write over, is copied first with its database, as `mini.db.damaged-<ms>` and `mini.db.damaged-<ms>-wal`; a database that is empty or gone beside a journal with saves or a `keys/keyring.json` is refused (`database_missing`) and nothing is changed, so a profile that was in use never opens as a new one. Damaged pages inside the database are looked for with the daily sweep, or when a sweep fails, and a copy is kept, at most one a month. Each copy is said once: a native notification (`data.damaged`), an Activity row with the path, a line in the log. A move to a newer schema is one transaction, so a Mini that comes back after a failed update still opens the profile. |
| Restore and the vault | The vault is a file of its own. The new one is written beside it (`vault.json.enc.next`) before the database's transaction, which keeps its digest (setting `restore.vaultMark`), and takes the vault's name right after. A stop in between is finished at the next start; without the mark the file goes. A vault file that cannot be opened makes every use of it an error, also a backup that should hold it, so automatic backups stop instead of replacing the last ones that have the passwords. |
| The secret of automatic backups | Nobody is there to type one. The recovery key is symmetric and the keyring keeps only a slot wrapped with it and a fingerprint, so the host cannot seal to it unaided; keeping the recovery key would put the key to everything beside the data, and keeping a passphrase would keep a word the person may use elsewhere. Chosen instead: the person enters either one once, the host derives the key of these files from it exactly as the container already does (`mini_seal::backup::StandingKey`: Argon2id, or the domain-tagged hash of the recovery key, over one random salt) and keeps only that key, sealed, in the kv namespace `core:auto-backup`. The files carry that salt in the ordinary header, so any Mini opens them with the passphrase or recovery key and the restore did not change. One key for many files is sound here: every frame has a random 192-bit nonce and is bound to its own header. Someone who gets the kept key can open these backups; they do not get the recovery key, the passphrase or the keyring. The namespace is in no backup, no plain export and no answer of the host, and a restore refuses rows for it. Turning automatic backups off deletes the key. After a new recovery key the host stops and asks for it, because more files that open only with a discarded key would be false comfort. |
| Plain export | Per app, from the shell, with a confirmation naming what leaves protection. CLI and MCP get `deny` by default. |
| OS backups (Time Machine, File History, rsync) | Copy ciphertext and `keyring.json` but not the KEK (macOS may include the login keychain). Restoring to a new machine needs the recovery key; document this. |
| Recovery key | Generated when sealing is first enabled; 256 bits shown once as grouped base32; stored as a keyring slot. Settings can regenerate it (needs the OS slot to be working). |
| Key loss | If no slot opens (keychain reset, DPAPI master key lost after an admin password reset, new OS install, signing identity changed): sealed stores show "Locked" with Enter recovery key, Retry, or Erase sealed data. **Mini never creates a new key over existing sealed data.** The existing vault already errors this way when its key is missing. |
| Migration of plaintext | Records without the `mini-seal:` prefix are plaintext and still readable. Writes seal. A background job (batches of 200 rows, resumable, progress in `core:sealMigration`) rewrites the rest. When done: checkpoint, `VACUUM`, then mark `user_version`. Old plaintext may survive in freed pages, WAL history and backups made earlier; say so. Run only after the recovery key is shown and acknowledged. |
| Rollback | Downgrading to a build that does not know the prefix would show ciphertext as text. The migration is one-way: version gate in `Store::open` refuses newer data with a clear message. |

### Which settings travel

A setting is taken only when it is on the list in `carried.rs`, so a new one stays on its computer until someone has thought about it. Each value is checked again before it is written, and one that names a whole path on a disk stays.

| Comes along | Stays on its computer |
| --- | --- |
| Theme, accent, density, contrast, motion, glass, icon pack, looks for apps, sidebar colour (`theme`, `appearance`, `appearance.*`, `general.motion`) | The agent's mode and developer mode (`agent.mode`, `developer.mode`): they give access |
| Launcher, shortcuts, gestures, selection shortcuts, quicklinks, which app opens what | Everything of remote access and chat channels (`relay.*`, `channels.*`) |
| Sidebar, top bar and toolbar: order, widgets, buttons; layout mode and the edited layout; start page; reopening windows | What others, a command line or an outside agent may see (`privacy.*`, `privacy.release.*`) |
| Notifications and alerts for each app, sounds | Start at login, keep running, the island and the menu bar, the web engine, how Mini updates |
| The theme pack and named layouts: the window keeps them on each device and leaves a copy with the host (`shell.deviceLook`), read only after a restore and only where the device has none | |
| Labs switches | Labs that open something or keep a record: use other programs, more room for the Agent, Agent IDs, phone as a trackpad, what changed on a page, rewind the desk, screen pictures, and "all Labs" |
| Settings an app declares, checked against its manifest | An app's `secret` settings; the Agent's hooks, default mode and background reading; the Browser's link warning and engine question; Terminal's paste guard; what recipes, Chat or a model may read in Schedule, Articles and Tables; the microphone; all of Remote |
| | Retention, the lock, Touch ID, Do Not Disturb, Presenting, setup progress |

Model keys are in the vault; the list of AI services is not in a backup, because it names servers and programs of one computer.

## 10. OS key stores

| Platform | Primary | Fallbacks | Notes |
| --- | --- | --- | --- |
| macOS | Login Keychain item (generic password), created through Security.framework by Mini itself | Passphrase slot | Behaviour across updates depends on the signing identity (below) |
| Windows | DPAPI `CryptProtectData` for the current user, blob in `keys/kek.dpapi` | Passphrase slot | Same-user processes can decrypt; the optional entropy only separates domains. A local account whose password an administrator resets loses its DPAPI master key, so the recovery key matters. `CRYPTPROTECT_UI_FORBIDDEN` so it never prompts. Credential Manager is DPAPI underneath and adds nothing here ([Microsoft](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata)). Note RL1: the profile is in `%APPDATA%` (roaming); roaming profiles can decrypt on another PC, which may or may not be wanted. |
| Linux | Secret Service over D-Bus (GNOME Keyring, KWallet) | 1. Passphrase slot (prompt at start, or `MINI_PASSPHRASE_FILE`/systemd credential for `mini serve`). 2. Key file `0600`, labelled **weak**: protects against nothing but other users | Detect the missing service (no owner of `org.freedesktop.secrets`) and say which level is active. The service has no per-application check, as far as I know (**verify**; the spec text I could fetch was only a table of contents). A keyring with a blank login password gives no protection. Flatpak would use the Secret portal; Flatpak is not decided. |

**Protection level shown in Settings:** Strong (OS keystore, app-bound), Standard (OS keystore, any same-user app), Passphrase, or Weak (key file). Today the vault silently falls back to `master.key`; make that visible.

**macOS and signing (no Apple Developer account, DISTRIBUTION.md):**

* The vault today runs `/usr/bin/security add-generic-password -w <hex>`. Two problems: the key is briefly on the command line (visible to the same user in `ps`), and an item created by the `security` tool normally lists that tool as trusted, so any same-user process may read it with `security find-generic-password` without a prompt (**verify** on a Mac with Keychain Access › Access Control). Use `SecItemAdd` from Mini instead (crate `security-framework` or `keyring`; not evaluated further).
* The legacy keychain trusts an app by its designated requirement, not by a hash of the binary ([Apple forum](https://developer.apple.com/forums/thread/115425)). An **ad-hoc** signature has no certificate, so its requirement pins that exact build; after an update macOS cannot match it and asks for the login password, or denies (same reasoning as DISTRIBUTION.md for microphone permission; [TN3127](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements)). A **self-signed identity** reused for every release gives a requirement of identifier plus certificate, which should stay valid across updates; losing the `.p12` brings the prompt back once. I have not run either on a Mac.
* The data-protection keychain, which has a simpler model, is the direction Apple points developers to ([Apple forum](https://developer.apple.com/forums/thread/732869)); I believe it needs an application identifier from an Apple developer team, so it is not available (**verify**).
* Decision: if Mini finds it is ad-hoc signed (inspect its own signature at start), create the item open to any app and show level Standard; if it is signed with the stable identity, create it app-bound (Strong). A user who clicks Deny gets the Locked screen, never a wipe. Add a release check: `codesign -d -r-` output equal across two releases.

## 11. Implementation plan (change requests)

| ID | Change | Size | Depends | Acceptance test |
| --- | --- | --- | --- | --- |
| DP1 | `Sealer` trait and `keyring.json` (slots, KEK, DEKs, recovery key, passphrase slot) in new `mini-store::seal`. | M | – | Unit: seal/open round trip; wrong AAD fails; any one slot opens; rotating the KEK keeps data readable; zeroize on drop. |
| DP2 | OS key backends: macOS Security.framework, Windows DPAPI, Linux Secret Service, passphrase, key file; level reporting; vault moved onto it. | M | DP1 | macOS: item readable after restart; ad-hoc build prompts or is open per rule (manual). Windows: blob unreadable under another user (manual). Linux CI: with no secret service the level is Passphrase or Weak and Settings says so. Vault opens with the old master key migrated, no argv exposure (`ps` test). |
| DP3 | Seal `kv`, `activity`, `requests` fields in `Store`; plain-prefix compatibility; locked state `sealed_locked` returned to apps. | M | DP1 | Test: `strings mini.db*` (including the WAL) shows none of a unique marker written through kv after the change; unlock fails closed with `sealed_locked`. |
| DP4 | Migration job and one-way version gate; recovery-key screen and Erase flow. | M | DP3 | Seeded plaintext DB migrates with a kill/restart in the middle; marker no longer found after `VACUUM`; opening with a lost KEK never creates a new key. |
| DP5 | Release gates: `via` on requests and rules, action flag `reads: "sealed"`, settings `privacy.release.cli/mcp`, metadata-only defaults for conversations/history listings. | M | DP3 | Test: `mini call agent.conversations.read.v1` with default settings returns `pending`; after Allow once it returns content once; `mini mcp` same; direct read of `mini.db` shows ciphertext. |
| DP6 | `actor` marker in Browser history, migration from `by`, History view chips and run grouping, bulk delete, setting `browser.history.agent`. | M | – | App tests: agent navigation is recorded `{kind:"agent",run}`; private tab not recorded; "Delete run's visits" removes only them; omnibox ranks person first. |
| DP7 | Retention settings, sweeper, apps' `retention` declaration, upgrade preview dialog, org `data.retention` policy with cap and hold. | M | DP3 | Clock-injected test: 31-day-old chat deleted at 30, 89-day-old activity kept at 90; org max 7 overrides person 30; hold of 60 beats org max 7 with a visible reason; upgrade shows count before the first sweep. |
| DP8 | Encrypted export and import (`.minibackup`), plain export from the shell. | S | DP1 | Export on machine A restores on machine B with the passphrase; wrong passphrase fails; CLI call to plain export is denied. |
| DP9 | Optional auto-lock on screen lock or idle (drop DEKs, re-unlock through the OS). | S | DP2 | After lock the host answers sealed reads with `sealed_locked`; unlock restores them. |
| DP10 | Hygiene: logs and crash/support bundles free of sealed content, core dumps off, `runtime.json` kept 0600, test that the CLI and MCP crates never link SQLite. | S | – | CI grep and a log-scan test with a marker string passed through chat, terminal and voice. |

**Status (library side, `crates/mini-seal`, not yet called by the host):** DP1 done as the separate crate `mini-seal` instead of `mini-store::seal`: `Sealer` trait with XChaCha20-Poly1305 and a versioned envelope, `keyring.json` with OS, recovery and passphrase slots, data-key rotation, recovery key format and Copy/Download text (D13). One refinement of § 4: the slots wrap a root key and the root key wraps the data keys, so a data-key rotation or a new store never needs the recovery key or passphrase. DP2 backends done (macOS Keychain, Windows DPAPI, Linux Secret Service, opt-in key file, protection-level reporting); they compile for all three targets, but the macOS ACL behaviour (ad-hoc versus the D12 identity) and DPAPI need the manual checks listed in the crate README, and the vault now follows the keyring (DP2 below). DP4: the migration helper (resumable, batched, compare-and-swap, read-back check) is done; the one-way version gate, recovery-key screen and Erase flow are not. DP3 and DP5 to DP10 are not started.

**Status (host wiring, 2026-11):** DP1 and DP2 are used by the host (`crates/mini-host/src/protect.rs`): the keyring opens at start (OS slot first), a recovery key is made on first run, a passphrase slot is optional. With no OS keystore (Linux without Secret Service) the host starts in a locked state and the shell asks for a passphrase; a key is never created over existing sealed data. `MINI_KEYSTORE=auto|keyfile|none` and `MINI_PASSPHRASE_FILE` cover headless and test use. 
- DP3 done: `storage.kv` values (except the plain `core:`/settings namespaces listed in `mini-store/src/protect.rs`), activity summary and detail, request detail and browser history are sealed field by field; `updated_at`, `at`, `actor_kind` and similar stay plain for retention and listing. Locked stores answer `sealed_locked` (Conflict); an audit row written while locked keeps only its structure. Tests: `crates/mini-host/tests/data_protection.rs` scans `mini.db`, `-wal` and `-shm` for a canary.
- DP4 done except Erase being shell-only UI polish: migration is resumable and batched, starts after the recovery key is acknowledged, shows progress, then checkpoints and vacuums; a newer `user_version` is refused (`profile_too_new`). Kill-and-resume is tested.
- DP5 done: `via` (cli, mcp, integration) comes from the token, never the body; actions with `reads: "sealed"` (and a built-in list) are gated by `privacy.release.<via>` = ask / allow / deny. The Agent's chat text, chat export and memory files are gated too, and a run that another app asked for uses no team action and no gated read (`apps/agent/src/core/app-asks.ts`).
- DP6 done: the `history` table and `/api/v1/history` carry `actor` (person, agent with run id and the run's name, never private tabs); setting `browser.history.agent`; bulk delete by run or agent. The Browser mirrors every non-private visit to the host with the actor (`apps/browser/src/state.ts`, `core/hostHistory.ts`) and its History page lists the host's rows merged with its older own list, with an "Agent · run name" marker and search by run name. Delete Browsing Data (Settings, and the Browser's Clear history) clears the host list and the Browser's list together. Not done: grouping under the run, chips per run, "Delete this run's visits" in the Browser page (the host route exists), and the omnibox ranking.
- DP7 done: `retention.<class>.days` (transcripts 30, audit 90, history 0 = keep), org policy `data.retention.<class>.maxDays/minDays` with the hold winning, an upgrade preview with a 7-day grace period, a daily sweep, and Delete Browsing Data across both stores. Apps declare retention in the manifest (`retention: [{prefix, class: "transcripts" | "history", days?}]`, validated in `mini-contract`, `CONTRACT.md` § 2): the sweep uses the shorter of the person's and the app's period, never below an organisation hold, never above an organisation cap, and never overrides a person who chose "until I delete".
- DP2 (vault) done: `crates/mini-caps/src/vault.rs` takes its key from the profile keyring (`crates/mini-host/src/vaultkeys.rs`, store `vault`). The vault checks the key source before every operation, so locking Mini locks the vault in the same moment and unlocking Mini opens it with no second prompt. A version 1 vault (its own master key file, or a vault passphrase) is migrated on first unlock to version 2: items are re-sealed under the keyring's vault key, the old master key file is wiped and removed, and nothing is left in plaintext. A vault passphrase mode still exists for a person who wants a second lock. Tests: `crates/mini-caps/src/tests/vault.rs` (`keyring_mode`), `crates/mini-host/tests/data_protection_ext.rs`.
- DP8 done: encrypted `.minibackup` (§ 9), `GET`/`POST /api/v1/data/backup`, `/data/backup/inspect`, `/data/restore`, `/data/restore/preview`, `/data/restore/undo`; Settings, Privacy and data has Make a backup (passphrase or recovery key, vault optional; it says when the last one was made), Restore from a backup (look inside, then choose) and Undo the restore; `mini backup --out FILE` and `mini restore FILE` go through the running host and raise a High-risk approval (`via: cli`, honours `privacy.release.cli`); MCP is refused for both; the secret is never an argument (hidden prompt, `--passphrase-stdin`, `--passphrase-file`, `--recovery-key-stdin`, `--recovery-key-file`). Tests: `crates/mini-seal/src/backup.rs` (container), `data_protection_ext.rs` with `support/restore_cases.rs` (two hosts, wrong secret, damaged and truncated file, keep or newer, chosen apps, undo, CLI gate), `crates/mini-store/src/restore.rs`, `tools/e2e-demo.py` (real binary, second machine). Automatic backups (§ 9): `crates/mini-host/src/autobackup.rs` with its tests (injected clock), the refused callers in `support/restore_cases.rs`, `mini backup --status`, Settings row "Back up automatically" (`AutoBackupDialog.tsx`). Not checked: a real unplugged or full disk, and the first save into a protected folder on macOS.
- DP9 done: `POST /api/v1/data-protection/lock` (status `locked`, reason `user_locked`; the keychain is not retried, because that would undo the lock), `PUT /api/v1/data-protection/auto-lock {idleMinutes, onSleep}` (status `autoLock`). Defaults: off with an OS slot (a restart opens it again anyway); lock on sleep with a passphrase-only keyring. The shell runs the timers (`ui/shell/src/state/lock.ts`: input in the shell, messages from app frames and clicks into frames count as being here; a gap between two ticks is a sleep) and shows a full-window lock screen (`frame/LockScreen.tsx`) whenever the host reports `locked`; unlock is by passphrase or recovery key. The rest of the page is made `inert`, native pages are taken off the screen. Limits: typing inside an app frame is invisible to the shell, so idle is measured on the shell's own input; apps that already hold data in memory keep it until reloaded.
- DP10 done: no log line, panic message, activity summary or error carries sealed content, keys, recovery keys or passphrases. Types holding secrets have a redacted `Debug`; `mini_host::hygiene` replaces the panic hook (place only, never the payload), sets the core-file limit to zero and is called by `mini` at start; the runtime keeps an app worker's console text out of the host log unless `MINI_LOG_APP_CONSOLE=1`. Tests: `tests/data_protection_ext.rs` captures every log line at TRACE level across all its hosts and scans for the canary, passphrases, recovery keys (grouped and plain) and `mini-seal:1:`; `tests/hygiene_panic.rs`; `tools/e2e-demo.py` scans the host, portal and second host logs and every CLI output. `runtime.json` is 0600 and the CLI and MCP crates are tested to never open the database.
- Settings, Privacy and data wording (DP2 follow-up): the status line says what really unlocked Mini and with which keystore (`pages/settings/privacyModel.ts`, `unlockText` and `levelNote`, unit tested for macOS keychain, Windows data protection, Secret Service, key file, passphrase, recovery key and each locked case). The key-file test keystore says "key file" and never "keychain".
- Needs a real Mac or Windows run: Keychain ACL with an ad-hoc build, codesign parsing, a locked keychain over SSH, DPAPI round trip and admin reset; the vault migration from a real version 1 vault on each OS; auto-lock on real sleep and wake (timer gap) and on lid close; the lock screen over a native Browser page (native views must disappear); the hidden passphrase prompt of `mini backup` on Windows (the console shows what is typed there; use `--passphrase-stdin`).

**Threat-model notes.** Sealing protects the files at rest (stolen disk, backups, another OS user, sync folders). It does not protect against code running as the same user while Mini is unlocked, because that code can ask the OS for the key as Mini would. With the key-file store (`Weak`) the key sits next to the data, so it only stops casual reading. A lost keyring with no recovery key means sealed data cannot be recovered; Mini then stays locked and offers Erase, never a new key. Exports are plaintext files and the person is told so.

Order: DP1, DP2, DP3, DP4 in one release (the "Core lane" Y3); DP5 and DP6 next; DP7 with the first release that ships the 30-day default; DP8 to DP10 after. All ten are now built; what is left is listed above ("Not done", "Needs a real Mac or Windows run").

## 12. Owner decisions (2026-11-08, `docs/DECISIONS.md` D9-D13)

1. Browser history is sealed too.
2. History is kept until the person clears it (Delete Browsing Data); a retention period can be set in Settings. Default: no expiry.
3. Agent memory retention is not decided yet: see `docs/research/agent-memory.md` (dreaming/consolidation, relevance decay, context scoping). Until then memory follows the wave 6 rules.
4. Releases are signed with the free self-signed identity, so macOS can use the Strong (ACL-bound) Keychain item from the first signed release; ad-hoc local builds stay Standard.
5. The recovery key is shown at first run for everyone, with Copy and Download.

## Sources

[Apple: keychain trust by designated requirement](https://developer.apple.com/forums/thread/115425) · [Apple: keychain ACLs](https://developer.apple.com/documentation/security/access-control-lists.md) · [Apple forum: prompts after signing change](https://developer.apple.com/forums/thread/732869) · [CryptProtectData](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata) · [Secret Service spec](https://specifications.freedesktop.org/secret-service-spec/latest/) · [libsecret notes (LWN)](https://lwn.net/Articles/490518) · [SQLCipher licence](https://www.zetetic.net/sqlcipher/license/). In the repo: `crates/mini-caps/src/vault.rs`, `crates/mini-store/src/lib.rs`, `docs/DISTRIBUTION.md`, `docs/PARITY_PLAN.md` § Y.

**Browser profiles (Prompt 33).** A person's history row may carry `profile: "project-<key>"`, the project profile the
visit was made in (absent = personal); an agent visit never carries one. The column is plain like the actor, so one
project's history can be listed (`GET /api/v1/history?profile=`) and cleared (`DELETE ?profile=project-<key>`) without
unsealing rows. Project profiles keep their own cookies and site storage in the engine
(`docs/design/browser-project-identities.md`).
