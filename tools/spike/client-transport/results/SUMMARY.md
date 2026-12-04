
### lan  (direct: 2 run(s), proxy: 2 run(s), split: 2 run(s), combo: 2 run(s))

| Measure | direct | proxy | split | combo |
|---|---:|---:|---:|---:|
| First load of the shell, ms | 729 (726 to 732) | 703 (694 to 711) | 709 (707 to 710) | 738 (718 to 757) |
| Open four apps, ms | 487 (442 to 532) | 531 (521 to 541) | 525 (512 to 538) | 580 (566 to 593) |
| Terminal key echo, median ms | 20 (20 to 20) | 20 (20 to 20) | 20 (20 to 20) | 21 (20 to 21) |
| Terminal key echo, p95 ms | 25 (22 to 28) | 24 (22 to 25) | 25 (22 to 28) | 29 (28 to 29) |
| Terminal 60 KB burst, ms | 92 (84 to 100) | 89 (84 to 93) | 90 (85 to 94) | 98 (93 to 103) |
| Agent reply, first text ms | 594 (593 to 594) | 620 (614 to 625) | 647 (605 to 689) | 702 (671 to 733) |
| Agent reply, last text ms | 2471 (2469 to 2472) | 2486 (2476 to 2495) | 2530 (2481 to 2579) | 2570 (2552 to 2587) |
| Reload of the shell, ms | 99 (98 to 100) | 97 (95 to 98) | 98 (96 to 99) | 126 (115 to 137) |
| Reachable after a drop, ms | 44 (43 to 44) | 126 (126 to 126) | 36 (36 to 36) | 134 (131 to 137) |
| Terminal usable after reload, ms | 295 (291 to 298) | 325 (304 to 345) | 292 (290 to 293) | 1737 (438 to 3035) |
| Terminal back by itself after a drop, ms | n/a | n/a | n/a | n/a |
| Idle bytes per minute (up+down) | 2790 (2790 to 2790) | 3567 (3564 to 3570) | 2790 (2790 to 2790) | 3518 (3459 to 3576) |
| Whole session, KB up | 262 (261 to 262) | 186 (186 to 186) | 257 (257 to 257) | 185 (183 to 188) |
| Whole session, KB down | 2765 (2651 to 2879) | 1727 (1726 to 1727) | 2157 (2146 to 2167) | 1260 (1259 to 1261) |
| Connections opened | 21 (21 to 21) | 2 (2 to 2) | 19 (19 to 19) | 2 (2 to 2) |
| Most connections open at once | 8 (8 to 8) | 1 (1 to 1) | 8 (8 to 8) | 1 (1 to 1) |

### home  (direct: 2 run(s), proxy: 2 run(s), split: 2 run(s), combo: 2 run(s), built: 2 run(s))

| Measure | direct | proxy | split | combo | built |
|---|---:|---:|---:|---:|---:|
| First load of the shell, ms | 1629 (1627 to 1630) | 1558 (1522 to 1594) | 1179 (1176 to 1182) | 1126 (1105 to 1146) | 723 (497 to 948) |
| Open four apps, ms | 1367 (1350 to 1383) | 1506 (1371 to 1640) | 2069 (2058 to 2079) | 1798 (1703 to 1892) | 2434 (2391 to 2476) |
| Terminal key echo, median ms | 53 (53 to 53) | 55 (54 to 55) | 54 (54 to 54) | 55 (55 to 55) | 87 (86 to 87) |
| Terminal key echo, p95 ms | 62 (61 to 62) | 68 (62 to 73) | 58 (55 to 61) | 86 (74 to 97) | 109 (96 to 121) |
| Terminal 60 KB burst, ms | 290 (153 to 426) | 140 (136 to 144) | 160 (159 to 161) | 148 (142 to 154) | 177 (169 to 185) |
| Agent reply, first text ms | 3509 (3217 to 3801) | 3186 (3162 to 3209) | 3257 (3252 to 3261) | 3402 (3268 to 3536) | 5743 (5649 to 5836) |
| Agent reply, last text ms | 5363 (5074 to 5651) | 5053 (5037 to 5069) | 5097 (5094 to 5100) | 5248 (5110 to 5386) | 7595 (7509 to 7680) |
| Reload of the shell, ms | 340 (337 to 343) | 345 (343 to 347) | 337 (335 to 338) | 363 (344 to 381) | 312 (308 to 315) |
| Reachable after a drop, ms | 139 (138 to 140) | 234 (231 to 236) | 135 (132 to 138) | 237 (231 to 243) | 6 (5 to 6) |
| Terminal usable after reload, ms | 1260 (1255 to 1264) | 2639 (1835 to 3442) | 1253 (1252 to 1254) | 1414 (1342 to 1485) | n/a |
| Terminal back by itself after a drop, ms | n/a | n/a | n/a | n/a | 2673 (2669 to 2677) |
| Idle bytes per minute (up+down) | 2322 (2322 to 2322) | 2891 (2856 to 2925) | 2322 (2322 to 2322) | 2906 (2892 to 2919) | 22532 (21297 to 23766) |
| Whole session, KB up | 269 (269 to 269) | 194 (194 to 194) | 265 (264 to 265) | 192 (192 to 192) | 72 (72 to 73) |
| Whole session, KB down | 2729 (2728 to 2729) | 1762 (1759 to 1765) | 2217 (2216 to 2217) | 1320 (1320 to 1320) | 1413 (1411 to 1415) |
| Connections opened | 20 (20 to 20) | 2 (2 to 2) | 19 (19 to 19) | 2 (2 to 2) | 4 (4 to 4) |
| Most connections open at once | 8 (8 to 8) | 1 (1 to 1) | 8 (8 to 8) | 1 (1 to 1) | 2 (2 to 2) |

### poor  (direct: 2 run(s), proxy: 2 run(s), split: 2 run(s), combo: 2 run(s), built: 2 run(s))

| Measure | direct | proxy | split | combo | built |
|---|---:|---:|---:|---:|---:|
| First load of the shell, ms | 6112 (6101 to 6122) | 5654 (5641 to 5666) | 3120 (3112 to 3128) | 2334 (2151 to 2517) | 1083 (1067 to 1099) |
| Open four apps, ms | 8820 (8577 to 9062) | 7712 (7688 to 7735) | 9661 (9602 to 9719) | 9210 (8652 to 9767) | 9788 (9767 to 9808) |
| Terminal key echo, median ms | 170 (169 to 170) | 169 (169 to 169) | 170 (169 to 170) | 170 (169 to 171) | 213 (197 to 229) |
| Terminal key echo, p95 ms | 185 (184 to 186) | 212 (187 to 237) | 178 (178 to 178) | 179 (171 to 187) | 303 (294 to 312) |
| Terminal 60 KB burst, ms | 1011 (877 to 1144) | 839 (835 to 842) | 960 (794 to 1126) | 744 (587 to 901) | 382 (357 to 406) |
| Agent reply, first text ms | 12259 (12208 to 12309) | 11936 (11824 to 12048) | 12290 (12282 to 12297) | 12304 (11939 to 12669) | 16507 (15533 to 17480) |
| Agent reply, last text ms | 14130 (14093 to 14167) | 13794 (13676 to 13912) | 14158 (14152 to 14164) | 14321 (13803 to 14838) | 18341 (17363 to 19319) |
| Reload of the shell, ms | 959 (955 to 963) | 975 (969 to 980) | 955 (954 to 955) | 957 (953 to 961) | 811 (807 to 815) |
| Reachable after a drop, ms | 470 (467 to 473) | 567 (566 to 568) | 470 (468 to 472) | 727 (582 to 872) | 5 (3 to 7) |
| Terminal usable after reload, ms | 6754 (6586 to 6922) | 5904 (4543 to 7264) | 7587 (7495 to 7679) | 6800 (6756 to 6843) | n/a |
| Terminal back by itself after a drop, ms | n/a | n/a | n/a | n/a | 2806 (2774 to 2838) |
| Idle bytes per minute (up+down) | 356612 (355959 to 357264) | 216086 (215964 to 216207) | 368316 (367746 to 368886) | 220973 (220914 to 221031) | 92925 (91539 to 94311) |
| Whole session, KB up | 299 (299 to 300) | 220 (220 to 220) | 292 (291 to 293) | 218 (218 to 218) | 75 (75 to 76) |
| Whole session, KB down | 2744 (2744 to 2744) | 1767 (1762 to 1771) | 2295 (2294 to 2296) | 1319 (1311 to 1327) | 1416 (1415 to 1417) |
| Connections opened | 23 (23 to 23) | 2 (2 to 2) | 20 (20 to 20) | 2 (2 to 2) | 4 (4 to 4) |
| Most connections open at once | 8 (8 to 8) | 1 (1 to 1) | 8 (8 to 8) | 1 (1 to 1) | 2 (2 to 2) |

## Walk-through (Task 16)

Two throwaway profiles on one Mac. Run 3: client = release build of 8adcf8b5 (desktop window), server = `mini serve --dev`
built at 44a66a50. Run 4 (lines 4, 5, 6, 8, 9): both sides rebuilt at de421578 with the shell UI, fresh client profile, paired again. Both reached through a Cloudflare quick tunnel. File names in the last column are the evidence kept
with the task's scratch notes (not committed). Tunnel hostnames, pairing codes and tokens are left out.

| Item | Result | How observed |
|---|---|---|
| 1. Add by pairing link; server lists the device | PASS | `POST /api/v1/environments` 201 (`env_e1c8342a88cf`, full, port 7430); server `GET /api/v1/relay/devices` lists the new device; key file written under `keys/kf` (`line1.txt`) |
| 2. Switch a window; a second stays local; both work | PASS | Agent pop-out on the remote (`windows-open.json`: environment `env_e1c8342a88cf`), main window switched to "This Mac" renders the local shell (`shots/run3/02-71491.small.png`), Settings pop-out renders (`02-71522`); remote main window `02-remote.small.png` |
| 3. Notes, Files, Terminal, Agent on the remote | PASS | All four render (`shots/run3/03-{Notes,Files,Terminal,agent}.png`). Terminal's zsh is a child of the server process (`line3-terminal-owner.txt`, ppid 99584). Agent turn on `mock-agent-1`, a model registered only on the server: "Done … 6.6 s · 500 in / 60 out"; the run's activity rows are in the server's `mini.db`, not the client's (`line3-agent.txt`, `line3-mock-provider.txt`) |
| 4. Cut the network 15 s: offline badge, terminal reattaches | PASS (run 4) | Re-run at de421578, the brief's 15 s cut (a 5 s cut is shorter than the link's 12 s dead-peer timeout by design). SIGSTOP on the tunnel's cloudflared: badge "offline" 12.8 s after the stop, "connected" 1.8 s after the resume; same remote zsh (pid unchanged), its loop's output continuous across the freeze (`run4/line4-summary.txt`, `line4-cut15.txt`, `04-after15.small.png`). Run 3 (5 s: badge stayed connected) kept in `line4-cut5.txt`. A hard cut (RST) needs pfctl/sudo: not run |
| 5. Quit and relaunch: window back on the remote, layout intact | PASS (run 4; was FAIL D5) | 2-pane layout (Agent, Terminal) saved under `mini.relay.layout.<environment id>…`, not the Relay session; quit from the app menu, relaunched the same profile: window "Studio Mini" back in 1.4 s, banner "Restored 2 panes: Agent, Terminal", terminal reattached to the same remote session (`run4/line5-summary.txt`, `05-after-relaunch.small.png`) |
| 6. Revoke the device on the server: "pair again" within 15 s | PASS | Run 3: Relay > Paired devices > Revoke, badge "pair again" after 3.4 s (`line6-session-revoke.txt`). Run 4 (D7, D8 fixed): `DELETE /api/v1/relay/devices/{id}` (Forget) with the window open: badge "pair again" 2.9 s later (`line6-forget2.txt`); the window shows "Studio Mini needs to be paired again. Remove it and add it again from the environment list." with "Use this computer instead", also after a relaunch, no retry loop (`line6-relaunch.txt`, `06-relaunch-pair-again.small.png`); removing and re-adding by a new pairing link works (`line6-repair*.txt`, `06-repaired.small.png`) |
| 7. Read-only pairing refuses writes with the server's message | PASS | `env_4f5c1b9f36a2` read-only; opening Terminal shows "This remote session is read-only." / "Terminal can't start", text that exists only in the server (auth.rs:254) (`line7-*.txt`, `07-ro-terminal.small.png`) |
| 8. Server-side notification appears natively on the client | PASS (run 4; was FAIL D6) | Headless server, `toast` deliver:true. With `notifications.enabled` off (the default): no `notification.shown`, no banner (`run4/line8-settings-off.txt`, `line8-off-server-events.txt`). With it on: the server emits `notification.shown` ("Agent", "2 new notifications", `line8-on2-server-events.txt`) and the client raises a macOS notice "Studio Mini · Agent" / "3 new notifications" via its osascript fallback (not an .app bundle, so glance text, no click) (`line8-on3-osascript.txt`, `08-on3-banner.png`) |
| 9. `files.pick` / `host.webview` from a remote app | PASS (webview) / NOT RUN (file chooser) | Run 4: `browser` installed on the server through review + confirm (`run4/line9-install.txt`, `line9-confirm.txt`) and opened in the remote window; the server reports `host.webview` unavailable (`headless`), so pages open in the shell's frame preview with the notice "Preview mode: pages open in a frame … The Mini desktop app shows them natively." Wikipedia loads (`09-browser-page.small.png`); a site that refuses embedding shows blank (`09-w3.small.png`), as the notice says. No dialog on the server machine. File chooser: `files.pick` is reached only from the Chromium pack's pages, which a headless server does not run, and the frame preview cannot reach a site's file input; to run it, serve from a desktop Mini with `browser-chromium` |
| 10. No environment: no file, no port, start-up unchanged | PASS | 5 alternating fresh-profile launches each of this build and the merge-base build (7f22f38b, no environments code): no `environments.json`, no listener on 7430-7499 for either; `runtime.json` after median 187 ms (branch) vs 195 ms (base), means 181 / 187 ms (`line10-launches.txt`) |

**After run 4 (de421578, lines 4, 5, 6, 8, 9 re-run): 9 PASS, 0 FAIL; line 9's file chooser NOT RUN.** Defects found in run 3, recorded there and fixed afterwards (D5-D8, re-checked in run 4):

- D5 (line 5): a remote window's pane layout is stored under the per-launch Relay session id, so it is lost on every
  client relaunch.
- D6 (line 8): a headless server never emits `notification.shown`, so its clients never raise a native notice.
- D7 (line 6): forgetting a remembered device does not revoke the Relay session redeemed with it; the live link stays up.
- D8 (line 6): a revoked environment's window shows the generic "Can't reach … Trying again" page, not "pair again".

Run 3 tallied 6 PASS, 3 FAIL, 1 NOT RUN. Its line 4 failed as worded, not as a defect: a 5 s silence is shorter than the link's 12 s dead-peer timeout, so the badge
never left "connected"; the brief for run 4 uses a 15 s cut. No new defect was found in run 4.

### Defects and their fixes

| Defect | What it was | Fixed in |
|---|---|---|
| D1 | A remote window's first load showed the no-token page instead of waiting for the connection. | 62b04dfd |
| D2 | The saved credential's key store name did not work on every key store. | 44a66a50 |
| D3 | A failed add used up the pairing code. | 44a66a50 |
| D4 | An app's sandboxed (null-origin) page could not load through a remote window's endpoint. | 8adcf8b5 |
| D5 | A remote window's pane layout was keyed by the per-launch Relay session, so a relaunch lost it. | 928a9dae, 17f58808, de421578 |
| D6 | A headless server never emitted `notification.shown`, so its clients raised no native notice. | 0617e4b4, 1de2d46d |
| D7 | Forgetting a remembered device did not revoke the Relay session redeemed with it. | 7121f4c2 |
| D8 | A revoked or mismatched environment's window showed "Trying again" instead of saying so. | 1034678d |

## Built transport (Task 16)

The "built" column is the shipped transport, measured with `real.mjs` (client 8adcf8b5, same session script, same
link shapes, two runs each on home and poor; no lan runs). Read it beside "combo" (proxy + local shell), the spike's
pick. It is not a like-for-like run:

- The link crosses the real internet through a Cloudflare quick tunnel; the simulated link sits between cloudflared
  and the Relay gateway. Every time includes the real path on top of the shaping (this is most of the extra echo,
  Agent and app-opening time).
- The counted bytes are plain HTTP/1.1 carrying the link's WebSocket: no TLS records. The spike's columns include
  their local TLS edge's, so "built" undercounts slightly against them.
- Chrome stands in for the desktop window (the endpoint's window token injected as `window.__MINI__`), and runs
  headed: headless Chrome 158 on the measuring Mac exits by itself about 30 s after launch.
- "Reachable after a drop" is not comparable: the window talks to the local endpoint, which stays reachable while the
  link is down. The terminal came back by itself in every built run (new row), where the spike's needed a reload.
- Immutable shell and app files may be answered from the client's local cache, as combo answered the shell's.

Data down, whole session: 1413 KB (home) and 1416 KB (poor) against combo's 1320 / 1319 KB, about 7% more, under
the 15% line set before the build, so no compression change is proposed. Idle traffic on home is about 22 KB a minute
against combo's 3 KB (cause not investigated); still small in absolute terms.
