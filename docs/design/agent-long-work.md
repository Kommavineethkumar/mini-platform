# Long work: how the Agent keeps a job going

What the built-in loop (`apps/agent/src/core/loop.ts`) does when a job of many steps meets trouble. The test jobs that show each case are in `apps/agent/test/harness-eval/long-work.ts`.

## When something drops out

- **The model cannot be reached, or is busy.** The person sees what it waits for. Three quick tries, then the backup model when they chose one, or the one they press ([when a model is down](agent-model-down.md)). A run that has already done work then keeps trying for up to ten minutes, at most every half minute, or when the provider says to. Only calls that gave no sign at all are tried this way, because those cost nothing: a reply that breaks off or falls silent is asked for three times. A used-up quota is not waited for. Stop and a new message end the wait at once. A run that has done nothing yet fails after the quick tries, since asking again loses nothing, unless nobody sits by it (a schedule or a trigger started it).
- **A reply breaks off inside a tool call.** It is asked for again. Nothing in a reply runs before all of the reply is here, so nothing can run twice. An outside agent (Claude Code, Codex, ACP) that has reported work is never asked again.
- **Mini closes while the model is answering.** On Resume the reply is asked for again without a question, when the provider is one that Mini names and only asks for words. For an outside agent, or a call that named no provider, the person is still asked.
- **The tool list does not load.** It is asked for three times over a second and a half.
- **A read fails for a passing reason** (a timeout, a busy app). It goes once more by itself. A call that changes something never does.

## A job of any length fits

- **In the model's window.** At 60% the long results of older steps give way to their first lines. At 75% the older turns are summarised, and when that is not enough (the job under way fills the window by itself) what is over of this job is too: its own message, the person's words during it and the newest steps stay whole. It happens again only after the run has grown by a tenth of the window. When the provider refuses a request as too long, the size it refused becomes the window for the rest of the run, so a model whose window Mini does not know works as well.
- **What gave way can be read back.** The full text is kept with the run (`core/old-results.ts`), and the stub, or the list that goes with a summary, names the reference for `read_output`. A web page's text stays marked as one, in the stub and when it is read back. It is deleted with the chat.
- **The person can read and correct the summary** in any chat: Inspector, Context, "Kept from earlier messages" (`ui/KeptLines.tsx`). A line they change or add is marked as theirs and comes through every later summary. The Live board's own controls use the same lines.
- **In storage.** One value may take 1 MiB. The stored copy of a long run gives up detail of its oldest steps, in this order: the text around a change, what the step returned, the change, what it was given. Every step stays, with its title, how it ended and its error. The stored copy of a chat cuts what its oldest steps returned and were given. The run at work keeps everything in memory.

## How a job ends

- **An answer cut off at its length limit** is carried on, up to three times, as one piece. Not when the model's window was full, and not for an outside agent.
- **Open items on the checklist.** The model is asked once about items it never got to or left under way, and again only after it has finished some since. Items marked blocked, a reply that asks the person something, and a list left from an earlier task are left alone.
- **Commands still running in the background** are named once: wait for them, stop them, or say that they are meant to go on. One that ended while the model wrote is told of.
- **The step limit.** The model hears when three calls are left. At the limit it has one reply without tools, so its last results are read and the person gets an account. The run still ends as stopped at its limit, with Continue.
- **Going on past the limit** (setting "Keep going on a long job", off by default because it costs more). In a chat, a run that finished checklist items since its last limit, and has more to do, gets as many steps again, up to four times the limit and never more than 200. The thread says so each time. A run without a checklist, or one that finished nothing, stops as before. Spending limits hold all the while. Bots, helpers and scheduled runs keep their own limits, and so does a chat whose setup names one.
