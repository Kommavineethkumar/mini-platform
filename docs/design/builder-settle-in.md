# Builder: make it part of your day

An app that was just added can do more than the person knows: remind them, show a widget, answer in Mini's search. All of it was off
until they found a switch, so a new app was opened twice and forgotten. One short step after an app was added offers what it really has.

## What a person sees

The window that says "<app> is ready" goes on with **Make it part of your day**: at most four switches, the most useful first. A
press does it at once and says so, the next press takes it back. **Open <app>** stays the one main button; Done or closing skips it.

| Row | Shown when | A press | Taking it back |
| --- | --- | --- | --- |
| Send me its reminders / Let it work by itself | it has background work that is off and may be turned on | turns it on, as Settings › Background tasks does. The row says what runs and when | turns it off |
| Show its widget on the Dashboard | it has a widget that needs no set-up and is in neither the Dashboard nor the sidebar. Without a Dashboard: in the sidebar | adds it, with a small picture beside the switch | takes off that very tile |
| Let search look in it as I type | it has a `launcher.search`, and the person has neither chosen nor refused it | the launcher's own "Always look in …". The row says that typed words then go to the app | forgets the choice |
| Keep it in the sidebar | it is not in sight there | pins it, and says what moved to All apps | puts the pins back as they were |

Under them, one line: press Ctrl+K (⌘K) and type "Add a customer". It is there when the app has such a command, two names at most.

- **It never comes back by itself.** After an update only what is new in that version is offered: a first widget, a new job.
- **Later**, Publish has **Make it part of your day** for an app that is in this Mini. It opens the same rows in a window of their own.
- An app from a teammate or from a file gets the same step, because Mini's install window is the same one.
- A row Mini could not be asked about is left out. A press that is refused says why under its row, and the switch stays off.

## How it works

| Part | Where |
| --- | --- |
| Which rows, and their words (no DOM) | `ui/shell/src/pages/library/settleInModel.ts` |
| The switches, the picture, the window for later | `ui/shell/src/pages/library/SettleIn.tsx` |
| Where it stands after an install | `LocalDoneDialog` and `ReadyDialog` in `InstallFlow.tsx`, in place of the background offer alone |
| Builder asking for it | `mini.builder.settle` in `ui/shell/src/state/builderHook.ts` |

**Builder cannot do any of it.** It is an app in a frame: it names an app and nothing else. Mini takes the message only from Builder's own frame, for an
app that is here, on and not one of Mini's own. Then Mini reads what the app has from its installed manifest and draws the switches, and the press is in Mini.
So an app cannot turn on its own background work, and nothing is on before a press.

The Dashboard is the only writer of its own layout, so a tile waits in its inbox until the Dashboard is open. A tile that was added, taken back
and added once more meanwhile is there once (`apps/dashboard/src/core/inbox.ts`).

## Limits

- The picture shows what the widget shows now. An app that was never opened has nothing to show yet, so it is the sample from its package.
- Until the Dashboard has been open once after a press, only this window of Mini remembers that the tile waits. After a reload the row can
  be offered again; the Dashboard then still shows one tile.
- Asked for later, the window lists what is off. What is on is changed on the app's page in the Library.
