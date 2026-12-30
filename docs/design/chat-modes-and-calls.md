# Chat, Work and Vibe, calls and voice messages

Status: built 2026-12-23, walked through in the running app with a stand-in microphone on 2026-12-24, not tried on a real one yet. The decisions are D94 onward in [`docs/DECISIONS.md`](../DECISIONS.md). This page says what each mode is for, what shows in it, and how talking hands-free fits the same picture.

## The three modes

A person picks how they want to work, not a pair of settings.

| Mode | For | What it sets | What shows of the work |
| --- | --- | --- | --- |
| **Chat** | a question | Act, Look only | the answer; steps and checklist folded to one line |
| **Work** | a job, watched | Act, Ask first | steps as they happen, the checklist, each request |
| **Vibe** | a job, hands off | Act, Make changes in Mini | one live line; only what needs the person interrupts |

* **Mini's own setting is the ceiling.** The host uses the stricter of the chat's mode and Settings › Agent and access › Default mode, which starts as Ask. Until a person makes that Full, a Vibe chat still asks before each change: the menu says so, and the request says why and opens the setting. The Agent never changes it.
* **They are presets.** `chatModeOf(interactionMode, mode)` reads the mode back from the two settings, so the menu, the button, the command bar (`Switch to Vibe`), `/chat`, `/work`, `/vibe` and `/mode ask` can never disagree.
* **Plan and Review are not modes of their own kind.** They are what the next message does, and combine with how much it asks. They sit under "More ways to work" in the same menu, which is open from the start while one of them is set.
* **A chat keeps its mode.** `Conversation.permission` holds how much a chat asks when that is not the person's default. A run that starts after the person has moved to another chat keeps the permission its message was sent with.
* **Bots are left out.** A bot's permission is Bot Studio's, and its runs show as the Look setting says.

## What is always shown

Goals, a request, a question, a plan to approve and a failed step are never folded by a mode. The person's own click on a steps block or the checklist wins over the mode, and Agent › Look › Tool steps still folds them everywhere.

## Calls

A call is for talking back and forth without touching anything. Voice's own view calls whoever **Talk to** names; a Vibe chat has **Talk** in its message box (in a new one it starts the chat) and a bot has **Call** beside its name, both only while a Voice that can make calls is there.

* **It rings while speech gets ready.** The first answer from speech on this computer is slow because its models are read from the disk. A press reads them ahead (`speech/warm`), and the ring, at most 4 s, is that wait made visible. Nothing stays running (D95).
* **Every turn goes to one chat**, it listens again after each answer, and a cough is not an error. Three turns with nothing in them and it waits for a tap. Ninety seconds of silence end it, as they end any session.
* **It waits longer than a glance.** Up to five minutes for an answer, with "Still working on it." after 25 s. Hanging up lets the work finish in the Agent.
* **It may do what the chat may do, and no more than the person's default permission.** So a call from a Vibe chat still asks before it changes something, unless Make changes in Mini is the default. Nobody is looking at the screen on a call.
* **The open chat follows along**, and a finished answer raises no notice while a call is on: it is spoken, and the notice would lie over Hang up. The inbox still has it.
* **Only a press starts one.** It is a call of the `voice.session` link, never an action, so no agent can turn on the microphone.

## Voice messages

For when the bot is busy or the person does not want to wait.

| From | How | What happens |
| --- | --- | --- |
| the person | **Leave a message** beside Call; pauses are fine, Send ends it | the words go to the bot when it has no run going, and its answer is kept beside them |
| the person, on a call or not | the bot is busy | what was said becomes a message instead of an error |
| a bot or an agent | `voice.message.v1` | it is listed as new, and one line says it came; Play speaks it |

* **Words, not recordings**, as everywhere in Voice (D96). At most 30, kept for the transcript period, deleted one by one from the list.
* **Never sent twice.** Each step is a compare-and-swap on one stored list. A message that was with a bot when Mini closed is marked, and only the person sends it again.
* **No pile-up.** An agent is refused after 10 messages the person has not heard. Playing one is hearing it. One that was read instead is marked from its menu (**Mark as heard**, and **Mark as new** the other way), and **Mark all as heard** shows when more than one is new. Each has Undo, and Undo touches only what that press changed.

## A question is asked once

* A question handed to the Agent (the search bar, a recipe, the Dashboard, **Ask the Agent beside it**) leaves the pane as soon as the Agent has it (`ui/shell/src/state/agentHandoff.ts`). Panes keep their view params, so before this the same question was sent again at every restart, and an attached page or session came back as one more unsent message.
* One found in something saved waits in the message box. It is never sent by itself.

## Not built

* A model that stays loaded between turns. It needs a speech server, which CONTRACT § 3.0.2 rules out today.
* A call that comes from a bot. A bot leaves a message; the person decides when to talk.
