# A skill as a runbook

Date: 2026-12-23. Status: built. Idea 28 of the Mini agent list ("Skill as if it is a runbook").

## What a person gets

Three things a skill's own text can now say, and Mini acts on:

- **Steps.** A list under `## Steps` (or Runbook, or Checklist) shows in the chat and is ticked off as the Agent works.
- **Stops.** A step that starts "Check with me", "Wait for my OK", "Ask me before" or the like stops the run there. While that
  skill runs, every send, publish and delete asks, even in Full auto.
- **Details.** `{{client}}` asks for a value in a small card before the skill starts. With one detail, `/skill Acme` fills it.

The Skills sheet says in one line what the text will do, as it is typed.

## Choices

| Question | Choice | Why |
| --- | --- | --- |
| A new kind of file, or skills? | Skills. The runbook is read from the ordinary `SKILL.md`. | One thing to learn, and files from other tools keep working. |
| Do all numbered skills become runbooks? | No: only with that heading, or with a stop in the list. | Most skills are guidance. Tracking them adds a call for each step and a checklist nobody asked for. |
| When does a stop hold? | For the whole run, not from the step on. | Only the model says which step it is at, so waiting for that would let a mistake skip the check. |
| Which skills hold a run? | Any on the message with a stop, one added while the task runs, and a background command counts as the command it runs. After a failure the hold stays for "continue" while a stop is still to come. | A stop that only holds on one path is not one to rely on. |
| Do the steps join the system prompt, as an approved plan does? | No. The prompt names step numbers and states. The words stay in the fenced attachment. | CONTRACT § 3.9: a skill is guidance, not authority. A skill can tighten a run and never loosen it. |
| A chat that already follows an approved plan | Keeps it. The skill's steps are then plain guidance; its stops still hold. | The person approved that plan. |
| Playbooks | Unchanged: a team's published, versioned method with pinned tools. | A runbook is one person's skill. The two do different jobs. |

A run that never marks a step (an outside harness keeps its own list) leaves no checklist behind.

## Left out

- Bots and sub-agents: a bot's skills stay guidance under the bot's own limits.
- Starting again from a chosen step. The next message goes on from a stop.
