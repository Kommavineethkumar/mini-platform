# What went wrong? asking about one finished run

Date: 2026-12-24. Status: built. Stage 7b ("Diagnose") of `2026-12-11-run-health-design.md`, sections 8 and 11.

## What a person gets

A run that Mini noticed a problem in, or that failed, has a quiet **What went wrong?** beside its Noticed line. An open Issue has
it too, for its latest run. It opens one sheet: what would be sent, the exact text one press away, and one button that names the
model and the price. The answer is three plain lines: what likely went wrong, why, and what to do.

For a chat there may be a message to try next. It goes in the message box, or is copied; it is never sent by itself, and the
sheet says it undoes nothing. For a bot there may be a small change to its instructions, shown as now and with the change. It
opens in the bot's settings, typed in and not saved.

While background AI is off, or its model and price were not agreed to, the same sheet shows the same preview and offers
**Turn on** in place of the question. Turning it on sends nothing.

## Choices

| Question | Choice | Why |
| --- | --- | --- |
| The name | "What went wrong?" everywhere, not Diagnose or Explain this run | It is what the person would ask. |
| Applying a bot's change | It lands in Bot Studio's unsaved draft; Save there keeps a version, and Restore takes it back | One way to change a bot. The person sees it among the other settings, and "Check this change" works on any unsaved draft. |
| A change that does not fit | Not offered: its passage must be in the instructions exactly once, now, and the result inside every limit. Checked when the answer comes, when it is opened again, and once more in Bot Studio | Half a change, or one in the wrong place, is worse than none. |
| What the model can decide | Nothing. The reply is one object read field by field; other keys are dropped; anything else is "could not be read" and is not asked again by itself | The run's text may have been written by a stranger. |
| Links and addresses in a suggested text | Left out unless the person had written them already, as are messages that start a command | They are the one harm a suggested text could carry past a quick look. |
| What is sent | The digest of stage 5, the ids of what was noticed, and for a bot its instructions with secrets out. A sentence of the answer that quotes what a step was given or returned, even in part, is left out | The answer often repeats a result. Paraphrase cannot be caught, so the sheet says what is sent instead of promising more. |
| The press | What goes must be what was shown: a run, bot, model or price that changed meanwhile is shown again and nothing is sent | The price and the text are what the person agreed to. |
| The limit | The day's limit, then "Run anyway" up to twice it, then nothing | Section 8. |
| A refusal by the organization | "Skipped", and nothing is spent. Any other try that went out counts, whole when its size is not known | The limit errs toward spent. |
| Keeping the answer | In this view's memory only, so opening it again does not pay again | Nothing new to protect, export or delete. |

## Left out

- Judged signals (7a) and custom questions (7c). Agreeing here covers questions the person presses for. Reading runs unasked is a
  different thing to agree to, and 7a should ask again.
- Stored diagnoses (section 2 names a record for them).
- A change to anything but a bot's instructions, and applying one without opening its settings.
