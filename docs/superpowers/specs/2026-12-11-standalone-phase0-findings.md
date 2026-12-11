# Standalone single-app products — phase 0 findings

Spec: `docs/superpowers/specs/2026-12-11-standalone-products-design.md`
Plan: `docs/superpowers/plans/2026-12-11-standalone-products-phase-0.md`

All `file:line` references are to branch `spike/standalone-phase0`, cut from commit `9177d8935`.
Line numbers in the main checkout differ while its in-flight refactor is uncommitted.

Each section follows this shape:

```markdown
## N. <question>
- Method: <what was run>
- Result: <what happened, with file:line or command output>
- Decision: <go | go with change | no-go> — <one line>
- Changes to the spec: <none | exact section and new text>
```

## 1. Can an app be present but not launchable, and where does "consent required" hook in?

- Method: new host test `disabled_app_stays_listed_and_its_token_request_is_pinned`
  (`crates/mini-host/tests/host.rs`). It installs a one-view package, turns it off with
  `POST /api/v1/apps/{id}/disable`, reads `GET /api/v1/apps` as the shell, then asks for a frame token with
  `POST /api/v1/apps/{id}/token`. Run with
  `cargo test -p mini-host --test host disabled_app_stays_listed -- --nocapture`: 1 passed.
- Result:
  - The turned-off app is still listed for the shell, with `enabled: false` and its full manifest
    (`manifest.entry.ui` and `manifest.views[0].id` both asserted). `list_apps` returns every row and only trims
    fields for overview readers (`crates/mini-host/src/api.rs:660-674`).
  - The launcher already hides it: `launchable` keeps only rows with `a.enabled`
    (`ui/shell/src/state/store.ts:281-283`).
  - The shell cannot get a frame token for it: `403`, code `forbidden`, message
    `"dev.test.dormant is turned off."` (`crates/mini-host/src/api.rs:953-955`).
  - Its actions do not run either: `find_action` skips apps that are not enabled
    (`crates/mini-host/src/dispatch.rs:914-916`). Read in code, not exercised by the test.
- Decision: go with change — today's `enabled: false` is "off", not "capability only". It keeps the row and the
  manifest visible, but it refuses both the frame token and every action, so it cannot carry the dormant state.
  Phase 1 needs the separate `activation` value the spec already describes, with `enabled` left meaning what it
  means today.
- Changes to the spec: section 6 "Capability and UI sharing", add after the sentence that introduces the
  activation column: "Activation is a new field beside `enabled`, not a reuse of it. A package that is turned off
  is refused a frame token (`api.rs:953`) and its actions are skipped (`dispatch.rs:914`). A capability-level
  package stays `enabled: true`; the launcher filter (`store.ts:283`) and the Library add an activation check, and
  the two host checks stay as they are." The "consent required" result hooks in at `find_action`
  (`dispatch.rs:911`), which is where a provider is chosen for an action id and where a dormant provider would
  be found.

## 2. Do Browser's agent actions run without the Browser ever being shown?

- Method: the desktop app (`target/debug/mini`, a debug build of this branch) on a scratch profile with only
  Browser and Agent installed, and the Browser view never opened. Actions were sent to
  `POST /api/v1/actions/invoke` with the shell token from the profile's `runtime.json`, and the screen was
  captured after each one. The driver script lived in a temp folder and is not in the repository.
- Result (run): every action ran, and no capture showed the Browser view.

  | Action | Result |
  |---|---|
  | `browser.open.v1` with `https://example.com` | 200. A tab opened and loaded "Example Domain" |
  | `browser.tabs.list.v1` | 200. Lists the tab |
  | `browser.navigate.v1` | 200 in about 0.7 s |
  | `browser.read.v1` | 200. Returns the page text |
  | `browser.snapshot.v1` | 200. Returns the outline with element refs |
  | `browser.click.v1` on the "Learn more" link's ref | 200 in about 1.2 s. The tab moved to `iana.org/help/example-domains` |

  Opening Browser afterwards showed the tabs those actions had made.
- Result (run), two refusals:
  - The very first `browser.open.v1`, sent right after the install finished, came back 404 `not_found`: "This
    view does not handle browser.open.v1." The same call seconds later returned 200. In six restarts of the
    desktop, with the first call sent 5 s after the host answered (three `open`, three `navigate`), all six
    returned 200. So there is a short window in which the hidden view is mounted but has not yet registered its
    handlers. Its length was not measured, and no call was sent sooner than 5 s after a restart.
  - `browser.read.v1` and `browser.snapshot.v1` before any navigate came back 404: "No agent tab is open yet.
    Call browser.navigate.v1 first." That is the app's own answer and is correct.
- Result (read): why it works, and the size of the seam.
  - `apps/browser/manifest.json` declares 31 actions (the plan says 28; main has added three). 21 declare
    `"handler": "ui"`, so they run in the Browser's view. The shell mounts that view hidden when an action needs
    it (`ui/shell/src/frame/uiInvoke.ts`).
  - `apps/browser/src/agent.ts` imports 12 modules (lines 4-16). None of them, directly or one level down,
    imports anything under `apps/browser/src/ui/`. There is no seam to cut.
  - Sorted by what they do, 26 of the 31 are things another app may sensibly ask for. Five only mean something
    inside the Browser's own view: `browser.tab.new.v1`, `browser.reader.toggle.v1`, `browser.widget.tabs.v1`,
    `browser.widget.recent.v1` and `browser.snooze.wake.v1`.
- Not checked: `browser.screenshot.v1`. A page capture through `host.webview/capture` failed in this debug build
  (section 3), so the screenshot action may fail the same way outside a packaged app.
- Decision: go with change — Browser's actions already run with its view never shown, so phase 1 needs no
  separate headless entry and no refactor of `agent.ts`. The change: a call that arrives before the hidden view
  has registered its handlers gets a 404, and the host should wait for the view or retry once.
- Changes to the spec: section 6 "Capability and UI sharing", "Running actions", add: "Run in phase 0 (findings,
  section 2): with the Browser view never shown, open, navigate, read, snapshot and click all ran through the
  hidden mount. A call that arrives before the hidden view has registered its handlers is answered 404; the host
  waits for the view or retries once." In "Risks and open items", the item "whether the Browser's agent action
  handlers are available without rendering its main UI" moves to "Constraints found in the code" as verified.
  In the phase 0 spike list, "The Browser action set and the size of the `pages.ts` seam" is answered: 26 of 31
  actions, and no seam.

## 3. Can a Browser page be shown inside the Agent's view?

- Method: the same desktop and profile as section 2. The plan's throwaway prototype (`__embedSpike` and
  `WatchSpike`) was not written. The host's native-page calls (`POST /api/v1/cap/host.webview/*`) were driven
  directly instead, with frame tokens asked for through `POST /api/v1/apps/{id}/token` using the shell token.
  That exercises the same host layer and adds no code. The screen was captured after each step.
- Result (run):

  | Step | Result |
  |---|---|
  | Browser, with its own token, sets bounds on its page and shows it while Agent's Run view is in front | 200. The page is drawn in that rectangle, over Agent's view |
  | Agent asks for the list of native pages | 403 `capability_not_declared`: "Agent did not declare host.webview in its manifest." |
  | A Browser token for one view instance moves a page owned by another | 403 `forbidden`: "That page belongs to another view instance." |
  | `adopt`, with a Browser token tied to Agent's view instance | 200, `adopted: true`. After it only that token can move the page |
  | The view under the page is changed from Run to Tasks | The page stays where it was and covers the new view. Nothing hides it |
  | Agent's view is popped out to its own window | The page stays in the main window |
  | `adopt`, with a Browser token naming Agent's popped-out window | 403 `forbidden`: "That window belongs to another app." |
  | `adopt` with a Browser token naming a second pop-out window id | 200, `adopted: false`. The page did not move. The code's reason for this case is `cross_window` (`crates/mini-desktop/src/registry.rs:237`) |
  | `create`, with a Browser token naming Agent's popped-out window | 403 `forbidden`: "That window belongs to another app." |
  | `capture` of the page | 500: "The capture is not a PNG." in this debug build |

- What this shows. The native layer can already draw a provider's page in any rectangle of the main window,
  whichever view is in front. A page is tied to an app and a view instance, and only the shell can issue a
  token for that pair. Three things do not exist: a way for a consumer to ask for a provider's page, any tie
  between the page and the consumer's rectangle once it is placed, and a move to another window.
- Not checked: resizing the window and scrolling the consumer's view under the page, and a consumer menu opened
  over the page. The view change above already shows the page does not follow its surroundings.
- Decision: go with change — embedding is feasible on the native-page layer that exists, and the missing part is
  a broker in the host, not in the shell alone. The broker has to: (1) accept a consumer's request for a
  provider's page in a rectangle; (2) create or adopt the page for the provider under the consumer's view
  instance; (3) keep the page's bounds and visibility in step with the consumer's frame, hiding it when the view
  changes or something is drawn over it; (4) refuse a popped-out consumer, or create the page again in that
  window, since a page cannot cross windows.
- Changes to the spec: section 6 "Capability and UI sharing", "Showing UI parts", add: "Run in phase 0 (findings,
  section 3): the host already draws a provider's native page in a rectangle of another app's view, but only for
  the provider, and the page neither follows the consumer's view nor moves to a popped-out window. The broker is
  therefore host-side: it places the page for the provider under the consumer's view instance, keeps its bounds
  and visibility in step with the consumer's frame, and refuses a popped-out consumer in the first version." In
  the phase 0 spike list, the embed bullet is answered: it can be placed, and it does not survive a pop-out.

## 4. Can two branded bundles share one profile's keychain and permissions?

- Method: one debug build of the binary, copied into throwaway app bundles in a temp folder. Each was signed
  with a throwaway self-signed identity ("Mini Spike Probe") kept in its own temporary keychain. The release
  signing identity was not used or changed. Each bundle was opened on scratch profiles with the real login
  keychain as the key store, except where noted. Afterwards the two keychain items the probe created, the
  temporary keychain, the bundles and their registrations were removed, and that was checked.

  | Bundle | Name shown | Identifier |
  |---|---|---|
  | A | Spike Workspace | `dev.mini.Mini` |
  | B | Spike Browser | `dev.mini.spike.browser` |
  | C | Spike Browser | `dev.mini.Mini` |
  | D | Spike Browser | a launcher with its own identifier, whose executable starts A |

- Result (run):

  | # | What was done | What happened |
  |---|---|---|
  | K1 | A creates a profile and quits. B opens it | macOS asks: "Spike Browser wants to use your confidential information stored in "Mini data protection key" in your keychain", with a field for the login keychain password and Always Allow, Deny, Allow. B does not start until it is answered: no `runtime.json` after 50 s, when it was stopped. A then opened the same profile again in about 1 s |
  | K2 | Always Allow, then B again | Not run. The prompt needs the login password typed by a person |
  | K3 | A creates a fresh profile and quits. C opens it | No prompt. Up in about 1 s |
  | K4 | The same identifier in a rebuilt binary | Not run as a rebuild. C is a separately signed copy with A's identifier and certificate, which is what the item's access rule names (`crates/mini-seal/src/osstore/macos.rs`, header comment) |
  | D1 | A is running. C is opened on the same profile | C logs "Mini is already running on this profile; asked it to show its window" and exits 0. One window, owned by Spike Workspace |
  | D | The launcher is opened with nothing running, then again | The app that comes up is A: identifier `dev.mini.Mini`, name Spike Workspace. No keychain prompt. The second open logs the same "already running" line |
  | N1 | Notifications turned on in A | macOS's permission banner reads "“Mini Platform” Notifications". That is the installed app that owns `dev.mini.Mini` on this Mac, not the bundle that asked |
  | N1 | Notifications turned on in B (file key store, to get past K1) | No banner was captured. The host logged "Notifications are not allowed for this application" and the test notification was not delivered. The cause was not established |
  | M1 | Microphone | Not run. It needs a person to start voice and answer the prompt |
  | G1 | A quarantined copy of C is opened | "“Spike Browser” Not Opened. Apple could not verify “Spike Browser” is free of malware that may harm your Mac or compromise your privacy", with Move to Trash and Done. `spctl` rejects A, B, C and the installed Mini Platform alike |

  The menu bar showed each bundle's own name while that bundle was the running app.
- What this shows.
  - The keychain item follows the identifier and the certificate, not the name. Same identifier: silent. A
    different identifier: a password prompt that blocks start-up.
  - macOS treats two bundles with one identifier as one app. A permission prompt named the wrong one.
  - A launcher shares everything, because the app that runs is the shared one. The product's own name is on the
    icon the person clicks and nowhere else: the menu bar, the Dock and permission prompts show the shared app.
  - A self-signed download is refused by Gatekeeper whatever it is called.
- Decision: go with change — launchers over one shared core app, which is the owner's first preference
  ("Planning answers", OS identity fallback). It opens a shared profile with no prompt and the second launch
  already hands off. The change to what was assumed: per-product naming stops at the launcher's icon. While
  running, every product is the shared core app to macOS, so the core app needs a name that fits all of them.
  Same-identifier bundles are ruled out by the notification result. Per-product identifiers stay the fallback:
  each product keeps its own name everywhere, and each asks for the login keychain password the first time it
  opens a profile another product created.
- Changes to the spec: "Risks and open items", replace the "OS identity (open, settled by the phase 0 spike)"
  item with the result above. In the phase 0 spike list, the macOS bullet is answered, with microphone and
  camera prompts marked as not exercised.

## 5. What breaks when Browser, Agent or Canvas is the only app installed?

Status: script half done. The on-screen half (plan step 4: open each app in a desktop build on the alone profile
and use each sibling feature once) has not been run; it needs a person at the screen.

- Method: three things, in order of strength.
  1. Run: `python3 tools/portal-drill/alone.py "$(mktemp -d)" target/debug/mini <app>` for each app. It starts
     `mini serve` on a fresh profile, installs exactly that app from the embedded catalogue, and compares the
     actions the manifest declares with what `GET /api/v1/actions` lists.
  2. Run: a one-off probe (not committed) that installs the app alone, takes an app token
     (`POST /api/v1/apps/{id}/token`), and asks the host for each sibling the app's source names:
     `POST /api/v1/views/open` and `POST /api/v1/actions/invoke`.
  3. Read: every `dev.mini.*` id other than its own in `apps/<app>/src` (tests excluded), and the shell code an
     app-sent open passes through.
- Result (run): all three boot alone with nothing missing, no other app installed and no action from elsewhere.

  | App | Apps listed | Actions declared | Actions listed | Missing |
  |---|---|---|---|---|
  | `dev.mini.browser` | 1 | 28 | 28 | none |
  | `dev.mini.agent` | 1 | 32 | 32 | none |
  | `dev.mini.canvas` | 1 | 1 | 1 | none |

- Result (run): every reach for an absent sibling is refused by the host with 404 `not_found`; nothing hangs.
  - Opening a sibling's view returns `That app is not installed here.` (Browser asking for Recipes, Editor,
    Agent; Agent asking for Recipes, Editor, Terminal, Browser).
  - Calling a sibling's action returns `No installed app provides <action> here.` (`voice.speak.v1` from
    Browser; `terminal.start.v1` and `browser.open.v1` from Agent). The text comes from `dispatch.rs:933`.
  - With Browser alone, `GET /api/v1/intents` lists one handler, `open.url`. There is no handler for
    `ask.agent` or `create.note`.
- Result (read, not seen on screen): where each reference sits and what the code does with the refusal.

  | App | Reference | Feature | With the sibling absent |
  |---|---|---|---|
  | Browser | `integrations.ts:16` | Summarise page (Recipes) | shell warn toast |
  | Browser | `integrations.ts:26` | Send selection to Editor | shell warn toast |
  | Browser | `ui/Main.tsx:386` | Open the Agent panel | shell warn toast |
  | Browser | `integrations.ts:23` | Read aloud (`voice.speak.v1`) | toast "Voice is unavailable right now." |
  | Browser | `integrations.ts:28-30` | Ask about page, save a note (intents) | toast, fallback text "No app is available for this action." |
  | Agent | `ui/BotStudio.tsx:1281-1283`, `ui/RunView.tsx:111` | Open in Recipes | shell warn toast |
  | Agent | `ui/common.tsx:47` | Open a file in Editor | shell warn toast |
  | Agent | `ui/controller.ts:3334-3335` | Open Terminal here | shell warn toast, then the chat's error line "Could not open a terminal: …" |
  | Agent | `ui/controller.ts:3883` | Take over a run's browser tab | only reached when a run holds a tab id, so not without Browser |
  | Agent | `core/loop.ts:215`, `263`, `277`, `2071` | Web tools | none are offered; the tool list is built from what is installed |
  | Canvas | none | | |

  The shell toast comes from `ui/shell/src/frame/AppFrame.tsx:284-285`: an app-sent open of another app goes to
  the host, and a refusal is shown as `toast(explain(e))`. The exact words on screen are not confirmed.
  The remaining ids in the Agent's source are not outgoing dependencies. `worker.ts:123` (Voice),
  `worker.ts:165` (Recipes) and `worker.ts:1470` (Teamboard) name callers the Agent accepts.
  `core/team-turn.ts:94` labels an action the Agent answers itself (`team-turn.ts:100-106`) with the id
  `dev.mini.teamforum`. `ui/WorkView.tsx:101` and `core/work.ts:137` use `dev.mini.capital` as example text.
  Browser's engine ids appear only in its test files.
- Not checked: whether the menu entries and buttons behind these references are still shown when the sibling is
  absent, the toast wording, and console errors. All three belong to the on-screen half.
- Decision: go with change — nothing stops any of the three from starting alone, and every sibling reach ends in
  a refusal the person is told about. The change is that 11 call sites (5 in Browser, 6 in Agent) offer a feature
  that can only fail, and Agent alone has no web tools at all. The twelfth reference, `ui/controller.ts:3883`,
  cannot be reached without Browser.
- Changes to the spec: "Standalone readiness", add under the table: "Alone, Browser has 5 call sites and Agent 6
  that reach for an app that is not installed (phase 0 findings, section 5). Phase 2 hides each entry when its
  target is absent. Phase 3 replaces the hidden entry with the 'included, turned on for <product>' consent step
  where the target ships as a capability." Section 6 "Capability and UI sharing", add: "The host already answers
  an absent provider with `not_found` at `dispatch.rs:933`. 'Consent required' is a second answer at the same
  place, for a provider that is installed at capability level but not yet allowed for this consumer."

## 6. Does live collaboration work through a free tunnel to a Local Portal?

- Method: `python3 tools/portal-drill/tunnel_collab.py "$(mktemp -d)" target/debug/mini <cloudflared>`, four
  runs. Host A starts a Local Portal on `127.0.0.1:7429` and uses it by that address. A free quick tunnel
  (`cloudflared tunnel --url`) gives it a public address, and host B joins by that address with A's invite. A
  writes 20 entries to a `dev.mini.canvas` room one second apart; the connector is paused for 15 s during entries
  11-15, then stopped and started again before a 21st. B re-reads the room every 0.25 s. From the second run on,
  a listener on each host's shell socket (`/api/v1/events`) records what the host pushes unasked; host A, on
  loopback, is the control.
- Result, what works: all 20 entries reached B in every run. A re-read through the tunnel took a median of 203 to
  612 ms across the four runs. Sign-up by invite, room reads and room writes all pass through the tunnel.
- Result, live updates do not arrive. The public address answers the event feed with `200` and
  `text/event-stream` and then sends nothing: 0 bytes in 12 s, against 1480 bytes for the same request on
  loopback. In the run with both listeners, host A pushed 44 `portal.collab.ops` and 22 `portal.event` to its
  shell, one batch per write. Host B pushed none in any of the three runs that listened. The host only falls back to its
  5-second poll when the feed is refused (`portal.rs:1352`, `:1535`, `:874`); a feed that is accepted and silent is
  waited on with no time limit (`portal.rs:1509`). The room driver in the SDK updates on `portal.collab.ops`
  (`sdk/js/src/collab.ts:885`). Its timers fire after the app's own writes (`:599`) and after errors (`:817`),
  not on a schedule, so a joiner who only watches has nothing that would fetch the other person's edits.
- Result, a dropped link: during the 15 s pause B's reads failed (time-outs, then Cloudflare `530`) and B saw
  none of entries 11-15. They appeared 6.4 to 15.6 s after the connector resumed. Nothing was lost and A never
  noticed, because A writes by loopback.
- Result, a restarted connector: the public address changed every time, and B never got entry 21. B's account
  still points at the old address, which answers `530`.
- The three facts the plan asks for. Sync path: `sse=no`, and B did not fall back to polling either. Invite link:
  the invite came back with a token and `url: None`; the link is built from the Portal's public address
  (`mini-portal/src/service/orgs.rs:577`), and `local_portal.rs:171-180` starts the Portal without one.
  Connector: not on this Mac's PATH or in the search paths (`relay/bootstrap.rs:48`). I downloaded the pinned
  release 2026.11.0 by hand; its SHA-256 is the one pinned in `bootstrap.rs`. `ensure_cloudflared`
  (`relay/bootstrap.rs:18`) does the same download, but only the relay gateway calls it (`relay/mod.rs:260`).
- Not checked: Canvas on screen on host B. The absence of pushes is measured at the host's shell socket, and the
  SDK reading is from source. A named tunnel was not tried.
- Decision: go with change — a free tunnel carries sign-up, reads and writes, and loses nothing over a short
  drop. It does not carry live updates, the invite has no link to share, and the address dies with the
  connector. Sharing from a Local Portal needs four pieces of work before it can be offered.
- Changes to the spec: in the phase 0 spike list, the bullet "Collaboration through the tunnel" is answered and
  comes out. Section 7 "Canvas track", add: "Measured in phase 0 (findings, section 6): a quick tunnel carries
  reads and writes but no live updates, and its address changes on every start. The Canvas track therefore
  includes: (1) the host treats an event feed that stays silent after opening as unsupported and
  polls; (2) starting a share passes the public address to the Local Portal so invites carry a link; (3) the
  share action fetches the connector the way the relay gateway does; (4) the share screen says the link ends
  when sharing stops, and a joiner whose link has died is told so rather than shown errors. With (1) a joiner
  sees edits up to 5 s late at the default poll spacing. A named tunnel on a Cloudflare account is the later
  option for a stable address and live updates; it was not tested."

## 7. What must be added so that launching a second product opens it in the running host?

- Method: read the code path from a second process start to the running window, at this branch's commit. Nothing
  was run; the lock refusal itself is covered by the existing test
  `one_host_owns_a_profile_through_shutdown` (`crates/mini-host/tests/profile_lock.rs:4-10`).
- Result:
  - **The sending half does not exist.** A second desktop process goes `main` → `desktop()`
    (`crates/mini/src/main.rs:265-271`) → `builder.build()` (`crates/mini-desktop/src/app.rs:371`) →
    `ProfileLock::acquire` (`crates/mini-host/src/lib.rs:243`, `388-394`), which fails with
    "This Mini profile is already in use by another Host". `main` prints that and exits with status 1
    (`crates/mini/src/main.rs:88-92`). Nothing in the repository calls `POST /api/v1/background/open`; the only
    mentions are its route, its module comment and `docs/HOST_API.md:207`, which describes it as "what a second
    launch does".
  - **The receiving half exists.** `POST /api/v1/background/open` (`crates/mini-host/src/background.rs:312`,
    handler `324-328`) → `request_open` (`248-250`) → a `broadcast` channel of `()` → `open_requests`
    (`243-245`) → the desktop watcher (`crates/mini-desktop/src/bgrun.rs:67`, `91-94`) →
    `UserEvent::OpenRequest` (`crates/mini-desktop/src/app.rs:237`, handled at `1056`) → `bgrt.open`
    (`bgrun.rs:195-198`), which shows the Dock icon and focuses the main window.
  - **It carries no payload.** The channel type is `()`, so the running host learns only "show a window": not
    which product asked, and no link or file to open.
  - **macOS, same bundle:** opening the same app again does not start a second process; the running one gets
    `Event::Reopen` (`app.rs:1059-1062`). A second bundle with its own id is a separate app to the OS, so it
    does start a second process and reaches the lock.
  - **How a second process can authenticate:** `runtime.json` in the profile folder holds `port`, `pid`,
    `shellToken` and `cliToken` (`lib.rs:769-770`, read by `read_runtime` at `804-808`). The file is written
    with mode `0600` (`lib.rs:776-789`) and removed on shutdown (`lib.rs:621`). The CLI already uses it this way
    (`crates/mini/src/main.rs:476-482`), and the open route accepts the CLI token (`need_sc`,
    `crates/mini-host/src/auth.rs:51-57`).
  - **Version check:** `runtime.json` has no version, build or edition field. `GET /api/v1/status` returns
    `version`, `api` (`HOST_API_VERSION`) and `shellBuild` (`crates/mini-host/src/api.rs:186-197`), so a second
    binary can compare versions over HTTP before it hands off. `RuntimeInfo` does not reject unknown fields
    (`lib.rs:794-802`), so adding fields to the file does not break an older reader.
- Decision: go with change. The handoff is new work on the sending side and a payload change on the receiving
  side, not an extension of something a second launch already does. It is small: the route, the channel, the
  event and the window-focus call are all in place.
- What phase 1 adds:
  1. On the lock error, the second process reads `runtime.json`, calls `GET /api/v1/status` with the CLI token,
     and refuses with a clear message if `api` differs from its own `HOST_API_VERSION`.
  2. It then sends `POST /api/v1/background/open` with this body, and exits 0:

     ```rust
     pub struct OpenRequest { pub edition: String, pub target: Option<OpenTarget> }
     pub enum OpenTarget { Url(String), File(std::path::PathBuf) }
     ```

  3. The channel in `background.rs` changes from `()` to `OpenRequest`; `UserEvent::OpenRequest` carries it;
     `bgrt.open` uses `edition` to pick which window to bring forward and passes `target` to that product's app.
     An empty body keeps today's meaning (show the main window), so the CLI and older callers still work.
  4. The lock is taken at `lib.rs:243` and `runtime.json` is written later, at `lib.rs:508`. A second process that
     starts in that gap finds the lock held and no file, so it must retry the read for a short time before it
     reports an error.
- Not settled here: no URL scheme or file type is registered in `scripts/` or `packaging/` (searched for
  `CFBundleURLTypes` and `CFBundleDocumentTypes`: no matches), so nothing delivers a `target` from the OS yet.
  Task 4 records what the person sees when two bundles are started.
- Changes to the spec, two places:
  - "Constraints found in the code", the line "A second launch hands off to the running host, but the handoff
    carries no open request." becomes: "The running host accepts an open request
    (`POST /api/v1/background/open`) that carries no payload, but no second launch sends one: a second process
    exits with a profile-in-use error."
  - Section 5 "Journeys", item 6 "Two products, one machine", the sentence "This extends the existing handoff,
    which today only brings the window forward." becomes: "The receiving side of this exists and today only
    brings the window forward. The sending side is new in phase 1, with a version check against
    `GET /api/v1/status` and a payload naming the edition and an optional link or file."
