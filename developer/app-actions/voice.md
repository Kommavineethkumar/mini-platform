# Voice: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Talk to Mini, and have it read to you. Hold your shortcut (or tap) to speak, and your words go to the Agent; Mini can answer out loud, and reads any text aloud. Voice holds the microphone and the session; the Island app shows it in the top bar, and without the Island Voice shows it itself. A debrief turns what you say or type into a handoff for your team, which leaves this device only when you press Share or send it to an app. In a team workspace you can say something to everyone there: it goes as words when you press Send, and teammates read it or listen to it. Its id is `dev.mini.voice`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [Say something aloud](#say-something-aloud) | Reads a short text aloud with the person's chosen voice, if spoken replies are on. | Changes |
| [Stop talking or listening](#stop-talking-or-listening) | Stops any spoken reply or text being read aloud, and cancels a recording in progress. | Changes |
| [Say something (Voice Island name)](#say-something-voice-island-name) | Same as voice.speak.v1. | Changes |
| [End the voice session (Voice Island name)](#end-the-voice-session-voice-island-name) | Same as voice.stop.v1. | Changes |
| [Leave the person a voice message](#leave-the-person-a-voice-message) | Leaves the person a short message they can play later, shown under Messages in Voice. | Changes |

**You can hand things to it** without naming the app, with `mini.intents.send` ([how](../integrating.md#intents-send-to)): `share.text` (Read aloud) and `share.url` (Read aloud).

## Say something aloud

`voice.speak.v1`

Reads a short text aloud with the person's chosen voice, if spoken replies are on. Use it for a brief spoken answer or confirmation, not for long text.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("voice.speak.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` (needed) | string | What to say. Plain sentences; markdown is stripped. At most 2000 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `spoken` | boolean |  |
| `reason` | string |  |

## Stop talking or listening

`voice.stop.v1`

Stops any spoken reply or text being read aloud, and cancels a recording in progress.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("voice.stop.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `stopped` | boolean |  |

## Say something (Voice Island name)

`voiceisland.say.v1`

Same as voice.speak.v1. Kept so callers written for the retired Voice Island keep working.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("voiceisland.say.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` (needed) | string | What to say. Plain sentences; markdown is stripped. At most 2000 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `spoken` | boolean |  |
| `reason` | string |  |

## End the voice session (Voice Island name)

`voiceisland.stop.v1`

Same as voice.stop.v1. Kept so callers written for the retired Voice Island keep working.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("voiceisland.stop.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `stopped` | boolean |  |

## Leave the person a voice message

`voice.message.v1`

Leaves the person a short message they can play later, shown under Messages in Voice. Use it for something worth hearing that can wait, not for an answer in the chat they are reading. Nothing is spoken until they press Play.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("voice.message.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` (needed) | string | What to say. Plain sentences; markdown is stripped when it is spoken. At most 1000 characters. |
| `from` | string | The name of the bot leaving it, as the person sees it. Any other name is shown as Mini. At most 200 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
