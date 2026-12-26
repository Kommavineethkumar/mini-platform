# Compare sources

Settings › Labs › **Compare sources** (Agent app setting `labsCompare`, off by default).

## What a person gets

Attach 2 to 6 sources to a message: open tabs, PDFs, notes, files, chats. **Compare these** shows beside them (and `Compare
sources…` in the message box's Add menu). It opens a small sheet for up to 8 questions, one on each line. Left empty, the Agent
chooses them. The comparison goes out as an ordinary message ("Compare these 3 sources." and the numbered questions), so it
is seen, stopped, paid for and sent again like any other.

The answer is a table: a column for each source, a row for each question. A cell is one of three things:

| Cell | Shown as |
| --- | --- |
| The quote stands in that source | the answer, the source's words, and a small check with "Found in the source". Pressing the words opens the source there (a page at the passage, a PDF at its page) |
| The quote is not in that source, or there was none | the answer and "Not found in the source". What the model quoted waits behind it, in a sentence that says it is not there |
| The source does not say | "This source does not say", in a quiet colour. When only the start of a long source was read: "The part that was read does not say" |

`Copy as table` copies cells for a spreadsheet. `Save to Notes` keeps the table, a `## Quotes` part with each found quote and its
source line in the form Notes reads back, and `## Sources`.

## Why a table and not prose

A model can write a quote nobody wrote, and in prose nothing gives it away. Here every quoted passage is looked for on this
device, in the text the message brought. The card never claims more than that: the line under it says that Mini checked the
words, not whether the answers are right.

## How it works

* `apps/agent/src/core/compare.ts` (pure). `compareAsk` reads what is asked back from the message itself, so a message that waits
  in line, is sent again or is edited needs nothing kept beside it. `compareRules` goes to the model ahead of the attached blocks, never
  with a source's title in it. The answer is one JSON block, read strictly: every row, one cell for each source, no question left out.
* `sdk/js/src/quoteCheck.ts` (pure; Flashcards checks its cards with it too). Line breaks, curly quotes, kinds of dash, soft hyphens, joined letters, Markdown marks
  and words broken over two lines are folded on both sides. A changed letter, a left-out word or two passages joined into one
  is not found. Part of a word or of a number is not found either.
* When the run ends, the block in the reply becomes a plain Markdown table that says "(not found in the source)" in words, so a
  copy, an export or another view never shows JSON or an unchecked quote. The checked cells are kept on the run
  (`Run.comparison`), and the card stands where the table is (`src/ui/CompareCard.tsx`), also after a reload.
* **Anything else falls back.** A block that is not as asked is shown as it was written, under a sentence that says none of it is
  backed. A block that was cut off says the table was not finished.
* While it is written, the reply shows "Filling in the table…" in place of the block.

A source is only what was attached, so a private tab cannot be one. A run that used a private tab gives Notes no address and no
source line. It is not offered in a bot's chat, in plan or review mode, or with a bot's chip on the message.

Tests: `apps/agent/test/compare.test.ts`, `test/quote-check.test.ts`, `test/compare-ui.test.tsx`.
