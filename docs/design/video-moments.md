# Moments of a video

Labs, Browser setting `labsMoments`, "Keep moments of a video", off by default.

While a video or a recording plays in a tab, "Keep this moment" notes the time and the video goes on. A rail beside the page collects the
moments: the time, what is being said there when the page has captions, and a line for the person's own words. Pressing a time goes there.
"Save to Notes" makes one list of them, each line starting with a link such as `[12:34](address)`. The link opens the video at that moment
from any app, and goes to the tab that already shows the page.

## The address holds the place

There is no field for a time between apps. A moment is the page's own address with the site's way of saying a time
(`sdk/js/src/pageMoment.ts`): `t=754s` in a YouTube address, `#t=754s` on Vimeo, and the web's media fragment `#t=754` anywhere else. So
whatever keeps a plain link keeps the moment, and the link works outside Mini.

* `sourceUrl` keeps what stands after `#` only when it is exactly a moment (`#t=` and up to six digits, with or without `s`). A token, a
  route or a place on the page is dropped as before.
* `sourceKey` leaves the time out, so a page is one page, whichever moment is named.
* A site that keeps its own page after `#` (`#/lesson/3`) has no room for a time: its list links to the page.

## Coming back

An address with a moment, from `open.url` or from the view params `{ url }`, goes to the open tab with the same page, signed in the same
way, never a private, snoozed or agent's one (`core/moments.ts` `momentTab`). In another pane the time is passed along as `moment`. With no
such tab it opens as any link does. Then `momentOpen.ts` waits for the page, looks where its player is and moves it only when the site did
not. It never starts or stops it. No player, a live one, a shorter one or one that won't move: the page stays, and one line says so.

## What is read and kept

* The page is asked for its player when it has loaded or its address changed (twice, a few seconds apart, only in front and with the lab
  on), so the menu row is there only when there is something to keep. A moment is read on the person's press.
* Words come from the captions the page shows, or from the ones it lists for its video, at most 200 characters. They are untrusted text:
  drawn as text, and without Markdown's own characters in the list.
* Kept per page on this device (`browser.moments`): at most 200 moments a page and 100 pages, 150,000 characters in all, oldest first out.
  "Site data" in Clear browsing data, and Forget this site, take them along.
* A private tab's moments stay in memory and go with the tab; "Save to Notes" is not there. An agent's tab has none, and no action hands
  a moment to an agent or another app.

## Limits

A player inside another site's frame on the page can't be reached. A live stream has no fixed time. On a page with several players the one
that plays with sound is meant, then the largest.
