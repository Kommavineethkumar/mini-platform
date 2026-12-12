# mini-seal

Sealing for Mini's personal data at rest. This is the library foundation of the data-protection plan
(decision D7; `docs/design/data-protection.md`, change requests DP1, DP2, parts of DP4). It has no SQLite,
no HTTP and no host types. `mini-store`, `mini-host` and `mini-caps` (the vault) use it.

## What it provides

| Module | Provides |
| --- | --- |
| `sealer`, `envelope`, `aad` | XChaCha20-Poly1305 field sealing. Versioned envelope (`MS`, version, key id, 24-byte random nonce, ciphertext and tag), binary and text (`mini-seal:1:<kid>:<base64>`) forms. Associated data binds every value to its store, table, column, key parts and schema version, so a value moved to another row, column or table fails to open. One `OpenFailed` error for every cause. `Sealer` trait so another AEAD can be swapped in. |
| `keyring` | `keyring.json`: a root key, a data key per store (with key ids for rotation) and key slots (`os`, `recovery`, `passphrase`). Create, open, unlock by any slot, add or replace slots, rotate the OS key, rotate and retire data keys, regenerate the recovery key. |
| `osstore` | `OsKeyStore` trait; macOS Keychain, Windows DPAPI, Linux Secret Service, in-memory fake, opt-in key file. |
| `recovery`, `export` | Recovery key: 56 Crockford base32 characters with a 24-bit check, typo detection and a "did you mean" repair. Copy text, a printable sheet and a download file (D13). |
| `kdf` | Argon2id for the passphrase slot (64 MiB, t = 3, p = 1), NFKC-normalised, parameters stored and authenticated in the slot. |
| `backup` | The `.minibackup` container (DP8): magic, versioned header, 1 MiB XChaCha20-Poly1305 frames whose associated data binds the header and the frame number, a final-frame flag against truncation. `seal`, `open`, `inspect` (header only, no secret). Sealed with an Argon2id key from a passphrase or a domain-tagged hash of the recovery key. It carries opaque bytes: what is inside (the host's JSON document) is the host's business. |
| `migrate` | Resumable, batched sealing of plaintext and re-sealing after a data-key rotation, against a `RowSource` the store implements. Compare-and-swap updates, read-back verification, progress callback, serializable state. |

Rules the code enforces (each has a test): never a new key over existing sealed data (`KeyringExists`,
`KeyringMissing`, `OsKeyExists`); no silent plaintext or weak fallback (`NeedsPassphrase`); no secret in any
error, `Debug` or log line; every secret is wiped on drop; a failed write changes neither disk nor memory.

## Key hierarchy

```
OS keystore  ─ KEK_os                        ┐
recovery key ─ KEK_rec = SHA-256(tag ‖ key)  ├─ each wraps ─▶ root key (32 random bytes)
passphrase   ─ KEK_pw  = Argon2id(phrase)    ┘                   │ wraps, AAD "mini.key.v1:<store>:<kid>"
                                                                 ▼
                                             data key per store and key id ─▶ seals the records
```

**One change from the design document (§ 4):** the document wraps each data key under each slot. Here the
slots wrap a *root key* and the root key wraps the data keys. Reason: a new data key (rotation) or a new store
has to be openable by every slot, but the recovery key and the passphrase are not present when the OS slot is
used. With the root key in between, rotation never needs the recovery key and any one slot still opens
everything. The slot's associated data includes its recorded parameters (Argon2 settings, the keychain
account), so editing `keyring.json` to weaken them makes unlocking fail rather than succeed weaker.

## Threat model

Summary only; the full table is `docs/design/data-protection.md` § 3. This library protects **files at rest,
copies, backups and other accounts**. It does not protect against code running as the same person in a
session where Mini is unlocked, against an administrator, or against anything that can read Mini's memory.

| Slot / store | Protects against | Cannot protect against |
| --- | --- | --- |
| **OS slot**, macOS Keychain, app-bound (Strong) | Other user accounts; a copied profile folder, backup or synced home folder (the key is not in it); other apps of the same user, which get a prompt or a refusal | An administrator; malware injected into Mini; a person who clicks Allow; losing the signing identity (prompt once, or the Locked screen) |
| **OS slot**, macOS Keychain, open to any app (Standard, ad-hoc builds) | Other accounts; copied or backed-up profile folder | Any process of the same user (`security find-generic-password` works without a prompt) |
| **OS slot**, Windows DPAPI (Standard) | Other accounts; the blob copied to another machine or user; a stolen disk without the login password | Any process of the same user; an administrator resetting the account password (the master key is lost: use the recovery key); a domain account in a roaming profile decrypts on another PC |
| **OS slot**, Linux Secret Service (Standard) | Other accounts; copied profile folder; a stolen disk if the keyring is locked by a real login password | Any process of the same user (the API has no per-application check); a keyring with an empty password or auto-unlock gives no protection |
| **Recovery slot** | Losing the keychain entry, a new computer, a reinstall, a keychain reset | Anyone who holds the key and a copy of the data: it is a full-power slot. A photographed sheet is a breach. Regenerating the key retires the old sheet for the new `keyring.json` only; a copy of the old file plus the old key still opens what was sealed with the old data keys, so after a suspected leak also run `rotate_data_key`, `migrate::run` and `retire_data_key` |
| **Passphrase slot** | Offline guessing, when the phrase is strong: each guess costs 64 MiB and about 0.2 s of one core. Works with no OS keystore. | A weak phrase; a keylogger; shoulder surfing. Minimum 8 characters, strength is the UI's job |
| **Key file** (opt-in, Weak) | Other user accounts only | A copy of the profile folder, a backup, any process of the same user |

Also out of scope here: plaintext in swap, hibernation, crash dumps and freed SQLite pages (the host
vacuums, design § 8 and § 9), metadata that stays visible (row keys, sizes, timestamps), and what the host
does with plaintext after unsealing.

## Constant time and zeroization

* Tag verification is done inside `chacha20poly1305`/`poly1305` in constant time. The comparisons this crate
  makes on secret material (`DataKey`, `RecoveryKey` equality, the recovery check, migration read-back)
  use `subtle`.
* Every failure to open is `OpenFailed`; wrong key, wrong context and tampering are indistinguishable.
* `DataKey`, the root key, KEKs, derived keys, passphrase copies, recovery key text and unsealed plaintext are
  `Zeroizing` (or a type that zeroizes on drop). The AEAD key schedule is wiped (`chacha20poly1305/zeroize`)
  and Argon2's 64 MiB of working memory is wiped (`argon2/zeroize`). Not covered: copies made by the caller,
  by Core Foundation (`CFData`) or by the system keystores, and swap.
* No `Display` or `Clone` on `RecoveryKey`; `Debug` of every key type prints `<redacted>`.

## OS key stores

`default_os_store(profile_keys_dir)` returns the store for the build target. Features: `secret-service`
(default; Linux only) can be turned off to drop `zbus` and ~45 crates; the host then sees the keystore as
unavailable on Linux and asks for a passphrase.

| Backend | Level | Notes |
| --- | --- | --- |
| macOS Keychain (`security-framework` 3.7 + 2 FFI symbols) | Strong or Standard | Generic password, service `dev.mini.Mini.seal`, created with `SecItemAdd` (no key on a command line). `MacKeychainStore::auto()` runs `codesign -dv` on the current executable: certificate-signed gets the default creator-only ACL (Strong), anything else is created open to any app (Standard). |
| Windows DPAPI (`windows` 0.62) | Standard | `CryptProtectData`, current user, `CRYPTPROTECT_UI_FORBIDDEN`, per-account entropy, blob in `<profile>/keys/<account>.dpapi`. File handling is tested on Linux through a `BlobProtector` fake. |
| Linux Secret Service (`secret-service` 5.2) | Standard | Default collection only (never the memory-only `session` one). No service, no session bus or no default collection is `Unavailable`, which makes `Keyring::create` return `NeedsPassphrase`. |
| `MemoryKeyStore` | configurable | The host's own tests; has switches for unavailable, denied and wiped. |
| `KeyFileStore` | Weak | Never selected automatically. For headless `mini serve` when the host chooses it and says so in Settings. |

Choice of Linux crate: `secret-service` (MIT/Apache-2.0, stable 5.2.0 published 2026-08, blocking API on
`zbus`, no tokio) over `oo7` (MIT, 0.7.0 published days earlier; also covers the Flatpak portal but pulls
`ashpd` and `tokio`). Revisit `oo7` if Flatpak is decided (design § 10).
`security-framework` carries a `looking-for-maintainer` badge but is the de facto binding (about 440 million
downloads, release 3.7.0 in 2026-02); only `passwords`, the `SecAccess` type and two FFI declarations are used.

### Local macOS rebuilds

On macOS 12 or later, `git config --local mini.localSigningIdentity <certificate-SHA-1>`
enables the development helper for the repository, including linked worktrees. Use a
trusted code-signing identity, which can be self-signed. Run `Run Mini.command` or
`scripts/build.sh` after each login to register the on-demand XPC service for that GUI
session. This does not support unattended startup before login. Direct Cargo builds skip
these signing checks. Distribution packaging uses its own signing path.

To opt out, run `git config --local --unset mini.localSigningIdentity` and rebuild with
`scripts/build.sh` or `Run Mini.command`. This replaces a cached locally signed executable.
It does not revoke other signed copies, unregister the current session's helper, delete
the signing key or cached helper files, or change access to existing Keychain items.
A new item created by an ad-hoc build has Standard protection.

Keychain can check the executable's code hash even when two builds have the same self-signed
designated requirement. The helper in `~/Library/Application Support/Mini Local Build`
stays unchanged across normal rebuilds. Mini and the helper verify each other's identifiers
and signing certificate. If verification fails, the local client refuses the operation.
The helper exits after 30 idle seconds. Existing items, including the Relay
credential, may prompt separately on first access. Choose **Always Allow** only if you
trust the helper and want to grant persistent access to that item. Changing the helper
or its certificate can require approval again. Keep the private signing key protected
and sign only trusted code.

Run `MINI_TEST_LOCAL_KEYCHAIN=1 node --test tools/local-sign.test.mjs` from the repository
root to check two different builds and an unauthorized client using a temporary item.

### What needs verification on a real Mac and a real Windows machine

macOS checks:

1. `SecItemAdd` without `kSecAttrAccess` leaves an item whose ACL trusts only the creating app (Keychain
   Access > item > Access Control), and a second program (`security find-generic-password -s dev.mini.Mini.seal -a <account> -w`) is prompted.
2. `SecAccessCreate(label, NULL, …)` passed as `kSecAttrAccess` really gives "allow all applications" (compare with an item made by `security add-generic-password -A`).
3. Verify a second local build can read the first build's item after the helper exits. Compare the actual Keychain prompts and the helper's code hash across launches.
4. The parsed `codesign -dv --verbose=4` output of the real signed and ad-hoc binaries (the parser is tested on sample text, not on the real tool).
5. Behaviour with a locked login keychain or over SSH: expected `errSecInteractionNotAllowed`, mapped to `OsAccessDenied`; and that Deny in the prompt (`errSecUserCanceled`) lands on the Locked screen.

Windows (compiled for `x86_64-pc-windows-gnu` only):

1. `CryptProtectData`/`CryptUnprotectData` round trip, and that a blob copied to another user account cannot be opened (read gives `OsAccessDenied`).
2. No prompt appears (`CRYPTPROTECT_UI_FORBIDDEN`), including from a service or a scheduled task.
3. Behaviour after an administrator resets the local password (expected: unprotect fails, recovery key works).

Linux: the Secret Service code was exercised only against "no service" (this machine has no keyring). The
conformance test in `osstore/secret_service.rs` runs automatically when a service is present; run it once
on a GNOME and a KDE desktop (`dbus-run-session -- gnome-keyring-daemon --unlock`), including the locked-collection prompt.

## Backups

`backup::seal(plain, secret, opts)` and `backup::open(file, secret)`. The header (format, version, producer,
wrap, KDF parameters, salt, chunk size) is authenticated by every frame, so changing it, reordering or dropping
frames, or cutting the file short fails with one `BackupOpenFailed`. A file with a newer `version` fails with
`BackupTooNew` before any secret is asked for. `inspect` returns `BackupInfo` (version, time, `wrap`, the
recovery key's public fingerprint) so a caller knows what to ask for. Nothing about the keyring, SQLite or the
machine is in the file: a restore re-seals the data under the new machine's keys.

## Recovery key

56 characters of Crockford base32 (`0-9 A-Z` without I, L, O, U) in 14 groups of four, in this shape (not a valid key):
`7QX3-9MBD-04KF-ZT8N-C2WH-VJ5R-A61E-YP0G-HDS7-3KMX-N94B-QTW2-8FZC-6RA1`. 256 key bits plus a 24-bit check.
Parsing ignores case, dashes and spaces and reads `O`, `I`, `L` as `0`, `1`, `1`. A wrong length, a character
outside the alphabet (with its position) and a failed check are distinct errors; `suggest_fix` offers a repair for one
mistyped character or one swapped pair when exactly one candidate passes. A mistyped character is caught with
probability 1 - 2^-24 (a test tries every single-character mistake of one key).

## Migration helper

```text
run(sealer, &mut RowSource, &mut MigrationState, &Options { batch_size: 200, mode }, &mut |state| Flow::Continue)
```

* `Mode::SealPlaintext` (first migration), `Mode::Reseal` (after `rotate_data_key`), `Mode::All`.
* A value without the `mini-seal:` prefix is plaintext; a well-formed envelope is sealed; a prefix with a
  malformed body is `damaged` and left alone, like a value that fails to open.
* The host persists the `MigrationState` JSON after each callback (the design's `core:sealMigration`) and
  gates the first run on `status().recovery_acknowledged`. After `state.is_clean()`: checkpoint the WAL,
  `VACUUM`, then `retire_data_key` for a rotation.
* `tests/sqlite_migration.rs` shows a `RowSource` over SQLite, a kill in the middle, a resume, and the
  absence of the marker text in the database file and WAL after `VACUUM`.

## Dependencies

All permissive; none is new to the workspace except where marked. Versions are those in `Cargo.lock`.

| Crate | Version | Licence | Used for |
| --- | --- | --- | --- |
| `chacha20poly1305` | 0.11.0 (feature `zeroize`) | Apache-2.0 OR MIT | the AEAD (already used by the vault) |
| `argon2` | 0.6.0 (feature `zeroize`) | MIT OR Apache-2.0 | passphrase KDF (already used by the vault) |
| `rand` | 0.9.5 | MIT OR Apache-2.0 | `OsRng` for keys and nonces |
| `sha2` | 0.10.9 | MIT OR Apache-2.0 | recovery KEK, check, fingerprint |
| `subtle` | 2.6.1 | BSD-3-Clause | constant-time comparisons |
| `zeroize` | 1.9.1 | Apache-2.0 OR MIT | wiping |
| `base64`, `serde`, `serde_json`, `thiserror` | 0.22.1, 1.0.229, 1.0.154, 2.0.21 | MIT OR Apache-2.0 | encoding, keyring file, errors |
| `unicode-normalization` | 0.1.26 (new; with `tinyvec`) | (MIT OR Apache-2.0) AND Unicode-3.0 | NFKC for passphrases |
| Linux, feature `secret-service`: `secret-service` | 5.2.0 (new) | MIT OR Apache-2.0 | Secret Service client; brings `zbus` 5.19.0 (MIT), `aes` 0.9.4, `cbc` 0.2.1, `hkdf` 0.13.0, `sha2` 0.11.1, `async-io` and friends (about 45 crates) |
| macOS: `security-framework`, `security-framework-sys`, `core-foundation` | 3.7.0, 2.17.0, 0.10.1 (new) | MIT OR Apache-2.0 | Keychain |
| Windows: `windows` | 0.62.2 (same as `mini-desktop`) | MIT OR Apache-2.0 | DPAPI |
| dev: `tempfile`, `rusqlite` | workspace | | tests |

Audit, 2026-11-07: none of these versions is yanked (crates.io); the RustSec package pages list no advisory
for `chacha20poly1305`, `poly1305`, `argon2`, `zeroize`, `subtle`, `secret-service`, `zbus`, `aes`; the
advisories on `security-framework` (RUSTSEC-2017-0003) and `windows` (RUSTSEC-2022-0008) are fixed in versions
far below the ones used. `cargo-deny` and `cargo-audit` are not installed on this machine, so
`cargo deny check` has not been run: licences were compared with `deny.toml` by hand
(`cargo metadata`, normal dependencies on Linux: MIT, Apache-2.0, BSD-3-Clause, Zlib, Unlicense/MIT, Unicode-3.0,
all on the allow-list). Binary size impact was not measured (nothing links the crate yet).

## Argon2id timing (this machine, release profile, 2 shared cores)

`cargo run --release -p mini-seal --example kdf_bench --no-default-features`

| Setting | Median |
| --- | --- |
| 19 MiB, t = 2 (vault today, OWASP minimum) | 28 ms |
| 32 MiB, t = 3 | 72 ms |
| **64 MiB, t = 3, p = 1 (chosen)** | **208 ms** |
| 64 MiB, t = 4 | 254 ms |
| 128 MiB, t = 3 | 415 ms |
| 256 MiB, t = 3 | 930 ms |

## Tests

```sh
cargo test -p mini-seal                                 # unit tests, tests/sqlite_migration.rs, doctest
cargo check -p mini-seal --target x86_64-pc-windows-gnu --tests
CC_aarch64_apple_darwin=/tmp/fakecc/cc.sh cargo check -p mini-seal --target aarch64-apple-darwin --tests
```

`/tmp/fakecc/cc.sh` is a stub C compiler (it writes an empty object) so build scripts do not need a macOS
toolchain; it is only for `cargo check`.

## Known limits

* Single process: `keyring.json` is written atomically but not locked; the host must be the only writer.
* Blocking: Argon2id and the keystores block and can show a system prompt. Call from `spawn_blocking`.
* Text values only (`kv`, `activity`, `requests` columns). A binary column would use `seal_bytes` and a
  `RowSource` variant; none is needed today.
* The root key never changes. Re-keying it would need every slot's secret at once; revoke a leaked recovery
  key by regenerating it and rotating the data keys instead (see the threat-model table).
