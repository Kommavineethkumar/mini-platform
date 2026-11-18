# Performance evidence

This directory preserves the runtime evidence for the performance pass started
on 17 November 2026. Final verification continued after midnight on 18 November
in Asia/Kolkata. The main report is `docs/PERFORMANCE-2026-11-17.md`.

- `browser-frame-protocol.json`: real host, two view tokens and real Chromium
  pages. All 18 checks passed, covering streaming, app ownership, stale/future
  acknowledgements, flow control and replay after a reader stalls.
- `browser-frame-ui.json`: the built shell and two actual Browser views. All 16
  checks passed, including canvas draws, viewer acknowledgement accounting,
  blocked-reader recovery and zero uncaught page errors. Console diagnostics
  remain separate from uncaught errors.
- `serve-signals.json`: the old SIGTERM case left its tracked engine processes
  alive. Fixed SIGTERM and SIGINT cases exited cleanly, removed the runtime file
  and left no tracked engine children alive before harness cleanup.
- `native-component-probe.json`: visible native WKWebView component probes with
  synthetic events. It records the tested binary hash, permission limits and
  raw results. It predates the server-signal fix, which changes server shutdown,
  and does not establish trusted input-to-paint latency or compositor FPS.
- `tree-memory.json`: the final 14-round whole-process workload, with successful
  actions, exact Terminal echo results, a live Browser page, all eight documents
  preserved and zero failures. All 21 packages were installed. Process RSS is a
  resident trend with shared-page/compression caveats, not universal leak proof.
- `memory.html`: interactive plot of those samples, including the final settle
  period. Page heap is displayed separately from process RSS.
- `size-budget.json`: current binary, individual package and total catalogue
  limits all passed; all 21 package payloads were found in the binary.

The frame runs used Google Chrome for Testing 158.0.8127.18 in headless-shell
mode. Their binary, package catalogue and built-shell entry hashes are in each
JSON file. They used the current release containing the signal-cleanup fix.
Local synthetic pages and forced slow readers establish behavior for those
workloads; they are not a whole-app speedup or a guarantee about arbitrary sites
and network conditions.

Reusable workload scripts and invocation instructions are in
`tools/performance/README.md`. Results are deliberately separate from the
scripts, so rerunning verification does not overwrite the preserved evidence.
The temporary browser executable used for this pass was removed after the final
process audit; select another existing executable when reproducing a run.
