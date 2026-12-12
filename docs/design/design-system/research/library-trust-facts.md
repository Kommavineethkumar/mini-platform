# Library trust and install facts: what exists today

Question: which of the vision's Library claims (Verified publisher, Signed, version notes, install progress) are backed by a fact the server or host already holds? A pill or step may only appear when it is.

## 1. "Verified publisher" — no fact exists

- The portal's publisher is an id only: `PackageVersion`/`Package` carry `publisher_user_id` and `publisher_org_id` (`crates/mini-portal/src/model.rs:326`). `Org` has `slug`, `name`, `logo_svg`, `color`, `shared_bots` (`model.rs:128`); `User` has `email`, `name`, `is_operator` (`model.rs:94`). No verified flag, no verified domain, no publisher key, no first-party marker. `allowedDomains` (`model.rs:1102`) is an org's sign-up rule, not a proof that the org owns the domain.
- `packages/catalog.json` entries and the manifest `publisher` are free text the packer wrote (`publisher.name`).
- Shown: nothing. The Publisher row stays plain text.
- Needed: the portal operator would store a verification on the org (`verifiedAt`, `verifiedBy`, and the proof, for example a DNS TXT record for a domain or an operator review), exposed on the catalog entry as `publisherVerified`. The host would copy it through `flatten_listing`/`decorate` (`crates/mini-host/src/updates.rs:368`). First-party apps could be told apart by `mini_contract::namespace::id_is_reserved`, but that says "Mini's own id", not "verified publisher", and the host already installs those only from the bundle.

## 2. "Signed" — verification exists, but not for installs

- `mini-trust` verifies detached Ed25519 signatures offline (`crates/mini-trust/src/lib.rs`, `root.rs`, `artifact.rs`, `catalog.rs`). The host uses it in `apps/release_review.rs` and `apps/release_signature.rs` for Mini's own releases.
- `release_signature.rs:1` says it outright: "Normal package installs do not call it." Portal downloads are checked only against the catalog's sha256 (`crates/mini-host/src/api.rs:922`, "does not match its catalog checksum"). A sha256 from the same catalog proves integrity against the catalog, not who signed it. `mini-seal` is encryption of personal data at rest and is unrelated.
- The portal stores `sha256` per version (`model.rs:338`) and signs its own approval records and federation messages, not packages or publishers.
- Shown: nothing. A "Signed" pill would claim something the install path does not check.
- Needed: (a) the packer or publisher signs the package content digest (`package_signature_payload` in `mini-trust`) and the portal stores the signature with the version; (b) the host verifies it against a trusted root during `begin_install` and records the result on the installed app; (c) the catalog entry then exposes `signed: true` only for what verified. Who the trusted publishers keys are (a portal-published root, or the operator's) is a product decision.

## 3. Version notes — only the current version has notes

- `whatsNew` lives in a package's `listing/listing.json` (`crates/mini-host/src/listing.rs:177`, 600 characters) and in the bundled `packages/catalog.json`. The host decorates catalogue entries with it (`updates.rs:304`, `:391`).
- The portal does not keep it: `crates/mini-portal` has no `whatsNew`, `listing.json` or `screenshots` handling, and `mini_contract` manifests have no such field. `list_versions` (`crates/mini-portal/src/service/packages.rs:542`) returns the stored manifest per version, but the manifest holds no notes. The correct per-version read would mean the portal opening each stored blob's `listing/listing.json`, or storing the parsed notes next to the version at publish time (`PackageVersion.manifest` is not the place).
- Shown: the catalogue's current version's `whatsNew`, in the Versions list under its row (`AppDetail.tsx`), unless the update block above already shows it. Older rows show nothing; nothing is invented.
- Needed: the portal's publish path reads `listing/listing.json` from the upload (the same `listing.rs` rules) and stores `whats_new` on `PackageVersion`; `list_versions` returns it per version; the host's portal entries carry `listing`.

## 4. Real install progress — no stage events; not added

- The host emits no install stage events. The only install event is `install.review` (`api.rs:939`, `updates.rs:903`). The `island` `progress` field and downloads' `progress` are unrelated.
- `POST /apps/install` (`api.rs:874`) is one request: fetch (portal download), sha256 check, then `begin_install_with_options` on the blocking pool. A permission review splits the work over a second request (`install_confirm`, `api.rs:953`).
- Adding stages is more than a coarse emit: a new event type needs `docs/CONTRACT.md` § 7, `sdk/types`, a store handler and a subscription in `InstallFlow`, plus Rust and vitest tests, and the review/confirm split needs a shared id across both requests. Well over 80 lines, for steps that last well under a second for a local or catalogue package. Left out. InstallFlow keeps its "Working..." button state.
- Needed if wanted: `apps.install {installId, stage: download|verify|install, done}` emitted from `api.rs::install`/`install_confirm`, with the client sending an `installId`.

## 5. LIB-25 "Download an app from the CDN" — no CDN download path exists

**What the vision shows** (`docs/design/mini-vision/portal-flows.js:290-294`; flows-data.js entry `LIB-25` at `flows-data.js:6574`, steps "Install non-seed app (all except Agent, Browser, Notes)", "verified signed download", "install"):

1. Library > Apps, a sheet "Reader 3.1.0 — Not bundled with Mini" with the app description and "Bundled apps are Agent, Browser and Notes. Everything else downloads when you install it.", button Install.
2. Sheet "Downloading Reader — From the Mini CDN" with three progress rows: "Download 3.1 MB", "Signature: Halcyon Works key ✓", "sha256 matches the catalog ✓" (bar at 66%).
3. Reader appears in the sidebar with a "new" badge, hero "Reader installed — Verified, signed, unpacked.", toast "Reader installed from the Mini CDN" with "Open Reader".

**What exists today**

- First-party source is the embedded catalogue only. `is_first_party_source` returns `source == "local"` (`crates/mini-host/src/apps.rs:847-849`); the comment above it (`apps.rs:842-846`) says the signed CDN catalogue "joins here once its packages verify under Mini's root key". That is the only mention of the CDN in host code.
- Every app is in the binary. `packages/catalog.json` lists 26 packages, Agent, Browser and Notes among them, and `local_package_slice` serves `.minipkg` bytes from the embedded `LOCAL_PACKAGES` (`apps.rs:2006-2013`). There is no seed set and no "not bundled" state.
- The one network install path is a connected **portal**, not a CDN. `POST /apps/install` with `source.kind = "catalog"` (`crates/mini-host/src/api.rs:901-919`): `from == "local"` reads the embedded bytes (`api.rs:904-911`); a reserved `dev.mini.*` id never downloads and gets the bundled copy (`api.rs:912-914`); anything else calls `portal::download` (`api.rs:916`), which fetches `packages/{id}/versions/{v}/download` from the portal account (`crates/mini-host/src/portal.rs:1227-1260`; served by `crates/mini-portal/src/http.rs:519`, handler `http.rs:2213`). The sha256 it is compared with comes from the request body (`src["sha256"]`, `api.rs:917`), checked at `api.rs:922-927`; no signature is checked. `updates.rs:666` (rollback) and `updates.rs:838` (update) also use `portal::download`.
- Signature code exists but is offline and not wired to installs. `mini-trust` (`crates/mini-trust/src/lib.rs:1-4`, `root.rs`, `catalog.rs`, `artifact.rs`) verifies Ed25519 roles, timestamp/index and binds a release request to a catalogue entry; it says "No I/O or embedded trust roots". It is an optional dependency behind feature `first-party-release-review` (`crates/mini-host/Cargo.toml:18`, `:30`), not in `default = ["caps"]` (`Cargo.toml:11`); the feature is enabled only in the crate's dev-dependency on itself (`Cargo.toml:82`). `apps/release_review.rs` is compiled only with that feature (`apps.rs:14-15`), and `release_activation_fixture.rs` only in tests (`apps.rs:17-18`). `release_signature.rs:1`: "Normal package installs do not call it."
- A reusable download pattern exists for engine packs, not apps: `engines/mod.rs:1235` downloads over https with `Range` resume, size cap and a sha256 check (`engines/mod.rs:1316-1332`).
- Shell Library builds the install request as `{kind: "catalog", from, packageId, version}` (`ui/shell/src/pages/library/logic.ts:84-85`); `from` is "local" or a portal account. No CDN source, no download/verify progress states (see § 4).
- Not present in the worktree: `tools/dist-build.mjs`, `tools/cdn-worker/`, `.github/workflows/apps-release.yml`, cargo features `seed-core`/`seed-all`.

**What the docs specify**

- D34 (`docs/DECISIONS.md:49`): apps, first-party included, to be distributed via CDN "later on: not scheduled"; "Nothing changes in code until the owner schedules it."
- D35 (`DECISIONS.md:50`): seed is Agent, Browser and Notes; every other app downloads from the CDN; stable channel only; no telemetry; public read. Q1, Q4, Q5 left open.
- D39 (`DECISIONS.md:35`, `app-distribution.md` § 4.7 line 237): answers Q1 — Cloudflare R2 behind a `*.workers.dev` Worker (`https://mini-apps.<account>.workers.dev/v1/`), fallback GitHub Releases in `Kommavineethkumar/mini-releases` (tag `apps`), no custom domain. The account name is a placeholder.
- `app-distribution.md` § 3.5 (lines 128-139) is the host's install sequence: load root, verify `timestamp.json`, verify `index.N.json` (size, sha256, `catalog` key), pick a compatible version, download under `base` with Range resume and sha256, verify the package `signature.json` (required for `dev.mini.*` from DIST3), existing `parse_package` checks plus index equality, then the existing review flow.
- § 9 change requests: DIST1 (`mini-trust` with embedded root v1), DIST2 (index builder), DIST3 (content digest and `signature.json`, verification in `parse_package`), DIST4 (host CDN source, `source: "cdn"`), DIST5 (install/update from the CDN), DIST8 (seed features and first-run path), DIST13 (App sources setting). § 10: phase 1 depends on Q4; Q4 (root key holders, `app-distribution.md:387`) is still open.

**Which LIB-25 steps are covered today:** none from a CDN. The pieces that partly exist are a portal download with a request-supplied sha256 check (no signature), offline signature primitives in `mini-trust` that the install path does not call, and the engine-pack download loop.

**Missing, and what would be needed**

- Catalogue source: a signed root/timestamp/index served from the D39 base, a host CDN source (DIST4) and `is_first_party_source` accepting it.
- Signed download with sha256 against the verified index, not a request field (DIST5, § 3.5 steps 2-5).
- Signer key trust list: an embedded root v1 with role keys (DIST1) and package `signature.json` verification in the install path (DIST3, § 3.6). The vision's "Signature: Halcyon Works key" row assumes a per-publisher key; for first-party apps § 3.6 has the `catalog` key sign both the index and `signature.json`, verified against the embedded root (Provenance "Signed by Mini").
- Unpack/install: the existing `parse_package` and unpack path would be reused after the checks.
- Bundled seed: Agent, Browser, Notes only, other packages removed from `LOCAL_PACKAGES` (DIST8), and a Library "not bundled" state.
- UI: Download / Signature / sha256 progress rows need host install-stage events (§ 4), plus an installed toast naming the CDN source.

**Blocker:** D34 says nothing changes in code until the owner schedules it, and phase 1 (DIST1-DIST3) needs Q4, the root key holders, which is open; without a root key there is nothing to sign the catalogue with or embed as trust. The CDN bucket, Worker and `mini-releases` `apps` release (DIST9/DIST10) do not exist in the repo either.
