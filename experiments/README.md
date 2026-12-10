# Ship an experiment without rebuilding Mini

A package can bring new code to an installed version of Mini if it uses a surface and capabilities that version already provides. The two standalone packages here work with the initial source revision. A command inside Reader needs a Mini build with the extension broker and a Browser build that declares the selection point. After that one release, each new compatible command ships independently.

| Package | User action | What must already be installed |
| --- | --- | --- |
| [Agent Run Summary](agent-run-summary/manifest.json) | Add the summary from the widget gallery to Dashboard. It shows counts from the last 20 runs. | A host with widgets, Dashboard and Agent providing `agent.runs.list.v1` |
| [Moving Day](moving-day/manifest.json) | Open the pane, select bookmark folders, preview changes, confirm, then optionally undo that batch. | Browser with `browser.bookmarks.import.v1` and its undo action |
| [Markdown Quote](reader-quote/manifest.json) | Select a Reader passage and choose **Format as Markdown quote**. Only the clicked command receives the selected text. | Broker-enabled Mini and Browser 1.6.1 from this branch with `browser.reader.actions` 1.x |

## Make a package

From a checkout with workspace dependencies installed, pack just the experiment. The examples use reserved-for-documentation names under `com.example`. Use your own publisher and unique package and action IDs for real distribution. Keep one package identity across releases.

```sh
node tools/pack-experiment.mjs experiments/agent-run-summary /tmp/summary.minipkg
node tools/pack-experiment.mjs experiments/moving-day /tmp/moving-day.minipkg
node tools/pack-experiment.mjs experiments/reader-quote /tmp/quote.minipkg
```

The packer stages the manifest, icon, worker, UI and listing into a deterministic archive. It prints the package ID, version, size and SHA-256. Test sources stay outside the package. Pass an optional version after the output path, such as `1.0.1`, to override the version in staging. Never replace the bytes of an already published version.

For a quick local check use **Library → Install from file**. Review permissions and choose the install scope. For a network update, install from the intended Portal listing at the beginning. Mini records the source. Reopening a standalone pane may be necessary to load its new document.

## Publish and recover

1. For a private release, publish the archive to the organization through **Library → Publish**. The organization approver creates the pilot rollout for the pending version before broad approval. Choose a test workspace. See [the working Portal sequence](../tools/e2e/experiment-rollout.e2e.mjs).
2. In the pilot, choose **Settings → Labs → Review**. The Library shows the package details and uses the normal grant review. Older Mini builds offer the two standalone packages through Library directly. Confirm the installed version and digest against the packer output. Test with the app windows both closed and open.
3. After every pilot workspace reports success, the approver can broaden the rollout. The same version and digest reach the rest of the organization. A rollout changes audience. The manifest channel still determines the Labs label. To change that label to stable, publish a new immutable package version with `releaseChannel: "stable"`. No app or host rebuild is needed.
4. Use **Labs → Manage** for the individual install. Disable immediately to stop a bad first release. An unavailable update leaves the existing copy usable. During update probation, Mini can restore the previous copy after a reported startup failure. For an organization rollback, restore the prior catalog version and verify each affected install separately. Keep stored data backward-readable through the rollback window.

The standalone samples use `category: "labs"` so older versions can parse them. New manifests can set `releaseChannel` to `labs`, `beta` or `stable` independently of category. Stable is the default for other categories. Auto-safe updates cannot enter a different experimental channel. A manual update uses the usual permission checks.

### Signed operator import

For the Portal's **public catalog**, an operator can import a signed bundle of prepacked files. This path publishes to the whole Portal. For a private pilot use the organization workflow above. The operator provisions an Ed25519 public key independently of the download and chooses a bundle version above the Portal's import history. Keep private keys outside source and package directories.

```sh
node tools/sign-experiment-bundle.mjs --key "$PRIVATE_PEM" --version "$NEXT_BUNDLE_VERSION" \
  --out "$NEW_BUNDLE_DIR" /tmp/summary.minipkg /tmp/moving-day.minipkg
mini portal import-bundle "$NEW_BUNDLE_DIR" --trusted-key "$TRUSTED_PUBLIC_KEY_HEX" \
  --operator "$OPERATOR_EMAIL" --data "$PORTAL_DATA"
```

The detached signature covers the bundle metadata and package digests. The default expiry is seven days. Portal trust and Mini's first-party trust are separate. This path cannot publish a replacement for a bundled `dev.mini.*` app. It does not configure Mini's production signing root.

## Add a command to another app

Use the [Browser point](../apps/browser/manifest.json), [Reader control](../apps/browser/src/ui/ReaderActions.tsx), [quote manifest](reader-quote/manifest.json) and [worker](reader-quote/worker.js) as a matched example. Version the point independently of the app. Declare supported inputs, outputs and a timeout. Host code draws the controls and decides what data a specific click can send. A plugin provides a title and maps each call to its own read-only worker action. These slots carry data. They do not load arbitrary plugin scripts into the app or supply native capabilities.

```ts
const point = "browser.reader.actions";
const stop = mini.extensions.watch(point, (items) => renderCommands(items));
// In the click handler for the selected item
const result = await mini.extensions.call<{ text: string }>(point, item.id, "call", { text });
// On view teardown
stop();
```

Discard pending output after a selection, workspace or contribution changes. The broker also checks install identity, context, grants and both schemas. A missing host or incompatible point leaves an add-on dormant. Three worker failures in a minute pause that install for one minute. See the [contract](../docs/CONTRACT.md#data-extension-points-and-independent-releases) and [host API](../docs/HOST_API.md#extension-notifications).

## Reproduce the checks

Run these against an **already built** headless Mini with the matching packaged Agent, Browser and Dashboard archives. The scripts create disposable profiles and loopback services. Set `CHROME` when Chrome is outside the standard locations.

```sh
export MINI_E2E_BINARY="$PWD/target/debug/mini"
node tools/e2e/feature-preferences.e2e.mjs
node tools/e2e/independent-experiments.e2e.mjs --reader --evidence /tmp/mini-packages.json
node tools/e2e/reader-extension.e2e.mjs --evidence /tmp/mini-reader.json
node tools/e2e/signed-experiment-bundle.e2e.mjs
node tools/e2e/experiment-rollout.e2e.mjs
```

For the two-package backward compatibility check point the new test script at a frozen older build and its own archives. Omit `--reader`.

```sh
node tools/e2e/independent-experiments.e2e.mjs --binary "$OLD_MINI" \
  --packages-dir "$OLD_PACKAGES" --evidence /tmp/mini-original.json
```

[Recorded Linux results and fingerprints](VERIFICATION.md) include the limits of these checks.
