# Watch and read: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

One list for the films, series, books, podcasts and games people tell you about. See what you are in the middle of, and pick something for tonight. Its id is `dev.mini.watchread`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [List titles](#list-titles) | Lists what the person wants to watch or read, what they are in the middle of, and what they finished. | Reads |
| [Pick something to watch or read](#pick-something-to-watch-or-read) | Picks one title at random from those the person has not started. | Reads |
| [List deleted titles](#list-deleted-titles) | Lists the titles deleted in the last 30 days, which can still be brought back. | Reads |
| [See the last import](#see-the-last-import) | Tells where the last import came from and how many titles it added, or that there is none to take back. | Reads |
| [Add a title](#add-a-title) | Adds a film, series, book, podcast or game the person wants to watch, read, hear or play. | Changes |
| [Move a title to another list](#move-a-title-to-another-list) | Marks a title as under way when the person starts it, as finished when they are done, or puts it back to what they want to watch or read. | Changes |
| [Move on by one](#move-on-by-one) | Moves a title that is under way on by one: the next episode of a series or podcast, or the next chapter or page of a book. | Changes |
| [Change a title](#change-a-title) | Changes what is written down about a title: its kind, who told them, where it is, the episode, chapter or page they are at, the days, or how it was. | Changes |
| [Bring back a deleted title](#bring-back-a-deleted-title) | Brings back titles that were deleted, as they were. | Changes |
| [Bring in many titles](#bring-in-many-titles) | Adds up to 400 titles from a file or a pasted list as one import, so that all of it can be taken back at once. | Changes |
| [Take back an import](#take-back-an-import) | Removes the titles one import added. | Changes |
| [Delete a title](#delete-a-title) | Deletes a title from the list. | Deletes |

## List titles

`watchread.list.v1`

Lists what the person wants to watch or read, what they are in the middle of, and what they finished. Use this for “what is on my list”, “what did Ravi tell me to read”, “did I see that already” or “what did I read this year”. Leave everything out for all of it, what waits first, then what is under way, then what was finished.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("watchread.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `query` | string | Words to look for in the title, who made it, who told them, where it is and the notes. All of them must be found. |
| `kind` | "film", "series", "book", "podcast", "game" | film, series, book, podcast or game. |
| `length` | "short", "evening", "long" | How long it takes. |
| `where` | string | Only what can be found here, like Netflix. |
| `from` | string | Only what this person told them about. |
| `state` | "waiting", "underway", "finished" | Only one list: waiting (to watch or read), underway, or finished. |
| `year` | integer | Only what was finished in this year. At least 1. |
| `limit` | integer | Most titles to return (50 without it) 1 to 5000. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `today` | string |  |
| `summary` | string | The list in one figure, like “23 to watch or read”. |
| `titles` | list of objects |  |
| `titles[].id` | string |  |
| `titles[].name` | string | The title. |
| `titles[].kind` | "film", "series", "book", "podcast", "game" |  |
| `titles[].state` | "waiting", "underway", "finished" | waiting is “To watch or read”, underway is “Under way”. |
| `titles[].line` | string | What is worth knowing beside the title now, like “Season 2, episode 4 · Disney+”. |
| `titles[].at` | string | Where the person is, in words. |
| `titles[].by` | string | Who made it. |
| `titles[].from` | string | Who told them about it. |
| `titles[].where` | string | Where it can be found. |
| `titles[].year` | integer | The year it came out. |
| `titles[].length` | "short", "evening", "long" |  |
| `titles[].notes` | string |  |
| `titles[].season` | integer |  |
| `titles[].episode` | integer |  |
| `titles[].chapter` | integer |  |
| `titles[].page` | integer |  |
| `titles[].pages` | integer |  |
| `titles[].added` | string | The day it was added, YYYY-MM-DD. |
| `titles[].began` | string | The day they started, YYYY-MM-DD. |
| `titles[].ended` | string | The day they finished or stopped, YYYY-MM-DD. |
| `titles[].stopped` | boolean | They stopped halfway. |
| `titles[].verdict` | "loved", "fine", "notForMe" | How it was, in their words: loved it, fine, or not for me. |
| `titles[].before` | list of strings | Days it was finished before this time, YYYY-MM-DD. |
| `count` | integer | How many fit. |
| `total` | integer | How many titles there are in all. |
| `years` | list of objects | What was finished in each year, the latest first. |
| `years[].year` | integer |  |
| `years[].count` | integer |  |
| `years[].text` | string | Like “14 films, 6 books”. |
| `deleted` | integer | Titles deleted in the last 30 days, which can still come back. |

## Pick something to watch or read

`watchread.pick.v1`

Picks one title at random from those the person has not started. Use this when they ask what to watch tonight or what to read next. Narrow it by kind, by how long they have, by where it can be found or by who told them. To pick another, give the ids they said no to in “not”.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("watchread.pick.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `query` | string | Words to look for in the title, who made it, who told them, where it is and the notes. All of them must be found. |
| `kind` | "film", "series", "book", "podcast", "game" | film, series, book, podcast or game. |
| `length` | "short", "evening", "long" | How long it takes. |
| `where` | string | Only what can be found here, like Netflix. |
| `from` | string | Only what this person told them about. |
| `not` | list of strings | Ids to leave out. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `title` | object or null | Null when nothing fits. |
| `title.id` | string |  |
| `title.name` | string | The title. |
| `title.kind` | "film", "series", "book", "podcast", "game" |  |
| `title.state` | "waiting", "underway", "finished" | waiting is “To watch or read”, underway is “Under way”. |
| `title.line` | string | What is worth knowing beside the title now, like “Season 2, episode 4 · Disney+”. |
| `title.at` | string | Where the person is, in words. |
| `title.by` | string | Who made it. |
| `title.from` | string | Who told them about it. |
| `title.where` | string | Where it can be found. |
| `title.year` | integer | The year it came out. |
| `title.length` | "short", "evening", "long" |  |
| `title.notes` | string |  |
| `title.season` | integer |  |
| `title.episode` | integer |  |
| `title.chapter` | integer |  |
| `title.page` | integer |  |
| `title.pages` | integer |  |
| `title.added` | string | The day it was added, YYYY-MM-DD. |
| `title.began` | string | The day they started, YYYY-MM-DD. |
| `title.ended` | string | The day they finished or stopped, YYYY-MM-DD. |
| `title.stopped` | boolean | They stopped halfway. |
| `title.verdict` | "loved", "fine", "notForMe" | How it was, in their words: loved it, fine, or not for me. |
| `title.before` | list of strings | Days it was finished before this time, YYYY-MM-DD. |
| `of` | integer | How many fit what was asked. |

## List deleted titles

`watchread.deleted.v1`

Lists the titles deleted in the last 30 days, which can still be brought back.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("watchread.deleted.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `deleted` | list of objects |  |
| `deleted[].id` | string |  |
| `deleted[].name` | string |  |
| `deleted[].when` | string | Like “Deleted yesterday”. |

## See the last import

`watchread.import.last.v1`

Tells where the last import came from and how many titles it added, or that there is none to take back.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("watchread.import.last.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `last` | object or null |  |
| `last.id` | string |  |
| `last.name` | string |  |
| `last.on` | string |  |
| `last.count` | integer |  |

## Add a title

`watchread.add.v1`

Adds a film, series, book, podcast or game the person wants to watch, read, hear or play. Use this when somebody told them about one, or they say “add … to my list”. Give the words as they said them in “text” (“Dune book from Ravi”), with one title on each line for several, or the fields. A field given beside the text wins. Give the kind when you know it: without it a title counts as a film. What is on the list already is not added again.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("watchread.add.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` | string | A title as a person would write it down, with the kind, who told them, where it is and the year in any order. One on each line for several. At most 100000 characters. |
| `name` | string | The title alone, like “Dune”. At most 400 characters. |
| `kind` | "film", "series", "book", "podcast", "game" | film, series, book, podcast or game. |
| `by` | string | Who made it: the author, director or maker. At most 200 characters. |
| `from` | string | Who told the person about it, like Ravi. At most 200 characters. |
| `where` | string | Where it can be found, like Disney+, Kindle or the library. At most 200 characters. |
| `year` | integer | The year it came out. At least 0. |
| `length` | "short", "evening", "long", "" | How long it takes: short (under an hour), evening, or long (several evenings) |
| `notes` | string | Anything worth remembering about it. At most 4000 characters. |
| `season` | integer | For a series: the season they are at. At least 0. |
| `episode` | integer | For a series or podcast: the episode they are at. At least 0. |
| `chapter` | integer | For a book: the chapter they are at. At least 0. |
| `page` | integer | For a book: the page they are at, in place of a chapter. At least 0. |
| `pages` | integer | For a book: how many pages it has. At least 0. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `titles` | list of objects | What was added. |
| `titles[].id` | string |  |
| `titles[].name` | string | The title. |
| `titles[].kind` | "film", "series", "book", "podcast", "game" |  |
| `titles[].state` | "waiting", "underway", "finished" | waiting is “To watch or read”, underway is “Under way”. |
| `titles[].line` | string | What is worth knowing beside the title now, like “Season 2, episode 4 · Disney+”. |
| `titles[].at` | string | Where the person is, in words. |
| `titles[].by` | string | Who made it. |
| `titles[].from` | string | Who told them about it. |
| `titles[].where` | string | Where it can be found. |
| `titles[].year` | integer | The year it came out. |
| `titles[].length` | "short", "evening", "long" |  |
| `titles[].notes` | string |  |
| `titles[].season` | integer |  |
| `titles[].episode` | integer |  |
| `titles[].chapter` | integer |  |
| `titles[].page` | integer |  |
| `titles[].pages` | integer |  |
| `titles[].added` | string | The day it was added, YYYY-MM-DD. |
| `titles[].began` | string | The day they started, YYYY-MM-DD. |
| `titles[].ended` | string | The day they finished or stopped, YYYY-MM-DD. |
| `titles[].stopped` | boolean | They stopped halfway. |
| `titles[].verdict` | "loved", "fine", "notForMe" | How it was, in their words: loved it, fine, or not for me. |
| `titles[].before` | list of strings | Days it was finished before this time, YYYY-MM-DD. |
| `already` | list of strings | What was there already, so it was not added again. |
| `undo` | object or null | How to take this back: one of Watch and read's own actions and its input, with what it does in words. Null when nothing changed. |

## Move a title to another list

`watchread.move.v1`

Marks a title as under way when the person starts it, as finished when they are done, or puts it back to what they want to watch or read. Use this when they say they started, finished or gave up on something. When they stop before the end, use finished with “stopped”.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("watchread.move.v1", { to: "waiting" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The title's id, when you have it from another answer. |
| `name` | string | Or the title, or a part of it that fits only one. At most 400 characters. |
| `to` (needed) | "waiting", "underway", "finished" | underway, finished, or waiting (back to “To watch or read”) |
| `on` | string | The day it happened, when that was not today, YYYY-MM-DD. |
| `stopped` | boolean | With finished: they stopped halfway. |
| `verdict` | "loved", "fine", "notForMe", "" | With finished: how it was, only when they said so. |
| `notes` | string | Replaces the notes. At most 4000 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `title` | object |  |
| `title.id` | string |  |
| `title.name` | string | The title. |
| `title.kind` | "film", "series", "book", "podcast", "game" |  |
| `title.state` | "waiting", "underway", "finished" | waiting is “To watch or read”, underway is “Under way”. |
| `title.line` | string | What is worth knowing beside the title now, like “Season 2, episode 4 · Disney+”. |
| `title.at` | string | Where the person is, in words. |
| `title.by` | string | Who made it. |
| `title.from` | string | Who told them about it. |
| `title.where` | string | Where it can be found. |
| `title.year` | integer | The year it came out. |
| `title.length` | "short", "evening", "long" |  |
| `title.notes` | string |  |
| `title.season` | integer |  |
| `title.episode` | integer |  |
| `title.chapter` | integer |  |
| `title.page` | integer |  |
| `title.pages` | integer |  |
| `title.added` | string | The day it was added, YYYY-MM-DD. |
| `title.began` | string | The day they started, YYYY-MM-DD. |
| `title.ended` | string | The day they finished or stopped, YYYY-MM-DD. |
| `title.stopped` | boolean | They stopped halfway. |
| `title.verdict` | "loved", "fine", "notForMe" | How it was, in their words: loved it, fine, or not for me. |
| `title.before` | list of strings | Days it was finished before this time, YYYY-MM-DD. |
| `undo` | object or null | How to take this back: one of Watch and read's own actions and its input, with what it does in words. Null when nothing changed. |

## Move on by one

`watchread.next.v1`

Moves a title that is under way on by one: the next episode of a series or podcast, or the next chapter or page of a book. Use this when the person says they watched an episode or read a chapter. To set a certain episode or page, use “Change a title”.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("watchread.next.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The title's id, when you have it from another answer. |
| `name` | string | Or the title, or a part of it that fits only one. At most 400 characters. |
| `season` | boolean | For a series: go to the first episode of the next season. |
| `at` | string | For a button: the place it showed. When the title has moved on since, nothing happens. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `title` | object |  |
| `title.id` | string |  |
| `title.name` | string | The title. |
| `title.kind` | "film", "series", "book", "podcast", "game" |  |
| `title.state` | "waiting", "underway", "finished" | waiting is “To watch or read”, underway is “Under way”. |
| `title.line` | string | What is worth knowing beside the title now, like “Season 2, episode 4 · Disney+”. |
| `title.at` | string | Where the person is, in words. |
| `title.by` | string | Who made it. |
| `title.from` | string | Who told them about it. |
| `title.where` | string | Where it can be found. |
| `title.year` | integer | The year it came out. |
| `title.length` | "short", "evening", "long" |  |
| `title.notes` | string |  |
| `title.season` | integer |  |
| `title.episode` | integer |  |
| `title.chapter` | integer |  |
| `title.page` | integer |  |
| `title.pages` | integer |  |
| `title.added` | string | The day it was added, YYYY-MM-DD. |
| `title.began` | string | The day they started, YYYY-MM-DD. |
| `title.ended` | string | The day they finished or stopped, YYYY-MM-DD. |
| `title.stopped` | boolean | They stopped halfway. |
| `title.verdict` | "loved", "fine", "notForMe" | How it was, in their words: loved it, fine, or not for me. |
| `title.before` | list of strings | Days it was finished before this time, YYYY-MM-DD. |
| `undo` | object or null | How to take this back: one of Watch and read's own actions and its input, with what it does in words. Null when nothing changed. |

## Change a title

`watchread.update.v1`

Changes what is written down about a title: its kind, who told them, where it is, the episode, chapter or page they are at, the days, or how it was. What you leave out stays as it is; an empty text or 0 takes a detail away. To start or finish a title use “Move a title to another list”.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("watchread.update.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The title's id, from another answer. |
| `name` | string | The title alone, like “Dune”. At most 400 characters. |
| `kind` | "film", "series", "book", "podcast", "game" | film, series, book, podcast or game. |
| `by` | string | Who made it: the author, director or maker. At most 200 characters. |
| `from` | string | Who told the person about it, like Ravi. At most 200 characters. |
| `where` | string | Where it can be found, like Disney+, Kindle or the library. At most 200 characters. |
| `year` | integer | The year it came out. At least 0. |
| `length` | "short", "evening", "long", "" | How long it takes: short (under an hour), evening, or long (several evenings) |
| `notes` | string | Anything worth remembering about it. At most 4000 characters. |
| `season` | integer | For a series: the season they are at. At least 0. |
| `episode` | integer | For a series or podcast: the episode they are at. At least 0. |
| `chapter` | integer | For a book: the chapter they are at. At least 0. |
| `page` | integer | For a book: the page they are at, in place of a chapter. At least 0. |
| `pages` | integer | For a book: how many pages it has. At least 0. |
| `state` | "waiting", "underway", "finished" | Which list it is in. Undo uses this. |
| `added` | string | The day it was added, YYYY-MM-DD. |
| `began` | string | The day they started, or empty, YYYY-MM-DD. |
| `ended` | string | The day they finished, or empty, YYYY-MM-DD. |
| `stopped` | boolean | They stopped halfway. |
| `verdict` | "loved", "fine", "notForMe", "" | How it was. |
| `before` | list of strings | Days it was finished before this time, YYYY-MM-DD. |
| `expected` | object | For Undo only: what the change left. If it was changed again since, nothing happens. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `title` | object |  |
| `title.id` | string |  |
| `title.name` | string | The title. |
| `title.kind` | "film", "series", "book", "podcast", "game" |  |
| `title.state` | "waiting", "underway", "finished" | waiting is “To watch or read”, underway is “Under way”. |
| `title.line` | string | What is worth knowing beside the title now, like “Season 2, episode 4 · Disney+”. |
| `title.at` | string | Where the person is, in words. |
| `title.by` | string | Who made it. |
| `title.from` | string | Who told them about it. |
| `title.where` | string | Where it can be found. |
| `title.year` | integer | The year it came out. |
| `title.length` | "short", "evening", "long" |  |
| `title.notes` | string |  |
| `title.season` | integer |  |
| `title.episode` | integer |  |
| `title.chapter` | integer |  |
| `title.page` | integer |  |
| `title.pages` | integer |  |
| `title.added` | string | The day it was added, YYYY-MM-DD. |
| `title.began` | string | The day they started, YYYY-MM-DD. |
| `title.ended` | string | The day they finished or stopped, YYYY-MM-DD. |
| `title.stopped` | boolean | They stopped halfway. |
| `title.verdict` | "loved", "fine", "notForMe" | How it was, in their words: loved it, fine, or not for me. |
| `title.before` | list of strings | Days it was finished before this time, YYYY-MM-DD. |
| `undo` | object or null | How to take this back: one of Watch and read's own actions and its input, with what it does in words. Null when nothing changed. |

## Bring back a deleted title

`watchread.restore.v1`

Brings back titles that were deleted, as they were.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("watchread.restore.v1", { ids: [] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `ids` (needed) | list of strings | The ids, from “List deleted titles”. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `names` | list of strings |  |

## Bring in many titles

`watchread.import.v1`

Adds up to 400 titles from a file or a pasted list as one import, so that all of it can be taken back at once. What is on the list already is not added again. Watch and read uses it for its own windows; to add what somebody said, use “Add a title”.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("watchread.import.v1", { titles: [] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `import` | string | The import these belong to, from an earlier answer, when the list is longer than 400. |
| `name` | string | Where they come from, like the file's name. At most 300 characters. |
| `titles` (needed) | list of objects |  |
| `titles[].name` | string | The title alone, like “Dune”. At most 400 characters. |
| `titles[].kind` | "film", "series", "book", "podcast", "game" | film, series, book, podcast or game. |
| `titles[].by` | string | Who made it: the author, director or maker. At most 200 characters. |
| `titles[].from` | string | Who told the person about it, like Ravi. At most 200 characters. |
| `titles[].where` | string | Where it can be found, like Disney+, Kindle or the library. At most 200 characters. |
| `titles[].year` | integer | The year it came out. At least 0. |
| `titles[].length` | "short", "evening", "long", "" | How long it takes: short (under an hour), evening, or long (several evenings) |
| `titles[].notes` | string | Anything worth remembering about it. At most 4000 characters. |
| `titles[].season` | integer | For a series: the season they are at. At least 0. |
| `titles[].episode` | integer | For a series or podcast: the episode they are at. At least 0. |
| `titles[].chapter` | integer | For a book: the chapter they are at. At least 0. |
| `titles[].page` | integer | For a book: the page they are at, in place of a chapter. At least 0. |
| `titles[].pages` | integer | For a book: how many pages it has. At least 0. |
| `titles[].state` | "waiting", "underway", "finished" |  |
| `titles[].added` | string | The day it was added, YYYY-MM-DD. |
| `titles[].began` | string | The day they started, YYYY-MM-DD. |
| `titles[].ended` | string | The day they finished, YYYY-MM-DD. |
| `titles[].stopped` | boolean | Stopped halfway. |
| `titles[].verdict` | "loved", "fine", "notForMe" |  |
| `titles[].before` | list of strings | Days it was finished before. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `import` | string | The id of this import. |
| `added` | list of strings | The ids of what was added. |
| `already` | list of strings | What was there already. |
| `undo` | object or null | How to take this back: one of Watch and read's own actions and its input, with what it does in words. Null when nothing changed. |

## Take back an import

`watchread.import.undo.v1`

Removes the titles one import added. Those the person changed since stay.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("watchread.import.undo.v1", { import: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `import` (needed) | string | The id of the import. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `removed` | integer |  |
| `message` | string | What was done, in words. |

## Delete a title

`watchread.delete.v1`

Deletes a title from the list. It can be brought back for 30 days. For something they gave up on, use “Move a title to another list” with “stopped” instead.

**Deletes or overwrites something. The person is not asked when your app calls it, unless they made a rule; an agent asks first. Ask on your own screen before you call it.**

```js
const out = await ctx.invoke("watchread.delete.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The title's id, when you have it from another answer. |
| `name` | string | Or the title, or a part of it that fits only one. At most 400 characters. |
| `ids` | list of strings | Or several ids at once. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `names` | list of strings |  |
| `undo` | object | How to take this back: one of Watch and read's own actions and its input, with what it does in words. |
