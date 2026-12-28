# Builder: long text in a made app

A notes field in a made app (a table's field of type `long`) takes headings, lists, links and the names of teammates, and shows them
wherever the text is read: in the app, in Mini's own window for a record, in the Records window, on paper and in a PDF.

| Part | Where |
| --- | --- |
| Reading and writing a long text, one closed function in the page | `bootLong` in `apps/builder/src/core/app/longText.ts` |
| Its styles in the page, in Mini's window over it and on paper | `LONG_CSS` and `longPaper`, same file |
| The buttons in a form | `fields()` in `core/app/blocks.ts`, `openRecord.ts` |
| Headings in bold in a spreadsheet | `said` in `core/app/takeOut.ts` |

An app gets it when a table has a long field. Its script calls `mini.long(text)` for the element that shows a text. `mini.long(textarea)`
gives the row of buttons for a field of its own; a form of `fields()` has it already.

## What is kept is what was typed

The field stays plain text. So a search, the Agent, a spreadsheet, an import, an app that an older Builder made and a teammate with an older
copy all read it as before, and nothing had to be moved. In a spreadsheet the cell holds the same text, with its headings in bold, and it
comes back unchanged through the import.

| Typed | Shown |
| --- | --- |
| `# Visit`, `## Next` | A heading, and a smaller one |
| `- cups`, `* cups`, `• cups` | A list, up to four deep by the spaces in front |
| `1. Call`, `2) Send` | A numbered list that keeps the numbers as typed |
| `https://…`, `www.…`, `[the prices](https://…)` | A link |
| `@Ana Costa` | The name, marked, when that person uses the app's shared records |

Everything else is text. There is no bold, table, picture or HTML: a person who types a star or a bracket sees it again.

## Typing

A row beside the field's label: heading, list, numbered list, link, and a teammate's name when there is one. Each button puts in what a
person could have typed. Return goes on with a list and ends it on an empty item. Undo takes back each step. After `@` the names that fit
stand in the same row: the arrows move, Return or Tab takes one, Escape puts them away and leaves the form open. A web address that is
pasted over words becomes their link.

The words of the buttons come with those of the other blocks, in the app's language (`words.ts`).

## Links

A link is not one for the browser to follow. A press goes to `mini.open` (`links.ts`), so Mini shows the whole address and asks, and only
http and https without a sign-in in it are links at all. Words that read as another address than the one behind them are not shown: the
address is. When a link cannot be opened, the reason stands beside it. On paper the address follows the words in brackets.

## Names

A name is marked, and in a record the workspace shares it is told too: whoever is named there for the first time gets one notice in Mini's
inbox, which opens the record ("Named in a note" in `made-app-links.md`). Mini does that and not the app, so apps made before do it as well.
In a person's own records a name is only marked. To give a record to somebody there is "Hand over" (`builder-room.md`). A name that nobody has any more reads as it was typed.

## Safe by how it is made

Every word of the person reaches the page through `textContent`, never as markup. The longest text a field keeps is read in well under a
second whatever is in it (`test/app-long-text.test.ts`).

## In plain words

Where a long text is shown without being drawn, it is said in plain words (`sdk/types/plainLong.ts`, serialised into the app as
`tools.plain`): a heading without its `#`, a list with `•`, a link by its words, a number and an `@Name` as they are. A link whose words read
as another address is said by its address, as on the page. That goes for the app's rows in the launcher, Mini's own search, the name of a
record that is named by a long text, one line of a list, and the line that says what happened by itself.

What the Agent and the form in the launcher read is still what was typed. A search also finds the address of a link.

A `.csv` has the plain words too, with the address after the words of a link. When it is brought back in to update the records, each line that
is still the same keeps what was typed (`typedAgain`): a file that nobody changed changes nothing, and an edited line takes only its own
marks along. A file that has the marks itself says exactly what it says. An `.xlsx` holds what was typed, so it is the one to take notes to
another app with.

## Not there

- A made app shows a text this way where its script calls `mini.long`, or where Mini draws the record. An app made before says it as plain
  text in its own lists until it is changed in Builder.
