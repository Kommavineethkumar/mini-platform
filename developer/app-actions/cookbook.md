# Cookbook: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Keep the dishes you cook, plan a few dinners for the week, and get one shopping list out of it. In a team, share dishes, plan dinners and keep one shopping list together. Its id is `dev.mini.cookbook`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [Find dishes](#find-dishes) | Lists the person's dishes, or finds those that match words in the name, a tag or an ingredient. | Reads |
| [Read a dish](#read-a-dish) | Returns one dish with its ingredients, steps and notes. | Reads |
| [See what the team shares](#see-what-the-team-shares) | Tells what the team in front shares in Cookbook: the dinners of the next seven days with who cooks, who eats along and who brings what, the shared dishes with who would like them, and what is still to buy on the shared list. | Reads |
| [Read whole recipes](#read-whole-recipes) | Returns up to 50 dishes with every line as it was written. | Reads |
| [See the last import of recipes](#see-the-last-import-of-recipes) | Tells which file was imported last and how many dishes it added, or that there is none to take back. | Reads |
| [See the week's plan](#see-the-weeks-plan) | Returns what is planned for seven days, from today or from another day. | Reads |
| [See what is not on the shopping list yet](#see-what-is-not-on-the-shopping-list-yet) | Returns the dishes planned for some days and whether what they need is on the shopping list already: new, there, changed (planned for another number of people since) or nothing (no ingredients). | Reads |
| [Read the shopping list](#read-the-shopping-list) | Returns the shopping list in its groups, with what is ticked. | Reads |
| [See what to buy for some days](#see-what-to-buy-for-some-days) | Returns everything to buy for the coming days: what is left on the shopping list, with what the planned dinners need that is not on it yet, added up. | Reads |
| [See the foods to leave out](#see-the-foods-to-leave-out) | Returns the foods the person said to leave out, like peanuts. | Reads |
| [See what is always at home](#see-what-is-always-at-home) | Returns the basics the person always has, like salt. | Reads |
| [Pages your dishes came from](#pages-your-dishes-came-from) | For the Browser's count of what links to the page in front: the dishes that were saved from a web page, and which page. | Reads |
| [Name dishes for a link](#name-dishes-for-a-link) | For links between items of different apps: what the dishes with these keys are called, or which dishes a few words find: the person's own, and the ones the team in front shares. | Reads |
| [Add a dish](#add-a-dish) | Keeps a new dish. | Changes |
| [Change a dish](#change-a-dish) | Changes the fields given and leaves the others. | Changes |
| [Delete a dish](#delete-a-dish) | Deletes a dish. | Changes |
| [Import recipes](#import-recipes) | Adds up to 50 dishes from a file. | Changes |
| [Take back an import of recipes](#take-back-an-import-of-recipes) | Removes the dishes one import added. | Changes |
| [Plan a dish for a day](#plan-a-dish-for-a-day) | Puts a dish on a day, or a line of the person's own like Leftovers or Eating out. | Changes |
| [Plan the week's dinners](#plan-the-weeks-dinners) | Plans meals for a week or some days in one step: a dish for each day that has nothing yet, chosen from the person's own dishes, and with shopping also what is missing on the shopping list, added up. | Changes |
| [Move a planned dish](#move-a-planned-dish) | Moves something planned to another day, or changes for how many it is. | Changes |
| [Take something off the plan](#take-something-off-the-plan) | Takes something off a day. | Changes |
| [Add to the shopping list](#add-to-the-shopping-list) | Puts things on the shopping list. | Changes |
| [Tick something on the shopping list](#tick-something-on-the-shopping-list) | Ticks a thing off the shopping list, or puts it back with ticked false. | Changes |
| [Change something on the shopping list](#change-something-on-the-shopping-list) | Changes a thing's name, amount or group on the shopping list. | Changes |
| [Take things off the shopping list](#take-things-off-the-shopping-list) | Takes things off the shopping list: some by id, all that are ticked, or everything. | Changes |
| [Change the foods to leave out](#change-the-foods-to-leave-out) | Keeps foods to leave out of planned dinners from now on, or takes some off that list. | Changes |
| [Set what is always at home](#set-what-is-always-at-home) | Replaces the list of basics the person always has. | Changes |
| [Undo a change](#undo-a-change) | Takes back one change by the id its answer gave under undo. | Changes |
| [Turn the morning reminder for dinner on or off](#turn-the-morning-reminder-for-dinner-on-or-off) | Turns Cookbook's own morning reminder on or off, and sets its time. | Changes |

**You can hand things to it** without naming the app, with `mini.intents.send` ([how](../integrating.md#intents-send-to)): `share.url` (Save as a dish) and `share.text` (Save as a dish).

**It answers `dates.items`**: its dates, which Schedule shows ([how](../dates-items.md)).

**It answers `kept.items`**: what it keeps about a page, a chat or a document ([how](../kept-items.md)).

## Find dishes

`cookbook.dishes.search.v1`

Lists the person's dishes, or finds those that match words in the name, a tag or an ingredient. Use this when they ask what they can cook, or to find a dish's id.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("cookbook.dishes.search.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `query` | string | Words to look for, like paneer or soup. All of them must be found. |
| `tag` | string | Only dishes with this tag. |
| `limit` | integer | Most dishes to return (50 without it). 1 to 1000. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `dishes` | list of objects |  |
| `dishes[].id` | string |  |
| `dishes[].name` | string |  |
| `dishes[].serves` | integer |  |
| `dishes[].minutes` | integer or null |  |
| `dishes[].tags` | list of strings |  |
| `dishes[].items` | list of strings | What it is made of, without amounts. |
| `count` | integer | How many match. |
| `more` | integer | Matches left out by limit. |
| `total` | integer | How many dishes there are in all. |
| `tags` | list of objects |  |
| `tags[].name` | string |  |
| `tags[].count` | integer |  |

## Read a dish

`cookbook.dish.get.v1`

Returns one dish with its ingredients, steps and notes. Use this when the person asks how to make something or what it needs. With servings, the amounts are changed for that many people; the saved dish stays as it is.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("cookbook.dish.get.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `name` | string | Its name, or a part of it that fits only one dish. |
| `servings` | integer | For how many people. 1 to 100. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `dish` | object |  |
| `dish.id` | string |  |
| `dish.name` | string |  |
| `dish.serves` | integer | How many people the saved dish is for. |
| `dish.servings` | integer | How many people the ingredients here are for. |
| `dish.minutes` | integer or null | From start to table. |
| `dish.ingredients` | list of objects |  |
| `dish.ingredients[].text` | string | The line as it reads, for these servings. |
| `dish.ingredients[].heading` | boolean | A heading between ingredients, like For the sauce. |
| `dish.ingredients[].amount` | object or null |  |
| `dish.ingredients[].unit` | string or null | Like g, ml, tsp, tbsp, cup, clove or tin. |
| `dish.ingredients[].item` | string | What it is. |
| `dish.ingredients[].note` | string or null | How it is cut, or what it is for. |
| `dish.steps` | list of strings |  |
| `dish.notes` | string or null |  |
| `dish.source` | string or null | The web page it came from. |
| `dish.tags` | list of strings |  |
| `dish.unscaled` | boolean | Some line has a number that could not be read, so it stays as written for any servings. |

## See what the team shares

`cookbook.team.v1`

Tells what the team in front shares in Cookbook: the dinners of the next seven days with who cooks, who eats along and who brings what, the shared dishes with who would like them, and what is still to buy on the shared list. Use this when the person asks what is for dinner with the team, who cooks, what others would like to eat or what the team still needs. It is read from the copy on this computer, so give the day in “readOn” when it is not today. It changes nothing: what is shared is changed in Cookbook itself. The person's own dishes are in “cookbook.dishes.search.v1”, their own week in “cookbook.week.get.v1”.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("cookbook.team.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `summary` | string | The answer in a few sentences. |
| `place` | string | The workspace or project that shares this. |
| `readOn` | string | The day it was last read on this computer, YYYY-MM-DD. |
| `dinners` | list of objects |  |
| `dinners[].date` | string | YYYY-MM-DD. |
| `dinners[].when` | string | In words, like “tomorrow”. |
| `dinners[].name` | string |  |
| `dinners[].servings` | integer |  |
| `dinners[].minutes` | integer |  |
| `dinners[].cooks` | list of strings | Who cooks, “You” for the person. Empty when nobody said so yet. |
| `dinners[].readyAbout` | string | About when it is ready on the person's own clock, like “19:30”, as whoever cooks said. Left out when nobody said. |
| `dinners[].eatAlong` | list of strings | Who said that they eat along, besides whoever cooks. |
| `dinners[].guests` | integer | How many people from outside the workspace come along. Left out when nobody brings any. |
| `dinners[].notThisTime` | list of strings | Who said that they do not eat along. |
| `dinners[].brings` | list of objects | What people bring along, “You” for the person. |
| `dinners[].brings[].name` | string |  |
| `dinners[].brings[].what` | string |  |
| `dishes` | list of objects |  |
| `dishes[].name` | string |  |
| `dishes[].sharedBy` | string | “You” for the person. |
| `dishes[].serves` | integer |  |
| `dishes[].minutes` | integer |  |
| `dishes[].ingredients` | list of strings | What goes in, without amounts. |
| `dishes[].wouldLikeIt` | list of strings | Who would like it soon. |
| `dishes[].planned` | string | The next day it is planned for, in words. |
| `dishes[].lastPlanned` | string | The day it was last planned for, in words, when it is not planned again. |
| `toBuy` | list of objects |  |
| `toBuy[].name` | string |  |
| `toBuy[].amount` | string | Like “2” or “200 g”. |
| `toBuy[].for` | list of strings | What each part of it is for. |
| `toBuy[].whoGets` | string | Who said they get it, if anyone. |
| `leftOver` | list of objects | What teammates said is left over of the dinners of the last days, the latest first. |
| `leftOver[].name` | string |  |
| `leftOver[].date` | string | The day of the dinner, YYYY-MM-DD. |
| `leftOver[].when` | string | Like “yesterday”. |
| `leftOver[].portions` | integer | Portions nobody has yet. 0 when the person has some of it and the rest is taken. |
| `goesShopping` | list of objects | Who said they go shopping for the shared list, the first to go first. |
| `goesShopping[].who` | string |  |
| `goesShopping[].when` | string | Like “today at 6:00 PM”. |
| `untrusted` | object |  |
| `untrusted.source` | string |  |
| `untrusted.notice` | string |  |

## Read whole recipes

`cookbook.dishes.export.v1`

Returns up to 50 dishes with every line as it was written. Cookbook uses it to export them; to read one dish, or for another number of servings, use Read a dish.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("cookbook.dishes.export.v1", { ids: [ "…" ] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `ids` (needed) | list of strings | The ids of the dishes. At most 50. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `dishes` | list of objects |  |
| `dishes[].id` | string |  |
| `dishes[].name` | string |  |
| `dishes[].serves` | integer | At least 0. |
| `dishes[].minutes` | integer | At least 0. |
| `dishes[].ingredients` | list of strings |  |
| `dishes[].steps` | list of strings |  |
| `dishes[].notes` | string |  |
| `dishes[].source` | string |  |
| `dishes[].tags` | list of strings |  |

## See the last import of recipes

`cookbook.import.last.v1`

Tells which file was imported last and how many dishes it added, or that there is none to take back.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("cookbook.import.last.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `last` | object or null |  |
| `last.id` | string |  |
| `last.name` | string |  |
| `last.at` | integer |  |
| `last.dishes` | integer | At least 0. |

## See the week's plan

`cookbook.week.get.v1`

Returns what is planned for seven days, from today or from another day. Use this when the person asks what is for dinner or what is planned.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("cookbook.week.get.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `from` | string | The first day, like 2026-12-24. Without it, today. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `from` | string |  |
| `to` | string |  |
| `today` | string |  |
| `days` | list of objects |  |
| `days[].date` | string |  |
| `days[].weekday` | string |  |
| `days[].when` | string | The day in words, like today or Thursday. |
| `days[].meals` | list of objects |  |
| `days[].meals[].id` | string |  |
| `days[].meals[].date` | string | The day, like 2026-12-24. |
| `days[].meals[].name` | string |  |
| `days[].meals[].dish` | string or null | The dish's id. Null for a line of the person's own, or a dish that was deleted. |
| `days[].meals[].servings` | integer or null |  |
| `days[].meals[].minutes` | integer or null |  |
| `days[].meals[].shoppedFor` | integer or null | For how many its things were put on the shopping list. Null when they were not. |
| `days[].meals[].notFor` | string | Set when it names a food to leave out, like Has peanuts. |
| `avoid` | list of strings | Foods the person said to leave out. Not there when there are none. |

## See what is not on the shopping list yet

`cookbook.week.needs.v1`

Returns the dishes planned for some days and whether what they need is on the shopping list already: new, there, changed (planned for another number of people since) or nothing (no ingredients). Use this before cookbook.shopping.add.v1 to say what will be added.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("cookbook.week.needs.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `from` | string | The first day, like 2026-12-24. Without it, today. |
| `days` | integer | How many days (7 without it). 1 to 31. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `meals` | list of objects |  |
| `meals[].id` | string |  |
| `meals[].date` | string |  |
| `meals[].when` | string |  |
| `meals[].name` | string |  |
| `meals[].servings` | integer or null |  |
| `meals[].state` | string | new, there, changed or nothing. |
| `meals[].shoppedFor` | integer or null |  |
| `leftOut` | list of strings | Basics the person always has, which are not added. |

## Read the shopping list

`cookbook.shopping.list.v1`

Returns the shopping list in its groups, with what is ticked. Use this when the person asks what to buy.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("cookbook.shopping.list.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `groups` | list of objects |  |
| `groups[].id` | string |  |
| `groups[].name` | string |  |
| `groups[].items` | list of objects |  |
| `groups[].items[].id` | string |  |
| `groups[].items[].name` | string |  |
| `groups[].items[].amount` | string | Like 700 g or 200 g + 1 cup. Empty when none was given. |
| `groups[].items[].ticked` | boolean |  |
| `groups[].items[].group` | string | veg, dairy, grain, meat, spice, home or other. |
| `groups[].items[].for` | list of strings | What it is for, one line for each dish or thing typed. |
| `left` | integer | Things still to buy. |
| `ticked` | integer |  |
| `text` | string | What is still to buy, as text. |

## See what to buy for some days

`cookbook.shopping.needed.v1`

Returns everything to buy for the coming days: what is left on the shopping list, with what the planned dinners need that is not on it yet, added up. Changes nothing: to put it on the list use cookbook.shopping.add.v1.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("cookbook.shopping.needed.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `from` | string | The first day, like 2026-12-24. Without it, today. |
| `days` | integer | How many days (7 without it). 1 to 31. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `from` | string |  |
| `to` | string |  |
| `dinners` | list of strings | The dishes planned for these days, like Dal (Friday) |
| `groups` | list of objects |  |
| `groups[].id` | string |  |
| `groups[].name` | string |  |
| `groups[].items` | list of objects |  |
| `groups[].items[].id` | string |  |
| `groups[].items[].name` | string |  |
| `groups[].items[].amount` | string | Like 700 g or 200 g + 1 cup. Empty when none was given. |
| `groups[].items[].ticked` | boolean |  |
| `groups[].items[].group` | string | veg, dairy, grain, meat, spice, home or other. |
| `groups[].items[].for` | list of strings | What it is for, one line for each dish or thing typed. |
| `count` | integer | How many things there are to buy. |
| `text` | string | The things in their groups, as a list with boxes. Empty when there is nothing to buy. |
| `leftOut` | list of strings | Basics the person always has, which are not added. |

## See the foods to leave out

`cookbook.avoid.get.v1`

Returns the foods the person said to leave out, like peanuts. Dishes that name one are not picked when a week is planned. An empty list says only that nothing was written down, not that they eat everything.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("cookbook.avoid.get.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `items` | list of strings |  |

## See what is always at home

`cookbook.basics.get.v1`

Returns the basics the person always has, like salt. They are left out when dishes are put on the shopping list.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("cookbook.basics.get.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `items` | list of strings |  |

## Pages your dishes came from

`cookbook.page.links.v1`

For the Browser's count of what links to the page in front: the dishes that were saved from a web page, and which page. Answers only the Browser acting for you. Everyone else, agents too, hears nothing.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("cookbook.page.links.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `items` | list of objects |  |
| `more` | boolean |  |

## Name dishes for a link

`cookbook.linked.items.v1`

For links between items of different apps: what the dishes with these keys are called, or which dishes a few words find: the person's own, and the ones the team in front shares. Only Mini's own linking asks this. To find out more, use cookbook.dish.get.v1, or cookbook.team.v1 for the team's.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("cookbook.linked.items.v1", {});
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

## Add a dish

`cookbook.dish.add.v1`

Keeps a new dish. Use this when the person wants to save something they cook. Give the fields, or text with the whole recipe as it was written: it is taken apart into name, ingredients and steps. A field given beside text wins.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("cookbook.dish.add.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` | string | A whole recipe as plain text, with its name on the first line. At most 60000 characters. |
| `name` | string | What it is called. At most 120 characters. |
| `serves` | integer | How many people it is for (4 without it). 1 to 100. |
| `minutes` | integer or null | Minutes from start to table. At least 1. |
| `ingredients` | list of strings | One ingredient in each, as a person would write it: 200 g paneer, cubed. |
| `steps` | list of strings | One step in each. |
| `notes` | string or null |  |
| `source` | string or null | The web page it came from, http or https only. |
| `tags` | list of strings | A few short words, like quick or soup. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `dish` | object |  |
| `dish.id` | string |  |
| `dish.name` | string |  |
| `dish.serves` | integer | How many people the saved dish is for. |
| `dish.servings` | integer | How many people the ingredients here are for. |
| `dish.minutes` | integer or null | From start to table. |
| `dish.ingredients` | list of objects |  |
| `dish.ingredients[].text` | string | The line as it reads, for these servings. |
| `dish.ingredients[].heading` | boolean | A heading between ingredients, like For the sauce. |
| `dish.ingredients[].amount` | object or null |  |
| `dish.ingredients[].unit` | string or null | Like g, ml, tsp, tbsp, cup, clove or tin. |
| `dish.ingredients[].item` | string | What it is. |
| `dish.ingredients[].note` | string or null | How it is cut, or what it is for. |
| `dish.steps` | list of strings |  |
| `dish.notes` | string or null |  |
| `dish.source` | string or null | The web page it came from. |
| `dish.tags` | list of strings |  |
| `dish.unscaled` | boolean | Some line has a number that could not be read, so it stays as written for any servings. |
| `message` | string | What was done, as a sentence. |
| `undo` | object | How to take this change back: one of Cookbook's own actions and its input. Mini's bar offers it on the person's press. |

## Change a dish

`cookbook.dish.update.v1`

Changes the fields given and leaves the others. Use this when the person corrects a dish. Ingredients, steps and tags are replaced as whole lists, so read the dish first. Empty minutes, notes or source with null.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("cookbook.dish.update.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string |  |
| `name` | string | What it is called. At most 120 characters. |
| `serves` | integer | How many people it is for (4 without it). 1 to 100. |
| `minutes` | integer or null | Minutes from start to table. At least 1. |
| `ingredients` | list of strings | One ingredient in each, as a person would write it: 200 g paneer, cubed. |
| `steps` | list of strings | One step in each. |
| `notes` | string or null |  |
| `source` | string or null | The web page it came from, http or https only. |
| `tags` | list of strings | A few short words, like quick or soup. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `dish` | object |  |
| `dish.id` | string |  |
| `dish.name` | string |  |
| `dish.serves` | integer | How many people the saved dish is for. |
| `dish.servings` | integer | How many people the ingredients here are for. |
| `dish.minutes` | integer or null | From start to table. |
| `dish.ingredients` | list of objects |  |
| `dish.ingredients[].text` | string | The line as it reads, for these servings. |
| `dish.ingredients[].heading` | boolean | A heading between ingredients, like For the sauce. |
| `dish.ingredients[].amount` | object or null |  |
| `dish.ingredients[].unit` | string or null | Like g, ml, tsp, tbsp, cup, clove or tin. |
| `dish.ingredients[].item` | string | What it is. |
| `dish.ingredients[].note` | string or null | How it is cut, or what it is for. |
| `dish.steps` | list of strings |  |
| `dish.notes` | string or null |  |
| `dish.source` | string or null | The web page it came from. |
| `dish.tags` | list of strings |  |
| `dish.unscaled` | boolean | Some line has a number that could not be read, so it stays as written for any servings. |
| `message` | string | What was done, as a sentence. |
| `undo` | object | How to take this change back: one of Cookbook's own actions and its input. Mini's bar offers it on the person's press. |

## Delete a dish

`cookbook.dish.delete.v1`

Deletes a dish. Use this only when the person asks for it. Where it is planned, its name stays on that day. Undo brings it back.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("cookbook.dish.delete.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `name` | string | Its name, or a part of it that fits only one dish. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `message` | string | What was done, as a sentence. |
| `undo` | object | How to take this change back: one of Cookbook's own actions and its input. Mini's bar offers it on the person's press. |

## Import recipes

`cookbook.import.v1`

Adds up to 50 dishes from a file. A dish whose name is already in the cookbook is not added again. Cookbook uses it for its Import window, part by part, so that the whole import can be taken back at once. To add a single dish, use Add a dish.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("cookbook.import.v1", { dishes: [ { name: "Trip" } ] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `import` | string | The import this part belongs to, from the answer to the first part. Leave it out for the first part. |
| `name` | string | The file's name, to show the person. At most 1000 characters. |
| `dishes` (needed) | list of objects | At most 50. |
| `dishes[].name` | string | What it is called. At most 120 characters. |
| `dishes[].serves` | integer | How many people it is for (4 without it). 1 to 100. |
| `dishes[].minutes` | integer or null | Minutes from start to table. At least 1. |
| `dishes[].ingredients` | list of strings | One ingredient in each, as a person would write it: 200 g paneer, cubed. |
| `dishes[].steps` | list of strings | One step in each. |
| `dishes[].notes` | string or null |  |
| `dishes[].source` | string or null | The web page it came from, http or https only. |
| `dishes[].tags` | list of strings | A few short words, like quick or soup. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `import` | string |  |
| `added` | integer | At least 0. |
| `alreadyHere` | integer | At least 0. |
| `undo` | object | How to take this change back: one of Cookbook's own actions and its input. Mini's bar offers it on the person's press. |

## Take back an import of recipes

`cookbook.import.undo.v1`

Removes the dishes one import added. Dishes the person changed since then stay, and so do dishes planned for today or later.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("cookbook.import.undo.v1", { import: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `import` (needed) | string | The import's id, from Import recipes or See the last import. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `removed` | integer | At least 0. |
| `message` | string |  |

## Plan a dish for a day

`cookbook.week.plan.v1`

Puts a dish on a day, or a line of the person's own like Leftovers or Eating out. Use this when they say what they will cook. Give either dish or text.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("cookbook.week.plan.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `date` | string | The day, like 2026-12-24. Without it, today. |
| `dish` | string | The dish's id, or a name that fits only one. |
| `text` | string | A line instead of a dish. At most 120 characters. |
| `match` | boolean | true: when text is exactly the name of one dish, plan that dish. |
| `servings` | integer | For how many people. 1 to 100. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `already` | boolean | It was there already, so nothing was added. undo is null then. |
| `meal` | object |  |
| `meal.id` | string |  |
| `meal.date` | string | The day, like 2026-12-24. |
| `meal.name` | string |  |
| `meal.dish` | string or null | The dish's id. Null for a line of the person's own, or a dish that was deleted. |
| `meal.servings` | integer or null |  |
| `meal.minutes` | integer or null |  |
| `meal.shoppedFor` | integer or null | For how many its things were put on the shopping list. Null when they were not. |
| `message` | string | What was done, as a sentence. |
| `undo` | object or null | How to take this change back: one of Cookbook's own actions and its input. Mini's bar offers it on the person's press. |

## Plan the week's dinners

`cookbook.week.fill.v1`

Plans meals for a week or some days in one step: a dish for each day that has nothing yet, chosen from the person's own dishes, and with shopping also what is missing on the shopping list, added up. What is planned already stays. For busy evenings, first read those days with schedule.events.list.v1 and give the ones with something on around dinner in “busy”; they get a quick dish or stay empty. Give in “avoid” only what the person said they or someone who eats along cannot or do not eat, all of it and in their words: never guess one and never leave one out. Foods kept with cookbook.avoid.change.v1 count by themselves. Tell the person what “message” says to look at. To plan one dish they name, use cookbook.week.plan.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("cookbook.week.fill.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `from` | string | The first day, like 2026-12-24. Without it, today. |
| `days` | integer | How many days (7 without it). 1 to 31. |
| `busy` | list of objects | Evenings with little time to cook. |
| `busy[].date` | string | The day, like 2026-12-24. |
| `busy[].minutes` | integer | How long dinner may take that evening (30 without it). At least 1. |
| `skip` | list of strings | Days to leave empty, like when they eat out. |
| `avoid` | list of strings | Foods to leave out this time, like peanuts. Only what the person said. |
| `dishes` | list of strings | Only pick from these, by id or name, the first ones first. Without it, what was not cooked for the longest time comes first. |
| `servings` | integer | For how many people. Without it, as each dish says. 1 to 100. |
| `shopping` | boolean | true: also put what these days need on the shopping list. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `planned` | list of objects |  |
| `planned[].id` | string |  |
| `planned[].date` | string |  |
| `planned[].when` | string | The day in words. |
| `planned[].name` | string |  |
| `planned[].dish` | string or null |  |
| `planned[].servings` | integer or null |  |
| `planned[].minutes` | integer or null |  |
| `kept` | list of objects | What was planned already and was left as it is. |
| `kept[].date` | string |  |
| `kept[].when` | string |  |
| `kept[].name` | string |  |
| `kept[].minutes` | integer or null |  |
| `kept[].names` | list of strings | Foods to leave out that it names. The person has to look at it. |
| `kept[].tooLong` | boolean | It takes longer than there is time for that evening. |
| `empty` | list of objects | Days that still have nothing. |
| `empty[].date` | string |  |
| `empty[].when` | string |  |
| `empty[].why` | string |  |
| `avoid` | list of strings | The foods that were looked for. |
| `leftOut` | list of objects | Dishes that were not picked, with the food they name. |
| `leftOut[].name` | string |  |
| `leftOut[].names` | list of strings |  |
| `unchecked` | list of strings | Dishes that were not picked because no ingredients are written down. |
| `shopping` | object |  |
| `shopping.added` | list of strings | New things, and things there is more of now, with the amount in all. |
| `shopping.already` | list of strings | Dinners whose things were on the list already. |
| `shopping.leftOut` | list of strings | Basics the person always has, which were not added. |
| `shopping.notAdded` | list of strings | Kept dinners that name a food to leave out: nothing was added for them. |
| `shopping.left` | integer | Things still to buy. |
| `message` | string | What was done, as a sentence. |
| `undo` | object | How to take this change back: one of Cookbook's own actions and its input. Mini's bar offers it on the person's press. |

## Move a planned dish

`cookbook.week.change.v1`

Moves something planned to another day, or changes for how many it is. Use this when plans change. cookbook.week.get.v1 gives the meal's id and its day.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("cookbook.week.change.v1", { meal: "…", date: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `meal` (needed) | string | The id of what is planned. |
| `date` (needed) | string | The day it is on now, like 2026-12-24. |
| `to` | string | The day to move it to. |
| `servings` | integer | For how many people. 1 to 100. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `meal` | object |  |
| `meal.id` | string |  |
| `meal.date` | string | The day, like 2026-12-24. |
| `meal.name` | string |  |
| `meal.dish` | string or null | The dish's id. Null for a line of the person's own, or a dish that was deleted. |
| `meal.servings` | integer or null |  |
| `meal.minutes` | integer or null |  |
| `meal.shoppedFor` | integer or null | For how many its things were put on the shopping list. Null when they were not. |
| `message` | string | What was done, as a sentence. |
| `undo` | object | How to take this change back: one of Cookbook's own actions and its input. Mini's bar offers it on the person's press. |

## Take something off the plan

`cookbook.week.remove.v1`

Takes something off a day. Use this when the person will not cook it. The dish itself stays, and so does what is on the shopping list.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("cookbook.week.remove.v1", { meal: "…", date: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `meal` (needed) | string | The id of what is planned. |
| `date` (needed) | string | The day it is on, like 2026-12-24. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `meal` | object |  |
| `meal.id` | string |  |
| `meal.date` | string | The day, like 2026-12-24. |
| `meal.name` | string |  |
| `meal.dish` | string or null | The dish's id. Null for a line of the person's own, or a dish that was deleted. |
| `meal.servings` | integer or null |  |
| `meal.minutes` | integer or null |  |
| `meal.shoppedFor` | integer or null | For how many its things were put on the shopping list. Null when they were not. |
| `message` | string | What was done, as a sentence. |
| `undo` | object | How to take this change back: one of Cookbook's own actions and its input. Mini's bar offers it on the person's press. |

## Add to the shopping list

`cookbook.shopping.add.v1`

Puts things on the shopping list. Give text for things the person names (one on each line, like 2 onions), or dish for what one dish needs, or neither for what is planned from a day on. The same thing is added up. Dinners that are on the list already are left alone and named in the answer; with again they are replaced by what they need now.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("cookbook.shopping.add.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` | string | Things to buy, one on each line: 2 onions. At most 4000 characters. |
| `dish` | string | A dish's id, or a name that fits only one. |
| `servings` | integer | For how many people. 1 to 100. |
| `from` | string | For the plan: the first day, like 2026-12-24. Without it, today. |
| `days` | integer | For the plan: how many days (7 without it). 1 to 31. |
| `meals` | list of strings | For the plan: only these, by id. |
| `again` | boolean | Also what is on the list already. Ask the person first. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `added` | list of objects | New things, and things there is more of now. |
| `added[].id` | string |  |
| `added[].name` | string |  |
| `added[].amount` | string | Like 700 g or 200 g + 1 cup. Empty when none was given. |
| `added[].ticked` | boolean |  |
| `added[].group` | string | veg, dairy, grain, meat, spice, home or other. |
| `added[].for` | list of strings | What it is for, one line for each dish or thing typed. |
| `already` | list of strings | What was on the list already and was left alone. |
| `leftOut` | list of strings | Basics the person always has, which were not added. |
| `left` | integer | Things still to buy. |
| `message` | string | What was done, as a sentence. |
| `undo` | object | How to take this change back: one of Cookbook's own actions and its input. Mini's bar offers it on the person's press. |

## Tick something on the shopping list

`cookbook.shopping.tick.v1`

Ticks a thing off the shopping list, or puts it back with ticked false. Use this when the person says they have bought something.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("cookbook.shopping.tick.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `name` | string | Its name, like milk. |
| `ticked` | boolean | False puts it back on the list. True without it. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `item` | object |  |
| `item.id` | string |  |
| `item.name` | string |  |
| `item.amount` | string | Like 700 g or 200 g + 1 cup. Empty when none was given. |
| `item.ticked` | boolean |  |
| `item.group` | string | veg, dairy, grain, meat, spice, home or other. |
| `item.for` | list of strings | What it is for, one line for each dish or thing typed. |
| `left` | integer | Things still to buy. |
| `message` | string | What was done, as a sentence. |
| `undo` | object or null | How to take this change back: one of Cookbook's own actions and its input. Mini's bar offers it on the person's press. |

## Change something on the shopping list

`cookbook.shopping.change.v1`

Changes a thing's name, amount or group on the shopping list. Use this when an amount is wrong or a thing is in the wrong group; the group is remembered for next time.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("cookbook.shopping.change.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string |  |
| `name` | string | At most 80 characters. |
| `amount` | string | Like 500 g, or empty for none. At most 60 characters. |
| `group` | string | One of: Vegetables and fruit, Dairy and eggs, Bread and grains, Meat and fish, Spices and basics, Household, Other. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `item` | object |  |
| `item.id` | string |  |
| `item.name` | string |  |
| `item.amount` | string | Like 700 g or 200 g + 1 cup. Empty when none was given. |
| `item.ticked` | boolean |  |
| `item.group` | string | veg, dairy, grain, meat, spice, home or other. |
| `item.for` | list of strings | What it is for, one line for each dish or thing typed. |
| `message` | string | What was done, as a sentence. |
| `undo` | object | How to take this change back: one of Cookbook's own actions and its input. Mini's bar offers it on the person's press. |

## Take things off the shopping list

`cookbook.shopping.remove.v1`

Takes things off the shopping list: some by id, all that are ticked, or everything. Use ticked after a shopping trip. Undo puts them back.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("cookbook.shopping.remove.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `ids` | list of strings |  |
| `ticked` | boolean | All that are ticked. |
| `everything` | boolean | The whole list. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `removed` | integer |  |
| `left` | integer | Things still to buy. |
| `message` | string | What was done, as a sentence. |
| `undo` | object | How to take this change back: one of Cookbook's own actions and its input. Mini's bar offers it on the person's press. |

## Change the foods to leave out

`cookbook.avoid.change.v1`

Keeps foods to leave out of planned dinners from now on, or takes some off that list. Use this only when the person says themselves that they, or someone who eats along, cannot or do not eat something, and take one off only when they say so. Write the food, like peanuts, without a name or a reason.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("cookbook.avoid.change.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `add` | list of strings | Foods to leave out from now on, like peanuts or shellfish. |
| `remove` | list of strings | Foods that need not be left out any more. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `items` | list of strings | All foods that are left out now. |
| `planned` | list of strings | Dinners of the next days that name an added food. |
| `message` | string | What was done, as a sentence. |
| `undo` | object | How to take this change back: one of Cookbook's own actions and its input. Mini's bar offers it on the person's press. |

## Set what is always at home

`cookbook.basics.set.v1`

Replaces the list of basics the person always has. Read it first and send it back with the change.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("cookbook.basics.set.v1", { items: [] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `items` (needed) | list of strings | Names, like Salt. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `items` | list of strings |  |
| `message` | string | What was done, as a sentence. |
| `undo` | object | How to take this change back: one of Cookbook's own actions and its input. Mini's bar offers it on the person's press. |

## Undo a change

`cookbook.undo.v1`

Takes back one change by the id its answer gave under undo. Use this only when the person asks to undo.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("cookbook.undo.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string |  |
| `again` | boolean | Make the change again after it was taken back. Only as the undo of that take-back gives it. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `message` | string |  |
| `undo` | object | How to take this back: run this action with this input. |

## Turn the morning reminder for dinner on or off

`cookbook.reminder.set.v1`

Turns Cookbook's own morning reminder on or off, and sets its time. It says what is planned for tonight, when they cook a shared dinner and when nobody cooks it yet. Use this when the person asks to be told about tonight's dinner each morning. For one reminder at a time they name, use platform.reminder.set.v1. Works only while Mini is open.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("cookbook.reminder.set.v1", { on: true });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `on` (needed) | boolean | true turns the reminder on, false turns it off. |
| `time` | string | When it comes, on a 24-hour clock, like 09:00. Leave it out to keep the time as it is. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `on` | boolean |  |
| `time` | string | The time it is set to, like 09:00, also while it is off. |
| `message` | string |  |
| `undo` | object or null | How to take this change back: one of Cookbook's own actions and its input, with what it does. Null when it was so already. |
