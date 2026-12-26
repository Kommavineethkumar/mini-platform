# Alerts in the top bar (proactive activities)

An **activity** is a live entry in the top band: a download, a timer, a call. [Island activities](sdk-reference.md) are started by your app's code while it runs. A **proactive activity** is different: you *declare* it in the manifest, and Mini starts it for you when something happens, even when your app has no window open. The person stays in charge: they allow it when they add your app, they can mute it, and Do Not Disturb holds it back. They can also turn off all live activities of an app, under "Choose apps" on Mini's page "In progress".

Use it for the few things a person would want to know about while they are somewhere else: a shell that ended, a routine that failed, a download that finished. Do not use it for news, reminders to come back, or anything that happens every minute. The limits below will drop those, and the person will mute you.

## Declare an alert

```json
{
  "actions": [
    { "id": "terminal.start.v1", "title": "Start a session", "sideEffect": "local", "handler": "ui",
      "input": { "type": "object" }, "output": { "type": "object" } }
  ],
  "topbar": {
    "activities": [
      {
        "id": "session-failed",
        "kind": "generic",
        "title": "{title} ended",
        "subtitle": "Exit code {exit}",
        "priority": "high",
        "tint": "warn",
        "privacy": "private",
        "expiresSec": 900,
        "compact": { "icon": "term", "text": "Shell ended: {exit}", "tint": "warn" },
        "expanded": { "body": "A shell that had been running for a while ended with an error.", "rows": [{ "label": "Exit code", "value": "{exit}" }] },
        "actions": [{ "id": "tab", "label": "New tab", "action": "terminal.start.v1" }],
        "triggers": [{ "id": "failed", "on": "app:session.ended", "when": "exit!=0", "minIntervalSec": 60 }]
      }
    ]
  }
}
```

The look is the same as any activity: `kind`, `title`, `subtitle`, `icon`, `tint`, `compact`, `expanded` and up to three `actions`, with the same limits. Text can use `{field}`, which Mini replaces with the event's data when it fires (as plain text, cut to the limit; a missing field is left out).

| Field | Notes |
| --- | --- |
| `id` | Lowercase letters, digits, `.`, `_`, `-`; unique; at most 8 alerts. The person's switches are kept under `<alert>/<trigger>`. |
| `priority` | `low`, `normal`, `high` or `urgent`. **`urgent` is lowered to `high`** unless Mini shipped your app or the person allowed urgent alerts for it. `urgent` is the only priority that comes through Do Not Disturb. |
| `privacy` | `public`, `private` (the default) or `secret`. Decides what shows while Mini is locked or Presenting (below). |
| `expiresSec` | 30 to 28 800, default 900. Mini takes the alert away then. You cannot end it yourself; the person can dismiss it. |
| `actions[].action` | One of **your own** actions. The press runs it as the person, so approvals and rules apply. `input` may use `{field}` in its text. Without `action`, your app gets `command activity.action {id, action}` (and is opened if it was not running). |

An entry you start yourself with `mini.activities.start` (or `notify/activity` in a worker) takes the same two fields: `actions: [{ id: "pause", label: "Pause", action: "timer.pause.v1", input: {} }]`. The press runs that action as the person and opens nothing. Only your own declared actions are accepted, and the button is off while Mini is locked or Presenting. An older Mini ignores the two fields and sends your app `activity.action` instead, so keep an `onAction` handler that runs the same. Add `done: "5 minutes added"` to a button and Mini says that once it worked, with Undo when the action's answer has one.

## Triggers

Each alert has one to six triggers. A trigger says what makes it start.

| `on` | Fires when | Event data for `{field}` and `when` |
| --- | --- | --- |
| `app:<name>` | your app reports it: `mini.activities.trigger(name, data)` | the `data` you sent |
| `schedule` with `"schedule": "<id>"` or `"*"` | one of your own schedules ran | `{id, status, at}`. `status` is `ok`, `error`, `denied` or `pending` |
| `host:<type>` | a host event on the allowlist happened | the event's payload |

Host events are the same short list background services may listen to (`service.exited`, `fs.changed`, `sidebar.changed`, `session.unlocked`, `network.online`, `download.finished`, and your own `app.event`, `schedule.fired`, `schedule.paused`). Anything else is an install error that names the path. `event:<type>` means the same as `host:<type>`.

`when` narrows a trigger to events whose field equals (`status=error`) or does not equal (`exit!=0`) a value, compared as text. `minIntervalSec` (30 to 86 400, default 60) is the least time between two starts of that trigger.

Send an app event from a view:

```ts
await mini.activities.trigger("session.ended", { title: "zsh · work", exit: 1 }, {
  title: "zsh · work ended", priority: "high",   // what an older Mini shows instead (see below)
});
```

`data` is an object of at most 4 KB. A worker cannot send app events (it has no HTTP). The call succeeds whether or not an alert shows: the host decides.

## What Mini holds back

For every matching event Mini checks, in order, and the first rule that applies decides:

1. The organization turned alerts off (`topbar.proactive`).
2. The person **muted** your app, or switched this trigger off.
3. The person did not allow alerts when they added your app.
4. **Do Not Disturb** is on and the alert is not `urgent`.
5. Less than `minIntervalSec` since this trigger last started.
6. The same alert (same alert id, title and subtitle) started three times in ten minutes and the first is still showing: the fourth updates the card to **×4** instead of adding another.
7. More than 6 alerts an hour or 30 a day from your app, or 20 an hour from all apps together.

Counts of what was held back, by reason, are in `GET /api/v1/proactive` (and in Settings > Notifications > Alerts in the top bar). Test with `mini app check`, which reports the alerts, the consent line and what is lowered.

## Who is looking

Alerts are drawn through the same rule as widgets ([privacy levels](top-bar-and-privacy.md)):

| | public | private | secret |
| --- | --- | --- | --- |
| You alone | full | full | full |
| Locked | full, buttons off | "Details hidden", buttons off | "Details hidden", buttons off |
| Presenting | full | "Details hidden", buttons off | "Details hidden", buttons off |

The short `compact` text in the band always shows, so keep it free of anything private (`Shell ended: 1`, not the command). "Details hidden" replaces the title, subtitle, body and rows. Buttons on a card that is not fully shown are switched off, and a press is ignored. Choose `public` only for text that is safe on a shared screen.

## The person's say

When a person adds an app with alerts, the review has one more line: **Can show alerts in the top bar when something happens**, plus the host events you listen to. An update that adds the first trigger asks again. In Settings > Notifications they can mute the app, allow its urgent alerts, switch single triggers off, and turn **Do Not Disturb** on from the bell in the top band. Mini's own apps need no consent line.

## Older versions of Mini

A host from before this feature ignores `topbar.activities` and answers 404 to the app-event call. Pass a `fallback` to `mini.activities.trigger`: on such a host Mini shows it as the single old `notify/island` line (`done`, or `needs` when `priority` is `urgent`) and remembers not to ask again. Without a `fallback` it shows nothing and does not throw. Triggers on schedules and host events do nothing on an old host, which is the right failure.

Reference: CONTRACT § 3.11 "Proactive activities".
