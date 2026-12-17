# Every size at once (Builder, Labs)

Turned on with the Builder setting `labsAllSizes` (also in Settings › Labs). Off by default.

## What it does

The **Device size** switch above your app gains a fourth choice, **All**. It shows your app three times side by side: on a
phone (390 px wide), a tablet (768 px) and a wide screen (1280 px). All three are drawn to one scale, so a phone looks as much
smaller than a wide screen as it really is, and each copy is as tall as the stage allows.

Each copy is live: you can scroll it, type in it and press its buttons. What you do in one copy stays in that copy. The live app
stays loaded behind them, so going back to one size keeps where you were.

Under each copy is its name and a line that says whether it fits:

- **Fits**, or
- what does not, in plain words: "The table runs 84 px off the side." and, on a phone, "2 buttons are small to tap."

The part that runs off is outlined in that copy. When any size needs a change, **Ask for a fix** puts a change request in the
chat box, naming each size and part ("Make the app fit every screen size: on a phone (390 px wide), the table runs off the
side…"). Nothing is sent until you read it and press Send.

Pressing a copy's name shows only that size. Pointing, editing text and comparing work on the one live app, so starting any of
them goes back to one size.

## Where it comes from

Framer's breakpoint view (every breakpoint of a page side by side) and Lovable's device toggle in its preview.

## What Mini adds

- **Each copy looks at itself.** A small checker inside each copy measures, after load and whenever the app changes its page,
  which part runs past the right edge and how far, and (on a phone) which buttons are shorter than 32 px. It names the
  outermost part that runs off, not each of its children.
- **It knows the usual fixes are fine.** A wide table in a box that scrolls sideways, and a drawer kept wholly off screen until
  it opens, are not marked.
- **The finding turns into a change in one press**, as your own words, like the other fixes in Builder.
- **One scale for all three**, so the comparison reads true, where most tools fit each device to its own box.

## Safety

Each copy runs in its own copy of the preview sandbox (`allow-scripts allow-modals`, opaque origin), with the same start data
as the stage and no channel back but the measurement it posts. The checker only reads the page and sets one outline on the
part it names. Nothing new is granted to the app, and no copy can reach Builder or Mini.

## Not done

- Heights other than the stage's, and sizes other than these three.
- Scrolling the three copies together.
- Checks beyond width and tap size (text too small to read, contrast).

## Code

`apps/builder/src/core/sizes.ts` (scale, words, fix request, the in-frame checker `bootFit`), `src/ui/AllSizes.tsx`,
`src/ui/PreviewPane.tsx` (the All choice), `src/core/preview.ts` (`fit` option of `buildAppDoc`). Tests:
`apps/builder/test/sizes.test.tsx`.
