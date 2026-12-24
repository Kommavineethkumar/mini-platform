# Offers to watch a page

Some pages people open again and again to see whether something changed, and some they reach too early: sold out, not open yet. The page watcher can do that looking. This is how Mini offers it, once and quietly, without becoming one more thing that asks.

It has no Labs switch of its own, and **Stop offering** turns it off. It never watches anything by itself: a watch ([page-watch.md](page-watch.md)) begins with the person's press.

## What a person sees

One line under the page, in the place where Mini's other offers show, a few seconds after they settled on it.

| When | The line |
|---|---|
| The page says its one thing is sold out | Sold out for now. Want to know when it's back? |
| The page says it is not open yet | Not open yet. Want to know when it is? |
| They keep coming back to check | Checking back here? Mini can look for you and tell you what changed. |

Three answers, one press each. **Tell me** starts the watch, with nothing more to fill in, and a notice says what Mini waits for, with **Stop watching**. The x, **Not for this page**, is for good. **Stop offering** turns all such offers off, and its notice has **Keep offering**.

The line never says how often somebody was here. Resting the pointer on it says why it is there and that nothing was sent.

## What "Tell me" sets up

- **The page said "sold out" or "not open yet" in words, once:** Mini tells when the page no longer says them. That needs no AI model.
- **Otherwise:** Mini tells of any change. This is also what happens when the words stand twice on the page, since the other one could stay, and when Mini, which opens the page signed in nowhere, doesn't see them.

Mini looks once right away. A page it can't read (the site refuses, or asks to sign in) is said there and then, and no watch is left behind.

## What it goes by

**The page says so.** Its own data goes first: schema.org offers, product tags, `itemprop="availability"`. Every variant has to be sold out. Tickets with a later `validFrom` are not open yet. Something discontinued gets no offer, because nothing will change. Without such data, words count only when they are all that a box says, near the top, at most twice on the page, and with no button to buy. "Coming soon" also has to lead the page, since it is a small badge on many.

**They come back to check.** Three separate visits in a day (20 minutes apart), or four days out of fourteen with more than one visit on one of them. For a page about one thing, four days are enough.

What people open for pleasure looks much the same, so these get no offer for coming back:

- A front page, in any language of the site.
- A page that leads on: more than a quarter of the visits went on to another page of the same site within ten minutes. That is reading.
- News, blogs, weather, scores, comics and daily games by their address, and lists, articles, videos and games by what the page says it is.
- A page opened once a day, every day. A habit is once a day; waiting for something is several times.
- A page kept in front for five minutes at a time.

## How seldom

- One offer a day at most, shared with the cards Mini suggests ([live-cards.md](live-cards.md)).
- After offers that nobody took, the wait grows: 1, 2, 7, 30, then 90 days. Leaving the line alone counts, so nobody has to say no to be left in peace.
- A page whose line was left alone is not asked about again for 30 days. After a no, never.
- Not while the person types, something plays, a sign-in field is in use, or another line, question or menu is up.

## What it never does

- Look at a private tab, an Agent's tab, an account page, a page with a password box, or a site on the never-store list (mail, banks, health, sign-in) or on the person's own.
- Offer on a page where they are signed in, unless the page is about one thing. A watch opens the page without them and would see another one.
- Read a page on a day when it may not ask.
- Count. How often somebody came back is read from History at that moment, so clearing History clears it, and nothing else is stored.
- Take words from a page. The script answers with fixed words: the kind of page, sold out or not open yet, which of Mini's own short phrases said so, and three yes-or-no answers.
- Send anything. No agent, model or server has a part in the offer.

Kept on this device, per workspace (`browser.watchOffers`): when Mini last asked, how many offers in a row nobody took, whether it is off, and marks of the pages not to ask about. A mark is a short number made from the address, not the address.

## Where it is

| File in `apps/browser/src` | What |
|---|---|
| `core/watchOffer.ts` | The rules, pure |
| `core/watchOfferPage.ts` | The page script and the check of its answer |
| `watchOffer.ts` | When it looks, what is kept, the answers |
| `watchOfferLink.ts` | "Tell me": what the page watcher is asked for, and what is said of it |
| `watchOfferNow.ts` | The offer on show, for Main, without the rest |
| `ui/WatchOffer.tsx` | The line (the kit's `OfferLine`) |

`watchOfferLink.ts` is the only file that knows the page watcher. It calls `browser.watch.list.v1`, `create` and `remove`, and hands the watcher over once per view with `offerWatches({ on, has, start })`. The switch to bring the offers back is in the menu of Watched pages, **Offer to watch pages** (`ui/WatchedPages.tsx`): `watchOffersOn` and `setWatchOffersOn`.

## What it can't do yet

- The words are in English and the languages of [watch-languages.md](watch-languages.md). The page's own data works in every language.
- A page drawn in a frame (the web preview) can't be read, so it gets no offer there.
- A shop that says a thing is sold out only in a picture is not noticed.
