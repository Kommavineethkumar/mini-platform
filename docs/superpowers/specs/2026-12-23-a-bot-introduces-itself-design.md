# A bot introduces itself, and the person admits it

Date: 2026-12-23. Status: built. Idea 14 of the Mini agent list ("Proactive new bot creation and introduction. And ask for
recruitment and admission").

## What a person gets

Mini already notices a task typed three times and offers to save it as a skill. When those times also fall at about the same
hour on three different days, the card says a bot could do it, with **Meet the bot**. The bot then introduces itself: its name,
what it would be asked, when, what it may use, and what each time has cost. **Add this bot** makes it and opens its chat, where
its schedule waits to be turned on.

If one of the person's bots already does this kind of work, the card offers **Ask Digest** instead.

## Choices

| Question | Choice | Why |
| --- | --- | --- |
| Can Mini add a bot by itself? | No. It exists only after **Add this bot**, and runs on its own only after a second press on its schedule. | Asked for as "ask for recruitment and admission". A bot runs unattended. |
| What may it do? | The actions the earlier runs used, asking first. Only reading, if they only read. | The least that did the job. More is given in Bot Studio. |
| A second kind of card? | No. The skill card gains one choice. Its limits stay: one offer a day, and Not now ends it for that task. | One place where Mini speaks up about repeated work. |
| Who writes the bot? | A template, from the person's own words. No model call. | An offer nobody asked for should not spend tokens. |
| When is none offered? | No rhythm, words that look unsafe, an action that is gone, or work an outside agent did with its own tools. | It would not do the job. |

## Left out

- Proposing a bot to a team. Publishing to an organisation stays a person's act in the Portal (`docs/PORTAL_API.md`, Shared team
  bots), and repeated tasks are not counted in an organisation's workspace.
- Suggesting one of the team's published bots. Built the day after: `2026-12-24-team-bot-suggestions-design.md`.
