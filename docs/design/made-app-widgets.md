# A made app on the Dashboard and Home

An app made in Builder that keeps records gets one widget by itself, called `live`. It says what is in the app now, kept up to date while the app is closed, and a press opens it. No line of the app's own code asks for it, so a new app has it from its first version and an older one gets it the next time it is built.

Code: `apps/builder/src/core/app/liveWidget.ts` (what it can show, the manifest, the worker's side). The frame it stands in is Mini's own (CONTRACT.md § 3.7): the app gives data, Mini draws it, and none of the app's page runs for it.

## What it shows

"What matters now" is where it starts. The person can pick something else in the widget's options, and may have the same widget twice with two picks.

| Choice | When there is one | What stands in it |
| --- | --- | --- |
| Open *records* | the table has a stage or a yes/no that says "done" | what is not finished: late ones first, then by date |
| Upcoming *records* | the table has a date | what runs now, then what comes next |
| *Records* by *stage* | the table has a choice of 2 to 12 | how many stand where |
| Newest *records* | always | the last ones added, and who added them in a team |

"What matters now" is the first of these that fits the first table with work to finish. Example records are never counted. A field that says how to reach or pay a person (a phone number, an address, a salary) is left out, because a Dashboard stands open in a room.

## Whose records

* **Alone:** the person's own, from the app's storage on this device.
* **In a team:** the workspace's, once the person uses the shared ones. Somebody who added the app and has nothing of their own in it sees the team's records before they open it.
* It is always read as the person: whoever may not see the records in the app does not see them here, and the card says that they are not shared with them any more. What this device kept is not shown to them either.
* **Offline:** what this device has, with a line that says so.

It only reads. It has no buttons that change anything: a view-only member and a guest see the same card as everybody else who may see the records.

## How it stays fresh

A widget is asked again every minute while it is on screen. The host also brings it forward (within one to ten seconds) when a record changes: when the page saves one on this device (`storage.kv`, keys under `tb:`), and when a teammate changes one (the room `<key>.t-<table>`). Both are in `Hub::touched` (`crates/mini-host/src/widgetrt.rs`). Any other write of an app wakes nothing, so a widget that keeps something for itself cannot call itself in a circle.

## An app with a summary of its own

`window.mini`'s widget convention stays: an app that writes its own summary keeps that widget, and it stands after `live`. An app that keeps no records has only its own.
