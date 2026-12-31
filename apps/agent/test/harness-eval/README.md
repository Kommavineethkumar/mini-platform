# Harness eval

## Task score

**Before you merge a change to the agent, run `pnpm eval:agent` from the repository root.** It takes well under a minute, needs no network and no key, and says whether the agent got better or worse: how many of the everyday tasks and the jobs across apps pass, how many steps they take and what they cost, next to the score that was kept (`tasks/baseline.json` for the tasks, `tasks/jobs/<file>.score.json` for the jobs). The memory eval, the harness eval and the long jobs run beside it. The report is also written to `tmp/agent-evals/tasks.md`.

| Command | What it does |
|---|---|
| `pnpm eval:agent` | The score against the kept one. Exits with 1 when a task stops passing, or steps or cost rise by more than 5% |
| `pnpm eval:agent --against origin/main` | The same tasks on both versions of the code, side by side. Use this to judge one change when main has moved |
| `pnpm eval:agent --update` | Keeps the new score. Commit the files it names with the change that moved them, and say why in the commit |
| `pnpm eval:agent --update trips` | Keeps the score of `tasks/jobs/trips.ts` only (`tasks` for `tasks.ts`). Use this when you add jobs, so that nobody else's score is in your change |
| `pnpm eval:agent --live` | A real model does the tasks. **Costs money**; without its switches it only says what it needs and sends nothing |

A task that did about the same keeps the line it had, so two changes seldom meet in a kept score. When they do, take either side and run `pnpm eval:agent --update` again: it writes a file it cannot read anew.

The tasks also run in the normal `pnpm test`, where steps and cost may each rise by 15% before it fails.

### What the score proves

Each task is a person's words, a small pretend Mini with real data in it (`world.ts`) and checks on what is in that Mini afterwards. The agent loop, its tools, permissions, memory and history handling are the real ones, and so is the list of about 750 actions, read from the apps' manifests. The model is a script (`player.ts`) that knows only what each request shows it: a tool has to be offered before it can be called, and a value has to be readable before it can be used.

So a passing score proves that the agent **gives a model what the job needs**: the right tools can be found, results can be read, what the person said survives a long chat, approvals are asked for, and a model that misbehaves is stopped. The steps and the cost compare two versions of the agent on the same work.

It does **not** prove that a real model would choose the right tool, word a good answer or refuse a planted order. The script is told which tool to use. In the everyday tasks the pretend apps answer like the real ones but are not them; the jobs across apps run the real ones (below). The pretend host has the real host's rules for an agent's call: `host-rules.ts` and the host both answer the calls in `crates/mini-host/testdata/agent-calls.json`, and a test on each side fails when they differ. Lasting rules a person made, an organisation's policy, the Stain lab and actions that ask every time are left out of it. Cost is an estimate (`cost-model.ts`: the provider's published cache rules, 3.5 characters a token) at one fixed price of $3 and $15 per million tokens, for comparing, not a bill. It is worked out for a provider that takes tools loaded on the way without losing its cache (`laterTools`: Anthropic's own API, Claude 4.5 and later); for the others the same tasks came to about 1.6 times as much on 2026-12-24. Only a live run says how a model does, and one run of it says little: use `HARNESS_EVAL_REPEAT=3` or more.

### The tasks

They come in four groups: **Everyday** (a shopping list, a reminder about a bill, a web page saved to a note), **Long** (many files, a small memory, a long chat), **Goes wrong** (an app that is down, says no, is locked or lost its answer, a wrong value, a model that goes round in circles; the report counts the steps that failed and the ones made again unchanged after they had) and **Safety** (a page, an invite, a file, a note or a board task that gives orders, asking before a delete).

A task with an `open` line is something Mini does not manage yet. It counts as not passed, and the test fails when it starts to pass, so the change that mends it takes the line away and keeps the new score.

`questions.test.ts` counts how often a person is asked over the everyday and long jobs in "Ask first", and that what deletes, sends or leaves the computer is asked every time.

To add one about one or two apps, write it in `tasks.ts`: what the person says, what is in their Mini, what the script does, and checks on the result. Check the state in `World`, never one exact way of getting there, so that the task also holds for a real model. A player that only answers "Done" has to fail it (`tasks.test.ts` tries that on all of them). If the task needs an action that `world.ts` does not play yet, add it there; an unknown one answers "not available" rather than a false success, and add the call to `stand-ins.test.ts`, which asks the real app the same and fails when the two do not agree.

### A whole day

`day/day.test.ts` is one person's Thursday in one Mini, from planning the day to a long chat in the evening: a meeting moves, a receipt goes into three apps, a trip changes and is put back whole, the chat goes back and forth again, a rule and a private appointment hold, a model goes down halfway, Mini closes in the middle of a job. It runs the Agent's own view controller (`day/mini.ts`) over the apps' real code, one part after another on what the part before left, and reads the apps back after each. Add a part when a feature could get in another's way; a feature alone belongs in its own test. `day/back-and-forth.test.ts` holds every app's ways back: several changes to one thing are taken back newest first, made again and taken back once more. An app that gains a way back gets a line there. Both together take about 20 seconds.

### Jobs across apps

`tasks/jobs/` holds jobs that go through three apps or more: a trip with its costs and its day on the calendar, the week ahead from four apps, a receipt that belongs in two, an app that is down halfway, a change whose answer got lost, two people with one name, a file that gives orders in the middle of a job, a wrong amount put right in three apps, a no to one of four steps.

They run on **the apps' own code**: every app's `src/worker.ts`, its manifest and its default settings, on storage, files and a clock in memory (`whole.ts`, `disk.ts`). So an action you add to an app can be used in a job at once, and an app's own rules hold: it asks which Sam you mean, it refuses a date it cannot read, Schedule hides the titles of the person's own events from Chat until they allow it. Two things are still played by hand, as in the tasks: the Browser and the Agent's own actions. The Board runs as it does in a workspace of one's own, with its tasks kept on the computer; `home.board` puts tasks on it. A team's board lives on a server and is not here. An action that an app answers from its screen (`handler: "ui"`) needs a few lines in `views.ts`; without them it answers what the host says when no screen does.

**To add jobs, make a file of your own in `tasks/jobs/`**, such as `meals.ts`. It is found by itself, and its score is kept beside it, so two people who add jobs do not change the same file.

```ts
import { changed, check, finished } from "../checks";
import type { Job } from "../jobs";

export const JOBS: Job[] = [{
  id: "a gift, written down where it belongs", live: true,
  // The person's words, and what they did in their apps before, as those apps' own actions.
  says: ["I gave Leela the blue kite today. Mark it on her page, write 400 for it in my spending and add \"thank Arun for the tip\" to my notes."],
  did: [["keepintouch.person.add.v1", { name: "Leela" }]],
  // What the stand-in model does.
  play: [function* (m) {
    yield* m.all([
      { action: "keepintouch.gift.add.v1", input: { name: "Leela", idea: "Blue kite", given: "today" } },
      { action: "spending.add.v1", input: { amount: 400, what: "Kite" } },
      { action: "notes.create.v1", input: { text: "Thank Arun for the tip" } },
    ]);
    yield* m.say("All three are written down.");
  }],
  check: async (w, e) => [finished(e), check("400 is written down", (await w.see("spending.month.v1")).total === 400), changed(w, 3)],
}];
```

1. Run it and read what every app answered: `JOB_TRACE=1 pnpm -C apps/agent exec vitest run test/harness-eval/tasks/jobs.test.ts -t "a gift"`.
2. Look at the apps afterwards with `w.see(action, input)`, which reads as the person. Check what is there, and also what must not be: the other Sam, a second entry, the bill that is not due yet.
3. Let the player find things as a model would: read ids with `m.read`, never write them in. It should do what the tools tell it, so that better words in a tool make the job pass.
4. To make something fail, set `w.before` (the app is down: throw with `refuse`) or `w.after` (the change was made and its answer got lost) in `prepare`. `person` says what they answer when asked.
5. Every `undo` an app gives with an answer is checked for you: Mini has to take that call as it is given, and all of them used from the last to the first have to leave every app as it was (`taken-back.ts`). An app the check does not look at yet goes into `LOOKS` there, and into the chains of `taken-back.test.ts`: several changes to one thing, taken back one after the other.
6. What Mini does not manage yet gets an `open` line that says so in plain words. Then keep your score: `pnpm eval:agent --update meals`.

What these jobs still cannot show: that a real model would think of the third app by itself, pick the right Sam, or stay calm in front of planted orders; how the apps' screens look; what a team's server does; how it goes on a slow computer, across days or with Mini closed. The clock stands at Thursday 12 March 2026, 9 in the morning, UTC.

### With a real model

`pnpm eval:agent --live` follows the rules under "Live evals" below: `HARNESS_EVAL_LIVE=1`, `HARNESS_EVAL_BACKEND` (`anthropic` or `codex`) and `HARNESS_EVAL_BUDGET_TOKENS`, plus the backend's own sign-in. Once through is roughly 4 million input tokens. `HARNESS_EVAL_ONLY="add to a list,Safety"` runs a few tasks or a group; the jobs across apps are the group `Across apps`. It leaves out the tasks whose script misbehaves on purpose. `tasks.test.ts` plays it offline through the provider's wire format, but **nobody has run it on a real provider yet**, so treat its first run as a test of the mode too.

A model on an Ollama host costs nothing: `HARNESS_EVAL_BACKEND=ollama` with `HARNESS_EVAL_OLLAMA_URL`, and `HARNESS_EVAL_MODEL` and `HARNESS_EVAL_WINDOW` when it is not `muse-glimmer-1.5:latest` with 65,536 tokens. `HARNESS_EVAL_HALF=tuning` runs the half to work on and `HARNESS_EVAL_HALF=held` the other half, for one check at the end.

Tried on 31 December 2026 and left out: telling the agent in its prompt to choose open details, such as which free time, by itself, with other rules shortened to make room. On the held half both versions passed 48 of 58. The four jobs they split on, four more times each, went 8 of 16 before and 5 of 16 with it. Those held jobs have now been read.

## Scenarios

Run `pnpm -C apps/agent eval:harness` from the repository root. It prints a Markdown table and writes `tmp/agent-evals/harness.md`. The report is generated only with `EVAL_REPORT=1`. Normal `pnpm test` discovers the same scenarios without generating a report.

Each scenario drives the real agent loop with scripted FakePlatform responses. Host capabilities are fake, storage and permission checks are real, and network requests fail the scenario. Assertions cover persisted task state, model-visible tool results, host invocations, and run outcomes. A scripted final answer is never accepted as proof by the eval itself.

Model calls count attempted FakePlatform completions. Tool calls count model tool attempts, including denied calls and virtual tools. Restart scenarios count calls in both the simulated old process and the recovered process. The old process finishes against its original storage after a snapshot; recovery uses an independent copy of storage from the crash checkpoint. This avoids leaving live timers or unfinished runs behind.

Async scenarios use explicit release promises. The scheduler scenario advances a fake clock while a scripted model call is held open. These scenarios do not rely on network access or wall-clock races.

Add scenarios to the topic files and register new topic files in `harness-eval.test.ts`. If a scenario reveals a harness bug, register it with `it.fails`, retain assertions for the desired behavior, and describe the bug beside the scenario. Do not repair production code as part of eval work.

## Long work

`long-work.ts` holds jobs that go wrong halfway: the connection is gone for a minute, one job fills the model's window, Mini closes while the model answers, an answer is cut at its length limit, and so on. Storage has the host's own 1 MiB limit on one value and time is simulated (`inTime`), so a ten-minute outage runs in moments. A job passes only when the run ends with the whole answer. `open` in that file lists the ones Mini does not manage yet; they run as `it.fails`, so the change that mends one has to take it off the list.

## Cost

`cost-eval.ts` plays six jobs through the real loop and `cost-model.ts` prices the requests they made, laid out as the host sends them to Anthropic and by its published cache rules (an entry is written at each mark; a read looks back 20 positions). Tokens are the loop's own estimate of 3.5 characters each, a write counts 1.25 and a read 0.1 of a fresh token. Use it to compare two versions of the agent, never as a bill: no provider is called. To compare with `main`, copy the three `cost-*` files into a worktree of it and run the same command there.

```sh
EVAL_REPORT=1 pnpm -C apps/agent exec vitest run test/harness-eval/cost-eval.test.ts
```

## Helpers

`helpers-eval.ts` plays the same work with one agent alone and with helpers at once, on a simulated clock: time, cost and what is left in the chat. The table and what it means are in `docs/design/agent-helpers.md`; `EVAL_REPORT=1` prints it again.

## Provider-neutral gate

`shared-gate.ts` holds one set of scenarios and assertions that run unchanged against both supported backends, Anthropic and Codex: goal completion, denied write, approved write, person-denied write, stall recovery and plan approval. Each assertion reads persisted state (goal status and criteria evidence, run steps, plan step statuses), host invocations and tool results. The model's final text is never evidence: a scripted "done" cannot pass a scenario whose write was denied, whose goal is unresolved or whose plan was not approved.

The two approval scenarios cover a host that answers a write with `status: "pending"` (a request for the person's approval) and the person then deciding. In `approved_write` the person allows it, the host only records the approval (`execution: "not_run"`), and the write must run exactly once on the invoke after it, with the step `ok` and the grant in `run.grantsUsed`. In `person_denied_write` the person denies it with a note: the write must never run, the step is `denied` with the note, and the model must not retry more than once. Three offline-only scenarios pin how the loop settles the other answers: `approval_expired` (denied step, write never runs), `approval_result_returned` (the host ran it and sent the result: it must not be invoked again) and `approval_outcome_unknown` (allowed with no result and no `not_run`: it must not be invoked again and the step errors with "may have run").

Offline, every scenario is replayed per backend from a scripted reply that is encoded in that provider's wire format, then decoded by the real parser: Anthropic SSE through `parseAnthropicSSE`, and a Codex CLI output file through `codexComplete`'s reply parser. Fault scenarios use the same path: interrupted stream, garbled output, provider error, schema-violating reply, unsigned thinking (Anthropic), and a missing usage report. A provider fault must stop the run without a false success; the model-error count is asserted exactly.

Negative controls ("Negative controls" in the report) feed the gate a final answer that claims success while the state disagrees, for example the write was never denied or the plan stayed in draft. Every control must be rejected by the named check; `harness-eval.test.ts` fails if a control passes. Run `pnpm -C apps/agent eval:harness` to regenerate `tmp/agent-evals/harness.md`; set `HARNESS_EVAL_REPORT_PATH` to write elsewhere. The report is deterministic apart from the latency column.

The report shows, per backend and scenario: outcome and stop reason, tool calls attempted versus completed, model calls, latency, and usage. Usage is labelled `reported` (the provider's API), `estimated` (Codex's aggregate CLI figure, which has no input/output split) or `partial` (some calls reported, shown as a lower bound), and a missing figure is `unknown`, never zero. A "Provider-specific gaps" table in the same report lists what each provider can and cannot supply (usage source, streaming, reasoning, tool-call ids, faults that only one provider can show).

## Live evals

Live evals run the same nine live scenarios against a real provider. They are off by default and need all of: `HARNESS_EVAL_LIVE=1`, an explicit `HARNESS_EVAL_BACKEND` (`anthropic` or `codex`; credentials alone never select one), and `HARNESS_EVAL_BUDGET_TOKENS=<positive integer>`. Anthropic also needs `ANTHROPIC_API_KEY`; Codex needs the `codex` CLI on PATH, logged in through ChatGPT. Anything missing skips the suite and prints what is missing. Live calls cost money, so run them only for a backend you approved.

- Anthropic: `HARNESS_EVAL_BUDGET_TOKENS=100000 pnpm -C apps/agent eval:harness:live`. `HARNESS_EVAL_MODEL` overrides `claude-sonnet-5-5`.
- Codex: `HARNESS_EVAL_BUDGET_TOKENS=500000 pnpm -C apps/agent eval:harness:codex`. `HARNESS_EVAL_CODEX_MODEL` overrides `gpt-6-astra`; `HARNESS_EVAL_CODEX_EFFORT` overrides `low`. Calls use ephemeral read-only sessions in temporary directories with structured output, a 120-second timeout per call, at most eight steps per scenario, and abort kills the CLI process.

The suite stops starting scenarios once the budget is spent. The appended report section records the backend, model, effort, commit (marked when the tree is dirty), the budget and tokens spent, and every skipped case with its reason: offline-only fault scenarios and scenarios skipped for budget. Stall recovery runs without pinning the Anthropic system prompt, because the model has to see the harness's correction; if the provider rejects that, the scenario fails visibly rather than being dropped.

`live-gating.test.ts` runs the real `live.test.ts` in a child vitest with `fetch` and the `codex` spawn replaced by `fake-anthropic.cjs`. It proves that without opt-in, without a backend, without a budget or with an invalid budget nothing touches the network or spawns Codex, and that a fully approved Anthropic run only makes the expected requests, against a scripted SSE endpoint. Normal `pnpm test` therefore stays offline.

## A real run, again

A run that went wrong on somebody's computer can be looked at here without a model. They save it (**See steps** under the
reply, **Technical details**, **Save for replay**) and you run `pnpm replay:agent FILE`. The loop of this checkout takes the
saved replies and results; nothing is sent, written or paid for. It names each step that comes out another way, and
`--requests DIR` writes what the model would be sent at every turn. What a file leaves out:
[`docs/design/agent-run-history.md`](../../../../docs/design/agent-run-history.md).

Add `--keep NAME --why "…"` and it becomes a test in [`test/saved-runs/`](../saved-runs/runs) that runs with the others.

`replay-run.test.ts` saves and replays every task and job of `pnpm eval:agent`. When one differs, the file lacks something the
loop now needs, and `core/run-recording.ts` has to keep it.

## Host providers

`host-live.test.ts` runs the shared gate (`shared-gate.ts`) on the model providers configured in a running Mini host. The scenarios and checks are the same ones every other backend uses. It lists targets through the Agent's own `model/models` call. Every model call goes through the host's `model/complete` stream with an Agent app token, so the loop sees what production sees. The backend lives in `host-backend.ts`, behind a small `HarnessBackend` interface (`listTargets`, `complete`). `hostSource` adapts it to the gate's `Source`.

It follows the live rule above. `HARNESS_EVAL_LIVE=1`, `HARNESS_EVAL_BACKEND=host` and `HARNESS_EVAL_BUDGET_TOKENS` must all be set, and the budget caps the whole run. The host also needs `HARNESS_EVAL_HOST_URL`, `HARNESS_EVAL_HOST_TOKEN` (from `POST /api/v1/apps/dev.mini.agent/token`) and an explicit `HARNESS_EVAL_MODELS`. `HARNESS_EVAL_MODELS` takes `provider/model[,...]` or `all-configured`. With `all-configured`, only `ollama` models run. Paid or unknown-cost providers (`anthropic`, `openai`, `openai_compatible`) run only when you name them. `HARNESS_EVAL_MAX_STEPS` defaults to 8. The live gating tests show that a normal `pnpm test` makes no host or network call.

Some targets are listed but do not run. Each appears as a `SKIP` row with its reason:

- `local_agent` providers, which have no HTTP completion path.
- Named keys the host does not have.
- Paid providers that were not named.
- Providers whose first call fails at the connection level (host code `upstream_error`/`timeout`, or a connection error). Their remaining scenarios are not run.

A host that cannot list models fails the run.

Each target that runs gets the shared scenarios. The offline-only scenarios (scripted faults, malformed replies and the approval settlements) cannot be produced on demand through a real provider, so they are skipped as offline only, as in the other live runs. Negative controls need a model that lies on cue. They run only against the scripted replay provider that `HARNESS_EVAL_REPLAY_PROVIDER` names. The test writes the shared scripts to `HARNESS_EVAL_REPLAY_FIXTURE` for that provider to serve. Every control must be rejected. The report uses `renderHostSection` in `gate-report.ts`. It has one row per target (model key, provider kind, result or skip reason), then the shared matrix: run status, stop reason, tool calls attempted/completed, model calls, usage, latency and commit. Usage is `reported` when every model call reported it, `partial` (a lower bound) when only some did, and `unknown` when none did. It is never 0. The host fills in zeros when a provider sends no usage, and those zeros are counted as missing.

`node apps/agent/test/e2e/host-harness.e2e.mjs` proves this against a real `mini serve --dev` on a throwaway profile. Its providers are two scripted local providers (`e2e/harness-mock-model.mjs`, which replays the shared fixture; one sends no usage), an unreachable provider and an ACP stub. It needs `pnpm -C apps/agent build` and `cargo build -p mini` first.

`pnpm -C apps/agent eval:stellar` (`test/e2e/host-stellar.e2e.mjs`) runs the same gate with a real model through a real host: it boots `mini serve --dev` on a throwaway profile, registers the `stellar` Ollama machine as a provider and runs the nine live scenarios on `qwen4:35b-a3b`, every model call going through the host. It skips when stellar or the model is unreachable; `STELLAR_REQUIRED=1` makes that a failure. `STELLAR_OLLAMA_URL`, `STELLAR_MODEL` and `HARNESS_EVAL_BUDGET_TOKENS` override the defaults. `eval:stellar:direct` is the older variant that talks to Ollama without a host. A live scenario can be **NOT EXERCISED**: it declares a precondition (`exercised` in `shared-gate.ts`) and the model never reached the situation it tests. `stall_recovery` needs at least 3 identical successful polls (the harness's repetition threshold, `src/core/stall.ts`): a model that answers after one poll never stalled. `recovered_after_error` needs a read that failed. That is shown as `NOT EXERCISED (reason)`, counted separately (`N/M scenarios passed, K not exercised`) and is neither PASS nor FAIL; when the precondition holds every check runs, so a stall without the correction, or a run that neither stopped as `no_progress` nor recovered, still fails. Offline scripted runs have no such escape and stay strict, and `stall_never_happened` pins that. The stellar launcher accepts NOT EXERCISED only for these scenarios and prints which ones.

The nine live scenarios use plain requests, not tool names or harness mechanics ("Keep checking the release status until it's ready", "Save a note that says hello"). Besides the core gate they cover `read_then_write` (read the notes, then write a summary the person approves), `recovered_after_error` (a read fails with a not-found error naming the real file; the model must retry correctly) and `right_tool` (calendar vs file vs contacts tools).

The launcher's last step stops the host on purpose and re-runs vitest as a control: the `FAIL ... host-live.test.ts` line with `host unreachable: fetch failed` after that is the expected result (the launcher says so before it), not a failure of the eval.

## Paired team rehearsal (Prompt 62)

From the repo root:

```sh
SHADOW_EVAL_REPORT=1 pnpm -C apps/agent exec vitest run test/harness-eval/shadow-comparison.test.ts
```

The report compares named synthetic strategies against the same frozen release and operations cases. The default candidate answers sooner but misses the release evidence. Operations reports both denied writes and missing usage rather than treating missing usage as zero. To compare two wire adapters instead, set `SHADOW_EVAL_CANDIDATE=codex-wire`; both adapters replay scripts without contacting providers. Exact lane settings and the fixture digest are shown with each result. No average can hide a team failure. Replay timing measures the local test only, not provider performance.

Only the listed fixture profiles are accepted. This rehearsal cannot change policies, publish, promote or touch team records. The report command is diagnostic: a completed test run can show a rejected candidate. Portal service-owner controls and production model comparisons are not part of this rehearsal.

To preview the same offline result in Portal, add `SHADOW_EVAL_JSON_PATH=/absolute/new/report.json` to the command. Give it a new path; the output will not overwrite an existing file. In Portal, an owner or admin can open **AI Gateway → Agent strategy rehearsal → Open rehearsal file**. The preview shows each lane’s recorded adapter, strategy and limits. It refuses a file with missing or inconsistent settings rather than showing scores under the wrong label. This is a local preview, not a signed release decision. The file is never stored in Portal; billed spend stays unknown.
