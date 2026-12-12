> Retired and removed on 2026-11-26: the source folder `apps/voice-island` no longer exists; the Switch migration for installed copies remains. This report is history.

# Voice Island: maturity research

Date: 2026-11-07. Scope: `apps/voice-island` (manifest, `src/`, `test/`), plus the shell and desktop items it depends on (CHANGE_REQUESTS VI1 to VI5). Research and documentation only; no code was changed. The speech path is shared with the Voice app and is covered in `voice.md`; this file covers what is different.

Key: P0 blocks daily use or is a correctness hole. P1 is expected by people who use this category. P2 is delight. Size: S up to 2 days, M up to 2 weeks, L over 2 weeks.

Priority rationale: IS1 is the only P0 because the bar is only useful if it can be reached from anywhere, and today it needs the shell to have the keyboard. The shell-side items (IS2 to IS4) are P1 because each one has a clear failure mode that the person would notice. IS5 (duplication) is P1 because the two copies have already drifted, which is a correctness risk and not just tidiness.

## 1. Current state

### 1.1 What it is

- A floating voice bar at the top of the screen (the "topbar-island" slot) with a full "stage" view that opens from it. The same voice session as the Voice app, but always reachable from the shell.
- Manifest `apps/voice-island/manifest.json`: views `main` (pane default) and `bar` (slot `topbar-island`, `keepAlive: true`). Actions `voiceisland.say.v1` and `voiceisland.stop.v1`.
- Capabilities: `model`, `shell.views`, `actions.invoke`, `device.microphone`. Same shape as Voice.
- Settings (10): `shortcut` (Alt+Space default; Ctrl+Space, Ctrl+Alt+Space, F9), `wake` (listen or tap), `afterReply` (close or listen), `autoSend` (on), `speakReplies` (on), `inputDevice`, `provider`, `language`, `voice`, `rate` (1). Note that `afterReply` and `wake` have no equivalent in the Voice app.

### 1.2 Session model (pure reducer)

- `src/core/session.ts` holds the state. Phases: `off`, `starting`, `ready`, `listening`, `thinking`, `answering`, `error`. `muted` is a flag, not a phase; `face()` shows "muted" over starting, ready and listening (lines 25 to 29). The session stays open while muted; only the microphone is off.
- `src/core/modes.ts` is the `ModeClient` for the shell's `island.mode` (rest, bar, stage), including handling of refused requests.
- `src/core/keys.ts`: `isDown` and `isUp` for the shortcut (lines 6 and 16), `isMuteKey` (⇧⌘M, or Ctrl+Shift+M) line 34, `isEndKey` (⌘. or Ctrl+.) line 36. Escape is handled in `ui/Island.tsx` line 94: it closes the stage when open, otherwise it ends the session.

### 1.3 UI

- `src/ui/Island.tsx` (168 lines): bar and stage markup, the status line (`role="status"`, `aria-live="polite"`, line 165), a key hint in the stage ("hold to talk", "esc fold back", "⌘. end", line 159), and a toggle button with an accessible label (lines 162 to 163).
- Visual layers: `ui/scene.ts` (185 lines, night scene), `ui/orb.ts` (192 lines), `ui/draw.ts` (117 lines), `ui/fold.ts` (108 lines; `layersAt(eIn, reduced)` at line 25 gives a reduced-motion path). `Island.tsx` reads `prefers-reduced-motion` (line 58).
- Visibility: the shell's `visibility` message calls `sc.setVisible` (line 79), and the document `visibilitychange` is also listened to (line 81).
- `ui/Home.tsx` (58 lines) and `ui/palette.ts` (10 lines) are small view and palette files; their roles were not traced in this pass. The palette gap is VI2 in section 1.6.

### 1.4 Code and duplication

- `src/controller.ts` is 418 lines here and 309 lines in the Voice app. Eight platform and core files are byte-identical to `apps/voice/src` (`platform/recorder.ts`, `platform/shellmic.ts`, `platform/tts.ts`, `platform/webspeech.ts`, `platform/mic.ts`, `core/providers.ts`, `core/speechText.ts`, `core/level.ts`). Six more differ in part (`platform/host.ts`, `core/handoff.ts`, `core/keys.ts`, `core/errors.ts`, `core/types.ts`, `core/settings.ts`).
- The settings defaults differ: Voice Island's `core/settings.ts` has `shortcut`, `wake`, `afterReply` and `autoSend`, which Voice does not. The shortcut logic (`keys.ts`) is also different.

### 1.5 Tests

About 61 test cases across `test/controller.test.ts` (288 lines), `test/session.test.ts` (104 lines), `test/modes.test.ts` (86 lines), `test/fold.test.ts` (89 lines), and `test/shellmic.test.ts` (99 lines).

### 1.6 Open change requests that affect the island

From `docs/CHANGE_REQUESTS.md`, all open:

- **VI1**: the shell's `bridgeMsg` ignores unknown message types, so Voice Island adds a second `window` listener in `VoiceIslandHost.tsx` for `island.mode` and `island.start`. Suggests one dispatcher.
- **VI2**: a "voice" command is not in the shell's `COMMANDS` or the native menu, so the palette and menu cannot start it. `command("voice")` already works.
- **VI3**: `occlude(reason)` does not signal when native pages are actually replaced by pictures, so the stage waits two frames. Asks for `whenOcclusionReady()`.
- **VI4**: the shortcut works only while the Mini window has the keyboard. A global OS shortcut (default ⌥Space) would need tap-to-talk, because hold needs key-up events the OS shortcut does not give. Also: the top band cannot be dragged while the island covers it, and the original's cover over the sidebar is not implemented (stage covers the content area only).
- **VI5**: `sdk/js` gained `island.ts`, but `sdk/types` has no entries for `island.mode` and `island.start`.

All five are marked open. VI2 and VI4 are the two that decide whether the island can be reached at all, so they are the most important for maturity.

### 1.8 Known risks

- Two different shortcut defaults exist: Alt+Space in `manifest.json` and ⌥Space in VI4's description of the shell. A person who moves between the Voice app and the island may find the same key does different things.
- The controller and platform code are copied, so a fix to the microphone path, barge-in or run hand-off can land in one app and not the other. The drift list in section 1.4 shows this has already happened.
- The stage covers only the content area (VI4 c), so the sidebar stays usable while a session is live. That can confuse a person about where the session is.

### 1.7 What already works well

- The session is a pure reducer (`core/session.ts`) with explicit phases, so transitions can be tested without a DOM. `session.test.ts` (104 lines) covers them.
- Mute is a face, not a phase: the session stays open and only the microphone stops (`face()`, lines 25 to 29). Muting does not end a conversation.
- Escape closes the stage first and only ends the session when the stage is closed (`Island.tsx` line 94), so a stray Escape does not lose a conversation.
- The key hint in the stage lists the shortcut, Escape and ⌘. (line 159), so the controls are shown where they apply.
- Status changes go to a polite live region (`role="status"`, `aria-live="polite"`, line 165), and the toggle button has a label that changes with its action (lines 162 to 163).
- Reduced motion is respected in two places: the fold has a reduced path (`layersAt`, `fold.ts` line 25) and the island reads `prefers-reduced-motion` (`Island.tsx` line 58). `fold.test.ts` (89 lines) covers the fold.
- The bar view is marked `keepAlive: true` in the manifest, which asks the shell to keep it running between uses.

## 2. Mature references

| Product | What makes it feel mature | Source |
| --- | --- | --- |
| Apple Human Interface Guidelines, Live Activities | Designed to be glanceable. The guidance covers one interactive element at most, ending the activity when the task ends, and keeping sensitive information off glanceable surfaces. | [Live Activities](https://developer.apple.com/design/human-interface-guidelines/live-activities.md) |
| Wispr Flow (Flow Bar; third-party docs summary) | The Flow Bar is shown by default, and the navigation docs list a Flow Bar setting. | [Wispr Flow docs](https://docs.wisprflow.ai/articles/6391241694-Use-Flow-hands-free) (URL not re-verified in this pass) |
| Superwhisper (recording window) | The recording window is documented as its own interface, separate from the settings pages. | [Recording window](https://superwhisper.com/docs/get-started/interface-rec-window) |

What these examples suggest:

- Apple's guidance fits the bar's compact state: one clear status, one action, and nothing private on a glance surface.
- Wispr's bar is on by default, so the feature is visible without a click. Mini's bar appears only when the shell shows it, so discoverability is the gap to check.
- Superwhisper gives recording its own surface. Mini's stage is larger; each state of the stage should earn its space. This is a judgement, not a sourced finding.

## 3. Original Mini and Aside equivalents

| Capability | Original Mini (README; PARITY) | Aside | Mini today |
| --- | --- | --- | --- |
| Voice pill in the menu bar | Metal pill with fold animation (PARITY lists it; the fold exists in code, so the row is stale) | No equivalent documented | Top bar island with fold (`ui/fold.ts`) |
| Voice stage | WebGL night scene (README) | No equivalent documented | Stage view; night scene in `ui/scene.ts` |
| Global shortcut | ⇧⌘Space from anywhere | No equivalent documented | Only while the shell has the keyboard (VI4) |
| Island SDK | Prototype in the original | No equivalent documented | `sdk/js/src/island.ts` exists (VI5) |
| Mute and end keys | Not checked against the original | No equivalent documented | ⇧⌘M mute; ⌘. end (`keys.ts`) |
| Reduced motion | Not checked against the original | No equivalent documented | `prefers-reduced-motion` respected (`Island.tsx` line 58; `fold.ts`) |

PARITY.md is stale for two items: the fold animation exists, and barge-in exists in the Voice app. The Aside rows are empty because Aside's public docs do not describe an equivalent; this is a finding, not a product gap in Aside.

## 4. Gap list

| # | Gap | Why it matters | Pri | Size | Acceptance criterion | Host or contract dependency |
| --- | --- | --- | --- | --- | --- | --- |
| IS1 | The shortcut works only while the shell has the keyboard | The bar is useful only when Mini is in front; the original's pill was reachable from anywhere | P0 | L | With another app focused, the global shortcut (default ⌥Space, configurable) opens the bar and starts tap-to-talk within 300 ms on macOS, with no key-up needed | Global hotkey in `mini-desktop` (VI4 a); `command("voice")` (VI2) |
| IS2 | Covered-bar state is not reported | If a full-screen app covers the bar, the stage starts before the picture is ready; the person may not see it | P1 | M | When the stage opens while occluded, it starts only after `whenOcclusionReady()` resolves; a test fixture checks the order | Shell `occlusion.ts` signal (VI3) |
| IS3 | No palette or menu entry for "voice" | Users look for it in the palette and the menu; the command exists but is not listed | P1 | S | Palette and native menu list "Start voice", and it calls `command("voice")` | Shell `COMMANDS` and menu (VI2) |
| IS4 | Two shell bridge listeners (`island.mode`, `island.start`) | A second dispatcher is a silent failure risk; the shell drops unknown messages | P1 | M | One dispatcher handles both messages; a test sends each message and checks the reply | Shell `bridgeMsg` (VI1) |
| IS5 | Duplicated code with the Voice app | A fix to the microphone path or barge-in has to be made twice; the two have drifted | P1 | M | One shared module, used by both apps, with both test suites green | Monorepo package for voice core (same as `voice.md` V11) |
| IS6 | No dedicated "bar" text for the answer | The bar shows status, not the answer; a glance does not say what Mini replied | P1 | M | After a reply, the bar's status line shows the first sentence of the answer for 5 s, then returns to the status | Agent answer exposure (CR V1 in `voice.md`) |
| IS7 | Bar hides shortcut hints; only the stage shows them | The mute and end keys are not discoverable from the bar | P2 | S | The bar's tooltip shows the shortcut, ⇧⌘M and ⌘. | None |
| IS8 | Settings differ from the Voice app and are not explained together | `wake` and `afterReply` are island-only, so the two apps behave differently for the same person | P2 | S | A short note in Settings says which options apply to the bar, and the Voice app shows the same defaults | None |
| IS9 | Stage cannot cover the sidebar | The original covers the window; Mini covers the content area only, so the sidebar stays visible under the stage | P2 | M | With the stage open, the sidebar is covered or dimmed, and Escape still closes it | Desktop cover option (VI4 c) |

## 5. Quick wins (each under a day)

1. Add the shortcut, ⇧⌘M and ⌘. to the bar's `title` text, as well as the stage hint at `Island.tsx` line 159 (IS7).
2. Add a test that Escape closes the stage when it is open and ends the session otherwise (`Island.tsx` line 94). The behaviour is in code; this pass did not check whether a test covers it.
3. Extend `test/fold.test.ts` for the reduced-motion path in `layersAt` (line 25), so both paths are covered.
4. Add `island.mode` and `island.start` to the `BridgeMessage` type in `sdk/types` (VI5). This is a type-only change.
5. Confirm and test what a live session does when the shell sends `visibility: false` (`Island.tsx` line 79). Record the result in `test/controller.test.ts`.
6. Check that the status line's `aria-live` text also announces mute and unmute, not only the transcript (`Island.tsx` line 165). Add the change if it does not.
7. Write one table in Settings that shows which of the ten options apply to the bar, to fix IS8 for the owner.

## 6. Open questions for the owner

1. Is Voice Island a separate product, or the same app shown in a different place? If the same, IS5 should merge the two apps' code and manifests.
2. The shortcut default differs in two places: Alt+Space in the app's settings and ⌥Space in VI4. Pick one for both. (General macOS behaviour, not sourced: Option+Space types a non-breaking space in many text fields.)
3. Should the global shortcut be tap-to-talk only (VI4 says hold cannot be global), or should hold use a different path?
4. Should the bar show transcript text at all, or only a state? Apple's guidance says keep sensitive information off glanceable surfaces, and a transcript is sensitive.
5. Should the stage cover the sidebar (IS9, the original did)?
6. Are ⇧⌘M (mute) and ⌘. (end) the right defaults, and should they be configurable?
7. Where does the answer appear while the stage is closed, and how long should it stay in the bar (IS6)?
