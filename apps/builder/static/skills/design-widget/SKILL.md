---
name: design-widget
description: Choose and shape a home widget for an app in Mini, a figure, a ring, a chart, an agenda or a list, so that one glance answers one question. Use when an app gets a widget or a widget says too little.
---
A widget answers one question at a glance. Mini draws it, in the person's theme, in light and dark, small, medium and large; the app only says what to show. So the design is the choice of the question and of the form.

## 1. One question

Write down the question a person has when they are not in the app: "How much is left this month?", "What is next?", "Am I on track?". One widget answers one. The answer is worked out from the person's own records, never from examples.

## 2. The form that answers it

- **How far along, with an end** (a budget, a goal, a checklist): a ring. `{"progress":{"value":340,"max":500},"label":"Spent in May","caption":"$160 left"}`. The ring says "340 of 500" by itself, so the caption never repeats it. When what is left has names, give them: `"items":[{"title":"Lee Wong","subtitle":"Sunflowers"}]` stands beside the ring.
- **Is it going up or down** (weight, sales, hours): a chart. `value` is the figure above it, and it has to answer the label: under "Orders this week" it is the week's total, not the last day's. For a level, like a weight, leave it out and Mini shows the newest point and how far it moved. `{"points":[["Mon",3],["Tue",5],["Wed",4]],"chart":"bar","value":12,"label":"Orders this week","caption":"best on Tuesday"}`. Add `unit` for a unit (`"kg"`). `bar` for separate days or things, 5 to 12 of them; `area` for something that flows, 7 to 30 points.
- **What is next** (visits, deadlines): an agenda, soonest first, with real times. `{"items":[{"title":"Kim, haircut","time":1767258000000,"subtitle":"45 min"}],"label":"Today"}`
- **Which ones need me** (overdue, unpaid): a short list, worst first, each with an icon and a badge. `{"items":[{"title":"Studio lease","subtitle":"Due Friday","badge":"$900","icon":"clock","tint":"warn"}],"label":"Unpaid"}`
- **One number that stands alone**: a figure. `{"value":"$1,240","label":"Owed to you","caption":"3 invoices","delta":-120,"good":true}`

A figure is the last choice, not the first: a ring or a chart says the same number and what it means.

## 3. The words

- `label` is the question in two to four words: "Spent in May". Not the app's name.
- `caption` is the one fact that makes the number mean something: what is left, compared with what, by when. At most six words.
- Numbers as people write them: a currency sign, a unit, no more than one decimal.
- `tint` marks a state, not decoration: `ok`, `warn`, `danger`. Leave it out when nothing is wrong.

## 4. When there is nothing yet

Save nothing until there is something true to show. Mini then says to open the app.

## 5. Look, then fix

Read the label, then the figure: is it the answer, for the whole period the label names? Is anything said twice? At the small size, does the answer still show? If the caption were gone, would the number still make sense? If the list had one row, would it still be worth the space?
