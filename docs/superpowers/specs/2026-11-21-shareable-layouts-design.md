# Shareable layouts — design

Date: 2026-11-21. Branch: `shareable-layouts`. Status: implemented (2026-11-22, branch `shareable-layouts-impl`; see "Implemented" at the end).

## Intent

A person arranges Mini the way they work: the Dashboard's widgets, the sidebar,
the top bar, and how panes are split. Today that arrangement lives on one
device and nobody else can have it. This change lets them:

1. send a layout to one person, who can keep a copy and use it;
2. make a layout the team layout of a workspace or project, so everyone looks
   at the same thing and reads the same signals;
3. clone a team layout, change it, and propose the change back.

The Portal must stay light: no new tables, no new routes, no new background
work. That is the reason option 2 was picked over a Portal-side layout library.

## What exists today (verified in code)

- **Saved layouts** (`ui/shell/src/state/savedLayouts.ts`): pane arrangements,
  bundles and recipes. Browser `localStorage` only, key `SAVED_LAYOUTS_KEY`,
  capped by `MAX_SAVED_LAYOUTS`, validated on every read by
  `parseSavedLayouts`. No owner, no scope, never leaves the device.
- **Layout editor** (`sdk/types/layoutEdit.ts`, `LayoutEditStore`, `v: 1`):
  overrides for sidebar, top bar and per-app regions. One personal "My layout"
  per person, stored in the host's settings, capped by `STORE_BYTES_MAX`.
  `sanitizeOverrides` drops what it does not recognise. Its design doc defers
  sharing.
- **Dashboard team layout**: `layout` (json, "Team layout") and `layoutMode`
  (enum `suggested` | `fixed`), writable at org, workspace or project level.
  Suggested: members start from it and their own changes win. Fixed: everyone
  sees it and cannot change it. This already answers "may members personalise
  on top of a team layout". Two facts shape this design:
  - The Dashboard's settings are **built into the Portal**
    (`dashboard_schema()` in `appconfig.rs`), not read from
    `apps/dashboard/manifest.json`. Adding a setting is a Portal code change
    and needs a Portal release. Only non-built-in apps get their settings from
    the catalogue.
  - The Portal **validates `layout` on write** (`dashboard_layout()`): only
    `{items: [{widget, size?}]}`, at most 40 items. Anything else is refused
    or dropped. The Dashboard reads it in `parseTeamLayout`
    (`apps/dashboard/src/core/orgPolicy.ts`) and applies it in `chooseDoc`.
- **Portal app configuration** (`crates/mini-portal/src/appconfig.rs`): one
  value per declared setting at org, workspace or project level. Writing needs
  `ManageOrg` / `ManageWorkspace` / `ManageProject` at that level. Values are
  capped at `MAX_VALUE_BYTES` (64 KB); a manifest may declare `MAX_SETTINGS`
  (64) settings. The host serves the resolved values at
  `GET /api/v1/apps/{id}/org-config`; the shell may read any app's, an app only
  its own. The answer is cached for offline use.
- **Portal conversations** (`service/messages.rs`, `http.rs`): create, list,
  send and read. A message is a text `body` (16 KB cap) with an optional
  `subject`. One-to-one conversations exist (`ConversationKind::Dm`: exactly
  two members, org scope; the same pair always reuses the same conversation
  through `dm_key`). The shell reaches the Portal through the existing
  `api.portal(account, method, path, body)` proxy.
- **No screen in Mini shows a person a message from another person.** The
  Agent app reads conversations for agent work and mail to bots only. A
  received layout therefore has no existing place to appear.

## Goals

- One layout format, used for every way of sharing.
- Share to a person, to a workspace, to a project.
- Team layouts that a manager publishes and members follow.
- Clone, change, propose, accept.
- A stored layout written today still opens after Mini changes.

## Non-goals

- Syncing a person's own layouts between their devices. The Portal has no
  per-user setting level and adding one is the weight we are avoiding.
- A browsable layout gallery or catalogue.
- Sharing app data. A layout says which apps and views go where, never what
  is in them. Recipes already drop params; shared layouts do the same.
- Live co-editing of a layout.

## Anti-goals

- A shared layout must never replace someone's own without them choosing it,
  except a `fixed` team layout, which is the organisation's explicit decision.
- A layout this Mini cannot read must never half-apply.
- The Portal must never need to understand a layout.

## Approaches considered

1. **Layout as a file or link.** No Portal involvement. Works for one person,
   but a team has nowhere to "follow" from and nothing updates. Kept as the
   fallback for any lane below that turns out not to work.
2. **Reuse the lanes the Portal already has (picked).** A layout to a person
   is an ordinary message. A team layout is one app setting at workspace or
   project level. No new tables or routes. Limits: 16 KB per message, 64 KB
   per setting. The code check found one cost not known when this was picked:
   the two new settings must be added to the Portal's built-in Dashboard list
   (see "Open for you").
3. **A Portal layout library** (tables, versions, proposals). The richest, and
   rejected: it is exactly the Portal growth we do not want.

## Design

### 1. The layout bundle

One self-describing JSON value, the same whether it travels in a message or
sits in a setting:

```
{
  "format": "mini.layout",
  "v": 1,
  "name": "Release week",
  "madeWith": "<Mini version>",
  "from": { "user": "<portal user id>", "name": "Vinny" },
  "base": { "level": "project", "id": "<project id>", "rev": "<hash>" },
  "parts": {
    "shell":       { ...LayoutEditStore's shell + apps overrides },
    "arrangement": { ...SavedLayout without id / pinned / timestamps },
    "dashboard":   { "items": [ { "widget": "...", "size": "m" } ],
                     "customs": { "<id>": { ...a widget its owner built } } }
  }
}
```

The `dashboard` part is deliberately the shape the Portal already accepts for
the Dashboard's team layout: which widgets, in what order, at what size, up
to 40, and the custom widgets among them, up to 20. A custom widget goes with
its name, its action and what was typed in it; anything there that reads as a
password, a key, a card number or a sign-in link is left out, whatever its
field is called. The share dialog names each one with what was typed in it, and
one with anything typed goes only when it is ticked. Widget styling is not
carried. Using one shape for
both lanes means a layout received from a person can be published to a team
without losing anything on the way.

Every part is optional, so a person can share only their top bar, or only a
Dashboard. `base` is present only on a clone of a team layout; it is what
makes "propose changes back" a small step. `rev` is a hash of the team value
the clone started from.

Each part keeps its own existing version field (`LayoutEditStore.v`, the
Dashboard document's). The bundle's `v` versions only the envelope.

### 2. One codec, written once

A pure module with no I/O: `encode(parts) -> bundle`, `decode(unknown) ->
{ ok, bundle, dropped[] } | { ok: false, reason }`, and `fits(bundle, lane)`.
The shell and the Dashboard both use it. It reuses `parseSavedLayouts` and
`sanitizeOverrides` rather than re-implementing their rules.

### 3. Share to one person

"Share…" in the layout picker and in the layout editor's save dialog. Pick a
person, pick the parts. Mini sends one message through the existing
conversation routes: subject `mini.layout: <name>`, body = one readable line
plus the encoded bundle.

The message goes to the one-to-one conversation with that person (found or
created through the existing routes).

On the other side it appears in the layout picker under "Shared with me",
each entry with Preview, Save a copy and Apply. Mini has no message reader
today and this change does not build one; the picker is the only place a
received layout shows. Save a copy adds a new entry to
their own saved layouts. Nothing of theirs is overwritten; applying is always
their click, and their previous layout stays one click away
(`revertToOriginal` exists).

### 4. Team layout for a workspace or project

Shell parts (`shell`, `arrangement`) go in a new json setting, `shellLayout`,
with `shellLayoutMode` (`suggested` | `fixed`), added next to the Dashboard's
existing `layout` / `layoutMode` in the Portal's built-in list
(`dashboard_schema()`). That is the one Portal change in this design: two
entries in one Rust file plus their tests. No table, route, job or migration.
The new json value is stored opaque (the `layout` validator is specific to
that key), capped at 64 KB. A Portal that has not been updated refuses the
write; Mini then shows "Your Portal needs an update for team sidebar and top
bar layouts" and everything else keeps working.

The Dashboard part keeps using the setting it has, unchanged. Publishing is
"Make this the team layout for…", offered only to people who hold the manage
permission at that level; the Portal enforces it regardless.

Members: Mini reads the resolved setting for the active workspace or project
through the existing `org-config` route.

- `suggested`: the picker shows "Team layout" beside "My layout". Following
  is the default for a new member with no layout of their own; anyone with
  their own keeps it until they switch.
- `fixed`: the team layout is applied and the editor is read-only for the
  covered regions, with the reason shown.

Project beats workspace beats org, as app configuration already resolves.

### 5. Clone and propose

"Make my own copy" on a team layout creates a personal layout carrying
`base`. "Propose to team" sends it as a message to that workspace's or
project's conversation. A manager sees it in the picker under "Proposed
changes" with "Make this the team layout"; accepting writes the setting. If
the team layout changed since the clone (`rev` differs), Mini says so before
they accept. No merge: the manager picks one or the other.

### 6. Keeping stored layouts from breaking

This is the main risk of storing anything, so it gets its own rules.

- **The Portal stores it as opaque JSON.** It never reads inside, so a Portal
  upgrade cannot break a layout and there is nothing to migrate server-side.
- **Versioned envelope, versioned parts.** A reader upgrades older versions
  step by step (`v1 -> v2 -> …`) on read. Stored values are not rewritten
  until someone saves again.
- **Newer than this Mini understands: refuse whole.** Mini says "made with a
  newer Mini" and nothing is applied. No partial application.
- **Tolerant inside a known version.** Unknown fields are ignored. A pane
  whose app is not installed is skipped. A region id that no longer exists is
  dropped. The person is told exactly what was skipped ("2 panes skipped:
  Canvas is not installed") instead of getting a silent difference.
- **Golden fixtures.** One stored bundle per released version is checked into
  the repo with the result it must decode to. Changing the format without a
  migration fails the tests. This is what keeps a future change from quietly
  breaking layouts already sitting in a Portal.
- **Size is checked before sending.** Over the cap, Mini refuses with a clear
  message and says which part is too large. It never truncates.
- **A broken team layout never locks anyone out.** If the team value cannot
  be decoded, members stay on their own layout, `fixed` is not enforced, and
  managers see the error where they publish.
- **Offline.** The last good team layout comes from the host's existing
  org-config cache.

### 7. Who can do what

| Action | Who | Enforced by |
|---|---|---|
| Share to a person | Any member who can message them | Portal conversations |
| Publish a team layout | Manage permission at that level | Portal app configuration |
| Follow / keep own (`suggested`) | Each member | Local choice |
| Propose a change | Any member of that workspace or project | Portal conversations |
| Accept a proposal | Manage permission at that level | Portal app configuration |

## Constraints

- No new Portal tables, routes, jobs or migrations. One Portal code change:
  two settings added to the built-in Dashboard list (pending "Open for you").
- No Portal connected: sharing actions are hidden; personal layouts work as
  today.
- 16 KB per shared message, 64 KB per team setting.
- Repo rule: each phase touches at most 5 files and waits for approval.
- Rust cannot be built in this worktree while the disk is this full (main's
  `target` is 53 GB). The Portal phase needs a shared `CARGO_TARGET_DIR` or
  freed space; the plan must say which.

## Phases

1. Bundle format, codec, migrations scaffold, golden fixtures. Pure code.
2. Share to one person and receive (shell parts), "Shared with me".
3. Portal: `shellLayout` / `shellLayoutMode` in `dashboard_schema()`, tests.
4. Team layout for workspace and project (shell parts), `suggested` / `fixed`.
5. Clone and propose, "Proposed changes".
6. Dashboard part: join the bundle, share to a person, propose.

## My calls (correct any of these)

- "User level" means a person's own layouts plus sending one to another
  person. It does not mean syncing between a person's devices.
- Team shell layouts get their own setting. Folding them into the Dashboard's
  existing `layout` value is not possible: the Portal drops anything in it
  that is not a widget list.
- Received and proposed layouts appear only in the layout picker. This change
  does not build a message reader.
- The shared Dashboard part is widgets and sizes only, in both lanes.
- No merging of proposals. Accept replaces.
- New members with no layout of their own follow a `suggested` team layout by
  default.

## Settled by the code check

- A message can go to exactly one person (`ConversationKind::Dm`).
- Mini has no message reader, so received and proposed layouts appear only in
  the layout picker.
- A new Dashboard setting needs no package republish, but it does need a
  Portal code change and release (see below).
- The Dashboard's team value is `{items}` only; the bundle's `dashboard` part
  uses that shape.

## Open for you

1. **One small Portal change.** Team sidebar / top bar / pane layouts need
   `shellLayout` and `shellLayoutMode` added to the Portal's built-in
   Dashboard settings. Two entries, one file, no table or route, but it is a
   Portal release. The alternative with no Portal change at all is to keep the
   team layout as a message in the workspace or project conversation and let
   Mini decide whose message counts. That is weaker: the Portal would no
   longer enforce who may publish, and `fixed` could not be trusted.
   Recommended: make the Portal change.
2. **Dashboard styling in team layouts.** A team Dashboard layout carries
   which widgets, their sizes and the custom widgets among them, not widget
   styling. Carrying styling means widening the Portal's validator.
   Recommended: leave it out for now.

## Still to measure — the plan's first task

That a real layout fits: a heavily customised `shell` part against 16 KB (a
message) and 64 KB (a setting). If a typical one does not fit in a message,
sharing to a person falls back to approach 1 (a file) for that lane only.

## Left to the builder

File layout, names, the card's visual design, exact wording, and how the
codec is shared between the shell and the Dashboard.

## Implemented (2026-11-22)

Approved and built as option 2: no new Portal tables, routes, jobs or migrations.

### Re-checked against main on 2026-11-22

Every "what exists today" claim still holds. Where the check found more, the build adapted:

- `STORE_BYTES_MAX` (1.5 MB) is in the shell (`ui/shell/src/state/layoutEdit.ts`), not `sdk/types/layoutEdit.ts`. A personal
  store can be far larger than either lane, so `fits` is a real limit, not a formality.
- `dashboard_schema()` has a twin in `apps/dashboard/manifest.json` (`orgSettings`), and a test keeps the two equal. The Portal
  change therefore touched two files: `appconfig.rs` and the manifest.
- The `layout` setting's description lists `builtin:today`, but `dashboard_layout()` refused it, so a team layout with the
  Today widget could not be published. Fixed: the validator now accepts `today`, and a test covers it.
- The host's `org-config` route answers 404 when the app is not installed. Team layouts therefore need the Dashboard installed
  on that Mini, and without it Mini shows no team layout.
- Proposals need a workspace or project conversation. Open channels already exist (`open: true`, joined by asking for the title
  again), so proposals go to the open channel "Mini layouts" in that scope. A manager's Mini joins it before reading.
- Top-bar action choices (`topbar.actions.<appId>`) are stored outside `LayoutEditStore` and are **not carried** in v1.
- No screen shows a person a message from another person, in `ui/shell` or in `apps/` (the Agent reads bot work only). The
  claim stands.

### Measured (the plan's first task)

A heavily customised shell part was measured, with every region setting padding, margin, gap, radius, border and weight
(about 125 bytes per region; `sdk/js/test/layoutBundle.test.ts`):

- 120 regions fit a 16 KB message.
- 180 regions come to about 23 KB. That is too large for a message but fits the 64 KB setting.

Lane 1 (a file) was therefore built as the fallback for a person. Too large for a message, the Share dialog says which part is
largest and offers "Save as a file instead". "Open a layout file…" in the picker reads the file like any received layout and
needs no Portal.

### What was built

- **Codec** `sdk/types/layoutBundle.ts` (`@mini/types/layoutBundle`), used by both the shell and the Dashboard. It provides
  `encodeBundle`, `decodeBundle` (the arrangement parser is passed in), `fits`, `pickParts`, the message format
  (`layoutSubject` / `layoutMessageBody` / `parseLayoutMessage`) and `revOf` (a hash of canonical, key-sorted JSON).
  - `MIGRATIONS` is a scaffold: v1 is the first version.
  - A newer layout, or one with nothing usable, is refused whole.
  - Unknown fields, regions and apps are dropped and named.
  - It never carries `sites` or `workspaces`.
  - Golden fixture: `sdk/js/test/fixtures/layout-bundle-v1.json`.
- **Portal**: `shellLayout` (json, default `{}`, stored opaque) and `shellLayoutMode` (`suggested` | `fixed`) are added to
  `dashboard_schema()` and the manifest. Tests are in `appconfig.rs` and `tests/appconfig.rs`: opaque round trip, who may write
  at each level, project beats workspace, the 64 KB cap, and the pinned "is not a setting of" text that Mini turns into "Your
  Portal needs an update…".
- **Shell** (`ui/shell/src/state/sharedLayouts.ts`, `frame/LayoutPicker.tsx`, `frame/ShareLayoutDialog.tsx`):
  - **Saved layouts.** An entry can carry `look`, `dashboard`, `lookOnly` and `base`, all validated in `parseSavedLayout`. Save a
    copy is refused when 40 layouts are already saved, and never evicts one.
  - **Share to a person.** "Share…" is on each saved layout, on "Share what's on screen…" and in the layout editor's save dialog.
    The person picks someone from the org directory, the parts and the custom widgets. Mini sends one direct message to that person.
  - **Shared with me.** It lists Preview, Save a copy and Apply. The sender shown is the Portal's, never the bundle's own `from`.
    Apply sets the look as "My layout", with an Undo toast that puts the old one back.
  - **Team layout.** "Make this the team layout…" is offered only to the workspace admin, the project manager or an org
    owner/admin. Publishing makes two writes: the shell parts go to `shellLayout`, and the Dashboard part goes to its existing
    `layout` setting. An old Portal therefore still takes the Dashboard part.
    - Members read the team layout through `org-config` (cached offline).
    - Suggested: members with no own layout follow it, with "Use my layout" / "Use team layout" to switch. Saving "My layout"
      stops following.
    - Fixed: the team's regions are layered over the person's own, and the editor refuses to change those regions, with the
      reason shown. The existing guards (`shellCss`: way back, locked keys) still apply.
    - A fixed team layout's panes are applied once per team value per workspace or project, so people can still move panes
      afterwards. A suggested one's panes are applied only when the person clicks "Use team layout", so nobody's open views close
      by themselves.
    - Switching workspace drops the old team layout at once. "Revert to original" also stops following a suggested one.
    - A team value that cannot be decoded is ignored for members and shown as an error to managers.
  - **Clone and propose.** "Make my own copy" saves the copy with `base`, and "Propose to team" sends it to the scope's
    "Mini layouts" channel, after asking when custom widgets in it have something typed in them. Managers see these under "Proposed changes" with "Make this the team layout". If `rev` differs from
    the current team layout, Mini asks first. Proposals are never merged: accepting replaces the team layout.
- **Dashboard** (`apps/dashboard/src/core/layoutPart.ts`, `inbox.ts`, `worker.ts`, `manifest.json`):
  - `dashboard.widgets.list.v1` also returns the part with the custom widgets in it.
  - The new `dashboard.layout.apply.v1` action queues a received part in the existing inbox. The Dashboard applies it as the
    person's own (`edited`), and a fixed team Dashboard still wins.
  - The Dashboard has no undo, so the person's own custom widgets are kept, after the shared ones. The manifest version went to
    1.3.0, following the earlier commit that added actions.
- **Wire check**: `crates/mini-portal/tests/messages.rs` replays the shell's exact requests. They cover a DM to `user:<id>`,
  `?kind=dm`, the latest page with `?limit=`, a body containing `@` read back byte for byte, and a second member joining the open
  "Mini layouts" channel.

### Not done / left open

- `packages/catalog.json` was not regenerated. It still lists the Dashboard's old actions and settings, so the Dashboard part
  stays inert in a packaged build until the next pack (`tools/pack-apps.mjs`).
- Pop-out windows (`PopWindow.tsx`) do not wire shared layouts, so a fixed team look is not applied there.
- There is no "remove the team layout" button. A manager can publish another layout, or clear `shellLayout` through the
  Portal's app configuration.
- Accepted proposals and old shares stay listed; there is no dismiss.
- Not run: mini-host tests, a real Portal end to end, or a visual check of the picker and dialog.
- Top-bar action choices are not carried (see above).
- The arrangement of a `fixed` team layout is applied once per team value but not locked. People can still move panes; only the
  editor's regions are read-only.
- Received layouts are read from the 30 most recent direct conversations and the last 100 messages of each.
- The repo rule of at most 5 files per phase was not kept for phases 2, 4 and 5. They share one state module and one picker, so
  they were built and committed together.

