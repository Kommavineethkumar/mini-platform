# A spending limit that asks

**Spending limit per run** in Settings › Agent › Models, under **What a run costs** (`costBudgetUsd`), used to end a run without a word. With the person
there it now pauses, as the token budget already did, and shows one card:

> **This run has cost about $1.02**
> Your limit is $1.00. Continue up to $2.00, or stop here and keep what it found.

* **Continue** adds another limit's worth, or what the next step needs when that is more. The run keeps the raised limit, also
  when it is taken up again after a restart. The setting does not change.
* **Stop** ends the run at once. The card under it offers **Continue** first, which goes on in the same chat from what is
  there, and **Retry** under More, which starts again and pays again. It is a limit the person set, so no "Noticed" line calls
  it a problem.
* **One question for the run and its helpers.** They share one ledger (`core/pricing.ts`), so the first call that does not fit
  asks and the others wait for the same answer. When a helper about to end would make room, the next one waits for that instead.
* **Nobody there** (a schedule, a trigger, a bot in the background): the run stops, as before.
* Not asked about: a limit of 0, which allows no call, and a goal's own cost limit, which ends the goal's run.

The question comes before the call goes out, so a run closed while it waits has nothing under way.

## When it asks

Before a call, Mini holds the most that call could cost. It used to count one token for each byte of the whole request, and
the text form of a picture byte by byte, so a long chat or one screenshot could end a run that had spent cents. Now:

* what is the same as in the last request counts as the provider counted it; only the rest counts a token a byte;
* on Claude a picture counts as 4,784 tokens, the most its documentation gives. Elsewhere it counts as before.

It is still the most, priced as if nothing came from the cache, so the card can come while the run is under its limit. It then
says "The next step could go over your $1.00 limit".
