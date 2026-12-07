# Client side of binary frames and `events.sub` (wiring)

Server side: `crates/mini-host/src/ws.rs` (`?frames=binary`, `events.sub {types, except}`), wire format
`crates/mini-host/src/engines/chromium/frame_wire.rs`. Decoder: `apps/browser/src/engines/frameWire.ts`.
`impl-wiring-frames-sub.md` was not there when this was written.

## How frames reach the Browser (traced)

`apps/browser/src/engines/offscreen.ts` `startFrames()` → `mini.on("webview.frame", …)` → sdk `MultiplexedEvents.subscribe`
→ for `webview.frame` a **direct** `EventsSocket` on the app's own token (not the shell). The host sends frames only to
sockets of the frame's app (`ws.rs`: `frame_app` / `wants(&topics, FRAME_EVENT)`), so the shell socket (shell token)
gets no frames at all. The binary path that matters is therefore the SDK's socket:

host `Message::Binary(MWF1…)` → `EventsSocket.onmessage` (binaryType `arraybuffer`) → `isWireFrame` → subscriber gets the
`ArrayBuffer` itself → `startFrames` (`e instanceof ArrayBuffer`) → `parseWireFrame` → `onFrame` → `decodeFrame`.
A frame the host cannot carry in binary still comes as the text event and goes down the old path. `offscreen.ts` needed
no change.

## What changed

- `sdk/js/src/events.ts`
  - `EventsSocket` opens with `&frames=binary`, `binaryType = "arraybuffer"`. A binary message with the `MWF1` header goes
    to `webview.frame` subscribers as an `ArrayBuffer` of exactly its bytes (the buffer itself; a view is copied to its
    range). Other binary messages are decoded as JSON text as before. `"*"` subscribers get text events only.
  - Optional `topics`: sent as `events.sub` on every open. The mux's frame socket uses `["webview.frame"]`, so that socket
    no longer carries every host event a second time (everything else comes through the shell).
  - `MultiplexedEvents.deliverFrame(data)` for `host.frame` from the shell → same subscribers as the frame socket.
- `sdk/js/src/mini.ts`: `b.on("host.frame")` → `muxEvents.deliverFrame`; `MiniEventMap["webview.frame"]: ArrayBuffer | MiniEvent`.
- `ui/shell/src/state/events.ts`: `createEventClient` gains `onBinary` (adds `frames=binary`, `binaryType`, hands
  `ArrayBuffer`s over) and `topics: EventTopicsSource` (sends `events.sub` on each (re)connect and when `watch` fires,
  only on the live socket). `withBinaryFrames(url)` exported.
- `ui/shell/src/frame/bridge.ts`
  - `shellEventTopics()`: always `types: ["*"]` with `except` = the high-rate types the shell itself never reads
    (`SHELL_UNREAD_TYPES`: `webview.event`, `webview.frame`, `engine.progress`, `storage.changed`, `app.event`) minus every
    type any registered frame subscribed to (ready or not). Any frame on `"*"` → plain `"*"`. `webview.frame` wanted ⇒
    `webview.event` kept (it names a page's owner). Why not a pure union: the shell's own readers (`eventTaps`,
    `handleEvent`) are many and not declared, so a union would silently starve them; a guard test greps the shell source
    so no non-test file outside bridge reads an excepted type (`engine.progress` is read on Settings' own socket,
    `pages/settings/engineLive.ts`, which sends no topics).
  - Recomputed on `events.sub`, `hello` (a new document clears subs), re-registration and unregister; debounced to a
    microtask; watchers told only when the JSON changed. `shellTopics` is the source handed to the client.
  - `forwardHostBinary(buf)`: page id from the header; owner learnt from text `webview.event`/`webview.frame` events
    (bounded LRU, 1024). Posts `{mini:1, type:"host.frame", data}` to ready frames of that app subscribed to
    `webview.frame`; the last recipient gets the original transferred, others a copy. Unknown page ⇒ dropped (never
    broadcast to other apps). Dormant today since the host sends no frames to the shell token, and the current SDK
    subscribes frames on its own socket; it is the path for a frame that subscribes through the shell.
- `ui/shell/src/state/store.ts`: the shell client passes `onBinary: forwardHostBinary, topics: shellTopics`.

## Known edges

- A frame that newly subscribes to an excepted type gets it only after the host processes the new `events.sub`
  (one microtask + one round trip). Events it already received stay in the union until it unsubscribes or reloads, so
  nothing it was getting stops.
- Shell socket and Settings' engine socket open without `except` for `engine.progress`: Settings keeps it.

## Tests

- `sdk/js/test/frames-binary.test.ts` (new): URL/binaryType, ArrayBuffer identity, view ranges, text fallback,
  `events.sub` on open, mux frame socket, `host.frame` delivery and rejection.
- `sdk/js/test/host.test.ts`: URL expectation now ends `&frames=binary`, binaryType asserted.
- `ui/shell/src/state/events.test.ts`: binary opt-in; `events.sub` on open, on change, after reconnect, not before open.
- `ui/shell/src/frame/shellTopics.test.ts` (new): topic computation, microtask/once-per-change watchers, source guard
  for shell readers, header page id, owner-only forwarding with transfer to the last recipient.

## Verification

- tsc clean: `ui/shell`, `sdk/js`, `apps/browser`.
- vitest: sdk/js 67 files / 1261 tests pass; ui/shell 251 passed + 2 skipped / 2806 tests; apps/browser 88 passed + 1
  skipped / 1287 tests (same as before).
- Biome: no findings on the lines I added (checked file by file). The repo-wide `node tools/lint-ratchet.mjs` fails
  on uncommitted work across the tree (e.g. noNonNullAssertion 7766→8012, clippy `cmp_owned` 0→3, and one count
  *below* baseline, useImportType 34→33). None of that comes from these files; left for the owners.
