# Reports from facts in several apps

A trip report or a monthly review draws on several apps. The Agent writes it as a note. Each figure, date and name out of an app is a
**fact**: it is copied or worked out by code, says where it came from, and can be read again later without touching what the person
wrote. The model writes the words between the facts and says where each fact is to be read. It never writes a fact's value.

Code: `apps/agent/src/core/document/` (`ask.ts` what was asked for, `work.ts` the values, `show.ts` how they are written, `text.ts` the
note's text and its refresh, `index.ts` both jobs, `serve.ts` the worker), `execDocument` in `core/loop.ts`, and in Notes `src/facts/`.

## The actions

| Action | Who | What |
| --- | --- | --- |
| `agent.report.write.v1` | the Agent in a chat, agents from outside | Makes a note, or adds to one (`id`) |
| `agent.report.refresh.v1` | the same, and routines | Reads the facts again and saves the note |
| `agent.report.facts.v1` | Notes' own view, for the person | The open note's text with the facts read again. Notes puts it in itself, so Undo works |

The first two are loaded by `find_tools` like any app's action, so a run that needs no report does not pay for them. In a chat the loop
carries them out itself: every app is read by a call of its own, and the note is saved by Notes' own action. So the gate, hooks,
walls between Rooms and the check for hidden orders all see each call, and in Ask mode the person is asked **once**, with the finished words.

## What a fact can be

| Kind | Asked with | Example |
| --- | --- | --- |
| One value | `value` | the trip's dates |
| Rows of a list | `rows`, `where`, `calc` | food added up; bills as a table |
| Exact words | `quote` | an amount in a file or on a page: refused unless the words stand there |
| Worked out | `of`, `calc` | what is left: budget minus spent |

It is refused, with what to mend, rather than guessed:

* a total or a count when the app says it left rows out (`more`, `truncated`, `incomplete`);
* a comparison of amounts in two currencies (a sum gives one amount for each);
* a field that is not there (the answer names the ones that are);
* an action that changes something, or one of the Agent's own;
* a figure typed into the text that the person did not write themselves. Small counts (under 10) and years pass.

## In the note

Plain Markdown, so it reads the same when it is exported, copied or opened elsewhere:

```md
I spent €612.40[^spent] this month.

[^spent]: [Spending](mini://open?app=dev.mini.spending), 14 amounts added up. Read 24 Dec 2026, 18:05.
[^rent]: [Rent](mini://open?app=dev.mini.bills&item=mine%3Ab_123) in Bills, as shown there. Read 24 Dec 2026, 18:05.
```

A list or a table has one line under it, `From Bills[^bills]`. In the preview a mark is a small number that leads to its line at the end
of the note and back, and the name there opens it: the very bill, trip or note a figure is from, or the app when it is from more than six. Footnotes a person
writes by hand work the same way.

The exact link is made from the ids in the answer. Each app is asked once what they are called, through `linked.items`
([item-links.md](item-links.md)), as the agent and with its rights (`places.ts`). Unless the app knows every one of them, the mark leads to
the app alone, so it never points at part of a figure's source without saying so.

## Reading them again

"Update facts" stands under such a note. No model is asked, so it costs nothing.

* A new value takes the place of the old one only while the words before the mark are still words that were written for that fact. Bold
  marks round it, text moved elsewhere and an Undo are all fine. Anything else is the person's, stays, and is counted in the answer.
* In a list or a table that holds for each row: one they changed stays, one they took out does not come back, one they added stays.
* An app that does not answer leaves its facts as they were, and the message says why.
* It reads by the Agent's rules and never asks: a read that would need a question is one that could not be read.

How each fact is read is kept by the Agent, by the note's id (`document.v1:<note>`, the newest 200 reports), and not in the note. So a
note that somebody else wrote or imported can't make the Agent read anything, and another app can't use it to see what the Agent may
(`serve.ts`). On another computer the note is all there, without "Update facts".

## Not done

* A team's notes: reports are made as the person's own notes, and "Update facts" is offered only there.
* The same report for the next month is a new one: the month stands in each fact's input.
