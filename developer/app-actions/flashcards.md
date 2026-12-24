# Flashcards: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Learn words, names and facts with cards that come back when it is time. Share a deck with your workspace, fill it together, and answer it together in a live round. Its id is `dev.mini.flashcards`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [List flashcard decks](#list-flashcard-decks) | Lists the person's flashcard decks: how many cards each has, how many are ready to review now, how many are paused, how many new cards wait for another day, and in words when the next cards come. | Reads |
| [See which flashcards are due](#see-which-flashcards-are-due) | Tells how many flashcards are ready to review now, in each deck and in all, and when the next ones come. | Reads |
| [See how many cards were reviewed](#see-how-many-cards-were-reviewed) | Tells how many answers the person gave in reviews on each of the last 7 days, today first, and in which decks. | Reads |
| [Find flashcards](#find-flashcards) | Finds cards by words on either side, in one deck or in all of them. | Reads |
| [Read flashcards from a note](#read-flashcards-from-a-note) | Finds the cards in a text, one on each line with its two sides split by a dash, a tab or a colon (hola - hello), and gives a deck name made from its title. | Reads |
| [Read a flashcard deck](#read-a-flashcard-deck) | Returns a deck with all its cards and when each comes back. | Reads |
| [List the flashcards to review now](#list-the-flashcards-to-review-now) | Returns the cards that are ready now, with both sides. | Reads |
| [See the last import of flashcards](#see-the-last-import-of-flashcards) | Tells which file was imported last and how many cards it added, or that there is none to take back. | Reads |
| [Add flashcards](#add-flashcards) | Adds 1 to 200 cards to a deck, and makes the deck when there is none with that name. | Changes |
| [Change a flashcard](#change-a-flashcard) | Changes the text of one card, or pauses it: a paused card is kept but not shown in reviews. | Changes |
| [Move flashcards to another deck](#move-flashcards-to-another-deck) | Moves cards to another deck that exists. | Changes |
| [Rename a flashcard deck](#rename-a-flashcard-deck) | Gives a deck another name. | Changes |
| [Bring back a flashcard deck](#bring-back-a-flashcard-deck) | Brings back a deck that was deleted in the last 30 days, with its cards. | Changes |
| [Learn more new flashcards today](#learn-more-new-flashcards-today) | Allows 10 more new cards from a deck today, past the usual number for a day. | Changes |
| [Import flashcards](#import-flashcards) | Adds up to 200 cards from a file to a deck, and makes the deck when there is none with that name. | Changes |
| [Take back an import of flashcards](#take-back-an-import-of-flashcards) | Takes out the cards one import added. | Changes |
| [Delete flashcards](#delete-flashcards) | Deletes cards from a deck, with what was learned about them. | Deletes |
| [Delete a flashcard deck](#delete-a-flashcard-deck) | Deletes a deck and all its cards. | Deletes |

**You can hand things to it** without naming the app, with `mini.intents.send` ([how](../integrating.md#intents-send-to)): `share.text` (Make a flashcard).

**It answers `kept.items`**: what it keeps about a page, a chat or a document ([how](../kept-items.md)).

## List flashcard decks

`flashcards.decks.list.v1`

Lists the person's flashcard decks: how many cards each has, how many are ready to review now, how many are paused, how many new cards wait for another day, and in words when the next cards come. Use this when you need a deck's name or id.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("flashcards.decks.list.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `decks` | list of objects |  |
| `decks[].id` | string |  |
| `decks[].name` | string |  |
| `decks[].cards` | integer | At least 0. |
| `decks[].ready` | integer | At least 0. |
| `decks[].paused` | integer | At least 0. |
| `decks[].newWaiting` | integer | At least 0. |
| `decks[].next` | string or null |  |
| `decks[].team` | object | Set for a deck shared with a workspace: a card added, changed or deleted in it changes for everyone there, by the name in where. Reviews and pauses are only the person's own. |
| `decks[].team.place` | string |  |
| `decks[].team.id` | string |  |
| `decks[].team.where` | string |  |
| `decks[].team.edits` | integer | At least 0. |
| `decks[].team.news` | object | Set when others added or changed cards since the person last looked at the deck in Flashcards. |
| `decks[].team.fresh` | integer | Its cards that the person has not begun. At least 0. |
| `decks[].team.begun` | integer | Its cards that the person began today. At least 0. |
| `decks[].team.by` | integer | The day by which the person wants to have begun them all, in days since 1 January 1970. |
| `latest` | string or null | The id of the deck used last. |
| `ready` | integer | At least 0. |
| `next` | string or null |  |
| `changesAt` | number |  |

## See which flashcards are due

`flashcards.due.v1`

Tells how many flashcards are ready to review now, in each deck and in all, and when the next ones come. Use this when the person asks what there is to review today.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("flashcards.due.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `deck` | string | One deck, by its name or its id. Leave it out for all decks. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `ready` | integer | At least 0. |
| `decks` | list of objects |  |
| `decks[].id` | string |  |
| `decks[].name` | string |  |
| `decks[].ready` | integer | At least 0. |
| `next` | string or null |  |
| `text` | string |  |

## See how many cards were reviewed

`flashcards.answered.v1`

Tells how many answers the person gave in reviews on each of the last 7 days, today first, and in which decks. It never says which cards or how well they went. Use this when the person asks how much they reviewed.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("flashcards.answered.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `days` | list of objects |  |
| `days[].date` | string | The person's own calendar day, as YYYY-MM-DD. |
| `days[].answers` | integer | At least 0. |
| `days[].decks` | list of objects |  |
| `days[].decks[].id` | string |  |
| `days[].decks[].name` | string |  |
| `days[].decks[].answers` | integer | At least 1. |

## Find flashcards

`flashcards.cards.search.v1`

Finds cards by words on either side, in one deck or in all of them. Accents and capitals do not matter. Use this when the person asks about a card, or before you change or delete one.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("flashcards.cards.search.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `query` | string | Words the card must have. Leave it out to list cards. At most 200 characters. |
| `deck` | string | One deck, by its name or its id. Leave it out for all decks. |
| `limit` | integer | Most cards to return (default 20). 1 to 100. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `cards` | list of objects |  |
| `cards[].id` | string |  |
| `cards[].deck` | string |  |
| `cards[].deckName` | string |  |
| `cards[].front` | string |  |
| `cards[].back` | string |  |
| `cards[].paused` | boolean |  |
| `cards[].comesBack` | string |  |
| `total` | integer | At least 0. |

## Read flashcards from a note

`flashcards.cards.read.v1`

Finds the cards in a text, one on each line with its two sides split by a dash, a tab or a colon (hola - hello), and gives a deck name made from its title. Adds nothing: give the cards to flashcards.cards.add.v1.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("flashcards.cards.read.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` (needed) | string | The text of a note or a list. |
| `title` | string | The title of the note. When it is also the first line, that line is no card. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `deck` | string | A name for the deck, never that of a deck shared with others. |
| `cards` | list of objects |  |
| `cards[].front` | string |  |
| `cards[].back` | string |  |
| `count` | integer | At least 0. |
| `left` | integer | Lines that are not in cards: they have no two sides, or are past the 200 that can be added at once. At least 0. |

## Read a flashcard deck

`flashcards.deck.get.v1`

Returns a deck with all its cards and when each comes back. To look for certain cards, use Find flashcards.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("flashcards.deck.get.v1", { deck: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `deck` (needed) | string | The deck, by its name or its id. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `deck` | object |  |
| `deck.id` | string |  |
| `deck.name` | string |  |
| `deck.cards` | integer | At least 0. |
| `deck.ready` | integer | At least 0. |
| `deck.paused` | integer | At least 0. |
| `deck.newWaiting` | integer | At least 0. |
| `deck.next` | string or null |  |
| `deck.team` | object | Set for a deck shared with a workspace: a card added, changed or deleted in it changes for everyone there, by the name in where. Reviews and pauses are only the person's own. |
| `deck.team.place` | string |  |
| `deck.team.id` | string |  |
| `deck.team.where` | string |  |
| `deck.team.edits` | integer | At least 0. |
| `deck.team.news` | object | Set when others added or changed cards since the person last looked at the deck in Flashcards. |
| `deck.team.fresh` | integer | Its cards that the person has not begun. At least 0. |
| `deck.team.begun` | integer | Its cards that the person began today. At least 0. |
| `deck.team.by` | integer | The day by which the person wants to have begun them all, in days since 1 January 1970. |
| `cards` | list of objects |  |
| `cards[].id` | string |  |
| `cards[].front` | string |  |
| `cards[].back` | string |  |
| `cards[].paused` | boolean |  |
| `cards[].plan` | object |  |
| `cards[].plan.k` | "new", "learn", "review" |  |
| `cards[].plan.step` | integer | 0 to 1. |
| `cards[].plan.due` | number |  |
| `cards[].plan.ivl` | number |  |
| `cards[].plan.ease` | number |  |
| `cards[].plan.reps` | integer | At least 0. |
| `cards[].plan.lapses` | integer | At least 0. |
| `cards[].shared` | object |  |
| `cards[].shared.id` | string |  |
| `cards[].shared.as` | string |  |
| `cards[].news` | "added", "changed" | Set when somebody else added or changed it since the person last looked. |

## List the flashcards to review now

`flashcards.review.list.v1`

Returns the cards that are ready now, with both sides. Flashcards uses it to begin a review.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("flashcards.review.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `deck` | string | One deck, by its name or its id. Leave it out for all decks. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `cards` | list of objects |  |
| `cards[].deck` | string |  |
| `cards[].deckName` | string |  |
| `cards[].card` | object |  |
| `cards[].card.id` | string |  |
| `cards[].card.front` | string |  |
| `cards[].card.back` | string |  |
| `cards[].card.paused` | boolean |  |
| `cards[].card.plan` | object |  |
| `cards[].card.shared` | object |  |

## See the last import of flashcards

`flashcards.import.last.v1`

Tells which file was imported last and how many cards it added, or that there is none to take back.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("flashcards.import.last.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `last` | object or null |  |
| `last.id` | string |  |
| `last.name` | string |  |
| `last.at` | integer |  |
| `last.cards` | integer | At least 0. |

## Add flashcards

`flashcards.cards.add.v1`

Adds 1 to 200 cards to a deck, and makes the deck when there is none with that name. Use this when the person wants to learn or remember something, also to turn their notes, a word list or a page into cards: read it first, use only what it says, and put one fact on each card, a short question or term on the front and a short answer on the back. A card the deck already has is left out and returned in skipped. Give cards, or front and back for a single card. In a deck shared with a workspace the cards change for everyone there.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("flashcards.cards.add.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `deck` | string | The deck, by its name or its id. A new name makes a new deck. Without it, the deck changed last is used. At most 60 characters. |
| `cards` | list of objects | The cards to add. At most 200. |
| `cards[].front` | string | The question side: a word, a name, a term. At most 1000 characters. |
| `cards[].back` | string | The answer side. At most 1000 characters. |
| `front` | string | For a single card: its question side. At most 1000 characters. |
| `back` | string | For a single card: its answer side. At most 1000 characters. |
| `bothWays` | boolean | Also make each card the other way round, with its sides swapped. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `deck` | object |  |
| `deck.id` | string |  |
| `deck.name` | string |  |
| `deck.created` | boolean |  |
| `added` | integer | At least 0. |
| `skipped` | list of objects |  |
| `skipped[].front` | string | The question side: a word, a name, a term. At most 1000 characters. |
| `skipped[].back` | string | The answer side. At most 1000 characters. |
| `undo` | object |  |

## Change a flashcard

`flashcards.cards.update.v1`

Changes the text of one card, or pauses it: a paused card is kept but not shown in reviews. Use this when the person wants to correct, pause or resume a card. When the card comes back stays the same. In a deck shared with a workspace the cards change for everyone there.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("flashcards.cards.update.v1", { deck: "…", card: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `deck` (needed) | string | The deck, by its name or its id. |
| `card` (needed) | string | The card's id, from Find flashcards. |
| `front` | string | The new question side. At most 1000 characters. |
| `back` | string | The new answer side. At most 1000 characters. |
| `paused` | boolean | true pauses the card, false shows it again. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `card` | object |  |
| `card.id` | string |  |
| `card.front` | string |  |
| `card.back` | string |  |
| `card.paused` | boolean |  |
| `card.plan` | object |  |
| `card.plan.k` | "new", "learn", "review" |  |
| `card.plan.step` | integer | 0 to 1. |
| `card.plan.due` | number |  |
| `card.plan.ivl` | number |  |
| `card.plan.ease` | number |  |
| `card.plan.reps` | integer | At least 0. |
| `card.plan.lapses` | integer | At least 0. |
| `card.shared` | object |  |
| `card.shared.id` | string |  |
| `card.shared.as` | string |  |

## Move flashcards to another deck

`flashcards.cards.move.v1`

Moves cards to another deck that exists. What the person has learned moves along. Returns the ids the cards have there. In a deck shared with a workspace the cards change for everyone there.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("flashcards.cards.move.v1", { deck: "…", cards: [ "…" ], to: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `deck` (needed) | string | The deck they are in, by its name or its id. |
| `cards` (needed) | list of strings | The ids of the cards. At most 400. |
| `to` (needed) | string | The deck they go to, by its name or its id. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `deck` | object |  |
| `deck.id` | string |  |
| `deck.name` | string |  |
| `cards` | list of strings |  |

## Rename a flashcard deck

`flashcards.deck.rename.v1`

Gives a deck another name. Two decks cannot have the same name. In a deck shared with a workspace the cards change for everyone there.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("flashcards.deck.rename.v1", { deck: "…", name: "Trip" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `deck` (needed) | string | The deck, by its name or its id. |
| `name` (needed) | string | The new name. At most 60 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `deck` | object |  |
| `deck.id` | string |  |
| `deck.name` | string |  |
| `before` | string |  |

## Bring back a flashcard deck

`flashcards.deck.restore.v1`

Brings back a deck that was deleted in the last 30 days, with its cards.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("flashcards.deck.restore.v1", { deck: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `deck` (needed) | string | The id of the deleted deck. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `deck` | object |  |
| `deck.id` | string |  |
| `deck.name` | string |  |

## Learn more new flashcards today

`flashcards.review.more.v1`

Allows 10 more new cards from a deck today, past the usual number for a day. Use this when the person wants to learn more today.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("flashcards.review.more.v1", { deck: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `deck` (needed) | string | The deck, by its name or its id. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `deck` | object |  |
| `deck.id` | string |  |
| `deck.name` | string |  |
| `deck.cards` | integer | At least 0. |
| `deck.ready` | integer | At least 0. |
| `deck.paused` | integer | At least 0. |
| `deck.newWaiting` | integer | At least 0. |
| `deck.next` | string or null |  |
| `deck.team` | object | Set for a deck shared with a workspace: a card added, changed or deleted in it changes for everyone there, by the name in where. Reviews and pauses are only the person's own. |
| `deck.team.place` | string |  |
| `deck.team.id` | string |  |
| `deck.team.where` | string |  |
| `deck.team.edits` | integer | At least 0. |
| `deck.team.news` | object | Set when others added or changed cards since the person last looked at the deck in Flashcards. |
| `deck.team.fresh` | integer | Its cards that the person has not begun. At least 0. |
| `deck.team.begun` | integer | Its cards that the person began today. At least 0. |
| `deck.team.by` | integer | The day by which the person wants to have begun them all, in days since 1 January 1970. |

## Import flashcards

`flashcards.import.v1`

Adds up to 200 cards from a file to a deck, and makes the deck when there is none with that name. A card whose front the deck already has is not added again. A deck shared with a team is refused, since its cards go to everyone there. Flashcards uses it for its Import window, part by part, so that the whole import can be taken back at once. To add cards you wrote yourself, use Add flashcards.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("flashcards.import.v1", { deck: "…", cards: [ { front: "…", back: "…" } ] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `import` | string | The import this part belongs to, from the answer to the first part. Leave it out for the first part. |
| `name` | string | The file's name, to show the person. At most 200 characters. |
| `deck` (needed) | string | The deck, by its name or its id. A new name makes a new deck. At most 200 characters. |
| `cards` (needed) | list of objects | At most 200. |
| `cards[].front` | string | At most 1000 characters. |
| `cards[].back` | string | At most 1000 characters. |
| `cards[].paused` | boolean |  |
| `cards[].plan` | object | How far the card is learned, from a file Flashcards made. Only the person can bring this. |
| `cards[].plan.k` | "new", "learn", "review" |  |
| `cards[].plan.step` | integer | 0 to 1. |
| `cards[].plan.due` | number |  |
| `cards[].plan.ivl` | number |  |
| `cards[].plan.ease` | number |  |
| `cards[].plan.reps` | integer | At least 0. |
| `cards[].plan.lapses` | integer | At least 0. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `import` | string |  |
| `deck` | object |  |
| `deck.id` | string |  |
| `deck.name` | string |  |
| `deck.created` | boolean |  |
| `added` | integer | At least 0. |
| `alreadyHere` | integer | At least 0. |
| `undo` | object |  |

## Take back an import of flashcards

`flashcards.import.undo.v1`

Takes out the cards one import added. Cards the person changed, practised or moved since then stay, and so do cards in a deck they shared since.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("flashcards.import.undo.v1", { import: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `import` (needed) | string | The import's id, from Import flashcards or See the last import. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `removed` | integer | At least 0. |
| `message` | string |  |

## Delete flashcards

`flashcards.cards.delete.v1`

Deletes cards from a deck, with what was learned about them. Use this only when the person asks for it. To stop showing a card without losing it, pause it instead. In a deck shared with a workspace the cards change for everyone there.

**Deletes or overwrites something. The person is not asked when your app calls it, unless they made a rule; an agent asks first. Ask on your own screen before you call it.**

```js
const out = await ctx.invoke("flashcards.cards.delete.v1", { deck: "…", cards: [ "…" ] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `deck` (needed) | string | The deck, by its name or its id. |
| `cards` (needed) | list of strings | The ids of the cards. At most 400. |
| `emptyDeckToo` | boolean | Also delete the deck when no card is left in it. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `removed` | list of objects |  |
| `removed[].id` | string |  |
| `removed[].front` | string |  |
| `removed[].back` | string |  |
| `removed[].paused` | boolean |  |
| `removed[].plan` | object |  |
| `removed[].plan.k` | "new", "learn", "review" |  |
| `removed[].plan.step` | integer | 0 to 1. |
| `removed[].plan.due` | number |  |
| `removed[].plan.ivl` | number |  |
| `removed[].plan.ease` | number |  |
| `removed[].plan.reps` | integer | At least 0. |
| `removed[].plan.lapses` | integer | At least 0. |
| `removed[].shared` | object |  |
| `removed[].shared.id` | string |  |
| `removed[].shared.as` | string |  |
| `deckRemoved` | boolean |  |

## Delete a flashcard deck

`flashcards.deck.delete.v1`

Deletes a deck and all its cards. Use this only when the person asks for it. The deck can be brought back for 30 days. A deck shared with a workspace is only deleted for this person.

**Deletes or overwrites something. The person is not asked when your app calls it, unless they made a rule; an agent asks first. Ask on your own screen before you call it.**

```js
const out = await ctx.invoke("flashcards.deck.delete.v1", { deck: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `deck` (needed) | string | The deck, by its name or its id. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `deck` | object |  |
| `deck.id` | string |  |
| `deck.name` | string |  |
| `cards` | integer | At least 0. |
| `undo` | object |  |
