# A canvas for each task

A chat is a line: to know how a task stands you read it from the end. For work with parts, numbers and choices that is the wrong shape. So a
chat that works by a setup ([agent-harnesses.md](agent-harnesses.md)) has two sides, and a switch in its header: **Chat** and **Canvas**. Both are
the same run. Nothing is started, stopped or lost by turning from one to the other, and each chat stays on the side it was left on.

This is a first version. The owner wants to go on with the idea, so the shape is meant to change.

Code: `apps/agent/src/core/harness/deck.ts` (the board as data), `apps/agent/src/ui/work/deck/` (the screen), `sdk/types/agentSetup.ts` (what a setup
can bring).

## Two halves

The owner's words were a *control plane* and a *data plane*. On the screen neither is named: one half is what you turn, the other is what you see.

| Half | Holds |
| --- | --- |
| **Controls**, on the left | The setup's own (sliders, numbers, switches), your time for questions, what you fill in, what it learned. `Add a control` makes one more for this task |
| **Results**, on top and in the middle | A dial for each target with its curve and its goal, the signs, and the whole way of the work |

A control is an instruction in words that the Agent reads at its next step. It is never a permission: no control can let it do something without
asking, and one with words that try to is refused.

## The way of the work

The parts of the work (`stages`) stand on a cable from left to right. Each says how it stands: to come, now, asks you, stopped for you, done. Under it
hang the cards of what happened there, in the order it happened:

* **It asks you**: the question, its answers as branches, and a box for your own words.
* **It chose**: the ways there were, what each gives and costs, and the one it took. Press another to turn it round.
* **Found, Taken as true, May come out differently, Tried** (with the number before and after), and at the end **What came out**.
* **It shows you**: a panel the Agent made for this task: figures, bars, a table or a list. The person can take it out.

What a person can do at each part:

* **Stop before it.** The hand on the cable is a stop. The run is really held there by the loop, not by a promise of the model, until `Go on`.
* **Say something at a card.** The words go to the Agent with the card they were said at, and its answer stands under them, there and not at the end of a chat.
* **Look nearer or further.** 35% to 120%, `See all of it`, and the ground can be taken hold of and moved.

## Made for the kind of work

A setup brings its own parts and controls, so the board for performance is not the board for writing:

| Setup | Parts | Controls |
| --- | --- | --- |
| Performance | Measure, Find the cost, Change one thing, Measure again, Hand over | How far it may go, runs for each number, tries without a gain, keep the code easy to read |
| Your own | One to a line, under **The parts of the work** in the setup | `Add a control` in the setup |
| From an app made in Builder | `stages` in its block | `controls` in its block |

While the task goes, the Agent can add a control or a panel (`work_note`, kinds `control`, `panel`, `stage`, `reply`). It cannot change the setup.
A setup without parts gets plain ones, so every setup has a canvas.

## One question, once

A question stands in three places of Mini at once: in the chat or on the canvas, in the top bar, and, over another app, as a pop-up. On the canvas and on the
cards the question itself is the heading and the reason is small under it, and the work panel and the checklist are off while the canvas is open. The top bar and the
pop-up belong to Mini's window and are as they were.

## Where the ideas came from

Looked at on [vibrant.design](https://vibrant.design), which shows the work of others "for inspiration only". Nothing was copied: no picture, code, colour or
layout. These are the ideas that helped, and what became of them here:

| Seen | By | The idea | Here |
| --- | --- | --- | --- |
| Agent Decision Tree Component | Flo | A question opens into branches, and the pick is marked | Questions and choices as branches |
| Agent Task Trail Component | Flo | Steps on a line, with a mark where a yes is needed | The trail in a part, and the hand on the cable |
| Agent Run Task Tracker | sucodee | Progress in pieces, and where it asks first | The pieces on a card in By setup |
| AI Model Router Dashboard | Maxim Kuznetsov | One large figure over a live flow, with the rules beside it | The dial on top, the controls beside |
| Agent Trace Waterfall Inspector | Harsh Singh | A row of facts over the steps | The strip |
| AI Node-Based Workflow Canvas | Omerico | Cards joined by cables | The parts on a cable |
| Allocation Slider Component | Noman | A slider whose ends have names | Controls in steps |

## Left out for now

* The full tests: the owner asked to leave them until the shape is settled. Types are checked, and each screen was looked at in Mini's window on Linux in light and dark.
* Moving the cards by hand, and drawing on the canvas. `Lay out on a board` in Tasks is the place for that today.
* A canvas for a chat without a setup.
* Several tasks on one canvas. By setup and the "Agent work" board show those.
