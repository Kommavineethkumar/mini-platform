# Many small steps in one go

How the built-in Agent does the same thing to many items without a model step for each. Code: `apps/agent/src/core/script.ts`
(the tool, the list), `core/script-engine.ts` (what runs it), `core/script-thread.ts` and `core/script-worker.ts` (its own
thread), `execScript` in `core/loop.ts`, `ScriptSteps` in `ui/parts.tsx`. The language is MoldScript (`ui/moldscript`), which
Moldable's tools are written in.

## What a person sees

"Give every note a title" is one line in the chat that counts as it goes: *Give each note a title · 12 of 50 done*. The line opens
to the whole list, each change by the name of the thing and what is written to it. A change that was made is a step like any
other, with its details and its way back. **The list is complete before the first change is made.**

Where a plan would be shown first (eight or more different things, [agent-plan-first.md](agent-plan-first.md)), the person is
asked once about the list instead: it says more than a plan could. After that each change is asked for, or not, as it always was.

## What the model does

It calls `run_script` with a title and a short script. In the script:

- `await read(tool, input)` gives the result of an action that only looks;
- `change(tool, input)` writes a change on a list. It does nothing else. What it returns is a stand-in for the answer the change will
  have, and one field of it can be handed on whole to a later change:

```js
const folder = change("files.folder.create.v1", { path: "Invoices", ifTaken: "number" });
for (const f of invoices) change("files.move.v1", { path: f.path, to: folder.path });
```

The model gets back what the script returns, how many changes were made, and which ones were not and why. If a field was guessed
wrong it also gets the shape of the last thing that was read, so it can mend the script in one go.

## Why a list, and not calls that run at once

A script that changes things as it goes can ask about one thing and then do another. Here it cannot. When the script has ended,
its list is final: entries are copies, so nothing alters them. The list is checked whole against each action's own rules for its
input, and one bad entry means none is done. Then it is shown, and only then is it carried out, in order.

## What a change gives back

Some values exist only once something has been made: the id of a new task, the name a folder got because the first was taken. A
later change can use such a value (`core/script-later.ts`), and the list still says everything before anything is made:

- **On the list** the value is named by where it comes from: *Move a file · a.pdf · to: the new “Invoices”*. After
  the change was made its line has the real value.
- **Nobody knows it yet, the script included.** Reading it, joining it to a text, comparing it or deciding on it (`if`, `?:`, `||`) is an
  error that says so. So the list never depends on an answer, only a value on it does. A built-in that looks at it by itself, like
  `includes`, can't say so and finds nothing.
- **Checked before the first change:** a field that the answer does not have, a whole answer in place of one value, or a number where a
  text belongs refuses the list, as any bad entry does. For an app that does not say what it answers, this shows only when the value is due.
- **Only a single short value goes on** (a text of up to 512 characters, a number, yes or no).
- **The later change is judged with the real value,** by the rules, the hooks, the app and Mini's own question.
- **Not made means not built on.** What needs a value from a change that failed is not tried, with that as the reason. The rest goes on.
- **No mark in the text.** The places are kept beside the input, so a note that holds the words `{{1.id}}` is only a note.
- **After a restart** the value is taken from the step that was made before Mini was closed. If that was not saved, what builds on it is
  left, and said. A second folder is never made in its place.

Undo goes from the newest change to the oldest, so the files leave the new folder before the folder goes.

## Every rule still holds

Each read and each change goes through `execTool`, the same function a step of the model's own goes through. So for each one:

- the chat's mode, the person's rules and hooks, stop points, Rooms, Customs and the spending limit;
- Mini's own question where the action or the mode calls for one, with "for this task" as ever;
- the guard against other people's words: what was read is fenced for the model, and orders found in it make every later change ask;
- the app's own limits, the record in Activity, and the way back.

The script itself counts as reading, since that is all it can do. What it may not do at all: web pages (the Browser's own tools),
commands (the command sandbox), and the Agent's own memory.

The rest of a list is left alone when the person or a rule says no to one change, when three in a row fail, when the person writes
a new message or stops the task, and when the spending limit is reached. The answer to the model says how many were not tried.

**After a restart** the person is asked what to do, as for any step that was cut off. "Retry" runs the script again. Each change has
a key made from the script's own and what it changes, so the host does not make one twice.

## The engine

MoldScript has its own interpreter: no `eval`, no files, no network, no timers, and no way to a constructor or a prototype. All it
is given is `read` and `change`. Limits: 10 seconds of its own work (waiting for a read does not count), 2 million steps, 200
reads (five at a time), 100 changes, 512 KB for a value.

In a window it runs in a thread of its own, which is ended from outside when it does not stop: a pattern that searches for ever
would otherwise hold the window. In the background there are no such threads, and it runs in the app's worker, which the host
can end.

The command sandbox (PR 1495) was no use here: it runs programs on the computer and has no way to an app's actions, by design.

## What it saves

`EVAL_REPORT=1 pnpm --filter @mini-app/agent exec vitest run test/harness-eval/tasks/script-cost.test.ts`, 24 December 2026. The real
loop and every app's actions, with a scripted player for the model. Cost at 3 and 15 dollars per million tokens. The time is worked
out, not measured: 1.5 seconds for a model to begin a reply and 70 tokens a second.

| Job | Model steps | Cost | Time |
| --- | ---: | ---: | ---: |
| 50 changes, one at a time | 54 | $0.267 | 94 s |
| 50 changes, ten in each reply | 9 | $0.094 | 26 s |
| **50 changes, a script** | **4** | **$0.038** | **8 s** |
| 12 changes, one at a time | 16 | $0.082 | 28 s |
| 12 changes, ten in each reply | 6 | $0.053 | 13 s |
| **12 changes, a script** | **4** | **$0.038** | **8 s** |
| 12 files read and added up, one at a time | 18 | $0.191 | 31 s |
| **12 files read and added up, a script** | **3** | **$0.033** | **7 s** |

Offering the tool costs every other job a little: about 2% each in the task score.

## Not done

- A value from a change can't be part of a longer text (`folder.path + "/2026"`), and a script can't look again after a change.
- How often a real model reaches for a script, and gets it right the first time, has not been measured. The player writes a good one.
