# Changes across apps, all together or not at all

What the built-in Agent does when one request needs changes in several apps. Code: `apps/agent/src/core/together.ts` (order,
putting back), `core/together-run.ts` (one run of a list), `core/way-back.ts` (what can go back), `ui/TogetherCard.tsx`, and
`crates/mini-host/src/together.rs` (the one question). Contract: `docs/CONTRACT.md` § 4.3. Decision: D167.

## What a person sees

"Plan Lisbon" becomes one card in the chat with every change on a line of its own: what, and in which app. In Ask mode Mini asks
once, for the whole list. Then the changes are made, and the card says so. If one can't be made, Mini puts the others back, and
the card says that too. **Undo all** takes the whole list back later.

What can't be put back, like a sent message, is marked before the yes and done last. It still asks for itself.

## The rules

1. **The list is whole before it starts.** A tool that is not loaded, an input that is wrong, a rule that forbids one change or too
   few steps left: nothing is asked and nothing is changed.
2. **One yes covers what the list showed, and no more.** Full mode shows the list and does not ask. What always asks still asks.
3. **What can go back goes first.** The rest goes last, with whatever is built on it.
4. **One fails, the ones before it go back**, newest first. Also when the person presses Stop, says no to a change that asks for
   itself, or Mini was closed half way (then when the run goes on; until then the card offers Undo all).
5. **Once something has gone out of Mini, the rest stays.** Somebody has been told about it.
6. **Nothing changed since is touched, and nothing is left without what it stands on.** A booking that could not go back keeps its
   trip. What stays is named, with the reason, on the card and to the agent.
7. **Not known is said.** When an app gave no answer, the change is marked "Check it", never "not made". An answer that
   says it did nothing (`ok: false`, or Schedule's `created: false` with a `message`) counts as a change that could not be made.

Mini has no transaction over several apps, so "not at all" is as good as each app's own way back. Two are used, the same two as
everywhere (`core/going-back.ts`): the copy Mini keeps of a file or note, and the action the app named in its answer (`undo`).

## Using it from another feature

- **An app's action that should go back:** answer with `undo: {action, input, title}` (CONTRACT "Undo from the bar"), and give the
  action's `output` in the manifest an `undo` of type `object`. That is all: `core/way-back.ts` reads it there. Without it the list
  says that the change can't be put back, does it last and leaves it.
- **An undo that touches only what the change left:** take an `expected…` in its input and refuse when that is no longer so. When a
  part can't go back, answer with `leftCount` and `text`: the card then shows the text.
- **An action whose id others need** ("add the booking to that trip"): give the answer an `output` schema. The Agent then hears of a
  wrong path (`{{1.trip.id}}`) before anything is changed.
- **A step that made something in a list** has `step.takenBack` once it was put back. Read it wherever you count or list what a run
  changed (`core/replay-world.ts` and `core/going-back.ts` do).
- A list is a tool of the lead run only. Helpers do not have it: they report, and the lead run makes the changes.
