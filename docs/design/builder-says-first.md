# Builder: a change to an app that people use is said first

Someone who changes an app that a team already uses changes it for the team. Before Builder makes such a change, it says in plain words what
the change means for the people who use the app and for what they put in. Then it makes the change. An app that only its maker has is
changed as before, with nothing in between.

## Before

Builder began to write as soon as a change was sent. That a list or a field would go was named only when the next version was published or
shared (`builder-updates.md`), when the work was done.

## Whose app it is

`peopleUse` (`core/published.ts`): a version of the app was shared with a workspace, a team or people. One that was only added to the maker's
own Mini, sent as a file or asked for is not, and there `sayFirst` is not passed to the engine: the same requests go to the model as
before, and none more. In one's own of an app that is built together, the others' word counts: whoever shared the app says in the room that
people use it (`TeamBuild.used`), and nothing about who they are.

## Where the words come from

One request more at most, and often none (`core/app/sayFirst.ts`):

| The change | The words |
| --- | --- |
| A large one, which is planned first (`builder-plan-first.md`) | They come with the plan, in the same reply: `PEOPLE:` and `RECORDS:` after it. They are taken off the plan before the app is written from it |
| Only about looks ("make the heading bigger") | Written by code. The model is not asked |
| Any other | One short request, with the app's name, its tables and the ask, not the page. At most 500 tokens, no thinking |
| A small-memory model, or an answer that cannot be used | What is true of every change, written by code. If the ask takes out something people put in, that is said |

`RECORDS:` begins with `Stays:` or `Goes:`. At most three lines for people, and none that is long.

## It goes on, or waits

- **Nothing that people put in goes:** the words are there to read, and Builder goes on at once.
- **Some of it goes:** Builder waits. **Make the change** goes on. **Not now** changes nothing and puts the words back in the box. A Stop is a "Not now".
  In a session (`creative-build-together.md`) it does not wait, since the group chose the change together.
- **Through Mini's Agent** (`buildBuilderApp`) such a change is not made. The answer says why and where to say yes: in Builder. Any other change is
  made, and the answer begins with what it means for people, so the Agent can tell.

Nobody else gets the change by this. Everyone keeps the version they have until the maker shares the next one, and the words say so.

## Afterwards

The words stay with the change (`Turn.said`), closed, under **What changes for people**. The page that was written is compared with the one before
(`lossesBetween`), and what is really gone counts, not what was expected. If something that people put in no longer shows, that is said
openly under the change, with **Keep it for them**, which puts the ask to keep it in the box. The box over the app says it too. The words that were true of any change are not kept.

When the next version is shared, what the changes since then mean for people is the first go at what they are told (`newsToTell`), as long as
every one of those changes has words of its own.

In a narrow window the chat is on show while the words are, and the app comes back when the change is made.

## In a copy of one's own

Two people can have an app that began as one: they [build it together](builder-team-apps.md), or one went on with a copy of what the other
showed. What either tells Builder changes only their own. The two drift apart where the person who asks does not know that. So it is said
before the change is made (`core/ownCopy.ts`, `ui/useOwnCopy.ts`, `ui/ApartFirst.tsx`), by code and from what the two Builders know of
each other already. The model is not asked, and gets no more text.

| How things stand | What Builder does |
| --- | --- |
| Built together, and nothing is new | It goes on. One line, once in an app: "This changes only your app. The others can look at it, and get it when you add it." |
| Somebody added what isn't here yet, or whoever showed the app shows a newer version | It waits, says what is new and by whom, and offers **Bring it in first**. Once that is in, the change is made by itself. **Change mine without it** makes it as things are |
| What is new sounds like what is asked for | It waits. **Bring it in**, and the words are back in the box, since there may be nothing left to ask for |
| A teammate made, is making or suggested what sounds like the same | It waits and says whose it is. **See it** shows it, with the words back in the box. **Make mine too** goes on |

- **Not now** changes nothing and puts the words back in the box, as everywhere.
- The same thing is said once. It is said again when there is more.
- Where both changed the same part, nothing is chosen for the person: the window with the two opens, and the change is made after they chose.
- It never waits on the network: offline, or before the team's Builders answered, the change is made. In a session it does not wait either.
- While the chat asks, the line over the app has no button for the same thing. What stands in line waits behind it.
- After a change to a copy of a teammate's app, one line says that only the copy has it, with **Suggest it to Asha…**. Nothing is sent before the
  person sends it. In an app that is built together the bar has **Add mine to the app** for that.
- Through Mini's Agent the change is made, and its answer says that only this copy has it and how the others get it.

"Sounds like" goes by plain words on the person's own computer, as for [two people who make the same app](builder-team-apps.md). It says
"which sounds like this", never that it is the same.

## What it does not do

- A copy of an app that is installed (**Customize it**) is an app of its own. It is not told of a newer version of the one it came from.
- What a person answered in a copy of their own is known while Builder is open. After that the same is said once more.
- Who uses the app, and how many, is not asked or said.

Tests: `test/say-first.test.ts`, `test/say-first.ui.test.tsx`, `test/own-copy.test.ts`, `test/own-copy.ui.test.tsx`; in Mini's window, `tools/e2e/builder-update-team.e2e.mjs` (four people) and `tools/e2e/builder-own-copy.e2e.mjs` (three).
