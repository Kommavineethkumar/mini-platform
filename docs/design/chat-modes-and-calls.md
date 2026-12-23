# Chat, Work and Vibe, calls and voice messages

Status: built in part, 2026-12-23. The decisions are D86 onward in [`docs/DECISIONS.md`](../DECISIONS.md). This page says what each mode is for, what shows in it, and how talking hands-free fits the same picture.

## The three modes

A person picks how they want to work, not a pair of settings.

| Mode | For | What it sets | What shows of the work |
| --- | --- | --- | --- |
| **Chat** | a question | Act, Look only | the answer; steps and checklist folded to one line |
| **Work** | a job, watched | Act, Ask first | steps as they happen, the checklist, each request |
| **Vibe** | a job, hands off | Act, Make changes in Mini | one live line; only what needs the person interrupts |

* **They are presets.** `chatModeOf(interactionMode, mode)` reads the mode back from the two settings, so the menu, the button, the command bar (`Switch to Vibe`), `/chat`, `/work`, `/vibe` and `/mode ask` can never disagree.
* **Plan and Review are not modes of their own kind.** They are what the next message does, and combine with how much it asks. They sit under "More ways to work" in the same menu, which is open from the start while one of them is set.
* **A chat keeps its mode.** `Conversation.permission` holds how much a chat asks when that is not the person's default. A run that starts after the person has moved to another chat keeps the permission its message was sent with.
* **Bots are left out.** A bot's permission is Bot Studio's, and its runs show as the Look setting says.

## What is always shown

Goals, a request, a question, a plan to approve and a failed step are never folded by a mode. The person's own click on a steps block or the checklist wins over the mode, and Agent › Look › Tool steps still folds them everywhere.
