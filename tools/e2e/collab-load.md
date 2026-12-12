# Measuring Portal writes and cold recovery

Run from a built Mini checkout with the app packages, shell, JavaScript dependencies and a matching Mini binary. The existing collaboration harness starts a local Portal and two hosts with disposable data. These checks are opt-in. Choose a fresh output directory for each run.

## Concurrent writes

```sh
node tools/e2e/collab.e2e.mjs --binary target/release/mini \
  --app dev.mini.canvas --only portal-load \
  --load-rows 20,500,2000 --load-writers 2,10,25,50 --load-writes 10 \
  --out /tmp/mini-portal-load-01
```

The example shows the default matrix. Each cell gets a new room. The harness preloads 0 to 2,000 small rows in batches of up to 50, then starts 1 to 50 simultaneous request streams across the two host accounts. Each stream awaits its previous HTTP acknowledgement before issuing the next request. The write count is per stream. Multiple streams can update the same key. With zero preloaded rows, each stream creates one row then updates it. Split runs exceeding 25,000 POSTs to bound the retained event log.

Read `metrics.json` under `scenarios.portal-load.cells`. Each cell reports prefill time, measured write time, successful writes per second, HTTP status counts, acknowledged request and peer event latency in milliseconds, and both final snapshots' verification counts. Percentiles use nearest rank. Failed requests are counted separately and never retried. A failed request, missing or wrong peer event, sequence gap or duplicate, unexpected row, wrong value or different head fails the run. The default peer wait is 90 seconds per cell. Use `--converge-ms` to change it.

Use the same machine, build and matrix for each comparison. Record the revision, OS, CPU, storage type and run count. Write latency includes the local host proxy and Portal commit. Peer latency runs from POST start to the other host's app event. The benchmark does not isolate database queue time, measure a rendered view or simulate 50 distinct signed-in users. It exercises the room row limit with small values. Independently test large payloads and mixed workloads before setting a production capacity limit.

## Cold recovery

```sh
node tools/e2e/collab.e2e.mjs --binary target/release/mini \
  --app dev.mini.canvas --only rollout-rehearsal --measure-recovery \
  --out /tmp/mini-portal-restore-01
```

Read `metrics.json` under `scenarios.rollout-rehearsal.recovery`. The timer starts immediately before stopping the disposable Portal for restore. The backup has already been taken. `phasesMs` separates shutdown, file replacement, startup, epoch read, host reconnect, restored-data checks, replay wait, stability checks, both SDK views and a fresh write confirmed from the other host. The two cumulative observations include the harness's intervening checks and polling. The verified new write also includes the two-second stability wait. An incomplete run can have partial timings. Check `checks.json` and the exit status before reporting a recovery time.

Run `node --test tools/e2e/collab-load.test.mjs` to check the matrix parser and validation logic with an in-memory fixture. Real measurements require the two commands above.
