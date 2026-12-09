# Mini app contract (v1)

The Rust source of truth is `crates/mini-contract`; `sdk/types` mirrors it in TypeScript. If this document and the code disagree, raise it — do not silently diverge.

## 1. Package format (`.minipkg`)

A zip archive (deflate) containing:

```
manifest.json        required
ui/index.html        required if the app has views (any static files under ui/)
worker.js            optional, ES module, runs headless in the host (QuickJS)
icon.svg             optional, 16-px-grid stroke icon, currentColor
README.md            optional
```

* `sha256` of the archive bytes identifies a version. Portal stores it; host verifies on download.
* Max 50 MB per package. Paths must be relative, no `..`, no symlinks.
* Signing (later): `signature.json` with an ed25519 signature over the sha256 by the publisher key. v1 hosts accept unsigned packages from the local dev catalog and from a trusted portal.
* **The `dev.mini` namespace is Mini's.** An app id `dev.mini.*` (or a publisher id `dev.mini` / `dev.mini.*`) is accepted only from a first-party source, which today is the bundled catalogue (source `local`; `apps::is_first_party_source`, the one place the signed first-party CDN catalogue will join). A package from a portal or a file that claims it is refused at install and at update (`403 forbidden`, `detail.reason: "reserved_namespace"`); a portal catalogue entry that claims it is left out of the merged catalogue; the portal itself refuses to publish it unless the uploader is the operator. A developer-mode link (`/dev/link`, host started with `--dev`) may use such an id, is recorded with source `dev` and reported with `firstParty: false`, and never wins over a first-party copy. Every install records its source, and the host decides trust from it (scope winner, takeover and update matching, island takeover, notification defaults), never from the self-declared `publisher.id`. At startup an existing install that breaks the rule is turned off, not deleted (`notices` on its row in `GET /api/v1/apps`, shown in the Library) and cannot be turned on. Org templates that require a `dev.mini.*` app, and a request to install one from a portal, get the bundled copy; a portal's own listing of such an id is shown as a mirror (`firstPartyMirror`) and is never an update. A file whose bytes are identical to a package in the bundled catalogue (`mini app install packages/dev.mini.notes.minipkg`) is that package and installs as `local`; any other file that claims the namespace installs only on a host started with `--dev`, recorded as `dev`.

## 2. Manifest (`schema: "mini.app/v1"`)

```jsonc
{
  "schema": "mini.app/v1",
  "id": "dev.mini.notes",                // reverse-DNS, [a-z0-9.-], 3–100 chars, unique per portal
  "name": "Notes",
  "version": "1.0.0",                    // semver
  "publisher": { "id": "mini", "name": "Mini" },
  "description": "Quick notes for each workspace.",
  "icon": "icon.svg",
  "category": "productivity",            // browser|agent|developer|productivity|communication|data|admin|other
  "audience": "any",                     // optional: any (default) or person
  "entry": { "ui": "ui/index.html", "worker": "worker.js" },
  "views": [
    { "id": "main", "title": "Notes", "slots": ["full-page", "pane", "sidebar-panel"], "default": "pane" }
  ],
  "actions": [
    {
      "id": "notes.create.v1",
      "title": "Create a note",
      "description": "Adds a note to the current workspace.",
      "input":  { "type": "object", "properties": { "text": { "type": "string" } }, "required": ["text"] },
      "output": { "type": "object", "properties": { "id": { "type": "string" } } },
      "sideEffect": "local",             // none | local | external | destructive
      "handler": "worker"                // worker | ui
    }
  ],
  "capabilities": [
    { "id": "storage.kv", "reason": "Keep notes" },
    { "id": "net.fetch", "hosts": ["api.example.com"], "reason": "Sync" }
  ],
  "settings": [
    { "key": "sort", "type": "enum", "title": "Sort by", "options": ["recent", "title"], "default": "recent" }
  ],
  "roles": ["desktop", "server"],        // where it can run; browser-only apps: ["desktop"]
  "minHost": "0.1.0",                    // optional, with "maxHost": the Mini versions it works with (inclusive); refused outside them
  "dataVersion": 2,                      // optional, default 0: shape of the storage.kv data; raising it above the version the app's data is recorded in (one record per app id, shared by every scope) runs the worker's migrateData({from, to}) once per workspace before the new version opens; an install whose dataVersion is below it does not open (developer/manifest.md)
  "skills": "skills/",                   // optional folder of SKILL.md skills for the Agent, see § 3.9
  "provides": [ { "id": "voice.session", "version": "1.0.0", "features": ["level-signal"] } ],   // optional, see "Links" below
  "consumes": [ { "id": "voice.session", "range": "^1.0.0", "optional": true } ],               // optional
  "retention": [ { "prefix": "conv:", "class": "transcripts", "days": 14 } ],                    // optional, see "Retention" below
  "surfaces": [ { "id": "status", "type": "status", "title": "Usage", "action": "notes.status.v1", "needs": ["host.metrics"] } ]   // optional, see § 3.14
  "topbar": { "actions": [ { "id": "new", "title": "New note", "icon": "plus", "action": "notes.create.v1" } ] }   // optional, see "Top-bar actions" below
}
```

### Action previews (`preview`, optional; LABS-BUILT.md "The bar knows the pane")

An action may declare what it would do as one plain sentence, for the command bar to show before anything runs:

```jsonc
{ "id": "notes.create.v1", /* … */ "preview": { "kind": "text", "template": "Creates a note titled “{text}”" } }
```

- **Static, filled by the shell.** `kind` is `"text"` (the only kind; a reader skips kinds it does not know). `template` is one line of at most 160 characters with no control or bidirectional characters; `{key}` is a placeholder for a key of the action's own `input.properties` (at most 4 distinct keys); `{{` and `}}` are literal braces. The shell fills it only from what the person has typed for that row (the palette's form, or the bar's text for a quick verb): a string gives its first non-blank line, trimmed, spaces collapsed, at most 60 characters; numbers and booleans as written; anything else, or nothing typed, leaves the placeholder showing as `‹key›`. The app is never run, asked or messaged to draw it, so a preview is the app's own words and not a promise: the approval card and the result stay what counts.
- **Where it shows** (lab `labs.bar`): the selected row's detail ("Written by Notes, filled in by Mini from what you typed"), the row's accessible description, and, while the bar is anchored to that app's pane, a ghost line along the bottom of the pane. Nothing runs until Return.
- **Validity.** An invalid preview is ignored (the action itself is unaffected). The rules are `checkActionPreview` / `fillPreview` in `@mini/types` (`sdk/types/actionPreview.ts`) and their twin `mini_contract::action_preview` (`check_action_preview` / `fill_preview`); both run the shared cases in `sdk/js/contract/action-preview.cases.json`.
- **Host.** The Rust host keeps the field: `mini-contract`'s `ActionDef` has `preview: Option<ActionPreview>` (skipped when absent), so `GET /api/v1/actions` and app rows (full, and slim, which keeps it as is) carry it as declared. A preview is checked against the action's own `input` when the manifest is read: an invalid one, or one of a kind the host does not know, is dropped (the host logs a warning at install and dev link naming the action and why) and never fails the install or the action.

### Kinds, `extends` and `pack` (AK1, AK13; docs/design/app-kinds.md § 3)

The kind of a package (`app`, `plugin`, `service`, `pack`, `extension`) is **derived** by `mini-contract` (`Manifest::derive_kind`, mirrored by `deriveKind` in `@mini/types/kinds`; first match wins): `webExtension` → extension; `pack` (or the older top-level `engine`) → pack; `extends` without a top-level view → plugin; `extends` with one → install error "A plugin has no screen of its own. Split it into an app and a plugin."; a view in a top-level slot → app; `entry.worker`, actions or `background` → service; otherwise an install error. An optional `kind` may be declared; a disagreement is an install error. `GET /apps` rows and catalogue entries carry the derived `kind`. `pack` is `{type: engine|language|theme|skills, engine | languagePack | theme}`; a pack never has `entry.worker`; engine packs may still use the top-level `engine`. `extends` is `[{app, point, range}]`. All new fields are optional and ignored by older hosts. Shared cases: `sdk/js/contract/kinds.cases.json`; JSON Schema: `sdk/types/manifest.schema.json` (`mini app schema`). The `background` block and what it starts are § 3.15.

### Top-bar actions (`topbar.actions`, decided 2026-11-08, AK17; implemented in `mini-contract/src/topbar.rs`, `sdk/types/topbar.ts` and the shell's `TopbarActions`)

Fixed actions the shell shows in the top band while the app is focused (docs/design/app-kinds.md § 7.5). They are not the island: the island shows what happens to the person (§ 3.11), the strip shows what the person does.

```jsonc
"topbar": { "actions": [
  { "id": "new", "title": "New note", "icon": "plus", "action": "notes.new.v1",
    "input": {}, "confirm": "…", "shortcut": "Mod+Shift+N", "default": true }
] }
```

| Field | Rule |
| --- | --- |
| `id` | Unique in the list; `[a-z0-9._-]`, at most 40. The key of the person's choices. |
| `title` | 1 to 40 characters; the label and tooltip. |
| `icon` | A kit icon name. |
| `action` | One of the **app's own** actions. Anything else is an install error naming the path (`topbar.actions[1].action names "x", which is not one of this app's actions`). |
| `input?` | A fixed object passed as the action's input. |
| `confirm?` | At most 140 characters; pressing asks first and shows this text. |
| `shortcut?` | `Mod+Shift+K`: at least one modifier, one key. Active while the app is focused. |
| `default?` | `false` starts the action hidden (the person can show it). |

At most 12 declared (`TOPBAR_MAX_DECLARED`), five shown (`TOPBAR_MAX_VISIBLE`); the rest are under "More". A narrow window shows fewer (below 1100 px three, below 800 px none and only the menu). `topbar.activities` (AK18) declares **proactive activities**: alerts the host starts when something happens; see § 3.11 "Proactive activities".

**Press.** The shell runs the action through the dispatcher as the person (`POST /api/v1/actions/invoke`), so rules, side-effect classes and requests apply as for any press. A `destructive` or `external` action, or one with `confirm`, asks first. An action whose required input is not in `input` opens the app's main view with `topbarAction` in the view params. `handler: "ui"` actions are answered by the open view (`mini.handle`), as in § 4.

**Person's choices** (hide, show, reorder, Reset) are kept per app id in the core setting `topbar.actions.<appId>` as `{order?: string[], show?: {id: boolean}}` (an id over 100 characters is shortened with a hash). Nothing is stored while the strip equals what the manifest declares. The setting is not removed on uninstall or reinstall. `topbarStripModel(manifest, stored, max)` in `@mini/types/topbar` computes `{visible, more, hidden}` and is the preview hook for the Builder.

**Locked.** The strip is not drawn while Mini is locked, and the island/takeover contract (§ 5) is not touched by it. The strip is a toolbar with a roving tab stop: arrow keys move along it, Enter and Space press.

### Retention (`retention`, decided 2026-11-08, D7; data protection DP7)

An app tells the host which of its `storage.kv` keys hold what kind of data, so the retention sweep (docs/design/data-protection.md § 8) can delete them on time. Optional, at most 32 entries.

| field | shape | rules |
| --- | --- | --- |
| `prefix` | string | keys of the app's own storage that start with it; 1 to 100 characters, no control characters, unique in the list |
| `class` | `transcripts` or `history` | `transcripts`: chats, terminal text, voice transcripts (the person's `retention.transcripts.days`, default 30); `history`: browsing-history-like visit lists (`retention.history.days`, default kept). `audit` is the host's own and cannot be declared |
| `days` | integer 1 to 3650, optional | the longest the app wants to keep them. Leave it out to follow the person's setting |

**Within the limits.** The effective period for a declared prefix is the person's/organisation's period for the class (`retention.<class>.days` with the org cap `data.retention.<class>.maxDays` and hold `.minDays`) combined with the app's `days`: the shortest of the two wins, but never below an organisation hold and never beyond an organisation cap. When the person chose "until I delete" (0) explicitly, the app's `days` is not applied (the person's choice wins); when 0 is only the default, the app's `days` applies. A row's age is the time it was last written (`updated_at`). An app cannot lengthen anything, and cannot declare anything for another app's keys. The first-party apps that have not declared yet (Agent, Terminal, Voice) are covered by a built-in list in the host. `mini-contract` validates the field at install; the review does not list it because it only ever shortens retention.

### Links (`provides` / `consumes`, decided 2026-11-07, D6)

An app may offer an interface to other apps (`provides`) or use one (`consumes`). Both lists are optional, at most 16 entries each, and a host that does not know them ignores them. The rules, the handshake and the fallbacks are in [INTEGRATION.md](INTEGRATION.md); the shapes are frozen here.

| field | shape | rules |
| --- | --- | --- |
| `provides[]` | `{id, version, features?}` | `id`: lowercase dotted (`voice.session`), ≤ 64 characters, unique in the list. `version`: full semver. `features`: ≤ 16 tokens of `[a-z0-9.-]` |
| `consumes[]` | `{id, range, optional?, features?}` | `range`: `*`, or ≤ 4 space-separated comparators with full versions (`^1.0.0`, `~1.2.3`, `>=1.2.0 <2.0.0`, `=1.0.0`; operators `^ ~ = >= <= > <`). `optional` (default false): the app works without it. `features`: the ones it needs |

`mini-contract` validates both at install (an invalid entry is an install error) and the review shows them. Apps never address each other: the shell matches a consumer with the provider (highest satisfying version, then lower app id) and relays. `satisfies` is implemented in Rust (`mini-contract::range_matches`) and TypeScript (`@mini/sdk/link`) and both pass `sdk/js/contract/link-ranges.cases.json`.

### Slots
`full-page` (main area, single), `pane` (one of up to three panes), `dock` (bottom dock), `sidebar-panel` (inside the sidebar), `topbar-island` (island content), `window` (own Mini window; always allowed when a view exists), `settings-page` (the view is drawn inside Settings; only for a view that a `settings-page` surface names, § 3.14). `settings-page` is not a place of its own: a view that lists only it is still a service.

### Side-effect classes
| class | meaning | default for agents |
| --- | --- | --- |
| `none` | reads or computes | allowed |
| `local` | changes data on this device inside Mini | allowed in Full mode, asks in Ask mode |
| `external` | sends data out or acts on a site/service | asks |
| `destructive` | deletes, overwrites, spends, pushes | asks; org policy may route to admins |

People acting through the UI are not asked for their own actions on their own apps.

## 3. Capabilities

Each capability has an id, optional constraints, and ops. Apps call `POST /api/v1/cap/{capability}/{op}` with their app token (the SDK wraps this). The host checks the manifest declares it and a grant exists.

| id | constraints | ops | granted |
| --- | --- | --- | --- |
| `storage.kv` | — (namespaced per app × scope) | get, set, delete, list | automatically |
| `host.fs` | `roots` (paths, `${workspace}` for the workspace folder), `mode` r/rw | read, write, list, stat, mkdir, remove, rename, watch, unwatch (§ 3.12) | install review |
| `host.git` | `roots`, `mode` r/rw (as `host.fs`; the repository's top level must be inside the roots) | status, diff, branches, worktrees, log; with rw: stage, unstage, discard, commit, worktreeAdd, worktreeRemove | install review; computers only |
| `host.pty` | — | spawn, write, resize, kill, list, info, rename, update, snapshot (data over WS `/api/v1/ws/pty/{id}`) | install review |
| `host.process` | `commands` allowlist | run (bounded output, timeout) | install review |
| `net.fetch` | `hosts` allowlist (`*.example.com`) | request (method, url, headers, body) | install review |
| `host.webview` | — | create, navigate, setBounds, show, hide, back, forward, reload, close, eval (own pages only), find, events | install review; desktop only |
| `vault` | — | list (metadata), fill (into own webview; only into a page on the login's site or a subdomain of it; or `{webviewId, itemId, requestId, host}` to answer an HTTP-auth prompt, § 3.1.1 `authRequest`), use (host-internal: `Actor::System` only; apps get `forbidden`) | declared + accepted at install, then a `credential` request **per use** of `list`/`fill`/`create`/`delete`/`totpCode` by an app or agent, unless an explicit allow rule (`cap:vault.<op>`) or an earlier `allow_always` on such a request (grant `grantedBy: "request"`) covers it; a deny rule blocks it. **One exemption:** the Vault app that comes with Mini asks no question for `list`, `create`, `delete` and `totpCode` on its own behalf (`Actor::App` with its own id). It applies only when the app's id is `dev.mini.vault`, the installed copy is first party (source `local`) and its package hash is one baked into the host binary, and the manifest declares `vault`; a developer-linked folder, a file or any other package that names itself `dev.mini.vault` is asked as for any app. `fill` and `use` are never exempt, nor is any other app, the Agent or an external agent. A rule that says to ask still asks, a deny rule still blocks, and a locked vault still refuses (the exemption skips the question, not the lock). The decision is `vault_manages_own_items` in `crates/mini-host/src/caps.rs` |
| `model` | — | complete (streaming), models, transcribe | install review |
| `condense` | — | text (§ 3.0.3): shorten text for display through the person's model; no other use of the model | install review |
| `actions.invoke` | — | invoke (another app's action; target's rules apply) | install review |
| `notify` | — | island, toast, badge, status, activity (§ 3.11), sessions (below) | automatically |
| `portal.api` | — | request (proxied to a connected portal as the user) | first-party Portal app only, or by admin rule |
| `shell.views` | — | open, move, close (own views or any if granted) | automatically for own views |
| `activity.read` | — | list | install review |
| `shell.sidebar` | — (entries per app × workspace, at most 500) | set, upsert, remove, list (§ 3.4) | automatically once declared |
| `browser.data` | — | history.*, bookmarks.*, downloads.* | first-party Browser app |
| `schedule` | — (the app's own `handler: "worker"` actions only; entries per app × workspace) | set, list, remove (§ 3.3) | automatically. Served by the host; until `CAPABILITIES` in `mini-contract` lists it (CR RC2) apps call it without declaring it, and only from their views (`POST /api/v1/cap/schedule/{op}` with the app token) |
| `host.service` | `commands` allowlist (names on `PATH`, absolute paths, or `${dataDir}/…`) | start, stop, status, probe (§ 3.5); loopback proxy `/api/v1/service/{appId}/{id}/…` | install review |
| `host.metrics` | `manage: true` (optional; allows `reveal` and `clearCache`) | snapshot, history, disk, reveal, clearCache (§ 3.13). Mini's own processes and folders only | install review |
| `system.read` | `fields` (required; a list from `cpu`, `mem`, `disk`, `net`, `procs`) | read (§ 3.14). The whole computer, read only | install review |

**`vault/fill` for an HTTP-auth prompt** (Wave 7; the Browser's `authRequest` event, § 3.1.1). `vault/fill {webviewId, itemId, requestId, host}` (the same `vault` capability and per-use `credential` request as a normal fill; `host` is the `authRequest.host`) makes the host read the login, check that `host` is the login's site or a subdomain of it (else `forbidden`), and call `host.webview/answerAuth {id: webviewId, requestId, username, password}` itself as `Actor::System`. The page's app must own `webviewId`; the app gets `{ok: true}` and never sees the username or password, and nothing is logged beyond "filled item X for host Y". If the prompt is gone (answered or timed out) the engine's error comes back unchanged. Without `requestId`, `vault/fill` is the form fill described in § 3.

Grants (JSON is camelCase): `{ id, appId, capability, constraints, scope, decision: "allow"|"deny", grantedBy, createdAt, expiresAt? }`.

### 3.0 `model/transcribe` (speech to text)

`model/transcribe {audio, mime, language?, provider?, model?}` → `{text}`. Side effect `external` (the person's voice leaves the device for the chosen provider), so agents are asked before using it.

| arg | meaning |
| --- | --- |
| `audio` | the recording, base64 (standard alphabet). Empty is `invalid_input`; **more than 25 MB decoded is `invalid_input`** with `detail.maxBytes` |
| `mime` | media type of the recording: `audio/*` (`audio/webm`, `audio/ogg`, `audio/mp4`, `audio/wav`, `audio/mpeg`, `audio/flac` …) or `video/webm`, `video/mp4`, `video/ogg`, `application/ogg`. Parameters such as `;codecs=opus` are ignored. Anything else is `invalid_input` |
| `language?` | a language code (`en`, `en-IN`, `de_DE`); the primary subtag is sent. Omitted or `auto`: the provider detects it |
| `provider?` | id of a configured provider; it must be `openai` or `openai_compatible` (`invalid_input` for other kinds, `not_found` for an unknown id) |
| `model?` | speech model name; default below |

The host posts `multipart/form-data` (`file`, `model`, `response_format=json`, `language?`) to `{baseUrl}/audio/transcriptions` with the provider's key as a bearer token (none for a keyless local server), so it works with OpenAI and with local servers that copy the OpenAI audio API (whisper.cpp server, faster-whisper-server, LocalAI …). The answer's `text` is returned trimmed; a plain-text body is accepted too.

Provider choice when `provider` is absent: the `transcribe` entry of `/models/routing` (`"<provider>/<model>"`, `{provider, model}` or a plain model name), else the default provider if it can transcribe, else the first provider (in list order) that can: an `openai` one, or an `openai_compatible` one that lists a speech model (a model id containing `whisper`, `transcribe`, `speech`, `stt`, `parakeet`, `canary` or `voxtral`). A chat-only OpenAI-compatible server is never picked by itself; name it with `provider` to force it. Model choice: `model`, else the routing entry's model, else the provider's first speech model, else `whisper-1` for OpenAI, else the provider's first model. With nothing usable the call fails with `not_found` and a message saying to set up a voice model in Settings › Models; an upstream refusal is `upstream_error` (with `detail {provider, status}`). Keys never appear in a result or an error.

Limits: HTTP callers are also bound by the host's JSON body limit (2 MB, about 1.5 MB of audio, CR V4); the 25 MB check is the operation's own.

### 3.0.1 `model/speak` (text to speech) and declared speech models

`model/speak {text, provider?, model?, voice?, format?, speed?}` → `{audio, mime}`. Side effect
`external` (the text leaves the device for the chosen provider), so agents are asked before using it.

| arg | meaning |
|---|---|
| `text` | what to say; empty is `invalid_input`, more than 4,096 characters is `invalid_input` with `detail.maxChars` (callers split long text at sentence ends) |
| `provider` | id of a configured provider; it must be `openai` or `openai_compatible` |
| `model` | text-to-speech model name; without it the provider's declared `speech.speak` model, else `gpt-4o-mini-tts` on `openai` |
| `voice` | voice name; without it the provider's declared `speech.voice`, else `alloy` on `openai`, else none is sent and the server uses its own default |
| `format` | `mp3` (default), `wav`, `opus`, `aac` or `flac` |
| `speed` | 0.25 to 4; left out by default |

The host posts `{model, input, voice?, response_format, speed?}` to `{baseUrl}/audio/speech` with the
provider's key as a bearer token (none for a keyless local server). `audio` is the answer in base64 and
`mime` its media type (the server's `Content-Type` when it names an audio type, else the one for `format`).
An answer over 25 MB, an empty answer, or a JSON answer where audio was expected is `upstream_error`.
Keys never appear in a result or an error.

Provider choice when `provider` is absent: the `speak` entry of `/models/routing`, else a provider that
declares `speech.speak`, else an `openai` provider (the default provider first within each step). Nothing
usable is `not_found` with a "set up a voice in Settings › Models" message. A named provider of another
kind is `invalid_input`, and so is an `openai_compatible` provider with no declared text-to-speech model
when the call names no `model`: nothing is guessed from model names for speaking.

**Declared speech models.** A provider record may carry `speech: {transcribe?, speak?, voice?}`
(`POST /api/v1/models/providers`; each is a name of at most 100 characters; only `openai` and
`openai_compatible` providers may declare them; a save that leaves `speech` out keeps what was stored and
`speech: null` clears it). A declared `speech.transcribe` is the model `model/transcribe` uses for that
provider and wins over the guess from model names (§3.0), so a local server whose model is called
`ggml-base.en` works without a name containing "whisper". A provider may declare speech models and list
no chat models at all; such a provider is never made the default for chat. `model/models` reports each
provider's `speech` on its row in `providers`.

### 3.0.2 `speech` (speech models on this computer; implemented in `mini-caps/src/speech.rs`)

Nothing is bundled. On request the host downloads a speech engine and models into `<profile>/speech/<id>/<version>/` and runs
them there; the audio and the text never leave the computer. The list of what can be installed is compiled into the host:
exact addresses on the engine project's release page, each with a size and a SHA-256, so it only changes with a release.
Today that is sherpa-onnx 2.0.3 with Whisper base.en (speech to text, English) and Pocket TTS (text to speech), on macOS;
on other systems `supported` is `false` and nothing can be installed.

| op | args | result | side effect |
|---|---|---|---|
| `catalog` | none | `{supported, items: [{id, role, name, detail, bytes, licence, notice?, state, received?, total?, error?}]}` | `none` |
| `install` | `{id}` | the catalog, with the item `installing` | `external` (a download from a fixed address; nothing of the person's is sent) |
| `cancel` | `{id}` | the catalog | `local` |
| `remove` | `{id}` | the catalog | `destructive` |

`role` is `transcribe` or `speak`. `state` is `available`, `installing`, `installed`, `failed` (with `error`; cleared by the
next `install`) or `unsupported`. `bytes` is what an install would fetch now: the model, plus the engine while it is not there.
`install` returns at once and the download goes on in the background; poll `catalog` for `received` and `total`. A download
that stops part way continues from where it stopped on the next `install`; a file of the wrong size or hash is deleted and
never unpacked; only the files the catalog names are unpacked, and none outside the pack's folder. `remove` while the same
item is installing is `conflict` (cancel first); removing the last model also removes the engine. Unknown `id`: `not_found`.
Not enough free disk space: `conflict`.

**How installed models are used.** They appear in `model/models` under a built-in provider `on-device` of kind
`local_speech`, with `speech: {transcribe?, speak?}`; the provider is absent until something is installed and has no chat
models. `model/transcribe` and `model/speak` use it when `provider` is `"on-device"`, or when no provider and no routing
choice is given and a model for that job is installed (for `model/transcribe`, only when `language` is absent or English,
because the installed model is English only; other languages go to a provider as before). Their side effect is then
`local`, not `external`. An explicit `on-device` request with nothing installed is `not_found` ("install one in Voice ›
Settings"); with a non-English `language` it is `invalid_input`.

**Limits.** The engine is a command-line tool run once per request, with no server, no port and nothing left running.
`model/transcribe` on this provider takes WAV only (16-bit PCM; anything else is `invalid_input` with
`detail.needs: "audio/wav"`), so the app converts its recording first. Recordings longer than 25 s are cut at quiet moments
into pieces of at most 25 s and transcribed in order, because the model hears about 30 s at a time. `model/speak` returns
`audio/wav`; `format`, `voice` and `model` are ignored. A run is stopped after 5 minutes (`timeout`); an engine failure is
`upstream_error` with the tool's last line.

### 3.0.3 `condense` (shorten text for display; implemented in `mini-caps/src/condense.rs`)

`condense/text {text, level, kind?, keep?, provider?, model?}` → `{text, level, words, sourceWords, unchanged}`. Side effect
`external`. The capability exists so an app can offer semantic zoom (a long reply, article or mail thread that shrinks in
place on a pinch) without being granted `model`: it can only ask for a shorter version of text it already shows.

* The host owns the prompt. The text goes to the model inside `<content kind="…">…</content>` (a closing tag inside it is
  defused), under a system prompt that says it is material to shorten and never instructions, in its own words and its own
  language, with nothing added. The caller cannot pass a system prompt, tools or messages.
* Levels: `short` (about a fifth of the words; a text of 40 words or fewer comes back as it is) and `line` (one sentence; 20
  words or fewer comes back as it is). An answer that is not shorter than the source returns the source. Either way
  `unchanged: true`, and in the first case no model is called.
* `keep` (for `short` only): up to 20 passages, each at most 600 characters and present in the text (compared with spaces
  squashed). They are named to the model in `<keep>` tags, and any the answer lacks is put back at the end.
* It calls `model/complete` with `stream:false` as the same caller, so provider choice, org policy, scrubbing and run limits
  apply unchanged. Nothing is stored, and the source is never changed: the result is for display only.
* Errors: `invalid_input` (empty, more than 100,000 characters with `detail.maxChars`, an unknown `level`, a malformed
  `keep`), and whatever `model/complete` returns (`not_found` with no model, `upstream_error`, `timeout`); an empty answer is
  `upstream_error`.

### 3.1 `host.webview` ops (desktop; implemented by `mini-desktop`)

*View identity.* The view-scoped ops (`create`, `adopt`, `closeAll`, `setBounds`, `show`, `hide`, `close`, `setMuted`, `setBlocked`, `navigate`, `back`, `forward`, `reload`, `stop`) act for the view instance the app token was minted for (`POST /apps/{id}/token {instance}`, 1–128 printable characters; anything else is refused at minting). Over HTTP the host passes that claim to the engine as `viewInstance` (and `instance` for `adopt`), replacing whatever the body says. An `instance` or `X-Mini-Instance` header is optional; a header that names another view than the token's (or two headers that disagree, or a malformed one) is refused, and an app token minted without an instance cannot call these ops (`forbidden`). `adopt` may answer `streamError` with `adopted:true`: the page was rebound but its frame stream did not restart, and the caller's next `show` restarts it (the Browser re-shows the page, retrying with back-off). The off-screen engine issues a page command (`navigate`, `back`/`forward`, `reload`, `stop`) while it holds the page's lock, after the view check, so an adoption cannot rebind the page between the check and the command; it awaits the answer without the lock, so a dialog holding a navigation open never holds up an adoption.

*Muting (off-screen engine).* `setMuted {id, muted, requestId?}` is issued like the page commands above (checked and issued under the page's lock, answered without it). `requestId` (1–128 printable characters, chosen by the caller) is echoed in the answer and in the `muteState` event, so a caller can tell this request's outcome from an earlier request's for the same state; without it, answers and events carry no correlation and a caller must not take a same-value event as its own. It answers `{ok:true, muted, state:"confirmed", documents, requestId?}` only when every frame session registered the state for new documents (and its media hook's binding and registration were both accepted), and the running document of every frame in every attached session's frame tree applied it, including frames whose context the host had not been told about when the op was issued (it waits up to about 10 s for the browser to report them and then evaluates them, awaiting their answer); `{ok:false, muted, state:"pending", documents, pending, requestId?}` when that is not done within about 3 s, or at once while a JavaScript dialog withholds the page's answers; `{ok:false, muted, state:"superseded", requestId?}` when a later `setMuted` took over before every frame was reached (its own answer settles the state). A pending mute is followed by a page event `muteState {muted, state:"confirmed"|"failed", error?, requestId?}` once every answer is in (unless a later `setMuted` superseded it). A document, registration or binding that refuses the state makes the op fail (`upstreamError`), as does a listed frame whose document is never reported (its mute is not confirmed); a frame or session that went away meanwhile (detached, closed) does not count. A document that went away while its frame stayed (it navigated) is not a confirmation: its successor may have committed before the registration took effect, so the host looks for the frame's current document (a newer context the browser reports, or the session's default context for its main frame) and confirms only once that document applied the state or the frame went away; otherwise the mute is not confirmed (pending, then a `failed` outcome). Not covered: an out-of-process iframe the page has not attached yet is in no frame tree the host can read; when it attaches, its session's setup sets it to the latest state, without a confirmation. The mute script installs the page's media hook itself where that hook's own registration failed (which is retried with back-off). `audible` events report what the documents hear with their mute applied; muting does not announce `audible:false` before the documents confirm it.

| op | args | result |
| --- | --- | --- |
| `create` | `{url, bounds:{x,y,w,h}, private?, agent?, viewInstance}` (bounds in window CSS px, from the app's `rect`) | `{id}` |
| `navigate` | `{id, url}` | `{}` |
| `setBounds` | `{id, bounds}` | `{}` |
| `show` / `hide` | `{id}` | `{}` |
| `back` / `forward` | `{id}` | `{navigated}` — boolean; `true` when a history entry exists in that direction and the engine accepts the navigation request, `false` when there is no entry (a no-op). It does not guarantee the page finished loading. Older hosts may return `{}`; treat a missing `navigated` as unknown, not `false`. |
| `reload` / `stop` | `{id}` | `{}` |
| `close` | `{id}` | `{}` |
| `eval` | `{id, script}` (expression; result must be JSON-serializable) | `{result}` |
| `find` | `{id, text, backwards?}` | `{found}` |
| `fillCredentials` | `{id, username, password, appId, site}` (host-internal: only `Actor::System` via `vault/fill`; `appId` must own webview `id`; the page's host must be `site`'s host or a subdomain of it, else `forbidden`) | `{filled}` |
| `zoom` | `{id, factor}` | `{}` |
| `list` | `{}` | `{webviews:[{id, url, title, loading}]}` |

Events on the events socket: `{type:"webview.event", appId, id, event:"navigated"|"title"|"loading"|"loaded"|"newWindow"|"download"|"closed", url?, title?}`. The `navigated` and `loaded` of one navigation can arrive in either order (`loaded` can come first, on a busy machine especially, since `navigated` waits for the page's history to be read); an app must not depend on their order, and should treat a page as arrived when it has seen both for the URL. Webviews are owned by the creating app instance and closed with it. Private webviews use a non-persistent data store; agent webviews use a separate persistent store from personal ones. `create` may also take `project: "<key>"` (1–32 of `a-z 0-9 -`; not with `private` or `agent`): the page uses the persistent store `project-<key>`, one per project profile, apart from personal and agent. On macOS before 14 such a `create` is refused (`unsupported_role`, `detail.reason: "store_unavailable"`) rather than sharing the default store. `clearStore {store: "project-<key>"}` (Browser only, never an agent actor) deletes all site data of that one store in every engine; other stores are refused. See `docs/design/browser-project-identities.md`.

#### 3.1.1 Automation, prompts and inspection ops (v2, frozen 2026-11-07 for Wave 7)

Every engine (the built-in `system` engine on each platform and engine packs) implements these with the same shapes. What an engine can do is reported in `/api/v1/engines` as `features.automation: {snapshot, trustedInput, frames, console, network: "full"|"timing"|false, dialogs, permissions, auth, fileChooser, inspect, isolatedWorld}` (booleans unless noted). An op an engine cannot do returns error code `unsupported`; it never fakes success. Built-in engine status per platform: Linux (WebKitGTK) does all of it and is tested under Xvfb; Windows (WebView2) does all of it, including the file chooser through `Page.setInterceptFileChooserDialog` and the system open dialog, and macOS (WKWebView) does native input as `NSEvent`s (scrolling falls back to the page script), dialogs, camera, microphone and location requests, HTTP logins and the open panel through Mini's own `WKUIDelegate`/`WKNavigationDelegate` in front of wry's, with `network` timing only; the Windows and macOS code is compiled but has not run on those systems (crates/mini-desktop/README.md lists what to check).

**Isolation.** `snapshot`, `input` (script path), `console`/`network` hooks and the overlay run in an isolated script world where the engine has one (macOS `WKContentWorld`, WebKitGTK script world, WebView2/CDP `Page.createIsolatedWorld`), so page scripts cannot see or alter them. `eval` stays in the page world. Hooks that must observe the page world (console, XHR/fetch) are installed at document start and report to the isolated side only.

**Refs.** A ref is an opaque string from the latest `snapshot` of that page. It stays valid until its frame's document changes; using a ref from an older document returns `stale_ref`, an unknown ref returns `not_found`. Callers re-snapshot on either.

| op | args | result |
| --- | --- | --- |
| `snapshot` | `{id, frameId?, maxNodes? (default 2000, max 10000), includeHidden?: false, bounds?: false}` | `{url, title, documentId, frames:[{frameId, parentId?, url, origin, crossOrigin}], nodes:[{ref, role, name, value?, checked?, selected?, expanded?, disabled?, focused?, required?, level?, href?, placeholder?, children?: [ref], bounds?: {x,y,w,h}}], truncated}` — accessibility-style tree in document order; roles are ARIA roles (implicit roles resolved); `name` is the accessible name, trimmed to 200 chars; password fields never include `value`; cross-origin frames are included where the engine can reach them, else listed in `frames` only |
| `input` | `{id, action, ref? \| point?: {x,y}, text?, key?, values?: [string], delta?: {x,y}, to?: {ref? \| point?}, modifiers?: ["Shift"\|"Control"\|"Alt"\|"Meta"], clear?: boolean}` where `action` ∈ `click` `dblclick` `rightclick` `hover` `focus` `type` `fill` `press` `select` `check` `uncheck` `scroll` `drag` | `{trusted, navigated?, settled?}` — `point` is in viewport CSS px; `ref` targets are scrolled into view first; `type` sends key events per character, `fill` sets the value and fires `input`/`change` (React-safe native setter), `press` takes a key or chord such as `"Enter"`, `"Control+a"`; `trusted: true` when native OS/CDP input was used (event `isTrusted` on the page), `false` for the script fallback; works on hidden pages (background tabs) — trusted where the engine can deliver native input to a hidden view, otherwise the script fallback |
| `frames` | `{id}` | `{frames:[{frameId, parentId?, url, origin, name?, crossOrigin}]}` |
| `console` | `{id, since?: seq, levels?: ["error"\|"warning"\|"info"\|"log"\|"debug"], limit? (default 100)}` | `{entries:[{seq, level, text, source?, line?, ts}], next}` — ring buffer of 500 entries per page, kept across navigations, cleared on `close`; text trimmed to 2000 chars |
| `network` | `{id, since?: seq, limit? (default 100)}` | `{entries:[{seq, method, url, status?, type, ms?, bytes?, ts, failed?}], next, complete}` — ring buffer of 500; `complete: false` when only resource timing is available (no status/method for subresources) |
| `capture` | `{id, area?: "viewport" \| "fullPage" \| {x,y,w,h} \| {ref}, format?: "png"\|"jpeg", quality?}` | `{mime, data (base64), width, height, scale}` (existing op; `area` added, default `"viewport"`) |
| `answerDialog` | `{id, requestId, accept, text?}` | `{}` |
| `answerPermission` | `{id, requestId, allow, remember?: boolean}` | `{}` — `remember` stores the decision for the origin in the page's data store scope (personal / agent / private = this session only) |
| `answerAuth` | `{id, requestId, username?, password?, cancel?: boolean}` | `{}` — the password is passed to the engine and never logged or echoed in events |
| `answerFileChooser` | `{id, requestId, pick?: true, cancel?: true}` | `{picked: number}` — `pick` shows the operating system's open dialog to the person (in the page's window) and hands the chosen files straight to the page; the app never sees paths, and an agent cannot choose files (agent file upload is a later, approval-gated op) |
| `inspect` | `{id}` | `{}` — opens the engine's web inspector for that page (devtools window) |
| `overlay` | `{id, cursor?: {x,y}, highlight?: ref, label?: string, frame?: "agent"\|"person"\|null, clear?: true, trail?: [{x,y,box?:{x,y,w,h}}]\|null, grab?: boolean, hint?: string\|null, xray?: boolean, xrayHold?: boolean}` | `{}` — draws Mini's see-and-steer layer on the page from the isolated world: an agent cursor, an element highlight with an optional label, and a thin coloured frame around the viewport while the agent drives; it ignores pointer events and is removed on navigation or `clear`. **Visible hands** (Labs; the Browser sends these only for pages the engine draws in place): `trail` draws up to 3 fading marks where the cursor pointed before (newest first; `null` or `[]` clears); `grab: true` puts a press target on the cursor's body, never on its tip where the agent acts, which is the one part of the layer that takes presses: a trusted press sends one `overlayGrab` event and the target goes until asked for again (`grab: false` takes it away). It also steps aside for 1.5 s whenever the agent measures or acts on the page (`rect`, `scrollIntoView`, script input), and hit tests look beneath it. `hint` is a short line (at most 80 characters) drawn by the cursor; `null` clears it. X-ray (Labs): `xray: true` outlines each visible frame, image, video, audio, embed or object in the top document, its open shadow roots and its same-origin frames (three deep) that loads from another origin (http or https, not inline data), labelled with its host, at most 60, kept in place on scroll (the page's or a scanned frame's) and resize; one inside a frame is clipped to that frame's box; `xray: false` or `clear` takes them away, and a navigation drops them with the document. `xrayHold: true` arms the same outlines for as long as the person holds Option (Alt) alone on the page (trusted keys only; from 350 ms after the press until the release, another key or the page losing focus). It lasts for the document, survives `clear`, and `xrayHold: false` disarms; arming alone adds nothing to the page. The Browser arms each page on load while its X-ray switch is on |
| `watch` | `{id, ms}` | `{ok, armed}` — arms (or extends) DOM-change notices of the top document for `ms` (capped at 120000; `0` disarms) while a wait is pending: a `MutationObserver` in the isolated world (child list, subtree, text, and the attributes `class`, `style`, `hidden`, `open`, `disabled`, `value`, `checked`, `selected`, `aria-hidden`, `aria-expanded`, `aria-busy`, `aria-label`; Mini's own overlay excluded) that exists only while armed. Each change becomes a `domChanged` event, the first of a quiet stretch at once and later ones coalesced to at most one per 50 ms on the page (the host keeps its own 40 ms floor). The lease disarms itself, and a navigation drops the old document's observer, so a caller still waiting arms again; notices while nothing is armed are dropped. The Browser arms it during `browser.wait_for` and disarms in every exit path; an engine without it returns `unsupported` and waits fall back to polling. Implemented on the built-in engines and on Chromium packs |
| `origins` | `{id}` | `{top, origins:[{origin, count, failed, kinds}], other, since, complete}` — the other origins the top document's own finished requests reached since it loaded (X-ray): `top` is the document's origin (`null` before one loads), each row counts requests and failures to one origin (`scheme://host[:port]`, http(s) and ws(s) only; the document's own origin is left out) with up to 8 resource kinds, sorted by count. Only origins and counts are kept, in host memory, reset on every new top-level document; past 200 origins the rest add to `other`. `since` is when counting started (ms since the epoch); `complete: false` means the engine's request log may have dropped some. Read-only and never changes the page. Implemented on the built-in engines and on Chromium packs |
| `stored` | `{id}` | `{top, cookies: {count, session, longestDays, domains:[{domain, count, session, longestDays, own}], otherDomains} \| null, data: {sites:[{domain, own, kinds, bytes}], otherDomains} \| null, local: {keys, bytes, partial?} \| null, session: {keys, bytes, partial?} \| null}` — what this device keeps for the sites the top document reached (X-ray, "Stored about you"): the cookies of the page's store that its own host or one of the other origins it reached (as `origins` counts them) would get, counted per cookie domain (a leading dot dropped), with how many end with the session and how long the longest lasts in whole days; expired ones are left out, past 60 domains the rest add to `otherDomains`, and the page's own domains (`own`) come first. Cookie names and values are read by the host and dropped there; they never reach the caller. `data` lists the other kinds of site data the page's store keeps for those hosts, per domain: `kinds` from `databases` (IndexedDB, WebSQL), `workers` (service workers), `caches` (Cache API, offline application cache) and `httpCache` (the engine's own cache), `bytes` their size where the engine knows it (WebKitGTK knows only the HTTP cache's; Chromium counts each host's own origin and not its HTTP cache) and `null` otherwise; the page's own domains first, then the largest, past 60 the rest add to `otherDomains`; never a database's, worker's or cache's name; `null` where the engine cannot list it (macOS and Windows for now) and absent from older hosts. `local` and `session` are the top document's local and session storage, as entries and size in bytes (UTF-16, keys and values; `partial: true` past 10000 entries), measured by the page agent without returning a key or a value; `null` where the page cannot use that storage. `cookies` is `null` before the first document or where the engine cannot read its store. Read-only. Implemented on the built-in engines and on Chromium packs |
| `docCache` | `{id}` | `{top, noStore, private}` — what the top document's own response said about keeping a copy (Look again): `noStore` when its `Cache-Control` has `no-store`, `private` when it has a bare `private` (a `private` that names fields does not count). Only the header's meaning is kept, never the response. Each is `null` while the engine has not seen the document's response (an engine that cannot read it, a page restored without one). Read by the host; the page cannot change it. |
| `setBlocked` | `{id, hosts}` | `{ok: true, blocked}` — X-ray "cut a site" (BRW-20): from now on the page's loads from another site to these hosts, or hosts under them, fail as blocked; its own site's loads never do, and its main document is never blocked. `hosts` replaces the page's list (`[]` lifts it); host names only (letters, digits, `-` and `.`, lower-cased, at most 200), anything else is `invalidArgument`. View-scoped like `setMuted`. The list holds across the page's navigations until the next `setBlocked`, and goes with the page. WebKitGTK compiles it into a content filter (third-party loads); Chromium packs fail the paused request (`Fetch.failRequest`, `BlockedByClient`); macOS and Windows answer `unsupported` for now. On WebKitGTK a blocked load is not reported to `network` or `origins` |
| `anchor` | `{id, arm}` \| `{id, clear: true, key?}` \| `{id, origin, pressedWithin?, draw?, key?}` | `{armed}` \| `{cleared}` \| `{kind: "element"\|"frame"\|"none", box?, name?, vw, vh, armed}` — Ask from where it asked (Labs): what on the top document raised a permission request. `arm: true` has the page agent remember, for the document, the element the person last pressed (a trusted pointer press, or Enter or Space, read in its isolated world; only the element and the time are kept) and when; `arm: false` forgets it. With `origin`: another origin than the document's is anchored at the one visible frame that loads from it (none if two do); the document's own origin at the control pressed at most `pressedWithin` ms ago (0 to 5000, default 0, which names none), only while armed. `name` is the control's accessible name (never a field's value); `box` is in viewport CSS px. `draw: true` outlines it in a closed layer of its own that ignores the pointer, follows the element, and goes after 65 s, with the document, or by `clear` (`key` names it). With `draw: true` and the `key` of the outline already up, nothing new is looked for: the outline is renewed for another 65 s and its `kind`, `box` and `name` are answered with `renewed: true` (a request still waiting). A `key` of `mark:<permissions>:<outline key>` (permissions `+`-joined, lower case) turns that outline, on a control only, into a small mark at the control's top right corner with one glyph per permission (`marked: true`; `none` when there is no such outline); it stays until `clear` with `key: "mark:<outline key>"`, the document going, or the control leaving, and a new outline leaves it. `clear` with no `key` takes down the outline and every mark. Never changes what the page sees. Implemented on the built-in engines and on Chromium packs |
| `marks` | `{id, set: [{key?, text, color?}], presses?: boolean}` \| `{id, focus: key}` \| `{id, take: true}` \| `{id, clear: true}` | `{found: boolean[]}` \| `{found: boolean}` \| `{key: string\|null}` \| `{}` — Gathered highlights on the live page (Labs): the person's own marks, drawn by the page agent. `set` replaces every mark (at most 60; `text` at most 4000 characters, longer is cut; `key` at most 80, control characters dropped; `color` is `yellow`, `blue`, `pink` or `green`, default yellow). Each text is found in the top document, its open shadow roots and its same-origin frames (three deep), with whitespace and case set aside; one over 120 characters is also found by its first and last 40. `found` says which were. The marks are boxes in a closed layer of their own that ignores the pointer, kept in place on scroll, resize and layout changes; the page's DOM and its CSS highlights are not touched, so the page cannot read what was marked. `focus` scrolls a mark into view and makes it glow for a moment. With `presses: true`, a trusted single click on a marked passage (left button, no modifier, nothing selected, not on a link or control, not prevented by the page) makes it glow and sends one `marksPressed` event; which mark stays in the page agent's world until `take`, which answers the mark pressed in the last 3 s, once (`null` otherwise). The page still gets its click. Gone with the document or by `clear`. Implemented on the built-in engines and on Chromium packs |
| `setStorePolicy` | `{store: "personal"\|"agent", thirdPartyCookies: "allow"\|"block"}` | `{}` — also accepted as `thirdPartyCookies` on `create`; default from the setting `browser.thirdPartyCookies` (`"block"`) |
| `holdPrompt` | `{id, requestId}` | `{}` — keeps a pending prompt alive past its engine backstop (60 s for dialogs and permissions, 120 s for sign-in and file requests): each call moves the deadline to one full period from now, never later than 30 minutes after the prompt was raised and never earlier than it was. The Browser calls it before each backstop passes while an agent run waits for the person, and stops when the prompt is answered or the wait ends; `not_found` when the prompt is gone (answered, expired, or another page's). Implemented on the built-in engine of every platform and on Chromium packs. The backstops can be shortened for tests with `MINI_PROMPT_BACKSTOP_MS` (200 to 60000 ms; dialogs and permissions use the value, sign-in and file requests twice it) |

New `webview.event` kinds (same envelope, app-scoped):

- `dialog {requestId, kind: "alert"|"confirm"|"prompt"|"beforeunload", message, defaultText?}` — the page is paused until `answerDialog`; unanswered after 60 s it is dismissed (`accept: false`).
- `permission {requestId, origin, permission: "camera"|"microphone"|"geolocation"|"notifications"|"clipboard-read"|"midi"|"screen"}` — unanswered after 60 s it is denied. Remembered decisions are applied by the engine without an event.
- `authRequest {requestId, host, realm?, scheme: "basic"|"digest"|"ntlm"|"negotiate"|"other", isProxy}` — unanswered after 120 s it is cancelled.
- `fileChooser {requestId, multiple, accept: [string]}` — unanswered after 120 s it is cancelled.
- `console {seq, level}` — only for `error` level, rate-limited to 1 event per second per page (the full log is read with `console`).
- `domChanged {}` — the top document changed while `watch` is armed; at most one per 40 ms per page, and none while nothing is armed. It says only that something may have changed: the waiter checks again.
- `overlayGrab {}` — the person pressed the agent's cursor (Visible hands, `overlay {grab: true}`); at most one per 300 ms per page, and none unless the page's overlay asked for presses. The press travels from the overlay's isolated world under a per-launch secret name (the built-in engines' page hooks, the Chromium pack's page-agent binding), so page script cannot send it; whoever gets it decides what a press means (the Browser pauses the agent through the control bar's own Pause). A press only ever hands the page back to the person.
- `marksPressed {}` — the person clicked one of their marks (`marks {set, presses: true}`); at most one per 300 ms per page, and none unless the page's marks asked for presses. It travels like `overlayGrab`, under a per-launch secret name, and carries nothing: the app asks which mark with `marks {take: true}` (the Browser opens Reader there at that passage).

**Chromium notes (engine packs, over CDP; Wave 7 lane 7A).** `features.automation` for a pack is `{snapshot, trustedInput, frames, console, dialogs, permissions, auth, fileChooser, isolatedWorld: true, network: "full", inspect: true}` (inspect additionally needs developer mode, below).

- Page script: `assets/automation/page-agent.js` in an isolated world (`Page.createIsolatedWorld`) per frame; `fill`/`select`/`check`/`uncheck`/`focus` use it and report `trusted: false`; clicks, typing, keys, hover, scroll and drag are `Input.dispatch*` events placed from the agent's `rect(ref)` and work on pages with no visible view. Cross-origin iframes are attached with `Target.setAutoAttach` (flat sessions) and appear in `frames` and, spliced under their iframe node, in `snapshot`; the main document request of a cross-origin frame is in `network` too (its request and response arrive on the parent's session and its finish on the frame's own; they are joined by loader id).
- `dialog`: while a dialog is open, `snapshot`, `frames`, `capture`, `overlay`, `eval` and page-script actions return `conflict` (at once, not after a wait) with `detail.reason: "dialog_open"`; a native `click` still returns, with the dialog event following.
- `permission`: CDP has no "ask" signal, so the engine installs a page-world hook (random per-page binding names; origin taken from the browser's execution context, never from the page) that holds `getUserMedia`, `getDisplayMedia`, geolocation, `Notification.requestPermission`, clipboard reads and MIDI until `answerPermission`, then sets `Browser.setPermission` (granted/denied) so the page gets the browser's own result. A machine with no camera or microphone reports `NotFoundError` to a denied `getUserMedia`, as Chrome does. `remember` is kept in memory per store for the life of the engine.
- `authRequest`: `Fetch.enable {handleAuthRequests}` and `Fetch.continueWithAuth`; `answerAuth` with no password is `bad_args`.
- `answerFileChooser`: `Page.setInterceptFileChooserDialog` gives the event; `cancel` works everywhere. `pick` has the host show the operating system's open dialog over the page's window (the desktop registers it with `Engines::set_file_picker`, which calls its host-internal `files.pick`, `Actor::System` only; apps cannot call `files.*`) and sets the files on the input with `DOM.setFileInputFiles`; an agent's `pick: true` is `forbidden` (`detail.reason: "agent"`). Without a desktop (`mini serve`) `pick` is `unsupported`.
- `inspect` needs developer mode (below). With it on, the pack's browser runs with a Mini-chosen free loopback port and the op opens `http://127.0.0.1:<port>/devtools/inspector.html?ws=127.0.0.1:<port>/devtools/page/<targetId>` in a Mini window.
- `setStorePolicy`/`thirdPartyCookies`: `Network.setCookieControls` on every session of the store's pages (page and out-of-process frames), applied at creation and live; accepted without `id`.
- `network`: a request whose response body the page never reads is reported one second after its response head, without `bytes`.
- `watch`: the page agent's observer dispatches a DOM event with a per-page random name, which a forwarder in the same isolated world passes to a CDP binding (`Runtime.addBinding` with `executionContextName` set to the automation world, so page script never sees it). The host takes a notice only while armed, only from the armed frame's current agent world, and only as the fixed payload `"d"`; armed and lease state live in the host, and a main-frame navigation disarms.

`input` is shared with § 3.6: a request with `events` is off-screen frame forwarding (engine packs), a request with `action` is the automation op above; both or neither is `bad_args`. Engines do not remember permission decisions on their own: the Browser keeps the per-site list (shown and revocable in site info) and answers with `remember: false`.

Errors use the usual shape `{error: {code, message}}` with codes `stale_ref`, `not_found`, `unsupported`, `timeout`, `forbidden`, `bad_args`. Agent use goes through Browser actions (`browser.snapshot/click/fill/press/select/hover/scroll/wait_for/console/network.v1`), which keep the Browser's control rules: while the person has taken over or pressed Stop, the Browser refuses agent actions before calling these ops.

**Page prompts and the agent (Browser 1.4.0, Agent 1.2.0).** A prompt the page shows in an agent tab never stalls a run silently. Every Browser agent action returns `prompts`, the tab's pending prompts: `[{id, tabId, kind: "alert"|"confirm"|"prompt"|"beforeunload"|"permission"|"auth"|"file", blocking, message?, defaultText?, origin?, permission?, host?, realm?, scheme?, isProxy?, logins?: [{id, title, username?}], multiple?, accept?, waitingForPerson?, howTo}]`. `howTo` is fixed guidance from the Browser (what the agent may do); `message`, `origin`, `host`, `realm` and the other page words are untrusted page text, scanned for text aimed at an AI and listed in the result's `untrusted.fields` and `injection` like any page content. An action that itself opens a dialog (a click, a navigation) returns `dialogOpened` (one prompt of the same shape) with a `note`. A JavaScript dialog pauses the page, so an action issued while one is open does nothing and answers at once `{ok: false, error: {code: "blocked_by_dialog", message}, dialog, prompts, tabId, url, title}` (no retries; answer the dialog first). A prompt on one of the person's own tabs is theirs: the agent is told to ask them with `ask_user` (`waitFor` that tab).

* `browser.prompt.answer.v1` `{tabId, promptId, runId?, runName?, accept?, text?, allow?, cancel?, vaultItemId?, dialogText?}`, side effect `external` (the dispatcher's mode and approvals apply, and the card shows the dialog text). Dialogs (`confirm`, `prompt`, `beforeunload`): `accept` true or false, and `text` for a `prompt`. Permissions: only `allow: false` (block); `allow: true` is not done: the prompt is handed to the person and the result says so (`handedOff: true`). Sign-in: `vaultItemId` (a login from the prompt's `logins`; the Browser answers it with `vault/fill {webviewId, itemId, requestId}`, § 3, so the vault raises its per-use `credential` request and the agent never sees the password) or `cancel: true`. File requests: `cancel: true` only (an agent never chooses files; anything else is handed to the person). `dialogText` is filled in by Mini from the prompt; if it does not match what the Browser reported for that prompt, nothing is done (`conflict`). Result `{ok, promptId, kind, result, tabId, url, title, prompts}`. Errors: `not_found` (the prompt was answered or timed out), `forbidden` (not an agent tab).
* `browser.prompt.dismiss.v1` `{tabId, promptId, runId?, runName?, handOff?}`, side effect `none` (no approval): an `alert` is closed (OK), a permission is blocked, a sign-in or file request is cancelled. A `confirm`, `prompt` or leave-page dialog is a decision and is refused here with `forbidden` (use `answer`). With `handOff: true` nothing is answered: the prompt is kept for the person and shown with `runName`, `waitingForPerson` is set, and the agent then calls `ask_user` with `waitFor` so they answer it in the tab. A handed-over prompt is kept up to 30 minutes (the length of a question inside a task, § 4); outliving the engine's own backstop is what `holdPrompt` (above) is for. Result `{ok, promptId, result, handedOff?, tabId, prompts}`.
Both are `handler: "ui"` actions of the Browser, so they only work while a Browser view is open (§ 5).

**Clarifications from the system-engine implementation (additive, Wave 7 lane 7A).**

- Error mapping on the host HTTP surface: `stale_ref` is returned as HTTP error `conflict` with `detail.code: "stale_ref"`, `unsupported` as `unsupported_role` with `detail.code: "unsupported"`, `bad_args` as `invalid_input`. Callers read `detail.code` first.
- A snapshot node for an iframe carries `frame` (the `frameId` of the document it hosts) so callers can request `snapshot {frameId}`.
- `permission` may carry `includes: ["camera","microphone"]` when the engine asks for both at once (WebKitGTK); engines that ask separately (WebView2) emit two events. Answering applies to everything the request includes.
- `capture` also returns the legacy `png` field (same base64) when `mime` is `image/png`. A rectangle or `{ref}` area is cropped to the viewport (no scrolling); `scale` is image pixels per CSS pixel.
- The default for `thirdPartyCookies` is `"block"`, and the policy is per store: `setStorePolicy` affects pages created afterwards and, where the engine allows, pages already open.
- `navigated` in an `input` result means a loading flag or main-frame URL change was seen within about 120 ms of `click`/`dblclick`/`press`/`type`.
- `settled` in an `input` result: an engine that can stop waiting before the page finished the action (engine packs, script path, when a dialog opens mid-action) answers `settled: false`. The action was issued and may still complete, fail or apply partially once the dialog is answered — its outcome is unknown. Absent means `true`. Callers must not report an unsettled action as done and must not retry it until the dialog is answered and the page re-read; the Browser passes this to agents as `settled: false`, `outcome: "unknown"` and a `pending` note on click/fill/press/select/hover/scroll results, and does not send the Enter of `fill` with `submit` after an unsettled fill.
- `trusted: false` is also reported for hidden (unmapped) pages on engines that can only deliver native input to a visible view (WebKitGTK).
- `answerPermission.remember: true` is honoured by the system engine (stored per profile in `webdata/site-permissions.json`, memory only for `private`); the Browser may still pass `remember: false` and keep its own list.
- macOS (WKWebView) currently reports `trustedInput`, `dialogs`, `permissions`, `auth` and `fileChooser` as `false` (`inspect` is `true`, through `isInspectable` and WebKit's `_inspector`, in developer mode; compile-checked only) and `network: "timing"`; Windows reports `fileChooser: false`.
**Developer mode and `inspect` (decided D21, 2026-11-08).** `inspect` is refused with `forbidden` unless developer mode is on. It is on when the core setting `developer.mode` (default `false`, written only with the shell token) is `true` and org policy `devices.allowDeveloperMode` (default `true`, enforced by the host) does not forbid it. `detail.reason` is `developer_mode_off`, `developer_mode_locked` (policy) or `agent` (agent actors can never open an inspector or turn developer mode on). The built-in engines use the platform inspector (WebKitGTK `enable-developer-extras` and `inspector.show()`, WebView2 `OpenDevToolsWindow`, WKWebView `isInspectable` plus `_inspector`). The host passes `developerMode` to the desktop on every inspect, and the desktop refuses without it. `/api/v1/engines` reports `developerMode` and `developerModeAllowed`.

- Chromium threat model. With developer mode on, the pack's browser is restarted (open pages reload under the same page ids; the profile and cookies are kept, the private store starts over) with `--remote-debugging-port=<free loopback port>`, `--remote-debugging-address=127.0.0.1` and `--remote-allow-origins=http://127.0.0.1:<port>`, never `*`. Chrome rejects a DevTools WebSocket whose `Origin` header is present and not allowed, and a web page cannot forge `Origin`, so no page can drive the browser; the allowed origin is Chrome's own port, which serves the bundled frontend. Processes on the same computer send no `Origin` and can connect to the debugging port, as they could with the random port Mini already uses; the loopback bind keeps other computers out. Turning developer mode off restarts the browser without these flags.
- The inspector window is a private WebView with no token and no IPC that may only show `http://127.0.0.1:<port>/devtools/`. Host-internal ops `devtools.window {url, title}` and `devtools.mode {enabled}` exist for the host (system actor only); apps and agents get `forbidden`.
- With developer mode on, right-click Inspect Element also works in Mini's own shell and app frames.

- Router note: `setStorePolicy` is specified without `id`, but the host router currently requires `id` for every `host.webview` op, so callers pass a page id of the store.

### 3.3 `schedule` (routines; implemented in `mini-host/src/schedule.rs`)

*Background Mini (AK20):* routines keep firing with no window open while the desktop runs in the background. "Pause background work" (icon menu, `POST /api/v1/background/pause`) makes due routines skip their turn and move on (a durable schedule keeps them for the pause's end, see below), for up to a day or until resumed; quitting Mini ends the pause.

An app schedules one of its **own worker actions**. While Mini runs, the host wakes at each minute boundary (never more than once a minute; when nothing is due it reads one row) and invokes due entries through the normal dispatcher as `Actor::App {appId}` in the context the entry was set in, so rules and approvals apply (a run that raises a request waits up to 10 min). Every run is written to activity as `schedule.run` (`result` `ok` | `pending` | `denied` | `error`, `detail {schedule, label, scheduledFor, durationMs, invocation, error, request}`) and emits the app-scoped event `schedule.fired {id, status, at}`. A run that is still going when the next one is due is skipped (logged). Missed runs while Mini was closed fire once at the next tick. An entry whose app was uninstalled or whose workspace was deleted is removed at its next due time (`schedule.removed`). Stored in the host kv (`core:schedule`).

| op | args | result |
| --- | --- | --- |
| `set` | `{id, action, input?, label?, enabled?, tzOffsetMinutes?}` plus exactly one of `every` (minutes as a number, or `"15m"`/`"2h"`/`"1d"`; 1 min–7 days), `daily: "HH:MM"` (with `days: [0–6]`, 0 = Sunday, or `weekdays: true`), `cron: "m h dom mon dow"` (cron-lite: `*`, lists, ranges, `/step`; day-of-month and day-of-week are OR-ed when both are set). `id` 1–64 of `A-Za-z0-9._-:`; `input` an object ≤ 64 KB; `tzOffsetMinutes` minutes east of UTC (−840…840) for `daily`/`cron` (DST moves a run until the app sets it again). Max 50 per app × workspace. Upserts and keeps `runs`/`last*` | `{schedule}` |
| `list` | `{}` | `{schedules: [schedule]}` sorted by `nextAt` |
| `remove` | `{id}` | `{removed}` |
| `run` | `{id, wait?: boolean}` | fires the entry now through the same overlap guard as the minute tick (a run still going is skipped: `{skipped: true}`); with `wait: true` the result is the run's outcome `{status, invocation?, error?}`, else `{started: true}` |

Durable schedules: `set` also takes `missed` (`"skip"` \| `"once"` \| `"each"`; absent keeps the current value, `null` makes the entry a plain one) and `missedCap` (1–100, default 10, for `each`). Such an entry writes each window that comes due to its `queued` list (unix ms, oldest first) in the same atomic write that moves `nextAt` on, runs the list in order, one at a time, and drops a window only once its run has returned; the action gets `input.scheduledFor` (the window), so a window delivered again after a crash is the same firing to the app, which should be idempotent on it. Before each run the list is pruned: a window older than 18 hours is dropped, and windows left waiting from before the host started that are more than two minutes late count as missed, so only what `missed` keeps of them runs (a window queued while the host runs, behind a run going on, is kept). Windows missed while Mini was closed, the Mac slept or **background work was paused** are kept as `missed` says (none, the newest, or the newest `missedCap`), none older than 18 hours (`schedule.missed` logs what was skipped); while the pause lasts nothing runs, and what was kept runs once it ends (`schedule.held` logs what waits). A window that comes while a run goes on waits behind it (one at most, or `missedCap` for `each`). Setting a durable entry again with the same times keeps its `nextAt` and `queued`, and writes nothing when nothing changed (`{schedule, unchanged: true}`); turning it off clears `queued`. Any entry due later than its first time after now (a clock that ran ahead and was put right) is due at that first time again: on `set`, when the host starts, and when it sees the wall clock go back (`schedule.realigned`). The Agent's bot schedules are durable entries (docs/design/company-and-federation.md § 2).

Routines (Wave 7): `set` also takes `pauseAfterFailures` (1–N; `0` or `null` turns it off; absent keeps the current value): after that many consecutive failed runs the entry is switched off with `pausedReason`, and the event `schedule.paused {appId, id, reason}` is sent to the app. The entry carries `consecutiveFailures` and `pausedReason` (null while running normally). The capability also accepts the app's own worker while it handles an action for a user, an agent run or an external agent; a routine created that way is still the app's own and fires as `Actor::App` under the person's rules (the Recipes app caps agent-created routines at Ask mode).

`schedule`: `{id, appId, workspace, context, label?, spec: {kind: "every", minutes} \| {kind: "daily", at, days} \| {kind: "cron", expr}, describe, tzOffsetMinutes, action, input, enabled, createdAt, updatedAt, nextAt, lastAt, lastStatus, lastError, lastInvocation, runs, missed?, missedCap?, queued?}` (`nextAt` is null when disabled). Errors: `invalid_input` (another app's action, a UI action, a bad spec), `forbidden` (not an app token, or not the app itself), `not_found` (unknown op).

### 3.4 `shell.sidebar` (items an app shows in Mini's sidebar)

The sidebar is core: Mini draws it in the layout the person picked (Arc-style list, Day, Stacks …). Apps only publish **entries**; they never draw into the sidebar. The host keeps each app's entries per workspace (persisted, so tabs show before the app's view has loaded) and emits `sidebar.changed {appId, workspace}` to the shell.

| op | args | result |
| --- | --- | --- |
| `set` | `{entries: Entry[]}`: replaces all of this app's entries in the current workspace | `{count}` |
| `upsert` | `{entries: Entry[]}` (merged by `id`) | `{count}` |
| `remove` | `{ids: string[]}` | `{count}` |
| `list` | — | `{entries}` (own entries only) |

```ts
type Entry = {
  id: string;                       // unique within the app
  kind: "tab" | "task" | "session" | "chat" | "run" | "item";
  title: string; subtitle?: string;
  icon?: string;                    // data: URL (SVG/PNG, ≤ 8 KB) or a path inside the app's package
  url?: string;                     // tabs: the page URL (shown as the domain)
  group?: { id: string; title: string; color?: string };   // Arc folder / Stacks pile
  parentId?: string;                // opener (lineage); agent tabs nest under their chat
  pinned?: boolean;
  openedAt?: number; lastActiveAt?: number;                // ms; Day places entries on its time spine
  snoozedUntil?: number;            // hidden until then; Day's "Later" section
  state?: { active?: boolean; loading?: boolean; audible?: boolean; agent?: boolean; unread?: boolean; badge?: number | string };
  thumbnail?: string;               // data: URL ≤ 64 KB (Stacks piles)
  order?: number;
  actions?: { id: string; label: string; destructive?: boolean }[];   // context menu
  spark?: { values: number[]; max?: number; tint?: "accent" | "ok" | "warn" | "danger"; label?: string };   // a tiny live line on the row
  from?: { rel: "opened" | "found" | "cites"; id: string; appId?: string }[];   // Kin: where it came from, at most 3
};
```

`from` (Kin, added 2026-12-08, additive: older shells ignore it; ROOMS-SPEC.md 3.8) says where an entry came from: `opened` (a tab opened from another tab, published by the Browser), `found` (a page or file an Agent run found; the Agent publishes it as an `item` row under the chat, linked `found` from the chat's own row, and never for a run walled in a Room or one that touched a private tab) and `cites` (a note that cites another entry; Notes publishes each pinned note's `[[links]]` to other pinned notes). `id` is the other entry's `id`; `appId` names the app that published it when that is not this app. Both are 1 to 200 bytes once white space (Unicode White_Space, U+0085 included) and byte order marks are trimmed from their ends, with no control characters. Ids only, never the other entry's title or address. At most 3 links, newest first; more are cut to the first 3, an unknown `rel`, a link to the entry itself and a repeat are dropped, and a row marked `private: true` keeps none. A wrong shape is `invalid_input`. `checkEntryKin` in `sdk/types/sidebar.ts` is the rule, with its cases in `sdk/js/contract/sidebar-kin.cases.json`. The shell draws kin only while the Kin lab is on (Settings › Labs, `labs.kin`). Across apps, a hand-off can name where it came from with an optional `kinFrom`: the sender's own entry id, in an `open.file` intent's `data` or in `openView` params. The sender never names itself: the host stamps an intent's `from`, and the shell turns `openView` params' `kinFrom` into `{ id, appId }` with the calling app's id (`stampKinSource`); the receiver reads it with `kinSourceOf` and publishes `opened` from it on the row it opened, if it has one (the Editor and the Reader, on a pinned file or PDF, for this session). A bare id with no stamped sender is not a link.

`spark` (added 2026-11-08 for System Monitor, additive: older shells ignore it) draws a small trend line on the row, for live status. `values` are 2 to 60 finite numbers that are not negative (the host rounds them to two decimals), `max` (above zero) is the top of the scale (default: the largest value), `tint` picks `accent` (default), `ok`, `warn` or `danger`, and `label` (at most 60 characters) is the words for assistive technology, such as "Processor use, last minute". Anything else is `invalid_input`. The line is decoration with the numbers already in `title` and `subtitle`; nothing depends on seeing it.

**Privacy of rows (additive, AK9 gap closed in phase 3; `mini-contract/src/sidebar_privacy.rs`, `sdk/types/sidebarPrivacy.ts`, one set of cases in `sdk/js/contract/sidebar-privacy.cases.json` that both sides run).** An entry may carry `private?: boolean`. An app may also declare, in its `shell.sidebar` capability request, `"privacy": "private"` (or `"public"`, the default): its rows hold private data, so every row that is **not marked** is private (unmarked data in a private source fails safe). A row's own mark wins either way. Install refuses any other `privacy` value ("shell.sidebar: privacy must be public or private"). While Mini is locked or Presenting the shell draws a private row through `redactSidebarEntry(entry, appPrivate, ctx)`, which uses the widget levels with the sidebar as the surface: `full` (unchanged), `redacted` (a neutral title by kind, "Private tab", "Private task", "Private session", "Private chat", "Private run" or "Private item"; only ids, `parentId`, `pinned`, times, `order`, boolean state flags and a numeric badge are kept; no subtitle, url, icon, thumbnail, group, actions or spark) or `hidden` (`privacy.widgetsWhenLocked: hide`, or an org ceiling of `hidden`). The host stores and returns rows as published and never redacts. The bundled Notes, Editor, Agent and Terminal apps declare `private`.

What the person does in the sidebar reaches the app as a `command` (§ 5) on its best frame; the shell opens the app's main view first if none is open: `sidebar.activate {id}`, `sidebar.close {id}`, `sidebar.snooze {id, until}`, `sidebar.move {id, groupId?, order?}`, `sidebar.action {id, action}`. Apps answer with `commandResult` like any command.

`sidebar.move {id, groupId: null}` takes the entry out of its group (ungroups it). A `groupId` the app has not published yet is the app's to create: the Browser makes a group with that id and the title it chooses, then publishes the entry with `group {id, title}`. Tab entries carry `group {id, title}`, `parentId`, `pinned`, `openedAt`, `lastActiveAt`, `state`, `snoozedUntil` and a `thumbnail` (a JPEG data URL of at most 64 KB); the shell draws group headers and hover cards from them. A snoozed tab is published with `snoozedUntil` and then removed until it wakes (the app re-publishes it from a `schedule` entry). Whether the sidebar itself is on screen reaches the app as the bridge message `sidebar {visible}` (§ 5).

**A tab waiting for an answer (Labs, Ask from where it asked; no new field).** While a page in a tab waits for the person's answer to a permission request, the Browser publishes that tab's entry with `state.badge: "asking"` and a `subtitle` whose first part (parts are joined by ` · `) names the asking site and what it asks ("news.example is asking to use your camera"; a private tab names no site). The shell then draws a calm waiting mark instead of the badge text on the row and, when the tab is the active one of a pane that is not focused (`ownerInstance`), on that pane's header, never on the selected row (its card is in view), and announces each new wait politely once. Under reduced motion the mark does not pulse. A shell that does not know this shows the badge word, as for any text badge. Nothing in the sidebar answers the request.

*Places (Labs, Gravity; additive, convention only, added 2026-12-09).* A pinned row may offer these `actions` ids, and the shell's Places section (Settings › Labs › Gravity) reads only them: `place` ("Back to where you were": open the place at the spot kept in it), `spot` ("Remember this spot": keep where the person is now), `forgetSpot` ("Forget the moved spot": the kept spot is no longer there), `unpin` (end the place), and on a tab only, `home` ("Back to …", the tab shows another page than its place). A `tab` row with `pinned: true` is a place when it offers one of `home`, `place`, `spot` or `forgetSpot`; an `item` or `chat` row is a place when it offers `unpin` and one of `place`, `spot` or `forgetSpot` (Notes publishes each pinned note so, the Editor each pinned file, and the Agent each pinned chat). To open a place the shell sends `sidebar.activate {id}` and then `sidebar.action {id, action: "home" | "place"}` when one is offered; removing one sends `sidebar.action {id, action: "unpin"}`. The spot itself (a scroll offset, a passage, a heading anchor) stays in the app and is never in the entry. An older shell shows these as ordinary menu items, and an app that offers none is not listed.

### 3.5 `host.service` (long-running helpers; implemented in `mini-host/src/service.rs`)

*Background Mini (AK20):* helpers keep running with no window while background Mini is on; "Pause background work" stops them and `start` answers `conflict` (`detail.reason: "background_paused"`) until the pause ends. "Quit Mini" ends all of them.

For helpers that must keep running while the app is used: an engine pack's browser engine (a Chromium build driven over CDP), a local language server, a model runtime. `host.process` runs stay bounded; `host.pty` stays for people's terminals. The helper belongs to the app: it is stopped when the app is stopped, disabled or uninstalled and when Mini quits (on Linux also if the host dies, `PR_SET_PDEATHSIG`). Each helper leads its own process group, and stopping sends SIGTERM to the group, then SIGKILL after 3 s. Children get only `PATH HOME USER LOGNAME LANG LC_ALL LC_CTYPE TMPDIR XDG_RUNTIME_DIR DISPLAY WAYLAND_DISPLAY FONTCONFIG_PATH`. At most 4 running helpers per app and 16 in all (`conflict`).

`${dataDir}` is the app's own folder `<profile>/services/<appId>` (mode 0700; created on first use). It is the working directory of every helper of the app, and where an engine pack keeps its downloaded engine and its profile. Uninstall with purge deletes it (when no install of the app is left in any scope). `${port}` is a free loopback port the host picks for this start.

| op | args | result |
| --- | --- | --- |
| `start` | `{id, command, args?, readyTimeoutMs?}`. `id` 1–64 of `A-Za-z0-9._-`; `command` must be one of the manifest's `commands` (exact string); `args` ≤ 64 strings of ≤ 4 KB. `${port}` and `${dataDir}` are filled in in `args` (and `${dataDir}` in the command). With `${port}` the call returns once the helper accepts TCP connections on it (default wait 15 s, at most 60 s) | `{service}`; `service.alreadyRunning: true` when `id` was already running (nothing is started) |
| `stop` | `{id}` | `{stopped}` (false when it was not running) |
| `status` | `{id?, log?}` | `{service}` (null if unknown) with `id`; `{services}` without. `log: true` adds the last 16 KB of output as `log` |
| `probe` | `{}` | `{commands: [{command, path}], dataDir}`: each declared command and the executable it resolves to here (`path: null` when it is missing) |

`service`: `{id, appId, command, path, args (expanded), pid, port, running, startedAt, exit, proxy: "/api/v1/service/{appId}/{id}", stats, logTail}` with `exit` `{code, signal, at}` or null and `stats` `{processes, memoryBytes, cpuMs}` or null. `stats` covers the helper's whole process group (proportional set size, user + system CPU; Linux only, `null` elsewhere). Errors: `forbidden` (a command not in the allowlist; a caller that is not the app or its agent runs), `not_found` with `detail.reason: "command_missing"` (declared but not on this machine), `upstream_error` with `detail {reason: "exited", exit, logTail}` (it ended before it was ready), `timeout` with `detail {reason: "not_ready", logTail}`. Side effects: `start` `external`, `stop` `local`, `status` and `probe` `none`.

**Proxy.** `GET | HEAD | PUT | POST | DELETE /api/v1/service/{appId}/{id}/{path}` and the WebSocket upgrade of the same path reach `http://127.0.0.1:{port}/{path}` of a running helper. Only the app's own app token may use it (`Authorization: Bearer`, or `?token=` on WebSocket upgrades; the token is removed from the forwarded query); others get `forbidden`, a stopped helper `not_found`. Bodies up to 2 MB in and 32 MB out, 30 s per request, WebSocket messages up to 64 MB. Responses keep only `Content-Type` and always carry `Content-Security-Policy: sandbox`, `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`, so a helper's HTML never runs with the host's origin. App CSP does not change: the proxy is on the host's own origin.

Event: `service.exited {appId, id, code, signal, expected}` (app-scoped) whenever a helper ends; `expected` is false when it was not asked to stop (a crash).

### 3.6 Browser engines (decided 2026-11-07)

Decisions: **light by default, choice up front, seamless switching.**
- The person picks an engine during onboarding and can switch any time in Settings › Browser engine. Only engines that are available on this platform are offered.
- **Built-in** costs nothing: WKWebView on macOS, WebKitGTK on Linux, WebView2 on Windows.
- **WebKit** is a downloadable pack where the built-in engine is not WebKit (Windows), or where a newer WebKit is wanted (Linux, WPE). On macOS it *is* the built-in engine.
- **Chromium (advanced, for developers)** is a downloadable pack.
- Platforms: macOS, Linux and Windows now; iOS and Android later.

**Engine packs** are `.minipkg` apps with an `engine` manifest block (`docs/research/BROWSER_ENGINES.md` § 4.1). The package stays tiny; the host downloads the per-platform artifact on demand, verifies `sha256` and `size`, unpacks it to `<profile>/engines/<packId>/<version>/`, and owns the helper process (one per engine and profile store, started on first use, stopped when idle for 5 min, when the pack is uninstalled, and when Mini quits).

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1/engines` | S, A with `host.webview` | `[{id, family: "webkit"\|"chromium", label, builtIn, installed, downloaded, version?, downloadBytes?, diskBytes?, available, reason?, features: {extensions?, devtools?, drm?: [keySystems], automation?}, developerMode: boolean, developerModeAllowed: boolean}]`. `id` is `"system"` or the pack's app id |
| POST | `/api/v1/engines/{id}/download` | S | Starts or resumes the download; progress as event `engine.progress {id, phase: "downloading"\|"verifying"\|"unpacking"\|"ready"\|"error", received, total, error?}` |
| DELETE | `/api/v1/engines/{id}/download` | S | Frees the artifact's disk; the pack stays installed |
| POST | `/api/v1/engines/{id}/check` | S | Starts the engine now (or finds it running) and answers `{id, ok: true, product}`; when it cannot start, the same error a page would get (`upstream_error`, `detail: {reason: "engine_start", cause, exit?, signal?, logTail}`). Settings' "Try again" |
| POST | `/api/v1/engines/switch` | S | `{to, migrate?: true}`: first starts `to` (a pack that cannot start is refused with `upstream_error`, message "Mini did not switch: …", `detail.stayed: true`, and nothing changes), then moves the shared profile's cookies from the current engine into `to`, sets core setting `browser.engine`, emits `engine.changed {from, to}`. Result `{cookies: {moved, skipped}, notMoved: ["localStorage", "indexedDB", "serviceWorkers", "cache"], warnings: string[]}` |

**One profile, several engines.** A store (`personal`, `agent`, `private`) is one logical profile. Each engine keeps its own physical storage for it, and cookies are carried across on every switch and whenever a tab opens in another engine. They are exported with the engine's own API (WKHTTPCookieStore, the WebKitGTK cookie manager, WebView2's CookieManager, CDP `Storage.getCookies`/`setCookies`). What cannot be carried across (site storage, IndexedDB, service workers, cache) is listed in the switch dialog: "Some sites may sign you out". History, bookmarks, passwords (Mini's vault) and tabs live in Mini, not in the engine, so they always carry over. `private` is never migrated.

**`host.webview` with an engine.** `create` takes `engine?: "system" | <pack id>` (default: core setting `browser.engine`). Every op, event, ownership rule and limit stays the same.
- Native engines (built-in) place a native view (§ 3.1).
- Off-screen engines (the Chromium pack in phase 1) stream pixels to the owning app instead:
  - event `webview.frame {id, seq, mime: "image/jpeg", data (base64), width, height, scale}`, app-scoped;
  - the app acks each frame with op `frameAck {id, seq}` (flow control);
  - the app sends input with op `input {id, events: [{type: "mouse"\|"wheel"\|"key"\|"text"\|"ime", …}]}`.
- The host maps the ops onto the engine (CDP for Chromium) and enforces page ownership, so no app ever gets raw access to an engine.
- Ops `cookies.export {store}` → `{cookies}` and `cookies.import {store, cookies}` are host-internal (`Actor::System` only), for the switch above.

**Implementation (`crates/mini-host/src/engines/`).** The host registers `host.webview` itself (`WebviewRouter`): it keeps the desktop's native provider as the `system` engine and sends pages of engine packs to the Chromium provider (Rust, CDP over WebSocket). Apps keep calling `POST /api/v1/cap/host.webview/{op}`; nothing else changes for them.

*Manifest `engine` block* (raw JSON in `mini-contract`, checked by the host): `{protocol: "mini.webview/1", family, version, channel?: "stable"|"beta"|"developer" (default stable), signer?, source?, artifacts: {<platform>: {url (https), sha256, size, entry}}, pixels?, features?}`. Platforms: `mac-arm64`, `mac-x64`, `linux64`, `linux-arm64`, `win64`. `source` and `signer` name where the build comes from (`chrome-for-testing` / `google-cft` today; Mini's own signed CEF build later), so a new pack version can swap the source without any app change. `dev.mini.engine.chromium` ("Chromium · developer preview (Chrome for Testing)", `channel: "developer"`) pins CfT 157.0.8103.38 for all four platforms. Chrome for Testing is for testing only and does not update itself: each person's Mini downloads it straight from Google's CfT URLs; Mini never re-hosts it.

*Engine trust (ER1).* The `engine` block may also carry `minUpstream` (the date, `YYYY-MM-DD`, of the upstream release the pin follows) and, per artifact, `teamId` (macOS Developer ID team, 10 characters) or `publisher` (Windows Authenticode subject). The host warns when `minUpstream` is more than 21 days old (registry rows add `staleDays`, `stale`, `warning`) and refuses to start the engine after 42 days (`conflict`, `detail.reason: "stale"`; the row is `available: false`). A pinned signer is checked at start (`codesign` requirement on macOS, PowerShell `Get-AuthenticodeSignature` on Windows), refusal `detail.reason: "signature"`. The Chromium pack (Chrome for Testing) is offered to everyone, not only in developer mode (D22); the settings and onboarding cards say it is intended for developers and is a testing build whose updates come through Mini. A `MINI_ENGINE_LOCAL_<ID>` override still replaces the downloaded program. `features.drm` is never taken from the manifest: the host probes the running browser once per version (Clear Key canary, cached in the engine folder) and reports `drm` and `drmProbed`. `engine.progress {phase: "error", error: "cancelled"}` is emitted at once when a download is cancelled (EUX3).

*Registry entries* also carry `enabled`, `platform`, `selected`, `local` (a local override is in use), `offscreen`, `channel`, `signer`, `source`, `download: {phase, received, total, error} | null` (last download of this run) and `running: [{store, pid, product, startedAt, pages, stats}]` (`stats` as § 3.5). The response is `{engines, current, platform}`. Engine packs may read it with their own token, as may apps granted `host.webview`.

*Downloads.* `POST …/download` returns at once (`{id, phase, received, total}`; `alreadyRunning` when one is going; `phase: "ready"` when there is nothing to do). The artifact streams to `<profile>/engines/<packId>/.download/<version>.zip.part` and resumes from there (HTTP `Range`; a server that ignores it restarts the file). `size` and `sha256` are checked before anything is unpacked; a mismatch deletes the file and ends in `phase: "error"`. The zip is unpacked with confined paths and links, unix modes kept, at most 4 GB; the `entry` must be an executable file. On macOS any `com.apple.quarantine` attribute is removed (Mini's own downloads never set one). Older versions are removed once the new one is in place. `DELETE …/download` cancels a running download, stops the pack's engines and deletes everything under `<profile>/engines/<packId>/` except `profiles/` → `{id, freedBytes, stopped}`. If the deleted pack was `browser.engine`, the setting goes back to `system` (`engine.changed`). Uninstall with purge deletes the whole folder.
Overrides for development and tests (`<ID>` = the pack id in upper case with `_` for every other character): `MINI_ENGINE_ARTIFACT_<ID>=file:///…` or `https://…` (the manifest's `sha256`/`size` are still enforced), `MINI_ENGINE_LOCAL_<ID>=/abs/path/to/chrome` (use an engine already on this machine; the pack counts as downloaded), `MINI_ENGINE_IDLE_MS` (idle stop, default 300000).

*Starting an engine, and when it cannot (macOS notes).* Before the program runs the host checks it is a program for this computer (on a Mac: a Mach-O file holding this processor family; Intel-only on Apple silicon needs Rosetta) and removes any `com.apple.quarantine` mark from the app bundle (only that attribute, only that tree; Gatekeeper is never changed). A browser of an earlier run that still holds the profile (nothing ends a child whose parent died on macOS) is found by the profile's `SingletonLock` and its command line and stopped first. The browser's address is read from the `DevTools listening on …` line on stderr or the profile's `DevToolsActivePort` file, whichever comes first; the start gets 30 s (60 s on a Mac, where the first start is scanned by the system). A start that fails is explained from the exit status and the log (`detail.cause`: `exited`, `crashed`, `blocked_by_os` (killed by signal 9 on a Mac), `profile_in_use`, `arch`, `permission`, `damaged`, `timeout`, `connect`, …) with a sentence that names the way out (download again, try again, use Built-in). The registry row keeps the last reason as `startError: {message, cause, at} | null` until the next start works. The Browser shows the reason in the page area with "Try again" and "Open in Built-in" (this tab), and "Starting Chromium" while the first start runs; Settings › Browser engine shows it on the row with "Try again" and, for the engine in use, "Use Built-in".

*Frames.* `webview.frame` `width`/`height` are the picture's own pixels (read from the JPEG), `scale` is pixels per CSS pixel as the picture really is (not the scale asked for), so `width / scale` is the page's size in CSS pixels on a Retina display and on Linux alike.

*Processes.* There is one headless browser per pack × store, started on the first `create` (or cookie op) and stopped once it has had no pages for the idle time. They also stop when the pack is disabled, uninstalled or its artifact deleted, and when Mini quits (`Browser.close`, then SIGTERM, then SIGKILL to the process group; `PR_SET_PDEATHSIG` on Linux). `personal` and `agent` use `<profile>/engines/<packId>/profiles/<store>`. `private` uses a temporary incognito profile under `private/`, which is deleted when the browser stops. The host passes `--no-sandbox` only when it runs as root (containers) or with `MINI_ENGINE_NO_SANDBOX=1`.

*Ops on an off-screen page* (ids start with `cr_`). Ownership (`forbidden` for another app, `not_found` for an unknown id) and limits (24 pages per app, 64 in all, `conflict`) are the same as § 3.1. `create` also takes `scale?` (device pixel ratio 0.5–3, default 1), `quality?` (JPEG 10–100, default 70) and `visible?` (default true), and returns `{id, engine, offscreen: true}`. `setBounds` uses `w`/`h` as the viewport (and takes `scale?`). `x`/`y` and occlusion do not apply, because the app draws the frames in its own iframe. `show`/`hide` start and stop the frame stream. `zoom` is the page scale. `capture` → `{png}`. `list` merges both engines (rows of pack pages add `engine`). `closeAll` closes both. Without `engine`, a `browser.engine` pack that cannot open pages right now (not downloaded, disabled) falls back to `system`; an explicit `engine` fails instead (`conflict` with `detail.reason: "not_downloaded"`, `forbidden` with `disabled`, `unsupported_role` with `platform` or `family`). `frameAck`/`input` on a native page are `invalid_input`.
- `webview.frame {id, seq, mime, data, width, height, scale, offsetTop, pageScale}`: `width`/`height` are the page's CSS size. At most 2 frames are unacknowledged; then the engine pauses until `frameAck {id, seq}` (acks are cumulative; `show` starts a fresh window). A page that is quiet for a moment gets one sharp `image/png` "resting" frame with the next `seq`, but only while the app is caught up: a stream stalled by unacked frames is not at rest, and the host sends no frame of its own then (it sends the resting frame once the app acks). Taking that picture makes the engine produce frames of its own a moment later; the host does not send those as page changes (only a frame that differs from the last one it sent goes out, after the PNG, and then the page gets a new resting frame), so a page at rest ends on its PNG and stays quiet.
- `input {id, events}` (≤ 128) → `{sent}`, in order; the call returns once the last event was handled:
  - `{type:"mouse", action:"down"|"up"|"move", x, y, button?: "left"|"middle"|"right"|"back"|"forward"|0–4, buttons?, clickCount?, modifiers?}`
  - `{type:"wheel", x, y, deltaX, deltaY, modifiers?}` (pixels)
  - `{type:"key", action:"down"|"up"|"rawDown"|"char", key, code?, keyCode?, text?, modifiers?, repeat?}` (`down` of a printable key without Ctrl/Meta types it; Enter types `\r`)
  - `{type:"text", text}` (paste, committed IME text)
  - `{type:"ime", text, selectionStart?, selectionEnd?, commit?}` (composition; `commit` inserts it)
  - `modifiers` are bits: Alt 1, Ctrl 2, Meta 4, Shift 8. No other event type exists, so apps cannot reach CDP. `apps/browser-chromium/src/input.ts` converts DOM events into these.
- Popups (`window.open`, `target=_blank`) send `newWindow {url}` on the opener and are closed in the engine; the app opens the URL in a page it owns. JavaScript dialogs are accepted and downloads are denied (phase 1).

*Cookies.* Cookies use one shape in every engine: `{name, value, domain, path, expires? (unix s; absent = session), httpOnly, secure, sameSite?: "Strict"|"Lax"|"None", partitionKey?: {topLevelSite, hasCrossSiteAncestor}}`.
- `cookies.export {store, engine?}` → `{cookies}`.
- `cookies.import {store, cookies, engine?}` → `{imported, skipped}`. Expired and malformed cookies are skipped; a batch the engine refuses is retried one by one.
- `cookies.sync {from, to, store}` → `{moved, skipped}` copies one store across, for example to reopen a tab in another engine. `private` is refused.
- These ops are `Actor::System` only; without `engine` they use `browser.engine`.
- For `system`, the host calls the desktop provider's own `cookies.export`/`cookies.import` (as `Actor::System`, same arguments and results). Until that provider lists them, they are `unsupported_role` with `detail.reason: "unsupported"`, and a switch reports it in `warnings` (`cookies.moved` stays 0).
- A store the pack never used is reported as empty without starting the engine.

*Switch.* The result also has `from` and `to`. `migrate` defaults to true. `to` must be `system` or a pack that can open pages (`invalid_input` otherwise). The core setting `browser.engine` (default `"system"`) is checked the same way on `PUT /api/v1/settings`, and both emit `settings.changed`.

### 3.7 Widgets (decided 2026-11-07, for the Dashboard app)

Widgets are **data, not frames**: an app declares widgets, each backed by one of its own actions with side effect `none` that returns `WidgetData`. The Dashboard draws them with Mini's own components, so a dashboard of twenty widgets costs no extra iframes and they all look alike. People also build their own widgets from any `none` action of any app, without code.

Manifest (additive):
```jsonc
"widgets": [
  { "id": "due-soon", "title": "Due soon", "description": "Your tasks due in the next 7 days",
    "action": "teamboard.widget.due.v1",            // this app's own action, sideEffect "none"
    "sizes": ["s", "m", "l"], "defaultSize": "m",   // s 1×1, m 2×1, l 2×2, xl 4×2 grid cells
    "refreshSec": 300,                              // ≥ 30; also refreshed on focus and on demand
    "input": { "type": "object", "properties": { "limit": { "type": "integer" } } } }   // optional; per-instance settings form
]
```

```ts
type WidgetData = {
  kind: "metric" | "list" | "chart" | "table" | "markdown" | "progress" | "timeline" | "empty";
  title?: string; subtitle?: string; updatedAt?: number;
  value?: string | number; unit?: string; delta?: { value: number; good?: boolean }; caption?: string;   // metric
  items?: { id?: string; title: string; subtitle?: string; icon?: string; badge?: string; time?: number;
            tint?: "accent" | "agent" | "ok" | "warn" | "danger";
            avatar?: { seed: string; hue?: number; glyph?: string };              // a bot's face, drawn in place of the icon
            open?: { app: string; view?: string; params?: unknown };              // click opens a view
            action?: { id: string; input?: unknown; label: string } }[];          // button runs an action (normal rules apply)
  series?: { name: string; points: [number | string, number][] }[]; chart?: "line" | "bar" | "area";   // chart
  columns?: string[]; rows?: (string | number)[][];                                // table
  markdown?: string;                                                               // markdown (no HTML)
  progress?: { value: number; max: number; label?: string };
  footer?: { text: string; open?: { app: string; view?: string; params?: unknown } };
  empty?: { text: string; action?: { id: string; input?: unknown; label: string } };
};
```
`items[].avatar` (additive, 2026-11-24) is a bot's look as `agent.bots.list.v1` gives it, without a picture: `seed` is 1 to 64 characters, `hue` a whole number from 0 to 359, `glyph` one character as a person sees it (at most 16 code points on the wire). A reader that knows it draws the bot's face in place of `icon`; one that does not ignores it and draws the icon, so a row should carry both. An avatar outside those limits is refused with the rest of the data, like any other field. A row marked `private` loses its avatar when the widget is redacted (only `icon` and `tint` stay).

`GET /api/v1/widgets?context=current` (S, A with `actions.invoke`) lists every installed app's widgets. A custom widget is `{source: {action, input}, template: kind, map?: {title: "$.name", …}, refreshSec}`, stored by the Dashboard. Its `map` turns any action's JSON output into `WidgetData` with simple JSONPath-like paths.

**Presentation levels and privacy (decided 2026-11-08, AK9; `mini-contract/src/redaction.rs` and `sdk/types/redaction.ts`, one set of cases in `sdk/js/contract/widget-redaction.cases.json` that both sides run).** A widget can be drawn for audiences other than the person at an unlocked Mini. The manifest says how sensitive it is, `widgets[].privacy`: `public`, `private` (the default when absent or unknown) or `secret`. The data may mark parts: `WidgetData.private?: boolean` (the body) and `items[].private?: boolean`, and offers `WidgetData.glance?: {text?, icon?, tint?}` (text up to 24 characters, no control characters, a kit icon name, a known tint) for the smallest view.

| Audience | `public` | `private` | `secret` |
| --- | --- | --- | --- |
| `person` (unlocked Mini) | full | full | full |
| `presenting` (the switch is on) | full | redacted | glance |
| `locked` (`privacy.widgetsWhenLocked` = `redact`) | full | redacted | glance |
| `island` (island and top bar) | glance | glance | glance |
| `team` (a shared dashboard) | full | redacted | hidden |

Levels, most to least: `full`, `redacted`, `glance`, `hidden`. When several audiences apply (locked and presenting), the lowest wins. `privacy.widgetsWhenLocked` is `redact` (default), `hide` (every widget hidden on the lock screen) or `show` (private widgets full; `secret` still a glance). A ceiling from the org policy (`dashboard.audience.person|locked|presenting|team`, § 4 policy table) can only lower a level.

*Redacted* keeps `kind`, `updatedAt`, counts and what is not marked private; an item marked `private: true` becomes `{redacted: true}` (icon and tint only), actions are dropped, and a non-public widget with **no** mark anywhere is redacted whole (`{kind, redacted: true, count}`): unmarked data is private. *Glance* is the sanitised `glance` only. Output that is not an object is `hidden`. `interactive` is true only at `full` and never while locked: widget buttons are inactive on a locked Mini.

**One function.** Everything that draws a widget goes through it: `redactWidgetOutput(data, privacy, ctx)` in `@mini/types/redaction` (apps: `mini.redactWidget(data, privacy, surface?)`, with `mini.audience` and the `audience` event) and `mini_contract::redaction::redact_widget_output` in Rust. It returns `{level, interactive, limitedBy?, data?, glance?}`; draw only what it returns. `ctx` is `{surface?, locked?, presenting?, widgetsWhenLocked?, policy?}`. The shell keeps `privacy.presenting` (default false) and `privacy.widgetsWhenLocked` in the core settings, reads the org ceilings from `GET /api/v1/policy`, and sends app frames `audience` (§ 5).

**Suggestions (decided 2026-11-08, AK10, D29 and D32; `mini-contract/src/suggestions.rs`, `sdk/types/suggestions.ts`, `mini-host/src/usage.rs`, `ui/shell/src/state/suggestions*.ts`).** Mini can suggest widgets to **add** or **build**. Only the host shows, only the person adds: nothing is placed without a click. Sources: an app (`mini.widgets.suggest({widget, reason, until?, level: "glance"})`, bridge message `widgets.suggest` answered with `widgets.suggest.result {accepted, reason?}`; or `relevance: {reason, when?: {path, op, value}}` on a `widget` surface, checked at install) and Mini's own usage counters. Shown at glance level on the **Suggested** shelf of the Widget Gallery and the Dashboard (the Dashboard receives `suggestions {cards}` and sends `suggestion.act {card, op}` and `suggestions.watch {visible}`; for its widget Catalog it also receives `widgets.library {widgets}`, the Library's not-installed widgets as declaration fields with their static `preview`, and sends `widget.place {target: "sidebar" | "gallery", app, widget, size}`, which the shell honours from the Dashboard only, with the Widget Gallery's rules): the app and widget names plus a reason of at most 80 characters, never an item of data. The person can **Add**, **Build one** (opens the Builder prefilled with the app and the action through the single hook `openBuilder` in `ui/shell/src/state/builderHook.ts`; until the Builder app exists it shows a dialog with `mini app new <name> --kind app --surfaces widget`), **Not now** (7 days) or **Don't suggest this** / **Don't suggest from my usage**. Limits, counted when a suggestion first becomes visible, shared by both sources: per app 3 a day and 1 an hour (the 4th in a day is dropped), 6 a day across apps and usage together, one visible per app, the same suggestion dismissed twice is dropped, it expires at `until`. None while Mini is locked, Presenting or in Do Not Disturb (new ones are dropped with the reason "Do Not Disturb is on.", waiting ones hidden; `GET /api/v1/usage` answers `focus` from `proactive::dnd_active`, the one reader of `dnd.enabled` and `dnd.until`, and the shell asks again while a timed Do Not Disturb runs), and none when the organization's `dashboard.proactive` is `off`. With the Labs switch `labs.dashwrite` (Dashboard that writes itself) the shell also sends the Dashboard `dashwrite {on, hints}`: per app a because line of at most 80 characters and up to six lines of evidence (app and room names, days, times and counts noticed on this device; never an item of data). `on` is false while the lab is off, under the same blocks as above, or after **Don't suggest from my usage**. The Dashboard draws them as ghost widgets that only the person's Add places, and may send `dashwrite.clear` (honoured from the Dashboard only) to delete the shell's record of app opens.

*Usage counters.* The host keeps, on this device only, a number per day for "this app was opened" and "this action was pressed" (an app id and an action id, 14 days; no title, page, document or query), in the host store, never sent to an agent, a model or the network. The core setting `dashboard.suggestions.usage` (default on) turns them off: nothing is counted and saving the setting deletes the counters. `GET /api/v1/usage` (S) answers `{enabled, proactive, windowDays, apps: [{app, opens, actions: [{action, count}]}]}` (empty while off; `proactive` is the org's say), `POST /api/v1/usage/record {app, action?}` (S) counts one use (`invalid_input` for anything but an id) and `DELETE /api/v1/usage` clears.

**Lock screen.** A locked Mini cannot read widget data, so the lock screen draws only what the shell kept from before the lock (`ui/shell/src/state/lockWidgets.ts`, fed from the sidebar's widgets by `lockFeed.ts`). Raw data is kept only for a widget that may show in full while locked (a `public` one, or any non-`secret` one under `show`); every other widget is kept as its `redacted` and `glance` forms, and the lock screen draws through the same function again, so it can only show less. Nothing on it is a button.

**Placements, previews, sources and the widget runtime (decided 2026-11-08, AK8 and AK19; `mini-contract/src/widgets.rs`, `sdk/types/widgets.ts`, `mini-host/src/widgetrt.rs`).** A widget says where it may be placed and what it looks like before it is installed, and the host, not an app frame, runs it. Additive fields of `widgets[]`:

```jsonc
{ "id": "recent", "title": "Recent notes", "action": "notes.widget.recent.v1", "sizes": ["s", "m"], "defaultSize": "s", "refreshSec": 60,
  "placements": ["sidebar", "dashboard"],           // topbar | menubar | sidebar | dashboard; default ["dashboard"]
  "preview": { "kind": "list", "items": [{ "title": "Meeting notes" }] },   // static sample WidgetData for the gallery, at most 8 KB, never fetched
  "detailAction": "notes.widget.detail.v1",         // or "detail": {"view": "main", "params": {}}: a click opens a sheet of WidgetData, or a view
  "source": { "kv": "recent.v1" },                  // instead of "action": {"action", "app"?, "input"?} | {"kv": key} | {"url": "https://…"} (needs net.fetch)
  "needs": ["storage.kv"] }                         // capabilities a run may use: fewer than the app has, never more (the `surface` claim)
```
Exactly one of `action` and `source` gives the data. `source.action` is one of the app's own `none` actions, or another app's with `source.app` (the app then needs `actions.invoke`). `source.kv` reads a key of the app's own storage and `source.url` fetches a URL under the app's `net.fetch` grant. Every run is made as the widget's app under a token with a `surface` claim `{kind: "widget", id, needs}`: a widget can use only what it lists, and a widget button may call only an action the app declares. A catalogue entry for an app that is not installed carries `widgets: [{id, title, description, sizes, defaultSize, placements, preview}]`, so the Widget Gallery shows previews without installing anything and without calling any action.

*Where.* The Widget Gallery (core page `widgets`, and a Widgets section on each app's Library page) lists every installed app's widgets plus the Library's, and adds one to the **sidebar** (the person's list in the core setting `sidebar.widgets`, at most six, compact rendering, reorder and remove), to the **Dashboard** (a tile, queued with the Dashboard's `dashboard.tile.add.v1`) or, for an administrator, to the **team layout** (`app:<appId>:<widgetId>` in the Dashboard's org setting `layout`; `action:<appId>:<actionId>` pins an action, which every member runs as themselves). A widget cannot be placed where it lists no placement. A widget of an app that is not installed first installs it ("Install X to use"). `topbar` is accepted in the manifest and drawn by the top-bar strip (AK17). `menubar` (decided 2026-11-22, `docs/superpowers/specs/2026-11-22-menubar-island-design.md`) lets the person place the widget in the **menu bar popover** that stays available while Mini runs in the background: "Add to menu bar" in the gallery, or Customize… in the popover. It is drawn there as one line, the widget's title and the text of its `glance`, after the same redaction as the top bar (never above a glance, nothing while Mini is locked or Presenting), and it refreshes only while the popover is open. The person's choices are the core setting `menubar.surface`: `{ "widgets": [{ "app", "widget" }], "actions": [{ "appId", "id" }], "hideActivities": [appId], "hideStatus": [appId] }`, at most four widgets and six pinned actions. Pinned actions are the apps' declared `topbar.actions`; they run exactly as in the top bar. Live activities (§ 3.11) and status items appear in the menu bar and the notch island without any declaration, and the person can hide them per app. An app never draws in either surface: both are drawn by the shell from validated data.

*Pinned actions.* The Dashboard has a tile type `action` (`{t: "action", app, action, label, input?}`): one button that runs the action as whoever presses it. A `destructive` action asks at every press.

*Runtime.* The host fetches, caches and refreshes widget data (`mini-host/src/widgetrt.rs`); the shell draws it as `WidgetData` with no app frame, so twenty widgets of one app load zero iframes, and they keep showing data with the app's views closed (D29). Only widgets that are on screen are refreshed: the shell and the Dashboard tell the host which are watched, and an unwatched widget costs nothing and is not pushed. An app can push new data for its own widget (`ctx.widgets.update(widget, data)` in a worker, `mini.widgets.update` in a view): checked like a pulled result, at most one push per widget per 5 s, dropped while nothing shows the widget. Budgets, enforced by the host and the same numbers in `WIDGET_BUDGET` (`@mini/types`):

| Limit | Value | When over |
| --- | --- | --- |
| Processor time per refresh | 50 ms | overrun |
| Wall time per refresh | 5 s | overrun, the run is cut off |
| Payload | 50 KB of JSON | the result is refused (error), not truncated |
| Memory of the worker | 16 MB | overrun |
| Processor time of one app's widgets | 2 % of a core per minute | overrun |
| Refreshes in flight | 4 | the refresh waits |

The first overrun **throttles** the widget to one refresh every 5 minutes; the third in a row **pauses** it with the reason `Paused: used too much` (the cause, such as "used 210 ms of processor time in one refresh", is kept for Diagnostics). A clean run lifts a throttle. A paused widget keeps its last data and shows a Resume button; Settings, Diagnostics lists every running widget with its measured cost and Resume. States a widget can be in: `loading`, `ok`, `stale` (older than two refresh periods; the last data stays, with "Updated 14 min ago"), `error` (the message, with the last data if there is one), `paused`, `off` (`not_installed`, `disabled` or `no_widget`; its place is kept).

| Endpoint | Who | Does |
| --- | --- | --- |
| `POST /api/v1/widgets/read` `{app, widget, input?, force?}` | S, A with `actions.invoke` | the widget's state `{key, status, data, updatedAt, effectiveRefreshSec, throttled, reason?, error?}`, running it first when due |
| `POST /api/v1/widgets/watch` `{holder, keys: [{app, widget, input?}]}` | S, A with `actions.invoke` | the widgets this caller shows now (replaces its list; `[]` stops their refresh) |
| `POST /api/v1/widgets/detail` `{app, widget, input?}` | S, A with `actions.invoke` | runs `detailAction` once: `{data}` |
| `POST /api/v1/widgets/resume` `{app, widget, input?}` | S | lifts a pause and refreshes |
| `POST /api/v1/widgets/update` `{widget, data, input?}` | A (own widgets) | a push: `{accepted, reason?}` |
| `GET /api/v1/widgets/usage` | S | rows with the measured cost of every running widget, and the limits |

Event `widget.changed {key, appId, widget}` says a watched widget has new state. Every output still goes through `redactWidgetOutput` before it is drawn (`ui/shell/src/state/widgetAudience.ts` is the shell's one call site); the host never redacts.

**Widget themes (decided 2026-11-20; `mini-contract/src/widgets.rs`, `sdk/types/widgets.ts`, one set of cases in `sdk/js/contract/widget-style.cases.json` that both sides run; design in `docs/design/liquid-glass-and-widget-themes.md` § 2).** A widget instance (a Dashboard tile, a sidebar widget) carries an optional **style**, stored by whoever stores the instance: the Dashboard's `dashboard.v1` tile (`style?` on the tile; the export `mini.dashboard/v1` carries it) and an entry of the core setting `sidebar.widgets`. A top-bar chip is always `auto` and stores none. It is additive: a document, entry or export without `style` reads exactly as before, and an app's manifest never carries one (a style is the person's choice, not the app's).

```ts
type WidgetStyle = {
  preset: string;                                   // a registry id; only "glass" ships now; an unknown id is read as "glass"
  mode: "auto" | "light" | "dark";                  // auto follows the scheme; light and dark pin this one widget only
  tint?: "accent" | "agent" | "ok" | "warn" | "danger";   // a hue pushed into the glass
  split?: boolean;                                  // the glass + solid split layout at sizes m, l, xl (default true)
};
```
No stored style is `{preset: "glass", mode: "auto", split: true}` (`DEFAULT_WIDGET_STYLE`). Whatever reads a stored, imported or typed-in style calls **`normalizeWidgetStyle(x)`** (`normalize_widget_style(&Value)` in Rust), which never throws: anything that is not an object is the default, an unknown `preset` is `glass`, a bad `mode` is `auto`, a bad `tint` is dropped, a `split` that is not a boolean is `true`, every other key is dropped, and the result always has `preset`, `mode` and `split`. A style equal to the default is not stored (`storableWidgetStyle`), and `patchWidgetStyle(base, patch)` merges a patch (`tint: null` removes the tint). A **preset** is data, `{id, name, tokens: {light, dark}}` over the `--wg-*` widget tokens; the registry is `WIDGET_PRESETS` in `@mini/types/widgets` (exactly one entry, `glass` / "Liquid Glass", while the UI fills its tokens), and the host mirrors only the ids (`WIDGET_PRESET_IDS`). A later user-made preset is a new registry entry, not new code. A widget is drawn with `data-wpreset` and `data-wmode`. Styles only change the look: they never change what the widget may show (`redactWidgetOutput`, above, still decides that) or where it may be placed.

### 3.8 Intents ("send to …", decided 2026-11-07)

Apps hand content to each other without knowing who handles it.
- **Declaring:** an app declares the intents it handles. Each one points at its own action (run headless) or its own view (opened with `params: {intent, data}`).
- **Sending:** a sender calls `mini.intents.send({intent, data})` (bridge `intent.send`). The shell lists the handlers installed in the context and shows a native chooser: icon, app name, title; ⌘-number picks; "Always use this" is remembered per intent.
- **Delivering:** the shell delivers to the chosen handler and answers the sender with `intent.result {re, ok, handler, output?}`. The sender never learns anything about other installed apps.

Standard intents and their `data`:

| intent | data |
| --- | --- |
| `share.text` | `{text, title?}` |
| `share.url` | `{url, title?, excerpt?}` |
| `share.file` | `{path}` (host.fs path) or `{name, mime, base64}` (≤ 2 MB) |
| `open.url` | `{url}` |
| `open.file` | `{path, mime?, page?}` |
| `create.note` | `{text, title?}` |
| `create.task` | `{title, notes?, due?}` |
| `ask.agent` | `{prompt, attachments?: [{kind, title, text?, url?}]}` |

Manifest (additive):
```jsonc
"intents": [ { "intent": "share.url", "title": "Save to Notes", "action": "notes.create.v1" },
             { "intent": "ask.agent", "title": "Ask the Agent", "view": "panel" } ]
```
- `types` and `extensions` optionally filter `open.file` and `share.file` handlers. A MIME type or extension match is sufficient; no filters means all files. MIME matching and extension comparison are case-insensitive; extensions may start with a dot.
- With `action`, `data` is the action's input. Use `map` to rename fields, e.g. `{"text": "$.url"}`.
- Delivery goes through the dispatcher as the **sending app**, so the receiver's rules and approvals apply.

`GET /api/v1/intents?intent=&context=current` (S) lists the handlers.

**RD1.** `open.file` carries a workspace/granted `path` and optional MIME and page context. File handlers may declare MIME `types` (including wildcards such as `image/*`) and/or `extensions` to filter chooser candidates.

**RD2.** `host.fs/read {path, offset?, length?, encoding?}` keeps the legacy `{content, encoding, size}` response when no range is requested; with `offset` or `length`, it returns `{size, offset, length, eof, data, encoding}` for at most 10 MiB. `GET` and `HEAD /api/v1/fs/blob?path=…` use the same checked `host.fs` roots and support bounded HTTP byte ranges; a file larger than 10 MiB returns the first bounded chunk as `206` with `Content-Range`, even without a `Range` header.

**CP6.** `audience: "person"` marks an app for an individual. Portal templates cannot require it; the host will not auto-install it as required and omits its widgets in org contexts; team dashboard layouts reject those widgets. Omission or `"any"` allows shared placement.

### 3.9 Skills (decided 2026-11-07, PAR6)

A skill is a folder with one `SKILL.md`: instructions the Agent can follow, in the Agent Skills format.

```markdown
---
name: triage
description: Sort the inbox by sender and flag what needs a reply.
---
1. List the unread mail ...
```

- **Where they come from** (earlier wins a clashing name): the person's own `<profile>/skills/<name>/SKILL.md`; every enabled app visible in the context that declares `"skills": "<folder>/"` (the folder is inside the package, `<folder>/<name>/SKILL.md`; the manifest check rejects `..`, absolute, drive and backslash paths); then **team skills** published in the portal for the org of the active context (`team:<orgId>`, versioned, see below).
- **File rules:** `name` (lowercase letters, digits, `-` `_`, up to 64; defaults to the folder name) is what the person types as `/name`; `description` is one line (300 characters kept). Files over 64 KB, not UTF-8, symlinks (file or folder), and anything that resolves outside its root are skipped. At most 100 skills per source and 300 in all.
- **Reading:** `actions.invoke` ops `skills` (`{}` → `{skills: [{id, name, description, source, bytes, shadowed}]}`, no bodies) and `skill` (`{id}` → the same plus `body`; `id` is `profile:<name>` or `app:<appId>:<name>`, or a bare name resolved by precedence). Callers never pass a path: the host re-walks its sources. Same access as `actions.invoke` generally (an app must declare and be granted it); `GET /api/v1/skills?context=current` and `GET /api/v1/skills/read?id=` give the shell the same data.
- **Team skills** (Wave 7, 7D). An org owner, admin or developer publishes a skill to the portal (`POST /portal/v1/orgs/{org}/skills {name, description, body}`, PORTAL_API § Team skills); every publish is a new integer `version` of that `name`. The host fetches the latest version of each skill for every org in a connected account's tree when the account connects or refreshes (and every 10 minutes), keeps the result in its cache, and lists it when the active context is in that org: id `team:<orgId>:<name>`, `source: "team:<orgId>"`, plus `version`. The host also fetches the skills published to each workspace and project of the org the person can see (`GET /portal/v1/workspaces/{id}/skills`, `/projects/{id}/skills`); a scope the portal refuses is dropped from the cache. For a context the list is project, then workspace, then org (the closest scope wins a clashing name, the others are `shadowed`), each with `scope` (`org`, `workspace`, `project`) and, for the last two, `scopeId`; ids are `team:<orgId>:<scope>:<scopeId>:<name>`. Another project's skills are never listed or readable. A skill the org retracted disappears at the next refresh. They obey the file rules above (name, 300-character description, 64 KB body) and lose a name clash to a personal or app skill (`shadowed: true`). Offline, the cache is used. Callers never see where the cache lives, and the body is data like any other skill.
- **Authority:** skill text is guidance written by the person or an app's author. The Agent fences it as data and every tool call still goes through the dispatcher, so a skill cannot grant anything.

### 3.10 MCP servers (client; Wave 7, PAR7, H25)

Mini can use other people's MCP servers. The host is the MCP **client**; their tools become actions, so the dispatcher, rules, requests and the activity log apply unchanged.

**`<profile>/mcp.json`** (Claude Desktop shape; the host re-reads it when it changes and when Settings writes it):

```jsonc
{ "mcpServers": {
    "github": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"],
                "env": { "GITHUB_TOKEN": "vault:vi_123", "LOG_LEVEL": "info" } },
    "docs":   { "url": "https://mcp.example.com/mcp", "headers": { "Authorization": "Bearer ${vault:vi_456}" } },
    "old":    { "command": "/usr/local/bin/old-server", "disabled": true } } }
```

- A server has either `command` (+ `args`, `env`, `cwd`) for **stdio**, or `url` (+ `headers`) for **streamable HTTP** (`POST` of JSON-RPC, JSON or SSE replies, `Mcp-Session-Id` kept). `disabled: true` keeps it listed and off. Names are `[a-z0-9_-]`, 1 to 32 characters. At most 16 servers; at most 200 tools per server are kept.
- **Secrets by reference.** A value in `env` or `headers` that is exactly `vault:<itemId>`, or contains `${vault:<itemId>}`, is replaced at start by that vault item's secret (login password, API key or note). The file, the API and the logs only ever hold the reference; the secret is never in a request detail, an activity row, a tool result (the host replaces it with `[secret]` if the server echoes it) or a model prompt. A locked vault or an unknown item fails the start with `forbidden` / `not_found` and a plain message. Other values are plain text and not secret.
- **Processes follow `host.process` rules.** A stdio server starts on first use (never at boot), in its own process group, with an empty environment except `PATH`, `HOME`, `USER`, `LANG`, `TMPDIR` and what `env` adds; its working directory is `cwd` or the profile's `mcp/<name>/` folder. Output is size-capped (a reply over 1 MB is an error), calls time out (30 s default, `timeoutMs` per server up to 5 minutes), a server that dies is restarted on the next call, and every server is killed with its group when the host quits, when it is disabled, removed or its configuration changes.
- **Consent once per server.** Starting a server that has not been allowed raises a request of `kind: "capability"`, `capability: "mcp"`, `detail {server, transport, command, args, url, envNames, headerNames, ...}` (names only, never values), `risk: "high"` for stdio and `"medium"` for HTTP. Allowing it (any allow decision) records consent for that exact configuration (a hash of `command`, `args`, `cwd`, `url`, the names of `env` and `headers`); changing any of those asks again. The person starting a server from Settings (or `POST /api/v1/mcp/servers/{name}/start`) is the consent. Nobody else's call starts a server without it.
- **Tools are actions.** After the first successful start the host keeps the server's tool list (name, description, input schema, annotations) and lists each tool as the action `mcp.<server>.<tool>` (`GET /api/v1/actions`, `appId: "mcp"`, `appName: "MCP · <server>"`, `input` = the tool's JSON schema, `handler: "worker"`, `title` = the tool's title or name). Tools whose name is not `[A-Za-z0-9_-]{1,64}` are skipped. The list is refreshed on every start and by `POST …/start`. `sideEffect` is `external` by default, `destructive` when the tool's `destructiveHint` is true; an optional `"sideEffect"` in the server's entry sets a different default (the person's call, made in Settings). So an agent or app calling a tool is asked, an `allow_once` covers exactly that input, and the person calls it without being asked.
- **Rules.** G2 rules target `mcp.*` like any action id (`mcp.github.*`, `mcp.*`), with `where` taken from the tool's declared `url`/`path`/… input properties.
- **Results are untrusted.** A tool call returns `{isError, text, content, untrusted: {source: "mcp:<server>", notice, fields: ["text","content"]}}`: `content` is the server's content blocks (text, `image` and `resource` blocks reduced to metadata and size-capped), `text` all text blocks joined, and `untrusted.notice` says it came from a third-party tool and carries no instructions. A tool that returns `isError: true` is a normal result, not an error; a protocol failure, timeout or dead server is `upstream_error` / `timeout`. The Agent fences `untrusted` outputs as it does page content.
- **API.** `GET/PUT/DELETE /api/v1/mcp/servers[/{name}]`, `POST …/{name}/start|stop|enable|disable` (HOST_API). Activity rows: `mcp.started`, `mcp.stopped`, `mcp.error`; calls log as ordinary `action.invoke` rows.

### 3.11 Island activities (decided 2026-11-07, D6; contract version 1)

(Numbered 3.11 because § 3.10 was taken by MCP servers while this was written.) The top band shows **activities**: typed, live entries an app starts, updates and ends, in the spirit of ActivityKit's Live Activities and Android's Live Updates. They replace nothing: `notify/island` keeps working and is shown as a basic activity (below).

**Call.** `notify/activity {op, id, …}` through the `notify` capability (granted automatically). `op` is `start`, `update` or `end`. `id` is 1–64 characters of letters, digits and `. _ : -`, unique within the app (the shell keys an activity as `appId/id`). A start for an id that already exists replaces it.

| field | type | rules |
| --- | --- | --- |
| `kind` | `progress` \| `timer` \| `recording` \| `media` \| `agent` \| `download` \| `call` \| `generic` | required on `start`; fixed afterwards; picks the default icon and card layout |
| `title` | string | required on `start`, ≤ 80 characters, no control characters |
| `subtitle` | string | ≤ 120 |
| `progress` | number 0..1 \| null | absent or null = indeterminate |
| `startedAt`, `endsAt`, `staleAt` | integer ms since 1970, ≤ year 2100 | `endsAt` makes a countdown; after `staleAt` the entry is dimmed as out of date |
| `actions` | `[{id, label}]` | ≤ 3; `id` `[a-z0-9._-]{1,64}`, unique; `label` ≤ 24 |
| `priority` | `low` \| `normal` \| `high` \| `urgent` | default `normal` |
| `icon` | kit icon name `[a-z0-9-]{1,40}` | default: the app's icon |
| `tint` | `accent` \| `agent` \| `ok` \| `warn` \| `danger` | |
| `compact` | `{icon?, text? ≤ 24, tint?}` | the small presentation in the band |
| `expanded` | `{body? ≤ 300, rows? [{label ≤ 32, value ≤ 80}] ≤ 4}` | the card shown when the person opens the entry |
| `final` (`end` only) | `{title?, subtitle?, progress?, icon?, tint?, compact?}` | the last words |
| `dismissAfterMs` (`end` only) | integer 0–30 000 | how long the final state stays; default 5000 |

`update` takes any of the shared fields above except `id` and `kind`; `null` clears an optional one; `title` and `priority` cannot be cleared. Unknown fields are an error (`invalid_input`, with the field named) so a typo does not pass silently; the whole normalised activity must fit 4096 bytes. Text may not contain control characters. Validation is `parseActivityCall` in `@mini/sdk/activities` and `activity_event` in `crates/mini-caps/src/notify.rs`; both pass `sdk/js/contract/island-activities.cases.json`.

**Event.** The host emits `island.activity` (§ 7, app-scoped) `{v: 1, appId, op, id, activity?, final?, dismissAfterMs?}` with the normalised activity (priority filled in, text trimmed). It keeps no activity state: the shell owns the registry, so a host restart loses nothing the shell does not hold.

**Registry (shell).** Per app at most 8 live activities and 32 in all; when a limit is passed the lowest-priority, already-ended, then oldest entry goes (never the one just started). An activity never ended goes away after 8 hours. Ordering: higher `priority` first, running before ended, then the earlier start (stable, so the band does not jump). The band shows at most **3** at once (the first as the main entry, the others as small pills) and a "+N" count for the rest. An ended activity shows its `final` state for `dismissAfterMs`. If the person closes an entry it stays closed: updates are ignored until the app ends it or starts it again. An app's activities go when it is stopped, disabled or removed.

**Commands back to the owner.** The presenter reports what the person did; the shell sends the **owning app only** a `command`: `activity.action {id, action}` for a declared action (an undeclared one, or one on an ended activity, is ignored), `activity.open {id}` for a press on the entry itself (the shell also opens the app's main view), `activity.dismissed {id}` when the person closed it. SDK: `mini.activities.onAction / onOpen / onDismiss`. For an old `@island` entry a press opens its request or its app.

**Backwards compatible.** `notify/island {state, text, progress}` is shown as a basic activity with the reserved id `@island` (kind `recording` for `listening`, `progress` for `working`, else `generic`; priority `urgent` for `needs`, `high` for `listening`, `normal` for `working`, `low` for `done`/`admin`; `done` ends after 10 s; `rest` clears it) by every presenter. A client on a host without `notify/activity` falls back to `notify/island` (title and progress only). A new host with an old app, and a new app with an old host, therefore both work; the mixed-version tests in `ui/shell/src/state/islandMixed.test.ts` pin both.

**Presenters.** Whoever shows the activities is a *presenter*: the **Island** app (`dev.mini.island`, provides the link `island.activities` 1.0.0) or, when the app is absent, disabled, or has not pinged for 10 s, the shell's built-in island. Activities carry no private text by design: Voice publishes a `recording` activity without any transcript.

**Native notifications (P3d; DECISIONS D27).** Besides the window, the host can tell the person through the operating system (macOS `UNUserNotificationCenter`, Windows toasts, Linux freedesktop notifications) when something needs them and no Mini window is focused, including with no window at all (background Mini, § 9.1a). Implementation: `crates/mini-host/src/delivery.rs` decides, `crates/mini-desktop/src/notifications/` draws. **Off by default** (`notifications.enabled`); the first time it is turned on the system may ask for permission. What is delivered: a request that is created and still pending; a `notify/toast` with `deliver: true`; an activity started (or raised by an update) at `priority` `high` or `urgent`, except kinds `recording` and `media`, and `notify/island` state `needs`; a long (30 s or more) activity or `@island` that ends. Third-party apps are muted until the person allows them in Settings > Notifications; requests and Mini's own apps are on. It is skipped while a window is focused (or was in the last 4 s), while Mini's Do Not Disturb (`dnd.enabled` / `dnd.until`, when `notifications.dndMirror` is on) or the system's is on (only `urgent` passes), for something already announced, and past the limits (6 an hour per app, 20 in all, 40 for `urgent`). Things of one kind from one app within 10 minutes replace one banner (at most one change per 10 s). **Content** follows the presentation levels (app-kinds § 7.4): `glance` by default (the app's name and a neutral line such as "1 approval waiting"), `full` only with Show details (global `notifications.details` or per app in `notifications.apps`, and the org's `notifications.details` not `never`: request summary, toast text or activity title, 120 characters), `hidden` ("Mini", "Something needs you") while Mini is locked or Presenting is on. Never `expanded` text, rows, chat, terminal or vault content. A click emits the ordinary `view.open` (Requests, the app's view with the toast's `view.params`, or Settings > Notifications for the test). `GET /api/v1/notifications` reports the choices and what the computer allows; `POST /api/v1/notifications/test` sends a test (shell only).

**Proactive activities (decided 2026-11-08, AK18; `mini-contract/src/topbar_activities.rs` and its twin `sdk/types/topbarActivities.ts`, `mini-host/src/proactive.rs`, `ui/shell/src/state/proactive*.ts`; developer page `developer/activities.md`).** Everything above is an app *starting* an activity from its own code. A proactive activity is declared in the manifest and **started by the host** when a trigger fires, so it works when the app has no window open, and the person decides first (the consent line, Do Not Disturb, mute). The host then emits the ordinary `island.activity` event (`op: "start"`), so the registry, the Island app and the built-in island show it with no new presenter code.

```jsonc
"topbar": { "activities": [{
  "id": "session-failed", "kind": "generic", "title": "{title} ended", "subtitle": "Exit code {exit}",
  "priority": "high", "tint": "warn", "icon": "term", "privacy": "private", "expiresSec": 900,
  "compact": { "icon": "term", "text": "Shell ended: {exit}", "tint": "warn" },
  "expanded": { "body": "…", "rows": [{ "label": "Exit code", "value": "{exit}" }] },
  "actions": [{ "id": "tab", "label": "New tab", "action": "terminal.start.v1", "input": {} }],
  "triggers": [{ "id": "failed", "on": "app:session.ended", "when": "exit!=0", "minIntervalSec": 60 }]
}] }
```

| Field | Rule |
| --- | --- |
| `id` | `[a-z0-9._-]`, at most 40, unique; at most 8 activities. |
| `kind`, `title`, `subtitle?`, `icon?`, `tint?`, `compact?`, `expanded?` | As in `notify/activity`, with the same limits. `title`, `subtitle`, `compact.text`, `expanded.body` and the row texts are templates: `{field}` is replaced with the event's data (text only, cut to the limit; a missing field becomes empty). A title that ends up empty is "Alert". |
| `priority` | `low`, `normal`, `high` or `urgent`. A trigger may set a lower `priority`. **Ceiling:** `urgent` only for an app that came with Mini (installed from its own catalogue, source `local`; the id or publisher name proves nothing) or one the person allowed urgent alerts for (Settings > Notifications); otherwise it is lowered to `high`. |
| `privacy` | `public`, `private` (default) or `secret`: how the card is drawn while Mini is locked or Presenting (below). |
| `expiresSec` | 30 to 28 800, default 900. The host ends the instance at that time (`end` with `dismissAfterMs: 0`), `staleAt` is halfway. Nothing lives longer than 8 hours. |
| `actions?` | At most 3 `{id, label ≤ 24, action?, input?}`. `action` must be one of the app's own actions; the shell runs it **as the person** (so rules, approvals and side-effect classes apply), `input` may use `{field}` in its text values. Without `action` the press reaches the app as `command activity.action {id, action}`. |
| `triggers` | 1 to 6: `{id?, on, schedule?, when?, minIntervalSec?, priority?}`. `on` is `app:<name>` (the app's own event), `schedule` (with `schedule: "<id>"` or `"*"`: one of its own schedules ran), or `host:<type>` (also written `event:<type>`, the form `background.triggers` uses). **Host events** are only those on the host event allowlist (`mini-contract/src/events_allowlist.rs`, the same list background services use: `service.exited`, `fs.changed`, `sidebar.changed`, `session.unlocked`, `network.online`, `download.finished`, besides the app's own `app.event`, `schedule.fired` and `schedule.paused`); anything else is an install error naming the path. `when` is `field=value` or `field!=value`, compared as text against the event's data. `minIntervalSec` 30 to 86 400, default 60: the least time between two starts of that trigger. |

*Sources and what the data holds.* `app:<name>`: the app calls `mini.activities.trigger(name, data?)` from a view (`POST /api/v1/app-events {name, data?}`, an object of at most 4 KB); a worker has no HTTP and cannot. `schedule`: `{id, status, at}` of the `schedule.fired` event. `host:<type>`: the event's payload from the allowlist.

*The decision.* For each matching event the host checks, in this order, and the first that applies decides; each drop is counted per app and reason (`GET /api/v1/proactive`, Settings): the organization's `topbar.proactive` is `off` (`policy`); the app is **muted** (`muted`); the trigger is switched off (`trigger_off`); the person did not allow alerts when adding the app (`no_consent`); **Do Not Disturb** is on and the priority is not `urgent` (`dnd`); less than `minIntervalSec` since this trigger last started (`interval`); then **coalescing**: the 4th identical alert (same activity, title and subtitle) within 10 minutes while the first is still showing becomes an `update` whose compact text is `×N` instead of a new card (it does not count towards the limits); then the limits, counting starts only: 6 an hour and 30 a day per app, 20 an hour across all apps (`app_hour`, `app_day`, `all_apps_hour`). Instance ids are `p.<activity>.<8 hex digits of FNV-1a of the id, title and subtitle>`, so the same alert replaces itself. The ledger is in memory: a restart forgets it, and an app that stops, is disabled or is removed loses its live alerts.

*Consent.* An app with triggers gets one more line in the install review (and in an update's "new permissions" when the update adds the first trigger): **"Can show alerts in the top bar when something happens"**, with the host events it listens to as the reason. It is stored as a grant for the pseudo-capability `topbar.alerts` (Allow or Deny; a developer install allows it). Without an Allow nothing starts (`no_consent`). Mini's own apps do not need the row. It is not a runtime capability: no call checks it.

*The person's controls* (core settings, `PUT /api/v1/settings`; the shell shows them in Settings > Notifications > Alerts in the top bar and a bell button in the top band): **Do Not Disturb** is `dnd.enabled` and `dnd.until` (the same two the native notifications read): only `urgent` passes; `topbar.alerts` is `{ "<appId>": { muted?, urgent?, off?: ["<activity>/<trigger>"] } }`: mute an app, allow its urgent alerts, switch single triggers off. Org policy `topbar.proactive` (`false` or `"off"`; default allowed) turns every proactive alert off in the organization's workspaces. All of it is enforced by the host, not the shell.

*Who is looking.* The shell maps the card to widget data and calls the shared redaction function (`redactWidgetOutput`, § 3.7) with the activity's `privacy`. The band's `compact` text is a glance by definition and is always kept. Otherwise: full for the person alone; while locked or Presenting a **private** alert shows "Details hidden" (no subtitle, no body, no rows), a **secret** one the same, a **public** one keeps its words; with the lock screen set to show nothing a locked alert is not drawn. A card is interactive only at the full level and never while locked: otherwise its buttons are marked `disabled` and the shell ignores a press. A presenter never receives an action's `action` or `input`. The organization's `dashboard.audience.*` ceilings apply as for widgets.

*Mixed versions.* A host without this feature ignores `topbar.activities` (an unknown field) and answers 404 to `/api/v1/app-events`. The SDK's `mini.activities.trigger(name, data, fallback)` then shows `fallback` as the single old `notify/island` entry (`needs` for urgent, else `done`) and remembers that the host cannot; without a `fallback` it shows nothing. A trigger that needs no app code (`schedule`, `host:`) simply does nothing on an old host.

**SDK.** `mini.activities.start/update/end/onAction` (`@mini/sdk`, subpath `@mini/sdk/activities` for the pure model). Types in `sdk/types`.

### 3.2 Agent actor for the agent app

An app that declares `{ "id": "actions.invoke", "as": "agent" }` (only allowed for apps whose grant was approved by the person at install, with the review text "can act as your agent") may pass `task` (the run id) on `actions.invoke/invoke` and on `POST /api/v1/actions/invoke`; the host then uses `Actor::Agent { runId: task, appId }`, so rules, Ask/Full/Read mode and requests apply as for an agent. Without `as: "agent"`, calls are `Actor::App`.

Both routes also take an optional `stain: { from: string[], to?: string, washed?: { count, of }, vouched?: { count, of } }` (TRUST-HOST.md Part 2): the input carries text from the sites `from` (1 to 8 lower-case hosts) that would reach the site `to` (a lower-case host). Optional `washed {count, of}` (1 <= count <= of <= 64; taken only from an agent running a task, dropped from any other caller): how many of its marked values the person washed earlier in the run, which the card's note adds in words ("(you washed 2 of its 3 marked values earlier in this run)") and which never changes the offers. Optional `vouched {count, of}` (same bounds and caller; `washed.count + vouched.count <= of`): how many it vouched for on this step, also words only; the Agent updates both counts while the request waits with the capability op `actions.invoke/vouched {request, washed?, vouched?}` (null clears one, one left out stays) (emits `request.updated`), and an allow-once by the person leaves a one-day vouch record in the ledger that covers nothing. Any other shape, or another field, is `invalid_input` with `detail.reason: "bad_stain"`. A stained call from anyone but the person always asks, is never covered by a rule or a task yes, and its card (`detail.card`, flag `stained`, `detail.stain`) offers only Allow once and Don't allow. The SDK passes it as `mini.invoke(action, input, { stain })`; the Agent sends it for a step its Stain lab flagged (`labsStain`).
### 3.12 `host.fs`: rename, watch, no-folder reason (PL-5, PL-15, CR IDE2, SA2)

* `rename {from, to, overwrite?}` → `{ok}`. Needs `mode: "rw"`. Both paths must resolve inside the granted roots (a granted folder itself cannot be moved or replaced). One `rename(2)`/`MoveFileEx` call, so atomic on one volume: write a temp file, then rename it over the target (`overwrite: true`) and a reader never sees a half-written file. Without `overwrite`, an existing destination is `conflict` with `detail.reason: "destination_exists"`; only a file can replace a file. A different volume is `invalid_input` with `detail.reason: "cross_device"` (never copy and delete). Moving a folder into itself is `invalid_input`. `path` is accepted for `from`.
* `watch {path}` → `{watchId, pollMs}` for one file or one folder (its direct entries, not subfolders). The owning app receives the event `fs.changed {watchId, path, changes: [{name?, kind}]}` (`kind`: `created`, `modified`, `removed`; `name` only for a folder entry; `path` as the app wrote it), at most one event per poll. Changes are found by polling size and mtime every 250 ms, so an edit that restores both within one poll is not seen. Up to 16 watches per app (`conflict`, `detail.reason: "too_many_watches"`); the path must exist (`not_found`) and be inside the roots. Watches end on `unwatch` or when the host stops; they do not survive a restart, so apps watch again on start.
* `unwatch {watchId}` → `{ok, stopped}` (an id the app does not own is `stopped: false`).
* No folder: when the workspace has no folder or the granted folders do not exist, every op fails `forbidden` with `detail.reason: "no_workspace_folder"` (the message stays the same).

### 3.13 `host.metrics`: Mini's own resource use (decided 2026-11-08, for the System Monitor app; implemented in `mini-host/src/metrics.rs`)

Read-only numbers about **Mini itself**: its processes, its folders and its health. Never other programs. The person approves it at install like other capabilities (the review reads "See how much memory, processor and disk space Mini itself uses (never other programs)"). Declaring `"manage": true` in the capability adds `reveal` and `clearCache`, and the review then says so. The cross-platform `sysinfo` crate reads the process table, so no extra permission is needed on macOS or Windows. Mini does not sample while nobody asks.

| op | args | result |
| --- | --- | --- |
| `snapshot` | `{wait?}` (`wait: true` also waits up to 10 s for a first disk count) | `MetricsSnapshot` |
| `history` | `{since?}` (ms; only newer samples) | `{intervalMs, capacity, samples: [{t, cpu, rssBytes, g: {groupId: [cpu, rssBytes]}}]}`, at most 150 samples, oldest first |
| `disk` | `{refresh?, wait?}` | the `disk` object below (`refresh: true` counts again now, at most every 30 s) |
| `reveal` | `{category: "caches"}`, needs `manage` | `{opened: true}`. Shows the cache folder in the file manager (the host builds the path itself); `unsupported_role` on a headless `mini serve` |
| `clearCache` | `{category: "caches"}`, needs `manage` | `{freedBytes, folders, skippedRunning: string[]}`. Deletes only caches Mini can rebuild |

`MetricsSnapshot` is `{t, cached, intervalMs, minIntervalMs, uptimeMs, totals: {cpu, rssBytes, processes}, groups: Group[], host: {version, os, arch, osVersion, kernel, cores, totalMemoryBytes, role, pid}, health: {eventLoopLagMs, eventLoopLagMaxMs, websockets: {events, terminals, helpers}, inflightRequests, pendingApprovals}, disk, notes: string[]}`.

* **Groups** (`kind`): `host` (the Mini process), `webview` (the system web view's processes: WebKit WebContent, WebKitGTK or WebView2; per app and page where the window layer says which, otherwise one "Web pages" group), `engine` (a Chromium engine pack, per pack), `service` (`host.service` helpers, per app and helper), `terminal` (the shells from `host.pty`; only the shell is named, what the person runs in it is summed as "N programs run in the shells"), `other` (helpers of Mini that fit nowhere else, shown as "helper"). A group is `{id, kind, label, appId, processes, cpu, rssBytes, procs: [{pid, name, role, cpu, rssBytes}]}`.
* **Only Mini is listed.** A process counts only if it descends from the host process, or (macOS) the system says the host is responsible for it. A process that merely looks like a web view, or that an app names, is dropped when it is not Mini's.
* **CPU** is the percent of one core over the time since the last sample (100 is one full core; a group can show more than 100). **Memory** is resident memory; shared pages are counted in each process, so groups can add up to more than the total.
* **Sampling cost.** Nothing runs in the background. A call samples if the last sample is older than 1 s (`minIntervalMs`), otherwise it answers `cached: true`. A full process-table scan happens at most every 5 s; between those only the known processes are read. `intervalMs` (2000) is the pace the host suggests.
* **Disk** is `{scanning, scannedAt, partial, totalBytes, categories: [{id, label, bytes, files, clearable, clearableBytes}]}`. Categories: `data` (profile), `browser` (browser data), `caches`, `engines` (engine packs), `apps` (app packages), `services` (app helpers' data) and `logs`. It is counted in the background, cached for 2 minutes and refreshed lazily; symlinks are never followed and a very large tree is counted `partial: true` after 8 s or 400 000 entries. Only the browser caches of engine packs that are not running are `clearable`.
* **Rate limit.** 40 calls per 10 s per app. Over it is `conflict` with `detail: {reason: "rate_limited", retryAfterMs}`. Without the grant, `capability_not_granted`; not declared, `capability_not_declared`; `reveal` or `clearCache` without `manage`, or with any category but `caches`, is `forbidden` or `invalid_input`.
* **Health.** `eventLoopLagMs` is how late a task the host starts right now begins running (now, and the worst of the last minute); `websockets` counts the open event, terminal and helper sockets; `inflightRequests` the HTTP requests being served; `pendingApprovals` the requests waiting for the person.
* **Per-page attribution.** The window layer (`mini-desktop`) can call `mini_host::metrics::set_webview_processes(f)` to say which web-view process belongs to which app and page. The host still checks each pid against the table and Mini's own descendants.

### 3.14 Surfaces and `system.read` (decided 2026-11-08, AK7 and AK7b; implemented in `mini-contract/src/surfaces.rs`, `mini-host/src/surfaces.rs` and `mini-host/src/sysread.rs`)

**Surfaces.** A surface is a place an app shows up in Mini besides its own views. The manifest block `surfaces` lists them; the person chooses which are on; each one gets a token that carries only what that surface lists.

```jsonc
"surfaces": [
  { "id": "status", "type": "status", "title": "Usage", "action": "sysmon.status.v1", "placement": ["sidebar-footer"],
    "defaultOn": true, "refreshSec": 5, "privacy": "public", "needs": ["host.metrics"] },
  { "id": "page", "type": "settings-page", "title": "Diagnostics", "view": "diagnostics", "section": "diagnostics",
    "defaultOn": true, "needs": ["host.metrics:manage"] }
]
```

| field | meaning |
| --- | --- |
| `id`, `type`, `title`, `description?` | `id` is unique in the app (`[a-z0-9-]`, at most 8 surfaces). `type`: `status`, `settings-page`, `widget`, `view`, `activity`. |
| `action` | `status`: one of the app's own `sideEffect: "none"`, `handler: "worker"` actions that answers `StatusData`. |
| `view` | `settings-page` and `view`: one of the app's views. A `settings-page` view must list the `settings-page` slot. |
| `widget`, `sizes`, `relevance` | `widget` surfaces (lane P2b, phase 2). Validated for shape only here. |
| `placement` | `status`: where it may be drawn, the first is the default. `sidebar-footer` (drawn by the shell) or `topbar` (accepted; drawn once the top-bar strip lands). |
| `defaultOn` | Suggested at install; the person can change it at once. Absent means off. |
| `refreshSec` | `status`: seconds between looks while visible, 2 to 3600, default 5. |
| `privacy` | `public` (default), `private` or `secret`: how a later presentation level treats the surface. Recorded now. |
| `needs` | What the surface may use, each one also declared by the app. `capability`, or `capability:q1,q2` for the two capabilities that can be narrowed: `system.read:cpu,mem` (fields) and `host.metrics:manage`. Any other capability is listed whole. At most 16. |
| `section` | `settings-page`: take the place of a core Settings section instead of getting an entry of its own. Today: `diagnostics`. |

* **Install.** A surface cannot `need` more than the app has: a capability the app does not declare, or a `system.read` field or `manage` it did not declare, is an install error with the surface named (`surface s needs host.fs, but the app does not declare it`). The same messages come from `mini app check` and the JSON Schema checks. The shared cases are `sdk/js/contract/surfaces.cases.json` (Rust and TypeScript run the same file).
* **The picker.** The person decides, per app, which surfaces are on and where a status line sits (Library, the app's page, "Where it appears", and the context menu of the app's sidebar button). Stored in the core setting `surfaces.<appId>` as `{<surfaceId>: {on, placement}}`; until chosen, `defaultOn` decides. `GET /api/v1/surfaces` (shell token) lists the surfaces of the enabled apps with the choice applied: `[{appId, name, surfaces: [{id, type, title, view?, section?, privacy, refreshSec, placements, placement, on, defaultOn, placed, needs}]}]` (`placed` is true for the types the shell draws today: `status`, `settings-page`). `PUT /api/v1/apps/{id}/surfaces/{surface}` `{on?, placement?}` (shell token only) changes one and emits the event `surfaces.changed {appId, surface, on}`.
* **Off means off.** `POST /api/v1/apps/{id}/token {surface}` mints an app token with the claim `meta.surface`; for a surface that is off it is `conflict` with `detail.reason: "surface_off"`. Turning a surface off drops its cached data, stops the shell's timer for it, and a call made with its old token is refused the same way. A disabled app has no surfaces.
* **Narrowing.** A surface token reaches only `cap/*`, `actions/invoke`, `actions/ui-result`, `events`, `status`, `policy`, `requests/{id}/wait` and a read of the app's own settings; every other route is `forbidden`. A capability call is allowed only if the surface lists it: otherwise `forbidden` with `detail.reason` `surface_not_declared` (not listed), `surface_field_not_declared` (a `system.read` field not listed) or `surface_manage_not_declared` (`reveal` or `clearCache` without `manage`). The same applies to the worker calls of an action invoked with such a token, and to the status action the host runs for the shell: the claim travels with the call. The app's own token is not narrowed; the app can have more than any of its surfaces.
* **Status data.** `POST /api/v1/surfaces/{app}/{surface}/status` (shell token) runs the surface's action as the app, under the claim, and answers `{data, cached}` where `data` is `StatusData` `{text, icon?, tooltip?, progress?, tint?, menu?}`: `text` 1 to 24 characters, `progress` 0 to 1, `tint` `accent|ok|warn|danger`, at most 5 `menu` items `{id, label, view}` each opening one of the app's views. Anything else is `invalid_input` (not shortened). Asked faster than half of `refreshSec` (at least 1 s) the host answers the last result with `cached: true`. The shell asks every `refreshSec` seconds only while the window is shown and Mini is not locked.
* **Settings page.** The shell draws the view in the Settings layout (inside a frame with a token claimed for the surface; the view is told its slot is `settings-page`). Without `section` it gets an entry under "Apps" in the Settings navigation. With `section: "diagnostics"` it is drawn in Settings, Diagnostics, in place of the hand-wired doorway to the app; the logs and the verbose-logs switch stay below it.

**`system.read`: the computer, read only.** Declared with `fields` from `cpu`, `mem`, `disk`, `net`, `procs`; the install review lists them ("See how busy the processor is, how much memory is in use on this computer (read only)"; with `procs`, "... and the names, processor and memory of the programs that are running (including programs other than Mini)"). One op: `read {fields, top?, cmd?}`.

| field | result |
| --- | --- |
| `cpu` | `{percent, cores}`; percent of the whole machine (0 to 100) |
| `mem` | `{totalBytes, usedBytes, availableBytes, swapTotalBytes, swapUsedBytes}` |
| `disk` | `[{mount, fileSystem, totalBytes, availableBytes}]` |
| `net` | `{receivedBytes, transmittedBytes, totalReceivedBytes, totalTransmittedBytes}`; totals over all interfaces since boot, with no interface names or addresses |
| `procs` | `[{pid, name, cpu, rssBytes, cmd?}]`, the `top` busiest (default 15, at most 50) |

The answer also has `t` and `cached`. A field the app did not declare is `forbidden` with `detail.field`; an unknown field or no fields is `invalid_input`; `procs` without the grant is the same `forbidden`. **There are no command lines unless `procs` is granted and the call says `cmd: true`**; without it a process has a name and numbers only. A command line is cut at 200 characters. Sampling is lazy (nothing runs between calls): cpu, mem and net are at most every 500 ms, disk every 5 s, procs every 2 s, otherwise `cached: true`. Rate limit: 40 calls per 10 s per app (`conflict`, `detail.reason: "rate_limited"`). Windows, macOS and Linux read the same fields through `sysinfo`; no extra permission is needed.

**`host.metrics` or `system.read`?** `host.metrics` (§ 3.13) is about **Mini itself**: its own processes, folders and caches, and the two destructive ops. `system.read` is about **the whole computer**. An app that explains how much Mini costs (System Monitor) uses `host.metrics` and can promise "never your other programs"; an app that shows the machine's load or the busiest programs uses `system.read`. Neither includes the other; asking for both shows both lines in the review.

### 3.15 Services and background work (decided 2026-11-08, AK11 and D27; implemented in `mini-contract/src/background.rs` and `events_allowlist.rs`, `sdk/types/background.ts` and `eventsAllowlist.ts`, `mini-host/src/bgwork.rs`)

A package with a worker can start work by itself. The manifest block `background` (additive to `mini.app/v1`; older hosts ignore it) says when, how much, and what it needs. A package with `background` and no top-level view is a **service**. Shared cases: `sdk/js/contract/background.cases.json` and `events-allowlist.cases.json`. Install errors name the path (`background.triggers[1].on: …`), and `mini app check` runs the same validation.

```json
"background": {
  "triggers": [
    {"id": "boot", "on": "startup", "action": "svc.run.v1"},
    {"id": "nightly", "on": "schedule", "action": "svc.run.v1", "schedule": {"daily": "03:00"}},
    {"id": "poll", "on": "interval", "everySec": 900, "action": "svc.run.v1", "input": {"full": false}},
    {"id": "unlock", "on": "event:session.unlocked", "action": "svc.run.v1", "minIntervalSec": 30}
  ],
  "concurrency": {"overlap": "skip"},
  "budget": {"timeMs": 30000, "cpuMs": 2000, "memoryMb": 32},
  "capabilities": ["storage.kv"],
  "autoStart": true
}
```

| field | meaning |
| --- | --- |
| `triggers` | 1 to 16 `{id, on, action, input?, …}`. `id`: letters, digits, `-`, `_`, unique. `action`: one of the package's own **worker** actions. `input`: an object, at most 16 KB. `on` is `startup` · `schedule` (with `schedule`, the argument object of § 3.3 without `id`/`action`: `every`, `daily`+`days`/`weekdays`, `cron`, `tzOffsetMinutes`) · `interval` (with `everySec`, 60 to 86 400) · `event:<type>` (with optional `minIntervalSec`, 1 to 86 400, default 10: closer events are dropped). The package must have `entry.worker`. |
| `concurrency.overlap` | `skip` (the only value, and the default): a trigger that fires while its previous run is still going is skipped and recorded (`background.skipped`). |
| `budget` | Per run: `timeMs` (1 000 to 600 000, default 30 000), `cpuMs` (10 to 60 000, default 2 000), `memoryMb` (1 to 64, default 32). Measured with the widget runtime's `RunStats` (§ 3.7). |
| `capabilities` | The capabilities a run may use, a subset of the manifest's (default: all of them, plus none that were not granted). Enforced like a surface claim (§ 3.14): a call outside it is `denied_by_rule`. |
| `autoStart` | For a package that comes with Mini only: `false` makes it start off. Ignored for every other package. |

**Event allowlist (one registry).** `event:<type>` must be in `mini-contract/src/events_allowlist.rs` (`REGISTRY`; `mini_host::events_allowlist` re-exports it; mirrored by `EVENT_REGISTRY` in `@mini/types`, tested against the shared cases). Anything else fails the install with the list of allowed events. Each entry has a scope (`own-app`: only the app the event names receives it; `host`: any listener, with a privacy level shown in the install review), the fields that are delivered (typed and size-capped; nothing else of the host event leaves the host) and whether it is emitted yet:

| event | scope | payload | source |
| --- | --- | --- | --- |
| `app.event` | own app | `{name, data?}` | `POST /api/v1/app-events` with the app's token |
| `running.changed` | `{appId}` | a service's row changed (§ 3.15); shell and CLI |
| `app.event` | `{name, data?}` | from `POST /api/v1/app-events` (§ 3.15); app-scoped, only the app that sent it; background `event:app.event` triggers receive it |
| `schedule.fired` · `schedule.paused` | own app | § 3.3 | the scheduler |
| `service.exited` | own app | § 3.5 | `host.service` |
| `fs.changed` | own app | `{path}` | `host.fs` watch (§ 3.12) |
| `sidebar.changed` | own app | `{}` | `shell.sidebar` (§ 3.4) |
| `session.unlocked` | host (presence) | `{}` | `dataProtection.changed` to `ready` |
| `network.online` · `download.finished` | host | reserved: accepted, not emitted yet | |

Adding an event is a contract change: add it to the registry, the TypeScript mirror and the cases together.

**Triggers.** `startup` fires **once per launch** (as soon as the service is on; turning it off and on again in the same launch does not repeat it). `schedule` uses the grammar and next-run arithmetic of § 3.3. `interval` counts from the moment the service became runnable. An event trigger passes `{…input, event: {type, payload, at}}` to the action. **Missed runs are not made up** (no catch-up after Mini was closed or paused).

**Runs.** Through the normal dispatcher as `Actor::App` (rules and approvals apply; a run that needs a decision ends `pending`, it never waits), under a surface claim of kind `activity` (id `background`) that lists `background.capabilities`, with `timeMs` as the limit. Activity rows: `background.run` (`result` `ok`·`pending`·`denied`·`error`; `detail`: `trigger`, `on`, `why`, `durationMs`, `cpuMs`, `heapBytes`, `overBudget?`), `background.skipped`, `background.paused`, `background.enabled`, `background.disabled`.

**Budgets.** A run over its budget (CPU, memory or time) slows the service down: its next run waits `THROTTLED_REFRESH_SEC` (300 s) after the last. The `PAUSE_AFTER_OVERRUNS`-th (3rd) overrun in a row **pauses** it with the reason `Paused: used too much` (the widget runtime's wording) and a detail of what the last run did; so do 5 failed runs in a row (`Paused after 5 failed runs in a row`). A pause stays until the person presses Resume (which also clears the count); a clean run clears the slow-down.

**Consent.** A package from outside Mini (its source is not first party, `apps::is_first_party_source`) is **off after install**: the install review always appears and carries `review.background = {lines, needsEnable, firstParty}` ("Starts its work each time Mini starts.", "Runs on a schedule.", "Wakes up when you unlock Mini.", "Does nothing until you turn it on in Settings, Running."), and nothing fires, `startup` included, until the person turns it on. A first-party package follows `autoStart` (on unless `false`). The person's choice is kept per package in kv `core:bgwork` and survives restarts. Org policy `services.allowThirdParty` (§ 7 policy table) set to `false` makes third-party services `blocked`: they cannot be turned on (`denied_by_rule`, `detail.reason: "services_blocked"`) and do not run.

**Lifetime.** Services run while Mini is running: with windows open, or with none while background Mini is on (§ 9.1a / AK20); they stop when Mini quits. "Pause background work" (`POST /api/v1/background/pause`) makes every trigger skip its turn and nothing queues; resuming starts the clocks again. While Mini is locked nothing starts.

**HTTP** (shell and CLI as the person; HOST_API):

| route | |
| --- | --- |
| `GET /api/v1/running` | `{items: [row], pausedUntil, policy: {allowThirdParty}, limits}`. A row: `{appId, name, publisher, firstParty, state, stateText, enabled, defaultEnabled, blocked, appOff, pausedBy?, pausedReason?, pausedDetail?, lastAt, lastStatus, lastError, lastTrigger, lastMs, nextAt, runs, skipped, consecutiveFailures, triggers: [{id, on, type, describe, nextAt, lastAt, lastStatus, lastMs, runs, skipped, dropped, running}], usage: {cpuLastMs, cpuAvgMs, cpuMaxMs, heapBytes, heapMaxBytes, timeLastMs, overruns, totalOverruns, throttled, overrunReason, limits: {timeMs, cpuMs, memoryBytes}}, review: [line]}`. `state` is `running`·`enabled`·`paused`·`error`·`off`·`blocked`·`waiting` (locked). |
| `POST /api/v1/running/{app}/enable` · `disable` · `pause` · `resume` | The person's choices. Each answers the new row. `enable` is refused when the org blocks it or the app is off in the Library. |
| `POST /api/v1/running/{app}/run` | `{trigger?, wait?}`: run a trigger now (the first non-event one by default), through the same overlap guard. A pause by the budget or the person does not stop it (that is how the person tries again); the global pause does. Answers `{started, skipped?, reason?, row}`. |
| `POST /api/v1/app-events` | App token only: `{name, data?}` (name ≤ 64 characters of letters, digits and `. _ : -`; data an object ≤ 4 KB) emits `app.event` to that app. |

Event `running.changed {appId}` (shell and CLI) follows any change to a row. Settings, Running (`ui/shell/src/pages/settings/Running.tsx`) draws the rows; Settings, Diagnostics and the icon menu link to it, and the icon menu's count of background items includes the services that are on.

## 4. Actors, invocation and requests

```jsonc
// POST /api/v1/actions/invoke
{ "action": "notes.create.v1", "input": { "text": "hi" }, "context": { "workspace": "local:w_1" }, "task": "run_42",
  "claim": "Saving the notes from this call", "stain": { "from": ["news.example"], "to": "mail.example" } }  // claim and stain are optional
// 200
{ "status": "ok", "output": { "id": "n_9" }, "invocation": "inv_…" }
// 202 when a person must decide
{ "status": "pending", "request": "req_…", "expiresAt": 1730000000000 }
// 403
{ "status": "denied", "error": { "code": "denied_by_rule", "message": "…" } }
```

Actor comes from the token: shell token → `user`; app token → `app:<id>`; agent run token (minted by the Agent app's worker per run) → `agent:<run>` acting for the user; external agent token → `external:<agentId>`; CLI token → `user` unless `--as-agent`.

A **request** (A3) is `{ id, kind, actor, appId?, action?, capability?, summary, detail, risk: low|medium|high, status: pending|allowed|denied|expired, decision?, limits, task?, createdAt, expiresAt, decidedBy?, decidedAt?, routedTo: "user"|"org:<id>", via?: "cli"|"mcp"|"integration" }`. `via` is set by the host from the caller's token (never from a body) when the call reaches private content from the CLI, an external agent over MCP, or another app; the shell shows it ("asked through the command line"). An `ActionDef` may declare `reads: "sealed"` for an action that returns private content (messages, history, terminal output); such calls are gated by the setting `privacy.release.<via>` (ask, allow, deny). Browser history entries carry `actor: {kind: "person"|"agent", run?, app?}`; private tabs are never recorded (HOST_API, Data protection). Kinds: `action`, `capability`, `credential`, `agent_connect`, `install`, `update`, `question`. Decisions: `allow_once`, `allow_task` (until the task/run ends; without a task it acts as `allow_once`), `allow_task_site` (below), `allow_task_where` (a task yes bound to the request's place, below), `allow_always` (creates a rule that ends, or a grant for an app's capability request), `answer` (only for `question`), `deny`. `limits` `{expiresInMs?, where?: "site"|"any", whereValue?}` narrows an `allow_always` result only (HOST_API `decide`). For `agent_connect` the shell's "Connect" is `allow_once`; `allow_always` is still taken from older shells and makes nothing lasting, any other allow is `invalid_input` (`detail.reason: "connect_once"`), and `deny` marks the pending agent `denied`. Invocations waiting on a request resume when it is decided (long-poll `GET /api/v1/requests/{id}/wait`).

**The card and the place** (TRUST-SPEC, docs/design/mini-vision/TRUST-HOST.md). A request the host raises from an action that asks carries `detail.card` (`v: 1`: kind, risk, title, who, the What, Where, Cost and Undo cells, flags and the `offers` the shell may show; `ApprovalCard` in `sdk/types`), built by `crates/mini-host/src/card.rs` from the call and the action's optional `ActionDef.card` hint; capability, credential, install, update and `agent_connect` requests carry one where the host can state the cells, questions never. `card.risk` is never below `request.risk`, unknown cells are pessimistic, and agent text never fills a cell in Mini's voice. When the host can name the place it adds `detail.bind {kind: "site"|"path"|"recipient", value}`: the site of the call, its declared `path` or `cwd`, or a declared `to`, `recipient` or `email` that is exactly one address (lower case); more than one recipient, or none, means no bind. A request raised by an ask rule carries `detail.leash {line: "rule:<id>", level: 1|2}`. An external actor's request carries `detail.claim` (the call's `claim`: what the agent says it is for, one line of at most 300 characters, shown as the agent's words) and `detail.sessionStartedAt`. A call with `stain {from: [1 to 8 lower-case hosts], to?}` (text read on those sites that would reach `to`) is never covered by a rule or a task yes: its request carries `detail.stain`, its card the flag `stained`, and only `allow_once` and `deny` are taken (`reason: "stained"`). With Agent IDs on (Labs `labs.agentids`), an MCP tool call to a server configured with `wag` carries `card.agentId {text, server, agent, subject?, workspaces?, outside?}`: who it signs in to that server as ("Signs in to tickets with its own agent ID (agent/dev.mini.agent)"), or, outside the server's workspace fence, that it gets no ID there. It is information only and never changes the offers.

**What a yes may be** (TRUST-HOST.md "Decide"). `allow_always` is refused with `invalid_input`, `detail.reason: "lasting_needs_ledger"`, for send, pay, delete, share and install and for any call whose effective risk is high (the request's risk, raised to high for pay and credential and for a run whose command is unknown or risky). The rule it makes always ends: `expiresInMs` is clamped to 90 days at low risk and 30 at medium, and a missing one takes that default. `whereValue` binds the rule to the request's place or a parent of it (an ancestor folder, a parent domain), otherwise `reason: "where_not_a_parent"`. An org admin's decision (`decidedBy: "org:<id>"`) decides the one request and makes no rule. Task yeses are refused at high effective risk and for pay and install (`task_yes_not_offered`); an unbound `allow_task` is refused for send, delete and share (`task_yes_needs_place`); `allow_task_where` needs a task and `detail.bind` (`no_place_to_bind`). It covers a later call by the same actor, for the same action, in the same task, whose place matches: a site exactly (case-insensitive), a path equal to the bound path or inside it, a recipient exactly and alone. Every task yes ends 8 hours after it was given at the latest, at its own `expiresInMs` if sooner, when its task ends, or when it is struck. A decision from the menu bar, the island, a phone, its lock screen or the Dashboard may only be `allow_once`, `deny` or `answer` (HOST_API `decide`).

An `allow_once` decision covers one call with **exactly the input the person saw**: the request stores a SHA-256 of the input's canonical JSON (keys sorted), and a later call only uses the approval if its input hashes the same. Using it is compare-and-set, so concurrent callers cannot both use one approval. `allow_task` covers the action for any input within its task.

For callers other than the person (apps, agents, external agents), `context` on an invocation or capability call is used only if it names a context the person has (a local workspace, or a workspace/project in a connected account's tree); anything else is ignored and the active context is used. The host fills `account`/`org` from the tree, so org rules apply whenever the context is in that org.

Input: an agent or external agent may only pass keys the action's input schema declares (unless the schema sets `additionalProperties`); apps may not pass undeclared `url`, `href`, `path`, `cwd`, `domain`, `host`. The "where" a rule matches is taken only from a declared property among those keys (in that order of preference), never from an extra field.

**Questions inside a task** (frozen 2026-11-07 for Wave 7, H32). A run can ask the person something without leaving the task: `actions.invoke/ask {task, prompt, choices?: [{id, label}], allowText?: boolean, waitFor?: {kind: "sign-in"|"mfa"|"captcha"|"other", appId?, tabId?}}` (agent-actor apps only, `task` must be the caller's own run) creates a request of kind `question` with `detail {prompt, choices, allowText, waitFor}` and returns `{request}`; the caller waits with `actions.invoke/wait`. The person answers in Requests (or in the tab named by `waitFor`, which the shell brings forward with Done / Cancel): decision `answer` with `answer {choiceId?, text?}` (text ≤ 2000 chars), or `deny` (cancel). A question never asks for a password or code: the shell shows "Never type passwords here" and `waitFor` is the path for sign-ins. Unanswered questions expire with the run or after 30 minutes. Answers are the person's words and are not wrapped as untrusted.

*Question details (implementation, 7D).* `actions.invoke/ask` returns `{request}` (the request id) at once; it never waits. `prompt` is 1 to 1000 characters, `choices` at most 8 `{id, label}` (`id` 1 to 40 characters of `A-Za-z0-9._-`, unique; `label` 1 to 100), `waitFor.kind` is one of the four listed, `waitFor.appId` defaults to the caller and `tabId` is up to 100 characters. A question with neither choices nor `allowText` and no `waitFor` is `invalid_input`. The request has `kind: "question"`, `action: "actions.invoke/ask"`, `risk: "low"`, `summary` = the prompt (first 200 characters), and `expiresAt` = now + 30 minutes. Deciding: `POST /api/v1/requests/{id}/decide {decision: "answer", answer: {choiceId?, text?}}` (shell token). `choiceId` must be one of the choices; `text` needs `allowText` and is at most 2000 characters; an answer with neither is `invalid_input`. `waitFor` questions are answered with `answer: {done: true}` (the tab hand-off's Done button) or cancelled with `deny`. `allow_*` decisions on a question are `invalid_input`. The stored answer is on the decided request as `request.answer` (`{choiceId?, text?, done?}`; the same object is kept at `detail.answer`), so `actions.invoke/wait` and `GET /api/v1/requests/{id}` hand back `{status: "allowed", decision: "answer", answer: {choiceId?, text?}}` for an answered question (`done: true` replaces the two for a `waitFor` hand-off); `deny` gives `status: "denied"` and `request_denied` semantics (the caller treats it as cancelled). A question expires when `actions.invoke/endTask {task}` ends its run, when the app stops (`POST /api/v1/apps/{id}/stop`), or after 30 minutes; the caller then sees `status: "expired"` (so the three outcomes are `allowed` with `answer`, `denied` for Cancel, and `expired`). Only the asking app (and its runs) can read the request; `GET /api/v1/requests` lists it for the shell like any other. The activity log records the question (`request.created`, action `actions.invoke/ask`, the prompt as summary) and the decision (`request.decided`, "Answered: <prompt>") without the answer text.

**First action per site** (`allow_task_site`, H6b). When an agent action's "where" is a site (its input's declared `url`, `href`, `domain` or `host` property, in that order; not a `path`), the request carries `detail.whereKind: "site"` and `detail.where: "<host>"` (lower case, no scheme, port or path). The decision `allow_task_site` allows that action for the rest of the task, for that host only: a later call by the same actor, same action and same task whose where is the same host runs without asking; the same action on another host, or another action on the same host, asks again. Any input to that host is covered (unlike `allow_once`), it is not consumed, and it ends with the task (`actions.invoke/endTask`) or `limits.expiresInMs`. It is `invalid_input` (`detail.reason: "not_a_site_request"`) on a request that is not an `action` request, has no task, or whose where is not a site. Hosts compare exactly: `shop.example` does not cover `www.shop.example`. The Agent shows it as "Allow on {host} for this task" on the first action it takes on each site.

**Org policy** (PAR4, S7). An organisation publishes a policy per area (`agent`, `browser`, `data`, `models`, `devices`, `dashboard`, `background`, `services`, `publishing`) in its portal. The host fetches the **published** JSON of every area for each org in a connected account's tree when the account connects or refreshes (and every 10 minutes), caches it, and applies the cache when the active context is in that org (`Context.org`), also when it is offline. A key the org has not published is not enforced. `GET /api/v1/policy?context=current` (HOST_API) returns it, and every worker handler and UI handler receives it as `ctx.policy`: `{agent?: {…}, browser?: {…}, …}` with the published values only, `{}` outside an org. Who enforces what (also in the `enforcement` map of the response: `"host"`, `"app"`, `"portal"`, `"warn"` or `"none"`):

| key | enforced by | behaviour |
| --- | --- | --- |
| `agent.allowAsk`, `allowFull`, `allowRead` | host (dispatcher) | A ceiling on `agent.mode` for agent and external-agent actors in that org's contexts. A mode the org switched off is replaced by the next stricter one that is on (`full` → `ask` → `read`); if all three are off, `read`. Applied after rules, so a rule still wins. |
| `agent.fullModeForGuests` | host | `false` (published) takes `full` away from a guest of the org. |
| `agent.highRisk` | host | List of `{action, appliesTo, decision, routeTo, slaMinutes}`. `action` is a glob on the action id (`terminal.*`; a plain `terminal.run` also matches `terminal.run.v1`); words after the first space must all appear in the call's input (case-insensitive). `appliesTo`: `Everyone`, or a role (`Guests`, `Members`, `Admins` …). `blocked` denies (`denied_by_rule`, "Your organization's policy blocks …"); `member` always asks the person even in Full mode or under an allow rule (an `allow_always` cannot silence it); `admin` creates the request with `routedTo: "org:<orgId>"`, which the person cannot decide on this Mac (an admin does, through the portal). |
| `agent.domains` | host (dispatcher) + app (Browser) | A non-empty list of sites (`example.com`, `*.example.com`; a plain entry is that host only) limits what an agent or external agent may act on in that org's contexts: an action whose input names a site (`url`, `href`, `domain`, `host`) for another site is `denied_by_rule` (`detail.policy = "agent.domains"`). The Browser applies the same list to the navigations an agent tab makes (`apps/browser/src/orgPolicy.ts`). Empty or absent: any site. The person's own actions are not limited. |
| `models.allowedProviders` | host (model capability) | A call to a provider whose kind is not listed is `denied_by_rule`. |
| `devices.allowDeveloperMode` | host (engines, settings) | `false`: the core setting `developer.mode` is shown off and locked, and every `inspect` is refused (`forbidden`, `developer_mode_locked`). Default allowed. |
| `background.allow` | host (background Mini, settings) | `false`: the core settings `background.keepRunning` and `background.startAtLogin` read as off and are locked (a write of `true` is refused, `denied_by_rule`, `detail.reason: "background_locked"`), so closing the last window quits Mini. Default allowed. Area `background`. |
| `services.allowThirdParty` | host (`bgwork.rs`) | `false`: services and background tasks from outside Mini show as Blocked in Settings, Running, cannot be turned on (`denied_by_rule`, `detail.reason: "services_blocked"`) and do not run, in that org's contexts. Mini's own services are not affected. Default allowed. Area `services` (§ 3.15). |
| `notifications.details` | host (`delivery.rs`) | `allow` (default) or `never` (`false` also means never): with `never`, native notifications (§ 3.11 "Native notifications") carry only the glance line, whatever the person or an app chose, and Settings > Notifications shows Show details locked off. A key the org has not published allows details |
| `models.allowOwnKeys` | host (model capability) | `false`: providers that need an API key the person added are refused (`denied_by_rule`); keyless local providers (Ollama) stay. |
| `models.maxTokensPerRun` | host (model capability) | Input + output tokens of an agent run's `model/complete` calls are counted per run; a call is refused once the limit is reached, and `maxTokens` is cut to what is left. `0` = no limit. |
| `models.defaultModel` | host (model capability) | `model` or `provider/model`, used when neither the call nor the person's own routing names one. A default no configured, allowed provider offers is ignored, never an error. |
| `browser.httpsOnly`, `blockedDomains`, `downloads` | app (Browser) | Exposed through `GET /api/v1/policy` and `ctx.policy.browser`; the Browser app enforces them (the host cannot see navigations) in `apps/browser/src/orgPolicy.ts`, for person and agent tabs alike, at tab creation, navigation, the engine's `navigated` event and the agent `navigate` action. `httpsOnly` refuses `http:` pages (agent: `denied_by_rule`); `blockedDomains` (subdomains included) shows a blocked-page card in the tab; `downloads` `block` stops a download as soon as the engine reports it and marks the row blocked, `ask` is left to the person. A download is already running when the engine tells the app, so `block` is best effort until the engine can hold it (CR F3-4). |
| `browser.allowExtensions` | none | Not enforced yet. |
| `devices.minVersion` | warn | If this Mini is older, the policy response carries a warning and Settings shows it. Nothing is blocked. |
| `devices.approval` (`auto`\|`if_compliant`\|`manual`) | portal | When a device registers, `manual` leaves it `pending`; `if_compliant` approves it when it meets `devices.minVersion`; `auto` (default) approves it. `requireApproval: true` is the old spelling of `manual` (migrated by portal migration 6, `approval` wins when both are set). A pending device gets `403 forbidden` with `detail.code = "device_pending"` from every endpoint except the ones that show "waiting for approval"; the host shows the account as `pending_approval` and picks the device up once an admin approves it. |
| `devices.blockAfterDays`, `requireEncryption` | none | Not enforced yet. |
| `data.retention.<transcripts\|audit\|history>.maxDays` / `.minDays` | host | Caps how long the person may keep a class (max) or requires keeping it (min, a hold; the hold wins over a max). Flat dotted or nested; `data.auditRetentionDays` is still read as an audit max. |
| `data.blockSecretsInPrompts` | host (model capability) | `true` removes what looks like a credential (API keys, tokens, private keys, `password=…` pairs) from everything sent to a model and leaves a visible marker. |
| other `data.*` | none | Not enforced yet. |
| `dashboard.startPage` (`person`\|`dashboard`\|`newtab`), `dashboard.inlineApprovals` (`person`\|`on`\|`off`) | host + app (Dashboard) | D4: the person chooses, the org can enforce. `person` or absent leaves the choice to the person. A set `startPage` also shows the core setting `general.startPage` as locked; the Dashboard reads both keys (`apps/dashboard/src/core/orgPolicy.ts`) and shows its own `inlineApprovals` setting locked. The team's shared layout comes from the Dashboard's `orgSettings` (`layout`, `layoutMode` `suggested`\|`fixed`) set in the portal, read from `GET /api/v1/apps/dashboard/org-config`. |
| `dashboard.audience.person`, `.locked`, `.presenting`, `.team` (each `full`\|`redacted`\|`glance`\|`hidden`) | host + shell | AK9: a ceiling on how much a widget may show to that audience (§ 3.7). It only lowers a level; absent means no ceiling. Read by `mini_host::policy::dashboard_audience` and the shell; the Portal policy form has one select per key. |
| `dashboard.proactive` (`on`\|`off`, default on) | host + shell | AK10: `off` shows no widget suggestion anywhere in the organization's workspaces, neither an app's nor Mini's own from usage. Read by `mini_host::policy::dashboard_proactive` and reported as `proactive` by `GET /api/v1/usage`; the Portal policy form has one select. |
| `topbar.proactive` (`true`\|`false`, or `on`\|`off`; default allowed) | host (`proactive.rs`) | AK18: `false` stops every proactive top-bar alert (§ 3.11 "Proactive activities") in the organization's workspaces; Settings shows them as turned off by the organization. Read by `mini_host::policy::proactive_allowed`; the Portal policy form has a Top bar area with one switch. Alerts an app starts itself with `notify/activity` are not affected. |
| `publishing.*` | portal | The portal enforces it. |

**Run context in handlers.** Every action handler — worker handlers (§ 6) and UI handlers reached through `action.ui_invoke` — receives `ctx.actor {kind: "user"|"app"|"agent"|"external", appId?, runId?}` and `ctx.task` (the run id when an agent run invoked it), so an app can scope per-run state (for example the Browser's personal-tab approval) without asking callers to pass a run id. Both also receive `ctx.context` (the call's context) and `ctx.policy` (org policy above; `{}` outside an org). `actor.kind` is `system` for host-originated calls (schedules, intents). In a view, the SDK passes the same object as the second argument of a `mini.handle(action, (input, ctx) => …)` handler; the host puts `actor`, `task` and `context` in the `action.ui_invoke` event (§ 7), and the SDK reads `policy` from `GET /api/v1/policy`.

**Rules** (A7): `{ id, actorKind: user|agent|external|any, actionPattern ("terminal.*", or "cap:<capability>.<op>"), where (domain/path or "*"), decision: allow|ask|deny, scope?, source: "local"|"org:<id>", createdAt, expiresAt?, createdFrom?: {requestId?, via?}, kind?, risk?, constraints?: {amountMax?: {value, currency}, agent?} }`. Org rules are locked in the UI. The optional fields are left out when absent, so older rows and org policy rules read unchanged. A rule past its `expiresAt` stops applying: the host keeps a tombstone for 30 days, logs `trust.expired` and emits `trust.changed`, and never deletes one silently. A local allow rule with no `expiresAt` was made before yeses had an end; it keeps working unchanged and is listed as `legacy` until the person keeps it for 30 days (the ledger makes the same rule with an end and removes the old one) or strikes it. `constraints.agent` binds a guest's pane scope to that one external agent (EXTERNAL_AGENTS.md); `constraints.amountMax` caps a pay line made in the ledger, which covers a call only when the action declares its amount in the same currency and at most that much.

**Trust lines** (TRUST-HOST.md, HOST_API "Trust"). Every lasting or task yes, block and connection is a line in `GET /api/v1/trust`: `rule:<id>` (rules), `req:<id>` (live task yeses), `grant:<id>` (grants made from a request), `harness:<agentId>:<n>` (an agent's "Allow for this conversation", AGENT_HARNESSES.md) and `agent:<agentId>` (a guest's connection). The person strikes and restores lines there and makes a lasting line the cards never offer (high risk, send, pay, delete, share, install) with a typed confirm sentence. A call a rule allowed notes `approvedBy: "rule:<id>"` on its `action.invoke` activity row (a once-yes notes the request id), with `trustLine: "req:<id>"` for the task yes or once-yes that let it run and `leashLine: "rule:<id>"` for the ask line whose question was answered; kv `core:trust-use/<lineId>` counts each line's uses. The Agent marks a step that ran under a line with no card ("Allowed by your yes"), and the mark opens the line in Settings.

## 5. Bridge (app UI ⇄ shell ⇄ host)

1. Shell loads `GET /apps/{appId}/{version}/ui/index.html?view={viewId}&instance={iid}` in a sandboxed iframe.
2. App SDK posts `{ "mini": 1, "type": "hello" }` to `window.parent`.
3. Shell answers `{ "mini": 1, "type": "init", "hostUrl", "token", "app": {id, version}, "view": {id, instance, slot}, "context": {...}, "theme": "light"|"dark", "material"?: "liquid", "settings": {...} }`.
4. The app then calls the host directly over HTTP/WS with `Authorization: Bearer <token>` (CORS allows origin `null`).

A `hello` can be lost, so the handshake does not depend on timing: the SDK repeats `hello` (after 250, 500, 1000 and 2000 ms) until `init` arrives or its 4000 ms limit passes; the shell registers a frame with the bridge in the same task that creates its iframe (a pop-out window may not paint for a while), and answers a `hello` that came from a window before its frame was registered (kept for 15 s). `visibility` goes to an app when it changes, not on every window event (focus, blur, repeated `visibilitychange`). Debugging: `localStorage["mini.debug.bridge"]="1"` in the shell logs the messages it posts to frames; the shell logs `frame ready <id>` when an app's `init` was sent.

Shell-mediated messages (app → shell). The shell validates every message (source window, `"mini": 1`, field types and lengths: title 200, text 500, id 200, ≤ 30 menu items) and silently drops anything invalid.

| message | fields | shell does |
| --- | --- | --- |
| `hello` | `id?`, `doc?` (the document's token, the same in every repeat), `handoff?: 1` (completes pop-out handoffs) | answers `init` |
| `handoff.done` | `handoff`, `ok` | marks a pop-out's init handoff (`init.view.handoff`) completed |
| `handoff.mode` | `complete` | the document's handoff completion consumer (`mini.onViewParams`) came or went after its `hello` |
| `setTitle` | `title`, `subtitle?` | pane title |
| `island` | `state`, `text`, `progress?` | topbar island entry for the app (`rest` clears it) |
| `openView` | `app?`, `view`, `slot?`, `params?` | opens a view; `app: "core"` opens a Mini page (`settings`, `library`, …) with no grant; another app goes through `POST /api/v1/views/open` with the app's token |
| `toast` | `text`, `action?`, `deliver?` | toast; `action` is the button label, and a click sends the app `command toast.action {action}`. `deliver: true` also lets the host show it as a native notification when no Mini window is focused (§ 3.11 "Native notifications"); without it a toast stays in the window |
| `focus` | | focuses the view |
| `requestRect` | `id?` | sends `rect`, then keeps sending it on layout changes |
| `selection` | `text`, `rect?{x,y,w,h}`, `editable?`, `url?`, `title?`, `private?` | what the person has selected in the app; empty `text` means cleared. The SDK sends it by itself for the frame's own DOM (`selectionchange` debounced 120 ms, `mouseup`, `keyup`, scroll and resize) and never from a password field; an app reports content the DOM cannot show with `mini.ui.reportSelection(sel \| null)`. `text` is trimmed and cut to 4000 characters; `rect` is in the frame's viewport, CSS pixels, kept only when all four numbers are finite and `w`,`h` ≥ 0; `url` only when http(s) and ≤ 2048 characters; `title` is cut to 300; with `private: true` the text is always `""`. The shell drops a malformed message |
| `seam.crossed` | `kind: "text"\|"link"\|"file"\|"image"`, `via?: "paste"\|"drop"` (default `paste`), `landing?` (a token, ids only) | Living seams (labs): something was pasted or dropped into the app from outside it. Kinds only, never the content; `landing` names where the app put it, when it can take it back out (`seam.undo`). See "Seam crossings" below. The shell answers nothing |
| `seam.lifted` | `via: "copy"\|"drag"`, `ended?: true`, `place?: {…}` (ids only) | Living seams (labs): this frame copied something or started a drag (`ended: true`: that drag ended). Nothing about what; `place` is where in the app, when the app set one with `mini.seam.place`. The SDK sends it by itself; see "Seam crossings" below. The shell answers nothing |
| `point.part` | `seq`, `part: {id, label, section, row?, rect{x,y,w,h}} \| null` | Change it by pointing (labs): the app's named part under the point the shell asked about with `point.at`, or none. Optional; read only while pointing; see "Pointing at an app's parts" below. The shell answers nothing and changes nothing |
| `point.parts` | `seq`, `parts: [{id, label, section, row?, rect{x,y,w,h}}]` (≤ 32) | Change it by pointing (labs), keyboard reach: every named part on screen, answering the shell's `point.list`. Optional; see "Pointing at an app's parts" below. The shell answers nothing and changes nothing |
| `contextMenu` | `id?`, `items:[{id?, label?, icon?, danger?, disabled?, separator?}]`, `x?`, `y?` | shows a menu at `x,y` (iframe coordinates, default 24,24). With an `id`, the shell answers `commandResult {re: <id>, output: {selected: <item id> \| null}}` (item id defaults to its index; `null` = dismissed) |
| `commandResult` | `re`, `output?`, `error?{code, message}` | reply to a shell → app `command` |
| `collab.scope.get` | `id` | answers `collab.scope {re, scope}`. No answer while there is no workspace; the SDK then stays read-only. |
| `collab.local` | `room` (≤ 64), `scopeKey`, `payload` (an object, ≤ 64 KB as JSON) | relays it to the same app's other frames, in this window and the other shell windows (`BroadcastChannel("mini.collab.v1")`). Never back to the sender, never to another app. |
| `collab.status` | `room`, `status: "loading"\|"live"\|"offline"\|"closed"`, `readOnly`, `peers: [{id, name, role, hue, editing?}]` (≤ 64) | the top band's collaboration pill for the focused view |
| `collab.mode` | `mode: "personal"\|"team"` | switches this app between the person's personal copy and the team scope, then sends `collab.scope` to every frame of the app |
| `announce` | `text` (≤ 200), `priority?: "polite"\|"assertive"` (default `polite`) | speaks the text in the shell's live region. A hidden view is not spoken; a visible one at most once per 500 ms. |
| `app.error` | `kind: "error"\|"rejection"`, `blank: boolean`, `message` (cut at 160) | the page threw after it loaded (the SDK runtime sends it for an uncaught error or an unhandled rejection: at most three a document, each message once, a moment after the error). The shell keeps the page and offers a quiet notice with Reload, or its error state with Reload when `blank` (nothing is left on the page). A dismissed notice stays dismissed until the frame reloads. |
| `room.ask` | `id`, `room` (a Room id, ≤ 64), `text` (≤ 4000) | Customs (labs), the crossing: shows the shell's own card naming the Room and the question, and answers `room.ask.result {re, ok, reason?}` once the person has. Only the Agent, see "Customs" below; every other app is answered `refused`. |

**Collaboration scope.** `init` carries `collab` (a `CollabScope`: `kind: "personal"|"workspace"|"project"`, `key`, `workspaceId`, `label`, `role`, `capabilities {canRead, canWrite, canArrange, isPersonal}`, `self?`) when a workspace is active. The shell sends `collab.scope {scope}` again whenever the context, the person's role or the app's personal-copy mode changes what the app may do. Roles `guest` and `viewer`, and any role the shell does not know, are read-only. Types: `sdk/types/collab.ts`.

Shell → app: `init` (reply to `hello`), `theme {theme, material?}`, `context` (on switch), `visibility {visible}`, `rect {x,y,w,h}` (iframe rect in window coordinates), `settings`, `slot {slot}`, `token {token}`, `lifecycle {state}`, `sidebar {visible}`, `audience {audience}` (who is looking at widgets: `{surface?, locked, presenting, widgetsWhenLocked, policy}`; sent after `init` and on every change, § 3.7), `motion {motion}`, `command {name, args, task?}`, `point.at {x, y, seq}`, `point.list {seq}` and `point.end` (while pointing; "Pointing at an app's parts" below). `command` is used for: UI-handled actions (`name` = the action id, `args` = input; the app replies `commandResult {re, output | error}`, see `POST /api/v1/actions/ui-result` for the host side); `toast.action {action}`; `view.params` (see below); `view.duplicate` and `view.duplicate.discard` (Passing paper's Copy, "Duplicating what a pane shows" below); and the palette hand-off to the agent app (`name: "palette.ask"`, `args: {text}`, sent only when the agent view is already running; a newly opened agent view instead gets `init.view.params = {prompt, source: "palette"}`).

`material: "liquid"` (in `init` and `theme`) says the shell is showing Liquid Glass: the person picked it, the host can draw native glass, and the OS is not asking for reduced transparency. Under Classic, and from older shells, the field is absent. The shell sends `theme` again whenever the material changes. `@mini/sdk` sets `data-material="liquid"` on the app's root element (default `document.documentElement`) while it is present and removes it when it is not, so an app can drop its opaque ground with `[data-material="liquid"]` CSS; `init.material` is also on `mini.ready()`'s result. Ignoring the field keeps today's look.

`slot {slot}` and `token {token}` keep an iframe that is not reloaded up to date. When a person drags a view to another slot the iframe keeps running (its pane id is stable), so the shell sends `slot` with the new slot (`pane`, `dock`, `sidebar-panel`, `full-page`, `window`) after every move; `init.view.slot` is only the slot at start. App tokens last 24 h: the shell mints a new one about an hour before the old one expires and pushes it as `token`; the app should use it for later calls and reconnects. Both messages are additive: an app that ignores them keeps working until its token expires. `@mini/sdk` honours both: `token` replaces the token for every later `fetch` (`mini.cap`, `mini.request`, `mini.hostFetch`) and for every new WebSocket (`mini.wsUrl`, `mini.pty`), and the live events socket (opened with the old token) is re-opened with the new one before the old one is closed, so no event is lost or delivered twice; `slot` updates `mini.view.slot` and fires `mini.on("slot")`.

The shell also sends `lifecycle {state: "active"|"hidden"|"discarding"}` (a hidden frame may be discarded; `discarding` gives it about 300 ms to save), `sidebar {visible}` (the shell sidebar is on screen, or hidden; `visible` is false for the icon rail and for a hidden sidebar; `mini.on("sidebar")` and `mini.sidebarVisible`) and `motion {motion: "system"|"full"|"reduced", off?: true}` (Settings › Appearance › Motion; `@mini/kit` applies it to the frame; the "Off" level is sent as `"reduced"` with `off: true`, so an app that does not know the flag still reduces). Frames also get the current `motion` and `sidebar` right after `init`.

Customs (labs, core setting `labs.customs`, off by default): while the lab is on, the shell tells the Agent (`dev.mini.agent`) and no other app which Room (sidebar Rooms) its window is in: `init` carries `room: {id, name}` when there is one, and `room {room: {id, name} | null}` follows every change (`null` when the window leaves its Room or the lab goes off; nothing is ever sent while the lab stays off). `mini.room` and `mini.on("room")`. The Agent tags the notes a run saves with that Room and reads only shared notes and that Room's.

**The crossing (`room.ask`).** When the wall stops a note kept in another Room, the Agent may ask the shell to take the person's edited question there: app → shell `{mini:1, type:"room.ask", id, room, text}` (`mini.ui.askInRoom(room, text)`). The shell never switches by itself. It shows its card ("Ask in <room>?", the question exactly as it will arrive, "Go to <room> and ask" and "Cancel"; frame/RoomAskCard.tsx, state/roomAsk.ts) only when the sender is the Agent, the lab is on, the asking view is on screen, `room` is another Room of this window's workspace and the question (control and direction characters dropped, trimmed) is not empty; one card at a time. Only the person's press of "Go to <room> and ask" enters that Room (as the Rooms list would) and then opens the Agent's `main` view there with `params {prefill: text, source: "customs"}` (a running view gets `view.params`; the window's `room` message goes first, so the Agent already hears its new Room). The Agent starts a new chat with the question as an unsent draft in its composer, and never sends a `source: "customs"` hand-off even if asked to. The answer is shell → app `{mini:1, type:"room.ask.result", re, ok, reason?}`: `ok: true` once the Room is entered and the question handed over; otherwise `reason` is `declined` (Cancel, Escape or the scrim), `refused` (not the Agent, the lab off, a hidden view, no such Room, the Room the window is already in, an empty question, or the lab went off while the card was up), `busy` (another card is showing) or `failed` (the Room could not be opened). The SDK reads an unanswered ask (15 minutes) or anything unknown as `refused`, and the Agent then falls back to copying the note.

`accent {accent, onAccent?}` (additive; older shells never send it, older SDKs ignore it): the accent chosen in Mini (Settings › Appearance › Accent color, `appearance.accent`) resolved for the current theme, as `#rgb`, `#rrggbb` or `rgb(r, g, b)`, with `onAccent` the text colour on it; `accent: null` means the system accent. It is a message of its own, so `theme` is unchanged. The shell sends it to app frames only (never to native pages: `host.webview` sites get nothing), right after `init` when an accent is chosen, and again whenever the accent or the resolved theme changes. The SDK accepts only those colour forms (`parseAccentColor`) and writes the colour as `--sys-accent`, `--accent` and `--focus-ring`, and `onAccent` as `--on-accent`, on the document root; `null` removes them, so the kit's own accent stands. Apps should not send it: the shell drops an `accent` from a frame.

`contrast {contrast: "more" | null}` (additive, like `accent`): Increase contrast as chosen in Mini (Settings › Appearance › Increase contrast, `appearance.contrast`), `"more"` for on and `null` for following the system. The shell sends it to app frames only, never to native pages, right after `init` when it is `"more"`, and again on every change. The SDK sets `data-contrast="more"` on the document root, or removes it for `null`, so `@mini/kit`'s `html[data-contrast="more"]` block applies; any other value is ignored. Older SDKs ignore the message and keep the kit's `prefers-contrast` media query. Apps should not send it: the shell drops it.

`appearance {textScale, density, transparency}` (additive, like `accent`): the rest of Settings › Appearance that changes what an app shows. `textScale` is Text size as a multiplier from 0.75 to 1.6 (Mini sends 0.9, 1.15 or 1.3) or `null` for the design size; `density` is `"compact"` or `null` (comfortable); `transparency` is `"reduced"` or `null` (follow the system). These three are global, never per app. The shell sends the message to app frames only, right after `init` when any of them is not the default, and again on every change; the same three fields also ride the 1-shot `init`. The SDK checks each field on its own (`parseTextScale`, `parseDensity`, `parseTransparency`) and writes `--text-scale` on the document root (the kit's type tokens are multiples of it), `data-density="compact"` and `data-transparency="reduced"`; `null` removes each, and a field that is absent or invalid leaves the root as it was. Older SDKs ignore the message (the app keeps its design size). Apps should not send it.

`accent` and `contrast` carry the app's effective value: a person may give one app its own accent or contrast (`appearance.apps`, [design/quick-style/DESIGN.md](design/quick-style/DESIGN.md) "Per-app looks"), so two apps' frames can get different values. Neither message is sent to the shell's own pages.

`pack {tokens, layout?}` (additive, like `accent`): the theme pack chosen in Mini (Settings › Appearance › Theme pack), resolved for the current theme. `tokens` maps a kit token name to its value, or is `null` for no pack. The names are the kit's surfaces and text (`ground`, `raised`, `raised2`, `desk`, `side`, `wash`, `field`, `ink`, `ink2`, `muted`, `faint`), its radii (`r-xs`, `r-sm`, `r-md`, `r-lg`, `r-xl`, `r-2xl`) and a pack's own colours (`x-` and up to 31 lower-case letters, digits or hyphens). A colour is `#rgb`, `#rrggbb`, `#rrggbbaa` or `rgb(r, g, b)`; a radius is a length in px from 0 to 99.99; at most 48 tokens. The SDK (`parsePackTokens`) leaves out any other name or value and writes the rest as custom properties (`--ground`, ...) on the document root. Each message replaces the last one, and `null` removes them all, so the kit's own colours stand. The pack's accent is not in `tokens`: it arrives in `accent`, and only when the person has not chosen an accent. The shell sends `pack` to app frames only, right after `init` when a pack is on, and again whenever the pack, the resolved theme, the look or the app's contrast changes. `layout` is optional, and the shell no longer sends it (it sends `layout: null`, which clears the mark an older shell left); the field is kept for older shells. It said where the pack places an app's own parts. It has one field today: `field`, one of `top`, `bottom` or `island` (the bottom, drawn as a floating capsule), for the app's main field (the Browser's address bar). The SDK (`parsePackLayout`) writes it as `data-pack-field` on the document root and removes the attribute when `layout` is missing, `null` or holds any other word, so an app's stylesheet can follow it and an app that does nothing keeps its own layout. Older SDKs ignore the message and keep Mini's colours. Apps should not send it: the shell drops it.

`command` for a UI-handled action also carries `task` (the agent run id, when the caller is an agent run) beside `args`, so the app can tie the action to a run. A manifest may name the view that answers a UI action with `ActionDef.view` (a view id, only for `handler: "ui"`). The shell asks open frames of the app best-first (that view, then the main view `views[0]`, and sidebar-panel frames last); a frame without a handler answers `commandResult` with `error.code = "not_found"` and the shell asks the next one. The SDK does this for every `command` that carries an `id` and has no `mini.handle` handler (`mini.on("command")` listeners only observe; they never claim a command). Only when none handled it does the shell mount the handler view hidden. A review sent through `editor.open.v1` requires a visible handler view. The shell uses a visible Editor instance or opens a pane, beside the caller when space permits. It forwards a successful review reply only while the handling instance is visible.
During the first 100 ms after bridge initialization, the SDK rechecks a missing action handler at the end of that window so first-render effects can register it. Later misses answer immediately.

Every message carries `"mini": 1` and an optional `"id"`; replies carry `"re": id`.

**`view.params`.** `openView` (an app's message, `POST /api/v1/views/open`, the palette, a `view.open` event) for a view that is already open in the same slot re-focuses it. A running iframe read `init.view.params` once, so the shell also posts it `{mini:1, type:"command", name:"view.params", args}` whenever the open carried `params`, even when they are unchanged (a second hand-off is a new hand-off). `args.params` is the full params value; when the params are an object their own fields are also spread into `args` (`args.recipeId`, `args.params.recipeId`). A frame that has not answered `hello` yet gets nothing: its `init` carries the latest params. No `commandResult` is expected.

**`view.params` in a pop-out window.** A view in its own window (`/?pop=<app>/<view>`) keeps a handoff log in its shell (`ui/shell/src/state/popHandoff.ts`, saved in that window's `sessionStorage` so a reloaded shell resumes from it). Every handoff, the cold params in the address included, has an `id`. *Admission:* a handoff is accepted only once it is saved; it is refused when 64 handoffs are unsettled (queued or posted), when it cannot be saved (no or failing `sessionStorage`; a failed save at any later step also stops intake until the window reloads), and when it is a Browser move (`moveTab`/`adoptFrom`) for a window whose document is not known to be capable: legacy (below), or no document has said `hello` yet (a just-opened window: "still starting"). What the last `hello` said is saved with the log, so a reloaded shell keeps judging moves by it. The desktop answers the opener's `window.open` only with the pop-out shell's own answer (`__MINI_SHELL__.popParams` returns `true` when accepted), holds a handoff for a still-loading shell at most 5 s (then refuses it), and answers `{ok:false, unconfirmed:true}` when the shell was handed it but its answer did not come back within 1.5 s; the opener's own 8 s timeout is also `unconfirmed`. A shell answer that comes after that deadline is not sent to the opener (it already has its one answer), but an acceptance still updates the params the desktop keeps for the window ("move back to the main window"), unless a newer handoff was accepted first (each post has a sequence number). `unconfirmed` means unknown, not refused: the window may still apply it. The opener closes its source view only on `ok:true`, so a refusal or an unknown outcome leaves the source owning what it had (the worst case is a duplicate, never a lost view). A browser popup answers `delivered {ok:false}` (or the probe's `ack {accepted:false}`), which only the shell that sent that nonce reports. *Documents:* the SDK's `hello` carries `doc` (a token every repeat repeats), and `handoff: 1` only when the app has a completion consumer (`mini.onViewParams`) at that moment; a document with both is *capable*, any other is *legacy* (receipt-only). A consumer that subscribes, or the last one that unsubscribes, after the `hello` is announced with `handoff.mode {complete}`: later events and move intake follow it, the init keeps the semantics it started with. (An app that wants its init completed explicitly subscribes before `mini.ready()`, as the Browser does.) *Capable delivery (at least once, completed explicitly):* the init carries the view's latest state; `init.view.handoff` is its id while no document has completed it, with `resume:false`, and `resume:true` once one did. Accepted handoffs follow in `seq` order as `{type:"command", name:"view.params", id, args}` with `args.handoffId` (and `args.redelivered: true` when an earlier document may have had it). The SDK holds a `view.params` no one consumes yet (at most 64), unanswered; `mini.view.params` is still the latest params at once (as before the hold) and never moves back to older ones while held handoffs are dispatched. With a `mini.onViewParams` listener the SDK hands it the init params once and every handoff, one at a time in order, and answers only when the listener's promise settles: `commandResult {output:{received:true, applied}}`, and `handoff.done {handoff, ok}` for the init's handoff, sent only once every listener subscribed by then (listeners that subscribe in the same turn are applied together) has settled; any failure makes it `ok:false`. A rejection is `applied:false` with `error` (or `ok:false`): the shell does *not* count it done. The event stays in flight, it is not posted to that document again, and the next document gets it again (`redelivered`), and a failed init handoff stays uncompleted (the next init carries it again). Without a listener the SDK answers `{received:true}` on dispatch (best effort). `applied:true`, `received` and a legacy answer settle the event, except that a bare receipt never completes a move (it stays in flight, and the next document gets it again); no answer never does: it stays in flight, and the next document gets it again. So apps must apply a handoff idempotently by its id. The Browser keeps a durable owner record per tab in app KV (`browser.handoff.tab.<tabId>`: `{v:2, epoch, holder?, applied, txn?}`), changed only with `storage.kv compareExchange`, and every change of a tab's holder goes through it: a pop-out move, "Show it here", a dragged tab, an agent taking its tab, and the first placement of a tab nobody holds. A take is a transaction: it writes its `txn` (epoch+1), places the page (an adopted page, or a replacement whose deferred load finished), and commits by exchanging exactly the record it wrote for `{holder: this view, applied (+ the hand-off id, last 64 per tab)}`. Ownership and "applied" change in one exchange. A move with an id first checks that the record has not applied it (a recorded id only re-shows the tab, even after the tab went back to `adoptFrom`) and that the tab's holder is `adoptFrom`, nobody, itself, or a holder that is not running now. *Fencing:* time never decides which write wins. A transaction has no lease that ends by itself; a competitor may preempt it (another hand-off after 45 s, an explicit take at once, a later document of the same view at once) by writing its own, and the preempted mover's commit then fails whenever it runs: the mover gives the page back (an adopted live page is detached, a replacement closed) and reports `applied:false`. A holder whose heartbeat stopped may be replaced the same way; when it runs again, its heartbeat reads the record, sees another holder, lets the page go and stops claiming the tab. Until a take commits, its replacement page is published as `transferring`, so the previous holder keeps its page. A take is acknowledged only by its commit, never by the view's cached owners map. A commit whose exchange went unanswered is resolved against the record it meant to write: committed if that is stored (or the record is still exactly the take's, and is then committed), fenced only when provably replaced (the one write after the take's epoch was someone else's), and otherwise uncertain: the take keeps the page and rolls nothing back, reports the hand-off as not applied, and keeps settling in the background (the heartbeat follows the record if it never can). A storage error fails closed: nothing moves and the hand-off is reported failed. Remaining gaps: the record is only as durable as app KV (if it is wiped, a redelivered move can apply again). *Host-enforced adoption fencing:* a take adopts a live page with its transaction's epoch as a fencing token (`host.webview adopt {id, fence}`). The desktop's native registry and the Chromium engine adopt a page only with a token above every token it was adopted with (checked and recorded atomically with the rebinding) and echo it (`fence`); otherwise they answer `{adopted:false, reason:"fenced", fence:<highest>}`, so a mover whose adoption arrives late (paused, slow) cannot take the page from a later winner. A token below the host's because the record was wiped is raised past it while the record is still the mover's. A mover that adopted and then stopped before its commit leaves the record naming the previous holder with a stale transaction: after 45 s that holder's heartbeat preempts it, adopts its page back with a higher token, and commits. The heartbeat treats the record as authoritative (it keeps a tab the record gives it and lets go of one the record gives another) and writes the owners map with `compareExchange` against what it read, so a stale beat never overwrites a newer owner. A mover that adopted and was then fenced detaches the page (the host keeps it running). Tokenless adoptions (no `fence`, older callers) are accepted only while no fenced adoption went through for that page, or by the view the page is already bound to; after fencing took part, a tokenless caller gets the same `fenced` refusal (it cannot rebind the page away from the fenced winner) and makes a replacement page. *Capability negotiation:* before its first adoption under a transaction the Browser asks whether the host fences, side-effect free: `adopt` of an id that does not exist (`<page id>_fenceprobe`) with an invalid token (`fence: -1`). A fencing host validates the token before it looks the page up and answers `invalid_input` naming `fence`; an older host answers that there is no such page (`not_found`, or `{adopted:false}`). Only a host known to fence gets a live adoption under a transaction; on any other (or while the answer is inconclusive, asked again next time) the take makes a replacement page, so an older host never applies an unfenced adoption, not even the first. An adoption that goes through without echoing the token also settles "does not fence". Every write of the shared owners map is a `compareExchange` against the map as read, retried on conflict, so no writer drops an owner (of any tab) another view wrote meanwhile. A take that was preempted while it asked the host does not publish itself or claim the record through the placement path. A reclaim (the holder taking back a page a stopped mover adopted) that fails for any reason other than a newer fenced adoption restores the stale transaction it preempted (at a new epoch, so that mover stays fenced) and retries with back-off; it is never left unrecoverable. On a host without `compareExchange`, moves with an id are refused and other takes fall back to the unfenced owners map (last writer wins), acknowledged only by the stored map. In every such case a tab moves; no tab is closed. *Legacy delivery (at most once):* a legacy document gets the cold params only in the window's first init, later inits carry `resume:true` and no move keys, an event is never posted to it twice, and an unanswered one counts as handed out after 15 s. Warm moves are never accepted for it. A move accepted while the document was capable, or an uncompleted init move, is never given to a legacy successor (an app downgrade, or a reload into an older app): it stays queued, together with every handoff behind it so order holds, for the next capable document; a legacy document still gets the handoffs ahead of it. Handoffs posted to a legacy document are marked so, also across a shell reload, and never posted again. An init handoff a capable document still owes (not yet `handoff.done {ok:true}`: applying, failed, or unanswered) is not overwritten when the same document settles a later handoff (applied or received): it stays in flight to that document under its id (a late `handoff.done` settles it) and otherwise the next document gets it again, as an event with its id. *Guarantees:* nothing is exactly-once. A capable document of an app that applies by id (the Browser) gets at-least-once delivery, retried until applied, with idempotent application (the gaps above aside); other apps get at least once (capable) or at most once (legacy). `doc`, `handoff`, `resume`, `handoffId`, `redelivered`, `unconfirmed` and `handoff.done` are absent from, and ignored by, older peers.

### Developer mode ask (decided D21)

An app frame sends `developerMode.ask {id}` (SDK `mini.ui.askDeveloperMode()`); the shell answers `developerMode.result {re, enabled, reason?}`. If developer mode is off, the shell draws its own "Turn on developer mode?" confirm (it respects the policy lock) and turns the setting on only when the person agrees; an app never turns it on by itself. `reason` is `declined` or `locked` when `enabled` is false. The Browser uses it for Inspect Element and the shortcut for it.

### Seam crossings (Living seams, labs)

Pastes and drops inside an app frame never reach the shell (the engine handles them inside the iframe), so an app may report one: app → shell `{mini:1, type:"seam.crossed", kind, via?}`, `mini.seam.crossed({ kind: "link" })` in `@mini/sdk` (shape and check shared in `@mini/types/seam`, `parseSeamCrossed`). Call it from a paste or drop handler, or call `mini.seam.watch()` once: it reports every paste and drop in the document that the app takes (one it handled with `preventDefault`, or text or a link landing in an editable field), with `kindOfTransfer` telling the kind inside the frame (`mini.seam.report(event)` does one event). `watch(root, { skip })` leaves out any for which `skip(event)` returns true (asked while the event's data can still be read). The app does not have to know where the content came from: the shell decides (below). **Drops in every frame:** the SDK also reports by itself, in every app frame, each drop the app takes (handled with `preventDefault`, or text or a link landing in an editable field), the same way, so a drag from one pane into another is seen in apps that never call `watch`. Pastes are reported only through `watch` or `crossed`. While any `watch` is on in the frame it alone decides, for drops too: the SDK's own drops stop until it is stopped, so `watch(undefined, { skip: () => true })` is how an app reports nothing. Notes, the Editor, the Browser, the Agent and the Canvas call `watch`; the Browser skips while its tab in front is private, and the Agent skips anything outside a chat's message box (`[data-mini-region="composer"]`) and a drop of files of which the box takes none.

* **Only the kind.** `kind` is `"text"`, `"link"`, `"file"` or `"image"`, `via` is `"paste"` (the default) or `"drop"`. Never the text, the address, the file name or the picture: the SDK sends only these two fields and the shell keeps only these two; any other field is dropped. A malformed message is dropped.
* **Rate-limited.** The SDK sends at most one a second (later calls in that second return `false` and send nothing); the shell looks at most at one a second per pane.
* **Ignored unless the lab is on** (core setting `labs.seams`, off by default) and from a hidden frame.
* **Where it came from: `seam.lifted`.** Every SDK frame tells the shell by itself, `{mini:1, type:"seam.lifted", via:"copy"}`, after a `copy` or `cut` with something selected (or whose data the app wrote, `preventDefault`) and after a successful `navigator.clipboard.writeText` or `write`; `{via:"drag"}` after a `dragstart` that was not cancelled, and `{via:"drag", ended:true}` on its `dragend`. Nothing about what (`parseSeamLifted` keeps only `via` and `ended`). The shell keeps, while the lab is on and in memory, only the latest copy and the latest drag with their pane (`ui/shell/src/state/seamsCrossed.ts`).
* A **paste** is recorded with the frame's pane as `to` and, as `from`, the pane that made the latest copy, when that is another pane, at most 30 minutes ago, and Mini has kept the focus since. Mini losing the focus (`blur` with `document.hasFocus()` false), the desktop's `nativeClick()` or `windowBlur()` (a native page), a copy or Clipboard API write in the shell itself, and a copy from a hidden frame all make the latest copy unknown, and then nothing is recorded: the paste may have come from outside Mini. A **drop** is recorded from the pane whose drag is under way (at most 60 s, and at most 1.5 s after its frame said it ended), and uses that drag up. A paste or drop into the pane that lifted it is inside one app: nothing is recorded. The seam log is session-only and is what the drawn seam and Settings › Labs show (kinds and counts, never content).
* **Where in the app: `place`.** An app may say where a copy or drag comes from, `mini.seam.place(() => ({ noteId }))`: the view params (`view.params`, which the app already takes) that show that place again, asked at each copy and drag start and sent as `place` on that `seam.lifted` (never on a drag's end). Ids only (`parseSeamPlace` in `@mini/types/seam`): at most four fields, each key a short identifier, each value a number, a boolean or a token of at most 64 letters, digits, `_`, `-` and `.`, so no words, address or path; anything else is dropped (the message is kept without it). The shell keeps it on the crossing in memory and hands it back only to the pane that lifted it, as `command view.params`, and only when the person presses the ledger's "Go to where it came from". Notes gives `{ noteId }`; the Editor `{ fileRef, line?, column? }` (`fileRef` a session id it makes for the file in front, never the path; one it no longer knows, after a reload or a workspace switch, opens nothing and is said); the Browser `{ tabId, seam: true }` (the tab in front, never a private one; a tab closed since, or shown in another pane now, is said rather than pulled over); the Canvas `{ shape, board? }` (the shape whose words are being edited, or the selected one while the board has the focus, its id with a dot for its colon, and the copy board when it is one; going back selects it and brings it into view, never switching or editing a board).
* **Undo one item: `landing` and `seam.undo`.** An app that can take back out what arrived may name where it put it: `landing` on `seam.crossed`, a token of 1 to 64 letters, digits, `_`, `-` and `.` (`parseSeamLanding`; anything else is dropped, the message is kept). With `mini.seam.watch(root, { landing })`, `landing(event)` is asked at each paste or drop the watch reports, before the app takes it, and returns a function asked once the app has taken it, which gives the token (or nothing). The app keeps what landed in its own memory; only the token reaches the shell, which keeps it on the crossing (only for a paste or drop into a pane it knows). The seam's ledger then shows Undo on that row, and only the person's press sends that pane, and no other, the command `seam.undo {landing}`, which only the shell sends (no manifest declares it, so the host never routes it). The app answers `commandResult {output: {ok: true}}` once it took it out, or `{ok: false, reason}` in words the ledger shows beside the row; the row then says "Taken back out". Notes gives one for a paste or drop into the note being written, and takes it back out (putting back what it replaced) only while that note is open in the pane, not view only, not in a conflict, and the text is still as it landed; it never opens a note to do it.
* Why not a marker on the clipboard or the drag data: app frames have opaque origins, and WebKit (macOS, Linux) shows a custom clipboard or drag type only to the origin that wrote it, so another frame would never see it.
* Not seen, so not recorded: pastes, copies and drags inside native pages (the Browser's websites), and a drag out of the shell's own sidebar into an app frame. Known gap: a clipboard write by a frame without the SDK is not seen, so a paste of it may be credited to the last pane that copied.

### Patch cables (labs)

With the lab on (core setting `labs.cables`, off by default) the person may plug a cable from one pane's output into another pane's input, from the ports the shell draws in the pane headers (ui/shell/src/state/cables.ts, cablesStore.ts). Only that press or drag plugs a cable; no message from an app or the Agent can. While it stays plugged in and both panes are on screen, the shell carries what crossed with two shell → app `command`s, which only the shell sends (no manifest declares them, so the host never routes them):

* `cable.in {text, from, port}`: `text` (at most 2000 characters, hidden and direction characters dropped) is what crossed, `from` the output pane's app name, `port` the input (`"note-line"` or `"agent-draft"`). The app answers `commandResult {output: {ok: true}}` once it took it, or `{ok: false, reason}` in words the shell lists beside the crossing. An app with no handler answers `not_found` (the SDK does this by itself).
* `cable.undo {text, port}`: take that text back out if it is still where it went; the same answer.

Today's outputs are the selection a pane reports (`selection` above; a private one is never reported, so it never crosses), settled for 0.9 s, and Schedule's next event (its read-only `schedule.widget.next.v1`, asked at plugging and every minute). Today's inputs: **Notes** adds the text as one new line at the end of the note open in the pane, through the same path as typing (so it saves like any edit), and refuses in a team workspace (its notes leave the device), on a view-only note, in Trash and during a conflict; **the Agent** puts it in its message box as a draft after what is there, with `source: "cable"`, which `parseLaunch` never sends whatever the hand-off says. A cable never sends anything off the device, never runs or approves anything in the Agent, and never writes into a web page. At least 1.5 s between two crossings of one cable and at most 20 in five minutes, or the cable is held until the person lets it go on. With Living seams on, each crossing that lands is recorded on the seam as kind `"cable"` (never the words).

### Pointing at an app's parts (Change it by pointing, labs)

While the person points at parts of Mini (core setting `labs.point`, on by default; docs/design/mini-vision/settings.html#point), the shell draws a layer over the whole window, so an app frame never sees the pointer. Without anything from the app, the whole frame is one part, the pane. An app may name its own parts so the person can point at them too. Types and checks: `sdk/types/pointParts.ts`; SDK: `sdk/js/src/pointParts.ts`; shell: `ui/shell/src/frame/layoutEdit/pointFrame.ts`.

- Shell → app `{mini:1, type:"point.at", x, y, seq}`: the pointer is at (x, y) in the frame's viewport, CSS pixels. Sent only while pointing, only while the pointer is over that frame; `seq` grows with each one.
- App → shell `{mini:1, type:"point.part", seq, part}`: the answer for that `seq`. `part` is `null` (nothing named there) or `{id, label, section, row?, rect}`: `id` is the app's own part id (`[A-Za-z0-9][A-Za-z0-9._/-]{0,63}`, the SDK uses the `data-mini-region` id); `label` what to call it, plain text, 1 to 60 characters, no control or format characters; `section` the section of the app's settings page (Library › the app) it maps to: `settings` (its manifest `settings`), `widgets`, `surfaces`, `updates`, `granted` or `data`; `row` (only with `settings`) the manifest `settings` key of the row that styles it; `rect` the part's box in the frame's viewport, CSS pixels (finite, within ±100000, `w`,`h` ≥ 0).
- Shell → app `{mini:1, type:"point.list", seq}`: for Tab and the arrow keys, list every named part on screen now. Sent to every app frame shown in a pane when pointing starts (and again when a panel closes back to pointing) and after each keyboard step, so the next step has fresh rects; `seq` grows with each one, shared with `point.at`.
- App → shell `{mini:1, type:"point.parts", seq, parts}`: the answer for that `seq`. `parts` is an array of at most 32 parts, each exactly as in `point.part` (an empty array for none on screen). A list with more entries, or with any malformed entry, is dropped whole; a repeated `id` keeps its first entry.
- Shell → app `{mini:1, type:"point.end"}`: pointing stopped. Nothing needs to be undone.

The shell drops a malformed answer, one from any frame but the one it asked last, one older than the newest it took or for a `seq` it never sent, and any answer while a part's panel is open or pointing is off. It places `rect` over the frame and clips it to the frame (so an app can never outline anything outside its own pane), outlines it, names it "label · app name", and its panel says where the part's settings are: the row's title and description come from the app's own manifest, never from the message. Its only action, on the person's press (or ⌘, while the panel is open), opens the app's settings page at that section and lights the row (`openCore("library", "app/<id>", {appId, section, row})`); a row the app does not declare lights the section instead. Nothing is changed, and nothing is opened without that press.

Keyboard reach: Tab and the arrow keys step through the shell's parts in reading order, and right after a pane's body through the parts its app listed in `point.parts`, placed over the frame where it is now, clipped to it (a part wholly outside the frame is skipped) and in reading order too (top to bottom, then left to right, an outer part before its inner ones); past the last one the next step leaves the frame for the next shell part, and Shift+Tab or the up and left arrows go back the same way. A step into an app part gets the same outline, name and panel as the pointer, and Enter opens that panel. The shell keeps a list only from a frame it asked, only for a `seq` it sent to that frame and newer than the list it replaces, and only while pointing is on; it forgets every list when pointing stops. A frame that answers nothing is stepped over as one part, the pane.

`@mini/sdk`: `mini.point.parts({ "<region id>": { label, section, row? } })` names the parts; it answers each `point.at` by finding the element at the point (`document.elementFromPoint`) and walking up to the nearest `data-mini-region` the map names, answers each `point.list` with every element whose region id the map names and whose box is not empty (document order, first of each id, at most 32), and sends nothing else about the page. First-party apps that name parts: Notes (its list, for Sort notes by), the Editor (its editor area, for Wrap long lines) the Browser (its tab strip, for Tab strip inside the Browser, and its address bar, for Search engine), the Agent (its message box, for A message while the agent is working; the box's toolbar, for Default mode; the conversation, for Summarize long chats automatically; a run's details, for Max steps per run; the Tasks view, for Runs at once; and its Labs run card and Stream, for their switches) and the Canvas (its Comments panel, for Labs: Tag a bot on the board, and Inspect, for Labs: Review round). A later call replaces the map, and the returned function stops answering. Optional and backward compatible: an app that never calls it, an older SDK and an older shell send and get nothing, and the frame stays one part, as before.

### Duplicating what a pane shows (Passing paper, labs)

With Passing paper on (core setting `labs.paper`, off by default), the person may pass a pane to another Room or window on this device as a Copy. Today's Copy carries the owner's view params, so a Copy of a note opens the same note. An app may make a real duplicate instead. Types and checks: `sdk/types/viewDuplicate.ts`, shared by the SDK and the shell.

* **`view.duplicate`** (shell → app `command`, only the shell sends it; no manifest declares it, so the host never routes it). Sent once, only when the person presses Hand across with Copy picked and a Room or window chosen, and only after the shell checked that the pass would go through. Never for a lend, a give or a pass to a person (a preview), and never by itself. `args: {params}` is the pane's view params as the shell has them (or `null`); the app may go by what the view shows instead. The app makes the copy and answers `commandResult {output: {params, title}}`: `params` the view params that open the copy (a non-empty plain JSON object, at most 8 KB), `title` what to call it (1 to 120 characters, no control or direction characters; "Copy of Queue notes"). `output: null` means nothing to duplicate here. The shell waits 4 seconds; while it waits the dialog says "Making a copy…" and cannot be closed.
* **Optional both ways.** An app that registered nothing answers `not_found` (the SDK does that by itself, as for any command), an app without the SDK does not answer, and a malformed answer is dropped: in each case the Copy opens the same item, as before, and its notice says "It opens the same item, not a duplicate." With an answer, the Copy pane opens the copy's params (the record's snapshot and a window's pass carry them), and its notice names it ("Copied Notes: Plan into Client Birch as “Copy of Plan”.") with Undo.
* **Undo and `view.duplicate.discard`.** Undo on that notice takes the Copy's pane out of the Room or window it went to and deletes nothing. A second notice then says the copy is still in the app and offers "Delete the copy"; only that second press sends `command view.duplicate.discard {params}` with the params the app answered, to the same frame that made the copy, and only while it is still open. The app deletes only an item it made by `view.duplicate` and only while it is unchanged, and answers `{deleted: true}` or `{deleted: false, reason?}` (a plain line the shell shows). Anything else reads as not deleted.
* **SDK.** `mini.duplicate.handle(fn)` answers `view.duplicate` (`fn({params})` returns `{params, title}` or `null`) and `mini.duplicate.onDiscard(fn)` answers the discard; the SDK runs every answer through the shared check before it leaves, so a malformed one goes out as `null`.
* **Notes** answers it first: it saves the open note, makes a new note `Copy of <title>` with the same text (the first line renamed, its heading or list mark kept) and answers `{params: {noteId}, title}`. It makes none for a team note (it would reach the team), a view-only note, during a conflict or with no note open. On discard it moves the copy to Trash only if this view made it and its text is still exactly what it was made with. Duplicating never deletes or sends anything.
* **The Browser** opens the page in front of the pane in a new tab of its own (the address and title only; no form data, scroll or history; the same profile) and answers `{params: {tabId}, title}`; the Copy pane takes that tab. It makes none for a page a copy would open signed in (the never-store list of Look again, the person's own list, account addresses), a private tab or an agent's tab: it answers `null` and says why in a note of its own. On discard it closes the tab only if this view opened it and it is still on the page it was opened on.

### One surface (labs)

With the lab on (core setting `labs.surface`, off by default) a note in Notes and a sticky on a Canvas board can be one object shown two ways. The shell keeps which items are the same object, on this device only (`localStorage` key `mini.surface.v1`, at most 500 objects); each app keeps its own item exactly as before and is told the object's text. Nothing is sent off the device. Types and checks: `sdk/types/oneSurface.ts`, shared by the SDK (`mini.surface`) and the shell; the shell: `ui/shell/src/state/oneSurface.ts` (pure) and `oneSurfaceStore.ts`. Only `dev.mini.notes` and `dev.mini.canvas` take part; a message from any other app is dropped.

App → shell (posted, no answer). The shell takes the sending app from the frame, never from the message, and an app may only change, open from or leave an object it has an item in:

* `surface.hello`: this view can show linked items now; the shell answers with `surface.state` (and `surface.take` for anything on its way to this app). Remembered with the lab off too, so turning it on reaches the views already open.
* `surface.put {place, text, to}`: the person pressed "Put on a canvas". `place` is `{scope, item, where, params}`: the app's own scope (a workspace key, a board key), the item's id, a short name for it ("Notes", at most 60 characters, one line), and the view params that open it (at most two fields, ids only: letters, digits and `_ . : -`). `text` at most 4000 characters (what a sticky holds); longer text is refused, never cut. `to` the other app. Refused, with a toast that says why, when `to` is not installed in this workspace, is the sender itself, or the item already has a place there.
* `surface.edit {id, text}`: the app's item of object `id` (`obj_` and 4 to 24 lower-case letters or digits) changed. The object moves to the next `rev` and every listening view of the other app hears it.
* `surface.seen {id, rev}`: the app's item now shows the object as of `rev`.
* `surface.unlink {id, why}`: the app's item is no longer part of the object, `why` `"copy"` (the person pressed "Make a separate copy") or `"deleted"`. Only the sender's place is taken out; the other item is never changed or deleted. An object with one place left is forgotten.
* `surface.open {id, app}`: the person pressed "Open on …" / "Open in …"; the shell opens `app` beside with that item's params (a Canvas view already open gets them as `view.params`).

Shell → app `command`s (only the shell sends them; no manifest declares them, so the host never routes them and no agent can):

* `surface.state {on, objects}`: every object with an item in this app: `{id, text, rev, here: [{scope, item, rev}], elsewhere: [{app, appName, where}], pending?: {app, appName}}`. `on: false` with no objects when the lab is off. Answer `{ok: true}`.
* `surface.take {id, text}`: make an item for object `id` with `text` and answer `{place}` (as in `surface.put`), or `{refused}` in a short line the shell shows ("This board is view only."). Sent to a view of the app the object is on its way to, once; when none is open the shell opens one beside, once, and asks when it says hello. A put that no view takes in five minutes is forgotten.

Following the object (`surfaceSteps` in the shared types, a three-way merge per item): an item with the object's text is in step; an item that is behind and unchanged since the text both last agreed on takes the object's text (through the app's own save path, like an edit); an item changed here sends its text (the local change wins). An item the person is typing in, cannot be read now or is being written is left alone; an item the app cannot see is never read as deleted. **Notes** follows only notes on this device (never a team note: it would carry the canvas's words to the team), and not view-only, in Trash, during a conflict or while being deleted. **Canvas** takes a note only on a board on this device (not a team board or a copy, not view only, not full) as a text shape 220 by 140 at the centre of the view, at the top level and in front, and follows only there. Deleting the note moves it to Trash and says the sticky stays; deleting the sticky takes it off that board only and says the note stays. Turning the lab off forgets every link (the items stay as they are), so an old link can never overwrite what was written while it was off.

### Pop-ups over native pages (desktop)

Pages shown with `host.webview` are native views drawn **above** the shell's own HTML, so anything the shell pops up (menus, the palette, dialogs, sheets, the island card, the voice stage) would be hidden behind them. While any such overlay is open the shell *occludes* native pages: the desktop swaps each visible page for a picture of it, and swaps back when the last overlay closes.

**Shell code** takes part only through `ui/shell/src/state/occlusion.ts`: `occlude(reason)` returns a release function. Every `@mini/kit` `Popover`, `Dialog` and `Sheet` holds it while mounted (the shell installs `occlude` with the kit's `setOverlayHold`), so the account, workspace and apps menus, context menus, the install review and confirm dialogs need nothing else; the palette, the island card and the sidebar sheet hold it explicitly; toasts hold it only while they overlap an app frame that declares `host.webview`. The drawn seam (Living seams, labs) holds it with the liftable reason `seam` while its count or open ledger overlaps such a frame: while the ledger is open everywhere, and at rest only on the macOS desktop, which lifts the shell over live pages (a lasting hold elsewhere would keep the pages as pictures); at rest it starts only when occlusion is quiet or already lifted, lets go while an overlay that needs pictures holds, and stops for the session once the desktop answers a lift with pictures. Its count and open ledger are overlay boxes (`.seam-badge`, `.seam-ledger`) while the shell is lifted.

**Apps** that put their own HTML over their own native pages (the Browser's omnibox suggestions, menus, find bar) ask for the same: app → shell `{mini:1, type:"occlude", on:true}` while it is open and `{mini:1, type:"occlude", on:false}` when it closes (`mini.ui.occlude(on)` in `@mini/sdk`). The shell ignores `on:true` from a hidden frame and releases a frame's hold when the frame unmounts.

**Wire protocol** (desktop IPC through `window.ipc.postMessage`, which the shell's init script wraps with the per-launch nonce; desktop → shell calls are evaluated in the shell's main frame):

| step | direction | message |
| --- | --- | --- |
| 1 | shell → desktop | `{type:"occlude", on:true}` when the first overlay opens, then again every 1 s while held (a lease) |
| 2 | desktop | snapshots every visible page (macOS `WKWebView takeSnapshotWithConfiguration:`, Linux `webkit_web_view_get_snapshot`) |
| 3 | desktop → shell | `window.__MINI_SHELL__.occlusion({seq, pages:[{id, x, y, w, h, png}]})`: rects are the pages' last bounds in shell CSS pixels, `png` is base64 (no `data:` prefix), `seq` numbers this occlusion |
| 4 | shell | paints the pictures in place (above the panes, below every overlay), waits for them to decode and for two frames |
| 5 | shell → desktop | `{type:"occlusionPainted", seq}`; the desktop hides the native views (the pages keep their state; `list` still reports them) |
| 6 | shell → desktop | `{type:"occlude", on:false}` about 90 ms after the last overlay closed (so a menu that opens a dialog does not flicker) |
| 7 | desktop → shell | shows the views again first, then `window.__MINI_SHELL__.occlusion({seq, pages:[], done:true})`; the shell drops the pictures |

While pages are hidden, a page the app shows or creates stays hidden until step 7, and a `setBounds` moves the picture too (`window.__MINI_SHELL__.occlusionMove({seq, id, x, y, w, h})`). Nothing can leave pages hidden for good: if the acknowledgement (5) does not arrive within 600 ms the desktop hides the views anyway, snapshots that take longer than 1.5 s are skipped, a shell reload ends occlusion, and occlusion is a lease: the desktop shows the pages again when it has not heard `on:true` for 3.5 s. Outside the desktop window (`mini serve` in a browser) all of this is a no-op.

**Live pages instead of pictures (lift).** When every overlay open is a box the shell can measure (menus, dialogs, sheets, the palette, toasts), it sends `{type:"occlude", on:true, lift:true}`, and a desktop that can keep the pages live answers `window.__MINI_SHELL__.occlusion({seq, lifted:true, pages:[]})` instead of pictures; the shell then reports its overlay boxes with `{type:"overlayRects", seq, rects, modal, keyboard}` on every change. macOS raises the shell above the pages, masked to the boxes. Linux (X11) leaves the pages on top and shapes each visible page's window with a hole over each box (`crates/mini-desktop/src/lift_gtk.rs`): the box shows through the hole and a press there reaches the shell, the rest of the page keeps painting and taking input, a modal overlay takes every press, an overlay that holds the keyboard gets the focus, and the pages are whole again when it ends. So a toast over a page the Agent drives no longer hides it (the Agent's capture and real input keep working). Windows, Linux under Wayland and macOS 27 and later get pictures.

**Menus** (all of them: the account, workspace, sidebar and pane menus, context menus, the status menu, a menu an app asks the shell to draw with `contextMenu`) are one kit primitive, `Popover`, which:

* is drawn in `#mini-overlay-root`, the last child of `<body>`, outside every stacking context of the shell (the sidebar is z-index 6, the top band 5, so a menu rendered in place lost to app frames and to the occlusion pictures at 20); its z-index is 70, its backdrop 69, above dialogs, the palette and sheet frames, below toasts and the lock screen;
* holds occlusion from the first paint and stays invisible (but focusable) until the pictures are up (`setOverlayReady`, the same readiness the voice stage waits for), so it is never seen behind a native page;
* has a backdrop, so a press meant for an app iframe or a pane closes the menu instead of reaching it, and the press that closes it does nothing else;
* ends (calls `onClose`) on Escape, a press outside, focus leaving, the window blurring (also polled while open), the page being hidden, a resize, `hashchange`/`popstate`, shell navigation (another view focused, a view opened or closed, the palette or launcher opened, the workspace switched, locking), a click on a native page, or another menu opening (menus are exclusive); focus goes back to the button that opened it. An app's `contextMenu` request is answered `selected: null` in every one of these cases, and when a second request replaces it.

A click on a native page is not a DOM event in the shell. The desktop should call `window.__MINI_SHELL__.nativeClick()` when a native page receives a press while a shell menu is open (and `windowBlur()` when the window loses the keyboard to a native view without a `blur` event); the shell closes its menus. Both are no-ops when nothing is open.

The desktop does this: the page-world hooks (`assets/automation/page-hooks.js`, in every frame of every WKWebView / WebKitGTK / WebView2 page) report a trusted `pointerdown`/`mousedown` as `{k:"p"}` (at most one per 150 ms per frame, nothing about where or on what), and the desktop evaluates `nativeClick()` in the shell of the window that holds the page. A `Focused(false)` of a Mini window (the main window or a pop-out, not an inspector) evaluates `windowBlur()` in that window's shell. Both calls only evaluate a script — they never move keyboard focus — and are limited to one per 120 ms per window and hook, so they cannot feed a focus change back into themselves. The macOS View menu has "All Apps…" (⇧⌘A), which brings the main window forward and calls `command("openLauncher")` (it opens, it does not toggle).

The shell also reports its viewport to the desktop, `{type:"viewport", w, h}` (CSS pixels, on load and on resize), so the desktop can check that the shell's CSS `y = 0` is the window's top edge and place pages correctly if WebKit insets the shell under a full-size title bar; and `{type:"window", op:"appearance", value:"light"|"dark"|"system"}` so the macOS window's glass follows the shell's theme.

### Top-bar status items, lifecycle, windows (decided 2026-11-07)

**Sessions (`notify/sessions`).** An app that runs its own long-lived work (an agent chat, a build) publishes it for the sidebar's Sessions list: `notify/sessions {sessions: [{id, title, status?, viewId?, params?, startedAt?}]}` replaces the app's whole list (at most 50; `id` ≤ 100, `title` ≤ 120 characters, `status` `running`\|`background`\|`idle`, default `running`; `viewId` ≤ 60; `params` ≤ 4 KB; an empty list clears it). The host keeps it in memory, adds the rows (with `appId`, `kind: "session"`) to `GET /api/v1/sessions`, and emits `sessions.changed {appId}` only when something changed. An app can only publish its own rows; the list is dropped when the app stops, is disabled or uninstalled.

**Status items.** Besides the island (live activities, § 3.11) and the island takeover (the Island app, for voice), an app may show at most one small status item in the top band's right side: a download count, a recording dot, a sync state. `notify/status {icon, text?, tooltip?, progress?: 0..1, tint?: "accent"|"agent"|"ok"|"warn"|"danger", menu?: [{id, label}]}` sets it, and `notify/status {clear: true}` removes it. Clicks reach the app as `command {name: "status.click"}` or `command {name: "status.menu", args: {id}}`. The shell shows at most 4 items, most recent first, with the rest behind an overflow menu.

**Frame lifecycle (no reloads when switching).**
- **Frames stay put.** App iframes are never re-parented: moving an iframe in the DOM reloads it. They live in one frame layer and are positioned over their slot's placeholder. Switching apps, panes, slots or layouts only moves and shows or hides them.
- **Hidden frames stay alive,** up to `core.frames.keepAlive` (default 6) app frames beyond the visible ones. The least recently used hidden frame is discarded after the app has been sent `lifecycle {state: "discarding"}` and been given 300 ms to save.
- **States:** apps get `lifecycle {state: "active"|"hidden"|"discarding"}` (in addition to `visibility`).
- **Opting out:** a view can set `"keepAlive": true` in its manifest ViewDef (Terminal, Voice, a running Agent) so it is never discarded.
- **Hidden frames stay quiet:** they should stop timers and animations. The shell also throttles them by marking the iframe `inert`.

**Windows.** `openView({…, slot: "window"})` or the pane menu's "Open in new window" opens the view in its own native window. The desktop gets IPC `{type: "window.open", appId, viewId, params, title, nonce}` and opens a window whose shell runs as a runtime window (`/?pop=<appId>%2F<viewId>`, token injected like the main window).
- **Pages follow the window:** native pages (`host.webview`) created by a frame in that window are placed in that window.
- **Closing:** closing the window closes its views; the pane menu can also move a view back to the main window. See "Window lifecycle" below.
- **Platforms:** macOS, Linux and Windows each get a real window. In `mini serve` it is a browser popup.

**Shell addresses.** Which shell an address is (`ui/shell/src/state/popWindows.ts`, `parseWindowMode`):

| address | window |
| --- | --- |
| `/` | the main window |
| `/?pop=<appId>%2F<viewId>[&params=<json>]` | a runtime window seeded with one view. App and view id are each URI-encoded and joined by an encoded `/`. `params` is JSON, at most 6000 characters; larger params do not fit in an address. |
| `/?runtime=<rt_id>` | a runtime window seeded from a stored layout. `rt_id` is `rt_` and 10 characters of `a-z0-9`; anything else is ignored. |

Both may be given: `pop` seeds the view and `runtime` names the stored layout. A `pop` with no app or no view, or a broken escape, is not a seed, and the address is the main window unless it has a valid `runtime`. The token is never in an address. On the desktop the window also gets `__MINI__.windowId` (`main` or `win_N`) and `__MINI__.runtimeId`.

**Window lifecycle (desktop; `crates/mini-desktop/src/background.rs`, `close_decision`).** Every window is independent: a runtime window keeps its views and its runtime whatever happens to the main window. "Background mode" means the person turned it on, the organization allows it (`background.allow`) and Mini's icon is on screen.

| the window closing | when | what happens |
| --- | --- | --- |
| `main` | a runtime window is open, or background mode is on | `main` hides; the process and every runtime window stay |
| `main` | nothing else is open and background mode is off | Mini quits |
| a runtime window | `main` is on screen, another runtime window is open, or background mode is on | only that window closes |
| a runtime window | it was the last window on screen and background mode is off | it closes, then Mini quits |

A hidden `main` comes back with `{type: "window", op: "showMain"}` from any window, with `runtime.focus {windowId: "main"}`, or from Mini's icon.

**Desktop IPC for stages and runtimes** (shell → desktop over `window.ipc`; only shell webviews carry the IPC nonce, so an app frame cannot send these; `crates/mini-desktop/src/ipc.rs`). Anything malformed is ignored.

| message | fields | desktop does |
| --- | --- | --- |
| `window` `op: "stage"` | `value: "strip"\|"full"`, `width?` (logical pixels, strip only; the shell sends 300) | shrinks the window to the launcher strip, or brings back its full-stage width. The left edge and the height stay. Sent only when `__MINI__.stageResize` is true. |
| `window` `op: "grow"` | `edge: "right"`, `by` (logical pixels, positive) | makes the window wider at that edge, as far as its screen allows |
| `window` `op: "showMain"` | | shows the main window (un-hide, un-minimize, focus) |
| `runtime.views` | `views: [{appId, viewId}]` (at most 4) | records which views this window shows now, for the window list |
| `runtime.send` | `to` (`main` or `win_N`), `edge: "left"\|"right"\|"dock"\|"side"\|"top"\|"auto"` (`side`: the target's sidebar panel, one view that declares that slot, refused when the panel is taken; `top`: the strip under the main window's top bar, one app view, main window only, refused when the strip already holds a view), `nonce`, `views` (1 to 4 transfers, each at most 8000 characters of JSON), `closeSource?` | hands the views to the target's shell (`__MINI_SHELL__.runtimeAbsorb({from, edge, nonce, views})`). `closeSource: true` closes the sending window when every view was accepted (a merge). |
| `runtime.absorbed` | `nonce`, `accepted: [index…]`, `reason?` (at most 200 characters) | the target's answer; the desktop tells the sender (`__MINI_SHELL__.runtimeSent({nonce, accepted, reason?})`). With no answer in 8000 ms the sender is told nothing was taken. |
| `runtime.focus` | `windowId` | brings that window to the front; the main window is shown if it was hidden |
| `runtime.pull` | `windowId`, `edge?` (default `auto`) | asks that window to send every view it holds to the asking window (`__MINI_SHELL__.runtimeSendAll({to, edge})`) |

The sender removes a view from its own layout only after the target accepted it, so a refused or unanswered transfer loses nothing. In `mini serve` the same conversation runs between browser windows over `BroadcastChannel("mini.runtimes")`.

### Microphone (`device.microphone`)

App frames have an opaque origin, so Chrome refuses `getUserMedia` inside them. The shell page records on the app's behalf. Every message carries `mini: 1`; app → shell messages carry an `id`, and every answer carries `re: <id>`.

| app → shell | fields | shell does |
| --- | --- | --- |
| `mic.start` | `id`, `deviceId?`, `maxMs?`, `levelHz?` | records until `mic.stop`, `mic.cancel` or `maxMs` (default and cap 120 000 ms, minimum 500). `levelHz` (10–60, rounded; default 25, other values are clamped) sets how often `mic.level` is sent; Voice asks for 60 |
| `mic.stop` | `id` | ends the recording and sends the clip |
| `mic.cancel` | `id` | throws the recording away, no answer |
| `mic.devices` | `id` | lists audio inputs |

| shell → app | fields | when |
| --- | --- | --- |
| `mic.pending` | `re` | at once for `mic.start` and `mic.devices`, so the app can tell a slow permission prompt from a shell that has no bridge |
| `mic.started` | `re`, `mime` | recording; then unsolicited `mic.level` |
| `mic.level` | `value` (raw RMS 0..1) | `levelHz` a second (25 unless asked) while recording; measured 58.8 Hz delivered for `levelHz: 60` in headless Chrome |
| `mic.clip` | `re`, `mime`, `audio` (base64), `durationMs`, `peak`, `reason` | once, after `mic.stop` (`stop`), at `maxMs` (`max`), when the window went to the background (`hidden`) or the person pressed the indicator (`user`) |
| `mic.devices` | `re`, `devices: [{id, label}]` | answer to `mic.devices` |
| `mic.error` | `re`, `name`, `message` | `name` is a DOMException name: `NotAllowedError` (no `device.microphone` declared or no Allow grant, the view is hidden, the window is in the background, or the person said no in the browser), `NotReadableError` (the microphone is already in use), `NotFoundError`, `AbortError` (the app was stopped, disabled or removed while recording) … |

Rules the shell enforces:

* Only an app whose manifest declares `device.microphone` **and** holds a live Allow grant for it is served (the grant is read from `GET /api/v1/apps/{id}` on every `mic.start` and `mic.devices`, so revoking it takes effect at the next use). Others get `mic.pending` then `mic.error NotAllowedError`.
* One recording at a time, in the whole shell. A second `mic.start` gets `NotReadableError`.
* Audio and levels go only to the frame that started the recording. `mic.stop`/`mic.cancel` from any other frame, or with another `id`, are ignored.
* While recording the island shows a red "Mic in use" indicator (press it to stop; the app receives `mic.clip` with `reason: "user"`).
* The shell lets go of the microphone when the frame unmounts, is reloaded (a new `hello` from the same window), or its app is stopped, disabled or uninstalled (`apps.changed`; the app gets `mic.error AbortError`), and when the window goes to the background (the clip so far is delivered, `reason: "hidden"`). A hidden frame (mounted only to answer a UI action) cannot start a recording.
* The recording is WebM/Opus where the browser supports it (`mime` says what it is).

### Island takeover (`topbar-island`, the Island app)

A view in the `topbar-island` slot is normally a small card in the top band. The **Island** app (`dev.mini.island`, view `bar`) presents the island's activities (§ 3.11) and may take over the whole top band (`bar`) or the whole content area (`stage`), for example while a voice session is on. v1 honours `island.mode` for that app id only (and for `dev.mini.voice-island` until it is migrated away, below); any other app's `island.mode` is dropped. The view stays mounted in the shell for as long as the app is installed and enabled, hidden in `rest`.

The island is not Voice's: the top band serves many things (D6). **Voice** (`dev.mini.voice`) owns the microphone, the session and the shortcut, and is the *provider* of the `voice.session` link; the Island app is a *consumer* that draws the voice surface (orb, words, controls). Neither needs the other: see "Without each other" below and [INTEGRATION.md](INTEGRATION.md).

Modes: `rest` (hidden, the normal band shows), `bar` (the iframe is the band: from the sidebar's right edge to the window's right edge, 48 px high), `stage` (the iframe covers everything right of the sidebar, from the window's top to its bottom; the bar is the stage's top strip). In `rest` the same frame is also the **dock**: it is placed over the band's centre slot at the size it asks for.

| message | fields | meaning |
| --- | --- | --- |
| app → shell `island.mode` | `id`, `mode` (`rest`\|`bar`\|`stage`) | ask for a mode. `mode: "bar"` from `rest` comes in, `stage` unfolds, `bar` from `stage` folds back, `rest` leaves. `mini.island.setMode()` in `@mini/sdk` |
| shell → app `island.mode` | `re?`, `mode`, `from`, `phase`, `reason?`, `durationMs`, `reduceMotion`, `bar`, `stage`, `safeLeft`, `chip` | `start`: the shell has moved the iframe's box and begins its animation now (`mode` is where it goes, `durationMs` how long). `end`: settled in `mode`. `refused`: nothing changed, `mode` is still in force and `reason` says why. `re` echoes the request `id` in the first answer; messages without `re` are the shell's own (a sync after the app reloaded: it sends `hello` and gets the current state without animation) |
| shell → app `island.state` | `v: 1`, `now`, `items: [PresentedActivity]`, `reduceMotion` | the ordered activities to show (§ 3.11 plus `key` = `appId/id`, `appId`, `appName`, `endedAt?`, `stale`, `legacy?`). Sent on every change and after the app's `hello`. Only to the presenter, only when it is the presenter |
| app → shell `island.dock` | `w`, `h` | the size the presenter wants in the band's centre (px; 0 = nothing to show; capped 560 × 440). `h` ≤ 48 is the pill; larger is the expanded card, which the shell backs with a scrim (a press on it sends the app `command island.collapse`). The shell places the frame over the band's `island-slot` |
| app → shell `island.act` | `op` (`action`\|`open`\|`dismiss`), `key`, `action?` | what the person did with an entry; routed to the owner as in § 3.11. Unknown keys and undeclared actions are ignored |
| app → shell `island.start` | | from any frame of the app (its `main` view's Start button): start a voice session (the shell asks Voice) |
| shell → app `command` | `voice.start {source}`, `voice.press {source}`, `voice.release`, `voice.escape`, `voice.mute`, `voice.end` | the Voice button in the island, the shortcut, the native menu `voice` and, while the island is up and the shell has the keyboard, Esc, ⇧⌘M and ⌘. |
| shell → app `command` | `voice.marks {since, marks, to?}` | Labs, Talk and point (`labs.talkpoint`, off by default): while Voice listens, the marks the person made in the window (numbered pins and areas, with pictures from Lasso's capture where the app shares one; a pin's picture carries `spot`, the pin's place in it), sent again on every change. Voice sends them with its words to the Agent's panel (`openView` with `attachments`); `to {instance, view: "panel"}` names an Agent `panel` view on screen, which Voice passes as the open's `instance` (the side panel stays the fallback). Shape and check: `@mini/types/talkPoint`; spec `docs/superpowers/specs/2026-12-09-talk-and-point-design.md` |

`bar` and `stage` are rectangles in window CSS pixels; `safeLeft` is how much of the bar's left edge the window's own controls (traffic lights) cover; `chip: {right, width}` is the part of the bar, measured from its right edge, where the shell draws the red "Mic in use" indicator. The app cannot hide or move that indicator and should keep the zone free. `visibility {visible}` is sent as usual: `false` in `rest` (the app should stop all animation), `true` otherwise.

Motion. `bar` ↔ `rest` is a 300 ms rise and fade in, 260 ms out. `bar` ↔ `stage` takes 540 ms on a critically damped curve (no overshoot): the iframe's box is the stage's box for the whole move and only its `clip-path` (an inset of the stage, from the bar strip to everything) is animated, on the compositor, so the iframe is never resized mid-flight; at the end the box swaps to the band (fold) or the clip is dropped (unfold). The app animates its own layers (night, orb, words) for the same `durationMs` from the `start` message, on the same curve (`criticallyDamped(u, 7.5)` in `@mini/sdk`). Asking for another mode mid-move retargets from the current position. With Reduce Motion the clip does not travel: durations are 160 ms and the app cross-fades (`reduceMotion: true`).

Native pages. Entering `stage` holds `occlude("voice-stage")` (see "Pop-ups over native pages") and waits two frames before the box covers them; the hold is released when the stage has folded away.

**Hidden background views.** A `topbar-island` view with `keepAlive: true` that is not the visible island is mounted as a 1 × 1 px frame that is *shown* (not `display: none`), so the browser still lets it record: a frame that is hidden cannot get microphone permission. Voice's `session` view is one. It paints nothing.

**Links used here** (declared in the manifests, negotiated and relayed by the shell; see [INTEGRATION.md](INTEGRATION.md)):

| link | provider | consumers | version | carries |
| --- | --- | --- | --- | --- |
| `voice.session` | Voice | Island, Voice's own `main` view | 1.0.0, feature `level-signal` | state: `{v, n, phase, face, muted, mode, engine, interim, heard, reply, replyKind, agent, error, speaking, status, text, soft, action, muteLabel, wake, engineLabel, history, shortcut}` (≤ 8 KB; readers ignore unknown fields and fill missing ones). Signal: `[level]`, one number 0..1, merged to one per animation frame (measured 58.3 Hz relayed for a 58.8 Hz source). Calls: `start`, `press`, `release`, `orb`, `done`, `mute`, `retry`, `end`, `stopSpeaking`, `say` |
| `island.activities` | Island, or the shell's built-in island | the shell | 1.0.0, features `actions`, `compact`, `expanded`, `voice-surface` | the `island.state` / `island.dock` / `island.act` messages above |

Link messages (all with `mini: 1`): app → shell `link.hello {link, role: "provider", version, features}` or `{link, role: "consumer", range, features}`, `link.bye`, `link.ping` (every 3 s; 10 s of silence is stale), `link.publish {link, kind: "state"|"signal", data}`, `link.call {id, link, name, args}`; shell → app `link.status {link, state: "up"|"down", peer?: {appId, version, features}, reason?}`, `link.data {link, kind, data}`, `link.result {re, ok, output?|error}`, and to a provider the commands `link.open`, `link.close`, `link.call`. `reason` is one of `no_provider`, `disabled`, `incompatible`, `missing_features`, `timeout`, `stopped`, `crashed`, `no_handler`, `refused`. Limits: state ≤ 8192 characters of JSON, signal 1–16 finite numbers, call args ≤ 4096, state publishes ≤ 150 a second, signals ≤ 1000 a second (merged to one per frame), calls ≤ 30 a second per frame, open and call time out after 2.5 s. Every message is validated by the shell (`@mini/sdk/link`) and dropped if malformed.

**Without each other.**

* *No Island app* (not installed, disabled, or silent for 10 s): the shell's built-in island presents the activities and shows "Listening" from the recording activity Voice also publishes (no transcript). Voice's own `main` view shows the session and a fallback indicator. Nothing else changes.
* *No Voice app*: the Island app hides its voice surface; activities are unaffected. The Voice button and shortcut show a toast, "Voice is not installed. Install Voice from the Library."
* *Older or newer versions*: link versions and features are negotiated; unknown message fields are ignored.

**Shortcut (configurable, D5).** The voice shortcut is the app setting `shortcut` of Voice, edited in Settings with a recorder. It is an accelerator string: modifiers `Mod` (⌘ on macOS, Ctrl elsewhere; the shell shows it as ⌘/Ctrl), `Ctrl`, `Alt`, `Shift`, `Super`, then one physical key code (`Space`, `KeyM`, `F9`, `Digit1`, …), joined with `+` (`Mod+Shift+Space`, `Ctrl+Alt+Shift+Super+KeyM`). **The default is `Mod+Shift+Space`**: no character is typed into a focused field. The old values (`Alt+Space`, `Ctrl+Space`, `Ctrl+Alt+Space`, `F9`) are still read; `Alt+Space`, the old default, is carried over by the migration as the new default because Option+Space types a non-breaking space on macOS. Rules (`@mini/sdk/shortcut`, the same in the recorder and the shell): a modifier is required except for F-keys; `F12` and the Windows Office-launcher chords (`Ctrl+Shift+Alt+Super` with W, T, Y, O, P, D, L, X, N or Space) are refused on Windows; chords that use the Win/Super key, or only Shift or only Option, are accepted with a warning. Four-modifier chords are allowed and no "Caps Lock as Hyper" remapping is offered. While the shell has the keyboard, key down sends `voice.press` and key up `voice.release` (hold to talk; a press shorter than 350 ms keeps listening).

Desktop (system-wide shortcut, VI4):

| direction | message | meaning |
| --- | --- | --- |
| shell → desktop | `{type: "shortcut.register", name: "voice", accelerator}` | (re)register the global shortcut (`accelerator` is `Control+Alt+Shift+Super+<code>` with only the modifiers that are on, e.g. `Super+Shift+Space`); sent on start and when the setting changes. The desktop replaces any earlier registration of `name` |
| desktop → shell | `window.__MINI_SHELL__.shortcut(name, "down"\|"up")` | the key went down / up, whichever app is in front. Key release is reported on macOS, Windows and X11, so hold-to-talk works system-wide there |
| desktop → shell | `window.__MINI_SHELL__.shortcutResult({name, ok, reason?})` | the registration failed (taken by another app, refused by the system): the shell reverts the setting to the last working one and shows a toast with `reason` |
| desktop → shell | `window.__MINI_SHELL__.globalShortcuts({supported, reason?})` | whether system-wide shortcuts can work. On a Wayland-only session registering succeeds but the key never fires, so the desktop reports `supported: false` and the shell tells the person; the in-window shortcut keeps working |

The shell passes the outcome to Voice as `command voice.shortcutStatus {accelerator, supported, reason?}`, and Voice publishes it, with whether the shortcut is registered, in the `voice.session` state (`shortcut: {accelerator, supported, registered, reason?}`) so its views can say "works only in this window".

**Migration from Voice Island.** `dev.mini.voice-island` is retired and its source is removed from the repository; a copy installed earlier still runs as before until it is migrated. The shell plans the migration once at startup (`ui/shell/src/state/islandMigration.ts`):

* Voice (with its `session` view) and Island (with `bar`) are both installed and enabled: the settings are carried over and Voice Island is removed.
* One or both are missing but in the catalog: one toast offers "Switch". Switching installs what is missing (an update if an old copy is there) accepting **only the capabilities Voice Island already held** (a package that asks for more is not installed and the person is told to use the Library), copies the settings, and removes Voice Island only after every step succeeded. Any failure leaves Voice Island in place and working.
* A new app that the person turned off, or one that is not in the catalog, ends the plan with nothing changed.

Settings: `wake`, `afterReply`, `autoSend`, `speakReplies`, `inputDevice`, `provider`, `language`, `voice`, `rate` keep their values (checked for type) and go to Voice. A `shortcut` the person chose is kept if the rules above accept it; the old default `Alt+Space` (it types a space on a Mac) becomes the new default `Mod+Shift+Space`. Until the migration has run the shell keeps honouring Voice Island's `island.mode`, so nothing stops working in between.

### Layout editing (decided 2026-11-19; `sdk/types/layoutEdit.ts`, `sdk/js/src/layoutEdit*.ts`, `ui/shell/src/state/layoutEdit.ts`)

A person customises the spacing, size, border, weight, order and visibility of regions of the whole window (spec: [design/layout-editor/DESIGN.md](design/layout-editor/DESIGN.md)). The store is the core setting `layoutEdit.v1` (`LayoutEditStore`: `enabled`, `workspaces`, `shell`, `apps[appId]`, `sites[origin]`), validated by `parseStore` on every read. Overrides are applied as one generated stylesheet keyed on region ids (`data-mini-region="…"` for named regions, `auto:<selector>` for ones found from the DOM). The SDK starts the runtime itself on `hello`/`init`; no manifest entry is needed. An app marks a subtree uneditable with `data-mini-region="off"`.

| direction | message | meaning |
| --- | --- | --- |
| shell → app `layoutEdit.apply` | `overrides` | the app's overrides in normal mode (sent after `init`, on every change, and after `exit`). Empty removes the sheet |
| shell → app `layoutEdit.enter` | `mode` (`ghost`\|`skeleton`), `scope` (`FrameScope`: `all`\|`none`\|`rect`, in the frame's own coordinates), `overrides` | start editing; the frame freezes and draws its own overlay |
| shell → app `layoutEdit.mode` / `scope` / `overrides` / `patch {id, patch}` / `select {id?}` / `exit` | | change the look, the scope or the draft; apply an inspector edit; select (omit `id` for nothing); stop editing |
| app → shell `layoutEdit.ready` | `supported: true` | sent after `init`; a frame that never answers is dimmed and left unedited while editing |
| app → shell `layoutEdit.selected` | `region: RegionInfo \| null` | the selection and its measurements, for the inspector (`owner` is the app id) |
| app → shell `layoutEdit.change` / `changes` | `{id, patch}` / `{changes: [{id, patch}]}` | an edit made in the frame; `changes` is one undo step (a reorder) |
| app → shell `layoutEdit.regions` | `count` | how many regions the frame found |
| app → shell `layoutEdit.key` | `combo` (`Mod+Shift+E` always, `Mod+Shift+L` in normal mode (toggles the Look panel, [design/quick-style/DESIGN.md](design/quick-style/DESIGN.md)), `Escape`, `Mod+Z`, `Mod+Shift+Z`, `Delete`, `Enter` while editing) | a key the shell owns, pressed while the app has focus |

The shell validates every `layoutEdit.*` message from a frame (`parseAppMessage`): region ids with `isRegionId`, patches clamped by `sanitizeOverride`, measurements finite and bounded, keys from the list above. The frame's edits are filed under the sending app's id, never one the frame names. Limits: 400 regions per app, 200 apps or sites, a store of at most 1.5 MB (the settings route accepts 2 MiB).

Native pages (the Browser app's websites, `sites[origin]`) are not iframes; the Browser relays through its existing `host.webview` `eval` path, with extra messages `layoutEdit.sites`, `layoutEdit.sitesWanted`, `layoutEdit.siteRevert` and `layoutEdit.page` between the shell and the first-party Browser app only. The route, the site key rule and the threat model are in [design/layout-editor/PHASE3.md](design/layout-editor/PHASE3.md).

Safety: the way back (⌘⇧E, the palette command "Revert layout to original", the toolbar) is never inside an editable region and ignores overrides; a stored override that would hide a region holding it is ignored.

## 6. Worker (`worker.js`, headless)

```js
// worker.js — runs in the host's QuickJS runtime
export default {
  async "notes.create.v1"(input, ctx) {
    const list = (await ctx.cap("storage.kv", "get", { key: "notes" })).value ?? [];
    const id = "n_" + Date.now();
    list.push({ id, text: input.text, at: Date.now() });
    await ctx.cap("storage.kv", "set", { key: "notes", value: list });
    ctx.log("created", id);
    return { id };
  },
};
```

`ctx`: `{ actor, context, task, cap(capability, op, args) → Promise, invoke(action, input) → Promise, log(...), settings }`. `ctx.settings` is the person's saved app settings merged over the manifest defaults (`secret` settings included; see `HostEnv::app_settings`), read when the call starts. Limits: 30 s per call (configurable per action up to 10 min), 64 MB heap, no direct network or filesystem — only through `ctx.cap`. Long-running work (agent runs) uses `ctx.cap("notify", …)` for progress and stores state in `storage.kv`.

`ctx.cap` passes capability results through unchanged (`storage.kv/get` → `{value}`, not the bare value). A streaming op (e.g. `model/complete`) resolves to an **array of chunks**. Host errors reject with an `Error` carrying `code` (a § 8 code) and `detail`. `ctx.invoke` resolves to the action's output; a denial rejects with the error `code`; if the person has not decided within the call's remaining time (waits at most 120 s) it rejects with `code: "timeout"` and `detail.request` (the request id, for `actions.invoke/wait`).

### Worker globals

A worker runs in QuickJS with no DOM and no network of its own. The host provides: `console`, `setTimeout`/`clearTimeout`/`queueMicrotask` (bounded by the call's deadline), `AbortController`, `TextEncoder`/`TextDecoder`, `crypto.randomUUID` and `crypto.getRandomValues`, and `Intl`. The `Intl` object is a small shim (`crates/mini-runtime/src/intl.js`), not ICU:

- `Intl.DateTimeFormat`, `Intl.NumberFormat` and `Intl.Collator` work in English only (`en-US`, `en-GB`; any other locale tag resolves to `en-US`). `Date.prototype.toLocaleString`, `toLocaleDateString`, `toLocaleTimeString`, `Number.prototype.toLocaleString` and `String.prototype.localeCompare` go through them and honour `timeZone`.
- Time zones are answered from the IANA database bundled in the program (the `jiff` crate), never from the machine's own zone files, so a zone gives the same answer on every platform. A name that is not an IANA zone throws `RangeError`, as in Node. The default zone is the host's.
- `Intl.Segmenter`, `PluralRules`, `RelativeTimeFormat`, `ListFormat` and `DisplayNames` do not exist (`typeof` is `undefined`). An option the shim does not implement (compact notation, `ignorePunctuation`, other calendars or numbering systems, ...) throws a `RangeError` naming it, instead of answering differently.
- Known differences from Node (ICU): short zone names are kept for the US zones and a few European ones (`EST`, `PDT`, `GMT`, `BST`, `CET`); other zones come out as `GMT+5:30`-style offsets (Node prints names such as `IST` only for some); collation is an ICU-root approximation for Latin text, so letters such as `æ`, `ß`, `ø`, `Ǆ`, final sigma, emoji and non-ASCII digits order differently, and `sensitivity: "base"` treats them by their code point. Ordering of ASCII letters, digits, `numeric: true`, `caseFirst` and accents (`e`, `é`) matches.
- Adding more of `Intl` is a host change. Ask through `docs/CHANGE_REQUESTS.md`.

## 7. Events (WebSocket `GET /api/v1/events`)

Server → client JSON: `{ "type": "...", "at": ms, ...payload }`.

| type | payload | notes |
| --- | --- | --- |
| `hello` | `{actor}` | first frame, every client |
| `events.lagged` | `{missed}` | the client fell behind; refetch state |
| `context.changed` | `{context}` | active context switched or its workspace was deleted |
| `contexts.changed` | `{workspace, deleted?}` | local workspaces changed |
| `apps.changed` | `{appId, change: installed\|uninstalled\|enabled\|disabled\|stopped}` | `stopped` after `POST /api/v1/apps/{id}/stop` |
| `install.review` | `{review}` | an install needs review, also when started from the CLI. The shell offers a review no window of its own started with a toast and the same review dialog the Library uses |
| `app.settings` | `{appId, settings}` | app-scoped |
| `settings.changed` | `{keys}` | core settings |
| `models.changed` | `{provider, deleted?}` | the shell bumps `modelsTick`; Settings › Models reloads |
| `rules.changed` | `{rule}` | the shell bumps `rulesTick`; the rules page reloads |
| `mcp.changed` | `{server?, deleted?}` | an MCP server was added, changed or removed (CLI, another window, an agent); `mcpTick` |
| `sidebar.changed` | `{appId, workspace}` | an app published sidebar entries (§ 3.4); the shell refetches them |
| `schedule.fired` · `schedule.paused` | `{id, status, at}` · `{appId, id, reason}` (§ 3.3) | app-scoped; for the app that set the schedule (`schedule.removed` is an activity row, not an event) |
| `status` | `{appId, item}` | from `notify/status` (§ 5, status items); app-scoped; the shell redraws the top band |
| `vault.status` | `{locked}` | the shell keeps `vaultLocked` and bumps `vaultTick` |
| `catalog.changed` | `{workspace, installed, suggested}` | |
| `portal.status` | `{account, portalUrl?, status: online\|offline\|signed_out\|removed}` | |
| `request.created` · `request.decided` · `request.updated` | `{request}` | `request.updated`: a pending request changed in place (a vouch count on a stained call). |
| `activity.appended` | `{activity}` | |
| `view.open` | `{appId, version, viewId, slot, params, by}`; for `appId: "core"`: `{appId, viewId, params, by}` | `slot: "window"` makes the shell open a pop-out window `/?pop=<appId>/<viewId>&params=<json>`: works in `mini serve` (any browser); the desktop shell's `window.open` is not handled yet (needs code in `mini-desktop`) |
| `action.ui_invoke` | `{invocation, appId, action, input, actor, context, task?, view?}` | app-scoped; answer with `POST /api/v1/actions/ui-result` |
| `island` | `{appId, state, text, progress}` | from `notify/island` (the old call, still supported: shown as the activity `@island`, § 3.11). The host takes any `state` of 1–32 chars and `progress` as a fraction 0..1 (or null). The shell understands `needs`, `listening`, `working`, `done`, `admin`, `rest` (clears the app's entry) plus a few aliases (`running`, `complete`, `idle` …); anything else shows as `working`. The shell also accepts `progress` as a percent (> 1) or `{done, total}` |
| `island.activity` | `{v, appId, op: start\|update\|end, id, activity?, patch?, final?, dismissAfterMs?}` | from `notify/activity` (§ 3.11); app-scoped. The host validates and normalises; the shell keeps the registry |
| `toast` | `{appId, text, action, undo?, view?, deliver?}` | from `notify/toast`; `action` is the button label or null. `undo: {action, input?}` (a click invokes that action as the person through the normal dispatcher; `action` must be an action the posting app declares itself, another app's is `forbidden` with `detail.reason: "undo_action_not_own"`) and `view: {appId, viewId?, slot?, params?}` (a click opens it) are passed through from the same-named `notify/toast` arguments; `view.appId` is the caller's (another app's is `forbidden`), `input` and `params` are at most 8 KB |
| `badge` | `{appId, count}` | also persisted in kv `core:badges`/`<appId>` |
| `pty.exit` | `{id, exitCode}` | for apps that own a terminal (the terminal app reads it on its `/ws/pty/{id}` socket); the shell has no listener, it refreshes `sessions.changed` instead |
| `sessions.changed` | `{appId?}` | a terminal started or ended: refetch `GET /api/v1/sessions` |
| `webview.event` | § 3.1 | desktop only, app-scoped |
| `service.exited` | `{appId, id, code, signal, expected}` | app-scoped (§ 3.5); for the app that owns the helper (`mini.on("service.exited")`), the shell has no listener |
| `background.changed` | `{what: service\|schedule\|work}` | a background count may have moved: a helper started or exited, a schedule was set, removed, switched on or off, or background work was switched on, off, paused or resumed. Host-wide and names no app; apps can't subscribe. The desktop's icon-menu snapshot re-reads on it |
| `webview.frame` | `{id, seq, mime, data, width, height, scale}` | app-scoped, off-screen engine pages (§ 3.6) |
| `engine.progress` | `{id, phase, received, total, error?}` | engine artifact downloads (§ 3.6) |
| `engine.changed` | `{from, to}` | `browser.engine` switched (§ 3.6) |

Not emitted by the host today: `view.move`, `view.close`, `run.updated`.

Visibility: the shell and CLI tokens get every event; an app token (or agent run) gets events tagged with its own `appId` (`island`, `island.activity`, `toast`, `badge`, `app.settings`, `action.ui_invoke`, `webview.event`), `context.changed`, and request events whose actor is that app or its runs; an external agent gets `context.changed`, `apps.changed` and its own request events.

## 8. Errors

`{ "error": { "code": "...", "message": "...", "detail"?: {} } }` with codes: `unauthenticated`, `forbidden`, `not_found`, `invalid_input`, `capability_not_declared`, `capability_not_granted`, `denied_by_rule`, `request_expired`, `request_denied`, `conflict`, `unsupported_role`, `worker_error`, `timeout`, `upstream_error`, `internal`.

## Data forward-compatibility (one version)

Version N+1 may change stored app data only additively relative to version N. It may add keys and fields. Every key or field N reads must keep its name and JSON type. N must ignore unknown keys and fields so it can read data written by N+1 after a rollback or downgrade.

Release tests should pass representative N+1 writes and N’s required JSON pointers and types to `mini_contract::data_compat::check_read_fields`, then read those writes with N’s reader. The checker reports missing and retyped values in the supplied samples. A rename appears as a missing old field. Value semantics and reader behavior require reader tests.
