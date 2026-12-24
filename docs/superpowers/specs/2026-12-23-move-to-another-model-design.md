# Move to another model, in fixed steps

Date: 2026-12-23. Status: built. Idea 31 of the Mini agent list ("Deterministic steps for migration to another model"). It
builds stage 6b of the approved run-health design (`2026-12-11-run-health-design.md`, section 10b) and adds the switch itself.

## What a person gets

**Move to another model…** in the model menu, or in ⌘K. The same steps every time:

1. **Choose** a model and effort.
2. **Try it first.** The price, then the last 3 messages run on both. Nothing is sent, saved or changed.
3. **Compare** the two answers side by side, with steps, tokens, cost, time, and whether one had more problems.
4. **Switch** this chat, and tick what else should move: new chats, and each setup and bot on
   the old model.

Steps 2 and 3 can be skipped.

## Choices

| Question | Choice | Why |
| --- | --- | --- |
| How is "better" decided? | Only by counting the Noticed rules (failed, no answer, went in circles). The person reads the answers. | A model judging a model costs more and cannot be checked. |
| Which chats can be tried? | One whose recent messages changed no files. Others say so, and can still switch. | Later steps would read files the test never wrote (decided in 10b). |
| Outside agents (Claude Code, Codex, Pi) | Never tried. They can still be switched to. | They use their own tools, which Mini's sandbox cannot hold back. |
| Is a bot moved without asking? | No. Nothing is ticked at first. A moved bot keeps its earlier version, so Restore undoes it. | A bot runs unattended. |
| Are results kept? | Only while the sheet is open. 10b kept the last 3 for 30 days. | Nothing yet reads them later, and they hold chat text. |

A side that takes more than 3 minutes counts as a problem. The check runs outside the background AI daily limit, because it uses
the chat's own models and shows its price first (10b).

## Left out

- The same check for a bot edit (stage 6). Built the day after: `2026-12-24-check-a-bot-edit-design.md`.
- Memory and mode changes.
