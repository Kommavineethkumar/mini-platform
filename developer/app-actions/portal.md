# Portal: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Your organisations on a Mini portal: messages, people, workspaces, requests, and for admins members, policies, catalog, approvals, devices and audit. Its id is `dev.mini.portal`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [Open a Portal section](#open-a-portal-section) | Shows a section of the Portal app, for example home, members, catalog or approvals. | Reads |
| [Publish a page to your organisation](#publish-a-page-to-your-organisation) | Publishes a note's title and text as a page that everyone in the current team workspace's organisation can read, or replaces a page you published with its next revision (pageId and revision). | Sends |
| [Take down an organisation page](#take-down-an-organisation-page) | Takes down a page you published, so nobody in the organisation can open it. | Sends |

**It answers `kept.items`**: what it keeps about a page, a chat or a document ([how](../kept-items.md)).

**It answers `dates.items`**: its dates, which Schedule shows ([how](../dates-items.md)).

## Open a Portal section

`portal.open.v1`

Shows a section of the Portal app, for example home, members, catalog or approvals.

**Changes nothing. Nobody is asked.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("portal.open.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `section` | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `ok` | boolean |  |

## Publish a page to your organisation

`portal.page.publish.v1`

Publishes a note's title and text as a page that everyone in the current team workspace's organisation can read, or replaces a page you published with its next revision (pageId and revision). Answers only the Notes app acting for you: no agent and no other app can publish. Text that looks like a password or key is refused.

**Something leaves the computer, or a service or other people are reached. The person is not asked when your app calls it, unless they made a rule; an agent asks first.**

```js
const out = await ctx.invoke("portal.page.publish.v1", { title: "Call the plumber", content: "Call the plumber\n" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `title` (needed) | string | At most 200 characters. |
| `content` (needed) | string |  |
| `pageId` | string |  |
| `revision` | integer | At least 1. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `pageId` | string |  |
| `revision` | integer |  |
| `organisation` | string |  |

## Take down an organisation page

`portal.page.takeDown.v1`

Takes down a page you published, so nobody in the organisation can open it. The note it came from is not changed. Answers only the Notes app acting for you.

**Something leaves the computer, or a service or other people are reached. The person is not asked when your app calls it, unless they made a rule; an agent asks first.**

```js
const out = await ctx.invoke("portal.page.takeDown.v1", { pageId: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `pageId` (needed) | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `ok` | boolean |  |
