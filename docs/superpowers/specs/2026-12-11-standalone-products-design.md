# Standalone single-app products — design

Date: 2026-12-11
Status: approved by the owner 2026-12-11; next step is the implementation plan
Basis: two read-only studies of this repo (12 area maps, 4 + 3 competing designs, adversarial
checks on the key code claims). Nothing was built or run. All sizes are estimates.

## Intent

The platform hosts many apps in one workspace. Some people find that overwhelming and want
only a browser, or only an agent. Each first-party app should therefore be something we can
pitch and ship as its own product, and a person who starts with one product should be able to
grow into the full workspace later, and pull a single app back out of it.

Today the product drifts toward "a workspace with a mixture of apps". The aim is the reverse:
individually mature products that also compose into a workspace.

## Terms

- **Workspace**: today's full multi-app product.
- **Edition**: one way of presenting the same binary — the workspace, or a standalone product
  such as the Browser, the Agent or the Canvas.
- **Activation level**: how far an app package is switched on for a profile: `capability`
  (other apps may use its actions and UI parts; it has no launcher entry and no window) or
  `app` (a full app).

## Goals

1. Install one product alone. It opens as that product, with no suite chrome.
2. Add a second app from the Library.
3. Upgrade to the full workspace.
4. Pull one app out of a workspace into its own OS-level app.
5. Move it back.
6. Run two standalone products on the same machine, working together.

## Decided by the owner

- A standalone product's brand may not be "Mini". No user-visible text may assume it.
- Products on one machine share one profile: same data, same sign-in, same model keys.
- A standalone product never installs a whole companion app behind the user's back. It may use
  another app's **capabilities and parts of its UI**. Example: the Agent needs to browse; it
  uses browsing actions and a live page view, not the Browser app.
- The honest wording for that is "included, turned on for Agent", shown with a consent step.
  The owner accepted this wording. We do not say "not installed".
- Canvas collaboration runs on the Portal. A standalone Canvas can **join an existing Portal**
  or **start a local Portal and let others join it**.

## Non-goals

- Slim per-edition binaries or downloading app code from a CDN. Every edition ships the full
  embedded catalogue, so a second app installs offline.
- A separate cargo build, fork or codebase per product.
- A web editor for people with nothing installed (see Canvas track).
- A first-party hosted Portal service.
- Renaming internal ids (`dev.mini.*`), the profile folder, the keychain service or the sealed
  data formats.

## Anti-goals

- A standalone product that is the suite in disguise: hidden sidebar, suite onboarding, or
  suite names leaking through.
- Silent companion installs.
- Any step in journeys 2–5 that moves or converts user data.

## Constraints found in the code

- All first-party packages are compiled into the one binary. The 25 MiB binary budget applies
  to every edition.
- Data is already keyed per app id inside one profile. Installing, upgrading, pulling out and
  moving back therefore need no data migration.
- The shell always draws the full workspace chrome. Layout mode is a user setting with an
  escape back to the workspace; there is no locked single-app mode.
- Bundle id, AUMID, desktop/WM class, installer names, keychain service and profile folder are
  literals spread across the code, with no single source.
- First run: the host installs nothing by default; the onboarding wizard picks 12 apps.
- No default-browser, URL-scheme or file-type registration exists on any OS.
- A second launch hands off to the running host, but the handoff carries no open request.
- App manifests have no "product" block and no required/optional dependency declaration. Some
  apps call siblings by hard-coded id.
- On macOS, keychain access, microphone/camera permission and notifications are tied to the
  app's signing identity.

## Approaches considered

**A. Edition as data — chosen.** One binary. An edition is a signed data record shipped as a
bundle resource. Standalone products are the same binary repackaged with a different edition
record, name, icon and bundle metadata. One shared profile; a per-profile mode flag switches
between single-app and workspace presentation.
Trade-off: each product download is the full binary. Two products running at once share one
host process, so the first one launched owns the Dock identity (see Risks).

**B. Runtime daemon plus thin per-app launchers.** A headless runtime service, with each
product a small signed launcher that attaches to it. This is the only design with true
simultaneous per-app OS identity.
Not chosen: it rewrites the in-process webview seam and adds a runtime installer and updater.
Kept as an optional later step if the Dock-identity limit proves to matter.

**C. Browser-only fork, hand-made.** Fastest first release.
Not chosen: it entrenches the literals and repeats the drift for every later product.

For capability sharing:

**A. Same package, two activation levels — chosen.** Described below.

**B. Split each app into a core pack and a product app.** Not chosen: two packages cannot
declare the same action ids, so the Browser's own UI would be rewritten against new ids. Kept
as a fallback for the Browser only if a page host with no tab model turns out to be required.

**C. Push shared logic into the host and UI kits.** Not chosen: the Agent would duplicate
Browser logic and would not share tabs, logins or history with a later Browser install.

## Design

### 1. Edition record

`edition.json`, signed, shipped as a bundle resource:

- `id`
- `brand`: name, tagline, icons, bundle id, AUMID, desktop/WM class, tray and login-item
  strings, OS permission usage strings
- `osHandlers`: URL schemes and file types this product registers
- `seedApps`: what a fresh profile gets
- `chromePreset`: which shell regions are allowed
- `onboardingFlow`
- `upgradeLadder`, `libraryPitch`: how the product offers more apps and the workspace

It is derived from a new `product` block in the seed app's manifest.

A profile-side row `core:edition` holds `{mode: app | workspace, pulledOut[], layoutFragments,
upgradedAt}`. The effective edition is the embedded record merged with that row. The host
serves it per window through `/status` and `window.__MINI__`.

For internal builds, `MINI_EDITION=<id>` selects the edition before packaging exists.

### 2. Product identity

One `ProductIdentity` struct replaces the scattered literals. It keeps two groups apart:

- **Fixed for every edition**, because changing them orphans data: profile folder name and
  `mini.db`, keychain service and account, DPAPI entropy prefix, sealed envelope and backup
  prefixes, app ids, portal `x-mini-*` headers, relay key-derivation labels.
- **Per edition**: display name, icons, window and tray titles, notification title, installer
  metadata, OS handler registrations.

Requirement: with the workspace edition, the struct yields byte-identical keychain and profile
paths to today's build. This is a test, not a hope.

### 3. Brand-neutral text

A brand token and an edition string table (new; no edition concept exists yet) replace "Mini"
in: shell copy (15 or more files), host error and notification strings, the Agent system
prompt ("agent built into Mini"), the seeded welcome note, install-review and Developer pages
(hide `dev.mini.*` ids, render publisher from the table), and Portal invite, recover and review
pages (per-org brand setting).

The keychain item label is display-only: change it once to a neutral string for all editions.
The Apache NOTICE attribution stays.

### 4. Single-app shell mode

When `mode` is `app`, the shell renders only the regions in `chromePreset`: no sidebar, no
app switcher, no workspace palette entries, and no escape hatch into workspace layout. The
window title and menus carry the edition brand. Settings shows only what applies. The Library
is reachable from the app menu as "More from <publisher>".

First run for a product edition skips the suite wizard: it seeds `seedApps`, shows the
recovery-key step, and opens the app. Vault and sync steps are deferred until first needed.

### 5. Journeys

1. **Install one product.** The edition's installer lays down the binary with that product's
   name, icon and bundle id. First boot seeds one app in `app` mode.
2. **Add a second app.** Library → Add. It installs from the embedded catalogue, offline,
   with the normal permission review. The shell gains a minimal switcher.
3. **Upgrade to workspace.** Sets `mode: workspace`. Sidebar, switcher, palette and full
   Settings appear. Same profile, no re-onboarding.
4. **Pull an app out.** Records it in `pulledOut`, saves a layout fragment, and creates an OS
   launcher for it (macOS bundle, Windows shortcut with its own AUMID, Linux `.desktop`). The
   launcher opens a single-app window on the running host. Nothing is purged; grants are kept.
5. **Move it back.** Removes the launcher and login item, clears `pulledOut`, and restores the
   layout fragment.
6. **Two products, one machine.** Both use the same profile. The second launch reads the
   running host's `runtime.json`, checks the protocol version, and posts an authenticated open
   request. This extends the existing handoff, which today only brings the window forward.

### 6. Capability and UI sharing

Each app stays one package, one id, one data namespace.

- **Declaring.** A manifest `exports` block lists the actions and embeddable UI parts an app
  offers. A consumer declares `uses`.
- **Activation.** The install row gains an `activation` column. A ledger table records which
  consumer uses which provider.
- **Consent.** When a consumer calls an action whose provider is dormant, the host returns
  "consent required". The shell shows a card ("Agent wants Web browsing"). On Allow the host
  sets the provider to `capability` and writes the ledger row. Activation is lazy: nothing is
  seeded at install.
- **Running actions.** They go through `action.ui_invoke`, which already mounts a hidden
  provider view. This needs a live shell window; a headless host would time out.
- **Showing UI parts.** The shell mounts the provider's own frame over a placeholder inside
  the consumer, through a new shell `EmbedBroker`. Nested iframes get no bridge or token
  today, so the broker registers the embed window and mints a narrowed token for it.
- **SDK.** `mini.uses` and `mini.embed`.
- **Getting the full app.** "Get the full Browser" flips `activation` to `app`. Same package,
  same data: tabs and history the Agent created are already there.
- **Stopping.** "Stop allowing" removes the ledger row; when no consumer remains, the provider
  goes dormant. Uninstall refuses to purge a provider that still has ledger rows.
- **Visibility.** The Library shows "Capabilities in use" with the consumer named.

First pair, Agent → Browser:

- Browser gets a capability entry that serves agent actions without rendering its main UI.
  First define the exact action set, then put a narrow tab-store seam behind `pages.ts`.
- Agent matches by capability rather than the hard-coded Browser app id, handles "consent
  required", and replaces today's jump-to-Browser with an embedded Watch panel: the live page
  with a compact control bar and no tab strip.

Later pairs follow the same pattern: files, editor, terminal.

### 7. Canvas track

Separate from the edition phases, because it is Portal work.

Already there: the Portal provides rooms, merging, presence and cursors, chat, comments and
offline resend, and Canvas uses them. The host can already start a local Portal as a child
process (`mini portal --data … --listen …`, shell-only API `/portal/local/start`).

To build:

- **Documents.** Canvas uses one fixed room. Add a document id, a picker, and per-document
  title and permission. The Portal already accepts any room name.
- **Room listing.** No list-rooms store method or route exists.
- **Link access.** Guests are read-only and invites need an admin and a matching email. Add a
  link-based editor role.
- **Joining without the full shell.** Sign-in and scope choice are shell screens; they need a
  single-app form.
- **Join an existing Portal.** Enter a Portal address or open an invite link, sign in, pick a
  document.
- **Start a local Portal and share.** One action in Canvas: start the local Portal, create the
  document, produce a join link. The local Portal accepts loopback addresses only
  (`local_portal.rs:128-134`). Rather than loosen that, expose it through the existing tunnel
  connector in `crates/mini-relay`, which today fronts the host gateway. The session lasts
  while the sharer's machine is on.
- **Brand-neutral Portal pages.**

Joiners need a product installed in this version. The invite page offers "Open in <product>"
or a download.

## Phases

| Phase | Goal | Size | Done when |
|---|---|---|---|
| 0. Decide and de-risk | Prove the risky parts before packaging | 2–3 weeks | Spike results written up; each focal app boots alone or its gaps are listed |
| 1. Identity and edition plumbing | One build presents as any edition internally | 4–6 weeks | `MINI_EDITION=browser` boots a fresh profile, seeds Browser, reports the edition in `/status`; workspace edition paths are byte-identical; manifest `exports`/`uses`, activation column and ledger exist |
| 2. Single-app shell and Browser preview | First shippable product | 8–10 weeks | Signed Browser installers on macOS, Windows and Linux with their own bundle id, labelled preview, no suite chrome; journeys 2 and 3 pass in CI; consent card, `EmbedBroker` and "Capabilities in use" work |
| 3. Pull-out, return, two products | All six journeys | 5–7 weeks | Pull-out then move-back is lossless in tests, including grants; Browser and Agent side by side hand off correctly; "Get the full app", "Stop allowing" and the uninstall guard work |
| 4. Agent standalone, then other pairs | Second product | 6–10 weeks | Agent ships alone with browsing via capability and the Watch panel; each product passes alone and with each sibling |
| Canvas track | Third product | not sized as a whole | Two people on different machines edit one document from a link, via a joined Portal and via a local Portal |
| 5. Optional | Runtime daemon, slim builds | per item | Each has its own go decision |

Phase 0 spikes:

- macOS: two product bundles sharing one profile — what the keychain, microphone/camera and
  notification prompts actually do.
- The apps list returns capability-level rows that are not launchable.
- A provider-owned native page can be placed from an embed frame into the consumer's
  rectangle, and survives a pop-out.
- The Browser action set and the size of the `pages.ts` seam.
- Collaboration through the tunnel: quick tunnels do not support server-sent events and carry
  no uptime guarantee, and the Portal uses server-sent events for org events. Confirm how
  Canvas receives live updates and whether a quick tunnel is enough or a named tunnel is
  needed. Confirm how the connector binary reaches the user's machine.

A release gate from phase 2 on: every product is tested alone and with each one sibling.

## Readiness today

| App | Standalone readiness | Main reason |
|---|---|---|
| Browser | Close | Own tab strip and fallback chrome; leans on the host, not on siblings. Far from browser parity (no downloads manager, blocking, extensions, sync), so it ships as a preview. |
| Agent | Far | Alone it can chat, plan and run limited shell commands, with no file-edit or web tools of its own. |
| Canvas | Far | One fixed board; no documents, export or share links; collaboration needs a Portal. |

## Risks and open items

- **OS identity (open, settled by the phase 0 spike).** Sharing one profile across separately
  branded products means either one neutral shared signing identity, or per-product identities
  that split OS permissions and are expected to re-prompt for keychain access. Working
  assumption until the spike: one neutral shared identity for keychain and permissions, with
  per-product name and icon.
- **Dock identity.** With one host process, two products running together share the first
  one's Dock identity. Approach B is the fix if this matters.
- **Native pages paint above HTML.** Consumer overlays over an embedded page need
  `mini.occlude`.
- **Review friction.** Adding `exports` to a package forces permission review and blocks the
  silent bundled refresh for that package.
- **Not verified in code:** per-capability enforcement of grant constraints for non-agent
  consumers; whether the Browser's agent action handlers are available without rendering its
  main UI; whether rectangle coordinates work across frames of the same app.

## Planning answers

Raised by a builder's read of this document.

- **Which apps can be products.** The mechanism is general: any first-party app with a
  `product` block can be an edition's seed app. Only Browser, Agent and Canvas get product
  treatment (installer, landing page, readiness work) in this plan.
- **Shrinking.** There is no "whole profile back to single-app mode" journey. Shrinking means
  pulling one app out (journey 4). After a second app is added in `app` mode, the shell shows
  a minimal switcher and nothing else from the workspace.
- **Consent declined.** The action returns a refusal the Agent can explain ("browsing is not
  turned on"). The card is shown again only when the user retries or turns it on from the
  Library. No silent retry.
- **No window open.** Capability actions need a live shell window. If none exists, the action
  fails with a clear reason; it does not open a window by itself. Background runs that need a
  shared capability are out of scope for this version.
- **Provider updates.** A ledger row records the capability names the user allowed. A bundled
  update applies without waiting when those names are unchanged. A capability name the
  consumer newly uses needs new consent.
- **Dock-identity limit.** Accepted and documented for this plan. Approach B is reconsidered
  only on user evidence after phase 3.
- **OS identity fallback.** The shared profile always wins. Order of preference: (1) branded
  launchers over one shared core app, so branding is separate but the signing identity is one
  (owner answer 3); (2) only if that fails, per-product identities, with the repeated OS
  prompts accepted and explained in first-run copy.
- **Platform order.** macOS is the gate for each phase. Windows and Linux follow as
  best-effort in the same phase and become gates once release jobs run on those machines
  (`docs/PARITY_PLAN.md:90`: they never have).
- **Signing today.** Releases are self-signed and unnotarized on macOS and unsigned on Windows
  (`docs/RELEASING.md:3`). "Signed installers" in phase 2 and the edition record's signature
  depend on the owner question below. Keychain and permission behaviour differs between
  self-signed and Developer ID builds, so the phase 0 macOS spike must run with whichever
  signing the product will ship with.

## Owner answers (2026-12-11)

1. **Signing: self-signed now, Developer ID and a Windows certificate later.** The phase 0
   macOS spike runs on self-signed builds. The keychain and permission checks are repeated
   when Developer ID signing arrives, because changing the signing identity is expected to
   change what macOS trusts (inferred, not verified). Phase 2's "signed installers" means
   signed the way releases are signed at that time.
2. **Share link from a local Portal: the tunnel's free mode, for now.** No account needed.
   The share screen must say the link works only while the sharer's machine is on and may
   drop. Phase 0 confirms that live updates work in free mode, which does not carry
   server-sent events.
3. **Branded like separate apps, but one instance of the same app.** If per-product signing
   identities cause trouble, every standalone product is packaged as a small branded launcher
   (its own name, icon and bundle id) that starts or attaches to one shared core app. The core
   carries the single signing identity that owns the keychain item and the OS permissions.
   This is the journey 4 launcher, promoted to be the packaging for every product. Chromium's
   installed web apps on macOS work this way. The spike must show which name macOS puts on
   keychain and permission prompts (launcher or core), and what a launcher needs to open
   without a Gatekeeper warning.

Product and publisher names are still open. They are data in the edition record; placeholders
are used until the first build that ships to users.

## Left to the builder

- Field names and schema details of `edition.json`, `product`, `exports` and `uses`.
- The exact Browser action set (phase 0 output).
- Launcher mechanics per OS for pull-out.
- Order of the later capability pairs.
- Test layout for the alone / one-sibling matrix.

## Calls made by the author (not the owner)

- Edition-as-data over the daemon and the fork.
- Same-package activation levels over split packages.
- Lazy activation on consent, never at install.
- Browser first, as a preview; Agent second; Canvas on its own track.
- Local Portal sharing through the existing tunnel, keeping the loopback-only rule.
- Joiners need a product installed; no web editor in this version.
- Working assumption of one neutral shared OS identity until the spike reports; if it fails,
  per-product identities with the prompts accepted.
- Only Browser, Agent and Canvas get product treatment now.
- No whole-profile return to single-app mode.
- Declined consent is not retried silently; capability actions need an open window.
- Consent is recorded per capability name; unchanged names update without waiting.
- macOS gates each phase; Windows and Linux are best-effort until their release jobs run.
- The Dock-identity limit is accepted for this plan.
