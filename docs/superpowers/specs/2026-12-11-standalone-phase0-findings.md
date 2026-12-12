# Standalone single-app products — phase 0 findings

Spec: `docs/superpowers/specs/2026-12-11-standalone-products-design.md`
Plan: `docs/superpowers/plans/2026-12-11-standalone-products-phase-0.md`

## Summary

| # | Question | Answer | Decision | Effect on phase 1 |
|---|---|---|---|---|
| 1 | Can an app be present but not launchable? | Yes for listing. A turned-off app keeps its row, and its frame token and actions are refused | go with change | `activation` is a new field beside `enabled`. "Consent required" hooks in where the action index is built |
| 2 | Do Browser's actions run with the Browser never shown? | Only for calls close together. Open, navigate, read, snapshot and click ran through the hidden mount, but calls more than 5 s apart failed every other time (section 8) | go with change | No headless entry and no refactor. Fix the hidden view's page handover first; handle a call that arrives before the hidden view is ready |
| 3 | Can a Browser page be shown inside Agent's view? | The host can draw it there, for Browser only. It does not follow the view or a pop-out | go with change | Embedding needs a host-side broker. Pop-outs are refused in the first version |
| 4 | Can two branded bundles share a profile's keychain and permissions? | A launcher over one shared app: yes, silently, under the shared app's name. A bundle with its own identifier: a password prompt that blocks start-up | go with change | Launchers over one shared core app. Product naming stops at the icon |
| 5 | What breaks when Browser, Agent or Canvas is the only app? | Nothing stops them starting. Entries that reach for a missing app are still offered and end in a message | go with change | Hide those entries. Agent alone has no web tools |
| 6 | Does live collaboration work through a free tunnel? | Reads and writes pass. Live updates do not, and the address changes on every start | go with change | Four pieces of work before sharing from a Local Portal can be offered |
| 7 | What must be added to the second-launch hand-off? | The hand-off exists on main, for showing the window and for `mini://` links | go with change | Add the edition, a file or web address, a version check, and a wait for the start-up gap |

Section 8 holds a second round of measurements, made on 2026-12-12 after the owner's answers. It changes the
answer to question 2 and fixes the page capture that section 3 found broken.

Not run, and why: the "Always Allow" keychain path and the microphone prompt (section 4) need a person to type
the login password and to speak. Agent's Recipes, Editor and take-over entries (section 5) need a model
provider. Sections 2, 3 and 4 were run on macOS only, on a debug build.

The re-check on main also found one readiness statement the code has overtaken: Canvas now exports PNG and SVG
(`apps/canvas/src/ExportMenu.tsx`) and has links to a place on a board (`apps/canvas/src/links.ts`), which open
only for people already in that workspace. The spec's readiness table is corrected.

## For the owner

These are product choices, not engineering ones. Each has a recommendation.

1. **What the running app is called on macOS.** With launchers over one shared app, the menu bar, the Dock and
   permission prompts show the shared app's name, whichever product was opened. Recommendation: accept it and
   give the shared app a neutral name. The other choice is a separate identifier per product, where each
   product keeps its own name and asks for the login keychain password the first time it opens a profile that
   another product created.
2. **Sharing a canvas through the free tunnel.** A joiner sees edits up to 5 s late, and the link dies whenever
   the sharer's connector restarts. Recommendation: offer it with that said plainly on the share screen, and
   treat a named tunnel on a Cloudflare account as the later upgrade.
3. **Agent as a product on its own.** Alone it has no web tools. Recommendation: do not ship Agent alone before
   capability sharing (phase 3) lets it use Browser's actions.
4. **Downloads of self-signed builds.** macOS refuses to open one: "Apple could not verify…", with Move to Trash
   and Done. This is the same for every product name and lasts until Developer ID signing. Recommendation: no
   change of plan; each product's download page needs the same opening instructions the current release has.

The owner answered on 2026-12-12: the shared app's name is accepted (1); the free tunnel is accepted (2); the
agentic features can be in all the apps, so Agent is not held back as a product (3); every product is signed
the same way (4). The spec records them under "Owner answers (2026-12-12)".

All `file:line` references are to branch `spike/standalone-phase0`. The branch was first cut from commit
`9177d8935` and was rebased onto `origin/main` at `2a4449f70` on 2026-12-11. Sections 1, 5 and 6 were written
against the older base; each has a "Re-check on main" line with citations read at `2a4449f70`. Section 7 was
rewritten. Main has moved since: the branch was rebased once more, onto `e9f0603e8`, before it was pushed, and
the line numbers were not read again, so some have shifted. Only section 6's own citations were read again
afterwards, at `35a5c158e`.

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
    `"dev.test.dormant is turned off."` (`crates/mini-host/src/api.rs:953-955`). The test asserts the status
    and the code; the message is read from the code.
  - Its actions do not run either: `find_action` skips apps that are not enabled
    (`crates/mini-host/src/dispatch.rs:914-916`). Read in code, not exercised by the test.
- Re-check on main (`2a4449f70`): the result holds, and the citations above are from the older base. Today the
  row is listed by `list_apps` at `crates/mini-host/src/api.rs:833`, the frame token is refused at
  `api.rs:1184` ("<name> is turned off."), and the launcher filter is at `ui/shell/src/state/store.ts:326`. One
  mechanism changed. `find_action` (`crates/mini-host/src/dispatch.rs:1347`) no longer loops over the apps. It
  answers from a cached index, and apps that are not enabled are left out when that index is built
  (`crates/mini-host/src/state.rs:120-126`).
- Decision: go with change — today's `enabled: false` is "off", not "capability only". It keeps the row and the
  manifest visible, but it refuses both the frame token and every action, so it cannot carry the dormant state.
  Phase 1 needs the separate `activation` value the spec already describes, with `enabled` left meaning what it
  means today.
- Changes to the spec: section 6 "Capability and UI sharing", add after the sentence that introduces the
  activation column: "Activation is a new field beside `enabled`, not a reuse of it. A package that is turned off
  is refused a frame token (`api.rs:1184`) and its actions are left out of the action index
  (`state.rs:120-126`). A capability-level package stays `enabled: true`; the launcher filter (`store.ts:326`)
  and the Library add an activation check, and the two host checks stay as they are." The "consent required"
  result hooks in where the action index is built, or the index carries dormant providers. A check added to
  `find_action` alone would never see a dormant provider, because the index has already left it out.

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
  - The other 26, none left undecided: `browser.open.v1`, `browser.navigate.v1`, `browser.read.v1`,
    `browser.page.compare.v1`, `browser.click.v1`, `browser.type.v1`, `browser.screenshot.v1`,
    `browser.check_url.v1`, `browser.snapshot.v1`, `browser.fill.v1`, `browser.press.v1`, `browser.select.v1`,
    `browser.hover.v1`, `browser.scroll.v1`, `browser.wait_for.v1`, `browser.console.v1`, `browser.network.v1`,
    `browser.prompt.answer.v1`, `browser.prompt.dismiss.v1`, `browser.tabs.list.v1`, `browser.tabs.group.v1`,
    `browser.history.search.v1`, `browser.bookmarks.list.v1`, `browser.bookmark.add.v1`,
    `browser.bookmarks.import.v1`, `browser.bookmarks.import.undo.v1`.
- Not checked:
  - `browser.screenshot.v1`. A page capture through `host.webview/capture` failed in this debug build
    (section 3), so the screenshot action may fail the same way outside a packaged app.
  - A host with no window. Every run had the shell window open, with only the Browser view not shown. The
    hidden mount lives in the shell, so a tray-only or background host has nowhere to put it. The spec
    expects that case to time out; it was not run.
  - 16 of the 21 actions the Browser's view handles. Five were run: open, navigate, read, snapshot and
    click.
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
  Also not checked: turning a consumer frame's rectangle into window coordinates. The probe sent the bounds
  itself, and no embedded frame supplied them, so keeping the page in step with a frame is untested.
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
  the phase 0 spike list, the embed bullet is answered: it can be placed, and it does not survive a pop-out. In
  "Constraints found in the code", add one bullet with the same result.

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
  - The keychain item follows the identifier, not the name. Same identifier: silent. A different identifier: a
    password prompt that blocks start-up. The certificate was the same in every run; that it also counts is
    from the header comment in `crates/mini-seal/src/osstore/macos.rs`, not from a run.
  - macOS treats two bundles with one identifier as one app. A permission prompt named the wrong one.
  - A launcher shares everything, because the app that runs is the shared one. The product's own name is on the
    icon the person clicks and nowhere else: the menu bar, the Dock and permission prompts show the shared app.
  - A self-signed download is refused by Gatekeeper whatever it is called.
- Decision: go with change — launchers over one shared core app, which is the owner's first preference
  ("Planning answers", OS identity fallback). It opens a shared profile with no prompt and the second launch
  already hands off. The change to what was assumed: per-product naming stops at the launcher's icon. While
  running, every product is the shared core app to macOS, so the core app needs a name that fits all of them.
  Two bundles that share one identifier are ruled out by the notification result. In the probe the shared
  core was the Workspace bundle itself (D started A's executable), so each identifier had one bundle apart
  from the installed app that caused N1. Whether the shipped core is the Workspace app or a bundle of its
  own is not decided here; if another installed app shares the core's identifier, N1 applies to it too.
  Per-product identifiers stay the fallback: each product keeps its own name in the menu bar and on the
  keychain prompt, and each asks for the login keychain password the first time it opens a profile another
  product created. Notifications under the fallback are unverified: the one run with a separate identifier
  (N1, bundle B) delivered none, and the cause was not established.
- Changes to the spec: "Risks and open items", replace the "OS identity (open, settled by the phase 0 spike)"
  item with the result above. In the phase 0 spike list, the macOS bullet is answered, with microphone and
  camera prompts marked as not exercised.

## 5. What breaks when Browser, Agent or Canvas is the only app installed?

Status: script half done. On screen, Browser and Agent were each opened alone in a plain browser
(`mini serve --dev`) and their sibling entries used. Canvas was not opened, and nothing was opened in the
desktop app.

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
    Browser; `terminal.start.v1` and `browser.open.v1` from Agent). The text comes from `dispatch.rs:1367`.
  - With Browser alone, `GET /api/v1/intents` lists one handler, `open.url`. There is no handler for
    `ask.agent` or `create.note`.
- Result (read on main `2a4449f70`, not seen on screen): every place in each app's source that opens another
  app's view, calls another app's action, or sends an intent another app has to handle. One row is one such
  place, or one group of calls to the same sibling for the same feature. The counts are of rows, not of
  distinct app ids. Paths are under `apps/<app>/src/`.

  | App | Reference | Feature | Reaches for |
  |---|---|---|---|
  | Browser | `integrations.ts:37` | Run Recipe on Page | Recipes view |
  | Browser | `integrations.ts:49` | Open Selection in Editor | Editor view |
  | Browser | `integrations.ts:46` | Read Selection Aloud | `voice.speak.v1` |
  | Browser | `integrations.ts:54-56` | Ask Agent about Page or Selection, Save to Notes | `ask.agent` and `create.note` intents |
  | Browser | `ui/Main.tsx:600` | Ask the Agent from the address bar | Agent view |
  | Browser | `ui/Main.tsx:592` | Share page | `share.url` intent |
  | Browser | `ui/Highlights.tsx:135` | Ask the Agent about highlights | Agent view |
  | Browser | `ui/Highlights.tsx:113-117` | Share highlights, send them to Notes | `share.text` and `create.note` intents |
  | Browser | `ui/ExtHole.tsx:91` | "Use this" on a Vault offer (Labs) | Vault view |
  | Browser | `ui/ExtHole.tsx:92` | "Use this" on a recipe offer (Labs) | Recipes view |
  | Browser | `designPick.ts:182` | Design pick, sent to the Agent | `ask.agent` intent |
  | Browser | `live.ts:100` | Open a finished PDF download | `open.file` intent |
  | Agent | `ui/BotStudio.tsx:1383-1385` | Add or manage a bot's responsibilities | Recipes view |
  | Agent | `ui/RunView.tsx:146` | Open in Recipes after "Save as recipe" | Recipes view |
  | Agent | `ui/controllerBots.ts:584` and after | List, run and pause a bot's responsibilities | Recipes routine actions |
  | Agent | `ui/controllerBots.ts:952` | Save a run as a recipe | `recipes.save.v1` |
  | Agent | `ui/common.tsx:77`, `:83` | Open a file in the Editor | Editor view |
  | Agent | `ui/common.tsx:145` | "Show in Editor" on an approval card | `editor.open.v1` |
  | Agent | `ui/controller.ts:6205-6206` | Open a terminal in the chat's worktree | Terminal view, `terminal.start.v1` |
  | Agent | `ui/controller.ts:6769` | Take over a run's browser tab | Browser view |
  | Agent | `ui/ChatAnswerShare.tsx:77` | Share an answer | Portal view |
  | Agent | `ui/stream/notes.ts:62`, `:72` | Stream (Labs) | Notes actions |
  | Agent | `ui/controller.ts:4074`, `4082`, `4107` | Stain card | Notes actions |
  | Agent | `worker.ts:1470` | Background read of notes | `notes.list.v1` |
  | Agent | `ui/FilesTree.tsx:26` | Inspector file tree | `files.list.v1` |
  | Agent | `core/loop.ts:2538-2554` | Read project hook files, agent files and commands | Editor and Files read actions |
  | Agent | `core/bot-pack.ts:49`, `107`, `163`, `187`, `215` | Built-in bot blueprints | Notes actions they are allowed to call |
  | Agent | `core/loop.ts:245` and after | Web tools in a run | Browser actions; none are offered when Browser is not installed |
  | Canvas | `AnnotateLayer.tsx:33` | Comments to the Agent (Labs) | Agent view |
  | Canvas | `AnnotateLayer.tsx:123` | "Open the Agent" on an answers panel (Labs) | Agent view |
  | Canvas | `useVersions.ts:52` | Review round (Labs) | `agent.ask.v1` |
  | Canvas | `useBoardBots.ts:88` | Tag a bot on the board (Labs) | `agent.bots.list.v1` |
  | Canvas | `boardBots.ts:450`, `:471` | Mention a tagged bot in a comment (Labs) | Agent bot actions |
  | Canvas | `agentReplies.ts:224`, `:231` | Follow an annotation sent to the Agent (Labs) | Agent run actions |
  | Canvas | `App.tsx:947` | One surface (Labs) | Notes |

  That is 12 rows for Browser, 16 for Agent and 7 for Canvas. The first line of each row was read on main and
  holds the call named. What each caller does with a refusal was not traced row by row; the entries seen on
  screen are below.
  An app-sent open of another app's view goes to the host, and a refusal is shown by the shell through
  `failToast` (`ui/shell/src/frame/AppFrame.tsx:404`, `ui/shell/src/state/store.ts:537`).
  Not counted: ids that name callers the Agent accepts, the id `dev.mini.teamforum` on an action the Agent
  answers itself, and `dev.mini.capital` used as example text (`core/work.ts:137`).
  Browser's engine ids appear only in its test files.
- Result (seen on screen), Browser alone. `mini serve --dev` on a fresh profile with only Browser installed,
  opened in a plain browser, with `example.com` loaded. Every entry that reaches for a sibling is still shown in
  the page menu.

  | Menu entry | What the person sees |
  |---|---|
  | Save Page to Notes | "No app here takes new notes yet. Get one in the Library." |
  | Ask Agent about Page | "No app here takes questions yet. Get one in the Library." |
  | Run Recipe on Page | "That app is not installed here." |
  | Ask Agent about Selection, Save Selection to Notes, Open Selection in Editor, Read Selection Aloud | With nothing selected: "Select some text on the page first." (`apps/browser/src/integrations.ts:43`). With a selection: not seen, because in a plain browser the page is a frame the app cannot read |

- Result (seen on screen), Agent alone, same setup. The command "Open a terminal in the workspace" is offered
  with Terminal absent. Choosing it shows two messages for one click: a red banner in the chat, "Could not open a
  terminal: No installed app provides terminal.start.v1 here.", and a toast, "That app is not installed here."
- Not seen on screen: Agent's other entries (Recipes from a bot's schedule, the Editor from a changes pane,
  taking over a run's Browser tab). Each needs a bot or a finished run, and so a model provider. Canvas was not
  opened.
- Re-check on main (`2a4449f70`): the script run and its action counts (28, 32 and 1) are from the older
  base; main declares 31 actions for Browser and 33 for Agent, and the script was not run again. The
  reference table above was read on main. Canvas's 7 are all behind Labs switches that are off by default.
  The refusal itself is unchanged and is at `crates/mini-host/src/dispatch.rs:1367`.
- Decision: go with change — nothing stops any of the three from starting alone, and every sibling reach that
  was seen ends in a message, not a hang. The change is that the entries are offered although they can only
  fail, one of them answers twice, and Agent alone has no web tools at all.
- Changes to the spec: "Readiness today", add under the table: "Alone, each product still offers entries that
  reach for an app that is not installed. Counting each place in the source that opens another app's view,
  calls its action or sends an intent it must handle, there are 12 in Browser and 16 in Agent, a few of them
  behind Labs switches, and 7 in Canvas, all behind Labs switches that are off by default (phase 0
  findings, section 5). Phase 2 hides each entry when its target is absent. Phase 3 replaces the hidden entry
  with the 'included, turned on for <product>' consent step where the target ships as a capability." Section 6
  "Capability and UI sharing", add: "The host already answers an absent provider with `not_found`
  (`dispatch.rs:1367`). 'Consent required' is a second answer for a provider that is installed at capability
  level but not yet allowed for this consumer."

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
  5-second poll when the feed is refused (`portal.rs:2168-2172`, `:2445-2451`, `:1475`); a feed that is accepted and
  silent is waited on with no time limit (`portal.rs:2399`). The room driver in the SDK updates on
  `portal.collab.ops` (`sdk/js/src/collab.ts:1060`). Its timers fire after the app's own writes (`:774`) and
  after errors (`:992`),
  not on a schedule, so a joiner who only watches has nothing that would fetch the other person's edits.
- Result, a dropped link: during the 15 s pause B's reads failed (time-outs, then Cloudflare `530`) and B saw
  none of entries 11-15. They appeared 6.4 to 15.6 s after the connector resumed. Nothing was lost and A never
  noticed, because A writes by loopback.
- Result, a restarted connector: the public address changed every time, and B never got entry 21. B's account
  still points at the old address, which answers `530`.
- The three facts the plan asks for. Sync path: `sse=no`, and B did not fall back to polling either. Invite link:
  the invite came back with a token and `url: None`; the link is built from the Portal's public address
  (`mini-portal/src/service/orgs.rs:773`), and `local_portal.rs:169-180` starts the Portal without one.
  Connector: not on this Mac's PATH or in the search paths (`relay/bootstrap.rs:38-50`). I downloaded the pinned
  release 2026.11.0 by hand; its SHA-256 is the one pinned in `bootstrap.rs`. `ensure_cloudflared`
  (`relay/bootstrap.rs:18`) does the same download, but only the relay gateway calls it (`relay/mod.rs:270`).
- Not checked: Canvas on screen on host B. The absence of pushes is measured at the host's shell socket, and the
  SDK reading is from source. A named tunnel was not tried.
- Re-check on main (`2a4449f70`): the result holds. The silent feed is still waited on with no limit, the Local
  Portal is still started without a public address, and only the relay gateway fetches the connector. One
  addition for item (2) below: the Portal now offers an invite link only for a bare `http` or `https` origin
  with no path, query or fragment, so the public address has to be passed in that form. A quick tunnel's
  address is.
- Decision: go with change — a free tunnel carries sign-up, reads and writes, and loses nothing over a short
  drop. It does not carry live updates, the invite has no link to share, and the address dies with the
  connector. Sharing from a Local Portal needs four pieces of work before it can be offered.
- Changes to the spec: in the phase 0 spike list, the bullet "Collaboration through the tunnel" is marked
  answered, with the result beside it. Section 7 "Canvas track", add: "Measured in phase 0 (findings, section
  6): a quick tunnel carries
  reads and writes but no live updates, and its address changes on every start. The Canvas track therefore
  includes: (1) the host treats an event feed that stays silent after opening as unsupported and
  polls; (2) starting a share passes the public address to the Local Portal so invites carry a link; (3) the
  share action fetches the connector the way the relay gateway does; (4) the share screen says the link ends
  when sharing stops, and a joiner whose link has died is told so rather than shown errors. With (1) a joiner
  sees edits up to 5 s late at the default poll spacing. A named tunnel on a Cloudflare account is the later
  option for a stable address and live updates; it was not tested."

## 7. What must be added so that launching a second product opens it in the running host?

- Method: read the code path from a second process start to the running window on this branch (main at
  `2a4449f70`), ran the profile-lock test, and saw the hand-off on screen in section 4 (D1). This section was
  first written against an older base on which the sending half did not exist. Main has added it since, so the
  section was rewritten.
- Result:
  - **A second launch already hands off.** A second desktop start on a profile that is in use asks the running
    Mini to show its window (`POST /api/v1/background/open`) or, when it was started with a `mini://` link,
    passes the link on (`POST /api/v1/links/open`), then exits 0 (`crates/mini-desktop/src/app.rs:517-532`).
    The sender is `crates/mini-desktop/src/second_launch.rs`. It reads `runtime.json`, uses the CLI token in it,
    and talks to loopback with a 500 ms connect wait and a 2 s answer wait (`:12-13`, `:44-50`).
  - **Seen on screen.** In section 4, a second bundle opened on a profile another bundle was running logged
    "Mini is already running on this profile; asked it to show its window" and exited 0. One window remained.
  - **The lock still decides who is first.** `one_host_owns_a_profile_through_shutdown`
    (`crates/mini-host/tests/profile_lock.rs`) passes on this branch.
  - **The hand-off cannot say which product was launched.** The show-window request has no body, and the
    channel behind it carries nothing (`broadcast::Sender<()>`, `crates/mini-host/src/background.rs:72`,
    `:253-258`). Only a `mini://` link can be passed. A file or a web address cannot.
  - **No version check.** The sender does not read the running host's protocol version before it posts. The
    host reports one (`"api": HOST_API_VERSION`, `crates/mini-host/src/api.rs:247`), and nothing compares it.
  - **A start-up gap.** The hand-off is tried only when `runtime.json` exists (`app.rs:518`). A second start
    that arrives before the first has written it goes on to the profile lock and fails there. Not measured.
  - **Link scheme.** `mini://` is registered on macOS (`packaging/macos/Info.plist.in:23-28`), Linux
    (`packaging/linux/mini.desktop:14`) and Windows (`packaging/windows/mini.nsi:135`). No file type and no
    `http` or `https` handler is registered on any of them.
- Decision: go with change — the hand-off exists, so phase 1 extends it and does not build it. Three additions:
  (1) the request names the edition and may carry a file or a web address, and the channel carries that
  payload to the shell; (2) the sender compares the host's protocol version with its own and stops with a clear
  message when the running host is older; (3) a second start waits briefly for `runtime.json` before it gives
  up, to close the start-up gap.
- Not checked: the hand-off on Windows and Linux, and how long the start-up gap is.
- Changes to the spec, three places:
  - "Constraints found in the code": the line "No default-browser, URL-scheme or file-type registration exists
    on any OS." becomes "The `mini://` link scheme is registered on macOS, Linux and Windows. No default-browser
    or file-type registration exists on any OS."
  - Same list: the line "A second launch hands off to the running host, but the handoff carries no open
    request." becomes "A second launch hands off to the running host (`crates/mini-desktop/src/second_launch.rs`):
    it asks the running Mini to show its window, or passes it a `mini://` link. The hand-off names no edition,
    carries no file or web address, and does not check the host's protocol version."
  - Section 5 "Journeys", item 6: the sentence "This extends the existing handoff, which today only brings the
    window forward." becomes "Reading `runtime.json` and the authenticated post exist today, for showing the
    window and for `mini://` links. The version check, the edition and a file or web address are new."

## 8. Second round of measurements (2026-12-12)

- Method: a debug build of main at `b56783a28`, on macOS, on scratch profiles. The desktop app and `mini serve`
  were driven through the host's HTTP interface with the shell token. Nobody typed or clicked, so nothing that
  needs a person at the keyboard was run. The scripts lived in a temp folder and are not in the repository.

- Result (run), Browser actions with the Browser not on screen. Agent was the only view in the layout.
  `browser.read.v1` was sent every 7 s, eight times: 4 answered in about 0.4 s and 4 failed, in strict
  alternation. Each failure took 20.2 s and said "The page is not open yet." (`not_found`). `browser.snapshot.v1`
  and `browser.screenshot.v1` failed the same way after an 8 s gap, with `unsupported_role`. Calls 0 to 3 s
  apart all answered (6 of 6). The Browser was then opened in a pane on the same profile: 0 of 8 reads
  answered, a `browser.navigate.v1` took 20.3 s, and the 6 reads after it failed too.
- What this shows: the shell removes a hidden view 5 s after the action that mounted it
  (`ui/shell/src/frame/uiInvoke.ts:125`), also when later actions used it. The next view has to take the tab's
  page over, and waits 20 s for a page that does not arrive (`apps/browser/src/agentGuard.ts:87`). An agent
  run leaves more than 5 s between actions as a rule, so this is the normal case, not an edge. Why the
  takeover fails was not found. The profile had been started several times and held tabs from earlier runs,
  so a clean profile was not tested.

- Result (run), page capture. Before the fix `browser.screenshot.v1` failed every time on the desktop app:
  "The capture is not a PNG" (500). The page snapshot was encoded as JPEG, which the shell's stand-in pictures
  use (`crates/mini-desktop/src/occlusion.rs:31`), and the capture path checks for PNG. Fixed on this branch:
  the encoder takes the format from its caller, and capture asks for PNG
  (`crates/mini-desktop/src/macos.rs`, `native.rs`). After the fix the action returned a 1968 x 1458 PNG of
  226,405 bytes in 0.06 to 0.42 s. Section 3's "capture of the page: 500" row is the same fault.

- Result (run), a turned-off app. With Browser turned off its row stays listed with `enabled: false` and all
  31 manifest actions. `GET /api/v1/actions` drops from 31 Browser rows to 0, an action call answers 404
  "No installed app provides browser.tabs.list.v1 here.", and a frame token is refused with 403 "Browser is
  turned off." Turning it on brings all of it back at once. This matches section 1.

- Result (run), a host with no window (`mini serve`). An action a worker handles answered in 0.2 s. An
  action that needs the Browser's view failed after 30 s with 408 "Browser did not answer within 30 s. Is
  its view open?". The reason is clear but arrives late.

- Result (run), the start-up gap from section 7. `runtime.json` appeared 0.13 to 0.23 s after start. A second
  start 0.3, 1, 2 or 6 s after the first handed off and exited 0 in 0.02 s (4 of 4). Two starts at the same
  instant never handed off: in 6 of 6 runs one process took the profile and the other exited 1 with "This
  Mini profile is already in use by another Host". The gap is about a quarter of a second wide.

- Result (run), signing. The release identity on this Mac ("Mini Release Signing", the one the installed
  Mini Platform is signed with) signed a throwaway binary with no keychain prompt, inside a 15 s limit.

- Not checked: resizing the window with a page placed in another app's view (this session has no permission
  to move windows). "Always Allow" on the keychain prompt and the microphone prompt, which need a person.
  Agent's entries that need a model provider. Canvas on screen. Windows and Linux.

- Decision: go with change. Questions 1, 3, 4, 5, 6 and 7 stand as answered. Question 2 stands only for
  calls close together.
- Changes to the spec: "Risks and open items" gains the hidden-view fault as the first thing to fix before
  any product relies on another app's actions. Journey 6 keeps its wait for `runtime.json`; a quarter of a
  second covers the gap measured here. "Owner answers (2026-12-12)" is added.
