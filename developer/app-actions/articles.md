# Articles: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

One calm place to read: new posts from the sites you follow, and pages you save to read later, with their pictures, also without a connection. Its id is `dev.mini.articles`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [List what I have left to read](#list-what-i-have-left-to-read) | The pages you saved and have not finished, the oldest first: title, site and link, and nothing of what they say. | Reads |
| [List my latest highlights](#list-my-latest-highlights) | The words you highlighted in the last days with your notes on them, by article, with its title, site and link. | Reads |

**You can hand things to it** without naming the app, with `mini.intents.send` ([how](../integrating.md#intents-send-to)): `share.url` (Save to read later).

**It answers `kept.items`**: what it keeps about a page, a chat or a document ([how](../kept-items.md)).

## List what I have left to read

`articles.recipes.unread.v1`

The pages you saved and have not finished, the oldest first: title, site and link, and nothing of what they say. For a recipe or routine of your own that you started, once you turned it on in Articles' settings. An agent, another app, a run that one of them started and a recipe from your team are refused.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("articles.recipes.unread.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `limit` | integer | How many pages to list. 5 when left out, 20 at most. 1 to 20. |
| `startedBy` | string | Who started the run. Filled in by Recipes. Leave it out. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `pages` | list of objects |  |
| `pages[].title` | string |  |
| `pages[].site` | string |  |
| `pages[].url` | string |  |
| `count` | integer | how many are listed. |
| `text` | string | the same pages as a list of links, to save in a note. |
| `left` | integer | how many more wait to be read. |

## List my latest highlights

`articles.recipes.highlights.v1`

The words you highlighted in the last days with your notes on them, by article, with its title, site and link. For a recipe or routine of your own that you started, once you turned it on in Articles' settings. An agent, another app, a run that one of them started and a recipe from your team are refused.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("articles.recipes.highlights.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `days` | integer | How many days to look back. 7 when left out, 31 at most. 1 to 31. |
| `startedBy` | string | Who started the run. Filled in by Recipes. Leave it out. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `articles` | list of objects |  |
| `articles[].title` | string |  |
| `articles[].site` | string |  |
| `articles[].url` | string |  |
| `articles[].highlights` | list of objects |  |
| `articles[].highlights[].text` | string |  |
| `articles[].highlights[].note` | string | the person's own words about it. |
| `count` | integer | how many highlights are given. |
| `text` | string | the same highlights as quotes under a link to their article, to save in a note. |
| `left` | integer | how many did not fit. |
