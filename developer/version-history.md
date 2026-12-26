# Undo and version history (`@mini/sdk/history`)

Your app says which of its records have a past. Mini's kit then gives every one of them: undo and redo, a list of what changed, when and
by whom, a look at an earlier version, and a way to bring back a version or a deleted item. Countdowns and Car and bike use it.

It is for records your app keeps in its own `storage.kv`, one record for each item. For what a team shares in a room, use `@mini/past`
(`usePast`), which works from the room's own stamps.

## 1. Say what is kept

```ts
// src/past.ts
import { keepHistory } from "@mini/sdk/history";

export const past = keepHistory({ app: "com.example.plants", kinds: {   // your id: what is done in your window is "You"
  "plant:": {                                     // every key that starts with this
    kind: "Plant",
    name: (p) => p.name,
    read: readPlant,                              // your own check: a version it cannot read is never put back
    fields: {                                     // the words people read, in this order
      name: { label: "Name" },
      watered: { label: "Watered", say: (day) => (day ? dateText(day) : "") },
      photos: { label: "Photos", say: (all) => all.map((p) => p.title) },   // a list is told by what came and what went
      wifi: { label: "Wi-Fi password", secret: true },                      // never kept
    },
  },
} });
```

A change to a field you leave out is told as "Other details", so nothing changes in silence.

## 2. Write through it

```ts
export default defineWorker<Actions>({
  ...past.actions("plants"),
  async "plants.update.v1"(input, ctx) {
    const key = "plant:" + input.id, was = await stored(ctx, key), now = withFields(was, input);
    const { versions } = await past.change(ctx, [{ key, was, now }]);        // `was: null` adds, `now: null` deletes
    return { plant: now, version: versions[0] };
  },
});
```

`was` is exactly what you read. The item and its past are written in one step that goes through only while the item still is `was`: otherwise
it throws `conflict` and nothing is written. Several items in one call are all written, or none.

Declare the three actions in the manifest, as `apps/countdowns/manifest.json` does: `plants.history.v1` (`"sideEffect": "none"`),
`plants.history.restore.v1` (`"local"`) and `plants.history.forget.v1` (`"destructive"`). The person's assistant can use them too.

You do not say who made a change, and cannot: it is taken from `ctx.actor` and `ctx.task`, which the host fills in. What your own
window asks for is told as "You", so do not write by yourself from a view what the person did not do.

## 3. Show it

```tsx
import { DeletedDialog, HistoryDialog, StepButtons, useSteps } from "@mini/past";

const steps = useSteps({ ns: "plants", place: mini.context.workspace, onDone: (said) => { void reload(); say(said); }, onError: failed });

steps.did(answer.version);                 // after each change; a list of versions is one step
<StepButtons steps={steps} />              // Undo and Redo, there once there is something to take back
<HistoryDialog ns="plants" item={"plant:" + id} title={name} onClose={close} onChanged={(r) => { steps.did(r.undo.input.undo); return reload(); }} />
<DeletedDialog ns="plants" what="plants" onClose={close} onChanged={(r) => { steps.did(r.undo.input.undo); return reload(); }} />
```

Ctrl+Z (⌘Z) and Shift+Ctrl+Z work while no text box and no dialog has the keyboard; a text box keeps its own undo. Steps belong to the
window they were made in. What was done before, or by an assistant, is in the item's history.

## What you can rely on

- **Nothing of now is lost.** Bringing something back is a change like any other: what is there now is a version first, in the same step.
  So it can be undone too, and a restore that fails has changed nothing.
- **A newer change is not written over.** The dialog sends the newest version the person saw. With a newer one, nothing is written and they
  see what changed. Undo takes back only the fields that change touched, and refuses when one of them was changed again since.
- **What was not written through the history is noticed.** If your app, an import or an older version wrote an item by hand, the next change
  keeps that state too, as "Changed without a history entry".
- **It is your app's data.** An item's past is the record `past:<its key>` beside it. Backups, moving to another computer and deleting the
  app's data take it along. Clear earlier versions takes it out for good.

## How much is kept

| | |
| --- | --- |
| Versions of one item | 50, for 90 days, and at most 256 KB together |
| A deleted item | 30 days |
| The whole app | 4 MB. Above that, the items changed longest ago keep only their last two states |
| One state | 100 KB. A larger one is not kept: the list says that it changed, and it is never written over by a restore |

The state an item is in and the one before it always stay. Limits for an item apply at each change, the others once a day.

## More

- `mayPut(ctx, key, item, there)` is asked before something is put back: is there room, is what it belongs to still there. `mayTake(ctx, key)`
  is asked before an undo takes an added item away. Throw the reason, in words for a person.
- `along({ key, was, now })` gives records of your own that must be written in the same step.
- `past.states(ctx, prefix)` lists every kept state. Ask it before you delete a picture that no item shows any more: an earlier version may.
