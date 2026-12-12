# Team Board SDK event gap rehearsal

This opt-in mode reuses the Workshop API runner's signed fixture binaries, scoped installation review, synthetic invitations, and cleanup. It installs only the exact Team Board package in two disposable profiles. Portal and both Hosts must listen on loopback; model providers and the updater must remain disabled. No Chrome, native window, deployed Portal, user data, downloads, or full builds are needed.

Extend an existing verified Workshop input JSON with `"sdk": { "commit": "<40-character source commit>", "path": "<absolute .mjs path>", "sha256": "<bundle SHA-256>" }`. Keep the existing Canvas and Board artifact list and pins; the runner verifies the catalog input and installs only Board in this mode. The SDK commit may differ from the archived Host/package build and both are reported. Do not pass third-party bundles. The SDK bundle is executable test code: construct it yourself from the recorded repository commit.

For example, export the exact SDK and TypeScript config into a disposable directory, then bundle only the two used SDK exports with the already-installed Vite dependency (requires Node with built-in WebSocket and TypeScript stripping, such as Node 24):

```sh
sdk_commit="$(git rev-parse HEAD)"
work="$(mktemp -d /tmp/mini-board-sdk.XXXXXX)"
git archive "$sdk_commit" sdk/js/src sdk/types tsconfig.base.json | tar -x -C "$work"
printf '%s\n' 'export { HostClient } from "./sdk/js/src/http";' \
  'export { EventsSocket } from "./sdk/js/src/events";' > "$work/sdk-entry.ts"
esbuild="$(node -p 'require("node:module").createRequire(require.resolve("vite")).resolve("esbuild")')"
ESBUILD_MODULE="$esbuild" SDK_WORK="$work" node - <<'JS'
const path = require("node:path");
const root = process.env.SDK_WORK;
require(process.env.ESBUILD_MODULE).buildSync({
  absWorkingDir: root, entryPoints: ["sdk-entry.ts"], bundle: true, platform: "node",
  format: "esm", outfile: "sdk-socket.mjs",
  alias: { "@mini/types": path.join(root, "sdk/types/index.ts") },
});
JS
shasum -a 256 "$work/sdk-socket.mjs"
```

After adding the three SDK fields, SHA-256 the new input JSON and run:

```sh
env -i PATH=/usr/bin:/bin TMPDIR=/tmp /absolute/path/to/node \
  tools/e2e/workshop-teamboard.api.e2e.mjs /absolute/path/to/input.json INPUT_SHA256 --board-sdk-gap
```

A passing receipt records a live SDK event feed before deliberately closing A's dedicated test socket, zero events on that socket during the gap, two successful Board API writes by B, and one explicit Notes PATCH by A after reconnect and a fresh read. Two fresh Board views agree on B's revised title and blocker plus A's Notes; the same-title decoy is unchanged. The test sends no automatic task mutation.

This is not an installed Shell draft test: the Notes text belongs to the fixture, A reconnects only its SDK event socket, and A explicitly rereads through the normal API. It does not assert automatic event replay, an interrupted Host-to-Portal link, or native behavior.
