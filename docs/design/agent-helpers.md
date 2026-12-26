# Helpers that work at the same time

The agent can hand parts of a job to helpers (`delegate`, `delegate_parallel`; "sub-agents" in the code). Each starts with only
its own task, works with the same tools and limits, and hands back a short report. Up to four work at once.

## When it starts them

The agent decides, by the rule in its instructions (`core/prompt.ts`): a job with separate parts that each take several steps,
one after the other, or long reading and searching. Not for a few look-ups, one change, or a part that needs another part's
result. The table below is why.

## How they stay out of each other's way

Before this, helpers ran one after another unless every one could only read, which in Ask mode was almost never the case, and
two started in the background could write over each other. Now they all start, and `core/shared-work.ts` decides at the call that
would clash:

| What | Rule |
| --- | --- |
| A file or note another helper changed | A write made from an older version is refused, with who changed it. The helper reads it again and makes its change in the new text. The agent that started them is held to the same rule. |
| A change that waits for the person's yes | Nobody else changes that file until they answer. |
| A folder another helper is working in | It is not moved or deleted meanwhile. |
| Commands | One at a time. What a command changed in a file is noticed when another helper is about to write that file. |
| The Browser | One helper at a time, until it ends. |
| An outside agent (Codex, Claude Code) as a helper | It changes files without telling Mini, so it works alone. One that only reads does not wait. |

Not covered: background commands (`bash_background`), and what a command changes in a file no helper has read. A helper with
its own copy of the folder (`isolation: "worktree"`) shares no files, so it does not wait; its branch is merged by hand.

## What they may do and spend

* A helper's mode is the stricter of the run's, its role's and what was asked. It never has an action the run does not have.
* Its questions and requests come to the person in the chat, with its name: Helper "Check the prices" needs your approval.
* It takes a share of what is left of the run's tokens, and its cost counts toward the run's spending limit.
* Stop ends the run and every helper. One that waits for a place never starts.
* A helper may start a helper of its own, one at a time, and no deeper.

## What comes back

At most 4,000 characters (about 600 words) of each report go into the chat; the rest is kept, and the agent reads it with
`read_output` only if it needs it. Before, up to 12,000 went in, and anything longer was lost.

## What the person sees

"3 helpers", then a line for each: what it does in a few words, how it stands, how long it took, and its result. The same names
are over the message box while they work. The model gives the few words (`title`); without them the task is shown.

## What it saves and costs

`EVAL_REPORT=1 npx vitest run test/harness-eval/helpers-eval.test.ts` in `apps/agent` plays the same work through the real loop
in three ways. Chat on Opus 5.6; helpers that only look use Sonnet 5.6 ([easy steps](agent-easy-steps.md)). The clock is
simulated: 2 s to a first word, 60 tokens a second, 0.4 s for a tool.

| Job | Way | Time | Cost | Model calls | Tokens in the chat at the end |
| --- | --- | ---: | ---: | ---: | ---: |
| **Two quick look-ups** (2 parts, 1 page each) | alone, one thing at a time | 11 s | $0.041 | 3 | 6,960 |
|  | alone, several reads at once | 9 s | $0.041 | 2 | 6,960 |
|  | helpers at once | 17 s | $0.053 | 6 | 3,447 |
| **Two short parts** (2 parts, 3 pages each) | alone, one thing at a time | 23 s | $0.095 | 7 | 15,501 |
|  | alone, several reads at once | 15 s | $0.089 | 4 | 15,501 |
|  | helpers at once | 23 s | $0.077 | 10 | 3,447 |
| **Four areas to look through** (4 parts, 6 pages each) | alone, one thing at a time | 74 s | $0.420 | 25 | 54,195 |
|  | alone, several reads at once | 33 s | $0.317 | 7 | 54,187 |
|  | helpers at once | 33 s | $0.217 | 30 | 4,119 |
| **Three separate changes** (3 parts, each reads 4 files, changes 1 and checks it) | alone, one thing at a time | 162 s | $0.423 | 19 | 41,502 |
|  | alone, several reads at once | 134 s | $0.370 | 7 | 41,497 |
|  | helpers at once | 67 s | $0.434 | 23 | 3,720 |

* **Against one thing at a time**, helpers finish a big job of separate parts in less than half the time. Looking costs about
  half, mostly because the helpers use the cheaper model. Changes cost about the same.
* **Against an agent that makes several reads in one reply**, helpers are no faster at looking, and dearer for changes. A model
  can only do that when it knows all the parts at the start.
* **For two quick look-ups** they take longer and cost more. That is the case the instructions rule out.
* The chat ends far smaller each time, so every later message in it costs less. The table does not count that.

These are figures of a script on list prices of 24 December 2026, not a bill. No real model was run, so how well one splits a job
is not measured.
