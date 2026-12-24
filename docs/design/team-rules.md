# Team rules

"When this happens, do this", set once by a team. *When a task is finished, add a task "Check it" for Priya, due the next day.* A rule belongs to one workspace or project. Routines (`docs/CONTRACT.md`) are a person's own and run on a clock or an event; a rule is the team's and follows its work.

Where to find them: **Here now** › **More** › **Team rules…**, the command bar, and **What your team can do**. They are not offered to somebody who is alone in a place.

## What a rule says

One thing that starts it, and one to three things to do.

- **It starts when** a task is finished, moved to a column by hand, added, or given to somebody (anybody, or one person).
- **It can** add a task (for nobody yet, whoever did it, or a person; with a day it is due), write a comment on the task and tell somebody, give it to somebody, move it to a column, or put it on the team shelf.

It has no name to type: the rule in words is its name, with the names columns and people have now. A rule whose column or person is gone says so. Up to 20 in one place.

A rule cannot finish a task. Only a person can say that work is done, and the Portal refuses it.

## What it may do

A rule runs **in the Mini of the person who did what starts it, as them**. The Portal checks each step as it checks a press of theirs, so a rule can never open, change or show what they could not. It acts only in the place the work was done in, so nothing is shown to somebody who could not see it there. There is no account of its own with more rights.

The words of a comment are the team's, not theirs, so it starts with "Team rule:" on the board and in every inbox (`saidBody`). It answers nothing for them: a rule that writes "Looks good." is no review, and what a teammate asked them there stays unread.

What this costs: when that person did it from somewhere Mini is not running, the rule waits until their Mini is open again, up to a day. After that it is left.

- **Not in a chain.** What a rule writes carries `via: "Team rule"`. An event with that in its detail starts nothing.
- **Once.** The first Mini to write the run's entry goes on (`ifSeq: 0`; the id is a hash of the rule and the event), so two computers do it once. The same rule leaves the same task alone for ten minutes after it ran, so moving it back and forth does not repeat it.
- **After the task has come to rest.** The rule looks 2.5 seconds after the last change and goes by where the task is then. One that was moved on is not in the column it passed.
- **Not for what was done before.** A rule sees to what is done after it was set, changed or switched on.
- **Not in a flood.** 20 runs a minute at most, and it says so.

## Seeing it, and stopping it

- The person who set it off reads a notice with **Undo** and **Show rules**.
- **What they did** lists the last 100 runs of a month: the item, each step and whether it went through, who set it off, and when. Everybody in the place can read it. Your own can be taken back there.
- Undo deletes the task it added unless somebody has touched it, gives the task back to the person or bot that had it, moves it back, and takes it off the shelf if the rule put it there. What was written stays, because it was read.
- Each rule has a switch, for everybody. **Run these rules for what I do** is a person's own switch, and only their own word counts for it.
- Each rule says who added it, and who changed or switched it last by the Portal's word.
- Whoever may only look, and guests, read the rules and what they did, and have no controls.

## Where it is

Two core rooms (`sdk/types/coreRoom.ts`), with the Portal's rules for who may write:

- `rules`: `rule-<id>` holds `{v, when, does, on, by, pos}`; `off-<userId>` holds a person's own switch and counts only when the Portal says they wrote it.
- `ruleruns`: `run-<hash>` holds `{v, rule, words, item, steps, state, who}`. `who` must be the one who wrote it. The Mini that writes a run takes out what is old.

A rule from a newer Mini that says something this one does not know is shown, can be switched off, and does not run here: a rule with a part left out would do something else than the team said.

Code: `sdk/types/teamRules.ts` (what a rule may say, whether it fits, what is kept), `ui/shell/src/state/teamRulesOpen.ts` (in every window, small), `teamRulesRun.ts` (runs them), `teamRulesStore.ts` (reads and keeps them), `ruleDraft.ts` and `frame/RulesDialog.tsx` (the dialog). Tests: `teamRules.test.ts`, `teamRulesRun.test.ts`, `Rules.ui.test.ts`, and `teamRules.e2e.test.ts` with four people on a real Portal.
