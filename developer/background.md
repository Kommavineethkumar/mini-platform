# Services and background work

A service has no screen. It does its work in the background: when Mini starts, on a schedule, every so often, or when something happens. You declare when in the `background` block of the manifest. Mini starts the work, keeps it within a budget, and shows the person what it does in **Settings › Advanced › Background tasks**.

```json
{
  "kind": "service",
  "entry": { "worker": "worker.js" },
  "actions": [
    { "id": "tidy.run.v1", "title": "Tidy up", "sideEffect": "local", "handler": "worker" }
  ],
  "capabilities": [{ "id": "storage.kv", "reason": "Remember what was tidied" }],
  "background": {
    "triggers": [
      { "id": "boot", "on": "startup", "action": "tidy.run.v1" },
      { "id": "nightly", "on": "schedule", "action": "tidy.run.v1", "schedule": { "daily": "03:00" } },
      { "id": "unlock", "on": "event:session.unlocked", "action": "tidy.run.v1" }
    ],
    "budget": { "timeMs": 30000, "cpuMs": 2000, "memoryMb": 32 }
  }
}
```

`mini app new --kind service` gives you a working one, and `mini app check` tells you what is wrong with the block, naming the field (`background.triggers[1].on`).

## Triggers

Each trigger has an `id` (unique in the package), an `on`, and the `action` to run. The action must be one of your own worker actions. `input` (an object of at most 16 KB) is passed to it. There are at most 16 triggers.

| `on` | Runs | Extra fields |
| --- | --- | --- |
| `startup` | Once each time Mini starts, as soon as the service is on. Turning it off and on again does not repeat it. | none |
| `schedule` | At the times the schedule names, with the same grammar as the `schedule` capability: `every` (`"15m"`, `"2h"`, `"1d"`), `daily` (`"08:30"`, optionally `weekdays` or `days`) or `cron`. Times are the computer's own, daylight saving included, unless you add `tzOffsetMinutes`. | `schedule` |
| `interval` | Again and again, `everySec` seconds after it became runnable (60 to 86400). | `everySec` |
| `event:<type>` | When the event happens. Only the events in the table below. | `minIntervalSec` (1 to 86400, default 10): events closer together than this are dropped |

Missed runs are not made up. If Mini was closed at 03:00, the nightly trigger runs at the next 03:00, not on launch.

A trigger that fires while its previous run is still going is **skipped**, and the skip shows in Activity. Runs of one trigger never overlap.

For an event trigger your action gets `input.event = { type, payload, at }` next to your own `input`. Only the fields listed below arrive, checked for type and size.

## Events you can listen to

| Event | When | Payload | Note |
| --- | --- | --- | --- |
| `app.event` | Your own code sent it: `POST /api/v1/app-events {name, data?}` with your app token (name up to 64 characters, data an object up to 4 KB). | `name`, `data` | Only your app receives it. |
| `schedule.fired`, `schedule.paused` | One of your own schedules ran, or was paused. | schedule id, result | Only your app. |
| `service.exited` | One of your own helper programs stopped. | helper id, exit code | Only your app. |
| `fs.changed` | A file your app watches changed. | path | Only your app. |
| `sidebar.changed` | Your own sidebar entries changed. | none | Only your app. |
| `session.unlocked` | The person unlocked Mini. | none | The install review says so. |

Any other event type fails the install with a message that lists the allowed ones. The list is one registry in the host (`mini_host::events_allowlist`) with a mirror in `@mini/types`; adding an event is a contract change. `network.online` and `download.finished` are reserved: they are accepted by `mini app check` but never fire yet.

## Consent

- A service from outside Mini is **off** after install. The install review says what it will do ("Starts its work each time Mini starts", "Does nothing until you turn it on in Settings › Advanced › Background tasks"), and the person turns it on in Settings › Advanced › Background tasks. A service that is off is inert: no trigger fires, `startup` included.
- A service that comes with Mini follows its manifest default: on, unless it sets `"autoStart": false`.
- An organization can switch third-party services off for everyone with the policy `services.allowThirdParty: false`. They then show as Blocked and cannot be turned on.
- The person can Pause, Resume, **Run now** and Turn off any service. "Pause background work" in the icon menu pauses all of them, and nothing queues. (A durable schedule, the `schedule` capability set with `missed`, is different: it keeps what came due and runs it when the pause ends. See CONTRACT.md § schedule.)

## Budgets

Every run is held to a budget, the same way a widget refresh is. The defaults are 30 seconds of wall time, 2000 ms of processor time and 32 MB of memory; `background.budget` can lower them or raise them up to 600 s, 60 s and 64 MB.

- The first run over its budget slows the service down: its triggers run at most once every 5 minutes.
- The third overrun in a row **pauses** it with the reason "Paused: used too much". Settings › Advanced › Background tasks says what the last run did, and Resume lets it try again.
- Five failed runs in a row pause it too.

A run takes its permissions from `background.capabilities`; leave it out to allow the capabilities in your manifest. Rules and approvals apply as for any action by an app: a run that needs the person's decision ends as pending and never waits.

To read from another app, list `actions.invoke` (in the manifest with the exact `actions`, and in `background.capabilities` when you use it). An action declared `sideEffect: "none"` then answers with the other app's own permissions. One that changes something is held to your run's list, so in practice a background run reads other apps and does not change them.

## Lifetime

A service runs while Mini is running: with windows open, or with none when the person keeps Mini in the background. When Mini quits, it stops. There is no server and no daemon; if you need work to continue while Mini is closed, a service is the wrong tool.

## Testing

Test the action like any worker action (see [Testing](testing.md)): the trigger only decides when it is called. For the trigger itself, `mini app check` validates the block.
