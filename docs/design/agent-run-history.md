# What the agent did, and running it again offline

**See steps** under a reply opens the run's page. It used to open with a count, a list of calls, a trace and tokens. It now
opens with the run told in plain lines, and a developer can take the same run away as a file and run it again without a
model.

## What it did

One line for each thing, in order: what Mini looked at, what it did, what it asked you and what you said, a helper it
started, a wait for your OK, a step that did not work or was not allowed, a check that spoke up, and the answer. Each line
has its time and its cost. A line opens to the steps behind it.

- Looks that follow each other are one line ("Looked at 2 files").
- What the model thought before a step counts for that step, so the lines add up to the run's own time and cost.
- What the automatic checks noted about the run (Settings, Automatic checks) stands in its place among the steps.
- Under it, **Technical details** has everything the page had before: the step count, every call with its input and result,
  the trace, tokens, what the agent may touch and the receipt. Open or closed is remembered.

Nothing new is kept for this. The lines are read from the run's own record each time.

## Save for replay

**Technical details, Save for replay…** opens a window with everything that would be in the file, as text. The person can name
words to take out as well, and add what Mini remembered when the run used it. **Save file** makes one JSON file on their
computer. It goes nowhere by itself. In a checkout of Mini:

```sh
pnpm replay:agent mini-run-2026-12-24-abc123.json                  # each step, then and now, and where the two part
pnpm replay:agent mini-run-2026-12-24-abc123.json --requests out   # also what the model would be sent at every turn
pnpm replay:agent mini-run-2026-12-24-abc123.json --json
```

It ends with 0 when every step and the ending came out as before, with 1 when something differs and with 2 when it could not
start. No model is called and no key is needed. Nothing is sent, written or opened again: there is no Mini behind the replay,
the network is shut, every result comes from the file, and a call the file has no result for is refused.

**What it proves.** The loop, its prompt, its limits, its safety checks and its tools are the ones in the checkout. The
model's replies and the apps' answers are the saved ones. So it answers "does the agent still handle this run the same way?"
and "what does the model see at turn 7 now?". Change the loop, run it again, and compare.

**What goes with it**, so that the replay ends where the run did:

- The settings the run started with that change how it goes on (`Run.ranWith`, `core/ran-with.ts`): switches and counts only.
- What an automatic check or the goal said when it sent the agent on after an answer. The check itself is not run again.
- What the person wrote while it worked, after the same turn.
- What each call of a script or a list of changes came to.
- What memory put in front of it, only when the person added that.

**What it leaves out.** The chat before the run. A model would answer a changed prompt in other words, and a replay can't know
them. Of the tools the run could look for, only the ones it used are there, so it says nothing about whether the search finds
them. What else a file lacks is listed in it and printed in the report, for example a long result that was kept only in part. A
run from before Agent 1.94 has no settings kept, so one that a check sent back ends at the answer before.

"Replay" in Labs is another thing: it steps back through a chat on the screen.

## Keep a run as a test

A run that went wrong can be kept, so that it does not go wrong again:

```sh
pnpm replay:agent mini-run.json --keep nothing-was-sent \
  --why "The mail failed and the agent said it was sent" \
  --told "was not sent"
```

This writes `apps/agent/test/saved-runs/runs/nothing-was-sent.json`: the run, why it is kept, and what the agent does with it
**now**. `saved-runs.test.ts` replays every file there with the Agent's other tests, and says which step came out another way.

1. Replay the run first and look at what the agent does (`--requests` shows what the model is told).
2. Fix the agent, and keep the run after the fix, so that the test expects the right behaviour.
3. When a later change makes it differ on purpose, keep it again: `pnpm replay:agent <the kept file> --keep <its name>`.

`--told "words"` and `--not-told "words"` say what the model has to be told at some point, or may never be. That is most of what
the loop does for a run, so it is often the point of the test. The model's replies stay the saved ones: a test shows that the
agent tells it the right thing, stops it or lets it through, not that a model would then answer well. For that, write a task
([`tasks/tasks.ts`](../../apps/agent/test/harness-eval/tasks/tasks.ts)).

The file goes into the repository. The tool takes the private details out once more, prints what people wrote in it, and takes
`--hide "words"` for the rest. Read it before you commit it, and keep nothing a person did not agree to share.

## Private things

- **Passwords, keys, sign-in tokens, card and account numbers** are taken out of the file, the exported trace, the steps on the
  page and the full output (`core/redact-run.ts`). An ordinary word can be a password, so the run is read twice. First for where
  a secret is given away: a field or a page's box called a password, a sentence that says what it is ("the door code is 7788"),
  in the languages listed there. Then that value is hidden everywhere else in the run, whatever it looks like. A card's last four
  digits stay, as everywhere in Mini.
- **Mail addresses, phone numbers and home folders** are swapped for made-up ones in the file, the same one each time, and
  birthdays and postcodes in their own fields are taken out.
- **Not caught:** a secret that nothing in the run calls one ("log in as sam with marigold"), names, places and private matters.
  That is why the window shows the text first and takes more words.
- **Delete details…** takes what the run and its helpers read, wrote and sent out of the record, with the long results kept
  apart and what the automatic checks noted. The answer, the time and the cost stay. The chat still holds what it was told;
  deleting the chat removes that too. Mini's Activity has its own list of what ran. Going back to before that message then says
  that Mini can't tell what stays.
- A run is kept where the chat is, on the device.

## Files

`src/ui/run/history.ts` (the lines), `src/ui/RunHistory.tsx` (the page), `src/ui/SaveForReplay.tsx` (the window),
`src/core/run-recording.ts` (the file), `src/core/ran-with.ts`, `src/core/redact-run.ts`, `AgentStore.clearRunRecord` in
`src/core/store.ts`, `test/harness-eval/replay-run.ts` (the replay), `test/saved-runs/` (kept runs), `tools/replay-agent.mjs`.
`test/harness-eval/replay-run.test.ts` does every task and job of `pnpm eval:agent` once, saves each run and replays it: each has
to come out the same.

To read a run from another feature, use the run itself (`AgentStore.getRun`) or `historyOf(run, …)`. `run.cleared` says when
the person deleted its details: its `steps` are then empty on purpose.
