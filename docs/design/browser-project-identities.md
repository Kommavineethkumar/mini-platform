# Browser identities by project (Prompt 33)

Status: built 2026-11-22 on branch `p33-browser-project-identities`. Checked on macOS only (macOS 27.2.1, Google Chrome
158.0.8127.36). **Windows and Linux were not built or run** for this work; see the matrix.

This is about where site state lives (sign-ins, cookies, storage, history), not about sharing research packets
(Prompt 25) or walkthroughs (Prompt 41). It builds on the store model of CONTRACT § 3.1 / § 3.6 and the person/agent actor
split of `data-protection.md` (DP12, D7).

## What a person can predict

Every tab is in exactly one **identity**, chosen when the tab opens and never changed afterwards:

| Identity | Engine store | Kept | Who uses it |
|---|---|---|---|
| Personal | `personal` | yes | the person, by default |
| A project | `project-<key>`, one per Portal project | yes | the person, for that project's accounts |
| Agent | `agent` | yes | agent runs (unchanged) |
| Private | `private` | no | private tabs (unchanged) |

- **Before navigating.** The identity chip sits at the start of the address bar (and as the first item of the shell's top
  band when it hosts the bar). A new tab with nothing typed already shows the profile it will sign in with. The chip's
  label says whose sign-ins these are; its title and accessible name say where site state is kept.
- **Where a link opens** (`core/identity.ts` `planLink`, in this order):
  1. A link that names a project (`open.url` data `{url, project: {id, name?}}` or `project: "<id>"`) opens in that
     project's profile. If there is no profile for it here, Mini asks: make the profile, open in Personal on purpose, or
     cancel. It never opens in another profile. Projects are matched by Portal project id, never by the derived key.
  2. A link or pop-up from a page opens in the page's identity (project stays project, private stays private, agent stays
     agent). "Open beside" and Duplicate keep the tab's profile.
  3. Anything else (a link from another app with no project) opens in Personal.
- **New tabs** open in the profile picked in the chip's panel ("New tabs open in"). Picking another one never moves open
  tabs; the toast says how many stay in their own profile.
- **Reopening Mini.** Tabs come back in their own profile (`Tab.profile` is stored with the tab). Shift+Cmd+T brings a
  closed tab back in its profile. A tab whose project profile is no longer on this computer does not open: it shows "This
  tab is waiting for its project profile" with Open in Personal and Close.
- **Clearing one profile** (chip panel → "Clear this project profile…"): its tabs close, then every engine deletes that
  store's site data, the Browser deletes the profile's history (its own list and the host's rows with that profile) and
  remembered site permissions. Optionally the profile is removed. Personal, agent and private are refused by this op; they
  keep Delete Browsing Data.
- **History.** The address bar suggests only visits made in the tab's own profile (a project tab never suggests personal
  pages, or another project's; `historyFor`). The History page lists every visit, marks a project visit with its
  profile's name, and opens a row again in the profile it was visited in.
- **Keyboard.** Mod+Alt+P (or Mod+Option+P on a Mac, matched by the physical key) opens the chip's panel. The profile list takes focus: Up/Down/Home/End move, Enter or Space
  choose, Escape closes, 1–9 choose directly. The list is a `listbox` with `aria-activedescendant`.

**Workspaces.** The Browser keeps its tabs and its list of project profiles per Mini workspace (app storage is
`app:<id>:<workspace>`), but engine stores are per computer. So a profile's key is made from the Portal project id alone
(a folder-safe form of the id plus an FNV-1a hash of the exact id): the same project has the same store in every
workspace, and two projects never share one, even if their ids read alike. "Switching projects while tabs are open" was
checked as switching the profile new tabs use (open tabs keep theirs; `profiles.test.ts`, `core/identity.test.ts`); a
change made in another Browser view reaches this one through `storage.changed` and tabs that were waiting open.

## How it is built

- `apps/browser/src/core/identity.ts`: the pure model (identities, keys, labels, `planLink`, `restorePlan`, `pickerKey`,
  `switchDefault`, `clearPlan`). `profileState.ts` holds the signals and the reopen guard; `profiles.ts` the actions;
  `ui/Identity.tsx` the chip, picker and dialogs. `pages.ts` passes `project: <key>` to `host.webview` `create`, refuses a
  project tab in the iframe fallback (a frame would share the shell's cookies), and believes an engine that answers
  `store_unavailable`.
- Host (`mini-host/src/engines`): `Store::Project(ProjectKey)`; the key is 1–32 of `a-z 0-9 -` and is the store name
  `project-<key>`, also the Chromium profile folder `<profile>/engines/<pack>/profiles/project-<key>`. `create` takes
  `project`; it is refused together with `private` or `agent`. New op `clearStore {store}` (Browser only, never an agent
  actor, project stores only) stops that store's browser and deletes its folder in every Chromium pack, then forwards to
  the built-in engine.
- Desktop (`mini-desktop`): the same store. On macOS each project gets its own `WKWebsiteDataStore` identifier
  (`project_store_id`: `mprj` + 12 bytes of FNV-1a of the key, stable across runs). `clearStore` removes
  `allWebsiteDataTypes` from that store only (`removeDataOfTypes:modifiedSince:distantPast`) and forgets its remembered
  permissions. Site permissions (`webdata/site-permissions.json`) are kept per store name.
- History (`mini-store` v4): `history.profile` column (NULL = personal), plain like the actor so retention and per-profile
  clear need no unsealing. `POST /api/v1/history` takes `profile` for a person's visit (an agent visit never carries one);
  `GET ?profile=personal|project-<key>` filters; `DELETE ?profile=project-<key>` clears one project's history. Backups
  carry the field.

## Isolation matrix (macOS only)

"Verified" means a check ran on this Mac against a local test site and passed. Everything else is **unverified** and must
not be described as isolated in product copy.

| Path | What | State | How it was checked |
|---|---|---|---|
| Built-in WebKit, macOS 14+ | cookies apart (personal, 2 projects) | **verified** | `cargo run -p mini-desktop --example profiles` (real window, `http://127.0.0.1:47833`) |
| Built-in WebKit, macOS 14+ | `localStorage` apart | **verified** | same |
| Built-in WebKit, macOS 14+ | state kept across reopening (process restart) | **verified** | same, second run with `MINI_PROFILES_PHASE=read` |
| Built-in WebKit, macOS 14+ | clear one project; personal and the other project keep theirs | **verified** | same |
| Built-in WebKit, macOS 14+ | IndexedDB, Cache Storage, service workers, HTTP cache apart | unverified | separate `WKWebsiteDataStore` by design; not exercised |
| Built-in WebKit, macOS 14+ | remembered site permissions apart, cleared with the profile | unit-tested only | `autostate::tests::each_project_profile_remembers_its_own_permissions_and_clears_alone` |
| Built-in WebKit, macOS 14+ | third-party cookie policy per project store | unverified | the op accepts project stores; not exercised |
| Built-in WebKit, before macOS 14 | project cookies carried in or out ("Reopen in …") | **refused by design**, unverified | `cookies.export`/`cookies.import` answer `store_unavailable` for a project store instead of reading the shared default store |
| Built-in WebKit, before macOS 14 | project pages | **refused by design**, unverified | no older Mac available; `create` answers `unsupported_role` / `store_unavailable` instead of sharing the default store |
| Chromium pack (headless Chrome 158) | cookies apart (personal, 2 projects) | **verified** | `cargo test -p mini-host --test engines project_profiles` |
| Chromium pack | `localStorage` apart | **verified** | same |
| Chromium pack | state kept across an engine restart (idle stop, as when Mini quits) | **verified** | same |
| Chromium pack | clear one project deletes only its profile folder | **verified** | same |
| Chromium pack | IndexedDB, cache, service workers apart | unverified | separate `--user-data-dir` per store by design; not exercised |
| Engine switch with migration | project profiles' cookies | **not carried** | switch moves personal and agent only; project tabs sign in again after a switch. "Reopen in …" for one tab carries that tab's own store |
| Preview frame (no desktop) | project tabs | **refused** | unit test; a frame cannot keep sign-ins apart |
| Browser UI: identity before navigation, link rules, reopen hold, keyboard picker, switch with tabs open, clear one, history suggestions | | **verified (unit + DOM)** | `apps/browser`: `core/identity.test.ts`, `ui/Identity.test.tsx`, `profiles.test.ts`, `pages.test.ts` "project profiles", `ui/Main.shortcuts.test.ts` |
| Host history per profile | list, clear one, survives restart | **verified** | `cargo test -p mini-host --test data_protection_ext each_browser_profile` |
| WebView2 (Windows) | anything | **not run** | code path written (`mini-<store>` profile name), not compiled here |
| WebKitGTK (Linux) | anything | **not run** | code path written (one `WebContext` per project folder), not compiled here; `clearStore` answers `unsupported_role` |

Not done: no end-to-end run of the whole Browser app in the desktop window (the checks above drive the engines and the
Browser's code separately); no Portal-side deep link sender yet (any app can send `open.url` with `project`); the
WebKit example writes to the example program's own WebKit stores, never an installed Mini's.
