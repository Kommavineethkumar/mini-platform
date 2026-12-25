# Text tools: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Tidy, sort, count, compare and change a longer text, and see the result at once. Your text stays on this computer. Its id is `dev.mini.texttools`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [Change a text in steps](#change-a-text-in-steps) | Changes a text exactly, by fixed rules, and returns the result: tidy spaces, join broken lines, change quote marks, sort, number or filter lines, turn lines into a comma list and back, change capital letters, find and replace. | Reads |
| [Count the words in a text](#count-the-words-in-a-text) | Counts words, characters, sentences and lines, says how long the text takes to read, and names its longest words. | Reads |
| [Compare two texts](#compare-two-texts) | Says which words were added and which were taken away between two texts. | Reads |

**You can hand things to it** without naming the app, with `mini.intents.send` ([how](../integrating.md#intents-send-to)): `share.text` (Tidy or change this text).

## Change a text in steps

`texttools.change.v1`

Changes a text exactly, by fixed rules, and returns the result: tidy spaces, join broken lines, change quote marks, sort, number or filter lines, turn lines into a comma list and back, change capital letters, find and replace. Steps run in the order given, each on what the one before it made. Use this when a text must change by a rule and no word may be reworded, above all a long one. Nothing is saved.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("texttools.change.v1", { text: "Call the plumber", steps: [ { do: "spaces" } ] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` (needed) | string | The text to change. At most 200000 characters. |
| `steps` (needed) | list of objects | What to do, in order. At most 20. |
| `steps[].do` | "spaces", "blank", "join", "straight", "curly", "sort", "flip", "unique", "number", "unmark", "comma", "split", "keep", "sentence", "title", "upper", "lower", "replace" | spaces: takes out extra spaces and spare empty lines. blank: removes empty lines. join: joins lines a PDF or an email broke, and keeps paragraphs and lists. straight, curly: quote marks. sort: lines A to Z. flip: last line first, so Z to A after sort. unique: removes repeated lines, whatever their capitals. number: numbers the lines. unmark: takes numbers, bullets and boxes to tick off the lines. comma: lines to one comma list. split: a comma list to lines. keep: only lines with the words in find. sentence, title, upper, lower: capital letters; links stay as they are. replace: every find becomes with. |
| `steps[].find` | string | For keep and replace: the plain words to look for. Capitals do not count. At most 500 characters. |
| `steps[].with` | string | For replace: what comes in their place. Empty takes them away. At most 500 characters. |
| `steps[].wholeWords` | boolean | For keep and replace: only where it is a whole word, so that “art” does not match “start”. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `text` | string | The changed text. |
| `changed` | boolean | False when the steps left the text as it was. |
| `steps` | list of strings | The steps in words. |

## Count the words in a text

`texttools.count.v1`

Counts words, characters, sentences and lines, says how long the text takes to read, and names its longest words. Use this whenever an exact count is needed, in any language. Nothing is saved.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("texttools.count.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` (needed) | string | The text to count. At most 200000 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `words` | integer | At least 0. |
| `characters` | integer | As a person sees them: an emoji or a letter with its marks is one. At least 0. |
| `sentences` | integer | At least 0. |
| `lines` | integer | At least 0. |
| `minutes` | integer | Whole minutes to read it at 230 words a minute. 0 is under a minute. At least 0. |
| `longest` | list of strings | Up to five, the longest first. |
| `summary` | string | The count as one line. |

## Compare two texts

`texttools.compare.v1`

Says which words were added and which were taken away between two texts. Use this when the person asks what changed between two versions. Nothing is saved.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("texttools.compare.v1", { before: "…", after: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `before` (needed) | string | The earlier text. At most 200000 characters. |
| `after` (needed) | string | The later text. At most 200000 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `summary` | string | The difference in one line. |
| `same` | boolean |  |
| `added` | integer | Words added. At least 0. |
| `removed` | integer | Words taken away. At least 0. |
| `changes` | list of objects | The first 200 changes, in the order of the text. |
| `changes[].kind` | "added", "removed" |  |
| `changes[].text` | string |  |
| `more` | integer | Changes left out of the list. At least 0. |
