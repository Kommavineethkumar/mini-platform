# What fills a chat's memory, and ways to save

The Agent sends the model the whole conversation again with every message. Mini had a small percentage for this in the message
box; a press summarized the chat at once, and what filled it was named in words such as "Tool results" and "Instructions".
This is the plain version of both, and a look at where a chat's tokens were wasted.

## What a person sees

- **The meter in the message box.** A press opens a short explanation: how full the memory is, whether that matters, the three
  things that fill it, and one button, `Summarize older messages`. When there is something to save, one row says so. No token
  count is shown here; it is in each row's tooltip.
- **Details › Context.** All the parts with their sizes, `What takes the most room` (each result by its step's name, with
  `Shorten`), and `How it filled up`, one column per call to the model.
- **Ways to save**, in the same place, three at a time, each with what happened, why it matters, its size and one button.
- **Tasks › Last 7 days.** `Open the chat` on a chat that has grown long opens it there.

| Finding | When | Size | Button |
| --- | --- | --- | --- |
| It holds the same thing more than once | same tool, same input, same result, 1,500 tokens of copies | estimated | Shorten the copies |
| Old results take up room | 8,000 tokens, or a tenth of the memory, outside the newest four messages | estimated | Shorten them |
| It read the whole chat again at full price | the provider reused less than half of what the last call sent, 8,000 tokens or more | measured | Summarize, when there is something to |
| Answers failed | 5,000 tokens | measured | See what happened |
| Tries did not work | three or more calls whose every tool failed, 5,000 tokens | measured | See the steps |
| This chat has grown long | the words alone are 40,000 tokens and half the memory | estimated | Summarize older messages |
| Most of the writing was thinking | 70% of what was written, 5,000 tokens, three calls | measured | Use less effort |

Under 20,000 tokens a chat gets no findings. The findings overlap, so they are never added up.

## Choices

| Question | Choice | Why |
| --- | --- | --- |
| Does a model look for the waste? | No. Rules over what Mini already records. | Advice about spending should not spend, and the chat's words stay on this computer. |
| Measured or estimated? | Said on every line. Measured is the provider's own count per call; estimated is the Agent's count of characters. | People decide with these numbers. |
| What does Shorten do? | It keeps the first 600 characters of an old result in what the model is sent, says that the rest was left out and that it can be read again, and closes a web page's "untrusted" wrapper. The steps in the chat keep the full result. | No model call, no cost, and nothing a person reads is lost. |
| What is never shortened? | The newest four messages. | The work under way is using them. |
| Does it fix things by itself? | No. | The runtime already shortens and summarizes near the limit. These are for before that. |
| Outside agents (Claude Code, Codex)? | Left out, but for answers that failed. | They keep their own memory; Mini can neither see nor shorten it. |

Shortening changes the start of what is sent, so the provider reads the rest afresh once, on the next message. That is why one
such re-read with no break and no change of model is not reported: it is most likely a summary or a shortened result.

## Where the times come from

How long a provider keeps a chat ready only words the reason; the re-read itself is measured.

- Anthropic: 5 minutes by default, renewed at no cost on each use (platform.claude.com/docs/en/build-with-claude/prompt-caching).
- OpenAI: typically 5 to 10 minutes without use on older models, at least 30 minutes from GPT-5.6 on
  (developers.openai.com/api/docs/guides/prompt-caching).

Both read on 2026-12-24.

What a finding cost uses the price table in `core/pricing.ts`, which is kept in step with the gateway's
(`crates/mini-portal/src/gateway_proxy/pricing.rs`): list prices per version, what a cache read costs that version, and the
higher rate of a long prompt, from platform.claude.com/docs/en/about-claude/pricing and developers.openai.com/api/docs/pricing,
read on the same day. A price a person sets under Settings › Model prices wins.

## Code

`core/context-fill.ts` (the split, the largest results, shortening), `core/session-waste.ts` (the findings; every number is in
`WASTE`), `ui/memoryWords.ts` (all the words), `ui/ChatMemory.tsx` (the popover and the tab's first part), and `waysToSave`,
`shortenResults` and `lowerEffort` in `ui/controller.ts`. Tests: `test/session-waste.test.ts`, `test/chat-memory.test.tsx`, and
`test/e2e/chat-memory.e2e.mjs` on the real host.

The numbers in `WASTE` are this change's own choice and have not been tuned on a person's real chats.
