# Long work: how the Agent keeps a job going

What the built-in loop (`apps/agent/src/core/loop.ts`) does when a job of many steps meets trouble. The test jobs that show each case are in `apps/agent/test/harness-eval/long-work.ts`.

## When something drops out

- **The model cannot be reached, or is busy.** Three quick tries, then the fallback model when there is one. A run that has already done work then keeps trying for up to ten minutes, at most every half minute, or when the provider says to. Only calls that gave no sign at all are tried this way, because those cost nothing: a reply that breaks off or falls silent is asked for three times. A used-up quota is not waited for. Stop and a new message end the wait at once. A run that has done nothing yet fails after the quick tries, since asking again loses nothing.
- **A reply breaks off inside a tool call.** It is asked for again. Nothing in a reply runs before all of the reply is here, so nothing can run twice. An outside agent (Claude Code, Codex, ACP) that has reported work is never asked again.
- **Mini closes while the model is answering.** On Resume the reply is asked for again without a question, when the provider is one that Mini names and only asks for words. For an outside agent, or a call that named no provider, the person is still asked.
- **The tool list does not load.** It is asked for three times over a second and a half.
- **A read fails for a passing reason** (a timeout, a busy app). It goes once more by itself. A call that changes something never does.
