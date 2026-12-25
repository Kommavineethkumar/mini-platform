# Editor: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

A small code editor for your workspace folder: file tree, tabs, quick open, find in files, Markdown preview, diff, and Explain, Review or Fix a selection with the agent. Its id is `dev.mini.editor`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [Show a file in the Editor](#show-a-file-in-the-editor) | Shows the person a workspace file in the Editor, at a line if you give one. | Reads |
| [Read a file with its checksum](#read-a-file-with-its-checksum) | Returns the exact text of a workspace file (up to 1 MB by default) with its sha256. | Reads |
| [List the files open in the editor](#list-the-files-open-in-the-editor) | The workspace files the Editor has open in this workspace (from its remembered tabs; never draft text), the one in front first. | Reads |
| [Write a file only if it has not changed](#write-a-file-only-if-it-has-not-changed) | Creates or replaces a text file. | Changes |
| [Put a file back as it was before a write](#put-a-file-back-as-it-was-before-a-write) | Puts back the text a file held before you wrote over it, from the copy the Editor keeps on this device for 10 minutes. | Changes |
| [Change words on a page in its code](#change-words-on-a-page-in-its-code) | Finds the one place in the workspace's files where words that a page shows are written as a whole piece, and writes other words there. | Changes |
| [Change how part of a page looks in its style sheet](#change-how-part-of-a-page-looks-in-its-style-sheet) | Finds the one rule with this selector in the workspace's style sheets and writes new values for its colours, text size, room and corners. | Changes |
| [Change the classes of part of a page in its code](#change-the-classes-of-part-of-a-page-in-its-code) | Finds the one place in the workspace's code that has this class list, or these classes on the lines of the element, and puts other classes there. | Changes |

**You can hand things to it** without naming the app, with `mini.intents.send` ([how](../integrating.md#intents-send-to)): `open.file` (Open in Editor), `show.changes` (Show changes), `open.places` (Open the places in a text), `find.text` (Find in files), `commit.message` (Use as commit message), `share.text` (Edit as a draft) and `open.url` (Open in Editor).

## Show a file in the Editor

`editor.open.v1`

Shows the person a workspace file in the Editor, at a line if you give one. To read a file yourself, use files.read.v1.

**Changes nothing. Nobody is asked.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("editor.open.v1", { path: "todo.md" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `path` (needed) | string | Path relative to the workspace folder. |
| `line` | integer | At least 1. |
| `column` | integer | At least 1. |
| `review` | object | A proposed change to show read-only (nothing is applied), or with kind rewind what an Agent Replay rewind would do to the file. Refused for another workspace or project; the same id twice shows once. |
| `review.id` | string |  |
| `review.stepId` | string | Optional Agent step identifier. |
| `review.runId` | string |  |
| `review.path` | string |  |
| `review.diff` | string | Unified diff. |
| `review.sourceUrl` | string |  |
| `review.excerpt` | string |  |
| `review.project` | string |  |
| `review.workspace` | string |  |
| `review.kind` | "rewind" | rewind: what a Replay rewind in Agent would do to the file, not a change waiting for approval. |
| `review.where` | string | For a rewind, the point it goes back to (after turn 2) |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `opened` | boolean |  |
| `path` | string |  |
| `review` | "shown", "duplicate" |  |

## Read a file with its checksum

`editor.read.v1`

Returns the exact text of a workspace file (up to 1 MB by default) with its sha256. Use this only before a guarded editor.write.v1; to just read a file, use files.read.v1.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("editor.read.v1", { path: "todo.md" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `path` (needed) | string | Path relative to the workspace folder. |
| `maxBytes` | integer | 1 to 5000000. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `path` | string |  |
| `content` | string |  |
| `size` | integer |  |
| `sha256` | string | Hex SHA-256 of the content's UTF-8 bytes, for a guarded editor.write.v1 (expectedSha256) |

## List the files open in the editor

`editor.files.recent.v1`

The workspace files the Editor has open in this workspace (from its remembered tabs; never draft text), the one in front first. With "path", only whether that file still exists.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("editor.files.recent.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `path` | string | Check one path relative to the workspace folder instead of listing. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `workspace` | string |  |
| `files` | list of objects |  |
| `files[].path` | string |  |
| `files[].active` | boolean |  |
| `files[].line` | integer |  |
| `files[].exists` | boolean |  |

## Write a file only if it has not changed

`editor.write.v1`

Creates or replaces a text file. With expectedSha256 from editor.read.v1 it writes only while the file still holds the text you read. Use this when someone may be editing the same file; otherwise use files.write.v1, which keeps the version before.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("editor.write.v1", { path: "todo.md", content: "Call the plumber\n" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `path` (needed) | string | Path relative to the workspace folder. |
| `content` (needed) | string |  |
| `createDirs` | boolean | Create missing parent folders. |
| `kinFrom` | string | Kin: from an agent run, Mini fills in the chat the run belongs to, kept as a made link on a file this call creates; leave it out. Ids only. |
| `expectedSha256` | string | Write only while the file exists and its current text has this hex SHA-256 (editor.read.v1's sha256); otherwise nothing is written and the call fails with conflict. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `path` | string |  |
| `bytes` | integer |  |

## Put a file back as it was before a write

`editor.write.undo.v1`

Puts back the text a file held before you wrote over it, from the copy the Editor keeps on this device for 10 minutes. Only while the file still holds what was written; otherwise it is left as it is. Bar Undo fills this in.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("editor.write.undo.v1", { id: "<its id>", path: "todo.md", writtenHash: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The kept copy, as the write's answer named it. |
| `path` (needed) | string | Path relative to the workspace folder. |
| `writtenHash` (needed) | string | A hash of the text the write left in the file. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `path` | string |  |
| `bytes` | integer |  |
| `restored` | boolean |  |

## Change words on a page in its code

`editor.words.change.v1`

Finds the one place in the workspace's files where words that a page shows are written as a whole piece, and writes other words there. Writes nothing when no file has them or it is not sure which one does.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("editor.words.change.v1", { was: "…", now: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `was` (needed) | string | The words as the page shows them. At most 2000 characters. |
| `now` (needed) | string | The words to put there. At most 2000 characters. |
| `file` | string | The file the page's build names for the part, when it names one. At most 1000 characters. |
| `line` | integer | The line in that file. At least 1. |
| `exact` | boolean | Only in that file, on that line. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `state` | "changed", "several", "none" |  |
| `path` | string |  |
| `line` | integer |  |
| `count` | integer |  |
| `places` | list of objects |  |
| `places[].path` | string |  |
| `places[].line` | integer |  |

## Change how part of a page looks in its style sheet

`editor.look.change.v1`

Finds the one rule with this selector in the workspace's style sheets and writes new values for its colours, text size, room and corners. Writes nothing when no sheet has it or several do.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("editor.look.change.v1", { selector: "…", set: [] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `selector` (needed) | string | The rule's selector as the page has it. At most 1000 characters. |
| `media` | list of strings | The conditions of the @media rules round it. At most 5. |
| `set` (needed) | list of objects | At most 12. |
| `set[].prop` | "color", "background-color", "font-size", "font-weight", "padding", "border-radius", "gap", "opacity", "text-align" |  |
| `set[].value` | string or null | Null takes the declaration out. |
| `file` | string | The style sheet the page names, when it names one. At most 1000 characters. |
| `exact` | boolean | Only in that file. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `state` | "changed", "several", "none" |  |
| `path` | string |  |
| `line` | integer |  |
| `count` | integer |  |
| `was` | list of objects |  |

## Change the classes of part of a page in its code

`editor.classes.change.v1`

Finds the one place in the workspace's code that has this class list, or these classes on the lines of the element, and puts other classes there. For looks made with Tailwind and the like. Writes nothing when no file has it or several do.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("editor.classes.change.v1", { all: "…", swap: [] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `all` (needed) | string | The element's class list as the page has it. At most 4000 characters. |
| `swap` (needed) | list of objects | At most 12. |
| `swap[].from` | string |  |
| `swap[].to` | string |  |
| `file` | string | The file the page's build names for the part, when it names one. At most 1000 characters. |
| `line` | integer | The line in that file. At least 1. |
| `exact` | boolean | Only in that file, on that line. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `state` | "changed", "several", "none" |  |
| `path` | string |  |
| `line` | integer |  |
| `count` | integer |  |
