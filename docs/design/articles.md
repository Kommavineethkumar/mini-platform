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

## Front page, cards and list

New can be laid out in three ways, chosen under **Layout** beside the line that counts the posts, and remembered on this device (`ui/front/`).

* **List** is the page as described above, and what a person starts with. It asks a site for nothing but its posts.
* **Front page** has one lead, up to three stories beside it, and the rest in columns by day. Five posts or fewer all stand at the top. A post
  without a picture is set larger, with more of its first lines. Only the top has pictures, so a page asks for four of them, or five.
* **Cards** gives every post the same room, with its picture, by day. Posts with a watched word come first in both.
* **What leads** (`ui/front/arrange.ts`) is worked out on this device, with no model, and the page says it: "On top: new today, from a site you often
  open". A watched word wins. Then a post from today counts 3 (from the last two days 1), a site that is often opened 3, one long enough
  to sit down with 2, a site that posts once a week or less 1, and a picture 1. A few words with no more behind them lose 3. The stories beside it are the next
  ones, of other sites and about other things while there are such.
* **Often opened** (`ui/front/opened.ts`) is a count for each site, of posts opened from a list, halved every 30 days: three make it often. It
  stays on this device, with no titles and no addresses.
* **It keeps its place.** The page is arranged when posts come or go and when a day ends, not when one is read. What was read is dimmed where
  it stands, and leads no more the next time.
* It is as calm as the list: a day shows three posts of a site and twelve in all, and the rest behind one row; the same last line ends it. The
  front page and the cards take the whole window, and an article opens over them. Rows, menus and keys are those of the list, and the left and
  right arrows go to the post before and after.
* **Pictures** (`core/face.ts`, `ui/front/Shot.tsx`). A post keeps the address of the picture its site names for it, or of the first real one in its
  text; posts kept by older versions get theirs when their site next sends something. The picture is fetched through the host
  (`articles.picture.fetch.v1`: 5 MB at most, four at a time) once it stays near the view for a moment, and drawn at 720 px on its long side, 1400 for
  the lead. That is a request to the site, or to where it keeps its pictures, for a post nobody has opened yet, which is why the list is what
  a person starts with. A copy that is kept on the device is used first.
* **Without a connection** nothing is asked for, and the page is set in type. A picture that does not come leaves the first letter of its site.
* The layout knows nothing about which posts there are: `arrange` gets a list and says where each one goes.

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
* Only to know that a site has something new, beside the other pages a person watches, the Browser's Watch this page does it with these same readers
  ([new-posts.md](new-posts.md)).
* The Browser offers "Follow this site" only on a page that names a feed. For other sites, Add is the way.

## Videos and podcasts

A video channel and a podcast offer their posts like any site. What comes is a description and something to play, so it is shown as that.

* **What counts as one** (`core/playsIn.ts`). YouTube names its video; a player named for the post (PeerTube, Vimeo) or a file of sound or video
  attached to it does too. It stays an article when its text is one: at least 100 words for each minute of the recording (a text that was
  read out has about 150, notes have far fewer), and from 150 words on, or 400 when no length is given or a player is named. An episode
  with a number is always an episode. A video in the text or loosely beside it changes nothing. Posts kept by older versions stay as
  they are until their site sends something new; they are then filled in, and stay read.
* **Time is not mixed.** Reading, and watching and hearing, are said apart: "24 new from 7 sites, about 38 minutes to read and 3 to watch or
  hear (at least 1 h 54 min)". "At least" when a site gives no length for some, as YouTube does for all. No length is guessed.
* **Opening one** shows its picture, one button (**Watch** or **Listen**) and the description or notes. Times at the start or end of a line
  lead to that moment on YouTube, whose addresses can say so. A video opens on its page; an episode opens its sound file, because its page is
  often only that of the show. "Get the whole post", minutes to read, how far it was read, and reading aloud are not there for it.
* **No player here.** An app may only load through the host, 10 MB a request and a whole answer at a time, which is less than most episodes;
  loading from the sites themselves would tell each of them who is listening, and needs a wider permission. The Browser plays them already, and has
  controls for what plays in another tab.
* **Saving, and ready offline,** keep the notes and the picture, or the address when there are no notes, never the page of the player. The
  copy says that watching needs a connection. Pressing Watch or Listen on a saved one puts it under Finished.
* **The short version** shows its title and length, and asks for no line: descriptions are half advertising.
* **Leaving them out** needs no setting: a video is found by the word "video" and an episode by "podcast", whatever the title says, and Fewer
  like this offers that word. It also finds articles that mention it, as every word does.
* **Adding.** The page of a channel, an @name or a show works when it names its posts. A YouTube address with the channel's id also works when
  the page does not. An address whose page cannot be read at all (not on the public web, not there, refused) offers no Save page.

## From the Browser

* **Read page later** (the Browser's own list of addresses) also keeps the page itself here while Articles is on: one press, one
  thing to learn. The page is read as the person sees it, so a page behind a sign-in is kept too.
* **Follow this site** opens Add with the feed the page names. Nothing is followed until the person presses Follow there.
* Private tabs are never handed over.

## From Notes

"Keep copies" in a note's sources saves the words of the pages it quotes here (`core/copies.ts`), so that a quote can still be checked when its
page has changed or gone ([sources.md](sources.md), "In Notes"). It is a saved page like any other, without pictures: Saved says "Kept for a
note" on it, and it is opened and removed there. The worker reads the page with the same extractor as the view, over a small document of its
own (`core/pageDom.ts`). A quote from beside the article, or from far down a very long page, is put after it. A copy that is there is never replaced
unasked. Notes hears ids, dates and which quotes were found, never a text.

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
* **Take your sites with you** saves the same kind of file, `my-sites.opml`: names, addresses and topics, nothing of what was read. It is an
  ordinary download, so it needs no permission.

## In the article

* **Look** (a button in the bar, or T) sets how every article is read here (`src/ui/page/`): the typeface (Book, the reading face; Plain,
  the system's; Easy to read, a face made to be told apart when the device has one, else Verdana, with more room and no slanted
  quotations), the size, the room between lines, the width of the text and the colour of the page (like Mini, light, sepia or dark).
  A press shows at once, the line at the top of the screen stays there, and one press goes back to the usual look. Nothing is
  downloaded for it. A page with its own colour takes the kit's light or dark set for its bars too, and highlights and found words have
  inks for each paper; pictures have always had white behind them. + and - still change the size.
* **Find in this article** (Cmd+F, Ctrl+F) paints its marks over the text (CSS highlights, or boxes where the engine has none), so the
  article's nodes do not change and a word is found across a bold span. Jumping between matches is not counted as reading.
* **A passage knows its page.** Words selected in an article go to Mini's selection card with the page's address and title
  (`ui/origin.ts`), so a note or a question names the page, not Articles. Only for a page with a web address, and the address goes
  without what can carry a session.

## Search

One search over everything that is kept: the text of saved pages and of the posts of the sites a person follows. A magnifier in the
header, or `/`, opens it in the place of the lists (Mod+Shift+F is Mini's own "Fill window"). It took the place of the filter under
Saved, so there is one way to search; the field under Sites only finds a site by its name.

* **What is found** (`core/match.ts`, `core/judge.ts`). Every word has to be there, as the start of a word, or in quotes as it stands. Case,
  accents, wide letters and the way an accent is typed do not matter; the vowel signs of Tamil, Hindi and Thai do. Scripts without
  spaces are found anywhere. A title counts more than the text, words close together more than words apart, and a newer article a little
  more than an older one. A post and the page saved from it are one row. A row shows the line where the words stand.
* **Opening one** starts at that passage, with the marks of the find bar on each word. One Escape, or Back, goes to the results as they
  were. The worker and the view use the same rules, so what was found is what is marked. A row in Mini's launcher opens the same way.
* **How** (`core/search.ts`, `core/pack.ts`). Beside the texts the worker keeps which word stands in which article: one record for each site
  and 32 for the saved pages. A search reads those, and then only the texts it will show. One call looks for about 0.2 seconds and says
  where to go on, so opening an article never waits for it, and results show as they come.
* **It stays right.** The texts are the truth. Before one changes, a mark is put on its site or page, and it goes when the words are made
  anew. What is marked, and what has no words yet, is read in full, so a search is right after an update or a call that was cut off, only
  slower. The first time, the words are made quietly while Articles is open (`articles.search.ready.v1`), and a little in each hourly look.
* **Measured** in QuickJS with a 64 MB heap, on a busy 4-core machine, with 1000 pages of 1,240 words and 6000 posts of 620 words (English): 9 MB
  of words beside 42 MB of texts, no record over 66 KB, 14 to 16 seconds to make them once in calls of 0.25 seconds, 25 ms after a page is saved. First
  results after 0.1 to 0.2 seconds. Without the words: first results after 0.2 seconds, everything after 7 to 11. With 100 pages and 600
  posts: 1 MB, and 0.05 seconds. Japanese and Chinese take more room, because pairs of characters are kept.
* A site that sends only first lines can only be found by those. The row says "First lines only", and an empty result says why.

## Highlights

* Choose words and press **Highlight** (or H); the pencil beside it adds a note. The four colours are the Browser's, and yellow is the one a
  press gives. A press on a mark offers the colours, Copy, a note, and Remove with Undo. Each mark is also a button for the keyboard.
* **One article, one record** (`marks:<id>`), under the id its saved copy has, which comes from the address. So a post, its copy in Saved, the
  copy saved again and the whole text fetched from the page show the same highlights.
* **Found by its words** (`@mini/sdk/passage`, which the Agent's highlights use too), with 40 letters from each side to tell two equal passages apart. White space, paragraph ends, case
  and accents do not count. When up to three letters in ten changed, the closest passage is marked; a short one must be there as it was.
  When it is gone, nothing is marked, and the words stay in the list.
* **What is kept when the article is not:** the words, the note, the title, the site and the address, until the person removes the highlight.
  A post that made room for newer ones, an unfollowed site and a page removed from Saved change nothing in that. The text itself is not
  kept: a highlight then opens the page in the Browser, and says so. Saving the article is how to keep its text.
* The marks are painted under those of Find; the article's nodes do not change. A mark in the part of a post that its site does not send
  shows once the whole post is here, and opening it from the list fetches the rest.
* **Highlights** stands at the top of Saved once there is one, and in the article's menu. **Save to Notes** hands an article's passages to
  Notes' own sheet, where the person presses Save. At most 100 in an article, 1200 characters each.
* **In Notes' "Your sources"** (`core/kept.ts`, `kept.items`) the saved pages and the highlights stand beside what the Browser and the
  Reader keep, found by their words too, and a press quotes one with the article's address. Each opens here at its place. Only the person
  and Notes are answered; followed sites, their posts and the copies made to be ready offline are not listed.

## A reading list the team shares

In a team workspace or project, **Share with <place>…** in an article's menu puts it on one list that everyone there sees. In a personal
workspace none of this shows and no room is opened.

* **What goes along** is the title, the site, the address, the person's name and, if they write one, a line on why (280 characters). The
  dialog shows the address in full before anything is sent, because an address can carry a code of the person's own. The text, the
  highlights, the notes and how far somebody read never go.
* **One page, one entry** (`core/teamReading.ts`): the room `reading` keeps it under the id its saved copy has, so the same page is there once,
  whoever shares it. The address goes without its tracking and its "#", and an entry whose id is not made from its own address is not shown.
* **The way in** stands at the top of Saved (and in New for a person who follows nothing), once there is something on the list. What a person has not
  read comes first, newest first. What they shared themselves does not wait for them.
* **Opening one** shows the copy the person keeps, else the post of a site they follow, else the page, fetched then and not kept. **Save** keeps
  it as always. Nothing on the list is fetched before it is opened.
* **"I've read this"** is a press, at the end of the article or in the row's menu, and a second press takes it back. Opening or scrolling says
  nothing. Only a person's own word counts: a mark written by anyone else is not shown.
* **Taking one off** is for who shared it and for the place's owner, admins and managers, with Undo. The marks come back with it, and go for good
  when the next article is shared. At most 300 articles.
* Mini gives a shared article a discussion, its link and the faces of who has it open, as it does for any item of a team. **Discuss**, after
  the article's last line, opens that discussion and says how many messages it has. An article that is not on the list is never named to it.
* The Agent cannot read the list, for the same reason as the rest of Articles.

## Read aloud

* **Read aloud** (or L; "Listen" is only the button of a podcast) reads the article aloud from where the person is: the title, headings, paragraphs, points of lists, and "Picture:" with its
  caption. Not code, tables, addresses, or a picture's description. The bar under the article has pause, one paragraph back and on, speed, stop.
* **Not through Voice.** `voice.speak.v1` is for a short answer: it returns before it has spoken, takes 1200 letters, opens Voice, and may
  listen afterwards. Articles uses what Voice itself speaks with, `speechSynthesis`, in its own view, so it needs no permission. The voice
  and speed chosen in Voice's settings do not apply here.
* **Nothing leaves the device.** A voice that sends words to a server is never used. The language is told from the letters or small words; with no
  voice for it, one sentence says so. Where the engine has no speech (as in the WebKitGTK it was tried in) the row is not shown.
* It stops at the end, when the article is left, and when another opens. It pauses when Articles is not on screen, because the bar that
  stops it is not there either.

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

## Topics

* **A name with a colour** for the sites and saved pages a person wants to read together (`src/ui/topics/`). There is nothing on screen
  until the first one is made: "..." then **Topics**, or **Put in a topic** on a site or a saved page. After that a bar over the lists
  has **All** and each topic, with how much of each is in the list. New (as a list, the front page or cards), Saved, Sites and Search
  show the topic that is chosen. The choice is for this visit, so nobody comes back to a New that quietly leaves posts out.
* **What is in one**: the sites and pages a person ticks, many at once if they like, and whatever has one of its **words in the title**,
  from any site. The words are looked for as "Your words" are (`core/wordMatch.ts`), when a list is shown, so a new word also finds what
  is here already. A saved page goes with its site and its title until the person chooses for the page itself.
* Renaming, joining two, removing one and every tick can be taken back, and what another window changed since stays
  (`undone` in `model.ts`). Removing a topic removes no site and no page.
* **Moving in and out**: folders of another reader's file become topics, and topics are folders in `my-sites.opml`. The words stay here.
* One record on this device (`view:topics`), 40 topics at most. No action, widget or agent reads it. `topics` of a post in `core/types.ts` is
  something else: what the site says the post is about.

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
* Pictures are fetched by the host when a person opens or saves something, or scrolls to them on the front page or the cards, checked by their first bytes, and kept as pictures (never
  SVG). What the view keeps is redrawn on this device first. One- and two-pixel pictures are left out: they exist to count readers.
* The Agent and outside agents cannot use these actions yet. Whether they may read what a person follows is the person's
  decision, not ours.
