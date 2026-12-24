# Updating Mini's Chromium

The Chromium engine is a pinned Chrome for Testing build (`apps/browser-chromium/manifest.json`). It does not update itself, and Mini
refuses to start it 43 days after that Chrome came out, because it is then too far behind on security fixes. So it needs a new
version every few weeks.

| Days since the release | What happens |
|---|---|
| 15 | `pnpm check:chromium` says so |
| 22 | `pnpm check:chromium` fails, and with it the gate, CI and the release preflight. People see a note in the Browser with the last day, and a warning in Settings › Browser engine |
| 36 | The Browser says it once more to people who closed the first note |
| 43 | Mini does not start it any more. Pages say why and offer Built-in |

## How to do it

1. Build Mini, so that the new version can be tried: `pnpm build && cargo build --release -p mini`.
2. Run the update:

   ```sh
   pnpm chromium:update
   ```

   It finds the stable version of Chrome for Testing, downloads it for all four systems (about 850 MB), checks each file against the hash
   Google's store states, and only then writes the version, addresses, hashes, sizes and release date. It raises the pack's version
   (a new file in `apps/browser-chromium/changes/`: commit it too), rebuilds, and tries the new version in a real Mini
   (`tools/e2e/chromium-pack.e2e.mjs`: download, start, pages, a private page). Nothing is written if a file is wrong.
3. Run `cargo test -p mini-host --test engines --test engines_automation` a few times with that Chrome as the installed one, then merge. A
   new Chrome can answer in a slightly different order, which shows only now and then: a test that fails once is worth a look.
4. People get it as an ordinary app update, so it has to be released before the last day that `pnpm check:chromium` names.

If Google's lists cannot be reached, look up the newest "Stable Channel Update for Desktop" on chromereleases.googleblog.com and name it
yourself. Leave out an "Early Stable Update": that one goes to a small share of people only.

```sh
pnpm chromium:update --version 159.0.8154.112 --released 2026-12-17 --source "<the address of that post>"
```

Behind a proxy, Node needs `NODE_USE_ENV_PROXY=1`.

The 42 days are the host's rule (`REFUSE_AFTER_DAYS` in `crates/mini-host/src/engines/er1.rs`). They protect people; do not raise them to
win time.
