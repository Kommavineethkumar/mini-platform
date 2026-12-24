# Apps the agent used, and what it may use

After a job, one short line under the reply says which apps the agent read and which it changed ("Read Schedule and Notes ·
Changed Habits"). Pressing it lists what was done in each, and leads to the setting: for every app, agents **can use** it, **can
only read** it, or **cannot use** it.

## The line

It is worked out from the steps the run already keeps (`core/apps-used.ts`); nothing of its own is recorded, so the run stays the
one history. What helpers did counts, and theirs in turn. The rules:

| A step that | Is said as |
| --- | --- |
| only read, and was answered | Read |
| changed something, and the app confirmed it | Changed |
| was stopped half way, or the app could not confirm it | May have changed |
| was a dry run's write | Would change |
| was refused (a limit, a rule, the person's no) | Not allowed |
| failed, or is the agent's own (checklist, memory, questions) | not said |

An app is named once, by the most that was done to it. Up to three are named, then the rest are counted. The side panel has the
same line, and the run's page the open list. One search over every app, and the look at what is coming up, count as a read of each app
that answered.

Not covered: what an app itself reaches in another app while it answers the agent (the host's Activity has those), and the work
of an outside assistant (Codex, Claude Code), which Mini does not see. The open list says when something may be missing.

## The limit

Settings › Agent › Access › **Apps agents may use**, and the same choice on an app's own page in the Library. Kept as the core
setting `agent.apps` (`{ "<app id>": "read" | "off" }`, a connected tool as `mcp.<server>`), written only by the person through
`PUT /api/v1/agent/apps/{id}`: no app and no agent can change it, and each change is in Activity.

The host enforces it (`crates/mini-host/src/app_limits.rs`), before rules, modes and permission cards, so it only ever takes away:

* It holds for Mini's Agent, its helpers, bots, schedules and jobs with nobody watching, for agents from outside, for a call one
  app makes to another while it answers an agent, and for `mini call` in a command the Agent runs.
* No "always allow" rule, no Full mode and no yes opens a closed app, and nobody is asked about a call that cannot run. A limit
  set while a card waits stops that call too, also after the yes.
* An agent cannot save, in another app, a step it may not take itself (a recipe that writes to a read-only app).
* "Only read" goes by the action's declared `sideEffect`: only `none` runs. A connected tool that is off is not even started.
* The person's own presses, and what an app does by itself, are never held.

The agent does not see the tools a limit closes, and its instructions name the limited apps, so it says so instead of looking for
a way round. Without a limit nothing is added to them.

What it does not do: it limits apps, not files. Files, Editor, Terminal and Platform tools reach the same folder, so closing one
of them says which others still do. A recipe or routine that the person made runs as before, also when the app is closed to agents.
