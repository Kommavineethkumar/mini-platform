# Onboarding with the live, locked sidebar

Approved in conversation on 2026-11-21 (mockup reviewed, then "start the implementation").

## Intent

First run felt flat, unstructured and a little overwhelming: a full-page form with no sense of the product behind it.
The new first run opens the real Mini window. The real sidebar is on screen from the start, locked, and reacts to each
choice, so setup also teaches how the sidebar works.

## Goals

- The app opens straight into the shell: the real `Sidebar` component, the real theme and tokens, onboarding in the content area.
- The sidebar is locked during setup. Only the window controls (close, minimise, maximise) work.
- The workspace name in the sidebar follows the name field as it is typed.
- Picked apps appear in the sidebar's app list with a download mark. Nothing installs until the last step.
- Joining a portal and starting a portal are one "team" step in the same flow, not separate paths chosen up front.
- After joining, both the personal workspace and the team workspace can be configured.
- One thing per screen, short copy, existing motion tokens. Reduced motion is honoured.

## Non-goals

- No new sidebar design, no copy of the mockup's styling, no new colour or radius tokens.
- No change to what a finished setup produces (same workspace, apps, model, engine, recovery key).
- No new animation library.

## Anti-goals

- A sidebar that can be clicked into half-configured state.
- Apps installed before the person confirms, or a draft that outlives setup.

## Constraints

- `docs/design/onboarding-and-tactile-craft.md` stays the contract for express first run, resume, the recovery key and tactile craft.
- Resume after quitting half-way keeps working (`mini.onboarding.progress`).
- Core pages import shell state only through the paths they already use.

## Approaches

1. **Real shell, locked (chosen).** `Gate` mounts the real `Sidebar` beside the onboarding page; a small `setupDraft` signal
   carries not-yet-applied choices (typed name, picked apps) to the sidebar. Real component, real theme, little new surface.
2. Drawn preview of a sidebar inside the onboarding page. Rejected: it replicates the sidebar and drifts from it.
   Changed on 2026-12-24 by D153: the owner chose a drawing of Mini's window beside the steps, in addition to approach 1, not in place of it.
3. Apply every choice immediately and let the unlocked shell show it. Rejected: installs before confirmation, and quitting
   half-way leaves a half-configured profile.

## Parts

- `state/setupDraft.ts`: `setupDraft` signal (`workspaceName`, `apps` with `queued` / `installing`), `patchSetupDraft`, `clearSetupDraft`.
- `frame/Frame.tsx` `Gate`: the shell layout with the real sidebar, `inert`, plus the onboarding page in `main`. Global shortcuts stay off, as today.
- `frame/Sidebar.tsx`: reads the draft. The workspace label prefers the typed name; pending apps render as app rows with a download mark, using the existing update-badge treatment.
- `pages/onboarding`: one flow. Welcome, name your space, team (join, start a portal, or not now), browser engine, apps, model, finish.
  The team step folds in the existing account, managed and portal screens. The apps step publishes picks to the draft.
  The finish step marks each app `installing` as it downloads and removes it once installed.
- Unlock: finishing or skipping clears the draft and leaves first run, which removes the lock.

## Left to the builder

Exact class names, transition timings within the existing tokens, and how the pending rows sit in each sidebar layout.
