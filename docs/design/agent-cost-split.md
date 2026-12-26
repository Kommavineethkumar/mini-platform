# Where the money went (Labs)

Settings › Labs › **Where the money went** (Agent app setting `labsCostSplit`, off by default).

## What it does

In a run's details, under the time strip and above the trace, a small waterfall shows the run's cost call by call. Each
column is one model call (or a step that ran a sub-agent). It starts where the run's spending stood before it and is split
by what it paid for:

- **reading**: input tokens read fresh;
- **reading from the cache**: input tokens the provider served from its prompt cache;
- **writing**: the answer's output tokens;
- **helpers**: sub-agents a step ran.

A key gives each share, and one sentence says where the money went, for example: *$0.40 over 12 calls: 70% reading, 20%
writing and 10% reading from the cache. Each call read the conversation again as it grew, from 4k to 38k tokens. The cache
saved $0.09. Call 9 cost most: $0.10.*

With the switch off, nothing is drawn.

## Where the idea came from

affectUI's **Cost Waterfall** pattern (ideas only; no art, code or wording taken): show how an agent's spend builds up step
by step. Mini's version goes further in three ways:

1. **It says what drove the cost, not only how much.** For most runs the surprise is that the bill is mostly *reading*: each
   call sends the whole conversation again, so later calls cost more than early ones. The sentence says so in plain words
   when the last call read at least twice what the first did.
2. **It shows the cache as a saving.** Cached input is drawn quietly and the sentence names what it saved, so a person can
   see why a long chat stays affordable.
3. **It agrees with the header.** Each call is priced with its model's own rates to get its share, and when the run has a
   recorded cost the shares are scaled to it, so the figures add up to the cost shown at the top of the run. When a price
   was the family fallback, the sentence says "About".

It pairs with **Where the time went** (`labsTimeSplit`) and **How the plan went** (`labsPlanActual`).

## How it works

- `apps/agent/src/ui/costSplitModel.ts`: `costSplit(run)` prices each step that carries tokens with `usageCost`
  (core/pricing.ts), splits model calls into reading, cache and writing, counts other steps with tokens (delegate, fan-out)
  as helpers, works out the cache saving, the growth and the costliest call (named only with four calls or more and over a
  quarter of the whole), and scales everything to `run.cost`. `costWords` writes the sentence; `columns` groups calls so
  the chart never has more than 40 columns.
- `apps/agent/src/ui/CostSplit.tsx`: `useCostSplit` follows the switch live; `CostWaterfall` draws.
- Nothing new is recorded: it reads the tokens each step already keeps.
- Tests: `apps/agent/test/cost-split.test.tsx`.

## Accessibility and motion

The chart and key are hidden from screen readers. The sentence carries every figure, so nothing is said only by colour or
by the shape of the chart. No motion.
