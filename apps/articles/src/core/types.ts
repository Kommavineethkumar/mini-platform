// What Articles keeps, and what its actions take and answer. Pure types and limits, shared by the worker, the view and the tests.
//
// Everything a site sends is a stranger's text. The worker keeps it as plain strings; the view turns it into `Block`s with
// core/blocks.ts and draws those with text nodes. No string from a site is ever set as HTML, and only http and https links survive.

import type { Anchor } from "./anchor";
import type { HighlightColor, MarkedArticle } from "./highlights";

export const ARTICLES_APP = "dev.mini.articles";
export const BROWSER_APP = "dev.mini.browser";
export const AGENT_APP = "dev.mini.agent";

/** A run of text inside a block. `a` is an absolute http(s) address, already checked. */
export interface Span { text: string; b?: true; i?: true; code?: true; a?: string }

export type Block =
  | { t: "h"; level: 2 | 3 | 4; spans: Span[] }
  | { t: "p"; spans: Span[] }
  | { t: "quote"; spans: Span[] }
  | { t: "li"; spans: Span[]; ordered: boolean; /** 1-based place in an ordered list. */ n?: number; /** 0 is the outermost list. */ depth: number }
  | { t: "code"; text: string }
  | { t: "table"; head: boolean; rows: string[][] }
  /** `src` is where the picture came from; `pic` is its number among the pictures kept with a saved page (absent: not kept). */
  | { t: "img"; src: string; alt: string; caption?: string; w?: number; h?: number; pic?: number }
  | { t: "rule" };

/** What a post is when it is something to watch or to hear, not an article (core/playsIn.ts). */
export interface Plays {
  kind: "watch" | "hear";
  /** Where it plays: the page of a video, the file of an episode. An absolute http(s) address, already checked. */
  url: string;
  /** How long it is, when its site says so. */
  seconds?: number;
  /** Its own picture, or that of the show. A checked address. */
  picture?: string;
  episode?: number;
  season?: number;
}

export interface Site {
  id: string;
  title: string;
  /** The site's own page. */
  home: string;
  /** The feed's address; with `via` "page", the address of the page that lists the posts. */
  feed: string;
  /** How its posts are found. "page": it offers no feed, so Articles looks at the page itself (core/pagePosts.ts). Absent: a feed. */
  via?: "page";
  addedAt: number;
  checkedAt?: number;
  /** The last time it answered with a feed we could read. */
  okAt?: number;
  /** Why the last check failed, in words for a person. Absent when it went well. */
  problem?: string;
  /** The failed checks in a row. */
  fails?: number;
  etag?: string;
  lastModified?: string;
  /** Posts a week, from the dates in the feed (core/cadence.ts). Undefined until there are two dated posts. */
  perWeek?: number;
  /** Keep the text and pictures of its new posts ready without a connection. */
  offline?: boolean;
}

export interface Post {
  id: string;
  siteId: string;
  title: string;
  url: string;
  author?: string;
  /** When the site says it was published; the time we first saw it when it does not say. */
  at: number;
  /** When Mini first saw it. */
  seenAt: number;
  /** Plain text, at most LIMITS.summary characters. */
  summary: string;
  words: number;
  /** The feed sent only the start of the post. */
  partial?: true;
  /** Found on the site's page: a headline and at most its first lines. The text is fetched when the post is opened. */
  bare?: true;
  readAt?: number;
  /** It was already there when the site was followed: listed under its site, never as new. */
  old?: true;
  /** The saved copy of this post, when there is one. */
  savedId?: string;
  /** What the site says it is about, in the site's own words. */
  topics?: string[];
  /** Something to watch or to hear: `summary` and its text are then the description or the notes. Absent for an article, and for posts kept by older versions. */
  plays?: Plays;
  /** The words the person watches for that it mentions (core/chosen.ts): it comes first under New. Never kept, worked out when asked. */
  watched?: string[];
  /** The words that keep it out of New. Empty when its site only sends what the person chose, and this has none of it. Never kept either. */
  left?: string[];
}

/** What a word does with the posts that mention it: puts them first, keeps them out of New, or is one of the few a site is followed for. */
export type WordKind = "watched" | "left" | "only";
export interface Word {
  id: string;
  kind: WordKind;
  /** As the person wrote it. */
  text: string;
  /** For the posts of this site alone. Always there with "only", never with "watched". */
  siteId?: string;
  addedAt: number;
}
export interface WordSeen extends Word { /** Posts of the last LIMITS.wordDays days that mention it. */ caught: number }

/** The body of a post as the site sent it: HTML text, never rendered as HTML. */
export interface PostBody { html: string; cut?: true }

export interface SavedPage {
  id: string;
  url: string;
  title: string;
  site: string;
  byline?: string;
  excerpt: string;
  savedAt: number;
  words: number;
  /** Bytes kept on this device: the text and the pictures. */
  bytes: number;
  /** Pictures kept, and how many the page had. */
  pictures: number;
  picturesFound: number;
  /** The number of a kept picture to show in the list. */
  cover?: number;
  /** 0 to 1: how far the person has read. */
  progress?: number;
  openedAt?: number;
  finishedAt?: number;
  /** Set while the pictures are still being fetched. */
  pending?: true;
  /** A copy of a post to watch or to hear: what is kept is its description and its picture. */
  plays?: Plays;
  /** Articles kept it by itself, for a site that is ready offline. It is not under Saved, and goes after LIMITS.autoDays. */
  auto?: true;
}

export interface SavedBody { blocks: Block[] }

/** What a person sees before following: is this the right site, and how much will it send? */
export interface FeedPreview {
  feed: string;
  /** "page": the site offers no feed, and these posts were found on the page itself. */
  via?: "page";
  home: string;
  title: string;
  perWeek?: number;
  latest: { title: string; at?: number; url: string }[];
  /** Most of its posts are videos, or episodes to hear. */
  plays?: Plays["kind"];
  /** The id of the site when it is followed already. */
  following?: string;
}

/** One post in the short version. No `text`: the post speaks for itself, in its own first sentence (core/lines.ts). */
export interface PostLine { siteId: string; id: string; text?: string }
/** Why no line can be written now: no model is set up, Articles may not, a limit is reached, or there is no connection. */
export type LineStop = "none" | "refused" | "limit" | "offline";

/** An article a search found. The view marks the words in `title` and `line` itself (core/match.ts). */
export interface Found {
  kind: "post" | "page";
  id: string;
  /** The site of a post. */
  siteId?: string;
  title: string;
  /** When it was published, or saved. */
  at: number;
  /** Higher is better, in every answer to the same words. */
  score: number;
  /** The same for a post and the page saved from it: they are one thing. */
  same: string;
  /** The line of its text where the words stand. Absent when only its title or its site has them. */
  line?: string;
  /** Who wrote it, when that is where a word was found. */
  by?: string;
  /** Its site sent only its first lines. */
  short?: true;
  /** It is something to watch or to hear. */
  plays?: Plays["kind"];
}
/** Where a search goes on. Handed back as it came. */
export interface SearchMore { packs: string[]; texts: string[]; read: [string, number][]; shown: number }

export const LIMITS = {
  sites: 200,
  postsPerSite: 120,
  bodiesPerSite: 60,
  summary: 280,
  title: 300,
  /** Characters of one post's HTML that are kept. */
  body: 200_000,
  /** How long an unread post stays under New. After that it waits under its site, so New never becomes a pile. */
  newDays: 14,
  /** How long a copy that Articles made by itself is kept. */
  autoDays: 14,
  /** Labels of the site kept with a post, and characters of one. */
  topics: 12,
  topic: 60,
  /** Words the person chose, of every kind together. */
  words: 100,
  /** How far back a word is looked for, and its posts are counted. */
  wordDays: 14,
  /** Posts left out of New that are listed. */
  left: 500,
  savedPages: 1000,
  blocks: 4000,
  picturesPerPage: 60,
  /** Characters of one kept picture (a data: address); storage.kv holds 1 MB in a value. */
  picture: 900_000,
} as const;

/** Storage keys, one record per key (storage.kv holds 1 MB in a value). */
export const KEYS = {
  site: (id: string) => `site:${id}`,
  posts: (siteId: string) => `posts:${siteId}`,
  body: (siteId: string, postId: string) => `body:${siteId}:${postId}`,
  /** The post in one line, for the short version. */
  line: (siteId: string, postId: string) => `line:${siteId}:${postId}`,
  saved: (id: string) => `saved:${id}`,
  savedBody: (id: string) => `savedbody:${id}`,
  savedPic: (id: string, n: number) => `savedpic:${id}:${n}`,
  /** The highlights of one article (core/keptHighlights.ts), by the id a saved copy of it has. */
  marks: (id: string) => `marks:${id}`,
  lastLook: "lastlook",
  /** Which words stand in the posts of a site ("s:<site>") or in a share of the saved pages ("p:<n>"): core/pack.ts. */
  words: (name: string) => `words1:${name}`,
  /** The words of a site ("s:<site>") or a page ("p:<page>") are about to change, or did: core/search.ts. */
  reword: (name: string) => `reword:${name}`,
  /** The words the person chose, and how many posts each has caught, by day. */
  chosen: "chosen",
  caught: "caught",
} as const;

// ------------------------------------------------------------------ for Mini's Agent (core/look.ts)

/** The marks both answers carry: strangers' words, about what the person reads. */
interface Looked { private: true; untrusted: { /** Whose words they are: the site, or Articles for rows of several. */ source: string } }
/** `unattended`: the Agent's loop says who the run is working for. Only `false` is answered: the person asked, in a chat. */
interface Asked { unattended?: boolean }
export interface LookRow {
  /** "post:<site>:<post>" or "page:<page>". */
  id: string;
  title: string;
  site: string;
  /** YYYY-MM-DD: when a post came out, or a page was saved. */
  date: string;
  url?: string;
  /** Opens it in Articles. */
  link: string;
  /** Where the words stand, or its first lines. */
  line?: string;
  saved?: true;
  firstLinesOnly?: true;
}
/** `more`: there are more than were asked for. `incomplete`: time ran out before everything was looked through. */
export interface Look extends Looked { where: "new" | "saved" | "all"; items: LookRow[]; more?: true; incomplete?: true; note?: string }
/** `next`: what to give as `from` for the rest. */
export interface LookText extends Looked, Omit<LookRow, "line"> { author?: string; text: string; next?: number }

// ------------------------------------------------------------------ actions (all `handler: "worker"`)

export interface Actions {
  /** Finds the feeds behind an address: the address itself, or the ones its page names. Reads the site, changes nothing. */
  "articles.site.find.v1": { input: { url: string }; output: { feeds: FeedPreview[]; /** Set when there is none, in words. */ note?: string; /** The page behind the address cannot be read at all, so it cannot be saved either. */ closed?: true } };
  /** `quiet`: one of many at once, so at most its newest post goes under New, and only when it is from the last two days. */
  "articles.site.follow.v1": { input: { feed: string; home?: string; title?: string; quiet?: boolean }; output: { site: Site; undo?: unknown } };
  "articles.site.unfollow.v1": { input: { id: string }; output: { removed: boolean; undo?: unknown } };
  /** Puts back a site unfollowed in the last 30 days, with its posts and what was read. */
  "articles.site.restore.v1": { input: { id: string }; output: { site: Site } };
  "articles.site.update.v1": { input: { id: string; title?: string; offline?: boolean }; output: { site: Site } };
  /** Checks sites for new posts: one (`id`), or every site that is due (`force`: every site). The hourly schedule calls it with no input. */
  "articles.refresh.v1": { input: { id?: string; force?: boolean }; output: { checked: number; added: number; failed: { id: string; title: string; problem: string }[] } };
  "articles.sites.list.v1": { input: Record<string, never>; output: { sites: Site[] } };
  /** `scope` new: unread and inside LIMITS.newDays, plus those in `keep` (read in this visit), without the ones the person's words leave out;
   * those of the last LIMITS.wordDays days are in `left`. site: every kept post of one site. */
  "articles.posts.list.v1": { input: { scope: "new" | "site"; siteId?: string; keep?: string[] }; output: { posts: Post[]; left?: Post[] } };
  "articles.words.list.v1": { input: Record<string, never>; output: { words: WordSeen[] } };
  /** Applies at once, also to the posts that are here already. `had`: there was such a word, and nothing changed. */
  "articles.words.add.v1": { input: { kind: WordKind; text: string; siteId?: string }; output: { word: WordSeen; had?: true; undo?: unknown } };
  "articles.words.remove.v1": { input: { id: string }; output: { removed: boolean; undo?: unknown } };
  "articles.post.get.v1": { input: { siteId: string; id: string }; output: { post: Post; body: PostBody | null } };
  "articles.posts.mark.v1": { input: { items: { siteId: string; id: string }[]; read: boolean }; output: { changed: number } };
  /** The lines of the short version that are kept already and still fit their posts. */
  "articles.lines.list.v1": { input: { items: { siteId: string; id: string }[] }; output: { lines: PostLine[] } };
  /** Writes one post's line, from that post alone. `stop`: no post can get one now. `failed`: this one did not work. */
  "articles.line.write.v1": { input: { siteId: string; id: string }; output: { line: PostLine; stop?: LineStop; failed?: true } };
  /** Fetches a page's HTML for the view to read (get the whole post, save by address). */
  "articles.page.fetch.v1": { input: { url: string }; output: { url: string; html: string; cut?: true } };
  /** Fetches one picture as a data: address (png, jpeg, gif, webp, avif), at most 5 MB. */
  "articles.picture.fetch.v1": { input: { url: string }; output: { src: string } };

  /** Starts or replaces a saved page. Its pictures follow one by one with articles.saved.picture.v1, then articles.saved.done.v1. */
  "articles.saved.put.v1": {
    input: { url: string; title: string; site?: string; byline?: string; blocks: Block[]; picturesFound?: number; fromPost?: { siteId: string; id: string }; auto?: boolean };
    output: { page: SavedPage; replaced: boolean };
  };
  "articles.saved.picture.v1": { input: { id: string; n: number; src: string }; output: { kept: boolean } };
  /** `fetch`: first get the pictures the caller could not hand over, from their own addresses. Those still missing leave the page `pending`. */
  "articles.saved.done.v1": { input: { id: string; fetch?: boolean }; output: { page: SavedPage } };
  "articles.saved.list.v1": { input: Record<string, never>; output: { pages: SavedPage[]; bytes: number } };
  "articles.saved.get.v1": { input: { id: string }; output: { page: SavedPage; body: SavedBody } };
  "articles.saved.progress.v1": { input: { id: string; progress: number; finished?: boolean; /** The person wants it: a copy made by itself moves to Saved. */ keep?: boolean }; output: { page: SavedPage } };
  "articles.saved.remove.v1": { input: { id: string }; output: { removed: boolean; undo?: unknown } };
  "articles.saved.restore.v1": { input: { id: string }; output: { page: SavedPage } };

  /**
   * Looks for what a person remembers in everything that is kept: saved pages and the posts of the sites they follow. One call takes a
   * moment and answers what it found by then, best first; with `more` the next one goes on. `looking`: it has not looked everywhere yet.
   * `over`: there is more than a person can go through. `short`: some posts have only their first lines here.
   */
  "articles.search.v1": { input: { query: string; more?: SearchMore }; output: { found: Found[]; more?: SearchMore; looking?: true; over?: true; short?: true } };
  /** Makes what is kept quick to search, a little in each call. `left`: there is more to do. Searching works without it, only slower. */
  "articles.search.ready.v1": { input: Record<string, never>; output: { left: boolean } };
  /** For Mini's Agent, when the person asked it something: what is new, what is saved, or where words stand. Reads only. */
  "articles.look.v1": { input: { query?: string; where?: Look["where"]; limit?: number } & Asked; output: Look };
  "articles.look.read.v1": { input: { id: string; from?: number } & Asked; output: LookText };
  /** Every article with highlights, the one marked last first. */
  "articles.highlights.list.v1": { input: Record<string, never>; output: { articles: MarkedArticle[] } };
  /** `instead`: highlights it lies over, whose place and notes it takes. */
  "articles.highlight.add.v1": { input: { url: string; title: string; site?: string; fromPost?: { siteId: string; id: string }; highlight: Anchor & { color?: HighlightColor; note?: string }; instead?: string[] }; output: { article: MarkedArticle; id: string } };
  "articles.highlight.update.v1": { input: { article: string; id: string; color?: HighlightColor; note?: string }; output: { article: MarkedArticle } };
  "articles.highlight.remove.v1": { input: { article: string; id: string }; output: { removed: boolean; article?: MarkedArticle; undo?: unknown } };
  "articles.highlight.restore.v1": { input: { article: string; id: string }; output: { article: MarkedArticle } };
}
