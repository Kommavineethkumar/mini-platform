# Belongings: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Remembers what you own: where it is, its serial number and warranty, and who borrowed it. In a team, also what you share, who has it and who booked it. Its id is `dev.mini.belongings`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [Search belongings](#search-belongings) | Finds the person's own things: what they own, where it is kept, serial numbers, warranties, what it cost and who borrowed it. | Reads |
| [Look up a belonging](#look-up-a-belonging) | Tells everything written down about one thing: place, maker and model, serial number, when and where it was bought, price, warranty, and who has it now or had it before. | Reads |
| [See what is coming up](#see-what-is-coming-up) | Lists the things to return within 14 days, the warranties that end within 60 days and the loans that are due back. | Reads |
| [List belongings for insurance](#list-belongings-for-insurance) | Adds up what the person's things cost, by place, with a plain list (name, serial number, day bought, price) and the same as a CSV file. | Reads |
| [List all belongings](#list-all-belongings) | Everything the Belongings view shows at once: all things, how many are lent or under warranty, and the places. | Reads |
| [List deleted belongings](#list-deleted-belongings) | Lists the things and photos deleted in the last 30 days, which can still be brought back. | Reads |
| [See the last import of belongings](#see-the-last-import-of-belongings) | Tells which file was imported last and how many things it added, or that there is none to take back. | Reads |
| [Name belongings for a link](#name-belongings-for-a-link) | For links between items of different apps: what the things with these keys are called and where they are kept, or which things a few words find: the person's own, and what the team in front shares. | Reads |
| [See what the team shares](#see-what-the-team-shares) | Lists the things the team in front shares, like a projector, a camera or test phones: who has each one and until when, whether one does not work, where it is kept, who looks after it, who booked it for which days and who asked for it. | Reads |
| [Add a belonging](#add-a-belonging) | Writes down something the person owns. | Changes |
| [Change a belonging](#change-a-belonging) | Changes what is written down about one thing, like where it is kept or its serial number. | Changes |
| [Lend a belonging](#lend-a-belonging) | Writes down who borrowed something, since when and, if known, when it should be back. | Changes |
| [Mark a lent thing as back](#mark-a-lent-thing-as-back) | Writes down that something lent out is back, and keeps the loan in its history. | Changes |
| [Mark a belonging as sold or gone](#mark-a-belonging-as-sold-or-gone) | Marks something as sold, given away, lost or thrown out. | Changes |
| [Add a photo of a belonging](#add-a-photo-of-a-belonging) | Keeps a photo of a thing, its receipt or its label, up to 4. | Changes |
| [Show a photo in the list](#show-a-photo-in-the-list) | Makes one of a thing's photos the one that shows beside its name in the list. | Changes |
| [Remove a photo](#remove-a-photo) | Takes a photo off a thing. | Changes |
| [Bring back a deleted belonging](#bring-back-a-deleted-belonging) | Brings back a deleted thing with its photos and history, or a photo that was removed. | Changes |
| [Import a list of belongings](#import-a-list-of-belongings) | Adds up to 100 things from a file. | Changes |
| [Import a photo of a belonging](#import-a-photo-of-a-belonging) | Adds a photo from a file to a thing the same import added. | Changes |
| [Take back an import of belongings](#take-back-an-import-of-belongings) | Removes the things one import added, with the photos that came along. | Changes |
| [Choose the currency](#choose-the-currency) | Sets the currency the prices are in. | Changes |
| [Turn the morning reminder for belongings on or off](#turn-the-morning-reminder-for-belongings-on-or-off) | Turns Belongings' own morning reminder on or off, and sets its time. | Changes |
| [Delete a belonging](#delete-a-belonging) | Deletes a thing with its photos and its history. | Deletes |
| [Delete for good](#delete-for-good) | Deletes for good everything in the list of deleted things and photos. | Deletes |

**It answers `kept.items`**: what it keeps about a page, a chat or a document ([how](../kept-items.md)).

**It answers `dates.items`**: its dates, which Schedule shows ([how](../dates-items.md)).

## Search belongings

`belongings.search.v1`

Finds the person's own things: what they own, where it is kept, serial numbers, warranties, what it cost and who borrowed it. Use this when they ask where something is, what they have in a room, what is under warranty or what is lent out. Leave everything out to list all of it.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("belongings.search.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `query` | string | Words from the name, maker, model, serial number, place, notes or who has it. |
| `place` | string | Only this place, like Garage. |
| `filter` | "warranty", "lent", "returnable", "gone" | “warranty” for what is under warranty now, “lent” for what is lent out, “returnable” for what can still be returned, “gone” for what was sold or is gone. |
| `limit` | integer | How many to give (50 when left out) 1 to 200. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `summary` | string | Like “23 things, 2 lent out”. |
| `currency` | string | The currency of the prices, like EUR. |
| `things` | list of objects |  |
| `things[].id` | string |  |
| `things[].name` | string |  |
| `things[].line` | string | The most useful thing to know now, like “Warranty until Mar 2028 · Kitchen”. |
| `things[].place` | string |  |
| `things[].maker` | string |  |
| `things[].model` | string |  |
| `things[].serial` | string | Serial number. |
| `things[].notes` | string |  |
| `things[].bought` | string | The day it was bought, YYYY-MM-DD. |
| `things[].from` | string | The shop it came from. |
| `things[].price` | number | In the app's currency. |
| `things[].returnUntil` | string | The last day it can be returned, YYYY-MM-DD. |
| `things[].returnDays` | integer | Set when that day is counted from the day it was bought. |
| `things[].warrantyUntil` | string | The last day of the warranty, YYYY-MM-DD. |
| `things[].warrantyMonths` | integer | Set when that day is counted from the day it was bought. |
| `things[].canReturn` | boolean |  |
| `things[].underWarranty` | boolean |  |
| `things[].lent` | object |  |
| `things[].lent.to` | string | Who has it. |
| `things[].lent.since` | string | The day it was lent, YYYY-MM-DD. |
| `things[].lent.back` | string | The day it should be back, YYYY-MM-DD. |
| `things[].gone` | string | The day it was marked sold or gone, YYYY-MM-DD. |
| `things[].photos` | integer | How many photos it has. They stay in the app, apart from a small one the person chose to show the team. |
| `count` | integer | How many fit in all. |
| `places` | list of strings |  |

## Look up a belonging

`belongings.get.v1`

Tells everything written down about one thing: place, maker and model, serial number, when and where it was bought, price, warranty, and who has it now or had it before. Use this when the person asks “is the washing machine still under warranty?”, “what is its serial number?” or “who has my drill?”.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("belongings.get.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The thing's id, when you have it from another answer. |
| `name` | string | Its name, or enough words of its name, maker and model to fit only one, like “bosch washing”. At most 200 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `thing` | object |  |
| `thing.id` | string |  |
| `thing.name` | string |  |
| `thing.line` | string | The most useful thing to know now, like “Warranty until Mar 2028 · Kitchen”. |
| `thing.place` | string |  |
| `thing.maker` | string |  |
| `thing.model` | string |  |
| `thing.serial` | string | Serial number. |
| `thing.notes` | string |  |
| `thing.bought` | string | The day it was bought, YYYY-MM-DD. |
| `thing.from` | string | The shop it came from. |
| `thing.price` | number | In the app's currency. |
| `thing.returnUntil` | string | The last day it can be returned, YYYY-MM-DD. |
| `thing.returnDays` | integer | Set when that day is counted from the day it was bought. |
| `thing.warrantyUntil` | string | The last day of the warranty, YYYY-MM-DD. |
| `thing.warrantyMonths` | integer | Set when that day is counted from the day it was bought. |
| `thing.canReturn` | boolean |  |
| `thing.underWarranty` | boolean |  |
| `thing.lent` | object |  |
| `thing.lent.to` | string | Who has it. |
| `thing.lent.since` | string | The day it was lent, YYYY-MM-DD. |
| `thing.lent.back` | string | The day it should be back, YYYY-MM-DD. |
| `thing.gone` | string | The day it was marked sold or gone, YYYY-MM-DD. |
| `thing.photos` | integer | How many photos it has. They stay in the app, apart from a small one the person chose to show the team. |
| `answer` | string | Everything in a few sentences. |
| `currency` | string |  |
| `pastLoans` | list of objects | Newest first. |
| `pastLoans[].to` | string | Who has it. |
| `pastLoans[].since` | string | The day it was lent, YYYY-MM-DD. |
| `pastLoans[].back` | string | The day it should be back, YYYY-MM-DD. |
| `pastLoans[].returned` | string | YYYY-MM-DD. |

## See what is coming up

`belongings.coming.v1`

Lists the things to return within 14 days, the warranties that end within 60 days and the loans that are due back. Use this when the person asks what they should return or claim before it is too late.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("belongings.coming.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `today` | string |  |
| `coming` | list of objects | Soonest first. |
| `coming[].id` | string |  |
| `coming[].name` | string |  |
| `coming[].kind` | "return", "warranty", "back" |  |
| `coming[].date` | string | YYYY-MM-DD. |
| `coming[].text` | string | In words, like “Return by 30 Dec”. |
| `coming[].place` | string |  |

## List belongings for insurance

`belongings.insurance.v1`

Adds up what the person's things cost, by place, with a plain list (name, serial number, day bought, price) and the same as a CSV file. Use this when they need a list or a total for an insurer. Things sold or gone are left out.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("belongings.insurance.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `currency` | string |  |
| `total` | number |  |
| `count` | integer | How many things. |
| `unpriced` | integer | How many have no price, so the total leaves them out. |
| `places` | list of objects |  |
| `places[].place` | string |  |
| `places[].total` | number |  |
| `places[].rows` | list of objects |  |
| `places[].rows[].name` | string |  |
| `places[].rows[].made` | string | Maker and model. |
| `places[].rows[].serial` | string |  |
| `places[].rows[].bought` | string | YYYY-MM-DD. |
| `places[].rows[].from` | string |  |
| `places[].rows[].price` | number |  |
| `text` | string | The whole list as plain text. |
| `csv` | string | The whole list as a CSV file. |

## List all belongings

`belongings.list.v1`

Everything the Belongings view shows at once: all things, how many are lent or under warranty, and the places. To answer a question use “Search belongings”.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("belongings.list.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `today` | string |  |
| `summary` | string |  |
| `currency` | string |  |
| `decided` | boolean | Whether the currency was chosen, not guessed. |
| `counts` | object |  |
| `counts.have` | integer |  |
| `counts.warranty` | integer |  |
| `counts.lent` | integer |  |
| `counts.returnable` | integer |  |
| `counts.gone` | integer |  |
| `things` | list of objects |  |
| `things[].id` | string |  |
| `things[].name` | string |  |
| `things[].line` | string | The most useful thing to know now, like “Warranty until Mar 2028 · Kitchen”. |
| `things[].place` | string |  |
| `things[].maker` | string |  |
| `things[].model` | string |  |
| `things[].serial` | string | Serial number. |
| `things[].notes` | string |  |
| `things[].bought` | string | The day it was bought, YYYY-MM-DD. |
| `things[].from` | string | The shop it came from. |
| `things[].price` | number | In the app's currency. |
| `things[].returnUntil` | string | The last day it can be returned, YYYY-MM-DD. |
| `things[].returnDays` | integer | Set when that day is counted from the day it was bought. |
| `things[].warrantyUntil` | string | The last day of the warranty, YYYY-MM-DD. |
| `things[].warrantyMonths` | integer | Set when that day is counted from the day it was bought. |
| `things[].canReturn` | boolean |  |
| `things[].underWarranty` | boolean |  |
| `things[].lent` | object |  |
| `things[].lent.to` | string | Who has it. |
| `things[].lent.since` | string | The day it was lent, YYYY-MM-DD. |
| `things[].lent.back` | string | The day it should be back, YYYY-MM-DD. |
| `things[].gone` | string | The day it was marked sold or gone, YYYY-MM-DD. |
| `things[].photos` | integer | How many photos it has. They stay in the app, apart from a small one the person chose to show the team. |
| `places` | list of strings |  |
| `deleted` | integer | How many deleted things and photos can still be brought back. |

## List deleted belongings

`belongings.deleted.v1`

Lists the things and photos deleted in the last 30 days, which can still be brought back.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("belongings.deleted.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `deleted` | list of objects |  |
| `deleted[].id` | string |  |
| `deleted[].kind` | "thing", "photo" |  |
| `deleted[].name` | string | The thing's name. |
| `deleted[].when` | string | Like “Deleted 3 Nov”. |

## See the last import of belongings

`belongings.import.last.v1`

Tells which file was imported last and how many things it added, or that there is none to take back.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("belongings.import.last.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `last` | object or null |  |
| `last.id` | string |  |
| `last.name` | string |  |
| `last.at` | integer |  |
| `last.things` | integer | At least 0. |

## Name belongings for a link

`belongings.linked.items.v1`

For links between items of different apps: what the things with these keys are called and where they are kept, or which things a few words find: the person's own, and what the team in front shares. Never a price, a serial number or who has a thing. Only Mini's own linking asks this. To find out more, use belongings.get.v1, or belongings.shared.v1 for the team's.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("belongings.linked.items.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `keys` | list of strings | The items to name, by their keys. One that is gone, or that the caller may not see, is left out of the answer. At most 100. |
| `query` | string | In place of keys: words of the item's name. At most 200 characters. |
| `limit` | integer | With query: the most to answer. 8 when left out. 1 to 20. |
| `unattended` | boolean | Filled in by the Agent for a run that nobody is in. Leave it out. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `items` | list of objects |  |
| `items[].key` | string |  |
| `items[].title` | string |  |
| `items[].kind` | string |  |
| `items[].detail` | string |  |

## See what the team shares

`belongings.shared.v1`

Lists the things the team in front shares, like a projector, a camera or test phones: who has each one and until when, whether one does not work, where it is kept, who looks after it, who booked it for which days and who asked for it. Use this when the person asks who has something at work, whether it is free or broken, or what they borrowed. It is read from the copy on this computer, so give the day in “readOn” when it is not today. It changes nothing: taking, booking, handing over and saying that one is broken are done in Belongings.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("belongings.shared.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `query` | string | Words from the name, place, note, who has it or who looks after it. Leave out for everything. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `summary` | string | The answer in a sentence. |
| `place` | string | The workspace or project that shares them. |
| `readOn` | string | The day the list was last read on this computer, YYYY-MM-DD. |
| `things` | list of objects |  |
| `things[].key` | string |  |
| `things[].name` | string |  |
| `things[].now` | string | Like “Priya has it since 18 Dec, back by 5 Jan”. |
| `things[].hasIt` | string | Who has it, “You” for the person. |
| `things[].since` | string | YYYY-MM-DD. |
| `things[].backBy` | string | The day they said it is back, YYYY-MM-DD. |
| `things[].wrong` | string | Only when it does not work: who said so, when, and what is wrong. |
| `things[].lastSeen` | string | The last day somebody said where it is, and who. |
| `things[].notFound` | string | Only when somebody looked for it and did not find it: who, and when. |
| `things[].keptIn` | string |  |
| `things[].goesWith` | list of strings | The names of the shared things that go together with it, like a tripod with the camera. |
| `things[].about` | string |  |
| `things[].lookedAfterBy` | string | “You” for the person. |
| `things[].askedBack` | object | Only when whoever looks after it asks whoever has it to bring it back. |
| `things[].askedBack.askedBy` | string | “You” for the person. |
| `things[].askedBack.by` | string | The last day it is wanted, YYYY-MM-DD. |
| `things[].needsSomeoneToLookAfterIt` | boolean | Only when whoever looks after it wants somebody else to: any teammate who may change the list can take that over. |
| `things[].regularCare` | object | What it needs every so often. |
| `things[].regularCare.what` | string |  |
| `things[].regularCare.every` | string | Like “every 3 months”. |
| `things[].regularCare.lastDone` | string | YYYY-MM-DD. |
| `things[].regularCare.lastDoneBy` | string | “You” for the person; left out when nobody said who did it. |
| `things[].regularCare.dueOn` | string | The day it is due next, or was due, YYYY-MM-DD. |
| `things[].askFirst` | boolean | Whoever looks after it hands it out. |
| `things[].booked` | list of objects |  |
| `things[].booked[].by` | string |  |
| `things[].booked[].from` | string | YYYY-MM-DD. |
| `things[].booked[].to` | string | The last day, YYYY-MM-DD. |
| `things[].askedForBy` | list of strings |  |
| `count` | integer | How many fit, also when fewer are given. |
| `untrusted` | object |  |
| `untrusted.source` | string |  |
| `untrusted.notice` | string |  |

## Add a belonging

`belongings.add.v1`

Writes down something the person owns. Only a name is needed. Use this when they bought something, or want to remember where a thing is, its serial number or its warranty. Photos are added by the person in the app.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("belongings.add.v1", { name: "Trip" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `name` (needed) | string | What it is, like “Washing machine”. At most 200 characters. |
| `place` | string | Where it is kept, like Kitchen or Garage. At most 200 characters. |
| `maker` | string | Like Bosch. At most 200 characters. |
| `model` | string | Like WAN28281GB. At most 200 characters. |
| `serial` | string | Serial number. At most 200 characters. |
| `bought` | string | The day it was bought: YYYY-MM-DD, “today” or “yesterday”. |
| `from` | string | The shop it came from. At most 200 characters. |
| `price` | number | What it cost, in the app's currency, without a sign. At least 0. |
| `returnDays` | integer | How many days after buying it can be returned. Needs “bought”. 0 to 1000. |
| `returnUntil` | string | Or the last day itself, YYYY-MM-DD. |
| `warrantyMonths` | integer | How long the warranty is, in months from the day it was bought: 24 for 2 years. Needs “bought”. 0 to 600. |
| `warrantyUntil` | string | Or the last day itself, YYYY-MM-DD. |
| `notes` | string | Anything else worth knowing. At most 4000 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `thing` | object |  |
| `thing.id` | string |  |
| `thing.name` | string |  |
| `thing.line` | string | The most useful thing to know now, like “Warranty until Mar 2028 · Kitchen”. |
| `thing.place` | string |  |
| `thing.maker` | string |  |
| `thing.model` | string |  |
| `thing.serial` | string | Serial number. |
| `thing.notes` | string |  |
| `thing.bought` | string | The day it was bought, YYYY-MM-DD. |
| `thing.from` | string | The shop it came from. |
| `thing.price` | number | In the app's currency. |
| `thing.returnUntil` | string | The last day it can be returned, YYYY-MM-DD. |
| `thing.returnDays` | integer | Set when that day is counted from the day it was bought. |
| `thing.warrantyUntil` | string | The last day of the warranty, YYYY-MM-DD. |
| `thing.warrantyMonths` | integer | Set when that day is counted from the day it was bought. |
| `thing.canReturn` | boolean |  |
| `thing.underWarranty` | boolean |  |
| `thing.lent` | object |  |
| `thing.lent.to` | string | Who has it. |
| `thing.lent.since` | string | The day it was lent, YYYY-MM-DD. |
| `thing.lent.back` | string | The day it should be back, YYYY-MM-DD. |
| `thing.gone` | string | The day it was marked sold or gone, YYYY-MM-DD. |
| `thing.photos` | integer | How many photos it has. They stay in the app, apart from a small one the person chose to show the team. |
| `undo` | object | How to take this change back: one of Belongings' own actions and its input, with what it does in words. |

## Change a belonging

`belongings.update.v1`

Changes what is written down about one thing, like where it is kept or its serial number. What you leave out stays as it is; an empty text or 0 takes a detail away.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("belongings.update.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The thing's id, when you have it from another answer. |
| `name` | string | What it is, like “Washing machine”. At most 200 characters. |
| `place` | string | Where it is kept, like Kitchen or Garage. At most 200 characters. |
| `maker` | string | Like Bosch. At most 200 characters. |
| `model` | string | Like WAN28281GB. At most 200 characters. |
| `serial` | string | Serial number. At most 200 characters. |
| `bought` | string | The day it was bought: YYYY-MM-DD, “today” or “yesterday”. |
| `from` | string | The shop it came from. At most 200 characters. |
| `price` | number | What it cost, in the app's currency, without a sign. At least 0. |
| `returnDays` | integer | How many days after buying it can be returned. Needs “bought”. 0 to 1000. |
| `returnUntil` | string | Or the last day itself, YYYY-MM-DD. |
| `warrantyMonths` | integer | How long the warranty is, in months from the day it was bought: 24 for 2 years. Needs “bought”. 0 to 600. |
| `warrantyUntil` | string | Or the last day itself, YYYY-MM-DD. |
| `notes` | string | Anything else worth knowing. At most 4000 characters. |
| `expected` | object | For Undo only: what the change left. If it was changed again since, nothing happens. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `thing` | object |  |
| `thing.id` | string |  |
| `thing.name` | string |  |
| `thing.line` | string | The most useful thing to know now, like “Warranty until Mar 2028 · Kitchen”. |
| `thing.place` | string |  |
| `thing.maker` | string |  |
| `thing.model` | string |  |
| `thing.serial` | string | Serial number. |
| `thing.notes` | string |  |
| `thing.bought` | string | The day it was bought, YYYY-MM-DD. |
| `thing.from` | string | The shop it came from. |
| `thing.price` | number | In the app's currency. |
| `thing.returnUntil` | string | The last day it can be returned, YYYY-MM-DD. |
| `thing.returnDays` | integer | Set when that day is counted from the day it was bought. |
| `thing.warrantyUntil` | string | The last day of the warranty, YYYY-MM-DD. |
| `thing.warrantyMonths` | integer | Set when that day is counted from the day it was bought. |
| `thing.canReturn` | boolean |  |
| `thing.underWarranty` | boolean |  |
| `thing.lent` | object |  |
| `thing.lent.to` | string | Who has it. |
| `thing.lent.since` | string | The day it was lent, YYYY-MM-DD. |
| `thing.lent.back` | string | The day it should be back, YYYY-MM-DD. |
| `thing.gone` | string | The day it was marked sold or gone, YYYY-MM-DD. |
| `thing.photos` | integer | How many photos it has. They stay in the app, apart from a small one the person chose to show the team. |
| `undo` | object | How to take this change back: one of Belongings' own actions and its input, with what it does in words. |

## Lend a belonging

`belongings.lend.v1`

Writes down who borrowed something, since when and, if known, when it should be back. Use this when the person says they lent something. Give “change” to correct a loan that is already written down.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("belongings.lend.v1", { to: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The thing's id, when you have it from another answer. |
| `name` | string | Its name, or enough words of its name, maker and model to fit only one, like “bosch washing”. At most 200 characters. |
| `to` (needed) | string | Who has it. At most 200 characters. |
| `since` | string | The day it was lent: YYYY-MM-DD, “today” (the default) or “yesterday”. |
| `back` | string | The day it should be back, YYYY-MM-DD. |
| `change` | boolean | Correct the loan it has now. |
| `expected` | object | For Undo only: what the change left. If it was changed again since, nothing happens. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `thing` | object |  |
| `thing.id` | string |  |
| `thing.name` | string |  |
| `thing.line` | string | The most useful thing to know now, like “Warranty until Mar 2028 · Kitchen”. |
| `thing.place` | string |  |
| `thing.maker` | string |  |
| `thing.model` | string |  |
| `thing.serial` | string | Serial number. |
| `thing.notes` | string |  |
| `thing.bought` | string | The day it was bought, YYYY-MM-DD. |
| `thing.from` | string | The shop it came from. |
| `thing.price` | number | In the app's currency. |
| `thing.returnUntil` | string | The last day it can be returned, YYYY-MM-DD. |
| `thing.returnDays` | integer | Set when that day is counted from the day it was bought. |
| `thing.warrantyUntil` | string | The last day of the warranty, YYYY-MM-DD. |
| `thing.warrantyMonths` | integer | Set when that day is counted from the day it was bought. |
| `thing.canReturn` | boolean |  |
| `thing.underWarranty` | boolean |  |
| `thing.lent` | object |  |
| `thing.lent.to` | string | Who has it. |
| `thing.lent.since` | string | The day it was lent, YYYY-MM-DD. |
| `thing.lent.back` | string | The day it should be back, YYYY-MM-DD. |
| `thing.gone` | string | The day it was marked sold or gone, YYYY-MM-DD. |
| `thing.photos` | integer | How many photos it has. They stay in the app, apart from a small one the person chose to show the team. |
| `undo` | object | How to take this change back: one of Belongings' own actions and its input, with what it does in words. |

## Mark a lent thing as back

`belongings.returned.v1`

Writes down that something lent out is back, and keeps the loan in its history. Use this when the person says they got it back.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("belongings.returned.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The thing's id, when you have it from another answer. |
| `name` | string | Its name, or enough words of its name, maker and model to fit only one, like “bosch washing”. At most 200 characters. |
| `on` | string | The day it came back: YYYY-MM-DD, “today” (the default) or “yesterday”. |
| `mistake` | boolean | It was never lent: takes the loan away without keeping it. |
| `loan` | object | For Undo only: the loan that was shown. If it was lent out again since, nothing happens. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `thing` | object |  |
| `thing.id` | string |  |
| `thing.name` | string |  |
| `thing.line` | string | The most useful thing to know now, like “Warranty until Mar 2028 · Kitchen”. |
| `thing.place` | string |  |
| `thing.maker` | string |  |
| `thing.model` | string |  |
| `thing.serial` | string | Serial number. |
| `thing.notes` | string |  |
| `thing.bought` | string | The day it was bought, YYYY-MM-DD. |
| `thing.from` | string | The shop it came from. |
| `thing.price` | number | In the app's currency. |
| `thing.returnUntil` | string | The last day it can be returned, YYYY-MM-DD. |
| `thing.returnDays` | integer | Set when that day is counted from the day it was bought. |
| `thing.warrantyUntil` | string | The last day of the warranty, YYYY-MM-DD. |
| `thing.warrantyMonths` | integer | Set when that day is counted from the day it was bought. |
| `thing.canReturn` | boolean |  |
| `thing.underWarranty` | boolean |  |
| `thing.lent` | object |  |
| `thing.lent.to` | string | Who has it. |
| `thing.lent.since` | string | The day it was lent, YYYY-MM-DD. |
| `thing.lent.back` | string | The day it should be back, YYYY-MM-DD. |
| `thing.gone` | string | The day it was marked sold or gone, YYYY-MM-DD. |
| `thing.photos` | integer | How many photos it has. They stay in the app, apart from a small one the person chose to show the team. |
| `undo` | object | How to take this change back: one of Belongings' own actions and its input, with what it does in words. |

## Mark a belonging as sold or gone

`belongings.gone.v1`

Marks something as sold, given away, lost or thrown out. Its record is kept, folded away and out of the totals. With “gone” false the person has it again.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("belongings.gone.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The thing's id, when you have it from another answer. |
| `name` | string | Its name, or enough words of its name, maker and model to fit only one, like “bosch washing”. At most 200 characters. |
| `gone` | boolean | false: the person has it again. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `thing` | object |  |
| `thing.id` | string |  |
| `thing.name` | string |  |
| `thing.line` | string | The most useful thing to know now, like “Warranty until Mar 2028 · Kitchen”. |
| `thing.place` | string |  |
| `thing.maker` | string |  |
| `thing.model` | string |  |
| `thing.serial` | string | Serial number. |
| `thing.notes` | string |  |
| `thing.bought` | string | The day it was bought, YYYY-MM-DD. |
| `thing.from` | string | The shop it came from. |
| `thing.price` | number | In the app's currency. |
| `thing.returnUntil` | string | The last day it can be returned, YYYY-MM-DD. |
| `thing.returnDays` | integer | Set when that day is counted from the day it was bought. |
| `thing.warrantyUntil` | string | The last day of the warranty, YYYY-MM-DD. |
| `thing.warrantyMonths` | integer | Set when that day is counted from the day it was bought. |
| `thing.canReturn` | boolean |  |
| `thing.underWarranty` | boolean |  |
| `thing.lent` | object |  |
| `thing.lent.to` | string | Who has it. |
| `thing.lent.since` | string | The day it was lent, YYYY-MM-DD. |
| `thing.lent.back` | string | The day it should be back, YYYY-MM-DD. |
| `thing.gone` | string | The day it was marked sold or gone, YYYY-MM-DD. |
| `thing.photos` | integer | How many photos it has. They stay in the app, apart from a small one the person chose to show the team. |
| `undo` | object | How to take this change back: one of Belongings' own actions and its input, with what it does in words. |

## Add a photo of a belonging

`belongings.photo.add.v1`

Keeps a photo of a thing, its receipt or its label, up to 4. The app's own view uses this after it has made the picture small.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("belongings.photo.add.v1", { id: "<its id>", photo: "…", thumb: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The thing's id, when you have it from another answer. |
| `photo` (needed) | string | A JPEG picture as a data address, under 350 KB. At most 500000 characters. |
| `thumb` (needed) | string | The same as a small square, under 8 KB. At most 8192 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `thing` | object |  |
| `thing.id` | string |  |
| `thing.name` | string |  |
| `thing.line` | string | The most useful thing to know now, like “Warranty until Mar 2028 · Kitchen”. |
| `thing.place` | string |  |
| `thing.maker` | string |  |
| `thing.model` | string |  |
| `thing.serial` | string | Serial number. |
| `thing.notes` | string |  |
| `thing.bought` | string | The day it was bought, YYYY-MM-DD. |
| `thing.from` | string | The shop it came from. |
| `thing.price` | number | In the app's currency. |
| `thing.returnUntil` | string | The last day it can be returned, YYYY-MM-DD. |
| `thing.returnDays` | integer | Set when that day is counted from the day it was bought. |
| `thing.warrantyUntil` | string | The last day of the warranty, YYYY-MM-DD. |
| `thing.warrantyMonths` | integer | Set when that day is counted from the day it was bought. |
| `thing.canReturn` | boolean |  |
| `thing.underWarranty` | boolean |  |
| `thing.lent` | object |  |
| `thing.lent.to` | string | Who has it. |
| `thing.lent.since` | string | The day it was lent, YYYY-MM-DD. |
| `thing.lent.back` | string | The day it should be back, YYYY-MM-DD. |
| `thing.gone` | string | The day it was marked sold or gone, YYYY-MM-DD. |
| `thing.photos` | integer | How many photos it has. They stay in the app, apart from a small one the person chose to show the team. |
| `photo` | string | The photo's id. |
| `undo` | object | How to take this change back: one of Belongings' own actions and its input, with what it does in words. |

## Show a photo in the list

`belongings.photo.first.v1`

Makes one of a thing's photos the one that shows beside its name in the list.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("belongings.photo.first.v1", { id: "<its id>", photo: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The thing's id, when you have it from another answer. |
| `photo` (needed) | string | The photo's id, from the answer when it was added. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `thing` | object |  |
| `thing.id` | string |  |
| `thing.name` | string |  |
| `thing.line` | string | The most useful thing to know now, like “Warranty until Mar 2028 · Kitchen”. |
| `thing.place` | string |  |
| `thing.maker` | string |  |
| `thing.model` | string |  |
| `thing.serial` | string | Serial number. |
| `thing.notes` | string |  |
| `thing.bought` | string | The day it was bought, YYYY-MM-DD. |
| `thing.from` | string | The shop it came from. |
| `thing.price` | number | In the app's currency. |
| `thing.returnUntil` | string | The last day it can be returned, YYYY-MM-DD. |
| `thing.returnDays` | integer | Set when that day is counted from the day it was bought. |
| `thing.warrantyUntil` | string | The last day of the warranty, YYYY-MM-DD. |
| `thing.warrantyMonths` | integer | Set when that day is counted from the day it was bought. |
| `thing.canReturn` | boolean |  |
| `thing.underWarranty` | boolean |  |
| `thing.lent` | object |  |
| `thing.lent.to` | string | Who has it. |
| `thing.lent.since` | string | The day it was lent, YYYY-MM-DD. |
| `thing.lent.back` | string | The day it should be back, YYYY-MM-DD. |
| `thing.gone` | string | The day it was marked sold or gone, YYYY-MM-DD. |
| `thing.photos` | integer | How many photos it has. They stay in the app, apart from a small one the person chose to show the team. |
| `undo` | object | How to take this change back: one of Belongings' own actions and its input, with what it does in words. |

## Remove a photo

`belongings.photo.remove.v1`

Takes a photo off a thing. It can be brought back for 30 days.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("belongings.photo.remove.v1", { id: "<its id>", photo: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The thing's id, when you have it from another answer. |
| `photo` (needed) | string | The photo's id, from the answer when it was added. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `thing` | object |  |
| `thing.id` | string |  |
| `thing.name` | string |  |
| `thing.line` | string | The most useful thing to know now, like “Warranty until Mar 2028 · Kitchen”. |
| `thing.place` | string |  |
| `thing.maker` | string |  |
| `thing.model` | string |  |
| `thing.serial` | string | Serial number. |
| `thing.notes` | string |  |
| `thing.bought` | string | The day it was bought, YYYY-MM-DD. |
| `thing.from` | string | The shop it came from. |
| `thing.price` | number | In the app's currency. |
| `thing.returnUntil` | string | The last day it can be returned, YYYY-MM-DD. |
| `thing.returnDays` | integer | Set when that day is counted from the day it was bought. |
| `thing.warrantyUntil` | string | The last day of the warranty, YYYY-MM-DD. |
| `thing.warrantyMonths` | integer | Set when that day is counted from the day it was bought. |
| `thing.canReturn` | boolean |  |
| `thing.underWarranty` | boolean |  |
| `thing.lent` | object |  |
| `thing.lent.to` | string | Who has it. |
| `thing.lent.since` | string | The day it was lent, YYYY-MM-DD. |
| `thing.lent.back` | string | The day it should be back, YYYY-MM-DD. |
| `thing.gone` | string | The day it was marked sold or gone, YYYY-MM-DD. |
| `thing.photos` | integer | How many photos it has. They stay in the app, apart from a small one the person chose to show the team. |
| `undo` | object | How to take this change back: one of Belongings' own actions and its input, with what it does in words. |

## Bring back a deleted belonging

`belongings.restore.v1`

Brings back a deleted thing with its photos and history, or a photo that was removed.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("belongings.restore.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | Its id from the list of deleted things. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `name` | string |  |
| `undo` | object | How to take this back: run this action with this input. |

## Import a list of belongings

`belongings.import.v1`

Adds up to 100 things from a file. A thing with the same name, maker, model and serial number as one in the list is not added again. Belongings uses it for its Import window, part by part, so that the whole import can be taken back at once. To add a single thing, use Add a belonging.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("belongings.import.v1", { things: [ { name: "Trip" } ] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `import` | string | The import this part belongs to, from the answer to the first part. Leave it out for the first part. |
| `name` | string | The file's name, to show the person. At most 1000 characters. |
| `things` (needed) | list of objects | At most 100. |
| `things[].name` | string | What it is, like “Washing machine”. At most 200 characters. |
| `things[].place` | string | Where it is kept, like Kitchen or Garage. At most 200 characters. |
| `things[].maker` | string | Like Bosch. At most 200 characters. |
| `things[].model` | string | Like WAN28281GB. At most 200 characters. |
| `things[].serial` | string | Serial number. At most 200 characters. |
| `things[].bought` | string | The day it was bought: YYYY-MM-DD, “today” or “yesterday”. |
| `things[].from` | string | The shop it came from. At most 200 characters. |
| `things[].price` | number | What it cost, in the app's currency, without a sign. At least 0. |
| `things[].returnDays` | integer | How many days after buying it can be returned. Needs “bought”. 0 to 1000. |
| `things[].returnUntil` | string | Or the last day itself, YYYY-MM-DD. |
| `things[].warrantyMonths` | integer | How long the warranty is, in months from the day it was bought: 24 for 2 years. Needs “bought”. 0 to 600. |
| `things[].warrantyUntil` | string | Or the last day itself, YYYY-MM-DD. |
| `things[].notes` | string | Anything else worth knowing. At most 4000 characters. |
| `things[].lent` | object | Who has it now. |
| `things[].lent.to` | string |  |
| `things[].lent.since` | string | A date like 2026-11-02. |
| `things[].lent.back` | string | A date like 2026-11-02. |
| `things[].gone` | string | The day it was sold or gone, like 2026-11-02. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `import` | string |  |
| `ids` | list of string or nulls | The id each thing got, in the order given, or null for one that is there already. |
| `undo` | object | How to take this change back: one of Belongings' own actions and its input, with what it does in words. |

## Import a photo of a belonging

`belongings.import.photo.v1`

Adds a photo from a file to a thing the same import added. Belongings uses it for its Import window.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("belongings.import.photo.v1", { import: "…", id: "<its id>", photo: "…", thumb: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `import` (needed) | string | The import the thing came with. |
| `id` (needed) | string | The thing's id. |
| `photo` (needed) | string | A JPEG picture as a data address, under 350 KB. At most 500000 characters. |
| `thumb` (needed) | string | The same as a small square, under 8 KB. At most 8192 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `added` | boolean |  |

## Take back an import of belongings

`belongings.import.undo.v1`

Removes the things one import added, with the photos that came along. Things the person changed since then stay.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("belongings.import.undo.v1", { import: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `import` (needed) | string | The import's id, from Import a list of belongings or See the last import. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `removed` | integer | At least 0. |
| `message` | string |  |

## Choose the currency

`belongings.currency.set.v1`

Sets the currency the prices are in. The numbers stay as they are; nothing is converted.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("belongings.currency.set.v1", { currency: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `currency` (needed) | string | Three letters, like INR, EUR or USD. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `currency` | string |  |
| `undo` | object | How to take this change back: one of Belongings' own actions and its input, with what it does in words. |

## Turn the morning reminder for belongings on or off

`belongings.reminder.set.v1`

Turns Belongings' own morning reminder on or off, and sets its time. It says when something is due: a last day to return it, the end of a warranty, or a thing lent, borrowed or booked. Use this when the person asks to be told each morning about returns, warranties or things lent. For one reminder at a time they name, use platform.reminder.set.v1. Works only while Mini is open.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("belongings.reminder.set.v1", { on: true });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `on` (needed) | boolean | True turns the reminder on, false turns it off. |
| `time` | string | When, on a 24-hour clock (HH:MM), like 09:00. Left out, it stays as it was; 09:00 at first. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `on` | boolean |  |
| `time` | string | HH:MM, on a 24-hour clock. |
| `message` | string |  |
| `undo` | object | How to take this change back: one of Belongings' own actions and its input, with what it does in words. |

## Delete a belonging

`belongings.delete.v1`

Deletes a thing with its photos and its history. It can be brought back for 30 days. For something sold or thrown out use “Mark a belonging as sold or gone” instead.

**Deletes or overwrites something. The person is not asked when your app calls it, unless they made a rule; an agent asks first. Ask on your own screen before you call it.**

```js
const out = await ctx.invoke("belongings.delete.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The thing's id, when you have it from another answer. |
| `name` | string | Its name, or enough words of its name, maker and model to fit only one, like “bosch washing”. At most 200 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `name` | string |  |
| `undo` | object | How to take this change back: one of Belongings' own actions and its input, with what it does in words. |

## Delete for good

`belongings.deleted.clear.v1`

Deletes for good everything in the list of deleted things and photos. This cannot be undone.

**Deletes or overwrites something. The person is not asked when your app calls it, unless they made a rule; an agent asks first. Ask on your own screen before you call it.**

```js
const out = await ctx.invoke("belongings.deleted.clear.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `cleared` | integer |  |
