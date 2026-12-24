# Car and bike: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

For the car, scooter or bike at home: fill-ups and how far a litre goes, work done and what it cost, and which papers run out next. Its id is `dev.mini.vehicles`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [List vehicles and what runs out](#list-vehicles-and-what-runs-out) | Gives the vehicles of the household and everything that runs out for them, next first. | Reads |
| [Look up a vehicle](#look-up-a-vehicle) | Gives everything written down about one vehicle: its fill-ups, work done and papers, with the distance for each litre and the fuel cost for each km or mile where they can be known. | Reads |
| [Name vehicles for a link](#name-vehicles-for-a-link) | For links between items of different apps: what the vehicles with these keys are called, or which vehicles a few words find. | Reads |
| [Add a fill-up](#add-a-fill-up) | Writes down fuel or a charge for a vehicle: what the odometer shows, how much went in and what it cost. | Changes |
| [Add work done](#add-work-done) | Writes down work on a vehicle: a service, tyres, a battery, a repair. | Changes |
| [Add something that runs out](#add-something-that-runs-out) | Keeps the last day of a paper, like insurance, a pollution check, road tax or a licence, or when the next service is due by date or by odometer. | Changes |
| [Add or change a vehicle](#add-or-change-a-vehicle) | Adds a car, scooter or bike, or changes one when an id is given. | Changes |
| [Take back a change](#take-back-a-change) | Brings back what was deleted, or how something was before a change. | Changes |
| [Delete a vehicle or an entry](#delete-a-vehicle-or-an-entry) | Deletes a fill-up, work done, a paper, or a whole vehicle with all of them, by its id. | Deletes |

## List vehicles and what runs out

`vehicles.list.v1`

Gives the vehicles of the household and everything that runs out for them, next first. Use this when the person asks what is due for the car, or whether the insurance is still valid.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("vehicles.list.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `today` | string |  |
| `vehicles` | list of objects |  |
| `vehicles[].id` | string |  |
| `vehicles[].name` | string |  |
| `vehicles[].kind` | "car", "scooter", "bike" |  |
| `vehicles[].distance` | "km", "mi" | Distances are in km or mi. |
| `vehicles[].fuel` | "l", "gal", "kg", "kwh" | What goes in: l, gal, kg or kwh. |
| `vehicles[].currency` | string | Like INR. |
| `coming` | list of objects | Next first. |
| `coming[].id` | string |  |
| `coming[].vehicle` | string | The vehicle's id. |
| `coming[].what` | string |  |
| `coming[].state` | "over", "soon", "later" | “over” when the day or the number has passed, “soon” within 30 days or 1,000 km or miles. |
| `coming[].text` | string | Like “12 days left · 5 Jan”. |

## Look up a vehicle

`vehicles.get.v1`

Gives everything written down about one vehicle: its fill-ups, work done and papers, with the distance for each litre and the fuel cost for each km or mile where they can be known. Use this when the person asks how far it goes on a litre, when the tyres were changed, or what a service cost.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("vehicles.get.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `vehicle` | string | Its name or id. Not needed when there is only one. At most 200 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `today` | string |  |
| `vehicle` | object |  |
| `vehicle.id` | string |  |
| `vehicle.name` | string |  |
| `vehicle.kind` | "car", "scooter", "bike" |  |
| `vehicle.distance` | "km", "mi" | Distances are in km or mi. |
| `vehicle.fuel` | "l", "gal", "kg", "kwh" | What goes in: l, gal, kg or kwh. |
| `vehicle.currency` | string | Like INR. |
| `summary` | string | The figures in one sentence. |
| `odometer` | number | The highest number written down. |
| `economy` | number | Distance for each unit of fuel, only from full tank to full tank. Left out when it is not known. |
| `costPerDistance` | number | Fuel cost for each km or mile. Left out when it is not known. |
| `fills` | list of objects | Newest first. |
| `fills[].id` | string |  |
| `fills[].day` | string |  |
| `fills[].odometer` | number |  |
| `fills[].amount` | number |  |
| `fills[].cost` | number |  |
| `fills[].full` | boolean |  |
| `fills[].missed` | boolean | Fill-ups before this one were not written down. |
| `fills[].economy` | number | Distance for each unit of fuel since the full tank before. |
| `fills[].text` | string |  |
| `works` | list of objects | Newest first. |
| `works[].id` | string |  |
| `works[].what` | string |  |
| `works[].day` | string |  |
| `works[].odometer` | number |  |
| `works[].cost` | number |  |
| `works[].note` | string |  |
| `works[].text` | string |  |
| `papers` | list of objects | Next first. |
| `papers[].id` | string |  |
| `papers[].what` | string |  |
| `papers[].until` | string | The last day. |
| `papers[].atOdometer` | number |  |
| `papers[].state` | "over", "soon", "later" | “over” when the day or the number has passed, “soon” within 30 days or 1,000 km or miles. |
| `papers[].text` | string |  |

## Name vehicles for a link

`vehicles.linked.items.v1`

For links between items of different apps: what the vehicles with these keys are called, or which vehicles a few words find. Only Mini's own linking asks this. To find out more, use vehicles.get.v1.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("vehicles.linked.items.v1", {});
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

## Add a fill-up

`vehicles.fill.v1`

Writes down fuel or a charge for a vehicle: what the odometer shows, how much went in and what it cost. Use this when the person says they filled up. With an id it changes that fill-up, and what is left out stays.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("vehicles.fill.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | Only to change a fill-up: its id. |
| `vehicle` | string | Its name or id. Not needed when there is only one. At most 200 characters. |
| `odometer` | number | What the odometer shows, in the vehicle's own unit. At least 0. |
| `amount` | number | How much went in, in the vehicle's own unit (litres, gallons, kg or kWh) At least 0. |
| `cost` | number | What it cost in all, in the vehicle's currency. At least 0. |
| `full` | boolean | Whether the tank is full now. True when left out. |
| `missed` | boolean | True when fill-ups before this one were not written down. |
| `day` | string | YYYY-MM-DD, “today” or “yesterday”. Today when left out. |
| `without` | list of "cost", "missed" | With “id”: details to take away. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `vehicle` | string | The vehicle's id. |
| `text` | string | What is written down now, in words. |
| `undo` | object | How to take this change back: one of this app's own actions and its input. |

## Add work done

`vehicles.work.v1`

Writes down work on a vehicle: a service, tyres, a battery, a repair. Use this when the person says what was done to it. With an id it changes that entry, and what is left out stays.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("vehicles.work.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | Only to change an entry: its id. |
| `vehicle` | string | Its name or id. Not needed when there is only one. At most 200 characters. |
| `what` | string | Like Service, Tyres or Battery. At most 80 characters. |
| `day` | string | YYYY-MM-DD, “today” or “yesterday”. Today when left out. |
| `odometer` | number | What the odometer showed. At least 0. |
| `cost` | number | In the vehicle's currency. At least 0. |
| `note` | string | Anything worth knowing, like the garage. At most 1000 characters. |
| `without` | list of "odometer", "cost", "note" | With “id”: details to take away. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `vehicle` | string | The vehicle's id. |
| `text` | string | What is written down now, in words. |
| `undo` | object | How to take this change back: one of this app's own actions and its input. |

## Add something that runs out

`vehicles.paper.v1`

Keeps the last day of a paper, like insurance, a pollution check, road tax or a licence, or when the next service is due by date or by odometer. Use this when the person says until when something is valid, or renewed it. With an id it changes that one, and what is left out stays.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("vehicles.paper.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | Only to change one: its id. |
| `vehicle` | string | Its name or id. Not needed when there is only one. At most 200 characters. |
| `what` | string | Like Insurance or Next service. At most 80 characters. |
| `until` | string | The last day, YYYY-MM-DD. |
| `atOdometer` | number | Due when the odometer shows this. At least 0. |
| `without` | list of "until", "atOdometer" | With “id”: details to take away. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `vehicle` | string | The vehicle's id. |
| `text` | string | What is written down now, in words. |
| `undo` | object | How to take this change back: one of this app's own actions and its input. |

## Add or change a vehicle

`vehicles.vehicle.v1`

Adds a car, scooter or bike, or changes one when an id is given. Numbers already written down are never converted to another unit.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("vehicles.vehicle.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string | Only to change a vehicle: its id. |
| `name` | string | Like Swift or Activa. Needed for a new one. At most 80 characters. |
| `kind` | "car", "scooter", "bike" | car when left out. |
| `distance` | "km", "mi" | km when left out. |
| `fuel` | "l", "gal", "kg", "kwh" | l (litres) when left out; kwh for electric. |
| `currency` | string | Three letters, like INR. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `vehicle` | string | The vehicle's id. |
| `text` | string | What is written down now, in words. |
| `undo` | object | How to take this change back: one of this app's own actions and its input. |

## Take back a change

`vehicles.restore.v1`

Brings back what was deleted, or how something was before a change. Use the input that the “undo” of an earlier answer gives.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("vehicles.restore.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | From the “undo” of an answer. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |

## Delete a vehicle or an entry

`vehicles.delete.v1`

Deletes a fill-up, work done, a paper, or a whole vehicle with all of them, by its id. It can be brought back for 30 days with the “undo” of the answer.

**Deletes or overwrites something. The person is not asked when your app calls it, unless they made a rule; an agent asks first. Ask on your own screen before you call it.**

```js
const out = await ctx.invoke("vehicles.delete.v1", { id: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `id` (needed) | string | The id from another answer. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `id` | string |  |
| `vehicle` | string | The vehicle's id. |
| `text` | string | What is written down now, in words. |
| `undo` | object | How to take this change back: one of this app's own actions and its input. |
