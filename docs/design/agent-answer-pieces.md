# Tables and charts in an answer

An answer of the Agent can hold tables and charts that a person works with, not only reads.

## A table

Any Markdown table. It looks as it always did: numbers stand to the right unless the answer says otherwise.

- **Press a heading** to put the rows in order: once up, twice down, a third time back to the answer's own order. Numbers go by size
  ("$1,200", "~1.2k", "4.5%"), days by date, words by name. Empty cells come last both ways.
- Three quiet buttons come with the pointer or the keyboard: **Show as a chart** (when it holds numbers worth drawing), **Copy table** and
  **Open full size**.

## A chart

The Agent writes a code block called `chart`: a few lines and a Markdown table.

```chart
title: Rain by month
type: bar
unit: mm
source: my rain gauge
| Month | 2025 | 2026 |
| --- | --- | --- |
| Jan | 48 | 61 |
```

`type` is bar, stacked, line, area or pie, and may be left out like every other line. The shape was chosen so that it can be drawn row by row
while it is written, costs few tokens, and reads as a table wherever nothing draws it.

- The pointer or the arrow keys tell each point in full. A press on a name hides or shows that series.
- **Chart options** has the other kinds that are true of these numbers, the numbers themselves, the picture, and Tables or a CSV file.
- Bars always start at zero. Bars with long names lie down. A missing number leaves a gap. Parts of a whole need numbers of one sign.
- Two units ("$" and "%") are never drawn on one scale: pressing the name of the other shows that one instead.
- Up to 6 series and 400 points are drawn. The rest is in the numbers, and the chart says so.

## Full size

The table in the grid of Tables (`@mini/tables`): find words, keep only some rows, widen columns, add up from a heading's menu. **Chart**
draws the rows that are left. **Open in Tables** keeps them as a new CSV file in the workspace through Files, with Undo, and opens it. A name
that is taken gets a number.

## What it may do

Nothing in an answer is run. A chart is read into numbers and text (`core/pieces/chart.ts`), and only shapes made by Mini's own code are drawn.
What cannot be read as a chart is shown as the table it holds, or else as its text. In an answer written by someone else (`inert`) nothing
offers to open Tables. Nothing leaves the chat before a button is pressed.

The Agent is told how to write a chart only where a person reads the answer in its chat (`charts` in `core/prompt.ts`): not a sub-agent, not
mail, not a run that a trigger started.

## Around it

- **Export:** a saved page, the PDF and the picture have the chart drawn; a copy for a mail or a word processor has its title and its table;
  Markdown keeps it as written, so Mini can read it back; text has its title and its numbers.
- **Highlights:** the cells and headings of a table can be highlighted, sorted or not. The drawing of a chart cannot.
- How a table was sorted and a chart was drawn lasts as long as the window is open. It is not saved with the chat.

## Where

| Piece | File (`apps/agent/src`) |
| --- | --- |
| Reading cells, order, CSV | `core/pieces/table.ts` |
| The `chart` block, what can be drawn, the Agent's instructions | `core/pieces/chart.ts` |
| A chart as shapes, and as SVG text for a page or a picture | `core/pieces/draw.ts` |
| In the chat | `ui/pieces/TablePiece.tsx`, `ChartPiece.tsx`, `ChartPlot.tsx` |
| Full size | `ui/pieces/PieceView.tsx` |
| Tables, files, the clipboard | `ui/pieces/host.ts`, `out.ts` |
