# Reference: "Aurora" multi-agent workspace (Tanjim, X post 2026-10-12)

Source: the 41 s demo video in the X post "Meet Aurora, Multi agent working for you while you sleep!" and its live demo (orbit-agent-workspace.vercel.app), inspected 2026-11-07. The numbers below were read from the live page's computed styles. Use this as a reference for **feel**, not as a design to copy: no names, assets or layouts are taken over.

## Features worth learning from

| Area | What Aurora does | Mini today | Take-away for Mini |
| --- | --- | --- | --- |
| Workspace tabs | One tab strip mixes entity types: Home, a task, a chat, a file (`page.tsx`), a doc (`research.md`), Projects, Agents. A dot marks unsaved or live items | Panes + sidebar entries per app | Sidebar entries already mix kinds. Add the **live dot** (agent working) and **unsaved** state to entries and pane headers |
| Home | Agent "orbit": a central lead agent with a face, satellites orbiting. A composer "Ask Atlas anything, or describe a task…" routes to the right agent. Suggestion chips, then "Needs you", Tasks and Recent activity | Dashboard app is new in this wave | The Dashboard's first screen: composer + "Needs you" (Requests) + tasks + activity widgets. The orb exists in Voice Island; reuse its feel for the agent's presence |
| Agent presence | Every agent has a state: Working / Thinking / Idle / Needs you / Blocked / Offline. A live line ("Reading 6 of 12 sources") with a thin progress underline | Island shows runs; sidebar "Chats and runs" | Make agent run state first-class in the sidebar and island: one line of live text, a progress hairline, and a "needs you" ring |
| Right panel | Agents (Active / Idle / Offline) + Context tab; footer stats Run #218 · Elapsed · Tokens | Agent app panel | A compact run inspector (elapsed, tokens) in the Agent panel footer |
| Notifications | Stacked toasts bottom-right with an inline action: "Quill needs your approval [Approve]", "Forge is blocked [Resolve]" | Toasts without stacking; approvals via island and Requests | **Actionable stacked toasts** for approvals and blocks (Approve / Deny inline, with the same rules) |
| Task detail | Plan, then an execution log with monospace timestamps; Pause | Agent run view | Execution log with mono timestamps, Pause/Resume |
| New task | Describe the outcome; pick an agent from chips (busy agents marked) | — | Team board quick-add → "assign to agent" chips |
| Workflows | Reusable pipelines with agent avatars, step count, last run, Run | Recipes | Recipes list: avatars of the apps involved, steps, last run, Run |
| Status bar | Bottom bar: branch, Run #, "2 agents working", Motion: Full/Reduced, tokens | none | Optional thin status bar; at least a **Motion: Full / Reduced** setting |
| Autonomy | Segmented "Ask first / Safe actions / Full" | Agent mode ask / read / full | Same idea; keep our labels |

## Why it feels smooth: the measured recipe

**Type**
- Geist at **13 px**, weights only 400/500/600, line-height **1.5** (19.5 px).
- Letter-spacing **−0.039 px** (≈ −0.003 em; tighter only at 17–22 px headings).
- `-webkit-font-smoothing: antialiased`: grayscale antialiasing, thinner and crisper on dark backgrounds on macOS.
- **Geist Mono** for IDs, timestamps and stats, with `font-variant-numeric: tabular-nums`, so numbers don't jitter as they change.
- A tight type scale: 10–11 px meta, 12–12.5 px secondary, 13 px body, 14–15 px titles, 17–22 px page heads.

**Surfaces (dark)**
- Layered near-blacks, not grey: bg `#050505` → panel `#0A0A0B` → surface `#070708` → raised `#0F1011` → raised-2 `#141517`.
- Text `#EDEDEF` / `#D6D6DB`.
- Hairlines `rgba(255,255,255,.06 / .095 / .15)`.
- Hover `rgba(255,255,255,.035)`, press `.065`: tiny steps.
- Raised cards: an inset 1 px top highlight `rgba(255,255,255,.07)` + a 1 px dark ring + a long soft drop shadow `0 22px 56px -16px rgba(0,0,0,.8)`.
- Floating layers: `backdrop-filter: blur(26px) saturate(1.7)`.

**Shape:** 28 px rows, padding 0 8 px, radius 6 px. Other radii 4–14 px by size (chips 6–8, cards 10–12, dialogs 14).

**Motion**
- Hover and colour changes in **120–150 ms**.
- Layout changes animate the grid itself (`grid-template-columns .28s`, `grid-template-rows .3s`) with `cubic-bezier(.2,.8,.2,1)`, a fast-out, soft-landing ease.
- Larger entrances use `.8s` opacity + transform. Lines enter with `translateY(3px)` + fade (`lineIn`).
- One gentle overshoot curve, `cubic-bezier(.3,1.2,.5,1)`, only for small pops.
- `will-change: transform, opacity` only on animated elements.
- Status micro-animations: a "thinking" dot cycle, a breathing dot, a shimmer sweep over in-progress text, a glow-breath around the lead agent, and an `attn` ring (box-shadow 0 → 7 px) for "needs you".
- The demo has **no `prefers-reduced-motion` rule** (it has an in-app Motion toggle instead). Mini should do both.

## What to adopt in Mini (and what not)

- **Keep the system font** (SF Pro on macOS, Segoe UI Variable on Windows, the system UI font on Linux): that is part of feeling native. Apply the same rendering recipe: `antialiased` on macOS, −0.003 em tracking at 13 px, tighter at headings, tabular numbers everywhere numbers change, and SF Mono / ui-monospace for IDs, times and stats.
- **Dark theme:** move to layered near-black surfaces with hairline borders and the inset top highlight. Keep vibrancy (glass) for the sidebar on macOS; use the 26 px blur + 1.7 saturate recipe for in-app floating layers (menus, palette, toasts).
- **Motion tokens:** fast 120 ms, base 150 ms, layout 280 ms, entrance 400–800 ms; easing `cubic-bezier(.2,.8,.2,1)` as the default and the small-overshoot curve only for pops. Animate panes and sidebar with grid tracks or transforms, never `width` on large trees. Respect Reduce Motion and add an in-app Motion setting.
- **Agent presence:** state dots and lines (thinking, breathing, shimmer, needs-you ring) as kit components, used by the sidebar, the island, the Agent app and the Dashboard.
- **Actionable stacked toasts** for approvals.
- **Not adopted:** emoji-face avatars (Mini's no-letter-avatar rule stays; app icons and the agent orb carry identity), and a second tab strip on top of Mini's panes.
