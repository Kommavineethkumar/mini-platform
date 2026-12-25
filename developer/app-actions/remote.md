# Remote: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Buttons for the app you are using, in a bar under your work: run its quick actions, answer what needs you, follow live activity, and connect a phone to control Mini from anywhere. Its id is `dev.mini.remote`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [Focus Remote on an app](#focus-remote-on-an-app) | Points Remote's Touch Bar at one app, or back to following whichever app is active. | Changes |
| [Pin a Remote quick action](#pin-a-remote-quick-action) | Pins (or with pinned false, unpins) one of an app's actions so it stays at the front of Remote's Touch Bar for that app. | Changes |

**You can hand things to it** without naming the app, with `mini.intents.send` ([how](../integrating.md#intents-send-to)): `share.url` (Send to my phone) and `share.text` (Send to my phone).

## Focus Remote on an app

`remote.focus.v1`

Points Remote's Touch Bar at one app, or back to following whichever app is active. Give appId to lock onto that app, or followActive true to follow the active app again.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("remote.focus.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `appId` | string or null | Id of the app to control, e.g. dev.mini.notes. |
| `followActive` | boolean | Follow the active app instead of a fixed one. |
| `followSource` | "host", "relay" | Which active app to follow: the host machine (host) or Mini Relay app views (relay) |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `focusedAppId` | string or null |  |
| `followActive` | boolean |  |

## Pin a Remote quick action

`remote.pin.v1`

Pins (or with pinned false, unpins) one of an app's actions so it stays at the front of Remote's Touch Bar for that app.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("remote.pin.v1", { appId: "<its id>", actionId: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `appId` (needed) | string | Id of the app the action belongs to. |
| `actionId` (needed) | string | Id of the action, e.g. notes.create.v1. |
| `pinned` | boolean | false unpins it. Defaults to true. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `pinnedActions` | list of strings |  |
