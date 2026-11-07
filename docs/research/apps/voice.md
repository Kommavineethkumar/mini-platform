# Voice: maturity research

Date: 2026-11-07. Scope: `apps/voice` (manifest, `src/`, `test/`). Research and documentation only; no code was changed. Voice Island is covered in its own file; the two apps share a lot of code (section 1.4).

Key: P0 blocks daily use or is a correctness hole. P1 is expected by people who use this category. P2 is delight. Size: S up to 2 days, M up to 2 weeks, L over 2 weeks.

Priority rationale: V1 is P0 because the original's core promise was a shortcut that works from anywhere, and today's shortcut needs the Voice view to have focus. Everything else is P1 or P2 because the app works end to end today; these are gaps in polish, reach and trust.

## 1. Current state

### 1.1 What it is

- Speak to Mini. Hold a key or tap to talk, and the words are sent to the Agent as a message. It can read short confirmations aloud.
- Manifest `apps/voice/manifest.json`: category `agent`, roles desktop and server. View `main` (pane default; full-page and sidebar-panel allowed). Actions `voice.speak.v1` and `voice.stop.v1` (both local, handled by the UI).
- Capabilities: `model` (speech to text, with audio going only to the chosen provider), `shell.views` (hand-off to the Agent and opening Settings > Models), `actions.invoke` (checks the Agent started and finished), `device.microphone`.
- Settings (7): `pttKey` (Alt+Space default; Ctrl+Space, Space or F9), `inputDevice`, `provider` (blank for automatic, a provider id, or `browser`), `language`, `speakReplies` (on), `voice` (a device voice name), `rate` (1).

### 1.2 The flow today

1. Press and hold the key, or press and release quickly to leave the mic on (tap to talk). `TAP_MS` is 350 ms (`controller.ts`, `applyRelease`).
2. Choose an engine (`core/providers.ts` `chooseEngine`): a named provider first; else automatic (OpenAI, or a compatible server that lists a speech model); else the browser's Web Speech; else "No voice model", which links to Models.
3. Record through the shell's microphone bridge when the frame is sandboxed, otherwise directly (`platform/mic.ts`, `platform/shellmic.ts`, `platform/recorder.ts`). Web Speech is used when chosen.
4. Stop and check the clip. Too short under 400 ms (`MIN_SPEECH_MS`), silent under RMS 0.006 (`SILENCE_RMS`), capped at 120 s (`MAX_RECORD_MS`) (`core/level.ts`).
5. Transcribe with `model/transcribe`, tidy the text (`core/handoff.ts` `cleanTranscript`: whitespace and quote marks only), and open the Agent panel with `prompt`, `send: true`, `source: "voice"` (`agentLaunch`).
6. Watch the run: list runs every 1.5 s, wait up to 8 s to find the new run, and follow it for up to 10 minutes (`controller.ts` `watchRun`).
7. Speak only confirmations from `SAY`: "Okay, asking the agent.", "The agent is done. Have a look at the panel.", "The agent needs your approval.", "The agent ran into a problem.", "I sent it, but the agent has not started yet." The answer is not spoken, because the Agent does not expose it to Voice (CHANGE_REQUESTS V1, open).

### 1.3 Speech out, interruption and history

- Speech uses the browser's `speechSynthesis` (`platform/tts.ts`). Text is prepared by `toSpeakable` (1,200-character default limit) and split into 200-character pieces by `chunkSpeech` (`core/speechText.ts`), then spoken at the chosen rate.
- Barge-in works: starting to talk while Voice is speaking stops the speech and starts a listen (`core/machine.ts` line 42; `App.tsx` line 207 shows the note).
- The "Recent" list (`App.tsx` lines 246 to 250) holds the last requests with their agent status. It is kept in memory only; it is lost on reload.
- Push-to-talk listens only while the Voice iframe has focus (`App.tsx` `window` keydown and keyup listeners, lines 82 to 84).

### 1.4 Code and duplication

- Eight platform and core files are byte-identical to `apps/voice-island/src`: `platform/recorder.ts`, `platform/shellmic.ts`, `platform/tts.ts`, `platform/webspeech.ts`, `platform/mic.ts`, `core/providers.ts`, `core/speechText.ts`, `core/level.ts`. Six more differ only in part (`platform/host.ts`, `core/handoff.ts`, `core/keys.ts`, `core/errors.ts`, `core/types.ts`, `core/settings.ts`).
- Controller sizes: `controller.ts` 309 lines here, 418 in Voice Island. A fix in the microphone path or in barge-in has to be made twice.
- Code map: `src/App.tsx` (351 lines), `src/controller.ts`, `src/core/machine.ts` (state), `src/platform/*` (microphone, speech, output), `src/core/*` (settings, keys, errors, hand-off).

### 1.5 Tests

About 51 test cases: `test/controller.test.ts` (290 lines), `test/core.test.ts` (219 lines), `test/shellmic.test.ts` (99 lines), plus `test/shell-mic-bridge.js`, a fake shell bridge.

### 1.6 What already works well

- Tap and hold are told apart by a 350 ms threshold (`TAP_MS`), so a quick press leaves the mic on and a held key records only while held.
- Clips are checked before anything is sent: too short (under 400 ms), silent (peak under 0.006), and capped at 120 s. Each failure has its own message, so the person knows why nothing was sent.
- The engine is chosen in a fixed order (named provider, then automatic, then browser speech, then "No voice model"), so the result is predictable for a given set of settings.
- The contract protects the key: `model/transcribe` results and errors never include keys (CONTRACT section 3.0).
- Transcripts are cleaned only for whitespace and quote marks, and the prompt is capped (`cleanTranscript` in `core/handoff.ts`), so the Agent receives predictable text.
- The run watch is bounded: 1.5 s polls, an 8 s wait for the run to appear, and a 10-minute limit, so a stuck run cannot hold the controller forever.
- Sandboxed frames reach the microphone through the shell bridge (`platform/mic.ts` and `platform/shellmic.ts`), and `shellmic.test.ts` and the fake bridge in `test/shell-mic-bridge.js` exercise that path.

### 1.7 Known risks

- Audio leaves the device for the chosen provider. `model/transcribe` is an external side effect (CONTRACT section 3.0), and the person's voice goes to that provider.
- Recent transcripts exist only in memory (`App.tsx` lines 246 to 250), so a reload removes them.
- Keyboard push-to-talk works only while the Voice view has focus (`App.tsx` lines 82 to 84), so a person who expects a global key will be surprised.

## 2. Mature references

| Product | What makes it feel mature | Source |
| --- | --- | --- |
| Wispr Flow (third-party docs summary; Hands-free and navigation articles on docs.wisprflow.ai) | Hands-free mode: one press starts and one press stops; hold-to-talk needs the key held down. The Flow Bar is shown by default. Default shortcut is Fn+Space on Mac. Desktop announces a 19-minute warning and stops at 20 minutes. Offline dictation works. Transcript history is stored on the device, and the Home view lists it with search. | [Hands-free mode](https://docs.wisprflow.ai/articles/6391241694-Use-Flow-hands-free) (URL not re-verified in this pass); [Desktop navigation](https://docs.wisprflow.ai/articles/5096240724-navigating-the-wispr-flow-app-desktop-ios-and-android) (not re-verified) |
| Superwhisper | Modes switch the output style, including custom modes with the person's own AI instructions. Local models work offline. Context awareness can use selected text and the clipboard. A recording window is documented as its own interface. Settings cover shortcuts and advanced options. | [Superwhisper introduction](https://superwhisper.com/docs/get-started/introduction); [Recording window](https://superwhisper.com/docs/get-started/interface-rec-window) |
| Apple macOS Dictation | Use Dictation on Mac, started with Fn/Globe or a shortcut. On Apple silicon the on-device languages have no length timeout. Auto-punctuation. Stops after about 30 s of silence. Uncertain words are underlined. | [Use Dictation on Mac](https://support.apple.com/or-in/guide/mac-help/use-dictation-mh40584/14.0/mac/14.0) |

What these examples suggest, beyond the feature lists:

- **Wispr Flow.** Two ways to talk (hold or hands-free) with one default key, and a visible bar that is on by default. Time limits are announced before they hit.
- **Superwhisper.** Modes make the output choice a single, named setting. Context from the selected text and clipboard is opt-in per mode.
- **Apple Dictation.** Runs on-device on Apple silicon and marks uncertain words instead of silently replacing them. The silence stop is a clear end condition.
- Common ground across all three: a visible listening state, a named key or shortcut, and a stated time limit.

## 3. Original Mini and Aside equivalents

| Capability | Original Mini (README "Talk to Mini (voice)"; PARITY V1, V2) | Aside (docs and changelog) | Mini today |
| --- | --- | --- | --- |
| Shortcut | ⇧⌘Space, from anywhere in Mini (README; PARITY V1 to V5) | Side-panel dictation stays on the tab you were using (changelog 2026-10-20) | Alt+Space default, works only while the Voice view has focus |
| Speech to text | Wispr Flow's ASR (README; PARITY) | Speech-to-text switched to Grok Voice Transcribe 2.0 (changelog 2026-09-19); voice notes from Telegram transcribed (2026-08-31) | Any provider in Settings > Models, or browser speech |
| Acknowledgement | A short "Let me check" (README; PARITY) | Not documented | "Okay, asking the agent." |
| Spoken answer | Phonon neural voice or macOS voices (README; PARITY) | Not documented | Confirmations only (CR V1 blocks the answer) |
| Barge-in | Listed as a feature (PARITY; partly stale, see section 6) | Not documented | Yes (`machine.ts` line 42) |
| Quiet stop | Voice stops after 90 quiet seconds (README; PARITY) | Not documented | No quiet stop; 120 s cap only |
| Progress narration | "Say what it's doing" (README; PARITY) | Not documented | Not implemented |
| Dictation into other apps | Not in the original's voice rows; to confirm with the owner | Yes, dictation in the side panel | No |

What Mini must match: a global shortcut, a spoken answer, a quiet stop, and a clear acknowledgement. Dictation into other apps is a category expectation (Wispr Flow, Superwhisper, Apple Dictation) that the original did not have; the owner should decide whether Voice is that product.

## 4. Gap list

| # | Gap | Why it matters | Pri | Size | Acceptance criterion | Host or contract dependency |
| --- | --- | --- | --- | --- | --- | --- |
| V1 | The shortcut works only while the Voice view has focus | "Talk to Mini" from another app is the original's core promise (⇧⌘Space everywhere) | P0 | L | With another app focused, holding the shortcut starts listening within 300 ms; releasing sends. Works on macOS, Windows and Linux, with documented exceptions | Global hotkey in `mini-desktop` (CHANGE_REQUESTS VI4, open); shell `voice` command |
| V2 | Replies are not spoken; only "The agent is done." is said | The original speaks the answer; a voice user cannot hear the result | P1 | M | When a run completes, the first two sentences of the final answer are spoken within 3 s, and the full answer is in the transcript | Agent app exposes the final answer (CR V1, open) |
| V3 | No quiet stop; listening runs until a 120 s cap | Dead air is recorded, sent to the provider and billed; the original stopped after 90 quiet seconds | P1 | S | In listen mode, 90 s of no speech above the silence threshold ends the session with no send; a test covers it | None (uses the existing level meter) |
| V4 | No dictation into the focused app | Wispr Flow, Superwhisper and Apple Dictation all do this; many users will look for it | P1 | L | With a text field focused, the dictation key types the transcript there within 1 s of release, and an opt-in mode sends it to the Agent instead | Text insertion in `mini-desktop` and accessibility permissions; a product decision (see section 6) |
| V5 | History is in memory only; no copy or resend | Transcripts are lost on reload and cannot be reused | P2 | S | The last 50 requests persist across restarts in `storage.kv`, each with Copy and Resend | None |
| V6 | No vocabulary or personal dictionary | Names and product terms are misheard; Wispr and Superwhisper offer it | P2 | M | A list of up to 200 words is passed to transcription, and a fixture of 20 terms transcribes correctly | `model/transcribe` takes no prompt or vocabulary field (CONTRACT 3.0); contract change |
| V7 | Transcripts are only tidied (spaces and quotes); no cleanup or mode | Superwhisper's modes and Wispr's auto-edit make text usable without editing | P2 | M | A "Clean up" option removes fillers and fixes punctuation, using a fixed prompt; the raw text is kept | `model/complete` (CONTRACT section 3 table lists it as streaming) |
| V8 | Shortcut is one of four fixed keys; no recorder | Users need the combination their other tools do not use | P2 | S | "Record shortcut" captures any combination the OS allows and warns on known conflicts | Shell key capture (VI4 follow-up) |
| V9 | Replies use browser voices only | The original used a neural voice when installed; browser voices are uneven | P2 | M | When a voice pack is installed, replies use it; otherwise the browser voice is used, with no change in behaviour | No speech output op in CONTRACT 3.0; needs a `model/speak` op or a local runtime |
| V10 | No progress narration during a run | Original "Say what it's doing"; long runs feel silent | P2 | S | While a run works, Voice says a short progress line at most every 30 s (configurable) | An agent progress signal; not checked against CONTRACT section 7 (events) in this pass |
| V11 | Duplicated code with Voice Island | A fix to the microphone or barge-in path has to land twice; the two copies have already drifted | P2 | M | One shared module used by both apps; both test suites pass unchanged | Monorepo package for voice core |

## 5. Quick wins (each under a day)

1. Add the quiet stop (V3) using the level meter already in the controller. Test with a silent fixture.
2. Persist the last 20 requests in `storage.kv` and show them after reload (V5, first half).
3. Add a Copy button to each Recent item (V5, second half).
4. Show the 120 s recording cap (`MAX_RECORD_MS`) in the Live view with a count-down in the last 10 s, so people know when a clip will stop by itself.
5. Confirm the macOS microphone usage string is in the packaged app (CHANGE_REQUESTS V5). Without it macOS refuses capture, and this is a packaging fix.
6. Show the current engine label ("OpenAI · whisper-1" or "Browser speech") in the Live view, so the person knows where audio goes. Check the label is already shown before building it.
7. Add a "Speak replies" toggle to the Live view, not only Settings.
8. Keep the four PTT keys, but list the same key names as the shell's shortcut setting in Voice Island, so the two apps match.

## 6. Open questions for the owner

1. Is Voice a dictation product (text into any app, V4) or only an agent front end? This is the largest scope decision in the app and it changes V4's size from L to a separate product area.
2. Default shortcut: Alt+Space is the current default. Option+Space types a non-breaking space in many macOS text fields (general macOS behaviour, not sourced), so the global key may need a different default. Confirm the key before V1 is built. The original used ⇧⌘Space.
3. Should replies be spoken by default, and should the answer be read or only a confirmation (needs V2 first)?
4. Quiet stop (V3): end silently, or send what was said once speech stops? Each choice has a different cost for the person.
5. Is a neural voice in scope for v1, given it needs a speech output op (V9)?
6. Vocabulary (V6): is a personal dictionary in v1? It needs a transcription contract change.
7. Transcripts (V5): how long are they kept, and are they stored only on this device? Audio goes to the provider, but text would stay local.
