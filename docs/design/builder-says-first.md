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
before, and none more.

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

## What it does not do

- A teammate who builds the same app in their own Builder (`builder-team-apps.md`, "Building it together") is told only in the Builder it was shared
  from. What they add is seen there, and the one who shares it still hears what would go.
- Who uses the app, and how many, is not asked or said.

Tests: `test/say-first.test.ts`, `test/say-first.ui.test.tsx`; as four people in Mini's window, `tools/e2e/builder-update-team.e2e.mjs`.
