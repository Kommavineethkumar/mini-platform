# Tests: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Send a request to a web API, read the answer, and turn what you see into checks that pass or fail. Then run the whole set again with one press. Its id is `dev.mini.testing`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [Fill in a new request](#fill-in-a-new-request) | Opens Tests with a new request filled in from a web address or a curl command, for the person to look over. | Changes |

## Fill in a new request

`testing.request.open.v1`

Opens Tests with a new request filled in from a web address or a curl command, for the person to look over. Nothing is sent and nothing is saved until the person does it.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("testing.request.open.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` (needed) | string | A web address or a whole curl command. At most 200000 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `opened` | boolean |  |
