# One part of a web page, found again

A person points at the one part of a page that matters: a table, a status line, a row of a list, a number. Mini writes down what is
steady about it and finds it again later, also after the page around it changed. Anything in the Browser that follows, reads or shows
part of a page can use this: a page watch, an answer brought back from a page, a price.

| File in `apps/browser/src` | What it does |
| --- | --- |
| `core/pagePart.ts` | `describePart`, `followablePart`, `findPart`, `readPartRef` and the type `PartRef`. Pure |
| `core/pagePartTree.ts` | The page as a list of elements, the same from a page fetched as text (`treeOfHtml`) and from an open one (`outlineScript`, `treeOfAnswer`), and `linesOf`, the part's lines |
| `core/partsPicker.ts`, `partsPicker.ts` | Pointing at it on the page, the picker that live cards use |

## Using it

```ts
// Picking, on the tab in front. PICKER_OUTLINE answers the page with the picked part marked.
const pick = await pickParts(tabId, { max: 1, one: true, deep: true, tip, onChange, onEnd });
const tree = treeOfAnswer(await evalIn(tabId, PICKER_OUTLINE));
const part = tree?.picked != null ? followablePart(tree, tree.picked) : null; // { ref, el, wider } or null

// Later, in the worker, from a page fetched as text.
const now = treeOfHtml(html), found = findPart(now, ref);
if (found.el) linesOf(now, found.el); else found.why; // "gone" or "unsure": there is nothing to say about the part
```

* `ref` is plain data, under 4 KB. Read it back with `readPartRef`: anything malformed is no description.
* `ref.name` and `ref.says` are for a person: what the part is called and what it said when it was picked. They are the page's own words,
  so draw them as text, and quote them in a prompt.
* `ref.deep` says that the part stands inside a component or a frame. A page fetched as text does not hold it; open the page instead.
* No answer is never a change. Tell the person that the part can't be found and let them pick again.

## What it goes by

| Reason | Example |
| --- | --- |
| The site's own mark, or an id that looks written by a person | `data-testid="stock"`, `#standings` |
| Its own heading or caption, or the label its text begins with | "Orders (3)", "Status: In transit" |
| The label the page puts beside it | `<dt>Expected</dt>`, "Dollar:" |
| The heads of a table's columns, and the head over a cell | Order, Item, Status |
| The name of the row or card it is in | "Order 48377", a link, a heading: words that no row beside it has |
| Its own words, when half of them are still there | A list whose entries come and go |
| Its neighbours, or a class that only it had | A line between the same two lines |

Tags, class names, the elements around it, the heading above it and its place add to the score. They are never enough alone. Class names
and ids that a tool made up are left out.

Three rules keep it from answering with another part:

1. **A row is known by its name, never by its number.** With the name gone, the row is gone.
2. **Two parts that fit about as well are no answer** ("unsure").
3. **It is tried at once.** When a part is described, it is looked for as if every word in it had changed, and then in the page with the
   part taken off. If it would be lost in the first, or something else would answer in the second, it is not described. The person is
   offered the part around it (`followablePart`, `wider`): the list instead of a row that has no name.

## How well it does

On the sample pages (`test-support/changedPages.ts`: 8 pages, 31 parts), `core/pagePart.test.ts` holds these numbers:

| Change | Found |
| --- | --- |
| Other values, new rows on top, rows in another order, a banner, extra boxes, other class names, sections in another order | 31 of 31 each |
| No ids or marks; tables and lists drawn with boxes | 30 of 31 each |
| A redesign: all of it at once, with other values | 27 of 31 |
| The part or its row taken off, with each change (400 pages) | Never another part |

What is not found is said to be gone. On 1,311 parts picked at random from 55 long pages that were not written for this, a quarter had
nothing steady and were refused at the pick; the rest was found in 8,561 of 8,667 changed pages, gone in 105 and wrong in one: a line
that lost its id and its number while a stranger was put in its place.

## Picking

`deep` sees into the page's open components and the frames of the same site. A frame of another site can't be read, and a press on it is
refused with `frame`. `one` has room for one part: the next press takes its place, and a press inside it takes the smaller part.

![The outline on the page and the bar above it](page-parts-pick.png)

The bar above the page names the part, has a box for what to tell about, and one button, **Watch this part**. A part that can't be told
from the ones beside it is not taken: the outline grows to the part around it, and the bar says so.

Without a pointer: the arrows walk (Up and Down out and in, Left and Right to the part before and after), Space takes the part outlined,
Enter takes it and is done, Escape stops. Each part walked to is scrolled into sight and said to a screen reader.

## Known limits

* A page read as text holds what the site sent, not what its scripts draw. A value that a script fills in needs the page opened.
* A closed component (a closed shadow root) can't be looked into. The component as a whole can be picked when it says something.
* A page of more than 20,000 elements is read up to there.
* A part with no name, no label and changing neighbours is lost when its own words change as well. It is said, not guessed.
