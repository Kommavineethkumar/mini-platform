# Mini suggests a bot the team already has

Date: 2026-12-24. Status: built. Follows `2026-12-23-a-bot-introduces-itself-design.md`, which left this out.

## What a person gets

A person who asks for the same thing at about the same hour on three days is offered a bot. If their organisation has published
one that does this work, the card now says so: "Halcyon Works has one: Support digest." **Meet the bot** then shows the team's
bot: who published it, what it is for, what it may use, when it is meant to run, and its instructions to read. **Add this bot**
makes their own copy and opens its chat. **Make my own instead** goes to the bot Mini would write, and **Not now** ends it.

In a team workspace the Bots page has **See the bots your team publishes**, which opens the Portal's list.

## Choices

| Question | Choice | Why |
| --- | --- | --- |
| Where can the card appear? | In a personal workspace, as before. | Repeated tasks are not counted in an organisation's workspace (`2026-12-11-repeat-task-skill-suggestion-design.md`, Non-goals: "personal workspaces only"), and the host refuses to save a skill from one. Unchanged. |
| Which portal is asked? | The accounts the host says are signed in and online, never Mini's own personal portal. At most 3, and 5 organisations each. | A personal workspace has no team of its own. The host's list is local, so with nobody signed in no portal hears of it. |
| When is it asked? | Only when a new bot is on the card. Not at start-up, not on a timer, not when one of the person's own bots fits. | An offer is made at most once a day. |
| What does the portal learn? | That the list was read. The requests are plain reads; matching is done here. | The work happened in a personal workspace. |
| What if it is slow or refused? | The card is already up with its usual offer. An answer within 5 seconds adds a sentence; anything else is ignored, and so is an answer after the person pressed something. | A card must not wait, or change under someone's hand. No button moves or changes its name when a team's bot is found. |
| Who may use a published bot? | Whoever the portal lists it for (`GET /orgs/{o}/bots`: the whole organisation, or one workspace), and only while the organisation shares bots (`sharedBots`). | The portal decides. The second part is stricter than the Portal's own Team bots page, which lists published bots with sharing off. |
| Is it the same work? | The name, role and tagline share 60% of the words with the request, and at least two words. It must also be allowed the actions the earlier runs used. | The rule for the person's own bots, a little stricter for one they have never met. |
| What about the text? | Cut to the limits every bot is held to and shown as text. A bot with instructions or actions over the limits, hidden characters, or words that read as an order to an AI is not named. | It is another person's text. Cutting instructions or dropping an action could change what the bot is. |
| How is it added? | `agent.bot.create.v1` with the input the Portal's Add to my agent sends. A test holds the two equal. | One way in. |
| What if they have a copy? | It is offered as theirs, whatever they named it. One they archived is not brought up, and neither is the team's. | A second copy is the last thing to propose. |

## Left out

- Counting repeated tasks in a team workspace.
- Finding a copy that lives in another workspace. Bots are kept for each workspace.
- Following later changes to the published bot. A copy is the person's own, as with the Portal's button.
- A list of team bots inside the Agent. The Portal has it.
