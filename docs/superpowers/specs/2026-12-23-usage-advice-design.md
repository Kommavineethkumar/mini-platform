# What used the tokens, and what would use fewer

Date: 2026-12-23. Status: built. Idea 10 of the Mini agent list ("Use AI thread to understand usage drain and suggest
proactive fixes").

## What a person gets

Under **Last 7 days** on the Tasks page: the places that used the most, a note when the week is at least twice the one before,
and up to three suggestions. Each has one button that opens the place to change it. **Ask the Agent about this…** opens a new
chat with the numbers in the box, not sent.

| Suggestion | When it is said |
| --- | --- |
| A bot runs on its own a lot | 5 or more such runs, a fifth of the week, no check-in model |
| A chat has grown long | 4 or more runs, a fifth of the week, over 40k uncached input tokens each |
| Short answers use a costly model | 8 or more, at least half the chat's, at 3 times the price of a model already in use |
| Failed runs | More than one, and 15% of the week |

Under 200k tokens in the week, nothing shows.

## Choices

| Question | Choice | Why |
| --- | --- | --- |
| Does a model work out the advice? | No. Rules over the run list do, so the advice costs nothing and says the same thing twice. | Advice about spending should not spend. The approved run-health design bars a model call without a switch, a price and a cap. |
| Where does the AI come in? | In a chat the person starts, on a model they can see. | They choose to spend, and can ask follow-ups. |
| Does it fix things itself? | No. It opens the place. | Asked for as "suggest". Run health has the same rule. |
| What does it read? | Counts, times, models and titles. Never a prompt or an answer. | It has no need to. |

The numbers are in `ADVICE` in `core/usage-advice.ts`. They are this change's own choice and have not been tuned on a real week.

## Left out

- "Diagnose this run" (stage 7b of the run-health design), which needs the background model.
- A notification. The page says it when it is opened.
