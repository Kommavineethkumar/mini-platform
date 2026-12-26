// Page watches ("Tell me when"): what a watch is, what one check found and what is told. The interface other parts of Mini build on;
// docs/design/page-watch.md is its documentation, and a change here is a change there. Types only, no code but the limits.

import { BACKGROUND_LIMITS } from "../../core/backgroundLimits";
import type { PageAnswer, Speak } from "../../pageAnswer/core/types";
import type { PartRef } from "../../core/pagePart";
import type { TableRef } from "../table/ref";
import type { Pick, ShopPage } from "../../shop/core/read";
import type { StockState } from "../../shop/core/stock";

/** What a watch waits for, as Mini understood the person's words (core/rule.ts). */
export type Rule =
  /** Anything worth showing changed. Dates, counters and a paragraph that only moved do not count. */
  | { kind: "change" }
  /** A time, a place such as a gate, or how things stand changed: what "change" leaves out, for a flight, a train or a venue (core/pageDetails.ts). */
  | { kind: "details" }
  /** The page says these words; with `not`, it no longer does. */
  | { kind: "says"; words: string; not?: true }
  /**
   * What a shop asks (core/shop.ts): `below` or less; `by` percent less than at the start; `any` other price; without these a lower one.
   * `u`: the money the person wrote.
   */
  | { kind: "price"; below?: number; u?: string; by?: number; any?: true }
  /** It can be bought, in this size when one is named. */
  | { kind: "stock"; size?: string }
  /** The site has a post, an article, a job that was not there before (watch/posts/, docs/design/new-posts.md). Of one part of a page: that part changed. */
  | { kind: "posts" }
  /** Only a reader can tell: the person's own words go to their model, with the page's lines as data (core/meaning.ts). */
  | { kind: "meaning" }
  /** Not whether something happened, but what the page says: `ask` is the one thing wanted from it (docs/design/page-answers.md). */
  | { kind: "answer"; speak: Speak };

/** on: checked on its schedule. paused: by the person. done: it matched, and was to tell once. ended: its last day passed. */
export type WatchStatus = "on" | "paused" | "done" | "ended";

/** Why a page could not be checked. Codes for programs; core/health.ts `problemWords` has the sentence for each. */
export type ProblemCode =
  | "no_connection"  // no site answers: the computer has no connection
  | "offline"        // the site did not answer
  | "no_site"        // no site has this name
  | "unsafe"         // its security certificate cannot be trusted
  | "slow"           // it did not finish in the time a check has
  | "site_error"     // it answered that it is not working (5xx)
  | "gone"           // there is no page at the address any more (404, 410)
  | "moved"          // the address leads to another page now
  | "refused"        // it does not let Mini read the page (403, 451)
  | "human_check"    // a "prove you are human" page stands before it. Mini never answers one
  | "slow_down"      // it asked to be checked less often (429)
  | "sign_in"        // the page is behind a sign-in
  | "not_a_page"     // a file, a picture, letters Mini cannot read
  | "too_large"
  | "empty"          // no words on it
  | "looks_wrong"    // far less on it than usual: perhaps half loaded
  | "part_gone"      // the page is there, the part of it that is watched is not
  | "table_gone"     // the page is there, the table that is kept up to date is not
  | "not_public"     // an address on the person's own network
  | "never_kept"     // it leads to a site whose pages Mini never keeps, or its own site was put on that list
  | "blocked"        // the organization's policy does not let it open
  | "not_allowed"    // the person or a rule took from the Browser what a check needs
  | "mini_error"     // Mini itself could not finish the check
  | "no_model"       // the words need a model, and none is set up or allowed
  | "model_failed"
  | "no_price"       // a price is waited for, and Mini cannot tell which one it is
  | "no_stock"       // the page does not say whether it can be bought
  | "other_money"    // the shop shows its price in another currency than before
  | "no_posts";      // new posts are waited for, and Mini finds no list of them

export interface Problem {
  code: ProblemCode;
  /** When it was first seen in this run of failures, and how many times in a row. */
  since: number;
  n: number;
  /** When this run of failures began, whatever the reason was then. */
  first: number;
  at: number;
  /** `moved`: where the address leads now. */
  to?: string;
  /** The `trouble` event was kept, so it is said once. */
  told?: true;
}

/** How a page was read: a plain request without cookies, or opened out of sight in a page of its own that is signed in nowhere. */
export type Via = "fetch" | "page";

/** Who set the watch up. The server's word for the caller, never the caller's own. */
export interface WatchOwner {
  kind: "person" | "agent" | "app";
  /** The app, when an app made it. An app sees and changes only its own watches. */
  appId?: string;
}

/** An amount of money: `u` is the currency's code, or a sign with the site when the page never says whose it is. `per`: "month". */
export interface Amount { n: number; u: string; per?: string }
/** A price that was waited for. `was`: the one it is compared with. */
export interface PriceNews extends Amount { was?: number }
/** What a watch for a price or for stock knows of the thing. */
export interface ShopState {
  /** Which size the price is of, and which of the page's numbers it is, where the person had to say so. */
  size?: string;
  pick?: Pick;
  /** The price that a drop is counted from: the first one, then the one last told. */
  from?: Amount;
  /** The price at the last good check that had one, and whether it could be bought at the last. */
  seen?: Amount;
  stock?: StockState;
}
/** One post in what is told. Its words and its address are the site's own. */
export interface PostBrief { title: string; url?: string }
/** New posts: how many there are, and the newest few by name. `more`: the site may have had more than Mini could read. */
export interface PostsFound { n: number; list: PostBrief[]; more?: true }
/** Where a site's posts are read: its own feed, or the list on the page. */
export interface PostsFrom {
  from: "feed" | "page";
  feed?: string;
  /** Which list of the page it is (Articles' pagePosts.ts). */
  place?: string;
  /** The site's page to open, when the watched address is a feed itself. */
  home?: string;
  /** What the site named its last answer, so that it can say that nothing is different. */
  etag?: string;
  modified?: string;
}
/** A post that was seen before. `on`: it was on the list at the last look. */
export interface KnownPost { id: string; url: string; title: string; at?: number; on?: true }
/** The price from this moment on, until the next point. Without `n` the page had none. `out`: it could not be bought. */
export interface PricePoint { at: number; n?: number; u?: string; per?: string; out?: true }

export interface Watch {
  id: string;
  url: string;
  /** The page's name: given, or its own title from the first check. Text from the page: draw it as text, never follow it. */
  title: string;
  /** What to look for, in the person's words. Empty: tell of any change. */
  ask: string;
  rule: Rule;
  /** Only this part of the page counts (core/part.ts). Absent: the whole page. */
  part?: PartRef;
  /** Only this table of the page counts, and Tables gets it after each check (table/link.ts). Never with `part`. */
  table?: TableRef;
  /** Minutes between checks. */
  every: number;
  /** "08:00": the time of day of the checks, on this computer's clock. Only with `every` of a day or more. */
  at?: string;
  /** Stop after the first match. */
  once: boolean;
  /**
   * `summary`: it waits for the person's one summary a day (docs/design/page-updates.md). `notice`: they asked to be told right away.
   * `quiet`: only the event is kept, for a feature that tells in its own way. `off`: not even that, and the watch is in no list; only
   * for the Browser's own use of a page's checks (snoozeWatch.ts).
   */
  tell: "summary" | "notice" | "quiet" | "off";
  /** The person agreed that the page's text goes to their model for this watch. */
  allowModel: boolean;
  owner: WatchOwner;
  /** The maker's own name for what this is about ("sub_42", a tab's id). Never shown. */
  ref?: string;
  /** An action of the app that made the watch, run with `{ event }` when it matches. */
  call?: string;
  status: WatchStatus;
  createdAt: number;
  updatedAt: number;
  /** The last day of the watch. Every watch has one, so none is forgotten for good. */
  until: number;
  /** When the next check is due. Null unless `on`. */
  nextAt: number | null;
  /** The last check, and the last one that could read the page. */
  lastAt?: number;
  lastOkAt?: number;
  /** When something worth showing last changed. */
  lastChangeAt?: number;
  /** The last stretch in which checks were missed: Mini was closed or locked, the computer asleep, or the page could not be read. */
  gap?: { from: number; to: number };
  /** Failed checks in a row. */
  fails: number;
  problem?: Problem;
  /** The last notice that this page cannot be checked (core/trouble.ts). `over`: it could be checked again after it. */
  noticed?: { at: number; lasting: boolean; times: number; over?: true };
  /** Whether what was asked for held at the last good check. Absent before the first. */
  met?: boolean;
  matches: number;
  lastMatch?: { at: number; quote?: string; price?: PriceNews; posts?: PostsFound };
  /** With the rule `answer`: what the page said at the last good check. Its words are the page's. */
  answer?: PageAnswer;
  /** What worked last time, so the next check starts there. */
  via?: Via;
  /** A finding that waits for a second look before it counts (core/step.ts). */
  confirm?: { why: "less" | "gone" | "price"; at: number };
  /** Times the model was asked today. */
  asked?: { day: string; n: number };
  /** With a `price` or `stock` rule. */
  shop?: ShopState;
  /** With the rule `posts`: where they are read. */
  posts?: PostsFrom;
}
/** Whether what this watch finds, or cannot read, is ever said to the person by Mini. */
export const tellsPerson = (w: { tell: Watch["tell"] }): boolean => w.tell === "summary" || w.tell === "notice";

/** What one check found. The newest `CHECKS_KEPT` of each watch are kept. */
export interface Check {
  at: number;
  /**
   * match: what was asked for happened. true: it holds, as it did before. no: it does not. unsure: the model could not say.
   * first: the page was read for the first time. again: a second look decides. failed: see `problem`.
   */
  result: "match" | "true" | "no" | "unsure" | "first" | "again" | "failed";
  via?: Via;
  ms: number;
  /** Lines that are new and lines that are gone since the check before: the page's own words, a few and short. Untrusted. */
  added?: string[];
  gone?: string[];
  /** The page's own words that made it a match. Untrusted. */
  quote?: string;
  /** With a `price` or `stock` rule: what it cost then, and that it could not be bought. */
  price?: PriceNews;
  out?: true;
  problem?: ProblemCode;
}

/** Something that happened to a watch, for whatever tells of it. The newest `EVENTS_KEPT` are kept, oldest first. */
export interface WatchEvent {
  /** Rises by one with every event: ask for those after the last one you handled. */
  seq: number;
  /** match: tell the person. trouble: the page cannot be checked, said once. recovered: it can again. ended: the last day passed. */
  kind: "match" | "trouble" | "recovered" | "ended";
  at: number;
  /** `part`: what the watched part of the page is called, when it is one. The page's words, as `title` is. */
  watch: { id: string; url: string; title: string; ask: string; ref?: string; appId?: string; part?: string };
  quote?: string;
  /** The price that was waited for, or the price of what can be bought again. */
  price?: PriceNews;
  added?: string[];
  gone?: string[];
  problem?: ProblemCode;
  /** With the rule `answer`: what the page says now, and what it said before when that was something else. Untrusted. */
  answer?: PageAnswer;
  was?: PageAnswer;
  /** With the rule `posts`: what is new. Untrusted. */
  posts?: PostsFound;
}

/** A page as one check read it. */
export interface Reading {
  /** The address after redirects. */
  url: string;
  title: string;
  /** The page's own lines, in order. */
  lines: string[];
  /** Lines of menus and the foot of the page: searched for words, never counted as a change. */
  extra: string[];
  /** What the page says about itself for search engines (JSON-LD), as written. For readers of prices, dates and stock. */
  data: string[];
  /** What a reader of shop pages needs beside the lines (shop/core/read.ts). Of an opened page also the lines, as an open tab gives them. */
  shop?: Omit<Partial<ShopPage>, "url" | "title">;
  /** There is a box for a password on it. */
  password: boolean;
  /** `lines` are those of the part a person picked, or of a table's rows; the page itself was looked at before. */
  part?: true;
  /** A check that you are human. "page": it is the whole page. "box": there is one on it, as on many ordinary forms. */
  check?: "page" | "box";
  via: Via;
}

/** What a watch remembers of the page between checks. */
export interface Memory {
  lines: string[];
  at: number;
  via: Via;
  /** With the rule `posts`: the posts that are known, the newest first. */
  posts?: KnownPost[];
  /** Where the address led when it first showed this page: some lead on to another page every time. */
  url?: string;
}

export const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** Minutes. The shortest pace is what a background page may cost (core/backgroundLimits.ts). */
export const EVERY_MIN = BACKGROUND_LIMITS.everyMs / MINUTE, EVERY_MAX = 31 * 24 * 60;
export const EVERY_WORDS = { hour: 60, day: 1440, week: 7 * 1440, month: 30 * 1440 } as const;
export const WATCHES_MAX = 100, CHECKS_KEPT = 40, EVENTS_KEPT = 300;
export const ASK_MAX = 300, TITLE_MAX = 120, REF_MAX = 120, URL_MAX = 2048;
/** Characters of a page kept between two checks. */
export const MEMORY_CHARS = 120_000;
export const DEFAULT_DAYS = 90, DAYS_MAX = 366;
/** Failed checks in a row before `trouble` is told; a page that is gone or behind a sign-in is told a check earlier. */
export const TROUBLE_AFTER = 3;
/** How soon a second look comes. */
export const AGAIN_MS = BACKGROUND_LIMITS.everyMs;
export const ASKS_A_DAY = 24;
