# Checking a first-party release

Keep the previous release's catalog and archives together in a separate, immutable directory. Use a trusted copy from the actual release. The checked-in `packages/catalog.json` is a reference; local packing writes `packages/.local/catalog.json` alongside its archives. Neither is a substitute for a trusted release record. The check assumes the supplied release record is authentic.

## Check a clean build

Run from the repository root after building the apps in a clean checkout. These commands leave the old release directory intact. Substitute the path to the retained release.

```sh
published=/path/to/retained-release
candidate="$(mktemp -d)"
node tools/pack-apps.mjs --out "$candidate"
python3 tools/release-catalog.py --published "$published/catalog.json" --candidate "$candidate/catalog.json"
```

The gate checks each package's byte count, SHA-256, embedded manifest and declared UI and worker files. It applies the host's limits of 10,000 archive entries and 1 MiB for the manifest. It reports added or removed apps and differences in actions, capabilities, host constraints and data versions, and rejects reused versions with different bytes. It expects stable three-part app versions. Review removals explicitly. Retain each release's catalog and archives. The comparison only covers identities present in the supplied previous catalog, so consult the archived catalogs before reintroducing a retired app.

Run `python3 tools/release-catalog.test.py` for the local regression suite. It uses temporary ZIP files and the Python standard library.

## Rehearse a Browser UI update

Build the changed Browser UI with a higher patch version. Pack it into a clean directory with `node tools/pack-apps.mjs --apps browser --out "$candidate"`. Both directories must contain `catalog.json` and `dev.mini.browser.minipkg`. Check the pair offline first.

```sh
python3 tools/release-catalog.py --published "$published/catalog.json" --candidate "$candidate/catalog.json" --browser-only
```

The scoped pilot permits only UI file changes under `ui/` and the manifest version bump. Supply an unsigned candidate so the disposable fixture can sign exactly that content. The signed ZIP will have a different archive hash. The fixture and the checker recompute the same file-content digest independently.

Use a development machine with the workspace dependencies installed and fixture binaries built **with provider discovery disabled**. Use the unchanged Mini executable bundling the retained Browser, a matching `mini-host` test executable containing the candidate-aware release activation fixture, and the intended Portal binary. The CLI requires explicit confirmation of the fixture build setting. Each run starts local processes with disposable profiles and a loopback Portal. It does not use a deployed Portal or production signing keys.

```sh
python3 tools/release-catalog.py --published "$published/catalog.json" --candidate "$candidate/catalog.json" \
  --browser-pilot --provider-discovery-disabled \
  --binary /fixtures/mini --host-test /fixtures/mini_host-test --portal-binary /fixtures/portal-mini
```

Repeat for each supported current and previous host and Portal combination. Match the host test executable to each host and use its bundled baseline. Save the final JSON for each pair. Its `boundary` record identifies the ordinary host's mirror refusal, both rollback checks and graceful reopen. Its `rollback` record covers the connected author's recovery. The checker compares both records against the selected packages and checks that both report the same host version. A missing record or test, host mismatch, incompatible candidate, changed binary, wrong digest, lost draft or missing publication receipt fails the run.

The ordinary host must continue to reject the untrusted Portal mirror. Only the test executable performs signed activation, explicit rollback and simulated startup rollback. The connected author fixture checks a private draft and an earlier publication receipt across rollback and restart. It uses the installed app's data and the workspace's packet code. This rehearsal does not demonstrate a production update channel, render the new Browser UI, or prove that an ordinary host will restart into an independently activated candidate.
