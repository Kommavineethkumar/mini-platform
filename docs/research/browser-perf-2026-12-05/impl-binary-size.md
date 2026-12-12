# Binary size under the 25 MB budget, keeping mini-desktop at opt-level 3 (plan item #11)

2026-12-05, macOS arm64, rustc 1.99.1, `cargo build --release -p mini`.

## The budget

docs/ARCHITECTURE.md says "binary ≤ 25 MB". The checker, `tools/binary-budget.mjs`, reads that as 25 MiB = 26,214,400
bytes of the stripped `target/release/mini`. ARCHITECTURE.md now states this unit. Note that the figures in the old
Cargo.toml comment ("27.2 MB", "25.9 MB") were decimal MB of the same files.

## Result

**`target/release/mini` = 26,011,392 bytes (24.81 MiB, 99.2% of the gate, 203,008 bytes of headroom).** mini-desktop
stays at opt-level 3. `cargo check -p mini-host -p mini-desktop` passes. `cargo test -p mini-host --lib -- local_ bundled`
(22 tests on the embedded packages) passes.

## A/B on one frozen source snapshot

Other agents kept editing the tree, so every variant was built from a copy of the workspace (rsync, no `target`). Builds
from that copy, in bytes:

| Variant | Bytes | Δ |
|---|---:|---:|
| Before (desktop 3; host, portal, desktop at codegen-units 8) | 27,502,464 | |
| + `log` `release_max_level_off` | 27,469,088 | −33 K |
| + codegen-units = 1 for host, portal, desktop | 26,884,576 | −585 K |
| + embed only `*.minipkg` (drop the duplicate packages/catalog.json) | 26,422,224 | −462 K |
| + mini-store "z" | 26,076,368 | −346 K |
| + mini-store and mini-runtime "z" (**chosen**) | 25,944,704 | −478 K |
| Not taken: mini-desktop "s" (from 26,422,224) | 25,529,040 | −893 K |
| Not taken: mini-desktop 2 (from 27,469,088) | 27,601,392 | +132 K |
| Not taken: rquickjs-sys "z" / 2 | 25,961,552 / 26,372,688 | −461 K / −50 K |
| Not taken: flate2 + miniz_oxide "z", argon2 "z" | no change | 0 |
| Not taken: chacha20poly1305 + sha2 + mini-seal "z" | 26,307,040 | −115 K |

## Changes

- **Root `Cargo.toml`**: removed the `codegen-units = 8` overrides. Even with fat LTO, each unit is optimised on its own
  before the merge, which gives worse inlining and dedup. codegen-units = 1 is free at runtime (if anything slightly
  faster). It only costs compile time on the three biggest crates. mini-store and mini-runtime are back at the default
  "z". The code that does their heavy work keeps its own setting: SQLite's C was already built at -Os by libsqlite3-sys,
  and the QuickJS interpreter (rquickjs-sys) stays at 3. Comments now record the measurements.
- **`crates/mini/Cargo.toml`**: `log = { features = ["release_max_level_off"] }`. Nothing installs a `log` logger: Mini
  logs through `tracing`, and tracing-subscriber's `tracing-log` feature is off. So rustls, ureq, tungstenite, wry and
  tao `log::` records were already dropped at runtime. This change also removes those call sites from release builds.
- **`crates/mini-host/build.rs`**: `include_dir!("$MINI_LOCAL_PACKAGES")` now points at an OUT_DIR copy that holds only
  the `*.minipkg` files. packages/catalog.json (450 KB) was being embedded a second time beside the smaller generated
  catalog (MINI_LOCAL_CATALOG), but nothing ever read it from the binary. Overriding `MINI_LOCAL_PACKAGES` still works.

## Headroom and next levers (reported, not done)

The headroom is thin, about 0.2 MiB, and the tree grows daily. In order of cost:
1. Repack `packages/*.minipkg` with zopfli instead of fflate level 9 in `tools/pack-apps.mjs`. This saves roughly
   4–6% of 5.2 MB, about 250 KB, at no runtime cost. It changes package hashes, so it needs a coordinated repack.
2. mini-host ships two HTTP clients: reqwest (+h2, tower-http 0.6) beside ureq. It also ships DNS-over-HTTP/3
   (hickory `h3-ring`: quinn, quinn-proto, h3, about 250 KB). Dropping either one is a code change in
   `crates/mini-host/src/relay/**` (owner's call).
3. rquickjs-sys "z": −461 KB, but app workers' JS would run slower.
4. mini-desktop "s": −893 KB, but this gives up #11.

Small duplicates (digest/sha2 0.10+0.11, miniz_oxide 0.8+0.9, tower-http 0.6+0.7, base64, getrandom, rand) come from
upstream version splits. None of them is large.
