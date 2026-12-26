# Creative: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Live sessions for your workspace or project: a shared board of cards to sort and vote on for a brainstorm, a build session, a review or a meeting, with a host, a countdown, raised hands, reactions and a card put on screen for everyone. In a personal workspace it stays on this device. Its id is `dev.mini.creative`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [Find sessions](#find-sessions) | Lists the person's sessions, those on now first, with what each came to and its id. | Reads |
| [Read a session](#read-a-session) | Gives the cards of one session, lane by lane, with labels, votes and answers, and the card ids. | Reads |
| [List decisions and open actions](#list-decisions-and-open-actions) | Lists what came of the person's sessions: decisions, actions, questions and changes, the newest session first. | Reads |
| [Start a session](#start-a-session) | Makes a new session in the person's personal workspace, with first cards if there are any. | Changes |
| [Add cards to a session](#add-cards-to-a-session) | Adds one or more cards to a session, each to a lane and with a label if given. | Changes |
| [Move or label a card](#move-or-label-a-card) | Moves a card to another lane of its session, changes its label, or both. | Changes |
| [Take added cards off again](#take-added-cards-off-again) | Only for Undo: takes back creative.cards.add.v1 and creative.session.start.v1, with the input they answered. | Changes |

**You can hand things to it** without naming the app, with `mini.intents.send` ([how](../integrating.md#intents-send-to)): `share.text` (Add to a Creative session), `share.url` (Add to a Creative session) and `share.file` (Add to a Creative session).

## Find sessions

`creative.sessions.find.v1`

Lists the person's sessions, those on now first, with what each came to and its id. Use this when they ask which brainstorms, meetings or reviews they had, or name one. For the cards of one use creative.session.read.v1. Only sessions in a personal workspace, on this device, once the person allows it in Creative's settings.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("creative.sessions.find.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `query` | string | Words of the title, or of the group it is in. |
| `kind` | "meeting", "brainstorm", "build", "review" | Only this kind. |
| `since` | string | Only from this day on, YYYY-MM-DD. |
| `limit` | integer | Most sessions, 1 to 20. Left out: 10. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `sessions` | list of objects |  |
| `sessions[].id` | string | For the other actions of Creative. |
| `sessions[].title` | string |  |
| `sessions[].kind` | string |  |
| `sessions[].state` | string | on now, coming up or earlier. |
| `sessions[].date` | string | YYYY-MM-DD: when it is planned, or was made. |
| `sessions[].starts` | string |  |
| `sessions[].ends` | string |  |
| `sessions[].group` | string | The group the person keeps it in. |
| `sessions[].archived` | boolean |  |
| `sessions[].cameTo` | string | In a few words, like 3 decided, 5 actions. |
| `more` | integer | How many more fit. |
| `private` | boolean | Always true: what is in a session is the person's own. |

## Read a session

`creative.session.read.v1`

Gives the cards of one session, lane by lane, with labels, votes and answers, and the card ids. Use this when the person asks what was said in a session, or before a card is changed. Cards that lie face down and hidden votes are left out, and nobody is named. For decisions and open actions of many sessions use creative.outcomes.list.v1. Only sessions in a personal workspace, on this device, once the person allows it in Creative's settings.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("creative.session.read.v1", { session: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `session` (needed) | string | The session's id from creative.sessions.find.v1, or its title. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `session` | object |  |
| `session.id` | string | For the other actions of Creative. |
| `session.title` | string |  |
| `session.kind` | string |  |
| `session.state` | string | on now, coming up or earlier. |
| `session.date` | string | YYYY-MM-DD: when it is planned, or was made. |
| `session.starts` | string |  |
| `session.ends` | string |  |
| `session.group` | string | The group the person keeps it in. |
| `session.archived` | boolean |  |
| `session.cameTo` | string | In a few words, like 3 decided, 5 actions. |
| `lanes` | list of objects |  |
| `lanes[].id` | string |  |
| `lanes[].title` | string |  |
| `lanes[].count` | integer |  |
| `lanes[].cards` | list of objects |  |
| `lanes[].cards[].id` | string |  |
| `lanes[].cards[].text` | string |  |
| `lanes[].cards[].label` | string |  |
| `lanes[].cards[].votes` | integer |  |
| `lanes[].cards[].answers` | list of strings |  |
| `faceDown` | integer | Cards that nobody may read yet. |
| `votesHidden` | boolean |  |
| `incomplete` | boolean | There are more cards than these. |
| `open` | object | Opens it in Creative. |
| `private` | boolean | Always true: what is in a session is the person's own. |

## List decisions and open actions

`creative.outcomes.list.v1`

Lists what came of the person's sessions: decisions, actions, questions and changes, the newest session first. Use this when they ask what was decided, or what is still to do from their sessions. It lists cards, not tasks: those are on the Board. Only sessions in a personal workspace, on this device, once the person allows it in Creative's settings.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("creative.outcomes.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `what` | "decision", "action", "question", "change" | Only this. |
| `open` | boolean | true: only what is still open. false: only what is settled. |
| `since` | string | Only sessions from this day on, YYYY-MM-DD. |
| `session` | string | Only this session: its id or title. |
| `limit` | integer | Most rows, 1 to 100. Left out: 30. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `items` | list of objects |  |
| `items[].session` | string | The session's id. |
| `items[].title` | string | The session's title. |
| `items[].card` | string |  |
| `items[].what` | string |  |
| `items[].text` | string |  |
| `items[].open` | boolean |  |
| `items[].step` | string | In a build session, the lane it is in. |
| `items[].date` | string |  |
| `more` | integer |  |
| `incomplete` | boolean | Not every session was looked through. |
| `private` | boolean | Always true: what is in a session is the person's own. |

## Start a session

`creative.session.start.v1`

Makes a new session in the person's personal workspace, with first cards if there are any. Use this when they want to start a brainstorm, a meeting, a build session or a review. To add to one that is there use creative.cards.add.v1. Only sessions in a personal workspace, on this device, once the person allows it in Creative's settings.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("creative.session.start.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `title` | string | Its name, at most 120 characters. Left out: the kind and today's date. |
| `kind` | "meeting", "brainstorm", "build", "review" | Left out: read from the title, else a brainstorm. |
| `cards` | list of objects | At most 20 cards. At most 20. |
| `cards[].text` | string | The words of the card, at most 500 characters. |
| `cards[].lane` | string | The lane's title or id. Left out: the first lane. |
| `cards[].label` | "idea", "question", "risk", "action" | What the card is. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `session` | object |  |
| `session.id` | string |  |
| `session.title` | string |  |
| `session.kind` | string |  |
| `cards` | list of objects |  |
| `cards[].id` | string |  |
| `cards[].text` | string |  |
| `cards[].lane` | string |  |
| `open` | object | Opens it in Creative. |
| `undo` | object | How to take it back. |

## Add cards to a session

`creative.cards.add.v1`

Adds one or more cards to a session, each to a lane and with a label if given. Use this when the person wants ideas, notes, actions or questions put on a session's board. One call takes up to 20 cards. Only sessions in a personal workspace, on this device, once the person allows it in Creative's settings.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("creative.cards.add.v1", { session: "…", cards: [] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `session` (needed) | string | The session's id from creative.sessions.find.v1, or its title. |
| `cards` (needed) | list of objects | At most 20 cards. At most 20. |
| `cards[].text` | string | The words of the card, at most 500 characters. |
| `cards[].lane` | string | The lane's title or id. Left out: the first lane. |
| `cards[].label` | "idea", "question", "risk", "action" | What the card is. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `session` | object |  |
| `session.id` | string |  |
| `session.title` | string |  |
| `session.kind` | string |  |
| `cards` | list of objects |  |
| `cards[].id` | string |  |
| `cards[].text` | string |  |
| `cards[].lane` | string |  |
| `open` | object | Opens it in Creative. |
| `undo` | object | How to take it back. |

## Move or label a card

`creative.card.change.v1`

Moves a card to another lane of its session, changes its label, or both. Use this when the person says that an idea is decided, a thing is done, or a card is a risk. The words of a card are never changed. Only sessions in a personal workspace, on this device, once the person allows it in Creative's settings.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("creative.card.change.v1", { session: "…", card: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `session` (needed) | string | The session's id from creative.sessions.find.v1, or its title. |
| `card` (needed) | string | The card's id, from creative.session.read.v1 or creative.outcomes.list.v1. |
| `lane` | string | The title or id of the lane it goes to. |
| `label` | "idea", "question", "risk", "action", "none" | Its new label; none takes the label off. |
| `expected` | object | Filled in by Undo. Leave it out. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `session` | object |  |
| `session.id` | string |  |
| `session.title` | string |  |
| `session.kind` | string |  |
| `card` | object |  |
| `card.id` | string |  |
| `card.text` | string |  |
| `card.lane` | string |  |
| `card.label` | string |  |
| `undo` | object | How to take it back. |

## Take added cards off again

`creative.cards.undo.v1`

Only for Undo: takes back creative.cards.add.v1 and creative.session.start.v1, with the input they answered. What was changed since stays, and then nothing is taken off.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("creative.cards.undo.v1", { session: "…", cards: {} });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `session` (needed) | string |  |
| `cards` (needed) | object |  |
| `started` | string |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `removed` | boolean |  |
