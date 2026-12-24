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

**Technical details, Save for replay** makes one JSON file on the person's computer, only when they press it. It goes
nowhere by itself. In a checkout of Mini:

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

**What it leaves out.** A saved run holds that run, not the chat around it, the person's memory or their settings. A model
would answer a changed prompt in other words, and a replay can't know them. What a file lacks is listed in it and printed in
the report, for example a long result that was kept only in part, or a message sent while the run was going. An
automatic check that sent the agent back to work is a setting, so a replay ends at the answer before it. Only the tools the run
used are there: a look for more is refused, and a run that kept failing can end a step sooner.

"Replay" in Labs is another thing: it steps back through a chat on the screen.

## Private things

- Passwords, keys, sign-in tokens, and card and account numbers are taken out of the file, the exported trace and the steps on
  the page (`core/redact-run.ts`). A card's last four digits stay, as everywhere in Mini. This goes by how things look: a
  secret that reads like an ordinary word is not caught, and the page says that other words from the run are in the file.
- **Delete details…** takes what the run and its helpers read, wrote and sent out of the record, with the long results kept
  apart and what the automatic checks noted. The answer, the time and the cost stay. The chat still holds what it was told;
  deleting the chat removes that too. Mini's Activity has its own list of what ran. Going back to before that message then says that Mini can't tell what stays.
- A run is kept where the chat is, on the device.

## Files

`src/ui/run/history.ts` (the lines), `src/ui/RunHistory.tsx` (the page and its three buttons), `src/core/run-recording.ts` (the
file), `src/core/redact-run.ts`, `AgentStore.clearRunRecord` in `src/core/store.ts`, `test/harness-eval/replay-run.ts` (the
replay), `tools/replay-agent.mjs`. `test/harness-eval/replay-run.test.ts` does every task and job of `pnpm eval:agent` once,
saves each run and replays it: all but a few have to come out the same.

To read a run from another feature, use the run itself (`AgentStore.getRun`) or `historyOf(run, …)`. `run.cleared` says when
the person deleted its details: its `steps` are then empty on purpose.
