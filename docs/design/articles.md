# Articles

One calm place in Mini for reading: new posts from the sites a person follows, and pages they saved to read later, with
their pictures, without a connection.

## Why an app of its own

* The Reader opens a person's own PDFs and has no network. Following sites needs to reach any site, and that permission does
  not belong next to private documents.
* The Browser's reader mode is for the page in front of you. It keeps nothing.
* Articles is optional: it is in the Library and is not part of the first set of apps. Installing it is the switch.

## What makes it calm

1. **It ends.** New is a finite list with a line at the bottom: "That's everything new." There is no endless scroll.
2. **It never piles up.** An unread post leaves New after 14 days and waits under its site. Following a site brings its three
   latest posts into New, not its whole past. No badge and no unread count on the app.
3. **Quiet sites first.** A site that posts twice a month comes before one that posts forty times a day. Each heading says how
   often the site posts, so the order explains itself. A busy site shows its three newest posts and folds the rest in one row.
4. **You see what you are signing up for.** Before following, a person sees the site's name, its last posts and how many posts a
   week to expect.

## Screens

* **New** · **Saved** · **Sites**: three tabs. One primary button, **Add**, takes any address and offers both things that can be
  done with it: follow the site, or save the page.
* A wide window shows the list beside the article. A narrow one shows the article over the list, with Back.
* The article is set in a serif face at a comfortable measure, drawn from typed blocks.
* A post whose site sends only its first lines says so and offers **Get the whole post**.

## From the Browser

* **Read page later** (the Browser's own list of addresses) also keeps the page itself here while Articles is on: one press, one
  thing to learn. The page is read as the person sees it, so a page behind a sign-in is kept too.
* **Follow this site** opens Add with the feed the page names. Nothing is followed until the person presses Follow there.
* Private tabs are never handed over.

## Moving in and out

* **Bring sites from another reader** (the "..." menu, the first screen, and Mini's launcher) reads the file other readers write (OPML;
  `core/siteList.ts`), chosen, dropped or pasted. It shows every site in it with a tick before any is asked anything, says which are
  followed already, and never ticks more than there is room for.
* The sites are then followed three at a time while the person reads on. Ones that do not answer are passed over and listed at the end
  with the reason and **Try again**. One **Undo** takes all of it back. It runs in the open view: when Articles is closed, the rest is
  not followed, and choosing the same file again goes on where it stopped.
* **It does not flood New.** A site followed by itself brings its three latest posts. One brought with others brings at most its newest,
  and only when that is from the last two days (`quiet`, `FRESH_ON_BRING`): the person has mostly seen the rest in the reader they come
  from. Older posts wait under the site.
* **Take your sites with you** saves the same kind of file, `my-sites.opml`: names and addresses, nothing of what was read. It is an
  ordinary download, so it needs no permission.

## In the article

* **Find in this article** (Cmd+F, Ctrl+F) paints its marks over the text (CSS highlights, or boxes where the engine has none), so the
  article's nodes do not change and a word is found across a bold span. Jumping between matches is not counted as reading.
* **A passage knows its page.** Words selected in an article go to Mini's selection card with the page's address and title
  (`ui/origin.ts`), so a note or a question names the page, not Articles. Only for a page with a web address, and the address goes
  without what can carry a session.

## Ready offline

A site can be set to keep its new posts ready. The copies are made quietly while Articles is on screen, stay out of Saved (the
person did not save them) and go after 14 days. Pressing Save on such a post moves its copy to Saved.

## Words

Follow, unfollow, site, post, saved page. Not feed, RSS, Atom, OPML, import, subscription, unread count or offline cache; those stay in
search keywords and under "Technical details", and ".opml" in small print where a person has to recognise the file.

## Safety

* What a site sends is a stranger's text. It becomes typed blocks (`core/types.ts`, `core/blocks.ts`) drawn with text nodes. No
  HTML from a site is ever put in the page, so no script, style, form or frame can arrive with it.
* Only http and https links are kept. A link opens in the Browser and shows where it goes.
* The host makes every request, with no cookies, to public addresses only (`publicOnly`).
* Pictures are fetched by the host when a person opens or saves something, checked by their first bytes, and kept as pictures (never
  SVG). What the view keeps is redrawn on this device first. One- and two-pixel pictures are left out: they exist to count readers.
* The Agent and outside agents cannot use these actions yet. Whether they may read what a person follows is the person's
  decision, not ours.
