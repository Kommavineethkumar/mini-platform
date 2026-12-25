# Trips: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

The plan, the bookings and the packing list of each trip, together in one place. Keep a trip to yourself, or plan it with your workspace. Its id is `dev.mini.trips`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [List trips](#list-trips) | Lists the person's trips with their dates: the one that is on or comes next first, with what is next on its plan and how far the packing is. | Reads |
| [Open a trip](#open-a-trip) | Gives one trip: its plan day by day, ideas without a day, its bookings, among them what is still to book (“open”), its packing list, and what to do before it (“todo”); for a trip the person's team shares also who booked or will book what and for whom, who brings what for everyone, who does what before it, who wants which ideas, who sits out what, how each of them gets there or home and, until it has dates, which ones were suggested and whom they suit. | Reads |
| [Read the next trip](#read-the-next-trip) | Gives the trip that is on or comes next as text: what is still to do before it, its plan from today on, and what is still to pack. | Reads |
| [List saved packing lists](#list-saved-packing-lists) | Lists the packing lists the person saved as their own, and earlier trips whose packing list can be used again. | Reads |
| [Name trips for a link](#name-trips-for-a-link) | For links between items of different apps: what the trips with these keys are called and when they are, the person's own and the ones that teammates share here, or which trips a few words find. | Reads |
| [Export a trip](#export-a-trip) | Returns one trip as a file: ics for a calendar, with everything that has a day, which trips.import.v1 reads back; or md, a text with the plan, ideas, bookings and packing list. | Reads |
| [Check a calendar file before importing](#check-a-calendar-file-before-importing) | Says what importing a calendar file (.ics) from an airline, a hotel, a travel planner or a calendar would add to a trip, what is already there and what is left out and why. | Reads |
| [See the last import](#see-the-last-import) | The last file that was imported and can still be taken back, or null. | Reads |
| [Add a trip](#add-a-trip) | Adds a trip with a name and, when known, its first and last day, and in the same call everything the person already said about it: the plan, what is booked or still to book, what to do before it and what to pack. | Changes |
| [Change a trip](#change-a-trip) | Changes a trip's name, dates, places or note. | Changes |
| [Duplicate a trip](#duplicate-a-trip) | Makes another trip with the same plan, packing list and things to do before it, nothing ticked. | Changes |
| [Bring back a deleted trip](#bring-back-a-deleted-trip) | Brings back a trip that was deleted in the last 30 days. | Changes |
| [Add to a trip's plan](#add-to-a-trips-plan) | Puts one thing on a trip's plan, on a day or, without one, under Ideas. | Changes |
| [Change something on a plan](#change-something-on-a-plan) | Changes or moves one plan item: its words, day, time or note. | Changes |
| [Add a booking to a trip](#add-a-booking-to-a-trip) | Keeps the details of a booking the person already has: flight, train, bus, car, stay or ticket, with times, code and address. | Changes |
| [Change a booking](#change-a-booking) | Changes the details kept of a booking. | Changes |
| [Add something to do before a trip](#add-something-to-do-before-a-trip) | Notes a small job to do before a trip that is neither a booking nor a thing to pack, like “Get a visa” or “Tell the neighbour”. | Changes |
| [Change or tick off something to do before a trip](#change-or-tick-off-something-to-do-before-a-trip) | Marks a job before a trip as done, or with “done” false as not done, or changes its words, its day or who does it. | Changes |
| [Add to a packing list](#add-to-a-packing-list) | Adds things to a trip's packing list, each with how many: “3 socks”. | Changes |
| [Change a thing on a packing list](#change-a-thing-on-a-packing-list) | Changes the name, the number or the group of one thing on a packing list. | Changes |
| [Tick things on a packing list](#tick-things-on-a-packing-list) | Marks things on a packing list as packed, or with “packed” false as not packed. | Changes |
| [Start a packing list](#start-a-packing-list) | Puts a ready list on a trip's packing list: from a few answers (nights, weather, plane, extras), from another trip, or from a list the person saved. | Changes |
| [Save a packing list](#save-a-packing-list) | Keeps a trip's packing list under a name, to start other trips from. | Changes |
| [Take back a change in a trip](#take-back-a-change-in-a-trip) | Brings back what was changed or taken out of a trip a moment ago. | Changes |
| [Import a calendar file](#import-a-calendar-file) | Adds the events of a calendar file (.ics) to a trip as bookings and plan items, or makes a new trip from them. | Changes |
| [Take back an import](#take-back-an-import) | Removes what one import added, and the trip it made. | Changes |
| [Turn the morning reminder for trips on or off](#turn-the-morning-reminder-for-trips-on-or-off) | Turns Trips' own morning reminder on or off, and sets its time. | Changes |
| [Delete a trip](#delete-a-trip) | Deletes a trip with its plan, bookings and packing list. | Deletes |
| [Delete a saved packing list](#delete-a-saved-packing-list) | Deletes a packing list the person saved. | Deletes |
| [Take things out of a trip](#take-things-out-of-a-trip) | Takes plan items, bookings, things to pack or things to do before it out of a trip, by their ids from trips.get.v1. | Deletes |

**You can hand things to it** without naming the app, with `mini.intents.send` ([how](../integrating.md#intents-send-to)): `share.text` (Add to a trip) and `pick.booking` (Add to a trip).

**It answers `dates.items`**: its dates, which Schedule shows ([how](../dates-items.md)).

**It answers `kept.items`**: what it keeps about a page, a chat or a document ([how](../kept-items.md)).

## List trips

`trips.list.v1`

Lists the person's trips with their dates: the one that is on or comes next first, with what is next on its plan and how far the packing is. Trips a team shares are here too, with “shared”; those the person is not going on come last and are not theirs. Use this when they ask when a trip is, what trips they have, or before you add to one.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("trips.list.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `filter` | "ahead", "past", "all" | “ahead” for trips that are on or still to come, “past” for past ones, “all” (the default) for both. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `today` | string |  |
| `trips` | list of objects |  |
| `trips[].id` | string |  |
| `trips[].name` | string |  |
| `trips[].status` | "now", "ahead", "open", "past" | “now”, “ahead”, “open” (no dates yet) or “past”. |
| `trips[].when` | string | In words, like “In 9 days”, “Day 3 of 8” or “Some time in May”. |
| `trips[].dates` | string | Like “14 to 21 May”. |
| `trips[].from` | string | First day, YYYY-MM-DD. |
| `trips[].to` | string | Last day, YYYY-MM-DD. |
| `trips[].days` | integer | How many days it has. |
| `trips[].places` | string |  |
| `trips[].note` | string |  |
| `trips[].shared` | object | Only for a trip shared with a workspace or project. Its plan and bookings can only be changed in Trips itself; the packing list is the person's own. |
| `trips[].shared.with` | string | Where it is shared. |
| `trips[].shared.by` | string | Who shared it. |
| `trips[].shared.mine` | boolean | Whether the person shared it. |
| `trips[].shared.iGo` | boolean | Whether the person is going. |
| `trips[].shared.going` | list of strings | The others who are going. |
| `trips[].shared.unread` | boolean | Only its name and dates are known here yet. |
| `next` | object | The trip that is on or comes next. |
| `next.id` | string |  |
| `next.plan` | list of objects |  |
| `next.plan[].kind` | "item", "booking" | “item” is a plan item; “booking” is a booking on that day, changed with trips.booking.update.v1. |
| `next.plan[].id` | string |  |
| `next.plan[].text` | string |  |
| `next.plan[].day` | string |  |
| `next.plan[].time` | string | HH:MM, local to the place. |
| `next.plan[].note` | string |  |
| `next.plan[].type` | "flight", "train", "bus", "car", "stay", "ticket", "other" |  |
| `next.plan[].what` | string | What happens with a booking then, like “Check in” or “Leaves, arrives 12:40”. |
| `next.plan[].open` | boolean | A booking that nobody made yet. |
| `next.plan[].forYou` | boolean | On a shared trip, for a booking that is only for some: whether it is for the person. |
| `next.plan[].forOthers` | list of strings | On a shared trip, for a booking that is only for some: the names of the others it is for. |
| `next.packing` | object |  |
| `next.packing.packed` | integer |  |
| `next.packing.total` | integer |  |
| `next.toBook` | integer | How many things the person still has to book. |
| `next.toDo` | integer | How many things the person still has to do before the trip. |
| `deleted` | list of objects | Deleted trips that can still be brought back. |
| `deleted[].id` | string |  |
| `deleted[].name` | string |  |
| `deleted[].when` | string |  |

## Open a trip

`trips.get.v1`

Gives one trip: its plan day by day, ideas without a day, its bookings, among them what is still to book (“open”), its packing list, and what to do before it (“todo”); for a trip the person's team shares also who booked or will book what and for whom, who brings what for everyone, who does what before it, who wants which ideas, who sits out what, how each of them gets there or home and, until it has dates, which ones were suggested and whom they suit. Booking codes, phone numbers, addresses and the notes of bookings are left out unless “bookings” is true: ask for them only when the person asks for such a detail.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("trips.get.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `trip` | string | The trip's id or name, or enough words of the name to fit only one. Left out: the trip that is on, else the next one. |
| `bookings` | boolean | True to include booking codes, phone numbers, addresses and booking notes. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `today` | string |  |
| `trip` | object |  |
| `trip.id` | string |  |
| `trip.name` | string |  |
| `trip.status` | "now", "ahead", "open", "past" | “now”, “ahead”, “open” (no dates yet) or “past”. |
| `trip.when` | string | In words, like “In 9 days”, “Day 3 of 8” or “Some time in May”. |
| `trip.dates` | string | Like “14 to 21 May”. |
| `trip.from` | string | First day, YYYY-MM-DD. |
| `trip.to` | string | Last day, YYYY-MM-DD. |
| `trip.days` | integer | How many days it has. |
| `trip.places` | string |  |
| `trip.note` | string |  |
| `trip.shared` | object | Only for a trip shared with a workspace or project. Its plan and bookings can only be changed in Trips itself; the packing list is the person's own. |
| `trip.shared.with` | string | Where it is shared. |
| `trip.shared.by` | string | Who shared it. |
| `trip.shared.mine` | boolean | Whether the person shared it. |
| `trip.shared.iGo` | boolean | Whether the person is going. |
| `trip.shared.going` | list of strings | The others who are going. |
| `trip.shared.unread` | boolean | Only its name and dates are known here yet. |
| `days` | list of objects |  |
| `days[].day` | string |  |
| `days[].title` | string | Like “Fri 14 May”. |
| `days[].number` | integer | 1 for the first day. |
| `days[].today` | boolean |  |
| `days[].past` | boolean |  |
| `days[].entries` | list of objects |  |
| `days[].entries[].kind` | "item", "booking" | “item” is a plan item; “booking” is a booking on that day, changed with trips.booking.update.v1. |
| `days[].entries[].id` | string |  |
| `days[].entries[].text` | string |  |
| `days[].entries[].day` | string |  |
| `days[].entries[].time` | string | HH:MM, local to the place. |
| `days[].entries[].note` | string |  |
| `days[].entries[].type` | "flight", "train", "bus", "car", "stay", "ticket", "other" |  |
| `days[].entries[].what` | string | What happens with a booking then, like “Check in” or “Leaves, arrives 12:40”. |
| `days[].entries[].code` | string |  |
| `days[].entries[].place` | string |  |
| `days[].entries[].addedBy` | string | On a shared trip, the teammate who added it. |
| `days[].entries[].open` | boolean | A booking that nobody made yet. |
| `days[].entries[].forYou` | boolean | On a shared trip, for a booking that is only for some: whether it is for the person. |
| `days[].entries[].forOthers` | list of strings | On a shared trip, for a booking that is only for some: the names of the others it is for. |
| `days[].entries[].iSitOut` | boolean | On a shared trip, the user sits it out: it is on the plan for the others. |
| `days[].entries[].sitOut` | list of strings | On a shared trip, the teammates who sit it out. |
| `outside` | list of objects | On the plan with a day that is not one of the trip's. |
| `outside[].kind` | "item", "booking" | “item” is a plan item; “booking” is a booking on that day, changed with trips.booking.update.v1. |
| `outside[].id` | string |  |
| `outside[].text` | string |  |
| `outside[].day` | string |  |
| `outside[].time` | string | HH:MM, local to the place. |
| `outside[].note` | string |  |
| `outside[].type` | "flight", "train", "bus", "car", "stay", "ticket", "other" |  |
| `outside[].what` | string | What happens with a booking then, like “Check in” or “Leaves, arrives 12:40”. |
| `outside[].code` | string |  |
| `outside[].place` | string |  |
| `outside[].addedBy` | string | On a shared trip, the teammate who added it. |
| `outside[].open` | boolean | A booking that nobody made yet. |
| `outside[].forYou` | boolean | On a shared trip, for a booking that is only for some: whether it is for the person. |
| `outside[].forOthers` | list of strings | On a shared trip, for a booking that is only for some: the names of the others it is for. |
| `outside[].iSitOut` | boolean | On a shared trip, the user sits it out: it is on the plan for the others. |
| `outside[].sitOut` | list of strings | On a shared trip, the teammates who sit it out. |
| `ideas` | list of objects | On the plan without a day. On a shared trip, the most wanted first. |
| `ideas[].kind` | "item", "booking" | “item” is a plan item; “booking” is a booking on that day, changed with trips.booking.update.v1. |
| `ideas[].id` | string |  |
| `ideas[].text` | string |  |
| `ideas[].day` | string |  |
| `ideas[].time` | string | HH:MM, local to the place. |
| `ideas[].note` | string |  |
| `ideas[].type` | "flight", "train", "bus", "car", "stay", "ticket", "other" |  |
| `ideas[].what` | string | What happens with a booking then, like “Check in” or “Leaves, arrives 12:40”. |
| `ideas[].code` | string |  |
| `ideas[].place` | string |  |
| `ideas[].addedBy` | string | On a shared trip, the teammate who added it. |
| `ideas[].open` | boolean | A booking that nobody made yet. |
| `ideas[].iWant` | boolean | On a shared trip, the user wants to do it. |
| `ideas[].wants` | list of strings | On a shared trip, the teammates who want to do it. |
| `ideas[].forYou` | boolean | On a shared trip, for a booking that is only for some: whether it is for the person. |
| `ideas[].forOthers` | list of strings | On a shared trip, for a booking that is only for some: the names of the others it is for. |
| `bookings` | list of objects |  |
| `bookings[].id` | string |  |
| `bookings[].type` | "flight", "train", "bus", "car", "stay", "ticket", "other" |  |
| `bookings[].title` | string |  |
| `bookings[].from` | string |  |
| `bookings[].fromTime` | string |  |
| `bookings[].to` | string |  |
| `bookings[].toTime` | string |  |
| `bookings[].code` | string | Only with “bookings”: true. |
| `bookings[].place` | string | Only with “bookings”: true. |
| `bookings[].phone` | string | Only with “bookings”: true. |
| `bookings[].note` | string | Only with “bookings”: true. |
| `bookings[].when` | string | In words, like “Fri 14 May, 10:15 to 12:40”. |
| `bookings[].over` | boolean | Whether it is already past. |
| `bookings[].hasCode` | boolean | Whether a booking code is kept. |
| `bookings[].addedBy` | string | On a shared trip, the teammate who added it. |
| `bookings[].codeWith` | string | On a shared trip, the teammate who has its code and has not shared it. |
| `bookings[].onlyYou` | boolean | On a shared trip, whether its code and phone number are known to the person alone. |
| `bookings[].onlyYours` | "code", "phone" | With onlyYou, when the team knows the other one: which of the two is known to the person alone. |
| `bookings[].who` | string | On a shared trip, who booked it: an id from “people”. |
| `bookings[].open` | boolean | Whether it is still to book: nobody booked it yet. |
| `bookings[].taker` | string | On a shared trip, who will book it while nobody did: an id from “people”. |
| `bookings[].for` | list of strings | On a shared trip, whom it is for: ids from “people”. Left out when it is for everyone who goes. |
| `bookings[].freeSeats` | integer | On a shared trip, for a car whose driver offers seats: how many are left. |
| `packing` | object |  |
| `packing.packed` | integer |  |
| `packing.total` | integer |  |
| `packing.groups` | list of objects |  |
| `packing.groups[].name` | string |  |
| `packing.groups[].items` | list of objects |  |
| `todo` | list of objects | What has to be done before the trip that is neither a booking nor a thing to pack. Left out when there is nothing. |
| `todo[].id` | string |  |
| `todo[].text` | string |  |
| `todo[].day` | string | Do it by this day, YYYY-MM-DD. |
| `todo[].done` | boolean | With “everyone”, whether all of them have done it. |
| `todo[].who` | string | On a shared trip, who does it: an id from “people”. Left out, without “everyone” too: nobody yet. |
| `todo[].everyone` | object | On a shared trip, when everyone who goes does it for themselves: ids from “people”. |
| `todo[].everyone.did` | list of strings | Who has done it. |
| `todo[].everyone.left` | list of strings | Who has not yet. |
| `people` | list of objects | Only for a shared trip: the person first, then the others on it. |
| `people[].id` | string |  |
| `people[].name` | string |  |
| `people[].you` | boolean |  |
| `bring` | list of objects | Only for a shared trip: things that one person brings for everyone. They can only be changed in Trips itself. |
| `bring[].id` | string |  |
| `bring[].name` | string |  |
| `bring[].amount` | integer |  |
| `bring[].packed` | boolean |  |
| `bring[].who` | string | Who brings it: an id from “people”. Left out while nobody does. |
| `dates` | list of objects | On a shared trip that has no dates yet, the ones people suggested. They are answered and picked in Trips itself. |
| `dates[].id` | string |  |
| `dates[].from` | string | First day, YYYY-MM-DD. |
| `dates[].to` | string | Last day, YYYY-MM-DD. |
| `dates[].text` | string | Like “14 to 21 May”. |
| `dates[].days` | integer | How many days that is. |
| `dates[].iCan` | boolean | Whether the user said that they suit. |
| `dates[].can` | list of strings | The others who said that they suit. |
| `dates[].addedBy` | string | The teammate who suggested them. |
| `coming` | object | On a shared trip with dates, read from its bookings: how those who go get there and, once everyone is there, how they get home. Left out while they all go together or nothing is booked for it. |
| `coming.way` | "there", "home" |  |
| `coming.ways` | list of objects | The first to arrive, or to leave, first. |
| `coming.ways[].booking` | string | The id of the booking that says it. |
| `coming.ways[].title` | string |  |
| `coming.ways[].type` | "flight", "train", "bus", "car", "stay", "ticket", "other" |  |
| `coming.ways[].text` | string | Like “Arrives Fri 14 May, 12:40”, local to the place. |
| `coming.ways[].who` | list of strings | Ids from “people”. |
| `coming.ways[].free` | integer | For a car: how many seats are free for others. |
| `coming.ways[].driver` | string | With free seats: whose car it is, an id from “people”. |
| `coming.ways[].fits` | list of strings | With free seats: who has nothing booked, and would have a way with a seat in it. Ids from “people”. The person takes one with “forMe” on that booking. |
| `coming.none` | list of strings | Who has nothing booked for it yet: ids from “people”. |
| `coming.all` | string | When the last of them arrives, once everyone’s time is known. |

## Read the next trip

`trips.next.v1`

Gives the trip that is on or comes next as text: what is still to do before it, its plan from today on, and what is still to pack. Booking codes, phone numbers, addresses and the notes of bookings are never in it, nor what is only for others or what the person sits out on a shared trip. With no trip ahead, count is 0. Use this for a note or a summary of the next trip; for all of it use trips.get.v1.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("trips.next.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `count` | integer | 1, or 0 when no trip is on or coming. |
| `trip` | object |  |
| `trip.id` | string |  |
| `trip.name` | string |  |
| `trip.status` | "now", "ahead", "open", "past" | “now”, “ahead”, “open” (no dates yet) or “past”. |
| `trip.when` | string | In words, like “In 9 days”, “Day 3 of 8” or “Some time in May”. |
| `trip.dates` | string | Like “14 to 21 May”. |
| `trip.from` | string | First day, YYYY-MM-DD. |
| `trip.to` | string | Last day, YYYY-MM-DD. |
| `trip.days` | integer | How many days it has. |
| `trip.places` | string |  |
| `trip.note` | string |  |
| `trip.shared` | object | Only for a trip shared with a workspace or project. Its plan and bookings can only be changed in Trips itself; the packing list is the person's own. |
| `trip.shared.with` | string | Where it is shared. |
| `trip.shared.by` | string | Who shared it. |
| `trip.shared.mine` | boolean | Whether the person shared it. |
| `trip.shared.iGo` | boolean | Whether the person is going. |
| `trip.shared.going` | list of strings | The others who are going. |
| `trip.shared.unread` | boolean | Only its name and dates are known here yet. |
| `daysLeft` | integer | Days from today to its last day. Left out when it has no dates. |
| `text` | string | Like “Tuscany, in 9 days, 14 to 21 May. 3 of 12 packed. 1 thing to do before you go.”. |
| `todo` | string | What is still to do before it, one box to tick on each line. |
| `plan` | string | The plan day by day, then the ideas, as lists. |
| `packing` | string | What is not packed yet, as a list with boxes. |
| `toPack` | integer | How many things are not packed yet. |

## List saved packing lists

`trips.packing.lists.v1`

Lists the packing lists the person saved as their own, and earlier trips whose packing list can be used again.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("trips.packing.lists.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `lists` | list of objects |  |
| `lists[].id` | string |  |
| `lists[].name` | string |  |
| `lists[].count` | integer | How many things are on it. |
| `trips` | list of objects |  |
| `trips[].id` | string |  |
| `trips[].name` | string |  |
| `trips[].dates` | string |  |
| `trips[].count` | integer |  |

## Name trips for a link

`trips.linked.items.v1`

For links between items of different apps: what the trips with these keys are called and when they are, the person's own and the ones that teammates share here, or which trips a few words find. Never a booking, a place or a note. Only Mini's own linking asks this. To find out more, use trips.get.v1.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("trips.linked.items.v1", {});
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

## Export a trip

`trips.export.v1`

Returns one trip as a file: ics for a calendar, with everything that has a day, which trips.import.v1 reads back; or md, a text with the plan, ideas, bookings and packing list. Booking codes, phone numbers and the notes of bookings are left out unless “bookings” is true: ask for them only when the person asks for such a detail. Saves nothing by itself.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("trips.export.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `trip` | string | The trip's id or name, or enough words of the name to fit only one. Left out: the trip that is on, else the next one. |
| `format` | "ics", "md" | ics without it. |
| `bookings` | boolean | True to include booking codes, phone numbers and booking notes. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `name` | string | The trip's name. |
| `text` | string |  |
| `count` | integer | Plan items and bookings in the file. |
| `ideas` | integer | Things without a day, which a calendar file cannot hold. |

## Check a calendar file before importing

`trips.import.preview.v1`

Says what importing a calendar file (.ics) from an airline, a hotel, a travel planner or a calendar would add to a trip, what is already there and what is left out and why. Changes nothing.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("trips.import.preview.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` (needed) | string | The content of the .ics file. Several files can stand one after the other. At most 1000000 characters. |
| `target` | string | Where it goes: a trip's id, “new”, or “new:0” for the first trip the file names. Left out: the trip whose days hold most of it, else a new one. At most 80 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `adds` | integer |  |
| `message` | string |  |
| `sample` | list of list of stringss | The first of what would be added. |
| `notes` | list of strings | What is already here and what does not come along. |
| `leftOut` | integer |  |
| `leftReasons` | list of strings |  |
| `leftRows` | list of objects |  |
| `leftRows[].line` | integer |  |
| `leftRows[].text` | string |  |
| `leftRows[].reason` | string |  |
| `targets` | list of objects | The trips it can go to. |
| `targets[].value` | string |  |
| `targets[].label` | string |  |
| `target` | string | The one it was checked for. |

## See the last import

`trips.import.last.v1`

The last file that was imported and can still be taken back, or null.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("trips.import.last.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `last` | object or null |  |
| `last.id` | string |  |
| `last.name` | string |  |
| `last.trip` | string |  |
| `last.what` | string |  |
| `last.at` | integer |  |

## Add a trip

`trips.add.v1`

Adds a trip with a name and, when known, its first and last day, and in the same call everything the person already said about it: the plan, what is booked or still to book, what to do before it and what to pack. All of it is added, or nothing. It books nothing. Use this when the person is going somewhere and wants to plan it. Give only what they said or asked you to work out.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("trips.add.v1", { name: "Trip" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `name` (needed) | string | What to call it, like “Tuscany”. At most 80 characters. |
| `from` | string | The first day, YYYY-MM-DD. Left out when it is not known yet. |
| `to` | string | The last day, YYYY-MM-DD. Left out: a trip of one day. |
| `when` | string | For a trip without dates, roughly when, like “Some time in May”. At most 80 characters. |
| `places` | string | The places it goes to, like “Florence, Pisa, Lucca”. At most 200 characters. |
| `note` | string | At most 2000 characters. |
| `plan` | list of objects | What is on the plan. |
| `plan[].text` | string | What it is, like “09:30 train to Pisa”. At most 200 characters. |
| `plan[].day` | string | The day, YYYY-MM-DD. Left out: it goes under Ideas. |
| `plan[].time` | string | HH:MM, local to the place, when it is not in the text. |
| `plan[].note` | string | At most 2000 characters. |
| `bookings` | list of objects | Bookings they have, and what is still to book. |
| `bookings[].type` | "flight", "train", "bus", "car", "stay", "ticket", "other" |  |
| `bookings[].title` | string | Like “Hotel Giotto” or “Flight to Pisa”. At most 200 characters. |
| `bookings[].from` | string | The day it starts, YYYY-MM-DD. |
| `bookings[].fromTime` | string | HH:MM as printed, local to that place. Never convert it. |
| `bookings[].to` | string | The day it ends, YYYY-MM-DD. Left out when it is the same day. |
| `bookings[].toTime` | string | HH:MM as printed, local to that place. Never convert it. |
| `bookings[].code` | string | The booking code. At most 80 characters. |
| `bookings[].place` | string | The address or place. At most 200 characters. |
| `bookings[].phone` | string | At most 80 characters. |
| `bookings[].note` | string | At most 2000 characters. |
| `bookings[].bookedBy` | string | Empty when it is still to book. Left out: they have booked it. |
| `todo` | list of objects | Small jobs to do before it, like “Get a visa”. |
| `todo[].text` | string | What to do, in a few words. At most 200 characters. |
| `todo[].day` | string | Do it by this day, YYYY-MM-DD. |
| `packing` | object | What to pack. |
| `packing.items` | list of strings | Things they named, each like “3 socks”. |
| `packing.usual` | boolean | True to add the usual things for its nights. On when nights, weather, plane or extras is given. |
| `packing.nights` | integer | How many nights. Left out: as many as the trip has. 0 to 365. |
| `packing.weather` | "warm", "mixed", "cold" |  |
| `packing.plane` | boolean | Whether they fly. Left out: yes when a flight is among the bookings. |
| `packing.extras` | list of "beach", "hiking", "work", "baby" |  |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `already` | boolean | It was there already, so nothing was added. undo is null then. |
| `trip` | object |  |
| `trip.id` | string |  |
| `trip.name` | string |  |
| `trip.status` | "now", "ahead", "open", "past" | “now”, “ahead”, “open” (no dates yet) or “past”. |
| `trip.when` | string | In words, like “In 9 days”, “Day 3 of 8” or “Some time in May”. |
| `trip.dates` | string | Like “14 to 21 May”. |
| `trip.from` | string | First day, YYYY-MM-DD. |
| `trip.to` | string | Last day, YYYY-MM-DD. |
| `trip.days` | integer | How many days it has. |
| `trip.places` | string |  |
| `trip.note` | string |  |
| `trip.shared` | object | Only for a trip shared with a workspace or project. Its plan and bookings can only be changed in Trips itself; the packing list is the person's own. |
| `trip.shared.with` | string | Where it is shared. |
| `trip.shared.by` | string | Who shared it. |
| `trip.shared.mine` | boolean | Whether the person shared it. |
| `trip.shared.iGo` | boolean | Whether the person is going. |
| `trip.shared.going` | list of strings | The others who are going. |
| `trip.shared.unread` | boolean | Only its name and dates are known here yet. |
| `with` | object | How much of each it starts with. |
| `with.plan` | integer |  |
| `with.bookings` | integer |  |
| `with.todo` | integer |  |
| `with.packing` | integer |  |
| `also` | list of objects | Only for an assistant: what stands in other apps because of this trip, each as a call ready to make once “why” fits what the person asked. |
| `also[].why` | string | What it is, and when to make the call. |
| `also[].action` | string |  |
| `also[].input` | object |  |
| `undo` | object or null | How to take this back: run this action with this input. |

## Change a trip

`trips.update.v1`

Changes a trip's name, dates, places or note. What you leave out stays as it is; an empty text takes it away. New dates move nothing on the plan, and what no longer fits is kept under “outside”, unless movePlan is true. When its days are on their Schedule or its costs in Shared costs, the answer says under “also” what to change there.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("trips.update.v1", { trip: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `trip` (needed) | string | The trip's id or name, or enough words of the name to fit only one. |
| `name` | string | What to call it, like “Tuscany”. At most 80 characters. |
| `from` | string | The first day, YYYY-MM-DD. Left out when it is not known yet. |
| `to` | string | The last day, YYYY-MM-DD. Left out: a trip of one day. |
| `when` | string | For a trip without dates, roughly when, like “Some time in May”. At most 80 characters. |
| `places` | string | The places it goes to, like “Florence, Pisa, Lucca”. At most 200 characters. |
| `note` | string | At most 2000 characters. |
| `movePlan` | boolean | True to move everything along by as many days as the first day moves: the plan, what is still to book and what to do before it. What is booked keeps its dates. |
| `moveOnly` | list of strings | With movePlan, the ids of the only things to move. Left out: everything that can move. |
| `onSchedule` | boolean | For an undo: its days go back on their Schedule, which the change took them off. |
| `expected` | object | For Undo only: what the change left. If it was changed again since, nothing happens. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `trip` | object |  |
| `trip.id` | string |  |
| `trip.name` | string |  |
| `trip.status` | "now", "ahead", "open", "past" | “now”, “ahead”, “open” (no dates yet) or “past”. |
| `trip.when` | string | In words, like “In 9 days”, “Day 3 of 8” or “Some time in May”. |
| `trip.dates` | string | Like “14 to 21 May”. |
| `trip.from` | string | First day, YYYY-MM-DD. |
| `trip.to` | string | Last day, YYYY-MM-DD. |
| `trip.days` | integer | How many days it has. |
| `trip.places` | string |  |
| `trip.note` | string |  |
| `trip.shared` | object | Only for a trip shared with a workspace or project. Its plan and bookings can only be changed in Trips itself; the packing list is the person's own. |
| `trip.shared.with` | string | Where it is shared. |
| `trip.shared.by` | string | Who shared it. |
| `trip.shared.mine` | boolean | Whether the person shared it. |
| `trip.shared.iGo` | boolean | Whether the person is going. |
| `trip.shared.going` | list of strings | The others who are going. |
| `trip.shared.unread` | boolean | Only its name and dates are known here yet. |
| `moved` | integer | How many things went along with the first day. |
| `also` | list of objects | Only for an assistant: what stands in other apps because of this trip, each as a call ready to make once “why” fits what the person asked. |
| `also[].why` | string | What it is, and when to make the call. |
| `also[].action` | string |  |
| `also[].input` | object |  |
| `schedule` | string | What became of the trip's days on the person's Schedule, when they stood there. |
| `undo` | object | How to take this back: run this action with this input. |
| `outside` | list of strings | Bookings that are not on the days of the trip any more, each with its day: what is booked keeps its dates. Tell the person, since only they or the company can move those. |

## Duplicate a trip

`trips.duplicate.v1`

Makes another trip with the same plan, packing list and things to do before it, nothing ticked. Of the bookings only what was still to book comes along. Use this for a trip the person makes again.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("trips.duplicate.v1", { trip: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `trip` (needed) | string | The trip's id or name, or enough words of the name to fit only one. |
| `name` | string | A name for the new one. Left out: the same name. At most 80 characters. |
| `from` | string | Its first day, YYYY-MM-DD; the plan moves along. Left out: the new trip has no dates and its plan becomes ideas. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `trip` | object |  |
| `trip.id` | string |  |
| `trip.name` | string |  |
| `trip.status` | "now", "ahead", "open", "past" | “now”, “ahead”, “open” (no dates yet) or “past”. |
| `trip.when` | string | In words, like “In 9 days”, “Day 3 of 8” or “Some time in May”. |
| `trip.dates` | string | Like “14 to 21 May”. |
| `trip.from` | string | First day, YYYY-MM-DD. |
| `trip.to` | string | Last day, YYYY-MM-DD. |
| `trip.days` | integer | How many days it has. |
| `trip.places` | string |  |
| `trip.note` | string |  |
| `trip.shared` | object | Only for a trip shared with a workspace or project. Its plan and bookings can only be changed in Trips itself; the packing list is the person's own. |
| `trip.shared.with` | string | Where it is shared. |
| `trip.shared.by` | string | Who shared it. |
| `trip.shared.mine` | boolean | Whether the person shared it. |
| `trip.shared.iGo` | boolean | Whether the person is going. |
| `trip.shared.going` | list of strings | The others who are going. |
| `trip.shared.unread` | boolean | Only its name and dates are known here yet. |
| `undo` | object | How to take this back: run this action with this input. |

## Bring back a deleted trip

`trips.restore.v1`

Brings back a trip that was deleted in the last 30 days. Its id is under “deleted” in trips.list.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("trips.restore.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The deleted trip's id. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `trip` | object |  |
| `trip.id` | string |  |
| `trip.name` | string |  |
| `trip.status` | "now", "ahead", "open", "past" | “now”, “ahead”, “open” (no dates yet) or “past”. |
| `trip.when` | string | In words, like “In 9 days”, “Day 3 of 8” or “Some time in May”. |
| `trip.dates` | string | Like “14 to 21 May”. |
| `trip.from` | string | First day, YYYY-MM-DD. |
| `trip.to` | string | Last day, YYYY-MM-DD. |
| `trip.days` | integer | How many days it has. |
| `trip.places` | string |  |
| `trip.note` | string |  |
| `trip.shared` | object | Only for a trip shared with a workspace or project. Its plan and bookings can only be changed in Trips itself; the packing list is the person's own. |
| `trip.shared.with` | string | Where it is shared. |
| `trip.shared.by` | string | Who shared it. |
| `trip.shared.mine` | boolean | Whether the person shared it. |
| `trip.shared.iGo` | boolean | Whether the person is going. |
| `trip.shared.going` | list of strings | The others who are going. |
| `trip.shared.unread` | boolean | Only its name and dates are known here yet. |
| `also` | list of objects | Only for an assistant: what stands in other apps because of this trip, each as a call ready to make once “why” fits what the person asked. |
| `also[].why` | string | What it is, and when to make the call. |
| `also[].action` | string |  |
| `also[].input` | object |  |
| `schedule` | string | What became of the trip's days on the person's Schedule, when they stood there. |
| `undo` | object | How to take this back: run this action with this input. |

## Add to a trip's plan

`trips.plan.add.v1`

Puts one thing on a trip's plan, on a day or, without one, under Ideas. A time at the start of the text is read as its time: “09:30 train to Pisa”. It books nothing.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("trips.plan.add.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `trip` | string | The trip's id or name, or enough words of the name to fit only one. Left out: the trip that is on, else the next one. |
| `text` (needed) | string | What it is, like “09:30 train to Pisa”. At most 200 characters. |
| `day` | string | The day, YYYY-MM-DD. Left out: it goes under Ideas. |
| `time` | string | HH:MM, local to the place, when it is not in the text. |
| `note` | string | At most 2000 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `already` | boolean | It was there already, so nothing was added. undo is null then. |
| `item` | object |  |
| `item.id` | string |  |
| `item.text` | string |  |
| `item.day` | string |  |
| `item.time` | string |  |
| `item.note` | string |  |
| `where` | string | Where it went, like “Fri 14 May” or “Ideas”. |
| `undo` | object or null | How to take this back: run this action with this input. |

## Change something on a plan

`trips.plan.update.v1`

Changes or moves one plan item: its words, day, time or note. An empty day moves it to Ideas. What you leave out stays as it is. Bookings are changed with trips.booking.update.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("trips.plan.update.v1", { item: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `trip` | string | The trip's id or name, or enough words of the name to fit only one. Left out: the trip that is on, else the next one. |
| `item` (needed) | string | The plan item's id, or its words. |
| `text` | string | At most 200 characters. |
| `day` | string | YYYY-MM-DD, or empty for Ideas. |
| `time` | string | HH:MM, or empty for none. |
| `note` | string | At most 2000 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `item` | object |  |
| `item.id` | string |  |
| `item.text` | string |  |
| `item.day` | string |  |
| `item.time` | string |  |
| `item.note` | string |  |
| `where` | string |  |
| `undo` | object | How to take this back: run this action with this input. |

## Add a booking to a trip

`trips.booking.add.v1`

Keeps the details of a booking the person already has: flight, train, bus, car, stay or ticket, with times, code and address. Also notes something that is still to book, like “Hotel in Pisa”, with an empty “bookedBy”. It does not book anything. Give only what they gave you; leave out what you do not know.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("trips.booking.add.v1", { title: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `trip` | string | The trip's id or name, or enough words of the name to fit only one. Left out: the trip that is on, else the next one. |
| `type` | "flight", "train", "bus", "car", "stay", "ticket", "other" |  |
| `title` (needed) | string | Like “Hotel Giotto” or “Flight to Pisa”. At most 200 characters. |
| `from` | string | The day it starts, YYYY-MM-DD. |
| `fromTime` | string | HH:MM as printed, local to that place. Never convert it. |
| `to` | string | The day it ends, YYYY-MM-DD. Left out when it is the same day. |
| `toTime` | string | HH:MM as printed, local to that place. Never convert it. |
| `code` | string | The booking code. At most 80 characters. |
| `place` | string | The address or place. At most 200 characters. |
| `phone` | string | At most 80 characters. |
| `note` | string | At most 2000 characters. |
| `onlyMe` | boolean | On a shared trip: whether the code and phone number stay with the person. True unless they say everyone may see them. |
| `bookedBy` | string | Empty when it is still to book. On a shared trip also who booked it, by their name, or “me”. At most 120 characters. |
| `willBook` | string | On a shared trip, for something still to book: who will do it, by their name, or “me”. Empty for nobody. At most 120 characters. |
| `for` | list of strings | On a shared trip: whom it is for, by their names, or “me”. Left out or empty for everyone who goes. At most 50. |
| `freeSeats` | integer | On a shared trip, for a car: how many seats are free for others, beside those named in “for”. 0 for none. Only as many as the person says. 0 to 20. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `already` | boolean | It was there already, so nothing was added. undo is null then. |
| `booking` | object |  |
| `booking.id` | string |  |
| `booking.type` | "flight", "train", "bus", "car", "stay", "ticket", "other" |  |
| `booking.title` | string |  |
| `booking.from` | string |  |
| `booking.fromTime` | string |  |
| `booking.to` | string |  |
| `booking.toTime` | string |  |
| `booking.when` | string | In words, like “Fri 14 May, 10:15 to 12:40”. |
| `booking.over` | boolean | Whether it is already past. |
| `booking.hasCode` | boolean | Whether a booking code is kept. |
| `booking.addedBy` | string | On a shared trip, the teammate who added it. |
| `booking.codeWith` | string | On a shared trip, the teammate who has its code and has not shared it. |
| `booking.onlyYou` | boolean | On a shared trip, whether its code and phone number are known to the person alone. |
| `booking.onlyYours` | "code", "phone" | With onlyYou, when the team knows the other one: which of the two is known to the person alone. |
| `booking.who` | string | On a shared trip, who booked it: an id from “people”. |
| `booking.open` | boolean | Whether it is still to book: nobody booked it yet. |
| `booking.taker` | string | On a shared trip, who will book it while nobody did: an id from “people”. |
| `booking.for` | list of strings | On a shared trip, whom it is for: ids from “people”. Left out when it is for everyone who goes. |
| `booking.freeSeats` | integer | On a shared trip, for a car whose driver offers seats: how many are left. |
| `undo` | object or null | How to take this back: run this action with this input. |

## Change a booking

`trips.booking.update.v1`

Changes the details kept of a booking. What you leave out stays as it is; an empty text takes it away. Also marks something still to book as booked, with “bookedBy” “me”. Nothing changes at the airline, hotel or shop.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("trips.booking.update.v1", { item: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `trip` | string | The trip's id or name, or enough words of the name to fit only one. Left out: the trip that is on, else the next one. |
| `item` (needed) | string | The booking's id, or its title. |
| `type` | "flight", "train", "bus", "car", "stay", "ticket", "other" |  |
| `title` | string | Like “Hotel Giotto” or “Flight to Pisa”. At most 200 characters. |
| `from` | string | The day it starts, YYYY-MM-DD. |
| `fromTime` | string | HH:MM as printed, local to that place. Never convert it. |
| `to` | string | The day it ends, YYYY-MM-DD. Left out when it is the same day. |
| `toTime` | string | HH:MM as printed, local to that place. Never convert it. |
| `code` | string | The booking code. At most 80 characters. |
| `place` | string | The address or place. At most 200 characters. |
| `phone` | string | At most 80 characters. |
| `note` | string | At most 2000 characters. |
| `onlyMe` | boolean | On a shared trip: whether the code and phone number stay with the person. True unless they say everyone may see them. |
| `bookedBy` | string | Who booked it: “me”, or on a shared trip a name. Empty when it is still to book. At most 120 characters. |
| `willBook` | string | On a shared trip, for something still to book: who will do it, by their name, or “me”. Empty for nobody. At most 120 characters. |
| `instead` | boolean | With willBook: also when somebody else said that they will book it. Only when the person asks for that. |
| `for` | list of strings | On a shared trip: whom it is for, by their names, or “me”. Empty for everyone who goes. At most 50. |
| `freeSeats` | integer | On a shared trip, for a car: how many seats are free for others, beside those named in “for”. 0 for none. Only as many as the person says. 0 to 20. |
| `forMe` | boolean | On a shared trip: true adds the person to those it is for, or gives them a free seat in a car; false takes them off. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `booking` | object |  |
| `booking.id` | string |  |
| `booking.type` | "flight", "train", "bus", "car", "stay", "ticket", "other" |  |
| `booking.title` | string |  |
| `booking.from` | string |  |
| `booking.fromTime` | string |  |
| `booking.to` | string |  |
| `booking.toTime` | string |  |
| `booking.when` | string | In words, like “Fri 14 May, 10:15 to 12:40”. |
| `booking.over` | boolean | Whether it is already past. |
| `booking.hasCode` | boolean | Whether a booking code is kept. |
| `booking.addedBy` | string | On a shared trip, the teammate who added it. |
| `booking.codeWith` | string | On a shared trip, the teammate who has its code and has not shared it. |
| `booking.onlyYou` | boolean | On a shared trip, whether its code and phone number are known to the person alone. |
| `booking.onlyYours` | "code", "phone" | With onlyYou, when the team knows the other one: which of the two is known to the person alone. |
| `booking.who` | string | On a shared trip, who booked it: an id from “people”. |
| `booking.open` | boolean | Whether it is still to book: nobody booked it yet. |
| `booking.taker` | string | On a shared trip, who will book it while nobody did: an id from “people”. |
| `booking.for` | list of strings | On a shared trip, whom it is for: ids from “people”. Left out when it is for everyone who goes. |
| `booking.freeSeats` | integer | On a shared trip, for a car whose driver offers seats: how many are left. |
| `undo` | object | How to take this back: run this action with this input. |

## Add something to do before a trip

`trips.todo.add.v1`

Notes a small job to do before a trip that is neither a booking nor a thing to pack, like “Get a visa” or “Tell the neighbour”. It only notes it. Use trips.booking.add.v1 for something to book and trips.packing.add.v1 for something to pack.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("trips.todo.add.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `trip` | string | The trip's id or name, or enough words of the name to fit only one. Left out: the trip that is on, else the next one. |
| `text` (needed) | string | What to do, in a few words. At most 200 characters. |
| `day` | string | Do it by this day, YYYY-MM-DD. |
| `who` | string | On a shared trip: who does it, by their name, or “me”; “everyone” when everyone who goes does it for themselves, like getting a visa; empty for nobody yet. At most 120 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `already` | boolean | It was there already, so nothing was added. undo is null then. |
| `item` | object |  |
| `item.id` | string |  |
| `item.text` | string |  |
| `item.day` | string | Do it by this day, YYYY-MM-DD. |
| `item.done` | boolean | With “everyone”, whether all of them have done it. |
| `item.who` | string | On a shared trip, who does it: an id from “people”. Left out, without “everyone” too: nobody yet. |
| `item.everyone` | object | On a shared trip, when everyone who goes does it for themselves: ids from “people”. |
| `item.everyone.did` | list of strings | Who has done it. |
| `item.everyone.left` | list of strings | Who has not yet. |
| `undo` | object or null | How to take this back: run this action with this input. |

## Change or tick off something to do before a trip

`trips.todo.update.v1`

Marks a job before a trip as done, or with “done” false as not done, or changes its words, its day or who does it. What you leave out stays as it is. On a shared trip this only works in Trips itself.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("trips.todo.update.v1", { item: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `trip` | string | The trip's id or name, or enough words of the name to fit only one. Left out: the trip that is on, else the next one. |
| `item` (needed) | string | The job's id, or its words. |
| `done` | boolean | True once it is done. |
| `text` | string | At most 200 characters. |
| `day` | string | Do it by this day, YYYY-MM-DD, or empty for no day. |
| `who` | string | On a shared trip: who does it, by their name, or “me”; “everyone” when everyone who goes does it for themselves, like getting a visa; empty for nobody yet. At most 120 characters. |
| `instead` | boolean | True to take it from somebody else who said that they do it. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `item` | object |  |
| `item.id` | string |  |
| `item.text` | string |  |
| `item.day` | string | Do it by this day, YYYY-MM-DD. |
| `item.done` | boolean | With “everyone”, whether all of them have done it. |
| `item.who` | string | On a shared trip, who does it: an id from “people”. Left out, without “everyone” too: nobody yet. |
| `item.everyone` | object | On a shared trip, when everyone who goes does it for themselves: ids from “people”. |
| `item.everyone.did` | list of strings | Who has done it. |
| `item.everyone.left` | list of strings | Who has not yet. |
| `undo` | object | How to take this back: run this action with this input. |

## Add to a packing list

`trips.packing.add.v1`

Adds things to a trip's packing list, each with how many: “3 socks”. What is on the list already is not added twice. Use this when the person says they must not forget something for a trip.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("trips.packing.add.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `trip` | string | The trip's id or name, or enough words of the name to fit only one. Left out: the trip that is on, else the next one. |
| `item` | string | One thing, like “3 socks”. At most 80 characters. |
| `items` | list of strings | Several things at once. At most 99. |
| `group` | string | Like Clothes, Bathroom, Papers and money, Electronics, Medicines or a group of their own. Left out: where the thing usually goes. At most 40 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `added` | list of objects |  |
| `added[].id` | string |  |
| `added[].name` | string |  |
| `added[].amount` | integer |  |
| `added[].group` | string |  |
| `there` | list of strings | What was on the list already. |
| `progress` | object |  |
| `progress.packed` | integer |  |
| `progress.total` | integer |  |
| `undo` | object | How to take this back: run this action with this input. |

## Change a thing on a packing list

`trips.packing.update.v1`

Changes the name, the number or the group of one thing on a packing list.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("trips.packing.update.v1", { item: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `trip` | string | The trip's id or name, or enough words of the name to fit only one. Left out: the trip that is on, else the next one. |
| `item` (needed) | string | The thing's id or name. |
| `name` | string | At most 80 characters. |
| `amount` | integer | 1 to 99. |
| `group` | string | At most 40 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `item` | object |  |
| `item.id` | string |  |
| `item.name` | string |  |
| `item.group` | string |  |
| `item.amount` | integer |  |
| `item.packed` | boolean |  |
| `undo` | object | How to take this back: run this action with this input. |

## Tick things on a packing list

`trips.packing.tick.v1`

Marks things on a packing list as packed, or with “packed” false as not packed. With “all” true and “packed” false everything is open again, for packing to go home.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("trips.packing.tick.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `trip` | string | The trip's id or name, or enough words of the name to fit only one. Left out: the trip that is on, else the next one. |
| `item` | string | One thing's id or name. |
| `items` | list of strings | Several, by name or id. |
| `all` | boolean | Everything on the list. |
| `packed` | boolean | True (the default) for packed, false to take the tick away. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `changed` | list of strings | The things that changed. |
| `progress` | object |  |
| `progress.packed` | integer |  |
| `progress.total` | integer |  |
| `undo` | object or null | How to take this back: run this action with this input. |
| `missing` | list of strings | What was asked for and fits nothing on the list. |

## Start a packing list

`trips.packing.start.v1`

Puts a ready list on a trip's packing list: from a few answers (nights, weather, plane, extras), from another trip, or from a list the person saved. What is there already is not added twice.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("trips.packing.start.v1", { from: "questions" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `trip` | string | The trip's id or name, or enough words of the name to fit only one. Left out: the trip that is on, else the next one. |
| `from` (needed) | "questions", "trip", "list" | Where the list comes from. |
| `nights` | integer | How many nights. Left out: as many as the trip has. 0 to 365. |
| `weather` | "warm", "mixed", "cold" |  |
| `plane` | boolean | Whether they fly. Left out: yes when a flight is among the bookings. |
| `extras` | list of "beach", "hiking", "work", "baby" |  |
| `source` | string | The other trip or the saved list, by id or name. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `added` | integer |  |
| `there` | integer | How many were on the list already. |
| `progress` | object |  |
| `progress.packed` | integer |  |
| `progress.total` | integer |  |
| `undo` | object | How to take this back: run this action with this input. |

## Save a packing list

`trips.packing.save.v1`

Keeps a trip's packing list under a name, to start other trips from. A list with the same name is replaced.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("trips.packing.save.v1", { name: "Trip" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `trip` | string | The trip's id or name, or enough words of the name to fit only one. Left out: the trip that is on, else the next one. |
| `name` (needed) | string | Like “Weekend away”. At most 80 characters. |
| `items` | list of objects | The things to keep, instead of those of a trip. |
| `items[].name` | string |  |
| `items[].group` | string |  |
| `items[].amount` | integer | 1 to 99. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `list` | object |  |
| `list.id` | string |  |
| `list.name` | string |  |
| `list.count` | integer | How many things are on it. |
| `replaced` | boolean | Whether a list of that name was there before. |
| `undo` | object | How to take this back: run this action with this input. |

## Take back a change in a trip

`trips.putback.v1`

Brings back what was changed or taken out of a trip a moment ago. Use it with the input another action gave as its undo.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("trips.putback.v1", { trip: "…", key: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `trip` (needed) | string | The trip's id or name, or enough words of the name to fit only one. |
| `key` (needed) | string | From the undo of the change. |
| `again` | boolean | Make the change again after it was taken back. Only as the undo of that take-back gives it. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `trip` | string |  |
| `undo` | object | How to take this back: run this action with this input. |

## Import a calendar file

`trips.import.v1`

Adds the events of a calendar file (.ics) to a trip as bookings and plan items, or makes a new trip from them. Events that are already there are not added again. Check it first with trips.import.preview.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("trips.import.v1", { text: "Call the plumber" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `text` (needed) | string | The content of the .ics file. Several files can stand one after the other. At most 1000000 characters. |
| `target` | string | Where it goes: a trip's id, “new”, or “new:0” for the first trip the file names. Left out: the trip whose days hold most of it, else a new one. At most 80 characters. |
| `name` | string | The file's name, to show the person. At most 200 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `added` | integer |  |
| `trip` | object |  |
| `trip.id` | string |  |
| `trip.name` | string |  |
| `message` | string |  |
| `undo` | object | How to take this change back: one of Trips's own actions and its input, with what it does. Mini's bar offers it on the person's press. |

## Take back an import

`trips.import.undo.v1`

Removes what one import added, and the trip it made. What the person changed since then stays.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("trips.import.undo.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The import's id, from trips.import.v1 or trips.import.last.v1. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `removed` | integer |  |
| `deletedTrip` | string | The id of a trip that went away with it. |
| `message` | string |  |

## Turn the morning reminder for trips on or off

`trips.reminder.set.v1`

Turns Trips' own morning reminder on or off, and sets its time. It says when a trip is about to start and what is left to pack or do, and on its days how much is planned. Use this when the person asks to be told each morning about their trips. For one reminder at a time they name, use platform.reminder.set.v1. Works only while Mini is open.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("trips.reminder.set.v1", { on: true });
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
| `undo` | object | How to take this back: run this action with this input. |

## Delete a trip

`trips.delete.v1`

Deletes a trip with its plan, bookings and packing list. It can be brought back for 30 days. A shared trip is not deleted: its owner stops sharing it in Trips first. The answer says under “also” what is left of it on their Schedule and in Shared costs.

**Deletes or overwrites something. The person is not asked when your app calls it, unless they made a rule; an agent asks first. Ask on your own screen before you call it.**

```js
const out = await ctx.invoke("trips.delete.v1", { trip: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `trip` (needed) | string | The trip's id or name, or enough words of the name to fit only one. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `deleted` | object |  |
| `deleted.id` | string |  |
| `deleted.name` | string |  |
| `also` | list of objects | Only for an assistant: what stands in other apps because of this trip, each as a call ready to make once “why” fits what the person asked. |
| `also[].why` | string | What it is, and when to make the call. |
| `also[].action` | string |  |
| `also[].input` | object |  |
| `schedule` | string | What became of the trip's days on the person's Schedule, when they stood there. |
| `undo` | object | How to take this back: run this action with this input. |

## Delete a saved packing list

`trips.packing.forget.v1`

Deletes a packing list the person saved. The packing lists of trips stay as they are.

**Deletes or overwrites something. The person is not asked when your app calls it, unless they made a rule; an agent asks first. Ask on your own screen before you call it.**

```js
const out = await ctx.invoke("trips.packing.forget.v1", { list: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `list` (needed) | string | The list's id or name. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `forgotten` | object |  |
| `forgotten.id` | string |  |
| `forgotten.name` | string |  |
| `undo` | object | How to take this back: run this action with this input. |

## Take things out of a trip

`trips.remove.v1`

Takes plan items, bookings, things to pack or things to do before it out of a trip, by their ids from trips.get.v1. The answer says how to bring them back. Taking out a booking cancels nothing.

**Deletes or overwrites something. The person is not asked when your app calls it, unless they made a rule; an agent asks first. Ask on your own screen before you call it.**

```js
const out = await ctx.invoke("trips.remove.v1", { items: [] });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `trip` | string | The trip's id or name, or enough words of the name to fit only one. Left out: the trip that is on, else the next one. |
| `items` (needed) | list of strings | The ids. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `removed` | list of strings | What was taken out. |
| `undo` | object | How to take this back: run this action with this input. |
