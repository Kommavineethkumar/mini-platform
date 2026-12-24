# Check a bot edit before saving it

Date: 2026-12-24. Status: built. Stage 6 of the approved run-health design (`2026-12-11-run-health-design.md`, section 10).

## What a person gets

Change a bot's settings or triggers in Bot Studio and, beside **Save**, press **Check this change**. A sheet says what it would
run and for about how much, and waits. Press **Check** and up to 5 of the bot's latest real inputs run twice in the sandbox, on
the saved bot and on the edited one. Each input gets a row: fewer problems, more, or no difference, then steps, tokens, cost and
time for each side, and the two answers next to each other. Totals for before and after are above the rows.

Nothing is sent, saved or changed. Saving stays a separate press, on the tab.

## Choices

| Question | Choice | Why |
| --- | --- | --- |
| A new engine? | No. Each side is one Test Bench run (`runBotSandboxTest`). The verdict, time limit, estimate and rows are the ones "Move to another model" uses, moved to `core/check-side.ts` and `ui/CheckRows.tsx`. | One sandbox to trust, one meaning of better and worse. |
| Which inputs? | The latest ones that differ, from the bot's ledger and from its chat: a trigger with the payload it had, or the words the bot was sent. One whose payload or attachments are no longer known is left out. | A replay without its payload is another input. |
| An input the change does not touch | Not run. If that is all of them, the sheet says there is nothing to compare. | Two equal runs cost money and only show that answers vary. |
| An input the edited trigger no longer takes | Named, with why, and not run on either side. | It is the most important thing the change does to that input. |
| A trigger that was deleted and added again | Its inputs go to the new one for the same event. | That is how a trigger is changed in the Studio. |
| What does the bot see? | Its chat as it stood before that input, when that can be worked out, otherwise as it is now. Its memory, and whatever it reads, are as they are today. | Otherwise both sides find the real answer in the chat. |
| No recorded input | The bot's test cases, if it has any. Otherwise a sentence that says to make one. Their expectations are not judged here. | The Test Bench already does that. |
| Outside agents (Claude Code, Codex) | Refused before anything starts, on either side, also behind a check-in model. | They use their own tools, which Mini cannot hold back. |
| Are results kept? | Only while the Studio is open. A result made for another edit, or before the bot changed, says it is out of date. | Nothing reads them later, and they hold run text (as decided for 10b). |
| Where is it offered? | On Behaviour, and on Automation when a trigger changed. Not on Profile. | A handoff follows a run and a face is not part of one. |

A change to only the runs per hour or the failures in a row says there is nothing to compare: neither alters an answer. The
check uses the bot's own models, outside the background AI daily limit, and says so.

## Left out

- Choosing which inputs, or more than 5.
- A model that judges the two answers.
- Diagnose (stage 7b), which will use this check for its proposed patch.
