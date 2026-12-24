# A plan before a big job

What the built-in Agent does before and after a big job. Code: `apps/agent/src/core/plan-first.ts` (when a plan is due, and
holding the run to it), `core/plan-check.ts` (the account afterwards), `ui/PlanCard.tsx`.

## What a person sees

A small request goes straight ahead. For a big one the Agent looks around first, then shows a short plan: a title, a few
steps in plain words, and what they should know before they say yes. **Nothing changes until they start it.** They can:

- press **Start**, or say so in the chat ("yes, but leave the old ones");
- press **Change steps** and reword, remove or add steps themselves;
- from the menu beside it: start without being asked at each step, ask for a different plan in words, or **Not now**.

Afterwards the card says what came of each step. What was not done says so, with the reason, and **Do what is left** starts
a plan of only those steps.

**Plan before big jobs** in the Mode menu turns it on or off for one chat, and the choice stays with that chat. The setting of
the same name is for chats where nobody chose. It is on by default in Work and off in Vibe, which a person picks so that Mini
does not stop to ask. Chat, Plan and Review have no such switch: the first changes nothing, and the others stay as they were.

## When a job is big

The model is asked to judge it (`PLAN_FIRST_PROMPT`). The loop does not rely on that (`PlanGate`). At the run's first change it
looks at two things it can count:

- the run's own checklist still has four or more open items (`BIG_LIST`);
- the run has changed, or is about to change in this one reply, eight or more different things (`BIG_SPREAD`). Adding things
  with one action counts once ("add these ten to my list"), and so do commands, since many of them only look.

A job that only looks is never held, however long it is. The numbers are judgement calls, not measurements.

## How it is held

- The change is not run, nor any other in the same reply.
- The run's guard goes to "look only" (`RunGuard.lookOnly`) and cannot come back. That is the mode every call is sent with, so
  Mini's host refuses a change too, and sub-agents at work share it.
- The run ends as soon as the plan is shown. A call in the same reply after `submit_plan` is not run.
- A model that stops without showing a plan is asked once more. After that, its own checklist becomes the plan.
- `planning` is kept on the run, so a run that is resumed after Mini closed is still held.
- What it changed before it turned out to be big stays, and the plan names it.

A typed message can start the plan through `start_plan`. The loop offers it only to a run that a person's own typed message
started, while a plan waits, and never when the message holds a question mark. The model decides whether the words mean yes, so
this one step rests on its reading; Mini's own questions before each change still come. While a plan waits, the first change
of a later run is turned back once, so the model has to say whether the person started the plan or asked for something else.

Starting a plan does not loosen anything: rules and approvals are as they were.

## The check

Before its last reply the Agent calls `check_plan`, with done, partly or not done for every step, and a reason for what is
missing. If it does not, it is asked once, and then Mini writes the account from what was recorded and says that it did.

"Done" is held against the run's record: when a change made for that step was refused, failed or was never confirmed, and did
not go through later, the call is turned back once with what happened. If the model still says done, the card shows the doubt
beside it. Mini cannot see whether a change that went through was the right one.

A plan stays open when the run is stopped, fails, or ends on a question. The next message goes on with it, and "Do not go on
with this plan" ends it.

## Where it does not apply

Bots, schedules, mail and team tasks, playbooks, dry runs, sub-agents, `mini ask`, and chats with an active goal: nobody is
there to start a plan, or the person already set the terms. Outside agents (Claude Code, Codex, ACP) make changes with their own
tools, which Mini cannot hold before they happen, so the switch is not shown for them.

## Cost

A small request pays for about 350 more tokens (1,400 characters) of instructions and tool description, the same at every step, so the provider's
cache holds them. A big job pays one more start of a run. The check is one more call at most.
