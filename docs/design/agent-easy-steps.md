# Easy steps on a cheaper model

A run used one model for everything, so a summary cost as much a token as the answer. Now three kinds of step may run on a
cheaper one. The switch is **Use a cheaper model for easy steps** in Settings › Agent › Models, on by default. **Model for easy
steps** names a model; empty lets Mini pick.

| Step | Model | Why |
| --- | --- | --- |
| Every reply in the chat, and every tool call it decides | The chat's | It is the person's choice. Mini never changes it. |
| Summary of older messages (automatic and "Summarize older messages") | Cheaper | It restates text, in a request of its own. |
| The day's tidy of memory | Cheaper, unless "Model for tidying" names one | The same. The engine checks every change it proposes. |
| A look-up by the `explore` helper | Cheaper, unless the call names a model or asks for thinking | It only reads, and reports what it saw. |
| Helpers with another role or none, bots, an ask to another project | As before | They have to judge, or somebody chose their model. |
| A run whose context was reviewed before it was sent | The chat's, all of it | It goes only where the person saw it would go. |

## How Mini picks

From the models the host lists, `easyModelFor` (`core/easy-steps.ts`) keeps those of the **same AI service** as the chat, with
a known price of **at most half** the chat model's for reading and for writing, and room for 100,000 tokens. It takes the
newest of each line (Haiku 5.5, not 4.5) and then the dearest: one step down, not the smallest there is. A small version of the same model comes first. With none left, the
step stays where it was. Prices come from `core/pricing.ts` and "Model prices"; there is no second table.

## When it goes wrong

* A summary that fails, is empty or is cut off is written again by the chat's model. So is one the cheaper model would have
  to write from less of the chat than the chat's model is shown.
* A look-up that fails is done once more on the chat's model. It only reads, so nothing happens twice.
* A tidy of memory that fails is done by the chat's model, so the day keeps its pass.
* If the host does not list its models within three seconds, everything runs as before.

## Where a person sees it

The run's details have a line "Easy steps: 3 steps on claude-sonnet-5-6, about $0.08 less". The summary step and the helper
name their model. The saving is an **estimate**: the step's own tokens at the chat model's price, less what it cost. The other
model would have used other tokens. The day's tidy starts after the run is over, so it is not in the line.

## What it costs, on a stand-in provider

`EVAL_REPORT=1 npx vitest run test/easy-steps.test.ts` in `apps/agent` plays one scripted task through the real loop: three
look-ups of eight reads each, then twelve reads and an answer. The stand-in counts four characters as a token and keeps a cache
for each model. Prices are [Anthropic's list prices](https://platform.claude.com/docs/en/about-claude/pricing) of 24 December
2026: Opus 5.6 at $4 in and $20 out, Sonnet 5.6 at $2 and $10.

| The run | Look-ups | Its own steps | Total |
| --- | --- | --- | --- |
| All on Opus 5.6 | $0.160 | $0.099 | $0.259 |
| Look-ups on Sonnet 5.6 | $0.080 | $0.099 | $0.179 |
| No easy steps, its own steps move to Sonnet after 7 of 16 | $0.160 | $0.082 | $0.242 |
| No easy steps, its own steps move to Sonnet after 14 of 16 | $0.160 | $0.099 | $0.259 |

A run with no look-up and no summary costs what it did. The last two rows are why the run's own model stays put. A move throws
away the cache, so it has to earn that back first: an early one saves a little, a late one nothing, and nobody knows how many
steps are left. It would also answer with a model the person did not choose.

These are figures of a script. Nothing here was run on a real model, so how good a cheaper model's summaries and look-ups
are has not been measured.
