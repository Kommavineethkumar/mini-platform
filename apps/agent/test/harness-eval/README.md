# Harness eval

Run `pnpm -C apps/agent eval:harness` from the repository root. It prints a Markdown table and writes `tmp/agent-evals/harness.md`. The report is generated only with `EVAL_REPORT=1`. Normal `pnpm test` discovers the same scenarios without generating a report.

Each scenario drives the real agent loop with scripted FakePlatform responses. Host capabilities are fake, storage and permission checks are real, and network requests fail the scenario. Assertions cover persisted task state, model-visible tool results, host invocations, and run outcomes. A scripted final answer is never accepted as proof by the eval itself.

Model calls count attempted FakePlatform completions. Tool calls count model tool attempts, including denied calls and virtual tools. Restart scenarios count calls in both the simulated old process and the recovered process. The old process finishes against its original storage after a snapshot; recovery uses an independent copy of storage from the crash checkpoint. This avoids leaving live timers or unfinished runs behind.

Async scenarios use explicit release promises. The scheduler scenario advances a fake clock while a scripted model call is held open. These scenarios do not rely on network access or wall-clock races.

Add scenarios to the topic files and register new topic files in `harness-eval.test.ts`. If a scenario reveals a harness bug, register it with `it.fails`, retain assertions for the desired behavior, and describe the bug beside the scenario. Do not repair production code as part of eval work.

There is no existing live-model eval configuration in this app, so this suite provides no live mode.
