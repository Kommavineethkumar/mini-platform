# App distribution: apps shipped separately from the binary, signed, served from a CDN (design)

Written 2026-11-08 after the owner's decision D34, and updated the same day with the owner's answers to Q1-Q8 (D35, § 11) ("We need to distribute them also separately via CDN later on. First-party apps as well."). **Design only and not scheduled** ("later on"): no code, manifest, test or workflow was changed and nothing was committed. I read `docs/design/app-kinds.md` §§ 5, 11 (AK5, AK6, AK22, AK23), `docs/DECISIONS.md` (D12, D14, D15, D24-D33), `docs/CONTRACT.md` §§ 1, 3.6 (engine trust, ER1), `docs/DISTRIBUTION.md`, `docs/RELEASING.md` ("Update strategy"), `docs/PARITY_PLAN.md` rows R1-R9 and BL8, `docs/PORTAL_API.md`, `crates/mini-host/src/{apps,updates,listing}.rs` and `tools/pack-apps.mjs`. External facts come from the linked primary pages, read 2026-11-08 and paraphrased; where a page did not say something I write "not verified" (§ 12). Prices change: re-check before signing a contract.

## 0. Summary

| Question | Recommendation |
| --- | --- |
| Shape | A **signed catalogue** (TUF-style, slimmed): `root.json` (offline, 2 of 3 keys, compiled into the binary) delegates to a `catalog` key (signs `index.N.json`) and a `timestamp` key (re-signs a tiny `timestamp.json` every 6 hours, 72 h expiry). Packages are immutable files named by their SHA-256 |
| Where it lives | Object storage plus CDN on **one domain**; first choice **Cloudflare R2 behind a custom domain** (no egress fee); the design uses only static GETs, so the provider can be swapped by changing one URL in `root.json` |
| What the binary keeps | A **seed of 3 apps: Agent, Browser, Notes** (owner's choice, D35; 364 KB, 25% of today's embedded 1.43 MB), the root key, and a signed seed index. A `full-offline` build keeps all 13 (today's behaviour) for air-gapped installers and for tests |
| Install and update | The host (Rust) fetches and verifies; apps and the shell never talk to the CDN. Everything lands in the existing AK6/AK23 machinery: same icon, click to update, permission review, 24 h probation and rollback. The CDN is one more catalogue source, `source: "cdn"` |
| Kill switch | Per version `status: ok \| yanked \| blocked` and per app `minSafe` in the signed index; `blocked` disables an installed copy (VS Code does the same for removed malicious extensions) |
| Orgs | The portal either **mirrors** Mini's signed files verbatim (clients still verify Mini's signatures) or serves a **curated index signed by the portal key**, whose fingerprint travels in the invite link. Air-gapped orgs import a signed bundle |
| Cost | About USD 0 to 25 a month at 100,000 users on any of the four providers (§ 4.6); money is not the deciding factor, operations and privacy are |
| Deltas | No. At 40-300 KB per package they would cost more engineering than bandwidth (§ 4.5) |
| Biggest side benefit | Engine-pack pins (ER1) go stale after 42 days and today only a new binary can refresh them; the CDN fixes that without a Mini release (DIST14) |

| What exists today (checked in the repository) | Consequence for this design |
| --- | --- |
| 13 packages, **1,434,490 bytes** (largest Editor 297 KB, smallest the Chromium pack 39 KB, mean 110 KB) plus `catalog.json` 191,980 bytes (26 KB gzipped, because it embeds full manifests), all `include_dir!`-ed (`apps.rs` `LOCAL_PACKAGES`) | The embedded set is about 6% of the "binary under 25 MB" target (DISTRIBUTION.md), so **size is not the reason to move apps; release cadence is** |
| `updates.rs` already does offers, `click`/`auto-safe`/`off`, the 12 h delay, review on new permissions, a 24 h probation with the old version kept, rollback, history, pins and org `apps.autoUpdate`; catalogue sources are the bundled one and portals | DIST adds a source; it does not replace any of this |
| `.minipkg` identity is the SHA-256 of the archive; the host checks it. `signature.json` is "later" (CONTRACT § 1, PARITY R5 `missing`). No package-signing code exists. (Update 2026-11-20: `ed25519-dalek` is now a workspace dependency, used by portal federation in `crates/mini-portal/src/federation/{keys,sign}.rs`; DIST1 can reuse it.) RELEASING.md says the update key uses "the same primitive the `.minipkg` format already uses"; that is not true today | DIST1 and DIST3 build the one shared verifier that R2 (binary updater) and R5 (package signatures) also need. Correct that sentence when this is built |
| `minHost` is checked at install against the **product version** (`apps.rs` line 107); there is no upper bound | Needs a host API range (DIST6), or one Mini release breaks old apps and one app breaks old Mini |
| `tools/pack-apps.mjs` is deterministic (sorted entries, fixed times, level-9 deflate) | CI can prove "same source gives same bytes" before signing |
| The portal stores `package_versions(sha256, blob_key)`, lets the operator block a version everywhere, and lists per scope | Mirror and curated-index modes reuse it (DIST11) |
| The repository and its releases are private (D15); licence Apache-2.0 (D14); no domain yet (`mini.invalid` placeholders, RELEASING.md) | Owner answered Q7 (D35): public read, so first-party app code becomes world-readable before the repository is public |

## 1. Goals and non-goals

| Goals | Non-goals |
| --- | --- |
| Ship a fixed or improved first-party app without a binary release, and a binary fix without re-shipping apps | Third-party or public developer publishing to the CDN (D26: the owner is the only publisher of the global catalogue) |
| Verify before install: a CDN, a mirror or a network attacker cannot make Mini install an app Mini's owner did not sign | Replacing platform code signing of the binary (R1) or the binary updater (R2); DIST shares its crypto and feed shape, nothing more |
| Work offline: first run, the Library and installed apps never need the network | Telemetry (none, D35), per-user analytics, install counting by identity, A/B experiments |
| Keep AK6/AK23 behaviour exactly: click to update, no silent update by default, review on added permissions, rollback | Server-side push of updates (always pull; the host decides) |
| Staged rollout, channels (stable at launch, beta later), a kill switch for a bad version | Binary deltas, p2p distribution, a custom update protocol beyond static files |
| Orgs and air-gapped sites can run with zero direct contact with Mini's CDN | A CDN that serves anything dynamic (no query strings, no cookies, no accounts) |
| Same trust model for the Chromium engine pack manifest; the large engine artifact stays upstream (CONTRACT § 3.6: "Mini never re-hosts it") | Moving org/team apps to the CDN: they stay on the portal (D26) |

## 2. What comparable products do

| Product | Distribution | Integrity and signing | Take-away for Mini |
| --- | --- | --- | --- |
| **VS Code Marketplace** ([security and trust, Jun 2025](https://developer.microsoft.com/blog/security-and-trust-in-visual-studio-marketplace/); [runtime security](https://code.visualstudio.com/docs/configure/extensions/extension-runtime-security)) | Central marketplace; malware scans on publish, rescans, sandbox runs; removed extensions are blocked in clients and force uninstall | The **marketplace signs every extension at publish**; VS Code verifies at install. Publisher-signing for third parties is planned, not required | Server-side signature at publish plus install-time check is the norm; a **block list that reaches installed copies** is the kill switch to copy |
| VS Code enterprise ([extensions](https://code.visualstudio.com/docs/enterprise/extensions), [private marketplace](https://code.visualstudio.com/blogs/2025/11/18/privatemarketplace)) | `AllowedExtensions` policy by publisher/id/version; a private marketplace can rehost public extensions, "including air-gapped"; VSIX files can be pre-placed | Local VSIX allow-rules trust the id inside the file, not its origin | Orgs want allow-lists, pins and rehosting: matches D4/AK6 policy keys and the portal mirror |
| **Raycast Store** ([publish](https://developers.raycast.com/basics/publish-an-extension)) | Extensions are pull requests to one public GitHub repository, reviewed by Raycast, "automatically published" on merge | Not described (not verified) | A review gate plus one repository is a publishing model, not a transport; Mini's first-party flow is the same idea with CI instead of a PR |
| **JetBrains Marketplace** ([signing](https://plugins.jetbrains.com/docs/intellij/plugin-signing.html), [custom repositories](https://plugins.jetbrains.com/docs/intellij/custom-plugin-repository.html)) | Marketplace plus self-hosted `updatePlugins.xml` (id, https url, version, `since-build`/`until-build`) | **Double signing**: author signs, Marketplace signs again (key in AWS KMS); IDE warns on unsigned or revoked; custom repositories are not re-signed, orgs add their own trusted certificate | Build-range fields (`since/until`) are exactly the host API range of DIST6; "author signs and the store re-signs" is the portal re-sign model; trust anchors for org repositories are added by the admin |
| **Chrome / Edge** ([self-hosting](https://developer.chrome.com/docs/extensions/mv3/linux_hosting)) | `update_url` returns an XML (appid, `codebase` https URL, version, optional min browser version); checks "every few hours" | New `.crx` must be signed by the **same private key** as the installed one; no cookies sent on update checks; but the check puts the extension id and version in the query | Key continuity per app is a cheap extra check (DIST3); and the query string is the privacy mistake to avoid (§ 4.4) |
| **Homebrew bottles** ([bottles](https://docs.brew.sh/Bottles)) | Precompiled tarballs built by CI, uploaded to GitHub Packages; `root_url` can point a tap elsewhere | `sha256` per OS tag lives in the formula; a missing or wrong checksum means "do not use the bottle"; `rebuild` numbers fix a bottle without a new version | A hash in signed metadata, fail closed; a `rebuild`-like field is not needed because Mini versions are immutable and a fix is a new version |
| **Flatpak / OSTree** ([OSTree repo](https://ostreedev.github.io/ostree/repo/), [formats](https://ostreedev.github.io/ostree/formats/)) | Content-addressed SHA-256 objects; an HTTP-served `archive` repo; a `summary` file lists refs and static deltas | The summary can be GPG-signed; with pinned TLS it gives end-to-end verification; deltas are verified through the signed summary; the delta format is "an implementation detail" | Addressing by hash and one signed summary is our index; deltas matter at GB scale, not here |
| **npm** ([provenance](https://docs.npmjs.com/generating-provenance-statements), [registry signatures](https://docs.npmjs.com/about-registry-signatures)) | Registry tarballs addressed by name and version | Registry signs `name@version:integrity` (ECDSA P-256, public keys listed at a `/-/npm/v1/keys` endpoint with `expires`); provenance attests the CI build via Sigstore and a transparency log, and "does not prove a package is free of malicious code" | Sign **name, version and hash together**; keys carry an expiry; add build provenance as evidence, not as the trust anchor |
| **TUF** ([specification](https://theupdateframework.github.io/specification/latest/)) | Metadata files `root`, `targets`, `snapshot`, `timestamp` | Root, targets, snapshot keys offline; timestamp key online and re-signed often, "its compromise poses minimal risk"; root N+1 must be signed by thresholds of root N **and** N+1; versions never decrease (rollback); every file has `expires` (freeze); hashes chain timestamp, snapshot, targets (mix-and-match) | The design below is TUF with two simplifications (§ 3.1) |
| **Sigstore / cosign** ([overview](https://docs.sigstore.dev/cosign/signing/overview/)) | Not a distribution system | Keyless: short-lived certificates tied to an identity, signing events in a public transparency log; its own roots are distributed with TUF | Use as **provenance evidence** next to a package; do not make the host depend on Rekor or Fulcio (offline use) |
| **Tauri updater** ([plugin](https://v2.tauri.app/plugin/updater/)) | Static JSON on GitHub Releases or S3, or a dynamic endpoint; version compared, update only if greater | Signature mandatory and cannot be disabled; the public key is in the app config | Same as RELEASING.md's feed: static file, mandatory signature, key in the binary |

## 3. The signed catalogue

### 3.1 Roles (TUF, adapted to Mini's scale)

| TUF role | Mini role | Key | Signs | Expiry | Differences from TUF and why |
| --- | --- | --- | --- | --- | --- |
| root | `root` | 3 Ed25519 keys, **threshold 2**, kept offline | `N.root.json`: which keys hold which role, thresholds, CDN base URL | 12 months (re-signed yearly even with no change) | As TUF, including the rotation rule |
| targets + snapshot | `catalog` | 1 Ed25519 key in CI, in a protected environment that needs a human approval | `index.N.json`: every app, version, hash | 90 days | **Merged.** Snapshot exists to stop mixing files from different moments; with one index file there is nothing to mix. Online instead of offline because CI must sign each release. Cost: a stolen CI key can publish until root revokes it (§ 3.3) |
| timestamp | `timestamp` | 1 Ed25519 key on a scheduled job (separate from `catalog`) | `timestamp.json`: number, expiry, hash and URL of the current index | 72 hours, re-signed every 6 hours | As TUF; it cannot publish an app, only point at an index the `catalog` key signed |
| (none) | `binary` | separate key (BL8) | the binary updater feed (R2) | per feed | Same root file and tooling, **different key**: the blast radius of a binary key is code execution outside the sandbox |

Files are signed as served: a detached `.sig` over the exact bytes (a JSON list of `{keyid, sig}`), not canonical JSON, so no canonicalisation bug can make two parsers disagree. Names that never change meaning are immutable: `N.root.json`, `index.N.json`, `index.N.json.sig`. Only `root.json` (alias of the newest root) and `timestamp.json` are overwritten. Upload order is index first, timestamp last (TUF's "consistent snapshot").

### 3.2 Files

| File | Size now (estimate) | Cache | Content |
| --- | --- | --- | --- |
| `timestamp.json` and `.sig` | under 1 KB | 60 s | `{schema, version, expires, index: {version, sha256, size, url}}` |
| `index.N.json` and `.sig` | 13 apps: 18.5 KB raw, 5.9 KB gzipped (measured on a slim projection of today's `catalog.json`); 100 apps about 45 KB gzipped | immutable | below |
| `N.root.json`, `root.json` | 1-2 KB | immutable, alias 300 s | roles, keys, thresholds, `base` URL, `expires` |
| `apps/{appId}/{version}/{sha256}.minipkg` | 40-300 KB | immutable | the package, byte-identical to what `pack-apps.mjs` writes |
| `apps/{appId}/{version}/listing/{sha256}.{png\|webp}` | up to 2 MB each | immutable | a screenshot, extracted from the package at publish time; its hash is in the index, so it is covered by the signature, and the package still carries the original (D30) |

```jsonc
// index.42.json (the signed bytes; index.42.json.sig is detached)
{
  "schema": "mini.catalog/1", "version": 42,                 // integer, +1 per publish, never reused
  "generated": "2026-11-20T09:00:00Z", "expires": "2027-02-18T09:00:00Z",
  "apps": {
    "dev.mini.notes": {
      "publisher": "mini", "kind": "app", "name": "Notes", "category": "productivity",
      "minSafe": "1.2.0",                                    // anything lower is blocked (kill switch, § 5.4)
      "versions": [                                          // newest first; at most 3 stable + 1 beta + yanked ones still above minSafe
        { "version": "1.3.0", "channel": "stable", "status": "ok", "rollout": 0.25,
          "sha256": "…64 hex…", "size": 74112, "url": "apps/dev.mini.notes/1.3.0/<sha256>.minipkg",
          "hostApi": ">=1.4.0 <2.0.0", "minHost": "0.2.0", "published": "2026-11-20T08:50:00Z",
          "summary": "Quick notes for each workspace.", "keywords": ["notes"], "whatsNew": "Tables in notes.",
          "permissions": [{ "id": "storage.kv", "reason": "Keep notes" }],        // review lines; re-derived from the package at install and must match
          "provides": [], "consumes": [], "extends": [], "widgets": [],            // what AK5/AK8 need to show an uninstalled app
          "screenshots": [{ "file": "screenshots/home.png", "alt": "Notes list", "sha256": "…", "size": 88123,
                            "url": "apps/dev.mini.notes/1.3.0/listing/<sha256>.png" }] }
      ] }
  },
  "packs": { "dev.mini.engine.chromium": { "…": "same shape; artifacts stay at the upstream URLs in the manifest" } }
}
```

### 3.3 Keys: rotation, revocation, compromise

| Event | What happens | Time to recover |
| --- | --- | --- |
| Routine `catalog` or `timestamp` rotation (yearly, or on staff change) | Root N+1 lists the new key and drops the old one; clients walk `N+1.root.json`, `N+2.root.json`, ... (each signed by thresholds of the previous and the new root) before reading anything else; walk is capped at 16 steps per refresh | Hours (offline ceremony) |
| `catalog` key stolen | Same as above, plus `minSafe` bumps and `blocked` flags in the first index signed with the new key. Until then an attacker can publish a malicious version; they cannot add permissions silently (the review dialog still appears), but a version with the **same** permissions as the installed one is accepted, and `auto-safe` installs it after the 12 h delay. Mitigations: protected CI environment with required reviewer; `rollout` and the delay give a window; reproducible pack check (§ 6) | Hours. With policy `click` nothing installs without a click; with `auto-safe` the 12 h delay is the window to notice and block |
| `timestamp` key stolen | Attacker can freeze (replay an older valid index) for at most 72 h; cannot publish. Rotate through root | Hours |
| One of three root keys lost | Threshold 2 of 3 still works; rotate to a new third key in root N+1 | Days, no urgency |
| Two root keys stolen | Attacker can issue root N+1 for clients that have not yet seen a root N+1 from the owner. Recovery is a **new binary** with a new embedded root, which is why the binary also embeds a pre-committed "next" root key set (same idea as the "current and next" key in RELEASING.md) | Days, needs a Mini release |
| All root keys lost | Same as above with the pre-committed next set | Days |
| Root expired (nobody re-signed) | Host keeps running installed apps, stops CDN installs and updates, and shows "Mini's app signing needs an update: update Mini". Never silently ignores expiry | n/a |

The host trusts **only keys named in the newest verified root**, never a key found in an index. Root keys are generated and stored offline by the owner (BL8 is the same ceremony for the binary key; do both on one day).

### 3.4 Rollback, freeze and mix-and-match

| Attack | Defence in the host |
| --- | --- |
| Rollback (serve an old index with a known bug) | The host stores the highest `timestamp.version` and `index.version` it has verified per source (a `kv` row), and the embedded seed index version is the floor on first run. Lower numbers are refused. A **version** below the installed one is never offered; going back is only the existing rollback (history) |
| Freeze (stop updates, hide a fix) | `expires` is checked against the clock at the start of each refresh. An expired timestamp means "cannot verify freshness": no CDN installs or updates, installed apps untouched. The UI separates "offline" (no connection) from "update data is stale" (connected but expired, a possible freeze), and the Library shows "last checked 3 days ago" |
| Mix-and-match (new index with an old timestamp, or a package for another version) | Timestamp carries the index hash and size; the index carries each package's hash and size; the manifest inside the package must equal the index entry's `id`, `version` and permission lines; any mismatch is `conflict` with `detail.reason: "catalog_mismatch"` |
| Same version, different bytes | A version is immutable: once an index showed `(app, version, sha256)`, a later index with a different hash for it is refused and logged as an alarm. Same check between the embedded seed and the CDN |
| Clock set back | Rollback numbers do not depend on the clock; only expiry does. A clock set forward only makes the host stricter. Clock far in the past is ignored for expiry only when the stored `lastVerifiedAt` is later (monotonic floor) |

### 3.5 What the host does before it installs from the CDN

| Step | Check | Failure |
| --- | --- | --- |
| 1 | Load newest root (walk the chain, § 3.3); check thresholds and `expires` | stop; keep cached state |
| 2 | Fetch `timestamp.json` and `.sig`; verify with the `timestamp` key from root; expiry; version `>=` stored; if equal, nothing new | stop |
| 3 | Fetch `index.N.json` (if new); size and SHA-256 equal the timestamp's; signature by the `catalog` key; expiry; version `>=` stored; schema | stop |
| 4 | Pick the version: channel allowed for this person or org, `status: ok`, `hostApi` contains this binary's API version, `rollout` bucket (§ 5.3), not below `minSafe`, pin respected | "no compatible version" shown with the reason |
| 5 | Download `url` (must be under `base`, https, no redirect to another host), with Range resume; stop at `size`; SHA-256 equal | delete the `.part` file; `phase: "error"` |
| 6 | `signature.json` in the package, if present, verifies (§ 3.6); first-party ids (`dev.mini.*`) **require** it from DIST3 on | refuse |
| 7 | Existing `parse_package` checks (zip paths, listing rules, `minHost`, manifest schema) plus index equality (id, version, kind, permission lines) | refuse |
| 8 | Existing flow: permission diff, review if anything is added (AK6), start check, probation, history | as today |

### 3.6 Package signatures by publisher class (D26)

`signature.json` inside the package, per CONTRACT § 1 and R5, signs a **content digest** (SHA-256 over the sorted list of `path` and file hash of every entry except `signature.json`), not the archive hash, because a file cannot contain a signature over the archive that contains it. A package that is copied by USB, mirrored or attached to a bug report therefore still verifies with no index.

| Class | Where it is published | Signed by | Host verifies against | Library "Provenance" line (AK5) |
| --- | --- | --- | --- | --- |
| First-party (global, owner only) | CDN, and the embedded seed | `catalog` key via the index, **and** `signature.json` by the same key | embedded root | "Signed by Mini" |
| Organisation (admin approved, D26/AK22) | Portal | portal org key signs an **approval record** `{appId, version, sha256, approvedBy, approvedAt, scope}` and the portal index; the author's key in `signature.json` is optional | portal key pinned at connect (§ 3.7) | "Approved by <org> on <date>" |
| Team (shared by a member, no approval) | Portal, team shelf | portal key signs the index entry; the package carries the author's `signature.json` if the author has a key | portal key | "Shared by <member>, not reviewed" |
| Personal, dev scope | Local | none | none (today's behaviour) | "Not signed" |

Rules: ids in the reserved namespace `dev.mini.*` are accepted from a portal **only with a signature that verifies under Mini's root** (a mirrored copy), otherwise only from the CDN, the seed or dev scope.

**Status of the impersonation gap: closed for the namespace, signing still pending.** The gap that used to be described here (`takeover_of` compared the self-declared `publisher.id` and treated the bundled catalogue `local` and every `portal:*` as one source class, so an org package declaring publisher `mini` and id `dev.mini.notes` was not stopped) is fixed in code, and the rule is **source-bound**: what decides is where a package came from, never what its manifest says about its publisher. `apps::is_first_party_source` is the single place that names first-party sources (today only the bundled catalogue, `local`); `check_namespace` runs at install, at confirm and at update and refuses a `dev.mini.*` app id or publisher id from any other source with `403 reserved_namespace`; an update must come from the source the install came from, else `409 source_changed`; `source_class` makes every non-first-party source its own class; `quarantine_namespace_violations` turns off, with a Library notice and no data loss, any older install that breaks the rule; the portal refuses to publish the namespace to anyone but its operator; a developer-mode link (`/dev/link`) or a file claiming the namespace needs a host started with `--dev` and is recorded as source `dev`, never first party (`docs/CONTRACT.md` "Catalogue and install"; tests `apps/namespace_tests.rs` and `tests/namespace.rs`). **Still pending: package signing and the CDN (DIST3, DIST1-DIST2).** A mirrored copy of a first-party package in a portal, signed under Mini's root, cannot be accepted yet because nothing verifies a signature; until DIST3 the bundled catalogue is the only first-party source, and a portal copy of a Mini id is shown as a mirror and never installed or offered as an update. When the CDN catalogue lands, `cdn` joins `is_first_party_source` only for packages that verify under the root key. A new version of an app must be signed by the key that signed the installed one unless the index announces a key change signed by root or the portal key (Chrome's same-key rule, adapted).

### 3.7 Portal as mirror and re-signer

| Mode | What the portal serves | Who the client trusts | Use |
| --- | --- | --- | --- |
| **Transparent mirror** (default for first-party) | Byte-identical copies of `root`, `timestamp`, `index`, `.sig` and packages fetched from the CDN | Mini's embedded root. The portal can be fully untrusted for these files | Orgs that want one egress point, caching, or an allow-listed proxy |
| **Curated index** | Its own `index.M.json` signed by the **portal key**: the org's subset of first-party apps (allow-list, pinned versions, channel locks) plus org and team apps, each first-party entry carrying `upstream: {indexVersion, sha256}` | The portal key, pinned at connect | Orgs that pin versions, delay rollouts, or add their own apps. Policy `apps.trustMirror: "mini" \| "portal"` decides whether the host also checks Mini's signature when it can |
| **Air-gapped bundle** | `mini portal import-bundle <dir>` takes a folder exported on a connected machine (`root`, `index`, packages, signatures) and the portal re-signs a fresh timestamp itself, so freeze protection works without Mini's 72 h timestamp | The portal key; the bundle is also verified against Mini's root on import | Sites with no route to the internet |

The portal key is generated on first start; its fingerprint is shown in the admin UI and **embedded in invite links** (the portal makes them), so the client pins it with no trust-on-first-use. A changed key needs the admin to publish a signed "key change" record or people to reconnect. Org policy `apps.cdn: "direct" \| "portal-only" \| "off"` decides whether clients may contact Mini's CDN at all.

**Status of § 3.7 (Prompt 48).** *Built:* a smaller form of the air-gapped bundle. `mini portal import-bundle DIR --trusted-key HEX --operator EMAIL [--data DIR]` verifies a signed bundle (`bundle.json`, `bundle.json.sig`, `packages/`) and puts its packages into the Portal's Public catalog; it refuses a broken signature, a bundle that needs a newer Mini, a missing or altered package, an expired bundle and a superseded one, and says why (`GET /catalog/bundle`, shown on the Catalog screen with each app's origin). A clean client discovers, installs and upgrades from that Portal alone (`crates/mini/tests/private_catalog.rs`, `tools/e2e/private-catalog.e2e.mjs`). *Not built:* the bundle is checked against a key the operator passes by hand, because Mini's root key does not sign bundles until DIST1-3 exist, so there is no "also verified against Mini's root" step; the folder is not `root` + `index` + signatures but the bundle format above; the Portal does not re-sign a timestamp; the transparent mirror, the curated index, `apps.trustMirror` and `apps.cdn: "portal-only"` do not exist, and the host still reads the first-party catalog from the CDN unless a deployment blocks it. Zero-CDN is not the default.

## 4. CDN layout, privacy, downloads and cost

### 4.1 Layout and headers

| Path (under `https://apps.<domain>/v1/`) | Cache-Control | Notes |
| --- | --- | --- |
| `timestamp.json`, `timestamp.json.sig` | `public, max-age=60` | The only hot, mutable file; 60 s at the edge absorbs polling bursts |
| `root.json` | `public, max-age=300` | alias of the newest root |
| `{N}.root.json`, `index.{N}.json`, `.sig` | `public, max-age=31536000, immutable` | Changes get a new name. [RFC 8246](https://www.rfc-editor.org/rfc/rfc8246.html): `immutable` is for fingerprinted or versioned URLs |
| `apps/{appId}/{version}/{sha256}.minipkg`, `listing/...` | `public, max-age=31536000, immutable` | Bytes named by their hash can never change, so no purge is ever needed (except takedown, § 5.4) |
| every response | `Accept-Ranges: bytes`, `ETag`, `X-Content-Type-Options: nosniff`, `Content-Type: application/octet-stream` for packages; no `Set-Cookie`, no CORS (the host fetches, not a web page) | |

Providers: Cloudflare custom domains work with Cloudflare Cache, but by default only certain file types are cached, so a cache rule is needed for `.minipkg`, `.json` and `.sig` ([R2 public buckets](https://developers.cloudflare.com/r2/buckets/public-buckets/)); the `r2.dev` URL is rate-limited and "for development only", so use a custom domain.

### 4.2 Mirrors and fallbacks

| Layer | Behaviour |
| --- | --- |
| `base` in `root.json` | One primary URL and an ordered list of fallbacks (a second provider, or `github.com/OWNER/REPO/releases/download/...` once the repository is public). The host tries the next only on a network error or a 5xx, never on a signature failure |
| User/org override | Setting `apps.catalogBase` (and org policy) replaces `base` with a mirror; signatures still decide trust |
| Package vs index host | Packages must be under `base` or a listed fallback; an index cannot point a download at a new host |
| Cache on disk | The last verified root, timestamp, index and every downloaded package stay in the profile; offline Library shows them with their age |

### 4.3 Resumable downloads

Reuse the engine downloader (CONTRACT § 3.6 "Downloads"): `.part` file, HTTP `Range` plus `If-Range` with the ETag, restart when the server ignores `Range`, check `size` then SHA-256 before unpacking, delete on mismatch. For 40-300 KB packages resume rarely matters; it matters for a future 50 MB pack, and costs nothing because the code exists.

### 4.4 Privacy

| Rule | How it is met |
| --- | --- |
| No per-user identifier in any request | Static GETs, no query string (Chrome's update check puts the extension id and version in the query; do not copy that), no cookies, no account, no install id. The host fetches the **whole index** for everyone, so the CDN cannot tell which apps a person has installed from index traffic |
| Little to learn from the connection | Fixed `User-Agent: Mini` (no version, no OS), HTTP/2 or 3, no custom headers. The CDN still sees an IP address and which package files were fetched: that is inherent, and why the portal-only policy and a proxy exist |
| Install counts without tracking | No telemetry from the host (D35); provider-side, per-file download counts from the CDN's aggregate analytics give "downloads per app version"; no logs with IPs are kept beyond the provider's minimum (to configure per provider; not verified for each) |
| Rollout buckets | A random number stored locally and never sent; the host compares it with `rollout` (§ 5.3), so the server learns nothing about who is in which stage |
| Poll timing | Timestamp checks at start and about every 6 hours with +/-20% jitter, so a release does not create a thundering herd and the pattern is not a fingerprint |
| Optional proxy | `apps.cdn: portal-only` or `apps.catalogBase` sends everything through the org; the system proxy settings are honoured |
| Test | An integration test captures the requests of a full refresh and install and fails on any query string, cookie, `Authorization`, or header outside an allow-list (DIST13) |

### 4.5 Delta updates: not worth it

| Measure | Value |
| --- | --- |
| Mean / largest first-party package | 110 KB / 297 KB (Editor) |
| A delta must diff the unpacked tree, because a zip of compressed files shares few bytes between versions | A tool, a patch format, a verifier path, and a fallback to the full file: M-L work, plus a new class of bugs in the trusted install path |
| Saving per update at, say, 60% | 66 KB per app update; at 100,000 users and 6 apps a month that is 40 GB, worth about USD 0 on R2 and USD 0.4 on Bunny (§ 4.6) |
| OSTree's own delta format is called "an implementation detail" and exists for GB-scale trees | Not a model for 100 KB files |
| **Decision** | No deltas. **Revisit when** the 90th-percentile package passes 20 MB, or monthly egress passes 5 TB. Keep packages small instead (the 50 MB cap stays; the Library warns above 5 MB) |

### 4.6 Bandwidth and cost

Model (estimates, all assumptions stated): each person keeps 6 apps and each gets about 1 update a month (6 x 110 KB = 660 KB); also 120 timestamp polls (4 a day, about 1 KB each with headers = 120 KB), 4 new indexes (about 10 KB gzipped = 40 KB), 0.5 new installs (55 KB) and Library screenshots (300 KB on average). That is about **1.2 MB and 140 requests per person per month**. A launch month adds about 0.66 MB per new person.

| Users | Egress / month | Requests / month | Cloudflare R2 + custom domain | AWS S3 + CloudFront | Bunny CDN | GitHub Pages / Releases |
| ---: | ---: | ---: | --- | --- | --- | --- |
| 1,000 | 1.2 GB | 0.14 M | USD 0 (free tier) | USD 0 within the always-free 1 TB and 10 M requests; list rate about 0.24 | USD 1 minimum | within limits |
| 10,000 | 12 GB | 1.4 M | USD 0 | USD 0; list rate about 2.4 | USD 1 (0.12 at EU/NA rate) | within the 100 GB soft limit |
| 100,000 | 120 GB | 14 M | about USD 1.4 if nothing is cached (4 M reads over the free 10 M, at 0.36 per million); egress free | about USD 4 (requests over the free 10 M); list rate about 24 (egress 0.085 per GB, 0.01 per 10,000 requests) | USD 1.2 at EU/NA rate, about 3 blended worldwide (0.01 to 0.06 per GB by region) | 120 GB passes Pages' 100 GB soft limit; Releases states no bandwidth limit |
| 100,000, packages 10x larger (stress) | 1.2 TB | 14 M | still about USD 1.4 | about USD 21 | about USD 12 to 29 | Pages not suitable |

Prices read 2026-11-08: [R2](https://developers.cloudflare.com/r2/pricing/) storage 0.015 per GB-month, Class A 4.50 and Class B 0.36 per million, 10 GB / 1 M / 10 M free, internet egress free; [CloudFront](https://aws.amazon.com/cloudfront/pricing/pay-as-you-go/) 1 TB and 10 M requests free every month, then 0.085 per GB (first 9 TB) and 0.01 per 10,000 HTTPS requests; [Bunny](https://bunny.net/pricing/cdn/) 0.01 per GB in Europe/North America, 0.03 Asia and Oceania, 0.045 South America, 0.06 Middle East and Africa, USD 1 monthly minimum; [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) 1 GB site, 100 GB soft monthly bandwidth, and not meant as free hosting for online businesses or SaaS; [release assets](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases) under 2 GiB each, 1,000 per release, no stated bandwidth cap. Storage for every version ever published stays under 1 GB (13 apps x 30 versions x 110 KB = 43 MB): free or cents everywhere.

| Provider | Fit | Concerns |
| --- | --- | --- |
| **Cloudflare R2 + custom domain (recommended)** | No egress fee, free tier covers launch, S3-compatible upload from CI, one dashboard | Needs a domain on Cloudflare (or partial CNAME); default cache rules cache only some file types (add a rule); free-plan terms for the CDN layer not re-verified |
| AWS S3 + CloudFront | Mature, KMS and IAM for the signing key if wanted, large free allowance | More parts (bucket, distribution, OAC, certificate), a billing account with no hard cap |
| Bunny | Cheapest per GB outside the free tiers, simple, storage zones with replication | A smaller company; a price per region; no free tier beyond the USD 1 minimum |
| GitHub Releases / Pages | Zero setup; Releases has no stated bandwidth cap | The repository is private (D15), so anonymous download does not work today; Pages' limits and terms; no `Cache-Control` control. Fine as a **fallback mirror** once the repository is public, not as the primary |

### 4.7 Chosen setup: R2 through a Worker, GitHub Releases as fallback, no custom domain (D39, 2026-11-20)

The owner chose Cloudflare R2 plus GitHub Releases in the public `Kommavineethkumar/mini-releases` repository, with no custom domain. This replaces the "custom domain" assumption in §§ 0, 4.1 and 4.6 until a domain is bought.

| Source | URL (`base` in `root.json`) | How | Limits and notes |
| --- | --- | --- | --- |
| Primary | `https://mini-apps.<account>.workers.dev/v1/` | A Worker of about 50 lines with an R2 binding: `GET`/`HEAD` only, maps the path to the R2 key, refuses anything outside `v1/`, sets the § 4.1 headers, passes `Range` to `R2Bucket.get(key, {range})`, answers `206`/`304`, no query strings or cookies | Workers Free allows 100,000 requests a day (Error 1027 above that, reset at 00:00 UTC). At about 140 requests per person per month (§ 4.6) that is about 20,000 people. Edge caching through the Cache API is not counted on for `workers.dev` (not verified), so assume every request is a Worker call plus an R2 Class B read (10 M a month free). Past the limit: Workers Paid, USD 5 a month with 10 M requests included, or a custom domain |
| Fallback | `https://github.com/Kommavineethkumar/mini-releases/releases/download/apps/` | One rolling prerelease, tag `apps`, never marked latest so it does not hide the binary releases. Release assets are flat, so paths become names: `apps__{appId}__{version}__{sha256}.minipkg`, `index.{N}.json`, `{N}.root.json`, `timestamp.json` and their `.sig` | GitHub states no bandwidth cap for release assets (2 GiB each, 1,000 per release; prune versions below `minSafe` and older than the last 3). Downloads redirect to GitHub's asset host, so the § 3.5 step 5 rule becomes "no redirect, except one hop from `github.com` to `release-assets.githubusercontent.com` / `objects.githubusercontent.com` for this source". Replacing `timestamp.json` is delete then upload; a 404 in between is treated as a network error. No control over `Cache-Control` |
| Staging | `https://pub-<id>.r2.dev/v1/` on a separate bucket with a **test root** | Public `r2.dev` access | Rate-limited and "not intended for production" (Cloudflare); fine for § 7 step 1 and DIST4/DIST9 tests |
| Later | a custom domain (about USD 10 a year at registrar cost) | Add it as the new first entry of `base` in root N+1 | No client change: clients follow the root chain. Keep `workers.dev` and GitHub as fallbacks |

Effects on the change requests: **DIST10** becomes the R2 bucket, the Worker (`wrangler.toml` plus source, in `tools/cdn-worker/`), its header test, and the `apps` release in `mini-releases`. **DIST9** uploads to R2 (S3 API, `If-None-Match: *`) and then to the GitHub release (token scoped to `mini-releases` Contents, as `MINI_RELEASE_TOKEN` in RELEASING.md), in the same order on both: packages, index, timestamp last. The 6-hourly **timestamp job** re-signs and uploads to both sources. It runs as a scheduled workflow, preferably in a protected environment of the private repository (it costs about 2 minutes a run, about 240 a month). **DIST5** adds the GitHub redirect allowance above. Signatures, not hosts, still decide trust, so neither `workers.dev` nor GitHub needs to be trusted.

## 5. Update flow integration

### 5.1 Where the CDN plugs in

| Existing piece | Change |
| --- | --- |
| `updates::prepared_entries` merges `local_entries()` and `portal::catalog()` | Adds `cdn_entries()` from the cached verified index. For one package the **newest compatible version across sources wins**; equal versions must have equal hashes (else tripwire, § 3.4). `source` is `"cdn"` (today the bundled set is `"local"` and portals `"portal:<id>"`); `source_class` maps `cdn` to the same class as `local` so seed-to-CDN updates are not takeovers |
| `offers()`, `decorate()`, pins, org `apps.autoUpdate`, `auto_tick()` (every 30 minutes, 12 h delay) | Unchanged. `auto_tick` only needs the refresh from § 3.5 before it runs; `fetch_update` gets a `cdn` branch |
| AK23 icon, tip "Update available - click to update", click behaviour, error chip | Unchanged. Added states: "Needs Mini 0.4 or newer" (a newer version exists but `hostApi` does not fit; link to the binary updater), "Withdrawn by Mini" (yanked or blocked, § 5.4) |
| Listing and screenshots endpoint `/api/v1/catalog/{id}/listing/...` | Serves from the bundled catalogue, then the **disk cache of CDN listing files**, then fetches them; the shell never sees a CDN URL |
| 24 h probation and rollback (`updates.rs`) | Unchanged; works because the old version's files stay for 24 h |
| First run and onboarding | Install seed apps from the binary at once; if the index is cached or fetchable within 3 seconds, install the newer CDN version instead; otherwise install the embedded one and let the normal update icon follow. Onboarding never waits on the network |

### 5.2 Channels

| Channel | Who sees it | Rules |
| --- | --- | --- |
| `stable` | everyone | default |
| `beta` | not offered at launch (D35: stable only in the UI, while the format already carries the channel). Later: a person who sets `apps.channel: beta` (per app or all), unless the org locks it | A beta never replaces stable for others; moving from beta to stable happens when stable's version is higher; no automatic downgrade (rollback is the only way back) |
| org lock | `apps.channel: stable` (policy) | an org can force stable, or pin a version (existing pins) |

Engine packs are `stable` only until ER1's staleness rules and a beta engine have a reason to differ.

### 5.3 Staged rollout

Each version has `rollout` from 0 to 1 and the host holds one random 32-bit bucket per install (created locally, never sent). A version is offered when `bucket / 2^32 < rollout`. The publisher raises `rollout` by publishing a new index (0.05, then 0.25, then 1.0) with the same package; the timestamp job makes it visible within 6 hours. `auto-safe` counts its 12 hours from the first time the host *saw* the offer, so a staged rollout and the delay add up, which is intended. A person who clicks "Check for updates" in the Library sees the version regardless of their bucket (they asked), shown with "staged rollout". Org mirrors can raise `rollout` locally.

### 5.4 Kill switch

| Tool | Effect | Latency |
| --- | --- | --- |
| `rollout: 0` on the bad version | Stops new offers; installed copies untouched | next client check: at start, then about every 6 h (the timestamp job can be run by hand at once) |
| `status: "yanked"` | Not offered, not installable; installed copies keep working; the Library shows "Withdrawn: update to X" with the update icon | next client check |
| `status: "blocked"` or app `minSafe` above the installed version | Installed copy is **disabled** with a reason (security or data loss), exactly like the portal operator's version block (`PORTAL_API`); Library offers the fixed version; an organisation admin cannot override a Mini block, a person can only reinstall a fixed one, and an organisation admin may block a version within their own organisation (D35) | next client check |
| Takedown of the file itself | Delete the object and purge; the host already refuses anything the index does not list | minutes |
| Rollback after a bad update | existing probation: a version that fails to start restores the old one with its grants | immediate |

Authority to yank or block (Q8, answered in D35): the owner for the global first-party catalogue; organisation and workspace admins for their own portal catalogue, mirror and installs. It stays a separate approval from publishing. Because the index is mutable only by publishing a new number, a block cannot be undone by replaying an old index (rollback rule).

### 5.5 Relation to the binary updater (PARITY R2, BL8)

| Aspect | Apps (this document) | Binary (R2, DISTRIBUTION.md feed) |
| --- | --- | --- |
| Metadata | `timestamp` + `index` | `binary/{channel}.json` signed by the `binary` key, same `root` and same verifier code |
| Granularity | per app | whole binary per platform |
| Compatibility | app `hostApi` range must contain the binary's `HOST_API`; the binary also ships `HOST_API_MIN`, the oldest app API it still runs | `minimumVersion`, `rollout` as already specified |
| Order | An app that needs a newer host is shown as "Needs Mini X"; the binary updater is offered first | |
| Failure | App failures never stop the binary update, and a bad binary does not touch apps | |

## 6. Publishing pipeline (first-party apps, independent of the binary)

| Stage | What it does | Fails when |
| --- | --- | --- |
| Trigger | Tag `apps/<id>/v<version>` (one app) or a manual dispatch for several; a plain merge never publishes | tag and `manifest.version` differ |
| Detect | Which `apps/*` folders and which SDK/contract files changed; unchanged apps are not republished (per-app versioning; a Mini release does not renumber apps, RELEASING.md) | version not greater than the highest published, or an already published version with different bytes |
| Build and test | `pnpm build` for the app, unit and UI tests, `mini app check`, listing rules, **host matrix**: run the app's end-to-end test against the oldest binary in its `hostApi` range and the newest | any red; a `hostApi` range the app was not tested at |
| Pack | `tools/pack-apps.mjs` (deterministic), run **twice on two runners**; hashes must match | different bytes |
| Provenance | `actions/attest-build-provenance` (already used for the binary) and an optional cosign bundle stored next to the package as evidence | n/a (not a gate) |
| Sign (protected environment, needs a human approval) | content digest -> `signature.json` -> repack; build `index.{N+1}.json` from the previous index plus the new version at `rollout: 0.05`; sign with the `catalog` key | approval missing |
| Upload | Packages and listing files first (immutable, `If-None-Match: *` so existing objects are never overwritten), then `index.N`, `.sig`, **then** `timestamp.json` last | any step; the order means a half-finished upload is invisible |
| Smoke | A clean profile on Linux, macOS and Windows runners installs the app **from the CDN** with the host built from `main`, checks the update path from the previous version, and the start check | any failure -> the release engineer sets `rollout: 0` or yanks |
| Ramp | Publishing a new index with 0.25 then 1.0 after a hold (default 24 h, shortened for fixes) | manual |
| Notes | `CHANGELOG.md` top section becomes `whatsNew` (limit 600 characters, `listing.rs`) | missing for a version with new permissions |

Org and team publishing is unchanged: the Builder's Publish and the portal's `POST /packages`, approval queue and listings (AK22). New: the portal signs approval records and its index (§ 3.6, § 3.7). An org that wants its own static host runs `mini portal export-catalog --out dir` (DIST12) and uploads the folder to any CDN; clients treat it as a curated index.

## 7. Migration from the embedded catalogue

| Step | Binary contains | CDN | Host behaviour | Reversible by |
| --- | --- | --- | --- | --- |
| 0 (today) | all 13 packages, `catalog.json` | none | embedded + portals | n/a |
| 1 Dark launch | all 13 | staging bucket with the current 13, signed with a **test root** | CDN source off by default (`MINI_APPS_CDN=staging` for developers) | env var |
| 2 Online preferred | all 13 + embedded root v1 | production, same versions | CDN source on; newer signed version wins; embedded package is the offline fallback and the floor for rollback | policy `apps.cdn: off`, or an index flag |
| 3 Independent releases | all 13 | apps released on their own cadence | normal; Mini releases stop being needed for app fixes | as above |
| 4 Shrink | **seed 3** (`seed-core`), signed seed index, optional `full-offline` build | all apps | first run offline installs the seed; others say "Connect to get more" | build flag |
| 5 Orgs | as 4 | as 3 | portal mirror/curated/bundle; `apps.cdn` policy | policy |

Compatibility: an old binary (before step 2) never contacts the CDN and keeps working with what it has; a new binary opening an old profile sees installed apps with `source: "catalog"` and treats the CDN as an update source for them (the takeover class is the same), so nothing is reinstalled. Tests that rely on the embedded 13 (`tools/e2e-demo.py`, portal `--seed-demo` in `crates/mini/src/main.rs`) run against a `seed-all` build.

## 8. What stays in the binary (the seed)

| Option | Embedded apps | Packages | Plus catalogue | Of a 25 MB binary | First run, offline | First run, online |
| --- | --- | ---: | ---: | ---: | --- | --- |
| A. Everything (today; `full-offline`) | all 13 | 1,434 KB | 192 KB (26 KB gz) | 6.5% | full | full |
| B. Seed: Agent + Browser | 2 | 290 KB | about 20 KB | 1.2% | the two core apps | everything else on demand |
| **C. Seed: Agent + Browser + Notes (owner's choice, D35)** | 3 | **364 KB** | about 20 KB | **1.5%** | core apps plus one that works with no network | on demand |
| D. Seed: Agent + Browser + Dashboard | 3 | 381 KB | about 20 KB | 1.5% | start page works | on demand |
| E. None | 0 | 0 | 6 KB (signed seed index only) | 0.03% | the Library says "connect to the internet or use a portal" | all on demand |

Package sizes: Agent 165 KB, Browser 125 KB, Notes 74 KB, Dashboard 91 KB. **Owner's choice (D35): C.** Agent and Browser are the product's reason to exist; Notes is the smallest app with real use with no network, so an offline first run is not an empty window. Dashboard stays on demand because it is optional as the start page (D4). The Library itself is part of the shell, not a package, so it is always present. Savings are about 1.1 to 1.2 MB (4-5% of the binary): the case for a seed is **independence of cadence and a smaller signing surface**, not download size. `full-offline` is a cargo feature (`seed-all`) for air-gapped installers, enterprise images, CI and the demo portal; the installers in DISTRIBUTION.md would publish both flavours, or only `full-offline` for orgs.

## 9. Change requests

Sizes as in PARITY_PLAN: S under 1 day, M 1 to 3 days, L over 3 days. DIST1 and DIST3 overlap R2 and R5 and should be built once, in Wave 8D.

| ID | Change | Size | Acceptance test |
| --- | --- | --- | --- |
| DIST1 | `mini-trust`: Ed25519 verification, `root`/`timestamp`/`index` schemas, threshold, expiry, version floors, root chain walk, embedded root v1 and "next" set; used by R2 and DIST4. A TS twin for the CLI | L | Shared `trust.cases.json` run by Rust and TS: valid chain accepted; bad signature, unknown key, 1 of 3 root signatures, expired timestamp (freeze), lower index number (rollback), index hash not equal to the timestamp's (mix-and-match), a root N+2 skipping N+1, root N+1 signed only by old or only by new keys: all refused with distinct reasons; rotation N to N+2 accepted |
| DIST2 | `tools/dist-build.mjs`: builds `index.N.json` from `packages/`, slim entries, per-version records, channels, `status`, `rollout`, `hostApi`, screenshot hashes; `tools/dist-sign.mjs` and key ceremony script (generate, split, verify, never print secrets) | M | Same inputs give the same bytes; schema valid; index for today's 13 apps is at most 25 KB gzipped; `dist-sign` output verifies in DIST1; a package whose manifest differs from its entry is refused |
| DIST3 | Content digest and `signature.json` (R5): `mini app sign`, verification in `parse_package`, required for `dev.mini.*`, same-key rule, reserved namespace | M | Tampered file inside a signed package fails; unsigned `dev.mini.*` from a portal is refused while the same package carrying Mini's signature (a mirror) is accepted; a copy installed from a USB stick verifies with no network; a portal app signed by a different key than the installed version is refused unless a key-change record exists |
| DIST4 | Host CDN source: fetch and verify (§ 3.5 steps 1-4), disk cache and age, jitter, fallbacks, proxy, `source: "cdn"` in `prepared_entries`, listing-file proxy, offline and stale states, events `catalog.changed` | L | Mock CDN with the DIST1 cases end to end; airplane mode shows the cached Library with "last checked"; an expired timestamp blocks updates but not running apps; host never calls the CDN when `apps.cdn: off` |
| DIST5 | Install and update from the CDN (§ 3.5 steps 5-8): download with Range resume, size cap, hash, tripwire for same version with different hash, reuse of the engine downloader | M | Kill the connection at 50%: resume completes and verifies; a flipped byte is deleted and reported; a CDN that redirects to another host is refused; the 1.0.2 adding `net.fetch` still forces the AK6 review |
| DIST6 | `HOST_API` and `HOST_API_MIN` in the binary, manifest `hostApi` range (kept next to `minHost`), newest-compatible selection, "Needs Mini X" state in Library and update icon | M | An index with 1.3 (needs API 2) and 1.2 (API 1) offers 1.2 to an API 1 host and 1.3 to an API 2 host; with only 1.3 the card shows "Needs Mini 0.4" and no install button; `minHost` alone still works |
| DIST7 | Channels, staged rollout (local bucket), `yanked`/`blocked`/`minSafe`, setting and org policy `apps.channel` (at launch only stable is shown, D35), org admin blocks inside their own organisation (D35), Library chips and messages | M | Bucket 0.9 does not see a 0.25 rollout; Check for updates does; `blocked` disables an installed version with a reason and the fixed version installs on one click; replaying an older index cannot unblock |
| DIST8 | Seed: cargo features `seed-core` (default), `seed-all`, `seed-none`; embedded signed seed index; first-run path with the 3-second network window; `full-offline` release artefacts | M | Fresh profile offline: Agent, Browser and Notes install and run; online: the newer CDN version is installed; `seed-all` passes the existing e2e and demo-portal tests; binary size report shows the saving |
| DIST9 | CI workflow `apps-release.yml` (§ 6): detect, host matrix, double pack, sign in a protected environment, upload order, smoke from the CDN, provenance | L | Dry run to staging publishes a new Notes version, the smoke job installs it from the CDN on three OSes; a re-run with changed bytes under the same version fails; a half-finished upload (killed before `timestamp.json`) leaves clients unchanged |
| DIST10 | Infrastructure: bucket, custom domain, cache rules, headers, logging settings, monitoring, runbook, key ceremony and loss drill; `RELEASING.md` section; domain and brand decided | M | `curl -I` checks of every header in § 4.1 in CI against staging; freeze drill: stop the timestamp job and watch clients reach "stale" at 72 h; rotation drill N to N+1 on staging |
| DIST11 | Portal: transparent mirror, curated index with portal key and approval records, key fingerprint in invites, `apps.cdn`/`apps.trustMirror` policy, `import-bundle`, reserved namespace check | L | A client behind a portal with `portal-only` never contacts the CDN (network capture); mirror files are byte-identical; a tampered mirror file is refused by Mini's root; curated index with a wrong portal key is refused; air-gapped import then fresh timestamp |
| DIST12 | `mini portal export-catalog` to a static folder for any CDN (optional) | S | Folder served by a plain static server works as a curated source |
| DIST13 | Privacy (no telemetry, D35): Settings > Library "App sources" (CDN, portal only, off), `apps.catalogBase`, request allow-list test, docs page | S | Capture of refresh plus install shows only allowed headers and no query or cookie; the setting off stops all calls |
| DIST14 | Engine-pack manifests over the CDN (R7): new pin without a Mini release; ER1 staleness uses the newest verified pack | S | Embedded pack 43 days past `minUpstream`, CDN has a newer pin: online host updates it (click) and the engine starts; offline the engine is still refused as today |
| DIST15 | Incident runbook and rehearsal: yank, block, key rotation, root loss, CDN outage | S | Rehearsal on staging: block a version and see it disabled on a test client within one timestamp cycle |

Totals: 4 S + 7 M + 4 L, about 36 working days (S 0.5, M 2, L 5) or 7 weeks of one engineer; DIST1/DIST3 are shared with Wave 8D. The phased plan below adds integration, review and soak time (about 11 weeks elapsed).

## 10. Phased plan (not scheduled; starts only on the owner's word)

| Phase | Content | Depends on | About |
| --- | --- | --- | --- |
| 0 | Owner answers § 11 (Q2, Q3, Q6-Q8 answered in D35; Q1, Q4, Q5 open); domain and CDN account; root key ceremony (also BL8) | none | 0.5 wk |
| 1 | DIST1, DIST2, DIST3 (with R2/R5 in Wave 8D) | Q4 | 2.5 wk |
| 2 | DIST4, DIST5, DIST6, DIST13: the host can use a staging CDN; embedded set unchanged | phase 1 | 2.5 wk |
| 3 | DIST9, DIST10, DIST14, DIST15, go live with steps 1-3 of § 7 | phase 2, AK6/AK23 done (app-kinds phase 1) | 2 wk |
| 4 | DIST7, DIST8: channels, kill switch, rollout; shrink to the seed | phase 3 | 1.5 wk |
| 5 | DIST11, DIST12: portal mirror, curated index, air-gapped bundle | phase 3, AK22 | 2 wk |

AK5, AK6 and AK23 (listing, click to update, the icon) come first in `app-kinds.md` § 12 phase 1; this plan builds on them and does not block them.

## 11. Decision questions for the owner

Answered 2026-11-08 (D35): Q2, Q3, Q6, Q7, Q8. Still open: Q1, Q4, Q5, with the recommendations kept.

| # | Question | Options | Recommendation, or owner answer (D35) |
| --- | --- | --- | --- |
| Q1 | Which CDN provider? | R2 + custom domain; S3 + CloudFront; Bunny; GitHub (not possible while D15 holds) | **Answered (D39, 2026-11-20): Cloudflare R2**, read through a Worker on `workers.dev` (no custom domain yet), with **GitHub Releases in the public `mini-releases` repository** as the fallback (D15 covers only the source repository). Details in § 4.7 |
| Q2 | Which apps does the binary keep? | A all 13; B Agent + Browser; C Agent + Browser + Notes; D with Dashboard; E none (§ 8) | **Answered (D35): C.** A `full-offline` build with all apps stays an option. |
| Q3 | Channels at launch? | stable only; stable + beta | **Answered (D35): stable only at launch**; beta comes later, and the format already keeps the channel (built in, cheap) |
| Q4 | Who holds the root key? | the owner alone; 3 keys on separate offline media with 2 required, one held by a trusted second person | **Open (D35).** Recommendation: **3 keys, threshold 2**: owner, a backup of the owner's, and a trusted deputy. Losing one is not an incident; being the only holder of the only key is a single point of failure for every installed Mini |
| Q5 | Must orgs work with no contact with Mini's CDN? | yes (mirror, curated, bundle); no (direct is enough) | **Open (D35).** Recommendation: **yes**, delivered in phase 5, plus the `apps.cdn` policy from the start |
| Q6 | Telemetry stance? | none; opt-in anonymous update-failure report (needs PARITY Y6's toggle) | **Answered (D35): none.** CDN aggregate download counts and local rollback are the signals for a bad version |
| Q7 | Is a world-readable first-party app store acceptable while the repository and releases are private (D15)? | public read; signed URLs for a logged-in group; wait until the repository is public | **Answered (D35): public read, no auth**: the signature protects integrity, apps are Apache-2.0 (D14), and an authenticated CDN would break caching, privacy and mirrors. This publishes the apps' built code before the source, as the owner accepted |
| Q8 | Who may yank or block a version, and how fast? | the owner only; the owner and a named engineer with a documented runbook | **Answered (D35):** the owner for the global first-party catalogue; organisation and workspace admins within their own organisation or workspace (its portal catalogue, mirror and installs). The earlier 1 hour target is not part of the answer; the root key is not needed (the `catalog` key signs the block) |

## 12. Sources and what I could not verify

Read 2026-11-08: [VS Code Marketplace security](https://developer.microsoft.com/blog/security-and-trust-in-visual-studio-marketplace/), [VS Code runtime security](https://code.visualstudio.com/docs/configure/extensions/extension-runtime-security), [VS Code enterprise](https://code.visualstudio.com/docs/enterprise/extensions), [private marketplace](https://code.visualstudio.com/blogs/2025/11/18/privatemarketplace), [Raycast publish](https://developers.raycast.com/basics/publish-an-extension), [JetBrains signing](https://plugins.jetbrains.com/docs/intellij/plugin-signing.html), [JetBrains custom repository](https://plugins.jetbrains.com/docs/intellij/custom-plugin-repository.html), [Chrome self-hosting](https://developer.chrome.com/docs/extensions/mv3/linux_hosting), [Homebrew bottles](https://docs.brew.sh/Bottles), [Flatpak under the hood](https://docs.flatpak.org/en/latest/under-the-hood.html), [OSTree repo](https://ostreedev.github.io/ostree/repo/), [OSTree formats](https://ostreedev.github.io/ostree/formats/), [npm provenance](https://docs.npmjs.com/generating-provenance-statements), [npm registry signatures](https://docs.npmjs.com/about-registry-signatures), [TUF specification](https://theupdateframework.github.io/specification/latest/), [Sigstore cosign](https://docs.sigstore.dev/cosign/signing/overview/), [Tauri updater](https://v2.tauri.app/plugin/updater/), [RFC 8246](https://www.rfc-editor.org/rfc/rfc8246.html), the pricing and limits pages linked in § 4.6, [R2 public buckets](https://developers.cloudflare.com/r2/buckets/public-buckets/), [Flathub requirements](https://docs.flathub.org/docs/for-app-authors/requirements).

Not verified (the page did not say, or I did not read it): who builds and hosts Raycast extensions after merge; how Raycast users receive updates; what VS Code does when signature verification fails, and the Marketplace's CDN hostnames; Flathub's signing and CDN (the requirements page does not cover them) and OSTree's ed25519 signing (not on the pages I read); CRX3 internals and the `hash_sha256` update field (the Chrome page names neither); whether Homebrew's bottle host is `ghcr.io` (the page says GitHub Packages); Cloudflare's free-plan terms for the CDN layer in front of R2; whether any cloud KMS offers Ed25519 signing for the `catalog` key (check before choosing KMS over a protected CI secret); per-provider log-retention settings; CloudFront S3 storage prices. The bandwidth model in § 4.6 is an estimate from the sizes in this repository, not a measurement. Nothing here was built or run; the gzip sizes of the slim index (5.9 KB for 13 apps) were computed from today's `packages/catalog.json` with a throwaway script.
