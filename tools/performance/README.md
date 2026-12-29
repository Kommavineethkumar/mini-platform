# Runtime performance verification

These scripts use the real Rust host, packaged apps and built shell in disposable
profiles. They require macOS or Linux, `ps`, and an existing Chromium executable.
They do not download an engine. The same executable runs both the shell browser
and Mini's Chromium engine through the development override.

Build the apps and shell, pack a separate catalogue, and build the release host
with that exact catalogue embedded. See `docs/PERFORMANCE-2026-11-17.md`. Set:

```sh
export CHROME=/absolute/path/to/chrome-headless-shell
export PACKAGES=/absolute/path/to/matching/catalogue
export MINI_E2E_BINARY="$PWD/target/release/mini"
export MINI_KEYSTORE=keyfile
```

Run the frame probes separately to avoid competing for CPU and memory:

```sh
OUT=/tmp/browser-protocol.json pnpm --filter @mini/sdk exec node ../../tools/performance/browser-frame-protocol.mjs
OUT=/tmp/browser-ui.json pnpm --filter @mini/sdk exec node ../../tools/performance/browser-frame-ui.mjs
```

What pages loaded in the background cost, in about four minutes each: one page of three kinds (kept open, just closed, half a minute
later), and a round of the Browser's page watcher over many watches. `ENGINE=built-in` under `xvfb-run` measures the real window's own
engine; that needs a `mini` built with the window. Node 22.18 or newer. The limits, the last numbers and what they do not show:
`docs/performance/background-pages.md`.

```sh
OUT=/tmp/browser-background.json node tools/performance/browser-background.mjs
WATCHES=30 OUT=/tmp/browser-watches.json node tools/performance/browser-watches.mjs
ENGINE=built-in WEBKIT_DISABLE_COMPOSITING_MODE=1 xvfb-run -a -s "-screen 0 1440x900x24" node tools/performance/browser-watches.mjs
```

What the Browser costs with hundreds of tabs, in about a minute: opening it, switching, a title that changes in the background, closing
and opening a tab, search, idle work and memory, each with the time to the screen, the CPU time and what is sent. `TABS`, `ROUNDS` and
`CPU_RATE` (4 for a slower computer) change it. Measure the old and the new build in turn, a few times each.

```sh
TABS=500 OUT=/tmp/browser-many-tabs.json node tools/performance/browser-many-tabs.mjs
```

What twelve apps made in Builder cost when they are open together, with 500 shared records in each, in about a minute and a half:
opening them, waiting, changes in the app on screen and in one out of sight, and going from app to app. Linux only. Measure the old and
the new build in turn, twice each. The apps are built from the source, so a change to `apps/builder/src` needs no new `mini`.

```sh
OUT=/tmp/made-apps-open.json node tools/performance/made-apps-open.mjs
```

How large the package of an app made in Builder is, for each ready-made app, in a few seconds and with no Mini. `APPS=desk,stock` takes
only those, `PARTS=1` shows each file.

```sh
node tools/performance/made-app-size.mjs
```

App open times (first open and second instance of five apps, with p95 budgets; `BUDGET_SCALE=2` on a slower machine):

```sh
OUT=/tmp/mini-frame-opens.json pnpm --filter @mini/sdk exec node ../../tools/performance/frame-opens.mjs
```

What a big team costs: Home and a long Board while teammates change it, the inbox and an app made in Builder with many records, with
everybody online. Linux only (it reads `/proc`). It starts its own Portal and Mini in a new folder and removes both.

```sh
pnpm --filter @mini/sdk exec node ../../tools/performance/big-team.mjs --people 50 --tasks 1500 --items 300 --records 5000 --out /tmp/big-team.json
pnpm --filter @mini/sdk exec node ../../tools/performance/big-team.mjs --check
```

`--check` takes about a minute and looks only at counts, never at a time, so a busy computer cannot fail it: how much each screen
draws and how often it asks Mini. It exits with 1 and lists what was asked when a count is over `big-team.limits.json`. The limits leave
room for a request or two more; when a feature needs more than that, raise the limit in the same change and say why. Build the apps first
(`pnpm build`), then the host.

The protocol probe uses two app-view tokens and real event sockets. The UI probe
opens two actual Browser views through the shell. Both stream local animated
pages, stop a viewer, overflow the frame ring, resume it, and require replay and
viewer acknowledgements to restore streaming without disturbing the other
viewer. The UI probe stalls a real TCP reader through an IPv6 localhost proxy.
It requires IPv6 loopback and an unused matching port on `::1`.

JSON results default to the system temporary directory; `OUT` selects another
file. The UI probe also writes a screenshot there (`SHOT` and `ERROR_SHOT`
override its success/error screenshot paths). Failed assertions or setup errors
produce a nonzero exit. Expected browser console diagnostics remain in the
JSON; uncaught page errors fail the UI check.

Run the sustained process-tree workload:

```sh
ROUNDS=14 DWELL_MS=3000 SETTLE_MS=30000 OUT=/tmp/tree-memory.json \
  pnpm --filter @mini/sdk exec node ../../tools/performance/tree-memory.mjs
```

It installs the catalogue, warms eight views, then switches among Sysmon,
Dashboard, Teamboard, Browser, Agent, Notes, Terminal and Editor. Actions must
succeed. The Browser runs a local animated page that polls every second. Terminal
commands must produce standalone echo results. All eight documents, the Terminal
session and the live Browser tab must survive. Each round records host, engine,
PTY/other host-child and shell-browser RSS, plus the shell page's JavaScript heap.

The scripts record binary, catalogue and shell-entry hashes. `MINI_DEV_UI` can
select another built shell; otherwise they use `ui/shell/dist`.

RSS fields named `MB` are calculated as KiB/1024 (MiB). Summing process RSS can
count shared pages more than once, and macOS compression can lower resident
values without freeing logical allocations. The reported slope guard is a
workload budget, not proof that all memory leaks are absent. Inspect every round,
the heap, preservation checks and errors before interpreting a pass.

Frame timings include instrumentation and HTTP acknowledgements. They do not
measure native desktop input-to-paint latency or compositor presentation. A
single workload cannot establish a whole-app speedup; compare repeated,
interleaved baseline and candidate runs before making that claim.
