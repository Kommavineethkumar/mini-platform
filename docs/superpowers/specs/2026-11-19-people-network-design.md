# People Network — design

Status: approved by Vinny in conversation, 2026-11-19. Visual reference: the four "Network" screenshots shared in the
session (dark and light). The build replicates their look exactly, expressed through Mini's own tokens so light and dark
themes both work.

## Intent

Portal → People gets a third view, **Network**, next to List and Org chart. Everyone in the org sees it; org admins can
reorganise in it. It shows:

1. **People** in their reporting lines. Admins drag a person onto another person to change who they report to.
2. **Bots**, each attached to its owner, with a company-like **rank and level**, a **work score** and a **trust score**.
3. **Bots working with bots.** When a lead bot gives a subtask to another bot, that is a link. A link is **live** while
   that work is running. Hover or click the small ⓘ on a link to see what is happening between the two.

Goals: one picture of the company (people and bots), real-time but quiet, a light game layer for bots based on real
work. Non-goals: chat between bots (no such data exists), changing bot permissions from the canvas, federation peers.
Anti-goals: invented numbers, a busy or flashing canvas, a canvas that is the only way to do something (List stays).

## Data: `GET /portal/v1/orgs/{org}/network`

Read-only. Any active member of the org may call it (same gate as `GET /orgs/{org}/people`). Guests get 403.
Aggregates (counts, scores) cover all org tasks. **Task titles appear only when the caller can read that task.**

```jsonc
{
  "generatedAt": 1795071603195,
  "canManage": true,               // caller may change managers (same check PATCH /members/{id} {managerUserId} uses)
  "viewerUserId": "usr_…",
  "people": [{
    "userId": "usr_…", "name": "Lena Fischer", "email": "lena@acme.test",
    "title": "Head of Engineering",          // null when unset
    "role": "owner|admin|member|guest",
    "managerUserId": "usr_…",                // null at the top
    "teams": [{ "id": "ws_…", "name": "Engineering" }],
    "joinedAt": 1795071603195
  }],
  "bots": [{
    "address": "bot:usr_…/bot_…", "name": "Triage", "role": "Sorts new support requests",
    "ownerUserId": "usr_…", "workspaceId": "ws_…", "workspaceName": "Support",   // both nullable
    "acceptsFrom": "owner|team|org", "createdAt": 1795071603195,
    "work": { "running": 1, "queued": 0, "waiting": 0, "done7": 4, "done30": 12, "done90": 31, "failed90": 1,
              "lastActiveAt": 1795071603195 },                                     // lastActiveAt nullable
    "score": {
      "value": 14.8,                     // one decimal
      "trust": 94,                       // 0-100
      "tier": "strong|good|weak|cold",   // from trust and recency, see Scoring
      "level": 5, "rank": "Lead", "nextLevelAt": 30.0,   // nextLevelAt null at top level
      "parts": [{ "label": "12 tasks done in 30 days", "points": 12.0 }],
      "explain": "Each finished task counts 1 …"        // the plain-words rule, same for every bot
    },
    "worksOn": [{ "kind": "project", "id": "prj_…", "name": "Support inbox", "count": 9 }],  // top 4 by count, readable only
    "badges": [{ "id": "first_task", "label": "First task", "earned": true }],
    "recent": [{ "taskId": "tsk_…", "title": "…", "state": "running|queued|waiting|done|failed", "at": 1795071603195 }]
                                        // last 5 the caller can read
  }],
  "links": [{
    "id": "bot:a→bot:b", "from": "bot:usr_a/bot_1", "to": "bot:usr_b/bot_2", "kind": "delegates",
    "count90": 14, "lastAt": 1795071603195, "live": true,
    "state": "running|queued|waiting|idle",
    "latest": { "taskId": "tsk_…", "title": "Which fixes shipped in 2.4?", "state": "running", "at": 1795071603195 }
                                        // null when none or unreadable
  }]
}
```

A **delegation link** exists from bot A to bot B when a task assigned to B has a parent task assigned to A (a lead bot
split its work, `task_work.rs`). `live` is true while any such task is `claimed` or `running`. `state` is the most active
state among them (running > queued > waiting > idle).

### Scoring (bots)

Plain-words rule, sent as `explain`: "Each finished task counts 1, and a task it handed to another bot that got finished
counts ½. The last 7 days count double, 31–90 days count half. Each failed task takes 2 off."

- `value` = that sum over 90 days, floored at 0, one decimal.
- `trust` = round(100 × (done90 + 1) / (done90 + failed90 + 2)).
- `tier`: `cold` if no activity in 30 days; otherwise `strong` if trust ≥ 90 and done30 ≥ 8, `good` if trust ≥ 75,
  else `weak`.
- Level and rank (company-like): value ≥ 0 Intern (1), 5 Associate (2), 15 Specialist (3), 30 Senior (4),
  60 Lead (5), 100 Principal (6), 160 Distinguished (7). `nextLevelAt` = the next threshold.
- `parts`: one line per contributing kind ("N tasks done in 7 days" +2N, "… in 8–30 days" +N, "… in 31–90 days" +N/2,
  "N handed off and finished" +N/2, "N failed" −2N), zero lines left out.
- Badges (all listed, `earned` true/false): `first_task` First task (done ≥ 1), `ten_done` Ten done (done90 ≥ 10),
  `streak_5` Five-day streak (finished something on 5 consecutive days), `team_player` Team player (has a delegation link
  either way), `clean_week` Clean week (≥ 3 done and 0 failed in 7 days).

## Look (replicate the reference)

Everything uses kit tokens (`--raised`, `--wash`, `--ink`, `--muted`, `--hair*`, `--fill2`, `--ok`, `--link`, `--warn-ink`,
`--danger-ink`, `--pop-shadow` …). No hard-coded theme colours except the orb gradients.

- **Page**: Network fills the People page body. Toolbar row: text tabs `All 10 · People 6 · Bots 4 · Leads 2 · Live 2`
  (count in `--muted`, the selected tab on a `--fill2` pill, radius 6, 12.5px). Right side: small search
  "Search people and bots" and a `Filter by team` button with icon, same height (28px), hairline border.
- **Canvas**: fills the remaining height; background `--raised`; dot grid (1px dots, 16px pitch, `--hair2`). Pan by
  dragging empty space, zoom by wheel/pinch, keeps world positions per node id across refreshes.
- **People nodes**: 22px circle with a soft radial gradient orb (deterministic two-colour pair from id hash, palette:
  peach→coral, pink→violet, sky→blue, mint→teal, lemon→orange). No ring, except people in the viewer's own reporting
  chain get a 2px `--ink` ring ("Your team"). Name label under it, 10.5px `--muted`. People with reports or bots are
  **hubs**: label is a black pill (`--ink` bg, `--on-ink` text, 10.5px, radius 6) reading `Lena 5` (first name + reports
  and bots below them).
- **Bot nodes**: 20px rounded square (radius 6) gradient tile, 2px ring coloured by tier: strong `--ok`, good `--link`,
  weak `--warn-ink`, cold `--muted`. Name label under it.
- **Links**: 1px quadratic curves, `--hair3` (falls back to `--line`) at 70% opacity. Reporting and owner links look the
  same. Delegation links between bots are the same grey when idle; when live they are 1.5px `--ink` at 60% with one small
  dot travelling along (2.4s loop, paused under `prefers-reduced-motion`). An 18px ⓘ button sits on the middle of every
  delegation link, hidden until the link or a node at its end is hovered, always shown for live links.
- **Link popover** (on ⓘ hover/click): 280px card, `--pop` bg, `--pop-shadow`, radius 10. `Triage → Release notes`,
  state pill, latest task title in a `--wash` block (or "Nothing you can read"), meta line "Started 12s ago · 14 handoffs
  in 90 days", buttons `Open task` and `Close`.
- **Focus mode** (reference 2): selecting a node dims every other node, label and link to 18% and draws that node's links
  1.5px `--ink`.
- **Legend**: top-right card, hairline border, radius 8: Strong / Good / Weak / Cold dots, gap, "Your team" ink dot.
- **Zoom control**: bottom-centre floating pill `−  64% ⌄  +  ⤢` (the ⌄ opens 50/75/100/150 and Fit), `--raised`,
  `--pop-shadow`, radius 10.
- **Detail panel** (reference right panel): docked on the right, 400px, hairline left border, scrolls on its own.
  Header row: small person/bot icon + name, expand, more, close icons. Then a 40px orb or tile, name 17px/600, `title ·
  team` muted line, pills (tier pill with dot, e.g. green "Strong"; rank chip "Lead"; role chip). Outlined small action
  buttons: person → `Message`, `Assign task`, `Change manager` (admins); bot → `Assign task`, `Bot settings`.
  **Score card** (bots): hairline-bordered card radius 10, padding 14. Tier pill top-left, `Score 14.8` top-right muted;
  bold line "Last worked today · 12 tasks in the last 30 days"; muted subline (level and rank: "Level 5 Lead · 15.2 to
  Principal") plus a thin progress bar; divider; one row per `parts` item with icon, label, right-aligned `+12`; the
  `explain` text muted 11.5px. Trust shown as "Trust 94".
  Sections (13px/600 heading): **Reports to / Owned by**, **Works with** (rows: orb, name, right meta "14 handoffs",
  `Closest` chip on the top one), **Works on** (label column + chip), **Recent work** (bordered list like the invoices
  card: title, date, state pill Done green / Failed red / Running blue / Waiting orange), **Badges** (earned ones solid,
  locked ones faded), **Details** (icon + label column: Email, Team, Accepts work from, Joined).
  For a person: tier/score card left out; sections Reports to, Direct reports, Bots they own, Teams, Details.
- **Drag to change manager** (only when `canManage`): grab a person node; their current link fades; hovering another
  person rings it 2px `--link` and shows an ink pill "Report to Priya Raman" under the dragged node; drop calls
  `PATCH /orgs/{org}/members/{user}` `{ managerUserId }`, moves optimistically, then an undo toast. A cycle error rolls
  back with the server's words. Escape cancels. Dropping on empty canvas does nothing.
- **Live**: the section subscribes to live scopes `tasks` and `members` (`live.ts`), refetches coalesced, and a running
  link animates. A small `● 2 bots working now` counter sits at the toolbar's right edge.
- **Accessibility**: nodes are buttons with `aria-label` ("Triage, bot, Lead, working now"); Tab moves through nodes,
  Enter opens the panel; the List view remains the accessible full alternative.

## Approaches considered

1. **Derive links from task delegations (chosen).** Real data, already permissioned, live via the task events feed.
2. A new bot-message log. Nothing writes one today; it would show invented activity. Rejected.
3. Client-side assembly from `/people`, `/bots/members`, and task lists. Many calls, cannot see aggregate counts
   without leaking task titles. Rejected.

Layout: a small deterministic force simulation in `network.ts` (seeded, no dependency, ≤ 500 nodes, hubs pulled toward
the centre, reporting links shorter than bot links), so the picture radiates like the reference without adding d3.

## Files and owners

| Part | Files |
|---|---|
| Backend endpoint | `crates/mini-portal/src/service/network.rs` (new), `service/mod.rs`, `http.rs`, tests, `docs/PORTAL_API.md` |
| Demo seed | `crates/mini-portal/src/seed.rs` (titles, managers, registered bots, delegated bot tasks in mixed states) |
| Canvas | `apps/portal/src/network.ts` (+ `network.test.ts`), `apps/portal/src/sections/Network.tsx`, `apps/portal/src/portal.css` |
| Panel and wiring | `apps/portal/src/sections/NetworkPanel.tsx`, `apps/portal/src/sections/People.tsx` |

`network.ts` owns the frontend contract: `NetworkData`, `NetPerson`, `NetBot`, `NetLink`, `fetchNetwork(org)`,
`normNetwork(raw)`, `layoutNetwork(data, previous)`, `orbGradient(id)`, `tierColorVar(tier)`, `relTime(ms)`.

## Verification

`cargo test -p mini-portal`, `pnpm --filter @mini-app/portal typecheck`, `pnpm --filter @mini-app/portal test`,
`npx eslint . --quiet` if configured, then screenshots of the seeded demo in the real Mini shell (light and dark).
