# Shareable layouts — design

Date: 2026-11-21. Branch: `shareable-layouts`. Status: awaiting approval.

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
    "dashboard":   { "items": [ { "widget": "...", "size": "m" } ] }
  }
}
```

The `dashboard` part is deliberately the shape the Portal already accepts for
the Dashboard's team layout: which widgets, in what order, at what size, up
to 40. Widget styling and custom widgets are not carried. Using one shape for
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
   which widgets and their sizes, not widget styling or custom widgets,
   because that is all the Portal accepts today. Carrying more means widening
   the Portal's validator, a second Portal change. Recommended: leave it out
   for now.

## Still to measure — the plan's first task

That a real layout fits: a heavily customised `shell` part against 16 KB (a
message) and 64 KB (a setting). If a typical one does not fit in a message,
sharing to a person falls back to approach 1 (a file) for that lane only.

## Left to the builder

File layout, names, the card's visual design, exact wording, and how the
codec is shared between the shell and the Dashboard.
