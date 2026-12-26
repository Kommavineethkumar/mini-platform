# When an AI model is busy, over its limit or down

A run should not end because a service is busy for a minute, and a chat should not land at another company because of it.
This page says what Mini does, and why. Code: `apps/agent/src/core/backup-model.ts`, `core/loop.ts` (`recoverModelCall`,
`moveTo`, `takePick`), `ui/run/ModelDown.tsx`, `ui/runFailure.ts`, `crates/mini-caps/src/model/{mod,retry}.rs`.

## What a person sees

1. **It waits, and says so.** "Claude Opus 5.6 is busy. Trying again in 12 seconds…" stands where "Working…" stood.
2. **From the second try it offers another model** that is already set up: "Use Claude Sonnet 5.6 instead". Beside the button:
   where the chat then goes, and about what reading it again costs. The others are behind "Other models". The press moves
   the run at once, and the chat stays on that model.
3. **With a backup model chosen, it goes on by itself** and leaves a line in the thread. Settings › Agent › Models › If a model
   is down, or in a bot's own settings. None is chosen for anybody.
4. **When it has to give up** it says why, and when the service takes requests again if it said so. The same button is there. A
   run that had done work offers Continue first, so nothing is done twice.

## What is wrong decides what happens

| Trouble | Same model again | Backup |
| --- | --- | --- |
| `busy`, `limit` (by the minute), `down` | yes, with waits | after the host's own tries |
| `limit` that lasts longer than a wait | no | at once |
| `spent` (no credit, or a cap that was reached) | no | at once, not from the same account |
| `gone` (no such model for this account) | no | at once |
| `key` | no | never: the person has to put it right |
| a request the service calls wrong | no | never: another model would get the same request |

A model that failed rests for three minutes (or as long as its service said, up to 15). New runs with a backup start on the
backup meanwhile. This is kept in memory only.

## Where a chat may go by itself

`backupFor` is the one place that answers. A backup is refused, and the run keeps why (`notUsed`), when:

- the chat's model runs on the person's own computers and the backup does not (`private`). This holds for a bot's own backup
  too: a bot can come from somebody else, with its backup named in it;
- the chat's model comes through the organization's gateway and the backup does not (`org`);
- it is the model that failed, a coding agent, or not there any more; or the trouble is the account's and it is the same account;
- its name fits models of two services: Mini does not guess;
- the host cannot list the models: with nothing to check against, nothing is sent.

Another app can name a backup for a run it starts. It counts only when it is of the same service as the run's model, or is the
person's own backup. Helpers follow the same rules. A quick look-up on a cheaper model goes back to the chat's own model first
(`agent-easy-steps.md`).

A press on "Use X instead" is the person's word for that model, so none of these apply to it.

## What it costs

- A model's stored prompt is of no use to another one. The move is counted as reading the whole chat at the new model's price
  for storing it, shown in the thread and in the run, and held to the run's spending limit before it is spent.
- A call that was refused, or never reached the service, costs nothing. It used to be counted at its estimate: four refused
  calls made a run of $0.0084 read $0.3813, which could use up a spending limit.
- A call that fell silent is still counted, since it may have been answered.
- A chat that is too long for the backup is summarized before it goes there.

## Between the host and the Agent

`model/complete` takes `tellWaits: true` and `maxWaitMs`. The host then sends `{type:"waiting", reason, waitMs, attempt}` before
each wait of its own, and gives up a wait longer than `maxWaitMs`. A refusal's `detail` has `status`, `code`, `outOfCredit`,
`retryAfterMs`, `unreachable` and `attempts`. `model/models` marks a model of the person's own computers or network with
`local: true`, by its address and not its kind.

## Checks

`apps/agent/test/model-down.test.ts` (a stand-in service that fails in nine ways), `model-down-ui.test.tsx`,
`crates/mini-caps/src/tests/model.rs`, `ui/shell/src/pages/settings/runCostsRows.ui.test.ts`.
