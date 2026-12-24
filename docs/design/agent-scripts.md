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
- `change(tool, input)` writes a change on a list. It does nothing else, and gives nothing back.

The model gets back what the script returns, how many changes were made, and which ones were not and why. If a field was guessed
wrong it also gets the shape of the last thing that was read, so it can mend the script in one go.

## Why a list, and not calls that run at once

A script that changes things as it goes can ask about one thing and then do another. Here it cannot. When the script has ended,
its list is final: entries are copies, so nothing alters them. The list is checked whole against each action's own rules for its
input, and one bad entry means none is done. Then it is shown, and only then is it carried out, in order.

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

- A script cannot use what a change gives back (make a folder, then move files into it by its new id). That takes two scripts, or a
  first step of its own.
- How often a real model reaches for a script, and gets it right the first time, has not been measured. The player writes a good one.
