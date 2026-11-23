# Bot experience: OpenBot, and one conversation per bot

Date: 2026-11-23. Second addendum. It replaces section E of `2026-11-23-bot-experience-parity.md` and row 9's "many chats per bot" half, and adds a comparison with OpenBot. Where files disagree, the newest wins: this, then the parity file, then the design.

## What changed

1. The owner named the product he meant by "Open bot": https://openbot.run/ (source at github.com/nightly-labs/openbot). The earlier research guessed OpenClaw. OpenBot is the reference from here on.
2. The owner decided the question the parity file left open: **"We can keep 1 bot conversation that can spawn other threads and subagents in them to do work."** So a bot keeps exactly one conversation. It is not given many chats. Instead, work it starts elsewhere (threads, subagents) must be visible from, and reachable from, that one conversation.

## What OpenBot is

Read from its home page, three news posts, two guides and its sitemap on 2026-11-23. Text only; no screenshots and the app was not run. Its tagline is "Run a team of AI agents on your computer".

- **An agent is a persistent teammate, not a chat.** Each has its own name, instructions, avatar, skills, routines (schedules), memories and a workspace. The Grok Bot import guide lists exactly those as what an agent carries.
- **One private thread per agent, kept.** "Each agent still has its own workspace and its own private thread." The workspace "outlives the conversation".
- **Create by describing.** "Describe the agent you want in one prompt, check its instructions and save it."
- **Send work any time.** "Messages wait in a queue until it is free."
- **Agents work as a team.** They message each other, hand off tasks and share files; a shared directory makes a handoff "something you can see".
- **Channels.** "A channel is one conversation that several agents read and write", with people in it too.
- **Workflows.** A trigger, then named agents each doing a step, then an approval step.
- **Marketplace** of ready-made agents, skills and plugins. **Import** from Grok Bot and Hermes.
- **Provider can change under an agent** and it carries on from the same conversation.

## How this product compares

| OpenBot | Here today | In this build |
|---|---|---|
| Agent with name, instructions, avatar | Name and instructions; avatar was a letter | Avatar, tagline, about, greeting, starters (Phases 1 and 2, done) |
| One persistent private thread per agent | Yes: a bot is one conversation | Kept, by the owner's decision |
| Describe in one prompt, check, save | No | Parity file, item A |
| Messages queue until the agent is free | Yes (queued messages) | Keep; show it clearly in the bot's chat |
| Agents hand off to each other | Yes (handoffs, bot mail, `@bot`) | Avatars on handoff cards (done); plain words in Studio |
| Routines | Yes (schedules, triggers) | Automation tab, plain words |
| Memories and skills per agent | Yes | Shown on the profile |
| Agent starts other work and you can see it | Parts exist in the engine (`subagents.ts`, `child-jobs.ts`, `child-worktree.ts`, `task-graph.ts`, subtasks in `types.ts`); how much a bot's run uses them, and what the chat shows, is not known | **Item F below** |
| Channels: one room for several agents and people | Not known | **Assess only, item G** |
| Workflows with an approval step | Handoff chains and approvals exist separately | Assess only, with G |
| Marketplace | Blueprints, archetypes, packs, the Builder app | Templates row in creation and Bots home |
| Import from Grok Bot / Hermes | No | Not built |
| Workspace directory per agent | Not known | Assess only, with G |

## F. One conversation that shows the work it started (replaces E)

The bot has one conversation. When the bot starts work outside the turn you are reading (a subagent, a child job, a subtask handed to another bot, a thread of its own), that work must not disappear into the transcript.

**First, find out what exists.** Read `apps/agent/src/core/subagents.ts`, `child-jobs.ts`, `child-worktree.ts`, `task-graph.ts`, the subtask type near `types.ts:1706`, `work.ts`, and how `loop.ts` and the UI's `SubagentCard` use them. Establish, for a bot's run: what it can start today, what record each started piece leaves (id, title, state, result, link back to the bot), and whether a spawned piece can be a conversation of its own. Read only: `subagents.ts`, `loop.ts`, `tools.ts` and `types.ts` outside the bot section stay off limits for edits, and the owner is actively changing subagents on `main`.

**Then build the experience over what exists:**

- **In the bot's chat:** a "Working on" strip under the header listing what the bot has running elsewhere: each item with a title, its state in words, who is doing it (another bot's avatar where it is a bot) and how long. Selecting one opens it. Finished items collapse into a count that expands.
- **In the transcript:** where the bot started a piece of work, a card that names it, shows live state, and shows the result when it comes back. Reuse and extend the existing subagent card, do not add a second kind.
- **On the opened piece:** a clear way back: "Started by <bot>" with the bot's avatar, returning to the bot's chat.
- **On the avatar and roster:** a bot whose own turn is idle but which has work running elsewhere reads as working, with the count in its status line ("3 tasks running").
- **States must be true:** a piece that failed, was cancelled or lost its record says so. Nothing shows as running that is not.

**If the engine cannot do part of this without edits to the stay-off files** (for example the bot has no way to open a thread of its own, or started work leaves no record that links back): do not edit them and do not fake it. Build everything the existing records support, and in the report give the exact engine change needed, in which file, and what it would unlock. The owner will then decide whether to land his `main` changes first so this branch can build on them.

## G. Channels, workflows, workspaces: assess, do not build

For each of: a shared room that several bots and people post in; a visible multi-step workflow (trigger, bots in order, approval); a per-bot workspace folder. Report what already exists here under another name, what is missing, and a rough size for closing the gap. No building.

## Not built, to be stated plainly in the final report

Many chats per bot (decided against). Channels, a workflow editor and per-bot workspaces unless G finds they already exist. A marketplace beyond the built-in templates and packs. Import from Grok Bot or Hermes. Grok's animated companions with voice.

## Where this goes in the plan

- F's read-only finding: now, before Phase 4, because it shapes the chat header being built in Phase 3.
- F's build: finish with Phase 3 (the bot's chat) and Phase 5 (roster status line).
- G: written up in Phase 8.
- The final report's parity table gains the OpenBot rows above, each marked built, partly built or not built, with evidence or the reason.
