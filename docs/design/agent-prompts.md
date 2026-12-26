# Prompts: keep what you ask often, and fill in the blanks

A message worth asking again could already be kept ("Save as a prompt" in its ⋯ menu) and came back with `/`, word for word. But most
of what people ask again changes a little each time: another client, another week, another note. The prompt library keeps the words,
leaves blanks for what changes, and asks for those before the message goes.

It is the same list as before with more on each entry, not a second one: what was kept from a message is in the library, and what the
library holds is under `/`.

## Where a person meets it

| Place | What it does |
| --- | --- |
| `/` in an empty message box | The six used last or marked as favourites. A letter or two finds the rest by any word of the name, and the ones that come with Mini |
| `/prompts`, the More menu, **Add › A prompt…**, ⌘K | The library: folders on the left, search, cards. A press on a card uses it |
| ⌘K | Each prompt by name, and **New prompt…** |
| The ⋯ under a message you sent | **Save as a prompt**; once it is kept, **Edit saved prompt…** and **Remove from saved prompts** |

Prompts with blanks open their form first. The form shows the message as it will read, and its main button puts it in the message
box, where it can still be changed. **Send now** sends it from there. Nothing is ever sent by choosing a prompt.

## Blanks

A blank is `{{its name}}` in the words, written by hand or made from the selected words with **Add a blank**. `{{Tone: warm, formal}}`
is a choice written in place. A blank with the same name twice is asked once.

| Takes | In the form | In the message |
| --- | --- | --- |
| Short or long text | A box. It can start with what is usual | The words |
| Choice | Up to five as buttons, more as a list | The choice |
| Date | A day, with Today, Tomorrow and In a week | "Friday, 1 January 2027" |
| Note, task, event, app | A box that finds it in the other app by name | Its name in quotes, and the thing itself as a chip, so the Agent reads it |

* **A new blank guesses what it takes** from its name ("Due date" is a date, "Their message" is long text). The person can change it.
* **Can stay empty.** A line that was only there for blanks left empty goes with them, so "Tone:" is never sent with nothing after it.
* **An app that is not here** turns its blank into a plain text box. The prompt still works.
* **Only prompts made or changed here have blanks.** One kept from a message before this has none, so `{{x}}` in it stays as it was typed.

## Rules

* **The ones that come with Mini** (`core/promptStarters.ts`) are read only, in five folders. Changing one makes a copy. They stay out
  of `/` until a letter is typed, so the short list is the person's own. Prefer to replace one over adding a fifteenth.
* **A delete has no question.** It has Undo, which puts the prompt back in its place. So have a copy and an import.
* **Favourites and "used last" are kept apart** from the prompts (`ui:promptMarks`), so using one never rewrites the list.
* **A folder is a name on a prompt.** It is there while something is in it. There are no empty folders to look after.
* **Files.** Export writes one JSON file (`mini.prompts/v1`). Import reads that, lists that other apps save as JSON with their own way
  of writing blanks, and a text or Markdown file as one prompt. A prompt whose words are here already is left out, and the note says so.
* **Limits**: 300 prompts, 8,000 characters each, 20 blanks. The words of the limit are said when it is met, before anything is lost.

## Code

`core/promptLibrary.ts` holds everything that needs no screen. `ui/controllerPrompts.ts` (`c.prompts`) opens, keeps, copies, deletes,
brings in and uses. `ui/prompts/` has the library, the editor and the form, loaded when first opened. A team's shared prompts stay where
they are (`ui/team/TeamPrompts.tsx`); the library links to them, and a prompt can be shared there from its ⋯ menu.
