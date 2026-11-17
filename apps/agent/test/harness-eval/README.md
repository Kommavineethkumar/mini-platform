# Harness eval

Run `pnpm -C apps/agent eval:harness` from the repository root. It prints a Markdown table and writes `tmp/agent-evals/harness.md`. The report is generated only with `EVAL_REPORT=1`. Normal `pnpm test` discovers the same scenarios without generating a report.

Each scenario drives the real agent loop with scripted FakePlatform responses. Host capabilities are fake, storage and permission checks are real, and network requests fail the scenario. Assertions cover persisted task state, model-visible tool results, host invocations, and run outcomes. A scripted final answer is never accepted as proof by the eval itself.

Model calls count attempted FakePlatform completions. Tool calls count model tool attempts, including denied calls and virtual tools. Restart scenarios count calls in both the simulated old process and the recovered process. The old process finishes against its original storage after a snapshot; recovery uses an independent copy of storage from the crash checkpoint. This avoids leaving live timers or unfinished runs behind.

Async scenarios use explicit release promises. The scheduler scenario advances a fake clock while a scripted model call is held open. These scenarios do not rely on network access or wall-clock races.

Add scenarios to the topic files and register new topic files in `harness-eval.test.ts`. If a scenario reveals a harness bug, register it with `it.fails`, retain assertions for the desired behavior, and describe the bug beside the scenario. Do not repair production code as part of eval work.

## Live Anthropic evals

Set `ANTHROPIC_API_KEY` in your environment, then run `pnpm -C apps/agent eval:harness:live` from the repository root. This command sets `HARNESS_EVAL_LIVE=1` and `EVAL_REPORT=1`, runs two bounded live scenarios, and appends their model, call counts, token usage, and outcomes to `tmp/agent-evals/harness.md`. Live API calls incur usage charges. Set `HARNESS_EVAL_MODEL` to choose a model; the default is `claude-sonnet-5-5`. Set `HARNESS_EVAL_REPORT_PATH` to write the report to a different file.

The live scenarios are skipped unless `HARNESS_EVAL_LIVE=1` is set and a backend is available. With no explicit backend, an API key selects Anthropic; otherwise an executable `codex` on PATH selects Codex. Normal tests remain offline when live mode is not explicitly enabled. To run the live test without writing a report, set the two opt-in variables and run `pnpm -C apps/agent exec vitest run test/harness-eval/live.test.ts` without `EVAL_REPORT=1`.

## Live Codex evals

Run `pnpm -C apps/agent eval:harness:codex` with the Codex CLI on PATH and logged in through ChatGPT. No Anthropic API key is needed. The command explicitly selects `HARNESS_EVAL_BACKEND=codex` and runs four scenarios: goal completion, denied writes, stall recovery, and approved plan updates. The last two scenarios currently run only with Codex; the Anthropic scenarios remain unchanged.

Set `HARNESS_EVAL_CODEX_MODEL` to override `gpt-6-astra` and `HARNESS_EVAL_CODEX_EFFORT` to override `low`. Calls use ephemeral read-only Codex sessions in temporary directories with structured output. Each call has a 120-second timeout; Codex scenarios allow 15 minutes, at most eight model steps, and 250,000 estimated tokens (including the CLI context). Abort kills the CLI process and removes temporary files. Conversation and tool specifications are fenced JSON data in the prompt; Codex is instructed to return decisions for the harness to execute.

Reports use the CLI's aggregate `tokens used` value as estimated output tokens, with input tokens set to zero because no breakdown is available. Missing usage is zero. These estimates are not suitable for cost comparisons. Normal `pnpm test` skips live scenarios; the gating tests intercept network requests and Codex spawns to verify this.
