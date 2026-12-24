# System Monitor: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

How much memory, processor and disk space Mini itself uses: a sidebar and Dashboard widget and a Diagnostics page in Settings that you can copy for support. It only ever looks at Mini, never at your other programs. Its id is `dev.mini.sysmon`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [Read Mini's resource use](#read-minis-resource-use) | Mini's own processor, memory and disk use right now: totals, the biggest process groups, the size of Mini's folders and a few health numbers. | Reads |
| [Write a diagnostics report](#write-a-diagnostics-report) | A plain-text report for support: versions, operating system, the process groups and the size of Mini's folders. | Reads |
| [Check what Mini takes up](#check-what-mini-takes-up) | Says whether Mini takes more disk space, memory or room for caches than the limits you give, in words and as a count to test. | Reads |
| [Open Mini's cache folder](#open-minis-cache-folder) | Shows the folder that holds Mini's caches in your file manager. | Changes |
| [Clear Mini's caches](#clear-minis-caches) | Deletes the browser caches Mini can download or build again. | Deletes |

## Read Mini's resource use

`sysmon.snapshot.v1`

Mini's own processor, memory and disk use right now: totals, the biggest process groups, the size of Mini's folders and a few health numbers. Only Mini is measured, never other programs.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("sysmon.snapshot.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `cpuPercent` | number |  |
| `memoryBytes` | number |  |
| `diskBytes` | number |  |
| `groups` | list of objects |  |
| `health` | object |  |

## Write a diagnostics report

`sysmon.report.v1`

A plain-text report for support: versions, operating system, the process groups and the size of Mini's folders. It holds no addresses, no file names and no personal data.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("sysmon.report.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `report` | string |  |

## Check what Mini takes up

`sysmon.check.v1`

Says whether Mini takes more disk space, memory or room for caches than the limits you give, in words and as a count to test. Only Mini is measured: free disk space, free memory and the battery are not known here, so a limit for one of those is answered with "could not be checked" and is never counted.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("sysmon.check.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `diskGb` | number | Most disk space Mini may take, in GB. Default 10. |
| `memoryPercent` | number | Most of this computer's memory Mini may take, in percent. Default 50. |
| `cachesGb` | number | Most room for caches Mini can clear, in GB. Default 2. |
| `diskFreeGb` | number | Not measured: comes back in notChecked. |
| `memoryFreePercent` | number | Not measured: comes back in notChecked. |
| `batteryPercent` | number | Not measured: comes back in notChecked. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `ok` | boolean | Mini was measured and is within every limit. |
| `over` | list of objects |  |
| `over[].what` | "disk", "memory", "caches" |  |
| `over[].text` | string |  |
| `count` | number | how many limits Mini is over. |
| `notChecked` | list of strings |  |
| `text` | string |  |

## Open Mini's cache folder

`sysmon.cache.open.v1`

Shows the folder that holds Mini's caches in your file manager.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("sysmon.cache.open.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `opened` | boolean |  |

## Clear Mini's caches

`sysmon.cache.clear.v1`

Deletes the browser caches Mini can download or build again. Sign-ins, history, settings and anything you made are not touched. Caches of an engine that is running are left alone.

**Deletes or overwrites something. The person is not asked when your app calls it, unless they made a rule; an agent asks first. Ask on your own screen before you call it.**

```js
const out = await ctx.invoke("sysmon.cache.clear.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `freedBytes` | number |  |
| `folders` | number |  |
| `skippedRunning` | list of strings |  |
