# Testing

Mini is tested at six levels. Pick the lowest level that can catch the bug, and add a higher one only for what a lower one cannot see.

| Level | Tool | Proves | Needs |
| --- | --- | --- | --- |
| 1. Rust unit tests | `cargo test -p <crate>` | A function or module does its job | Rust |
| 2. Rust integration tests | `crates/*/tests/*.rs` | A crate's public behaviour, against real SQLite, real HTTP and real processes | Rust |
| 3. vitest | `pnpm -r test` | TypeScript logic: SDK, kit, shell state, app cores and workers | Node |
| 4. The real binary | `python3 tools/e2e-demo.py`, `node tools/shell-shots.mjs` | Portal, host, apps, agents and MCP together; the real shell in a browser | the `mini` binary, Chrome for shots |
| 5. The real window | `tools/desktop-check.sh` | The native window, WebKit-only problems, native pages, occlusion | Linux, Xvfb |
| 6. Shell quality | `tools/frames-check.mjs`, `tools/ui-audit.mjs` | Frames never reload; alignment and target sizes | the `mini` binary, Chrome |

Every pull request should run levels 1 to 3 for what it touched. Run 4 when you changed anything an app, the host API, a capability or the shell would notice.

## 1 and 2. Rust

```sh
cargo test -p mini-host                  # one crate, always
cargo test -p mini-host --test security  # one integration test file
cargo clippy -p mini-host
cargo test --workspace --exclude mini-desktop   # what CI runs; only when nobody else is mid-change
cargo test -p mini-desktop --lib         # the window crate's tests that need no display
```

Conventions:

* **Unit tests** live next to the code (`#[cfg(test)] mod tests`). **Integration tests** live in `crates/<crate>/tests/`: `mini-host` has `host.rs`, `security.rs`, `namespace.rs` (the `dev.mini.*` namespace rule), `portal.rs`, `schedule.rs`, `service.rs`, `sidebar.rs`, `engines.rs` and `intents_widgets.rs`; `mini-portal` has `api.rs`, `appconfig.rs`, `boardfields.rs`, `tasks.rs` with shared helpers in `tests/common/`; `mini-runtime` has `worker.rs`; `mini-mcp` has `connect.rs` and `mcp.rs`.
* **No mocks for the product.** Tests start a real host or portal on a free port with a temp profile and talk HTTP. Use the helpers in the existing test files (and `mini-caps/src/testutil.rs`) rather than inventing a new harness.
* **Security tests are first-class.** `crates/mini-host/tests/security.rs` holds the cases for token scoping, actor spoofing, path confinement, and "an approval covers exactly this input". A change to dispatch, grants or capabilities adds a case there.
* **Log files** (`crates/mini-host/src/logfile.rs`, [LOGS.md](LOGS.md)) are tested with a tempdir and a fake clock for rotation, and the log-scan canary tests also scan a real log file. A test that installs a global `tracing` subscriber or the panic hook gets its own file in `tests/`, because both are once-per-process. Never write to your real log folder from a test: set `MINI_LOG_DIR` or pass a tempdir.
* Keep tests fast (a second or two each) and independent: each makes its own temp dir. Never touch `~/.local/share/mini`.
* **The bundled catalogue.** `mini-assets` embeds `ui/shell/dist` and the packages and catalog from `packages/.local/` at compile time, so run `pnpm build` once in a fresh checkout. This directory is ignored by Git. Set `MINI_LOCAL_PACKAGES` when building Rust to embed a different directory containing both the catalog and its archives.
* The `mini-desktop` crate needs a display for most of its code. Its pure parts (cookie conversion, IPC nonce, URL policy, geometry, occlusion planning) have unit tests; the rest is covered by level 5. `crates/mini-desktop/scripts/smoke-linux.sh` checks cookie export and import against the real WebKitGTK under Xvfb, that an app iframe's IPC message without the per-launch nonce is dropped, and that a web, mail, phone or message link pressed in an app frame leaves Mini and no other link does (macOS and Windows are not run yet).

## 3. vitest

```sh
pnpm -r test                              # everything
pnpm --filter @mini/sdk test              # one package
pnpm typecheck                            # tsc for every package
```

* **SDK** (`sdk/js/test/`): a harness fakes the shell and the host, so bridge, intents, lifecycle, sidebar and occlusion are tested without a browser.
* **Shell** (`ui/shell/src/**/*.test.ts`): state and message validation (`bridgeMsg.test.ts`), the frame LRU, events, layout. Pure logic, no DOM where possible.
* **Apps** (`apps/<name>/test/`): the app's pure core and its worker with a fake `ctx`. Follow Notes: `test/fake-ctx.ts` is an in-memory `storage.kv`; every action is tested by calling the worker function directly, including bad input and the exact error message.
* **Kit**: components that carry logic (keyboard handling, focus scope) have tests next to them.

A good vitest test names a behaviour ("keeps the sidebar showing pinned notes"), not a function, and asserts on what a caller sees.

## 4. The real binary

Both scripts start their own host (and, for `e2e-demo`, a portal) on free ports in a temp directory, so they never touch your profile. Build first: `cargo build -p mini` (and `pnpm build` if you changed UI, SDK or apps, since those are embedded).

```sh
python3 tools/e2e-demo.py [target/debug/mini]     # standard library only; stops at the first failed check
node tools/shell-shots.mjs [target/debug/mini]    # SHOTS=/tmp/mini-shell-shots THEME=light|dark CHROME=...
KEEP=1 python3 tools/e2e-demo.py                  # keep the temp dir (logs, databases) to inspect
```

**`tools/e2e-demo.py`** walks the demo flow through the public HTTP APIs only: seeds a portal with the Acme org, connects the host to it, switches context, installs apps from the bundled catalog and the review, runs worker actions as the person and as an agent, approves and denies agent requests, checks the activity log and that a member cannot read the org audit log, and more. It prints one `ok` line per check.

**`tools/shell-shots.mjs`** sets up everything through the host API (connect account, install, switch context), then drives the real shell in headless Chrome like a person would, saves light and dark screenshots, and **fails on any console error**.

### Adding a check to `e2e-demo.py`

```python
# inside run(): `api(method, path, body)` returns (status, json) with the shell token
s, r = api("POST", "/api/v1/actions/invoke", {"action": "notes.create.v1", "input": {"text": "x"}})
check(s == 200 and r.get("status") == "ok", "user runs notes.create.v1", r)   # third argument is printed on failure
```

Put the check where the state it needs already exists, keep it independent of later steps, and make the message say what is true when it passes.

### Adding a check to `shell-shots.mjs`

```js
// uses the shared check(cond, what, detail), `page`, and `snap(name)` from the script
await page.click('button.app-btn[aria-label="Notes"]');
const frames = page.frames().filter((f) => f.url().includes("/apps/dev.mini.notes/"));
check(frames.length > 0, "Notes opens in a sandboxed iframe");
const txt = await frames[0].evaluate(() => document.body.innerText);
check(txt.includes("Launch checklist"), "Notes shows the notes created through the worker", txt.slice(0, 200));
await snap("02-notes");
```

Click and read the way a person would (accessible names such as `aria-label`, visible text) rather than through incidental CSS classes.

## The per-app browser checks and the dev host

`tools/e2e/*.e2e.mjs` check Notes, Terminal and Editor against `tools/dev-host`, a stand-in host with a fake shell, in headless Chrome (`node tools/e2e/notes.e2e.mjs`). They need `pnpm build` first, because the dev host serves `packages/.local/`. See `tools/README.md`. With `--binary` they run against the real `mini serve` instead. There the Built-in engine has no window, so `tools/e2e/browser.e2e.mjs` covers the Browser's iframe fallback, not native pages. A new app gets one by copying `tools/e2e/notes.e2e.mjs` and the helpers in `tools/e2e/lib.mjs` (`setup`, `check`, `snap`, `done`). The documentation for app developers shows a complete example (`developer/examples/water/e2e/water.e2e.mjs`).

**`tools/e2e/agent-scroll-perf.mjs`** measures what the Agent thread's backdrop blur costs while it scrolls (idea I08). It starts the real host on a temporary profile, seeds an 80-turn chat with no model, sets the forest backdrop (the only Agent look that blurs: the composer), and scrolls the thread end to end with `requestAnimationFrame`, alternating "glass" with "solid" (`data-transparency="reduced"`, which sets every blur token to `none`). It fails if the glass run does not blur or the solid run still does, and prints frame intervals, long animation frames and the GPU Chrome used. `--compare mask` (idea I16) keeps the blur as shipped and alternates the thread's top-edge fade mask ("masked") with the mask forced off ("bare"); it fails if the masked run has no mask in force or the bare run still has one. The figure is Chrome's compositor, not the WKWebView the app ships in. Run it with `--binary target/debug/mini` (add `--headed` on a Mac to watch). It runs Chrome for Testing, not the WKWebView the app ships in, so it is not part of the gate. Recorded on an Apple M5 Pro (ANGLE Metal), 5 runs each way, 4,203 px of scroll: both variants held 16.7 ms median and p99 16.8 ms, with no frame over 20 ms and no long animation frame. In Chrome on an M5 Pro no frame was dropped either way. That is all it shows: `requestAnimationFrame` is capped at vsync, so equal 16.7 ms medians cannot tell glass from solid on a GPU with this much headroom, and Chrome is not the WKWebView the app ships in. Whether the bar and composer blur cost frames on a weaker GPU or in WKWebView is **open**: it needs this script, or per-frame compositor time, run on that hardware. Until then Classic's glass fills and blur tokens stay as they are, and "Reduce transparency" remains the one switch that makes glass solid.

## 5. The real window: `tools/desktop-check.sh`

```sh
tools/desktop-check.sh target/debug/mini          # Linux; needs xvfb-run, ImageMagick (import), xdotool, python3, curl
SHOTS=/tmp/mini-desktop-shots KEEP=1 tools/desktop-check.sh
```

Starts Xvfb and the real desktop app (WRY + WebKitGTK), opens a login page from a tiny local server, drives a native page in the Browser pane, opens the palette over it and checks the page is still shown and the pop-up is visible (occlusion), and **fails when WebKit logs a console error or security refusal** in the shell or any app frame. When `/usr/bin/google-chrome` exists it also installs the Chromium engine pack and checks that a signed-in cookie survives a switch from Built-in to Chromium and back; that step needs this real window, because under `mini serve` the Built-in engine is `available: false` (CONTRACT § 3.6). Use it for anything that touches CSP, the sandbox, native pages or window code, because headless Chrome behaves differently from WebKit. Screenshots go to `$SHOTS`. CI runs it on Linux with `WEBKIT_DISABLE_COMPOSITING_MODE=1`.

### Looking at team features: `tools/team-window.mjs`

```sh
pnpm build && cargo build -p mini
xvfb-run -a -s "-screen 0 1440x900x24" node tools/team-window.mjs --shot /tmp/team.png   # one picture
DISPLAY=:0 node tools/team-window.mjs --apps dev.mini.notes,dev.mini.schedule            # stays open until Ctrl+C
```

Who is here, discussions, the team shelf and Home's team news draw nothing for a person alone, so they are easy to change without ever seeing them. This opens the real window for one person of a three-person workspace on a Portal of its own: two teammates are online, one of them in a note, with open and resolved discussions, something handed over and two things on the shelf. `--empty` gives the team with nothing shared yet, for the empty states, `--alone` a team nobody else has come to yet, and `--as` what the person may do there: `org-admin` is the one who may invite people. It is for looking, not a check, and it needs no Chrome.

* A machine without a screen needs `xvfb-run` and the window's packages from `SETUP.md`. `mini` built without them has no window.
* An official app's package must be the one built into the binary: after `pnpm build` changed one, run `cargo build -p mini` again, or its install is refused with `reserved_namespace`. A shell change alone needs only `MINI_DEV_UI=ui/shell/dist` and a rebuilt shell.
* To read or press things from a script, start it with `WEBKIT_INSPECTOR_HTTP_SERVER=127.0.0.1:7990`. That address then lists the shell and every app frame, and each takes `Runtime.evaluate` over a WebSocket. `xdotool` gives real keys, presses and window sizes.
* A test that needs the window beside its teammates can pass `window: true` for one person of `tools/e2e/two-people.ts`.

### Trying things as a whole team: `tools/team-live.mjs`

```sh
pnpm build && cargo build -p mini
export CHROME=/path/to/chromium                          # tools/chrome-path.mjs says which one is taken without it
node tools/team-live.mjs up --made desk,equipment        # a Portal and five people, in about ten seconds; it runs on
node tools/team-live.mjs run /tmp/try.mjs                # as often as you like, in the same team
node tools/team-live.mjs shot Ben /tmp/ben.png
node tools/team-live.mjs down
```

Everyone has a Mini of their own and Mini's real shell in a Chromium window: an admin, two members, somebody who may only look and a
guest, or whoever `--people` names. `--made` adds ready-made apps of Builder to all of them, and `--made-html /tmp/board.html` apps
from pages you wrote (`local.liveboard`). `--shelf tools/fixtures/thirty-made-apps.json` has the people share the apps of a list, as a team
that has made many does. A script gets the people and presses what a person would press:

```js
export default async ({ who, check, until, must }) => {
  const asha = who("Asha"), ben = who("Ben");
  await check("Ben sees what Asha shares", async () => {
    await (await asha.open("local.livedesk")).getByRole("button", { name: "Share", exact: true }).click();
    await until("Ben to hear of it", async () => (await ben.words()).includes("Asha"));
  });
  await ben.offline(); // their Mini loses the Portal; ben.online() brings it back
};
```

* `two-people.ts` is what it stands on. A check that should stay goes there as a test, or into `tools/e2e`; this is for finding out.
* After a rebuilt shell alone, start it with `MINI_DEV_UI=ui/shell/dist`. After `pnpm build` changed an app, build `mini` again.

### Old and new Minis together: `tools/e2e/older-mini.mjs`

A team updates one by one, and its Portal at another time again. What a feature adds to shared data (a room, an entry, a field, a word in
a request) therefore meets Minis and Portals that have never heard of it. `older-mini.mjs` builds the Mini of the day before, or of any
commit, into a folder beside this one (where that day's main does not build, it takes one a little earlier), and `two-people.ts` gives it to
whoever you say:

```sh
pnpm build && cargo build -p mini
node tools/e2e/older-mini.mjs                             # or: … older-mini.mjs <commit> <folder>
export MINI_E2E_BINARY=$PWD/target/debug/mini MINI_E2E_OLDER=$PWD/../mini-older
cd apps/builder && npx vitest run test/older-and-newer    # apps made in Builder, in every mix of versions
```

```ts
const t = await team({ people: ["Asha", { name: "Ben", mini: "older" }], apps: ["dev.mini.notes"], portal: "older" });
const { openTeamRecords } = await t.of("Ben").module<typeof import("…/teamRecords")>("sdk/js/src/teamRecords.ts");   // as Ben's Mini has it
await t.of("Ben").update();            // Ben updates: the same profile, with what waited in it
await t.portal.start("newer");         // after t.portal.stop()
```

* Mini's own apps work together in their `*two-people*` tests, where everybody has the newest Mini. `mixed-teams.mjs` runs the same tests
  with one of the two on the older Mini and the older page: `node tools/e2e/mixed-teams.mjs`, or with names of apps. `MINI_E2E_MIX=older,newer`
  says who has which, by place (as it stands, the second person has the older one). It lists what fails only with an older teammate. Read
  each of those: the older page may just lack the button that the test presses, and only what somebody loses is a fault.
* An app's own page as each version has it, one beside the other: `page-of.ts`, used in `apps/tables/test/older-and-newer.integration.test.ts`
  and in Board's.
* What only Mini's window does (rules, request forms, due dates, a record and its Board task) is in `ui/shell/src/state/olderAndNewer.e2e.test.ts`.
  Two computers of one person, one of them from before: `await t.join({ name: "Laptop", sameAs: "Kim", mini: "older" })`, used in
  `apps/builder/test/own-devices.integration.test.ts`.
* Without `MINI_E2E_OLDER` such a test is skipped (`hasOlder`), so CI does not run it: run it when you change what people share.
* `MINI_E2E_OLDER_BINARY` names the older binary where it is not in that folder's own `target/debug`. Never build two checkouts into one
  `CARGO_TARGET_DIR`: Cargo takes the crates of one for the other's, and both binaries are then the same version.
* What an older Mini sends to the Portal of today is also in `crates/mini-portal/tests/integration/older_minis.rs`, which CI runs.

There is no automated check of the macOS and Windows windows yet; verify those by hand when you change `mini-desktop` (`crates/mini-desktop/README.md` lists what to look at on each platform).

## 6. Shell quality checks

Both scripts start a fresh host with the real binary and drive the shell in headless Chrome.

```sh
node tools/frames-check.mjs [target/debug/mini] [--ui DIR] [--rounds N] [--measure-only]
node tools/ui-audit.mjs [target/debug/mini]              # STRICT=1 exits 1 on any finding; JSON=out.json
```

* **`frames-check.mjs`** installs Notes, Terminal, Editor, Browser and Agent, then switches between them, splits panes, docks, moves a view to the sidebar and resizes the window. It asserts that **no app iframe navigates again after its first load** (switching must never reload a frame), that the Terminal keeps its session and scrollback, and it prints renderer memory and time-to-switch. `--ui DIR` serves another shell build so you can compare two builds; `--measure-only` prints numbers without failing.
* **`ui-audit.mjs`** audits the core pages at four sizes in two themes and reports `small-target`, `text-clipped`, `h-overflow`, `focus-clipped`, `icon-off-centre`, `row-height`, `padding-mismatch` and `baseline` findings. As a module (`import { audit, summarize } from "./ui-audit.mjs"`) it audits any Playwright page, which is how you check a new page: call `await audit(page)` after the page settles and fix every finding.

Neither is part of CI yet. Run them before a change to the frame, the sidebar, panes or kit components, and attach the numbers or findings to the pull request.

## Browser checks: ground rules

* `tools/chrome-path.mjs` picks the browser: `CHROME` when set; on macOS a Chrome for Testing already on the disk, then the installed Chrome; `/usr/bin/google-chrome` elsewhere. `node tools/chrome-path.mjs` prints the pick. Containers need `--no-sandbox`, which the helpers already pass. If headless Chrome closes itself about 30 seconds after launch, see "Headless Chrome closes itself" in `SETUP.md`.
* Wait for state, not time: `waitForSelector`, `waitForFunction`. Use `waitForTimeout` only to let an animation finish before a screenshot.
* A screenshot taken in the middle of an animation of a `backdrop-filter` overlay can make headless Chrome drop later mouse input; wait for the animation first (the helpers do).
* Do not use `deviceScaleFactor` above 1 in checks that click: higher values made headless Chrome drop input in our runs (`MINI_DSF`).

## CI

`.github/workflows/build.yml` runs on every push to `main`, every pull request and by hand, on macOS (arm64), Linux (x64) and Windows (x64), and cancels superseded runs.

1. Install the Linux packages for the window (and Xvfb, xdotool, ImageMagick for the desktop check).
2. `pnpm install --frozen-lockfile`.
3. `pnpm build`: case check, SDK, UI, shell, apps, packages.
4. `cargo test --workspace --exclude mini-desktop`, then `cargo test -p mini-desktop --lib`.
5. `cargo build --release -p mini`.
6. Linux only: `tools/desktop-check.sh` and `crates/mini-desktop/scripts/smoke-linux.sh` under Xvfb.
7. Upload the binary (and the desktop-check screenshots).

`release.yml` runs on tags (`v<version>`): it checks the tag against the Cargo version, builds, signs and packages for each OS, and drafts the release; see `docs/RELEASING.md`.

To reproduce CI locally, run steps 2 to 5 yourself; they are the same commands.

## Writing a good test: a checklist

1. It fails without your change. (Revert the fix and see it fail.)
2. It asserts on behaviour a user or caller would notice, including the **error message** for failures.
3. It uses real storage, HTTP and processes, and a temp dir.
4. It does not depend on the clock, the network, another test, or your profile.
5. For a security rule, there is a test that the **forbidden** thing is refused, not just that the allowed thing works.
6. It is fast enough that people will run it.
