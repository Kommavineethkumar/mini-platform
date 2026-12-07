# Voice: local speech models — design

Status: built on macOS (see "What was built" at the end).

Code paths below come from this session's survey of the repo. Treat them as pointers and confirm line-level detail
when planning. Anything marked **unverified** was not checked this session and must be settled by the spike in
"Phase 0" before the rest is planned in detail.

## Intent

Voice should be able to hear and speak without sending audio to a cloud service, and without the person installing
or running anything by hand. Nothing is bundled in the app or the desktop build: speech engines and model files are
fetched on request, stored on the machine, and run locally by the host.

Why now: Voice already works against OpenAI or any OpenAI-compatible speech server, but the only local route today is
"run your own Whisper server and register it", and spoken replies can only use the browser's built-in voices.

## Where things stand today

- Speech to text: the app records a clip (`apps/voice/src/platform/recorder.ts`, WebM/Opus by default, MP4 on some
  webviews) and calls host capability `model/transcribe` (`crates/mini-caps/src/model/transcribe.rs`). The host posts
  it to `{baseUrl}/audio/transcriptions` on an `openai` or `openai_compatible` provider. Limit 25 MB per clip.
- A provider counts as a speech provider only if a model id contains one of `whisper`, `transcribe`, `speech`, `stt`,
  `parakeet`, `canary`, `voxtral`. The same list exists twice: `is_speech_model` in `transcribe.rs` and `SPEECH` in
  `apps/voice/src/core/providers.ts`. A local model with another name is silently not offered.
- Text to speech: `apps/voice/src/platform/tts.ts` uses the webview's `speechSynthesis` only. No host capability, no
  provider path.
- No model download, storage, hash check, or progress UI exists anywhere in the repo.
- The host already supervises one child process, the local portal (`crates/mini-host/src/local_portal.rs`: spawn,
  status, stop, kill on drop). `mini-host` already depends on `reqwest` (streaming), `sha2`, `zip` and `tar`.
- An app's content security policy (`crates/mini-host/src/assets.rs`, `connect-src`) allows connections to the host's
  own origin only, not to other loopback ports. So a local engine is reached through the host: a host capability, or
  the host's service proxy (see B4).

## Goals

1. Any OpenAI-compatible speech server works for both directions, whatever its models are called.
2. One click in Voice installs a local speech-to-text model and a local voice, with progress, and Voice then uses
   them with no further setup.
3. Local speech works offline once installed.
4. The app bundle and the desktop build stay free of engines and model files.

## Non-goals

- Streaming transcription or streaming speech. Clips in, clips out, as today.
- Voice cloning, custom voice training, speaker identification.
- Running engines inside the webview (WASM/ONNX in the page).
- Linking speech libraries into the host binary. Ruled out: it puts the build and binary-size cost on every release.
- GPU selection or tuning UI. Engines use their own defaults.

## Anti-goals

- A download that leaves a half-written or unverified file that later gets executed or loaded.
- A local engine reachable from anything other than the host on this machine.
- Local speech marked as "leaves the device" in permission prompts, or cloud speech marked as local.

## Approaches considered

1. **Bring your own server.** Person runs a local server and registers it as a provider. No downloads in Mini.
   Cheap, but fails goal 2. Kept as Part A because it is also what Part B plugs into.
2. **Host-managed download and run.** Host fetches engine and model into its data folder and runs the engine as a
   child process. Meets all goals. Chosen as Part B.
3. **Inference inside the host binary.** Rejected, see non-goals.

Vinny picked 1 and 2.

## Part A — speech as a first-class provider feature

Small, ships first, useful without Part B.

### A1. Declared speech models replace name guessing

A provider record gains an optional `speech` block:

```
speech: { transcribe?: string, speak?: string, voice?: string }
```

`transcribe` and `speak` are model ids; `voice` is the default voice name. When present they win. When absent, the
existing keyword guess still applies, so current setups keep working. The keyword list moves to one place: the host
reports `speech` (declared or guessed) on each entry of `model/models`, and the app stops guessing
(`isSpeechModel` in `providers.ts` goes away). *My call:* host is the single source, because the host is what
actually picks the model at call time.

Settings › Models gets two optional fields on OpenAI and OpenAI-compatible providers: "Speech-to-text model" and
"Text-to-speech model / voice".

### A2. New capability `model/speak`

```
model/speak { text, provider?, model?, voice?, speed?, format? } -> { audio: base64, mime }
```

- Posts to `{baseUrl}/audio/speech` (OpenAI-compatible). OpenAI default model `tts-1`, voice `alloy` — *my call*,
  confirm the current OpenAI model name when planning.
- Limits: 4,096 characters of text (OpenAI's own limit); response capped at 25 MB.
- `format` defaults to `mp3`; `wav` allowed.
- Side effect `external` for a remote provider, same as `model/transcribe`.
- Provider selection mirrors `select_transcriber`: named provider, else default provider if it can speak, else the
  first that can. No usable provider is `not_found` with a "set up a voice in Settings › Models" message.

### A3. Voice app

- `tts.ts` gets a second implementation behind the existing interface: fetch audio from `model/speak`, play it
  through an `<audio>` element, honour cancel. Long replies are split on sentence boundaries under the character
  limit and played in order; cancel drops the queue.
- Settings gains a "Voice" choice next to the existing speech-to-text choice: Browser voice, or any provider that can
  speak. Default stays Browser voice so nothing changes for people who do nothing.
- If the provider fails mid-reply, fall back to the browser voice for that reply and show the existing error line.

### A4. Docs and tests

`docs/CONTRACT.md` § 3 and `docs/HOST_API.md` gain `model/speak` and the `speech` block. Tests alongside
`crates/mini-caps/src/tests/model.rs` and `apps/voice/test/providers.test.ts`.

## Part B — host-managed local speech

### B1. What the person sees

In Voice settings, under both "Speech to text" and "Voice", an entry **On this device**:

```
Speech to text
  ( ) Browser recognition
  ( ) OpenAI — whisper-1
  (•) On this device        Small English model · 148 MB   [ Install ]

  Installing…  ███████░░░░░  61 MB of 148 MB        [ Cancel ]
```

After install the row shows "Installed · 148 MB  [ Remove ]". Picking it needs no other setup. First use after a
restart may take a few seconds while the engine starts; the app shows its existing "getting ready" state.

A short list of models per direction (two or three sizes for speech to text, a handful of voices), not a model
browser.

### B2. Catalog

A static catalog compiled into the host lists what can be installed. Each entry: id, kind (`engine` | `stt-model` |
`tts-voice`), display name, size, platform (for engines), download URL, SHA-256, licence, and which engine runs it.
URLs are pinned to exact versions on the upstream project's own release hosting. *My call:* compiled in rather than
fetched, so the set of things the host will download and execute changes only with a reviewed release.

Each engine's licence text is added to `THIRD_PARTY_NOTICES` and shown before first install.

### B3. Download and storage

- Location: `<profile>/speech/engines/<id>/<version>/` and `<profile>/speech/models/<id>/`.
- Download streams to `<name>.part`, hashes as it writes, compares SHA-256, then renames. A mismatch deletes the
  file and reports an error. Archives are extracted only after the hash passes, with path-traversal checks.
- Resumes with an HTTP range request when a `.part` exists; restarts cleanly if the server refuses.
- Checks free disk space before starting.
- One install at a time. Progress and completion are host events the app subscribes to.
- On macOS the extracted engine has its quarantine attribute cleared — **unverified** whether this is needed for
  files the host itself downloads; settle in Phase 0.

### B4. Running the engine

The host owns the engine (decided, see "Decision: who owns the local engine"). The host already has a helper-process
mechanism, `host.service` (`docs/CONTRACT.md` § 3.5, `crates/mini-host/src/service.rs`, tests in
`crates/mini-host/tests/service.rs`). An app declares an allowlist of commands, which may live under `${dataDir}`
(the app's own folder, `<profile>/services/<appId>`, mode 0700). The host starts the command on a free loopback
`${port}`, waits for it to accept connections, reports status, log tail and exit, and proxies it at
`/api/v1/service/{appId}/{id}/…`, which only that app's token may use.

The host reuses the internals of that mechanism (spawn on a free loopback port, readiness wait, status, log tail,
process-group cleanup) to run the speech engine as a host-owned service, not an app-owned one: the command lives
under `<profile>/speech/engines/`, no app declares it, and it has no app-facing proxy route. No second supervisor is
written. If `service.rs` cannot start a command without an owning app, the planner extracts the shared part rather
than copying it.

- The engine starts on first use and stops after 10 minutes idle and when the host exits.
- The engine binds `127.0.0.1` only. Access control is the host's: callers reach it through the host, never
  directly. No token is stored in a provider record or the vault. If the engine supports a bearer token, the host
  generates one per start and keeps it in memory only. Another local process on the same machine could still connect
  to the loopback port of an engine without token support; that is the same exposure as any local Whisper server and
  is accepted.
- A request that arrives while the engine is starting waits for readiness (up to the service's ready timeout). A
  request that hits a crashed engine triggers one restart and one retry, then fails with `upstream_error`. *My call.*
- Speech to text and text to speech may be one engine process or two, depending on the Phase 0 result.

### B5. How it plugs in

The local engine appears as a built-in provider with id `local` and a new kind `local_speech`
(`Kind` in `crates/mini-caps/src/model/mod.rs`; today's `LocalAgent` is a different thing and is filtered out of
lists). It is present in `model/models` only when something is installed, is rejected for text completion, and never
becomes the default for text models. `model/transcribe` and `model/speak` route to it like any other provider and
reuse the OpenAI-compatible request code with the in-memory token, so the app code from Part A needs no
local-specific call path beyond the install UI. It is preferred for speech once installed unless the person chose
something else.

Side effect: `SideEffect::Local` already exists in `crates/mini-contract/src/lib.rs`, so no new approval rule is
needed. What is new is that one operation's side effect depends on the provider it resolves to: `external` for a
remote provider, `local` for `local`. Confirm when planning whether the dispatcher takes a side effect per call or
only per operation; if only per operation, add `model/transcribe_local` and `model/speak_local` as separate
operations instead of changing the dispatcher. Contract changes go through `docs/CHANGE_REQUESTS.md` like the
existing `model/transcribe` entry.

### B6. New capability `speech/*`

```
speech/catalog              -> entries with installed / installing state
speech/install  { id }      -> starts; progress by event
speech/cancel   { id }
speech/remove   { id }
speech/status               -> engine running?, port not exposed
```

Side effect `network` for install (a download the person asked for), `local` for the rest. Only apps that declare
the capability in their manifest get it; Voice declares it.

### B7. Audio format

**Unverified and important.** Clips are WebM/Opus or MP4/AAC. Local engines of the whisper.cpp family typically want
16 kHz mono WAV. If the chosen engine cannot decode the clip itself, the app converts before sending when the chosen
provider is `local`: decode with Web Audio, resample to 16 kHz mono, write a WAV. This stays in the app
(`apps/voice/src/platform/`) so the host needs no audio codecs. A 60-second clip is about 1.9 MB as WAV, well under
the 25 MB limit; the limit caps a WAV clip at roughly 13 minutes.

### B8. Engine choice — decided by Phase 0

Requirements: prebuilt binaries for macOS (Apple silicon and Intel), Windows and Linux published by the upstream
project; permissive licence; runs with no Python or other runtime; small download.

Candidates, all **unverified** this session:

| Candidate | Covers | Open question |
|---|---|---|
| whisper.cpp `whisper-server` + Piper | STT + TTS, two engines | Does upstream publish a macOS server binary? Piper's original repo was archived; licence of its successor. |
| sherpa-onnx | STT + TTS, one project | Publishes cross-platform binaries; is there an HTTP server we can use, or do we run its command-line tools once per clip? |
| A single OpenAI-compatible speech server (e.g. speaches) | STT + TTS, already the right API | Likely needs Python; probably fails "no runtime". |

If no upstream publishes a usable binary for a platform, the fallback is that Mini's release pipeline builds the
engine and hosts it as a separate download. That is not "bundled", but it is a release cost, so it comes back to
Vinny before being adopted.

If the winning engine is command-line only, B4 becomes "run once per clip" (no port, no idle timer) and B5 routes to
a process call instead of HTTP. The capability surface in B6 and the app do not change.

## Decision: who owns the local engine

**Chosen by Vinny: the host owns it.** Download, storage and the engine live in the host; `local` is a provider any
app or agent can use through `model/transcribe` and `model/speak`. Costs accepted: a new `speech/*` capability, a new
provider kind, and host code to download and to start the engine.

Considered and not chosen: the Voice app owning the engine as its own `host.service` helper under `${dataDir}`, with
a single host download operation. Less host code, but only Voice would get local speech.

Consequence for agents: an agent may call `model/transcribe` or `model/speak` on `local` without the "leaves the
device" approval, because nothing leaves the device. `speech/install` and `speech/remove` are for the person: they
are available to the Voice app's UI and refused to agent runs. *My call.*

Part A ships alone: it adds the provider fields, `model/speak` and the "Voice" setting.
Part B then only adds the "On this device" rows to the same two settings lists; there is no picker redesign.

## Phases

- **Phase 0 — spike (throwaway).** On this Mac: pick the engine against B8, download by hand, transcribe a real Voice
  clip, speak a sentence, measure cold start, time per 10 s of audio, memory, and download size. Answer the three
  unverified points (macOS binary, quarantine, audio format). Write results into this doc. Exit criteria include
  licence: the engine and every catalog model must be redistributable by download under a permissive licence, with
  the notice text identified. A candidate that fails on licence is dropped before any Phase 2 work.
- **Phase 1 — Part A.** Usable alone against any OpenAI-compatible server.
- **Phase 2 — download, storage, catalog, `speech/*`** with tests against a local fixture server.
- **Phase 3 — supervisor and `local` provider.**
- **Phase 4 — Voice install UI, format conversion, end-to-end script** next to `tools/e2e/`.

Each phase is reviewed before the next starts.

## Constraints

- No new always-on process: engines run only while in use.
- Windows, macOS and Linux all supported, or the "On this device" row is hidden on a platform with a plain reason.
- Remote environments: when Voice runs against a remote Mini, "On this device" means the server's machine. The row
  is hidden in that case for now. *My call:* audio would cross the network to be "local", which is misleading.
- The portal's organisation model gateway is unaffected.

## Left to the builder

- Exact Rust module layout and event names.
- Idle timeout and health-check timings.
- Wording of UI strings, following `apps/voice/src/core/copy.ts`.
- Which model sizes and voices make the first catalog, once Phase 0 gives numbers.

## Phase 0 results (spike, 2026-11-26, Apple silicon Mac)

These results supersede the open points in B3, B4, B7 and B8 above. Where this section and an earlier one
disagree, this section wins.

**Engine: sherpa-onnx v2.0.3** (Apache-2.0), the `osx-universal2-shared` release archive. One project covers
both directions, with prebuilt archives for macOS, Linux and Windows. whisper.cpp and Piper were not carried
further: one engine is less to download and supervise, and the Piper repo is archived.

| Measured | Result |
|---|---|
| Engine on disk | 143 MB extracted (command-line tools plus the ONNX runtime library) |
| Speech to text: Whisper base.en int8 | 160 MB of model files; 6.6 s clip in 0.34 s, 0.7 s wall including load; peak memory about 590 MB |
| Text to speech: Supertonic 3 int8 | 129 MB archive, 145 MB extracted; 8.3 s of audio in 3.3 s, 3.9 s wall; peak memory about 295 MB; 44.1 kHz mono WAV out |
| Text to speech: Pocket TTS int8 | 98 MB archive, 214 MB extracted; 5.8 s of audio in 2.8 s, 3.8 s wall; 24 kHz mono WAV out |
| Round trip | Whisper transcribed both voices' output correctly except the first word ("Mini" heard as "Many" / "media") |

**Findings that change the design**

1. **Run once per request, not a long-running server.** The release has no HTTP server and no server at all for
   text to speech (only a WebSocket server for speech to text). Cold start is cheap enough (0.7 s to transcribe,
   under 4 s to speak a long sentence) that the host runs the command-line tool once per request and reads its
   output. B4 therefore shrinks: no port, no bearer token, no readiness wait, no idle timer, no crash restart.
   The host writes the clip to a private temp file, runs the tool with a time limit, parses the result, and
   deletes the temp files. `speech/status` reports installed or not, never "running".
2. **Input must be WAV.** WebM/Opus and MP4/AAC clips are rejected ("Expected chunk_id RIFF"). WAV at any
   sample rate is accepted (44.1 kHz and 16 kHz both worked), so the app only has to decode to mono 16-bit PCM
   WAV; B7's conversion step stays, and resampling to 16 kHz is kept only to keep clips small.
3. **Piper voices do not work with this engine version.** v2.0.0 removed the built-in phonemizer, so Piper and
   Kitten voices fail with "no frontend available". The first catalog uses a voice that needs none.
4. **macOS quarantine is not a blocker.** The binaries are ad-hoc signed (no Team ID) and Gatekeeper's
   assessment rejects them, but they run when started by another process, including with the quarantine
   attribute set by hand. Files the host downloads itself carry no quarantine attribute. The host does not need
   to clear anything. Not tested: Intel Macs, Linux, Windows.
5. **The library path resolves by itself.** The tools find `../lib` relative to their own location, so no
   environment variable is needed as long as the archive layout is kept.

**Licences**

| Item | Licence | Consequence |
|---|---|---|
| sherpa-onnx engine | Apache-2.0 | Notice in `THIRD_PARTY_NOTICES` |
| Whisper base.en | MIT (OpenAI) | Notice |
| Pocket TTS weights | CC-BY-4.0 (Kyutai) | Attribution shown at install and in notices |
| Supertonic 3 weights | OpenRAIL-M (Supertone) | Use restrictions must be passed on to the person; needs a legal read before it ships |

**First catalog** (my call, from the numbers above): engine sherpa-onnx v2.0.3; speech to text Whisper base.en
int8; voice Pocket TTS int8 with one of its bundled reference voices. Pocket is preferred over Supertonic
only on licence: CC-BY-4.0 needs attribution and nothing else, where OpenRAIL-M carries behavioural terms.
Supertonic sounds comparable in speed and is the fallback if Pocket's quality disappoints on listening.
Pocket takes a reference recording as its voice; the catalog pins the bundled one and the app exposes no way
to supply another, which keeps voice cloning out as the non-goals require.

**Still unverified:** how either voice sounds to a person (nobody has listened yet), Intel Mac / Linux /
Windows behaviour, and the exact download sizes and hashes for the non-macOS engine archives.

## What was built (2026-11-26)

All phases are done on macOS. This section wins over the plan above where they differ.

- **Part A.** A provider can declare `speech: {transcribe, speak, voice}` (Settings › Models has the fields); `model/speak`
  is new; Voice has a "Speak with" choice and plays provider audio, falling back to the browser voice.
- **Part B.** Capability `speech` (`catalog`, `install`, `cancel`, `remove`) in `crates/mini-caps/src/speech.rs`. The engine
  is a command-line tool run once per request, so there is no helper process, port or idle timer: B4 as planned was not
  needed. Installed models are the built-in provider `on-device`.
- **Found while building.** Whisper garbles recordings longer than 30 s, so the host cuts long WAVs at quiet moments into
  pieces of at most 25 s. Voice converts its recording to 16 kHz WAV in the app before sending it on-device.
- **Not done.** Linux and Windows (the engine publishes builds; none were run, so the catalog leaves them out). Languages
  other than English on-device. More than one model per job.
- **Checked by.** `crates/mini-caps/src/tests/speech.rs` (stand-in engine), the ignored `live` test there, Voice unit tests,
  `tools/e2e/voice.e2e.mjs` (in the gate), and `tools/e2e/voice-speech-live.e2e.mjs` (real downloads, by hand).
- **Contract.** `docs/CONTRACT.md` § 3.0.1 and § 3.0.2, `docs/HOST_API.md`, change requests V8 and V9.
