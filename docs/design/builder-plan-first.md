# Plan first (Builder)

People describe an app in a sentence. The model that writes the app does it in one pass with thinking off, so it
builds only what its prompt spells out, and a short or vague ask gave a thin or wrong app.

## What it does

Before a new app is written, Builder makes one extra model turn. A meta-prompt asks the model to work the person's
sentence out into a full build brief: the use case, the data and its fields, the screen, three to five features with
their edge cases, the rules and formulas, what the app uses from Mini and how it is called, what was swapped because
Mini cannot do it, and how to tell the app is done. The app is then written from the person's words plus that brief.

The meta-prompt carries what Mini gives an html app, the same limits the checks enforce: one offline HTML file,
`localStorage` under `app:` keys (`storage.kv`), `mini.notify(text)` (`notify`), `mini.fetch` for the internet
(`net.fetch`) and `mini.ask` for the person's AI model (`model`), both of which the person is asked to allow
([builder-app-capabilities.md](builder-app-capabilities.md)), what is built into the page, what is not there (accounts,
files, background work, any other way to the internet) and the usual swaps for each.

The person sees "Reading your request and planning the app…" during the turn. The thread keeps their own words as the
ask, never the brief.

## Budget

The whole first build prompt (system prompt, request, brief) stays inside `BUILD_PROMPT_TOKEN_BUDGET`, 16,000 tokens.
Both models are told the number. The planning reply is capped at `BRIEF_MAX_TOKENS`, and `fitBrief` cuts a brief at a
line end when the prompt would go over.

## When it is skipped

- A change to an app that exists: the current file is the context.
- A small-memory model (context window under 16,384 tokens): one request is all it can hold.
- The plan fails or says nothing useful: the app is written from the request alone. A Stop or a refusal from the host
  ends the turn as on any request.

## Code

- `apps/builder/src/core/app/prompt.ts`: `briefSystemPrompt`, `briefMessages`, `cleanBrief`, `fitBrief`, and the
  `brief` argument of `createMessages`.
- `apps/builder/src/core/app/engine.ts`: `plan` on `TurnRequest`, `planBrief`.
- `apps/builder/src/ui/App.tsx`: turns `plan` on.
- `apps/builder/test/app-brief.test.ts`.
