# Moldable: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

For people who write a little code: run a small script, look at what comes out as tables, lists and charts, add views of your own, keep findings in linked notebook pages, and check them with examples. In a team workspace, write pages together and share views. Its id is `dev.mini.moldable`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [List notebook pages](#list-notebook-pages) | Lists the notebook pages with their titles. | Reads |
| [Read a notebook page](#read-a-notebook-page) | Returns a page as markdown. | Reads |
| [Search the notebook](#search-the-notebook) | Finds pages and snippets that mention the text. | Reads |
| [Run a script and look at the result](#run-a-script-and-look-at-the-result) | Runs a short MoldScript (JavaScript without classes; await works) in a sandbox and returns the result with the titles of every view that fits it, plus the text of one view. | Changes |
| [Write a notebook page](#write-a-notebook-page) | Creates the page, or replaces the page with that title, from markdown. | Changes |
| [Run the examples](#run-the-examples) | Runs the scripts and examples of one page (or all pages) and reports which examples pass. | Changes |

**It answers `kept.items`**: what it keeps about a page, a chat or a document ([how](../kept-items.md)).

## List notebook pages

`moldable.pages.list.v1`

Lists the notebook pages with their titles.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("moldable.pages.list.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `pages` | list of objects |  |
| `pages[].id` | string |  |
| `pages[].title` | string |  |
| `pages[].updated` | integer |  |

## Read a notebook page

`moldable.page.read.v1`

Returns a page as markdown. Text is prose; ```moldscript fences are scripts and ```moldscript example fences are examples.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("moldable.page.read.v1", { title: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `title` (needed) | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `title` | string |  |
| `markdown` | string |  |

## Search the notebook

`moldable.search.v1`

Finds pages and snippets that mention the text.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("moldable.search.v1", { query: "invoice" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `query` (needed) | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `results` | list of objects |  |
| `results[].page` | string |  |
| `results[].excerpt` | string |  |

## Run a script and look at the result

`moldable.eval.v1`

Runs a short MoldScript (JavaScript without classes; await works) in a sandbox and returns the result with the titles of every view that fits it, plus the text of one view. Globals: fs.files(), fs.read(path), text/code/list/table/tree/graph/bars/line/treemap, defineView({title, when, build}).

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("moldable.eval.v1", { source: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `source` (needed) | string |  |
| `view` | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `ok` | boolean |  |
| `type` | string |  |
| `value` | string |  |
| `printed` | list of strings |  |
| `views` | list of strings |  |
| `view` | object |  |
| `view.title` | string |  |
| `view.text` | string |  |
| `error` | object |  |
| `error.name` | string |  |
| `error.message` | string |  |
| `error.line` | integer |  |
| `error.col` | integer |  |
| `error.frames` | list |  |
| `steps` | integer |  |

## Write a notebook page

`moldable.page.write.v1`

Creates the page, or replaces the page with that title, from markdown.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("moldable.page.write.v1", { title: "Call the plumber", markdown: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `title` (needed) | string |  |
| `markdown` (needed) | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `created` | boolean |  |

## Run the examples

`moldable.examples.run.v1`

Runs the scripts and examples of one page (or all pages) and reports which examples pass.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("moldable.examples.run.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `page` | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `pass` | integer |  |
| `fail` | integer |  |
| `results` | list of objects |  |
| `results[].name` | string |  |
| `results[].status` | string |  |
| `results[].ms` | number |  |
| `results[].error` | string |  |
