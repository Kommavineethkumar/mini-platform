# Where today's spending is heading

Settings › Labs › **Where today's spending is heading** (Agent app setting `labsSpendPace`, off by default).

## What it does

Under the Agent's "Background AI today: $X of $Y" line (in Issues and on the Background AI settings page), one sentence
and a thin bar say where the day is heading at the pace so far:

- "At today's pace, about $0.40 by midnight, under the $1.00 limit."
- "At today's pace, it reaches the $1.00 limit around 8:00 PM, and background AI then waits until tomorrow."

The bar shows what was spent (solid) and what the rest of the day adds at this pace (striped), against the limit. When
the pace reaches the limit, the striped part uses the warn colour.

## Where the idea came from

affectUI's spend forecast. Mini keeps it honest and small: it uses only today's background AI spend, which Mini already
keeps against the daily limit (`core/background-spend.ts`), and nothing new is recorded or sent. It says nothing in the
first hour of the day, before any spend, without a limit, or once the limit is reached (the spend line already says so).

## How it works

- `apps/agent/src/ui/spendPaceModel.ts` is pure: the share of the local day gone, the straight-line pace, the words and
  the bar's two parts.
- `apps/agent/src/ui/SpendPace.tsx` follows the lab's switch live and draws under the spend line in `BackgroundAi.tsx`.

The forecast is a straight line from midnight, so a burst early in the day reads high; the words say "at today's pace"
for that reason.

## Not yet seen

Checked by unit tests only; not yet watched in a live Mini.
