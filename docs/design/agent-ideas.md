# What the Agent can do, so a new person can find it

The Agent can set up a trip, sort a receipt, plan the week's dinners, say what is left to spend and much more, and nothing on the
screen said so. A new chat offered `/design-theme` and `/build-full-app`, Home had an empty question, and "What can you do for me?"
asked a model. Now there is one short list of things worth asking, and every place that suggests something draws from it.

## The list

`sdk/types/agentIdeas.ts`: about twenty ideas in five groups. An idea is a plain verb for its button ("Set up a trip"), one short
sentence on what the person gets, the words that are asked, and the apps it works through.

**To make a new ability findable, add one line there.** Before you do:

* Write the title as the person would say it. No name of an app, an action or a skill.
* A prompt that ends in a space waits in the message box for the person to finish it. One with `file: true` waits for a photo or a PDF.
* Name the apps it needs. `any: true` when one of them is enough. An idea whose app is not here is still on the list: it says "Adds
  Trips first", adds the app that comes with Mini, and opens the Agent again with the idea.
* Prefer to replace a line over making the list longer. Twenty is about what a person reads.
* An app does not send its own skills to these places. Skills stay behind `/` in the message box.

## Where a person meets it

| Place | What shows | What a press does |
| --- | --- | --- |
| First run, and the Dashboard's first card | "Say what I need, in my own words", one of the goals (`startGoals.ts`) | Opens the Agent with the list |
| Home, under the question | Three ideas and "More ideas", until the person has three chats or presses × | Asks, or opens the Agent with the words to finish |
| Dashboard's question | "What can you do for me?" | Opens the list. No model is asked |
| A new chat, and the empty side panel | Up to two rows for what fits today, a few ideas, "More ideas" | Asks, or waits in the message box |
| The Agent's More menu, its search, and Mini's search | "What the Agent can do" | Opens the list |
| Trips, Cookbook, Spending, Schedule | One row in More, such as "Ask the Agent to plan dinners" | A draft in a new chat (`askTheAgent` in the kit). Never sent |

An idea gives its place to the next one after it was used twice.

## What fits today

`apps/agent/src/core/ideasNow.ts`. At most two rows, from what the person really has: a trip in the next two weeks, a birthday in the
next ten days, a meeting later today with other people in it, a receipt that arrived in Files. Each says what it is about and when.

* **Looking costs nothing.** Four read-only actions on this computer, at most every ten minutes, only while an empty chat is in sight.
  No model is asked and nothing is sent. An app that would have to ask the person before it answers ends the looking for that window.
* **× is for good.** That trip, that birthday or that receipt is not suggested again, on any window. The next one is another thing.
* **Names stay on the screen.** The title of a trip or a meeting may be somebody else's words, so it is shown and never put in what is
  asked. The Agent finds the thing itself.
* **Private stays private.** A private or busy event and one that is somebody else's are left out. While Mini is locked or the screen
  is shown to others, no row is there at all.
* **One switch.** "Suggest things in a new chat" at the end of the list, the same as "Suggest what to ask" in the Agent's settings,
  takes the rows and the ideas off a new chat and the side panel. The list stays in the menus.

## Words nobody wrote

An idea's words that were not touched are not the person's writing. Another idea takes their place in the message box, and they are not
offered later as an unsent message. As soon as something is added to them they are a draft like any other.

## Tests

`sdk/js/test/agentIdeas.test.ts` (the list), `apps/agent/test/ideas-now.test.ts` (what fits today), `apps/agent/test/ideas.ui.test.tsx`
(looking, the switch, the list), `ui/shell/src/frame/home.ui.test.ts` and `goals.palette.ui.test.ts` (Home, adding an app),
`ui/kit/test/askIdea.test.ts` (drafts from apps).
