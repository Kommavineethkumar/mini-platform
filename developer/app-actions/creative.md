# Creative: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Live sessions for your workspace or project: a shared board of cards to sort and vote on for a brainstorm, a build session, a review or a meeting, with a host, a countdown, raised hands, reactions and a card put on screen for everyone. In a personal workspace it stays on this device. Its id is `dev.mini.creative`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [Take an idea off again](#take-an-idea-off-again) | Takes back creative.idea.add.v1. | Changes |

**You can hand things to it** without naming the app, with `mini.intents.send` ([how](../integrating.md#intents-send-to)): `share.text` (Add to a Creative session) and `share.url` (Add to a Creative session).

## Take an idea off again

`creative.idea.undo.v1`

Takes back creative.idea.add.v1. An idea that was changed since, or has votes or answers, stays.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("creative.idea.undo.v1", { session: "…", card: "…", text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `session` (needed) | string |  |
| `card` (needed) | string |  |
| `text` (needed) | string |  |
| `started` | boolean |  |

**What comes back** is not written in its manifest. Look at a real answer before you count on a field: `mini call creative.idea.undo.v1`.
