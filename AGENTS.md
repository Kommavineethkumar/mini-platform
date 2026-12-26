# Agents working on Mini

Start here, then read the pages it points to.

- **Working rules, ownership and the quality bar:** [`docs/AGENTS.md`](docs/AGENTS.md) and [`CONTRIBUTING.md`](CONTRIBUTING.md).
- **Before you change an app or merge:** [`docs/dev/MERGING.md`](docs/dev/MERGING.md). An app's version goes up with `node tools/app-version.mjs raise <app> <major|minor|patch> "What changed"`, never by hand in its `manifest.json`.
- **Code, words, security and budgets:** [`docs/dev/CONVENTIONS.md`](docs/dev/CONVENTIONS.md).
- **Simple first (every change a person can see):** [`docs/dev/SIMPLE_FIRST.md`](docs/dev/SIMPLE_FIRST.md). Mini has many
  features; a person should still meet a calm screen with one clear next step and plain words. Keep toolbars, navs, menus,
  tabs and settings cards inside its budgets, put the rest behind "More" or "Advanced", never show codenames or ids as
  labels, and keep every moved feature reachable by search, route and shortcut. Claude Code loads the same rule as the
  `simple-ui` skill in `.claude/skills/simple-ui/`.
- **Actions (what the agent can do in an app):** [`docs/dev/AGENT_ACTIONS.md`](docs/dev/AGENT_ACTIONS.md) compares each app's
  screen with its actions and has the rules for a new one: a plain title, "Use this when…", and an honest effect.
- **Changing the agent (`apps/agent/src/core`):** run `pnpm eval:agent` before you merge. It takes under a minute, costs
  nothing and says whether everyday tasks and jobs across apps still pass and what they cost in steps and tokens
  ([how to read it](apps/agent/test/harness-eval/README.md#task-score)). A change that lets the agent do something across
  apps brings a job of its own ([how to add one](apps/agent/test/harness-eval/README.md#jobs-across-apps)).
- **Building an app for Mini (not changing Mini itself):** [`developer/`](developer/welcome.md) and
  [`developer/skills/mini-app/SKILL.md`](developer/skills/mini-app/SKILL.md).
