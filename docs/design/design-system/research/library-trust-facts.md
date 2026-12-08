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
