# Dark websites

In a dark Mini at night, a white website is a lamp in the face. With this on, websites that have no dark look of their own are shown dark, as if they had been made that way.

Labs switch: **Dark websites** (Browser app setting `labsDarkPages`, off by default). Pages follow Mini: dark Mini, dark pages. There is no other setting.

## What a person sees

- A page opens on Mini's dark ground, not on white, and then shows dark.
- Brand colours, buttons and badges stay themselves. Photos and videos are not changed. A dark logo on a see-through ground is turned light, or gets a soft light plate.
- **Dark page** in the page menu, with a tick. Untick it, and that site always shows as its site made it. The same row is in Site information. Where the site is dark by itself there is no row, and Site information says so.

## Ask the page first

Mini already tells pages that its look is dark (`prefers-color-scheme`), so many sites are dark on their own. When a page's style sheets are in, the script looks at 49 points of the window and at the ground behind the page. If most of it is dark, the page is left alone. It is asked again after it has loaded, for pages that open dark and turn light.

## How a page is turned

`apps/browser/src/core/darkPage.page.js` runs in the page.

1. **Colours are turned where the site wrote them**: in its style sheets and `style` attributes, in place. So the order of rules, hover colours, and everything the page adds later keep working, and rows that arrive later cost nothing. Names for colours (`--ink`) get a turned twin for each use, because one name can be a ground here and words there. Names that hold bare numbers (`255 255 255`, `0 0% 100%`) are understood.
2. **What the style sheets don't say is put right on the drawn page**, in slices of 12 ms: old attributes (`bgcolor`), pictures with dark ink, words on a colour that stayed. Words that had 4.5 to 1 have it after.
3. **Where the page's style sheets may not be read** (they come from another site without its permission), and the page is still light after step 1, one filter over the page does it. Pictures, videos, dark parts and brand colours are turned back. This is coarser: very bright spots in photos lose a little, because two filters don't undo each other exactly.

| Colour of | Becomes |
|---|---|
| A light ground | A dark one of the same hue. White is Mini's ground; greys stay apart from it. On a grey page, white cards stay the lighter ones |
| A colourful ground (OKLab chroma 0.095 or more) | Itself; very light ones a little deeper |
| Dark words and icons | Light, same hue |
| Edges | Quiet. A thin wash of black becomes one of white |
| Shadows | Black, a little deeper |
| Anything that fits a dark page already | Itself |

Why not a plain invert: it turns brand colours into others, and shows photos through two filters on every page. Why not a style on each element: hover colours stop working, and the page's own changes have to be chased.

## No white first

The Browser hears of a new page a moment after it has started, and a small page can draw itself before that. So a page made while the switch is on opens with `startGround` (`host.webview create`, CONTRACT § 3.1): the engine lays Mini's ground over each new document until the script has judged and turned it, 0.9 s at most. Filmed at 30 pictures a second in a debug build, seven kinds of page showed white for 30 to 500 ms without it and never with it.

## What stays as it is

- Private tabs, an Agent's tabs (what the Agent sees is the site), Reader, PDFs, pictures opened by themselves, and Mini's own pages.
- Printing and Save as PDF: the colours go back before the page is printed (`beforeprint`, and by the Browser itself).
- Pages while the system sets the colours (forced colours).
- Words in an editor on a page: the script never writes into them, so a mail does not go out in other colours.

Nothing moves or fades. A site's own colour fades are finished at once when the page is turned.

## What it costs

Measured in WebKitGTK on a busy four-core machine. A page of 5,400 elements that keeps growing: slices of at most 30 ms, and two longer breaths of 32 to 71 ms, which are the engine working out the page's styles and places (its own style pass alone took 36 ms there). A page with 8,000 rules: 0.8 to 1 s behind the ground, with one change of 126 to 142 ms at its end. After that, new rows cost under 10 ms a batch.

## With other features

Highlights use a thinner wash on a dark page, so a page's main words keep 4.5 to 1 under them. Mini's bar takes the page's colour after it was turned; under the filter it keeps its own. A live card copies a turned page dark.

## What is kept

A list of sites that show as they were made (`browser.plainSites`, host names, in the workspace), kept and read like muted sites. The layout editor's store for websites could not hold it: it belongs to the shell and takes sizes and order only.

## What it can never do

- Read or send anything. The script answers with one of five words: still looking, turned by its colours, turned by a filter, dark by itself, or aside for the printer.
- Ask for a style sheet again to read it: that would be a new request to a site.
- Change a page's words, links or order. Switched off, every colour goes back, except where the page itself has written another since.

## What is not covered

- Pages inside a page (embeds) stay light, on a plate where they are see-through.
- A photo laid under words by its position, not as their background, is not known to be there. Dark words over it turn light.
- `lab()` and `lch()` colours, and colours put together from three separate names, are only put right on the drawn page.
- The Chromium and Mini Chromium engines ignore `startGround`, so a page there may still flash.
