# builder-eval

Measures the apps Builder makes from a short sentence. It runs the **real** Builder engine
(`apps/builder/src/core/app/engine.ts` `runTurn`, loaded with Vite `ssrLoadModule`, no copy) against a real
Ollama model. It then renders, smoke-runs and probes each app in headless Chrome. Nothing here writes app code.
Every app comes from the model, and every raw request and reply is logged. With no Ollama at hand, `--by-file` lets any other
model answer through files.

## Commands

```sh
node tools/builder-eval/run.mjs --set dev --samples 1 --label base-1          # d1–d8
node tools/builder-eval/run.mjs --set d2,d5 --samples 3 --label try-x --variant x
node tools/builder-eval/run.mjs --set holdout --label base-1                  # h1–h4: never tune on these
```

Options:

- `node tools/builder-eval/dump-prompts.mjs [--out FILE]` writes every prompt the Builder sends for one sample request to
  `tmp/builder-eval/round3-prompts.txt`, with a canned plan and no model call.
- `--set dev|holdout|advanced|varied|all|<ids>` chooses the apps. The requests are in `prompts.json`, each with a `kind` and the
  everyday things it calls for (`wants`). `varied` has short, long and vague requests, another language, and apps that keep nothing.
- `--by-file` writes each request to `<app dir>/calls/NNN.request.md` and waits for the reply in `NNN.reply.txt` beside it.
  Write the reply under another name and rename it, so a half-written one is never read. A label run again picks up the replies it has.
- `--then "Add a due date | Make it teal | Remove the search box"` asks for these changes one after another once the app is there.
  `record.json` then has a `chain`: for each change what it lost that it was not asked to (`core/app/kept.ts`), since the change
  before and since the start, and what the person was told of. Each version is kept as `change-N.html`.
  `tests` and `left` say what the app's own tests came to after it (`core/app/jobTests.ts`).
- `--from app.html` starts from a finished app in place of building one, so a chain needs no first build.
- `--samples N` runs each prompt N times.
- `--concurrency K` sets how many run at once (default 1). Stellar is a shared box, so keep it low.
- `--model` (env `BUILDER_EVAL_MODEL`, default `qwen4:35b-a3b`).
- `--base-url` (env `BUILDER_EVAL_OLLAMA_URL`, default `http://stellar:11434`).
- `--variant` (env `BUILDER_EVAL_VARIANT`) is a free label stored in every record.
- `--num-ctx N` sends `options.num_ctx`. The default is not to send it, as production does.
- `--context-window N` overrides the window Builder is told about.
- `--call-timeout-s` sets the timeout per call (default 900).
- `--selftest file.html` skips the model and runs only the checks. It exists to test the harness.
- `--recheck` reruns check, smoke, render, probe and gate on the saved `app.html` of an existing label. It makes
  no model calls. Use it after you change the harness.
- `--replay <app dir>` feeds the replies saved in `<app dir>/calls/` back in order instead of calling Ollama.
  Each call records `same` (did Builder send the identical request?). This verifies the harness without stellar.

### Try an app out, and compare two runs

```sh
node tools/builder-eval/use.mjs app.html           # add, reopen, change, search, remove, undo: what works and what does not
node tools/builder-eval/use.mjs --ready            # the same for every ready-made app Builder ships
node tools/builder-eval/ease.mjs app.html          # with a keyboard and a screen reader in mind, and its colours (--ready, --fix)
node tools/builder-eval/ease.mjs --clear app.html  # with nothing in it, a search without a result, a slow website, and for a person who may only look
node tools/builder-eval/big.mjs app.html           # how long opening, searching, filtering and changing take with 5,000 records in every table
node tools/builder-eval/big.mjs --ready desk rota  # the same for these ready-made apps, or for all of them with no names
node tools/builder-eval/compare.mjs base-1 try-x   # two labels side by side, with their scores
```

The try-out is `apps/builder/src/core/app/flows.ts`. It adds an entry, changes it, opens the app again and so on, and looks at what
the page and the saved data say afterwards. What it cannot tell is `unclear`, never a fault.

Each app gets a **score** from 0 to 100 (`score.mjs`): 0 when the function gate fails, else 40, and the rest by the share of its
`wants` that worked.

## Output

Output goes to `tmp/builder-eval/<label>/`, which is git-ignored by `/tmp/` in `.gitignore`. Each app gets a
`<id>-s<k>/` folder with these files:

- `record.json`
- `app.html` and `header.json`
- `calls/NNN.json`: one per model call, with the host request, the exact Ollama body, content, thinking,
  `eval_count`, `prompt_eval_count` and durations.
- `light-fold.png`, `light-full.png`, `dark-fold.png` and `dark-full.png`, at 1280×800.

The run also writes `results.json` (all records), `index.html` (contact sheet) and `run-*.json` (run metadata).
A run can be resumed: any app whose `record.json` exists is skipped.

The **function gate** passes when all of these hold:

- The engine status is `done` (types.ts `TurnStatus`).
- `checkApp` finds no errors.
- The Builder smoke run (`runSmoke` + `smokeDoc`, the same hidden sandboxed iframe as `usePreview.ts`) has no
  error problems.
- Neither theme has a page error or runtime `app-error`.
- The probe has no errors.
- At least one probe action changed the DOM.

The probe tags every text input (up to 20) and button (up to 40) once, at the start. Rows added later do not
shift the targets. It fills each input, then clicks each button that is still visible, waiting 600 ms after
each action. Targets that were visible at the start but gone when their turn came are listed in `notTried`.
A step counts as `changed` only when its DOM mutations exceed what the page did by itself over the 400 ms just
before (`drift`). A running timer therefore does not count as a reaction. This test is strict: a Reset on a
running timer can be marked unchanged. Console errors are recorded but do not fail the gate. The record also
keeps `inTurnSmokes`: each smoke run `runTurn` made, with its problems.

## Fidelity (what is mirrored, what is not)

### `runTurn` options

These match `App.tsx` `runAsk`:

- `plan`, `review` and `patterns` are `true`.
- The first turn uses `clarify: true`. If the planner asks a question, the harness re-runs with
  `clarify: false`, which is what a person pressing **Skip** does (`App.tsx:1256`). The question is recorded.
- `smoke` is the real smoke run in Chrome, so repairs fire as they do in the app.
- The draft is `Store.create("")` from `persist.ts`: the default blueprint with an empty name.
- `approve` and `approveUses` auto-answer **Allow** and are logged. In the app, a person answers them.
- `actions` is left out because the Mini has no other apps. `appNotes` is left out because Labs is off.

### Model path

`hostModel()` (the real `core/app/model.ts`) wraps `ollama.mjs`, which builds the body as `ollama_body` does
(`crates/mini-caps/src/model/wire.rs:1250-1359`):

- `stream: true`.
- `think` is `true` or `false`. It is always explicit because Builder always names `thinking`.
- `options.temperature` and `options.num_predict = maxTokens` are sent. Temperature is sent even when thinking
  is on, because the Ollama path never drops it. The `mod.rs:19` note covers Anthropic and OpenAI only.
- `num_ctx` is sent only when the provider entry sets a window. The real stellar entry in this Mini's settings
  has none, so the default does not send it.
- Thinking and content are split as `OllamaParser` does (`wire.rs:543-588`).
- A 400 about `think` is retried without it (`mod.rs:736-748`).

### `contextWindow`

This is what the host catalog reports (`mod.rs:912-915`): the configured window, else `/api/ps`
`context_length` while the model is loaded (`loaded.rs`), else none. The harness reads `/api/ps` at start; it
was 65536 on 2026-12-17. Either value is above Builder's small-memory cut of 16384, so the prompts are the same.

### Not mirrored

- The host's retry/backoff (`retry.rs`) and org run limits are not mirrored.
- Renders and the probe use a top-level page, not the sandboxed preview iframe (`previewSandbox`).
- The smoke host page is a blank Chrome page, not Builder's window.
- Screenshots use Builder's preview tokens (`buildAppDoc`), not the installed app's shell.
