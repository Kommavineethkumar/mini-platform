# App pictures (Builder, Labs)

Turned on with the Builder setting `labsAppPictures` (also in Settings › Labs). Off by default.

## What it does

On Builder's Start screen, each card under **Your apps** shows a small picture of that app's own first screen above its name,
with a thin line in the app's own accent colour. A press anywhere on the card opens the app, as the name does. The twelve
newest apps get a picture; older ones keep their first letter. A picture is read again only when its app has changed.

## Where it comes from

Lovable's project list and most app galleries on Dribbble show a picture of each project, because people find their work by
how it looks, not by its name. "Untitled app" and "Tally (another way)" are hard to tell apart as words.

## What Mini adds

- **The real app, not a screenshot.** Builder already keeps each app's one HTML file, so the picture is the app itself drawn
  small. There is no capture step and nothing to go stale between saves.
- **Sealed.** Each picture has its scripts, frames, embeds and event attributes taken out (`apps/builder/src/core/pictures.ts`),
  runs in a frame with nothing allowed (`sandbox=""`: no scripts, forms, navigation or same origin), and starts with a content
  policy that stops it from loading anything from the network. It shows what the app's markup and styles draw before its
  scripts run.
- **The accent line** comes from the app's `--accent`, so apps restyled with Quick style are told apart at a glance.

## Limits

- An app that draws everything with its script shows only what its markup has (often just its heading and empty areas).
- The picture is a fixed height and drawn at a quarter of a wide window, so very tall first screens show only their top.
- Not seen running in a live Mini yet: checked with the tests in `apps/builder/test/pictures.test.tsx`.
