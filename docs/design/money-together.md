# Money across Spending, Bills and Shared costs

`spending.overview.v1` answers "what do I have left this month?", "what did I spend in all?" and "who owes what?". It reads, and changes nothing. The sums are worked out in code (`apps/spending/src/together.ts`), never by the model, and the answer brings its parts.

**The sum.** What is written down in Spending, plus paid bills that are not there, plus the person's own part of shared costs that are not there, less what stands in two places. What is left is the monthly budget less that, less the bills still to come this month. Without a budget nothing is "left", and the answer says so.

**Counted once.**

| How two records are known to be one | What happens |
| --- | --- |
| Bills or Shared costs wrote the entry, so it carries their name for the payment | Certain. Counted once, wherever the person moved it since |
| Same amount, at most 5 days apart (10 for a bill still marked as to pay), and a word in common. For a bill also: the entry is in the category Bills. For an estimate: a word in common and an amount that could be it | Counted once, and named under "Counted once" |
| Only the amount is the same, at most 3 days apart | Counted as two, and named under "Perhaps the same" |

A shared cost counts with the person's own part, whoever paid. If the whole of it is in Spending, the others' part is taken off. Settling up is never a cost: the part it pays for is counted already.

**Never mixed.** Each currency is worked out by itself and shown by itself. Nothing is converted.

**Not there.** An app that is missing, turned off, not allowed or out of date is named under "Not in these sums". The same goes for a team's group that has not been read yet.

**What it asks of the apps.** `bills.payments.v1` and `sharedcosts.mine.v1` list payments between two days, and are of use by themselves. Spending may call these two, `sharedcosts.owed.v1` and `sharedcosts.groups.list.v1`, and nothing else.

Tests: `apps/spending/test/together.test.ts` makes up 400 months, writes each payment down in one to four places and checks the sum against what was really spent. `overview.test.ts` runs the three real workers beside each other. `tools/e2e/money-together.e2e.mjs` does it on the real host, with the agent.
