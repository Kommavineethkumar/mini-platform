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

## Sites that offer nothing to follow

Many sites have no feed. Add then looks at the page itself, finds the list of headlines on it, and shows the same preview, with one
sentence that says what this means: "This site doesn't send its posts to other apps, so Mini will look at the page itself, once an
hour at most, and may miss some." A real feed always wins: it is looked for first, in the page's head and in the usual places.

* **What counts as a post** (`core/pagePosts.ts`). The same kind of link in the same kind of place, repeated, on the same site, with
  words long enough for its script to be a headline. Menus, tags, authors, page numbers, "read more", prices and lists called
  "Popular" or "Related" are left out. A page that is no list of posts (an article, a shop, a sign-in page, an app that draws itself)
  gives nothing, and Add says so. We would rather miss a site than follow nonsense.
* **What counts as new** (`core/pageCheck.ts`). An address that was not there before. A headline edited later, another order, or a post
  that went and came back is not new. When most of the list is new at once, the site was probably rebuilt: a headline we know is the same
  post at a new address, and of the rest at most three posts without a date come into New.
* **Opening one** gets the whole post at once, because there is nothing else to show. Ready offline works too: a copy is made of the
  post's own page, and none when that page cannot be read.
* **When the page changes** and no list is found three checks in a row, Sites says "Mini no longer finds the posts on this page." What
  was there stays, and the checks go on, less and less often.
* **A polite visitor.** One page, never the pages behind it. At most once an hour, every three hours when nothing came for two days,
  every six after two weeks; only what changed, where the site can say so; longer waits after each failure.
* **`robots` in a page is not asked.** `noindex` and `nofollow` speak to search engines, which copy whole sites for everybody. This is one
  person's reader opening one page that they chose, as a bookmark would, and nothing is passed on. A site that refuses us (403, 429) is
  left alone longer each time.
* **What it cannot do.** Posts that only a page's script draws, release notes that are all on one page, and dates without a year.
* The Browser offers "Follow this site" only on a page that names a feed. For other sites, Add is the way.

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

## The short version

Behind Labs (`labsShort`, off). With three or more new posts, New offers **The short version** beside the line that counts them. Nothing
runs until it is pressed. It is one page of single lines, by site in the order of New, and it ends: "That's the short version."

* **A line comes from one post.** Each post goes to the host's `condense` in a call of its own (`articles.line.write.v1`, level `line`),
  so what a post says can only ever reach its own line. At most 20 a press, three at a time; the rest stand in their own words, with
  **Shorten the rest**.
* **A line is words.** `core/lines.ts` strips marks and addresses, and throws the whole line away when it has a number, a web address
  or an e-mail address that the post does not have, or hardly shares a word with it. Digits are checked in every script; numbers
  written as words ("eleven") are not. Pressing a line opens its post, and nothing on the page opens or runs by itself.
* **It works without a model.** A post with no line shows its own first sentence, marked "In its own words", with its title under it. When
  no line can be had at all (no model, not allowed, limit reached, no connection), one sentence at the top says so and what to do.
* **A story is told once.** Posts of different sites about the same thing share a line, with "Also: …" for the others. `core/stories.ts`
  decides it on this device from the words of titles and first lines, and leaves posts apart when in doubt. Titles in a script
  without spaces between words (Japanese, Chinese, Thai) are never joined. The host gives a text in such a script back as it is (it
  counts words by spaces), so those posts stand in their own words too.
* Lines are kept as `line:<site>:<post>` with a hash of the post, made again when the post is edited, and go when its text goes.

## Your words

A busy site is followed for a few of its posts. A person can leave a word out, watch for one, or follow a site for a few words only.
**Nothing is deleted, and nothing goes without a trace**: a post that is left out waits under its site, and New ends with "6 left out by
your words today", which shows them with the word that did it.

* **What wins** (`core/chosen.ts`, one place for New, the widget, the launcher, the short version and the copies kept ready). A word that is
  watched for wins over everything; then a word that is left out; then "only these". A post with a watched word stands first under New,
  also from a busy site's fold, with "You watch for: Kaveri". The page says so where two words disagree.
* **Fewer like this** (F on a row, or the article's menu) offers what the post has: its site's own labels (`category` in feeds) and the
  words of its title. One press leaves one out, for that site unless the person says all, with Undo. Mini never picks a word itself.
* **Your words** (the "..." menu, a site's options, the launcher) is the one place for all of it. Each word says how many posts it caught in
  two weeks. They are counted as they come, because a busy site's posts of two weeks are more than we keep.
* **What counts as mentioning** (`core/wordMatch.ts`). Whole words in the title, the first lines, the labels and the text that is kept
  (its first 30,000 characters). Case, accents, a possessive and a simple English plural do not matter ("election" finds "elections", not
  the other way round). Tamil and Korean words are found with their common endings. Chinese, Japanese and Thai have no spaces, so a word is
  found inside the text: a katakana word only when it stands whole, but 京都 is also found in 東京都, and a longer word is the way out. One
  character alone is refused. No pattern is ever made from a word.
* **How it stays quick.** Which words a post mentions is kept with the post, so taking a word away is instant. A new word is looked for in
  the posts of the last two weeks: every title, and up to 1,500 texts while there is time.
* Only posts that come after a site was followed are left out, counted or put first. What was there before never came as new.
* The words stay on this device, 100 at most, and are not in the file of sites. No agent can read or change them.
* **No notices.** A notice for a watched word was planned. The `notify` capability is granted without asking and cannot be declined, so
  Articles does not ask for it. When it can be optional, it can be offered for each word, off by default.

## Words

Follow, unfollow, site, post, saved page. Watch for, leave out, your words. Not feed, RSS, Atom, OPML, import, subscription, unread count, offline cache, filter, mute, keyword or rule; those stay in
search keywords and under "Technical details", and ".opml" in small print where a person has to recognise the file.

## Safety

* What a site sends is a stranger's text. It becomes typed blocks (`core/types.ts`, `core/blocks.ts`) drawn with text nodes. No
  HTML from a site is ever put in the page, so no script, style, form or frame can arrive with it.
* A page is read in the worker by our own bounded reader (`core/xml.ts`, `core/pageTree.ts`): no DOM, nothing of the page runs, and only
  plain words and checked http(s) addresses come out. A headline that reads like an instruction is a headline.
* Only http and https links are kept. A link opens in the Browser and shows where it goes.
* The host makes every request, with no cookies, to public addresses only (`publicOnly`).
* Pictures are fetched by the host when a person opens or saves something, checked by their first bytes, and kept as pictures (never
  SVG). What the view keeps is redrawn on this device first. One- and two-pixel pictures are left out: they exist to count readers.
* The Agent and outside agents cannot use these actions yet. Whether they may read what a person follows is the person's
  decision, not ours.
