# Editor: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

A small code editor for your workspace folder: file tree, tabs, quick open, find in files, Markdown preview, diff, and Explain, Review or Fix a selection with the agent. Its id is `dev.mini.editor`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [Open a file in the editor](#open-a-file-in-the-editor) | Shows a workspace file in the Editor view (open the view first), optionally at a line. | Reads |
| [Read a workspace file](#read-a-workspace-file) | Returns the text of a file inside the workspace folder (up to 1 MB by default). | Reads |
| [List the files open in the editor](#list-the-files-open-in-the-editor) | The workspace files the Editor has open in this workspace (from its remembered tabs; never draft text), the one in front first. | Reads |
| [Write a workspace file](#write-a-workspace-file) | Creates or replaces a text file inside the workspace folder. | Changes |
| [Put a file back as it was before a write](#put-a-file-back-as-it-was-before-a-write) | Puts back the text a file held before you wrote over it, from the copy the Editor keeps on this device for 10 minutes. | Changes |

**You can hand things to it** without naming the app, with `mini.intents.send` ([how](../integrating.md#intents-send-to)): `open.file` (Open in Editor), `show.changes` (Show changes), `open.places` (Open the places in a text), `find.text` (Find in files), `commit.message` (Use as commit message), `share.text` (Edit as a draft) and `open.url` (Open in Editor).

## Open a file in the editor

`editor.open.v1`

Shows a workspace file in the Editor view (open the view first), optionally at a line.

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

## Read a workspace file

`editor.read.v1`

Returns the text of a file inside the workspace folder (up to 1 MB by default).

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

## Write a workspace file

`editor.write.v1`

Creates or replaces a text file inside the workspace folder. With expectedSha256, only replaces a file that still holds the text read.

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
