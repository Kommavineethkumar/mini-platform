# New posts of a site

"Tell me when there is something new on this blog, this news section, this jobs page." A watch with the rule `posts`
([page-watch.md](page-watch.md)): it goes by the posts themselves, not by the text of the page, so a new teaser, a reordered front page or an
edited headline is no news.

## What was there already

| What | What it does | What is used of it |
| --- | --- | --- |
| Articles ([articles.md](articles.md)) | An app for reading: follows sites, keeps the posts, shows them in New | Its readers: `core/feed.ts` (RSS, Atom, JSON Feed), `core/pagePosts.ts` (the headlines of a page without a feed). There is no second one |
| `src/core/articleFeed.ts` | Whether a page's site can be followed, for the menu | Unchanged |
| The watcher's `change` rule | Any new text on the page | Its loading, limits, schedule, summary and screens |

Articles is for reading the posts. This is for knowing that there are some, with the other pages a person watches, and it needs no other app.

## What a person meets

* **Watch this page** offers "When there are new posts" on a page that lists some, and shows the newest one it goes by. The words "new jobs",
  "new episodes", "a new article" and the like mean the same, and Mini says them back in that word.
* On a page without a visible list the form looks once more, for a feed or a list that a script draws. When there is none it says so, and
  nothing is set up.
* **The daily summary**: "Harbour Notes: 3 new posts, the newest “Winter hours”." No notice of its own per post. "Tell me right away" is there
  as for any watch, and even then one look is one notice.
* **Page updates** has one row a site, with the newest six posts under it, each a press away. Opening one leaves the others.
* **More than Mini could read**: "Harbour Notes: 32 or more new posts, the newest “Winter hours”", and under the row in Page updates "There may be
  more. Open the site".
* A single new post opens at its own page, from everywhere. Several open the page that lists them, at the newest one.
* **Follow this site** in the page menu opens that form without its question, since the press has answered it, on a page whose address looks like a blog
  or news. With Articles installed the row still opens Articles, which keeps the posts to read.

## Where the posts are read

`watch/posts/load.ts`, at the first look:

1. The address is a feed: that feed. "Open" goes to the site's page the feed names.
2. The page names feeds in its head: the one that holds what the page lists. A careers page often names only the feed of the company's blog,
   and a section the feed of the whole site, so a feed counts only when at least three in ten of the page's own posts are in it. Up to three
   are looked into, the nearest address first, never one of comments. A page without a list takes the first that works. On a page
   that is itself a post, the list is of others "to read next": there the feed counts as it is, and the watch goes by the site's name and page.
3. The list of headlines on the page.
4. The same after the page was opened out of sight, for a list that a script draws.

What worked is kept on the watch (`posts`). From then on **one address is asked**: the feed, or the page. The site's `ETag` and
`Last-Modified` go along, so a look without news is a few bytes. A feed that is gone (404, or no feed any more) is looked for anew on the page. A
site that is down is only waited for.

## More than one page

A page of a blog or a feed holds ten or twenty posts. On a busy site, or after a week with the computer off, more can come between two looks. So when a
look finds **nothing on the first page that was known**, there may be more behind it, and Mini reads on (`readOn` in `load.ts`):

* **How far.** Up to three pages behind the first, a second apart, until one of them has a post that was known. Not after 15 seconds, nor beyond the data
  one look may bring. With the next look the first page is known, and it alone is asked for.
* **Never at the first look.** What a site had before it was followed is no news.
* **Where** (`next.ts`). Only where the site names it: `rel="next"` in the head or on a link, the link with the next number at the same address
  ("/blog/page/2", "?page=2"), "Older posts"; in a feed its `next` or `prev-archive` link, or `next_url`. A feed that says WordPress made it has its
  next page at `?paged=2`, as every WordPress has, though it does not name it. No other address is guessed, and no button is pressed.
* **On the same site alone**, also when the next page is a redirect. The rules below hold for each of these pages.
* A page behind is asked for by a plain request, also when the first one had to be opened out of sight.

When the list is still not back at what was known, the posts that were read are told as "32 or more". What says that a list goes back: a known post
that is not just held at the top (or stands last by its date), a post that only has another address now, or posts dated more than a day before the last
look. Found again on a page behind, the list is the same one as before, so all of its new posts count, also without a date.

The watcher's rules hold for every address, a feed's too: public addresses only, no cookies, no private tab, the organisation's blocked sites, the
sites Mini never keeps, links that hold a key, 15 minutes at least between looks, the day's data. A feed that breaks one of them is passed
over, and the page's own list is read.

## What is new

`watch/posts/posts.ts`. Up to 300 posts of a site are remembered: id, address, headline, date.

| It looks new, but | Not told, because |
| --- | --- |
| The headline was edited, or the order is another | The id or the address is known |
| Only the tracking part of the address is another ("?utm_source=rss") | That part does not count. One that may also be the post itself, as "?ref=4711", does not count only when the headline is the same, and not of another day |
| The address is another | The headline is the same, on the list once, and the old address left the list. When half of what looks new is like that, the site was rebuilt, and that holds for all of them |
| It was away and came back | It is remembered |
| An old post shows up at the end of the list | It is older than the oldest one listed before, or, without dates, it stands under all known ones while something above went away |
| The page shows quite another list all at once, and so do the pages behind it | Of those without a date, three at most count |

"Friday links" every week is new every week: there the old one slid off the end, or has another date.

A list that is not found any more is `no_posts`, a problem like any other: told after the usual patience, never as "all posts are gone".

## Not done

* A page of one part (`part`) with the words "new posts" watches that part for any change.
* A site that lists its posts only after a sign-in, and one whose posts are behind a "Load more" button, are seen as far as a visitor's first page shows. Of the
  second kind Mini says that there may be more.
* A feed that names no next part, and was not made by WordPress, is read as far as it goes. The site's page is not read beside it.
* Feeds in "the usual places" that the page does not name are not guessed.
