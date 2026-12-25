# Keep in touch: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Remembers the people who matter to you: their birthdays, when you last talked, and the small things worth remembering. Its id is `dev.mini.keepintouch`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [See birthdays, promises and who to talk to](#see-birthdays-promises-and-who-to-talk-to) | Lists birthdays and other dates in the next days (30 when left out) with the gift ideas saved for each, what the person promised someone and has not done, and who it is time to say hello to because the rhythm the person chose has passed. | Reads |
| [Find people](#find-people) | Finds people the person keeps in touch with by name, circle, how they know them, or a word in their notes, gift ideas, promises and what was said in a talk. | Reads |
| [See one person's notes, gift ideas and promises](#see-one-persons-notes-gift-ideas-and-promises) | Everything kept about one person: birthday and dates, notes worth remembering, gift ideas, what they promised them, and when they last talked and what was said. | Reads |
| [List deleted people](#list-deleted-people) | Lists who was deleted and can still be brought back. | Reads |
| [Name people for a link](#name-people-for-a-link) | For links between items of different apps: what the people with these keys are called and when they last talked, or whom a few words find. | Reads |
| [Note that you talked](#note-that-you-talked) | Notes that the person talked to someone, today or on a day before, with an optional line on what was said. | Changes |
| [Add a person](#add-a-person) | Adds someone the person wants to keep in touch with. | Changes |
| [Remember something about someone](#remember-something-about-someone) | Adds one small thing worth remembering about a person, like the names of their children or that they are moving in March. | Changes |
| [Add a gift idea](#add-a-gift-idea) | Adds a gift idea for a person, or something that was given to them already. | Changes |
| [Change a person's details](#change-a-persons-details) | Changes a person's name, circles, birthday, other dates, how often to talk, or contact details. | Changes |
| [Say hello later](#say-hello-later) | Leaves a person out of “Say hello” for a week or a month. | Changes |
| [Change a note](#change-a-note) | Changes one thing worth remembering about a person. | Changes |
| [Change a gift idea](#change-a-gift-idea) | Changes a gift idea, or says when it was given. | Changes |
| [Add a promise](#add-a-promise) | Keeps something the person promised someone, with the day it is for when there is one, like “I told Priya I would send the photos by Friday”. | Changes |
| [Change a promise or say it is done](#change-a-promise-or-say-it-is-done) | Says that a promise was done, or changes its words or its day. | Changes |
| [Correct a past talk](#correct-a-past-talk) | Changes the day of a past talk, or what was said. | Changes |
| [Remove a note, gift idea, promise or talk](#remove-a-note-gift-idea-promise-or-talk) | Takes away one note, gift idea, promise or past talk of a person, by its id. | Changes |
| [Take back a change to a person](#take-back-a-change-to-a-person) | Takes back one of the last eight changes to a person, as the “undo” of another answer says. | Changes |
| [Bring back a deleted person](#bring-back-a-deleted-person) | Brings back someone deleted in the last 30 days, with everything kept about them. | Changes |
| [Add several people](#add-several-people) | Adds up to 200 people at once, for example from a contact file the person chose. | Changes |
| [Turn the morning reminder for birthdays and promises on or off](#turn-the-morning-reminder-for-birthdays-and-promises-on-or-off) | Turns Keep in touch's own morning reminder on or off, and sets its time. | Changes |
| [Delete people](#delete-people) | Deletes a person with everything kept about them. | Deletes |

**It answers `dates.items`**: its dates, which Schedule shows ([how](../dates-items.md)).

## See birthdays, promises and who to talk to

`keepintouch.coming.v1`

Lists birthdays and other dates in the next days (30 when left out) with the gift ideas saved for each, what the person promised someone and has not done, and who it is time to say hello to because the rhythm the person chose has passed. Use this when they ask whose birthday is next, what they promised, or who they have not spoken to in a while. Phone numbers, email addresses and street addresses are left out; to get them for one person, use keepintouch.person.get.v1 with contact: true.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("keepintouch.coming.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `days` | integer | How many days to look ahead. 1 to 366. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `today` | string |  |
| `days` | integer |  |
| `coming` | list of objects |  |
| `coming[].id` | string | The person's id. |
| `coming[].name` | string |  |
| `coming[].title` | string | “Ravi's birthday”, or the date's own name. |
| `coming[].kind` | "birthday", "date" |  |
| `coming[].date` | string | The day it falls on, YYYY-MM-DD. |
| `coming[].days` | integer | Days from today; 0 is today. |
| `coming[].years` | string | “turns 40” or “12 years”, when the year is known. |
| `coming[].hint` | string | Said about 29 February in a year without one. |
| `coming[].text` | string | All of it in a line, like “Ravi's birthday, Saturday 2 Jan, turns 40”. |
| `coming[].gifts` | list of strings | Gift ideas saved for them and not given yet. |
| `promises` | list of objects | Promises that are not done yet: those whose day has passed first, then by day, then those without a day. |
| `promises[].id` | string | The person's id. |
| `promises[].name` | string |  |
| `promises[].promise` | string | The promise's id. |
| `promises[].text` | string |  |
| `promises[].by` | string | The day it is for, YYYY-MM-DD. |
| `promises[].days` | integer | Days from today; below 0 its day has passed. |
| `promises[].when` | string | “for tomorrow” or “was for 2 Dec”. |
| `hello` | list of objects | Those whose time came first are first. |
| `hello[].id` | string |  |
| `hello[].name` | string |  |
| `hello[].circles` | list of strings |  |
| `hello[].how` | string | How the person knows them. |
| `hello[].birthday` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `hello[].every` | "week", "2weeks", "month", "3months", "6months", "year" |  |
| `hello[].rhythm` | string | How often the person wants to talk, like “every month”. |
| `hello[].last` | string | The day of the last talk, YYYY-MM-DD. |
| `hello[].lastText` | string | In words, like “last talked 5 weeks ago”. |
| `hello[].talkedToday` | boolean |  |
| `hello[].hello` | string | Since when it is time to say hello, YYYY-MM-DD. Absent when it is not. |
| `hello[].later` | string | Not shown under “Say hello” before this day, because the person said not now. |

## Find people

`keepintouch.people.search.v1`

Finds people the person keeps in touch with by name, circle, how they know them, or a word in their notes, gift ideas, promises and what was said in a talk. With no query it lists everyone by name. Use this to find who the person means, or “who is moving in March?”. Phone numbers, email addresses and street addresses are left out; to get them for one person, use keepintouch.person.get.v1 with contact: true.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("keepintouch.people.search.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `query` | string | Words to look for. At most 200 characters. |
| `circle` | string | Only this circle, like Family. At most 60 characters. |
| `limit` | integer | How many to give (50 when left out) 1 to 200. |
| `emails` | list of strings | Addresses you have already; the answer says which of the people found has one of them. At most 20. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `people` | list of objects |  |
| `people[].id` | string |  |
| `people[].name` | string |  |
| `people[].circles` | list of strings |  |
| `people[].how` | string | How the person knows them. |
| `people[].birthday` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `people[].every` | "week", "2weeks", "month", "3months", "6months", "year" |  |
| `people[].rhythm` | string | How often the person wants to talk, like “every month”. |
| `people[].last` | string | The day of the last talk, YYYY-MM-DD. |
| `people[].lastText` | string | In words, like “last talked 5 weeks ago”. |
| `people[].talkedToday` | boolean |  |
| `people[].hello` | string | Since when it is time to say hello, YYYY-MM-DD. Absent when it is not. |
| `people[].later` | string | Not shown under “Say hello” before this day, because the person said not now. |
| `people[].found` | string | The note, gift idea or promise the words were found in. |
| `people[].is` | string | The one of emails that is theirs. |
| `total` | integer | How many fit in all. |

## See one person's notes, gift ideas and promises

`keepintouch.person.get.v1`

Everything kept about one person: birthday and dates, notes worth remembering, gift ideas, what they promised them, and when they last talked and what was said. The phone number, email and address are left out, and “has” says which there are. Ask for one person with contact: true to get them, and only when the person needs them.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("keepintouch.person.get.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The person's id, when you have it from another answer. |
| `name` | string | The person's name, or enough of it to fit only one, like “Priya”. |
| `contact` | boolean | True: also give the phone number, email and address of this one person. |
| `talks` | integer | How many past talks to give, newest first (10 when left out) 1 to 1000. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `person` | object |  |
| `person.id` | string |  |
| `person.name` | string |  |
| `person.circles` | list of strings |  |
| `person.how` | string | How the person knows them. |
| `person.birthday` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `person.every` | "week", "2weeks", "month", "3months", "6months", "year" |  |
| `person.rhythm` | string | How often the person wants to talk, like “every month”. |
| `person.last` | string | The day of the last talk, YYYY-MM-DD. |
| `person.lastText` | string | In words, like “last talked 5 weeks ago”. |
| `person.talkedToday` | boolean |  |
| `person.hello` | string | Since when it is time to say hello, YYYY-MM-DD. Absent when it is not. |
| `person.later` | string | Not shown under “Say hello” before this day, because the person said not now. |
| `person.dates` | list of objects |  |
| `person.dates[].title` | string |  |
| `person.dates[].date` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `person.dates[].yearly` | boolean |  |
| `person.notes` | list of objects |  |
| `person.notes[].id` | string |  |
| `person.notes[].text` | string |  |
| `person.gifts` | list of objects |  |
| `person.gifts[].id` | string |  |
| `person.gifts[].idea` | string |  |
| `person.gifts[].given` | string | The day it was given. |
| `person.promises` | list of objects | What the person promised them. |
| `person.promises[].id` | string |  |
| `person.promises[].text` | string |  |
| `person.promises[].by` | string | The day it is for, YYYY-MM-DD. |
| `person.promises[].done` | string | The day it was done. Absent while it is still open. |
| `person.talks` | list of objects |  |
| `person.talks[].id` | string |  |
| `person.talks[].date` | string |  |
| `person.talks[].note` | string | What was said. |
| `person.talksInAll` | integer |  |
| `person.has` | list of "phone", "email", "address" | Which contact details are kept. |
| `person.contact` | object | Only when contact: true was asked for. |
| `person.contact.phone` | string |  |
| `person.contact.email` | string |  |
| `person.contact.address` | string |  |
| `also` | list of strings | Others whose name fits too. When the person may have meant one of them, ask which. |

## List deleted people

`keepintouch.deleted.v1`

Lists who was deleted and can still be brought back.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("keepintouch.deleted.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `people` | list of objects |  |
| `people[].id` | string |  |
| `people[].name` | string |  |
| `people[].when` | string |  |

## Name people for a link

`keepintouch.linked.items.v1`

For links between items of different apps: what the people with these keys are called and when they last talked, or whom a few words find. Never a note, a gift idea, a promise or how to reach someone. Only Mini's own linking asks this. To find out more, use keepintouch.person.get.v1.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("keepintouch.linked.items.v1", {});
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

## Note that you talked

`keepintouch.talked.v1`

Notes that the person talked to someone, today or on a day before, with an optional line on what was said. A day keeps one entry, unless what was said differs. Use this when they say “I talked to Priya”. It sends nothing to anyone.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("keepintouch.talked.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The person's id, when you have it from another answer. |
| `name` | string | The person's name, or enough of it to fit only one, like “Priya”. |
| `date` | string | The day of the talk: YYYY-MM-DD, “today” (the default) or “yesterday”. |
| `note` | string | What was said, in a line. At most 600 characters. |
| `talked` | boolean | false takes back that they talked that day, when nothing was written down with it. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `person` | object |  |
| `person.id` | string |  |
| `person.name` | string |  |
| `person.circles` | list of strings |  |
| `person.how` | string | How the person knows them. |
| `person.birthday` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `person.every` | "week", "2weeks", "month", "3months", "6months", "year" |  |
| `person.rhythm` | string | How often the person wants to talk, like “every month”. |
| `person.last` | string | The day of the last talk, YYYY-MM-DD. |
| `person.lastText` | string | In words, like “last talked 5 weeks ago”. |
| `person.talkedToday` | boolean |  |
| `person.hello` | string | Since when it is time to say hello, YYYY-MM-DD. Absent when it is not. |
| `person.later` | string | Not shown under “Say hello” before this day, because the person said not now. |
| `date` | string | The day it was noted on. |
| `already` | boolean | It was noted before, so nothing was added. |
| `undo` | object or null | How to take this change back: one of this app's own actions and its input, with what it does in a line. |

## Add a person

`keepintouch.person.add.v1`

Adds someone the person wants to keep in touch with. Only the name is needed. It is kept on this device and nothing is looked up.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("keepintouch.person.add.v1", { name: "Trip" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `name` (needed) | string | Their name. At most 160 characters. |
| `circles` | list of strings | Groups like Family, Friends or Work, or the person's own names for them. At most 8. |
| `how` | string | How the person knows them, like “from the climbing club”. At most 240 characters. |
| `birthday` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `dates` | list of objects | Other dates to remember, like an anniversary. This is the whole list. At most 20. |
| `dates[].title` | string | At most 120 characters. |
| `dates[].date` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `dates[].yearly` | boolean | True (the default): every year. False: only that day. |
| `every` | "week", "2weeks", "month", "3months", "6months", "year", "none" | How often the person wants to talk to them. |
| `phone` | string | At most 120 characters. |
| `email` | string | At most 240 characters. |
| `address` | string | At most 600 characters. |
| `note` | string | Something worth remembering, like “Children: Meera and Arjun”. At most 2000 characters. |
| `lastTalked` | string | The day they last talked: YYYY-MM-DD, “today” or “yesterday”. |
| `sameName` | boolean | True: add them although someone with this name is here already. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `person` | object |  |
| `person.id` | string |  |
| `person.name` | string |  |
| `person.circles` | list of strings |  |
| `person.how` | string | How the person knows them. |
| `person.birthday` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `person.every` | "week", "2weeks", "month", "3months", "6months", "year" |  |
| `person.rhythm` | string | How often the person wants to talk, like “every month”. |
| `person.last` | string | The day of the last talk, YYYY-MM-DD. |
| `person.lastText` | string | In words, like “last talked 5 weeks ago”. |
| `person.talkedToday` | boolean |  |
| `person.hello` | string | Since when it is time to say hello, YYYY-MM-DD. Absent when it is not. |
| `person.later` | string | Not shown under “Say hello” before this day, because the person said not now. |
| `undo` | object | How to take this change back: one of this app's own actions and its input, with what it does in a line. |

## Remember something about someone

`keepintouch.note.add.v1`

Adds one small thing worth remembering about a person, like the names of their children or that they are moving in March.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("keepintouch.note.add.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The person's id, when you have it from another answer. |
| `name` | string | The person's name, or enough of it to fit only one, like “Priya”. |
| `text` (needed) | string | What to remember. At most 2000 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `already` | boolean | It was there already, so nothing was added. undo is null then. |
| `person` | object |  |
| `person.id` | string |  |
| `person.name` | string |  |
| `person.circles` | list of strings |  |
| `person.how` | string | How the person knows them. |
| `person.birthday` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `person.every` | "week", "2weeks", "month", "3months", "6months", "year" |  |
| `person.rhythm` | string | How often the person wants to talk, like “every month”. |
| `person.last` | string | The day of the last talk, YYYY-MM-DD. |
| `person.lastText` | string | In words, like “last talked 5 weeks ago”. |
| `person.talkedToday` | boolean |  |
| `person.hello` | string | Since when it is time to say hello, YYYY-MM-DD. Absent when it is not. |
| `person.later` | string | Not shown under “Say hello” before this day, because the person said not now. |
| `undo` | object or null | How to take this change back: one of this app's own actions and its input, with what it does in a line. |

## Add a gift idea

`keepintouch.gift.add.v1`

Adds a gift idea for a person, or something that was given to them already.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("keepintouch.gift.add.v1", { idea: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The person's id, when you have it from another answer. |
| `name` | string | The person's name, or enough of it to fit only one, like “Priya”. |
| `idea` (needed) | string | The idea, like “A book about birds”. At most 400 characters. |
| `given` | string | The day it was given, when it was. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `already` | boolean | It was there already, so nothing was added. undo is null then. |
| `person` | object |  |
| `person.id` | string |  |
| `person.name` | string |  |
| `person.circles` | list of strings |  |
| `person.how` | string | How the person knows them. |
| `person.birthday` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `person.every` | "week", "2weeks", "month", "3months", "6months", "year" |  |
| `person.rhythm` | string | How often the person wants to talk, like “every month”. |
| `person.last` | string | The day of the last talk, YYYY-MM-DD. |
| `person.lastText` | string | In words, like “last talked 5 weeks ago”. |
| `person.talkedToday` | boolean |  |
| `person.hello` | string | Since when it is time to say hello, YYYY-MM-DD. Absent when it is not. |
| `person.later` | string | Not shown under “Say hello” before this day, because the person said not now. |
| `undo` | object or null | How to take this change back: one of this app's own actions and its input, with what it does in a line. |

## Change a person's details

`keepintouch.person.update.v1`

Changes a person's name, circles, birthday, other dates, how often to talk, or contact details. Fields left out stay as they are; an empty text or list takes that field away. Notes, gift ideas and talks have their own actions.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("keepintouch.person.update.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The person's id. |
| `name` | string | Their name. At most 160 characters. |
| `circles` | list of strings | Groups like Family, Friends or Work, or the person's own names for them. At most 8. |
| `how` | string | How the person knows them, like “from the climbing club”. At most 240 characters. |
| `birthday` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `dates` | list of objects | Other dates to remember, like an anniversary. This is the whole list. At most 20. |
| `dates[].title` | string | At most 120 characters. |
| `dates[].date` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `dates[].yearly` | boolean | True (the default): every year. False: only that day. |
| `every` | "week", "2weeks", "month", "3months", "6months", "year", "none" | How often the person wants to talk to them. |
| `phone` | string | At most 120 characters. |
| `email` | string | At most 240 characters. |
| `address` | string | At most 600 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `person` | object |  |
| `person.id` | string |  |
| `person.name` | string |  |
| `person.circles` | list of strings |  |
| `person.how` | string | How the person knows them. |
| `person.birthday` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `person.every` | "week", "2weeks", "month", "3months", "6months", "year" |  |
| `person.rhythm` | string | How often the person wants to talk, like “every month”. |
| `person.last` | string | The day of the last talk, YYYY-MM-DD. |
| `person.lastText` | string | In words, like “last talked 5 weeks ago”. |
| `person.talkedToday` | boolean |  |
| `person.hello` | string | Since when it is time to say hello, YYYY-MM-DD. Absent when it is not. |
| `person.later` | string | Not shown under “Say hello” before this day, because the person said not now. |
| `undo` | object | How to take this change back: one of this app's own actions and its input, with what it does in a line. |

## Say hello later

`keepintouch.notnow.v1`

Leaves a person out of “Say hello” for a week or a month. Talking to them ends it. “clear” brings them back now.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("keepintouch.notnow.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The person's id, when you have it from another answer. |
| `name` | string | The person's name, or enough of it to fit only one, like “Priya”. |
| `for` | "week", "month" |  |
| `clear` | boolean |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `person` | object |  |
| `person.id` | string |  |
| `person.name` | string |  |
| `person.circles` | list of strings |  |
| `person.how` | string | How the person knows them. |
| `person.birthday` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `person.every` | "week", "2weeks", "month", "3months", "6months", "year" |  |
| `person.rhythm` | string | How often the person wants to talk, like “every month”. |
| `person.last` | string | The day of the last talk, YYYY-MM-DD. |
| `person.lastText` | string | In words, like “last talked 5 weeks ago”. |
| `person.talkedToday` | boolean |  |
| `person.hello` | string | Since when it is time to say hello, YYYY-MM-DD. Absent when it is not. |
| `person.later` | string | Not shown under “Say hello” before this day, because the person said not now. |
| `undo` | object | How to take this change back: one of this app's own actions and its input, with what it does in a line. |

## Change a note

`keepintouch.note.update.v1`

Changes one thing worth remembering about a person. The ids are in keepintouch.person.get.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("keepintouch.note.update.v1", { id: "<its id>", note: "…", text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The person's id. |
| `note` (needed) | string | The note's id. |
| `text` (needed) | string | At most 2000 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `person` | object |  |
| `person.id` | string |  |
| `person.name` | string |  |
| `person.circles` | list of strings |  |
| `person.how` | string | How the person knows them. |
| `person.birthday` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `person.every` | "week", "2weeks", "month", "3months", "6months", "year" |  |
| `person.rhythm` | string | How often the person wants to talk, like “every month”. |
| `person.last` | string | The day of the last talk, YYYY-MM-DD. |
| `person.lastText` | string | In words, like “last talked 5 weeks ago”. |
| `person.talkedToday` | boolean |  |
| `person.hello` | string | Since when it is time to say hello, YYYY-MM-DD. Absent when it is not. |
| `person.later` | string | Not shown under “Say hello” before this day, because the person said not now. |
| `undo` | object | How to take this change back: one of this app's own actions and its input, with what it does in a line. |

## Change a gift idea

`keepintouch.gift.update.v1`

Changes a gift idea, or says when it was given. An empty “given” makes it an idea again.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("keepintouch.gift.update.v1", { id: "<its id>", gift: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The person's id. |
| `gift` (needed) | string | The gift idea's id. |
| `idea` | string | At most 400 characters. |
| `given` | string | The day it was given, or an empty text. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `person` | object |  |
| `person.id` | string |  |
| `person.name` | string |  |
| `person.circles` | list of strings |  |
| `person.how` | string | How the person knows them. |
| `person.birthday` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `person.every` | "week", "2weeks", "month", "3months", "6months", "year" |  |
| `person.rhythm` | string | How often the person wants to talk, like “every month”. |
| `person.last` | string | The day of the last talk, YYYY-MM-DD. |
| `person.lastText` | string | In words, like “last talked 5 weeks ago”. |
| `person.talkedToday` | boolean |  |
| `person.hello` | string | Since when it is time to say hello, YYYY-MM-DD. Absent when it is not. |
| `person.later` | string | Not shown under “Say hello” before this day, because the person said not now. |
| `undo` | object | How to take this change back: one of this app's own actions and its input, with what it does in a line. |

## Add a promise

`keepintouch.promise.add.v1`

Keeps something the person promised someone, with the day it is for when there is one, like “I told Priya I would send the photos by Friday”. Only what the person promised, not what was promised to them (that is a note). When they say it is done, use keepintouch.promise.update.v1. It sends nothing to anyone.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("keepintouch.promise.add.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The person's id, when you have it from another answer. |
| `name` | string | The person's name, or enough of it to fit only one, like “Priya”. |
| `text` (needed) | string | What was promised, like “Send the photos”. At most 400 characters. |
| `by` | string | The day it is for: YYYY-MM-DD, “today” or “tomorrow”. Leave it out when no day was said. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `already` | boolean | It was there already, so nothing was added. undo is null then. |
| `person` | object |  |
| `person.id` | string |  |
| `person.name` | string |  |
| `person.circles` | list of strings |  |
| `person.how` | string | How the person knows them. |
| `person.birthday` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `person.every` | "week", "2weeks", "month", "3months", "6months", "year" |  |
| `person.rhythm` | string | How often the person wants to talk, like “every month”. |
| `person.last` | string | The day of the last talk, YYYY-MM-DD. |
| `person.lastText` | string | In words, like “last talked 5 weeks ago”. |
| `person.talkedToday` | boolean |  |
| `person.hello` | string | Since when it is time to say hello, YYYY-MM-DD. Absent when it is not. |
| `person.later` | string | Not shown under “Say hello” before this day, because the person said not now. |
| `undo` | object or null | How to take this change back: one of this app's own actions and its input, with what it does in a line. |
| `promise` | string | The promise's id. |

## Change a promise or say it is done

`keepintouch.promise.update.v1`

Says that a promise was done, or changes its words or its day. An empty “by” takes the day away, and an empty “done” opens it again. The ids are in keepintouch.coming.v1 and keepintouch.person.get.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("keepintouch.promise.update.v1", { id: "<its id>", promise: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The person's id. |
| `promise` (needed) | string | The promise's id. |
| `text` | string | At most 400 characters. |
| `by` | string | The day it is for: YYYY-MM-DD, “today” or “tomorrow”. |
| `done` | string | The day it was done: YYYY-MM-DD, “today” or “yesterday”. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `person` | object |  |
| `person.id` | string |  |
| `person.name` | string |  |
| `person.circles` | list of strings |  |
| `person.how` | string | How the person knows them. |
| `person.birthday` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `person.every` | "week", "2weeks", "month", "3months", "6months", "year" |  |
| `person.rhythm` | string | How often the person wants to talk, like “every month”. |
| `person.last` | string | The day of the last talk, YYYY-MM-DD. |
| `person.lastText` | string | In words, like “last talked 5 weeks ago”. |
| `person.talkedToday` | boolean |  |
| `person.hello` | string | Since when it is time to say hello, YYYY-MM-DD. Absent when it is not. |
| `person.later` | string | Not shown under “Say hello” before this day, because the person said not now. |
| `undo` | object | How to take this change back: one of this app's own actions and its input, with what it does in a line. |

## Correct a past talk

`keepintouch.talk.update.v1`

Changes the day of a past talk, or what was said.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("keepintouch.talk.update.v1", { id: "<its id>", talk: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The person's id. |
| `talk` (needed) | string | The talk's id. |
| `date` | string | The day of the talk: YYYY-MM-DD, “today” or “yesterday”. |
| `note` | string | What was said; empty takes it away. At most 600 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `person` | object |  |
| `person.id` | string |  |
| `person.name` | string |  |
| `person.circles` | list of strings |  |
| `person.how` | string | How the person knows them. |
| `person.birthday` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `person.every` | "week", "2weeks", "month", "3months", "6months", "year" |  |
| `person.rhythm` | string | How often the person wants to talk, like “every month”. |
| `person.last` | string | The day of the last talk, YYYY-MM-DD. |
| `person.lastText` | string | In words, like “last talked 5 weeks ago”. |
| `person.talkedToday` | boolean |  |
| `person.hello` | string | Since when it is time to say hello, YYYY-MM-DD. Absent when it is not. |
| `person.later` | string | Not shown under “Say hello” before this day, because the person said not now. |
| `undo` | object | How to take this change back: one of this app's own actions and its input, with what it does in a line. |

## Remove a note, gift idea, promise or talk

`keepintouch.entry.remove.v1`

Takes away one note, gift idea, promise or past talk of a person, by its id. The answer says how to put it back.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("keepintouch.entry.remove.v1", { id: "<its id>", entry: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The person's id. |
| `entry` (needed) | string | The id of the note, the gift idea, the promise or the talk. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `person` | object |  |
| `person.id` | string |  |
| `person.name` | string |  |
| `person.circles` | list of strings |  |
| `person.how` | string | How the person knows them. |
| `person.birthday` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `person.every` | "week", "2weeks", "month", "3months", "6months", "year" |  |
| `person.rhythm` | string | How often the person wants to talk, like “every month”. |
| `person.last` | string | The day of the last talk, YYYY-MM-DD. |
| `person.lastText` | string | In words, like “last talked 5 weeks ago”. |
| `person.talkedToday` | boolean |  |
| `person.hello` | string | Since when it is time to say hello, YYYY-MM-DD. Absent when it is not. |
| `person.later` | string | Not shown under “Say hello” before this day, because the person said not now. |
| `undo` | object | How to take this change back: one of this app's own actions and its input, with what it does in a line. |

## Take back a change to a person

`keepintouch.undo.v1`

Takes back one of the last eight changes to a person, as the “undo” of another answer says. It is refused when the same thing has been changed again since.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("keepintouch.undo.v1", { id: "<its id>", change: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The person's id. |
| `change` (needed) | string | The change's id. |
| `again` | boolean | Make the change again after it was taken back. Only as the undo of that take-back gives it. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `person` | object |  |
| `person.id` | string |  |
| `person.name` | string |  |
| `person.circles` | list of strings |  |
| `person.how` | string | How the person knows them. |
| `person.birthday` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `person.every` | "week", "2weeks", "month", "3months", "6months", "year" |  |
| `person.rhythm` | string | How often the person wants to talk, like “every month”. |
| `person.last` | string | The day of the last talk, YYYY-MM-DD. |
| `person.lastText` | string | In words, like “last talked 5 weeks ago”. |
| `person.talkedToday` | boolean |  |
| `person.hello` | string | Since when it is time to say hello, YYYY-MM-DD. Absent when it is not. |
| `person.later` | string | Not shown under “Say hello” before this day, because the person said not now. |
| `undo` | object | How to take this back: run this action with this input. |

## Bring back a deleted person

`keepintouch.person.restore.v1`

Brings back someone deleted in the last 30 days, with everything kept about them.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("keepintouch.person.restore.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The person's id, when you have it from another answer. |
| `name` | string | The person's name, or enough of it to fit only one, like “Priya”. |
| `ids` | list of strings | Several people, by their ids. At most 3000. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `restored` | list of objects |  |
| `restored[].id` | string |  |
| `restored[].name` | string |  |
| `undo` | object | How to take this change back: one of this app's own actions and its input, with what it does in a line. |

## Add several people

`keepintouch.people.import.v1`

Adds up to 200 people at once, for example from a contact file the person chose. Someone with a name that is here already is added a second time, so check first.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("keepintouch.people.import.v1", { people: [ { name: "Trip" } ] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `people` (needed) | list of objects | At most 200. |
| `people[].name` | string | At most 160 characters. |
| `people[].circles` | list of strings | Groups like Family, Friends or Work, or the person's own names for them. At most 8. |
| `people[].how` | string | How the person knows them, like “from the climbing club”. At most 240 characters. |
| `people[].birthday` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `people[].dates` | list of objects | Other dates to remember, like an anniversary. This is the whole list. At most 20. |
| `people[].dates[].title` | string | At most 120 characters. |
| `people[].dates[].date` | string | YYYY-MM-DD, or MM-DD when the year is not known. |
| `people[].dates[].yearly` | boolean | True (the default): every year. False: only that day. |
| `people[].every` | "week", "2weeks", "month", "3months", "6months", "year", "none" | How often the person wants to talk to them. |
| `people[].phone` | string | At most 120 characters. |
| `people[].email` | string | At most 240 characters. |
| `people[].address` | string | At most 600 characters. |
| `people[].notes` | list of strings | Things worth remembering. At most 100. |
| `people[].gifts` | list of objects | At most 100. |
| `people[].gifts[].idea` | string | At most 400 characters. |
| `people[].gifts[].given` | string |  |
| `people[].promises` | list of objects |  |
| `people[].promises[].text` | string | At most 400 characters. |
| `people[].promises[].by` | string | The day it is for, YYYY-MM-DD. |
| `people[].promises[].done` | string | The day it was done. |
| `people[].talks` | list of objects | At most 1000. |
| `people[].talks[].date` | string |  |
| `people[].talks[].note` | string | At most 600 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `added` | list of objects |  |
| `added[].id` | string |  |
| `added[].name` | string |  |
| `undo` | object | How to take this change back: one of this app's own actions and its input, with what it does in a line. |

## Turn the morning reminder for birthdays and promises on or off

`keepintouch.reminder.set.v1`

Turns Keep in touch's own morning reminder on or off, and sets its time. It says, without names, when a birthday, another date or a promise is near, and on Mondays, if they want, how many people to say hello to. Use this when the person asks to be told each morning about birthdays or people to talk to. For one reminder at a time they name, use platform.reminder.set.v1. Works only while Mini is open.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("keepintouch.reminder.set.v1", { on: true });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `on` (needed) | boolean | True turns the reminder on, false turns it off. |
| `time` | string | When, on a 24-hour clock (HH:MM), like 09:00. Left out, it stays as it was; 09:00 at first. |
| `mondays` | boolean | True: on Mondays it also says how many people they have not talked to in a while. Left out, this stays as it was. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `on` | boolean |  |
| `time` | string | HH:MM, on a 24-hour clock. |
| `mondays` | boolean |  |
| `message` | string |  |
| `undo` | object or null | How to take this change back: one of this app's own actions and its input, with what it does in a line. |

## Delete people

`keepintouch.person.delete.v1`

Deletes a person with everything kept about them. They can be brought back for 30 days.

**Deletes or overwrites something. The person is not asked when your app calls it, unless they made a rule; an agent asks first. Ask on your own screen before you call it.**

```js
const out = await ctx.invoke("keepintouch.person.delete.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | The person's id, when you have it from another answer. |
| `name` | string | The person's name, or enough of it to fit only one, like “Priya”. |
| `ids` | list of strings | Several people, by their ids. At most 3000. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `deleted` | list of objects |  |
| `deleted[].id` | string |  |
| `deleted[].name` | string |  |
| `undo` | object | How to take this change back: one of this app's own actions and its input, with what it does in a line. |
