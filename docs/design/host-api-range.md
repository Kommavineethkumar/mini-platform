# Host compatibility at install

Mini has no separate API version today. Packages may declare one optional top-level string, `hostApi`, using Rust `semver::VersionReq` syntax. Both the existing `minHost` floor and the range must admit the running host version (`CARGO_PKG_VERSION`). A prerelease needs an explicit prerelease comparator with the same major, minor and patch. For example, `>=0.1.1-beta.1, <0.2.0` admits Mini 0.1.1-beta.1.

A floor mismatch reports “This app needs Mini X or newer.” A range mismatch reports “This app supports Mini RANGE; this is Mini VERSION.” Install also refuses an invalid requirement and identifies `hostApi` in the error.

Third-party authors must ship only top-level fields the target host knows. Install and update name and refuse an unknown field, using `mini_contract::schema::KNOWN_FIELDS` and the host's existing `apps::is_first_party_source` rule. First-party bundled packages continue to ignore unknown fields for forward compatibility. In `mini app check`, unknown fields remain a warning.
