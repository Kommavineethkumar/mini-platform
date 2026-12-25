# "Done" only when the app shows it

How the built-in Agent knows that a change really happened, and how its answer is kept to that. Code:
`apps/agent/src/core/change-held.ts` (did it hold), `core/unresolved.ts` (the words at the end), `core/loop.ts`.

## What a person sees

Nothing, when all is well. When a change did not come out as asked, the agent's answer says so. If it still does not, Mini adds
one line under it, from its own record:

- **Nothing changed:** the app said that it did nothing ("It is not on the list any more").
- **Saved differently from what was asked:** the task is due on the 2nd, not the 20th.
- **Only partly done:** 2 of the files were left out.
- **Not confirmed:** the app did not say whether anything was saved.

The same words go to whoever gets only the text of the answer: `mini ask`, another app, a bot's report, the agent's memory.

## How it is checked, and what it costs

1. **The app's own answer.** Most of Mini's apps answer a change with the item as they saved it. Mini compares that with what was
   sent. This takes no call and no tokens, and says nothing when it matches.
2. **A file is read back by Mini.** After a write, Mini reads the file once and compares it. The model sees only the verdict.
3. **A later look settles it.** When the item reads as asked in any later answer of that app, or a newer change replaced it, the
   doubt is taken off.

4. **A call put right is no failure.** A call that was refused for its input never ran. When the agent then does the same thing with
   the input mended, the refused try is not listed as "not done". Same thing means the same action and the same title, name, path or id.

Only plain contradictions count. A date against a date, a number against a number, a name against other words. What an app reads
in its own way ("1 week" kept as "every week", "me", "8 am") proves nothing, and nothing is said.

A result that does not hold ends with one line for the model that starts with `Mini check:`. At the end of the run, an answer
that passes over it is written once more, once. The same goes for an answer that says it changed something in an app when no call
in the chat did. Both look at English words only; in other languages the line from the record stands alone.

## Where it joins what was there

- **The end check of a plan** (`core/plan-check.ts`): a step whose change did not hold cannot be ticked off without a doubt.
- **"Check the work before finishing"** (`core/ready-hooks.ts`): it is told which changes the apps showed, so the agent reads back
  only the others.
- **Goals and helpers:** a goal is not called met over such a change, and a helper's report names it on its first line.

## For an app's actions

Answer a change with the item as it was saved, under the names of the input's fields. Say `false`, `0` or an empty list, and why in
`note` or `message`, when nothing was changed. Name what was left out in `skipped`, `failed`, `leftOut` or `notReached`.

## What it cannot tell

- Whether the change was the right one. It knows that the task is due on the 20th, not that the person meant the 21st.
- Whether an app that says "sent" really sent it, or saved what it says it saved.
- What a command, a web page or an outside agent did. The first two are looked at by the agent itself as before.
