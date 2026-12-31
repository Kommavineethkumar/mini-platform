// Creative's model. A session is a room of cards that people sort into lanes and vote on; which lanes it has
// depends on what the session is for. Everything here is pure: the screen and the tests share these functions.
//
// Who is here, who hosts, the countdown, raised hands and what is on screen are not in this file. They belong to the
// live-session layer of the SDK (`liveSession`), which any app can put on a room of its own.

import { isSizeKind, sizePlaceProblem, sizeProblem, type SizeItem } from "./sizeItems";
import { cut } from "./cut";
import { detailPlaceProblem, detailProblem, type DetailItem } from "./detailItems";
import { answerInPlace, answerProblem, type Answer } from "./answerItems";
import { sourceMarkdown, type CardSource } from "./cardSource";
import type { CardRecord } from "./cardRecord";
import { cardTaskId, cardTaskProblem, CARD_TASK_PREFIX, type CardTask } from "./cardTaskItems";
import { lookInPlace, askLookProblem, ASK_LOOK_PREFIX, type AskLook } from "./lookItems";
import { planId, plannedProblem, PLAN_PREFIX, type PlanItem } from "./planItems";
import { whenEntryProblem, whenProblem, type When } from "./timelineItems";
import { byPlace } from "./places";
import { HELPER_ID, helperProblem, NOTE_PREFIX, noteProblem, type HelperIn, type HelperNote } from "./helperItems";
import { isCardMedia, type CardMedia } from "./media";
import { breakoutPlaceProblem, breakoutProblem, joinProblem, type Breakout, type BreakoutJoin } from "./breakout";
import { LOOK_ID, lookProblem, type SessionLook } from "./looks";
import { inkIdProblem, inkProblem, type Ink } from "./ink";
import { GUIDE_ID, guideProblem, type Guide } from "./guide";
import { inviteOf } from "./lobby";
import { ROUND_ID, roundProblem, type Round } from "./round";
import { isTogetherKind, togetherIdProblem, togetherProblem, type TogetherItem } from "./together";
import { PLAN_ID, planProblem, type Plan } from "./hostPlan";
import { FLOOR_ID, floorProblem, type Floor } from "./floor";
import { LEAD_ID, leadProblem, type Lead } from "./lead";
import { kudosProblem, type Kudos } from "./kudos";
import { alongPlaceProblem, alongProblem, isAlongKind, type Along, type AlongMe, type AlongShow } from "./along";
import { SHELF_PREFIX, shelfProblem, type Shelf } from "./history";
import { actionEntryProblem, actionProblem, type ActionItem } from "./actionItems";
import { parkId, parkProblem, type Park } from "./park";
import { agreePlaceProblem, agreeProblem, type Agree, type Call, type Sealed } from "./agree";
import { laneItemProblem, lanePlaceProblem, layoutOf, shownLane, type Color, type LaneItem } from "./laneItems";
import { calmPlace, calmProblem, isCalmKind, type CalmItem } from "./calm";
import { decideIdProblem, decideProblem, isDecideKind, type DecideItem } from "./decide";
import { ANON_NAME, anonCardProblem, NAMES_ID, namesProblem, type NamesEntry } from "./namesOff";
import { buildProblem, gameEntryProblem, gameProblem, pickProblem, type Build, type Game, type Pick as GamePick } from "./games";
import { stickerProblem, type Sticker } from "./stickers";
import { SHOW_ID, showProblem, type Show } from "./showItems";
import { answerAt, answerProblem as warmAnswerProblem, WARMUP_ID, warmupProblem, type WarmAnswer, type Warmup } from "./warmup";

/** The room that lists the sessions of a workspace or project. */
export const SESSIONS_ROOM = "sessions";

/** What a session id looks like. Schedule builds ids of this shape for its events; see `sessionId` there. */
export const SESSION_ID = /^[a-z0-9][a-z0-9._-]{0,60}$/;

/** The room of one session. Room names stop at 64 characters, which leaves a session id its 61. */
export const roomOf = (session: string): string => `s.${session}`;

export const KINDS = ["meeting", "brainstorm", "build", "review"] as const;
export type Kind = (typeof KINDS)[number];

export const KIND_ICON: Record<Kind, string> = { meeting: "users", brainstorm: "zap", build: "code", review: "eye" };
export const KIND_LABEL: Record<Kind, string> = { meeting: "Meeting", brainstorm: "Brainstorm", build: "Build session", review: "Review" };
/** What each kind is for, in one line: shown where someone chooses a kind for the first time. */
export const KIND_HINT: Record<Kind, string> = {
  meeting: "An agenda, notes and the actions people agree on.",
  brainstorm: "Collect ideas, vote, and keep the best ones.",
  build: "Track what to build, what is being built and what is done.",
  review: "Say what works, ask questions and list what to change.",
};

const formats = new Map<string, Intl.DateTimeFormat>();
/**
 * `at` as `toLocaleString(locale, options)` writes it, with one formatter kept per locale and options: making a
 * formatter is the slow part, and the list writes a date on every row each time it is drawn.
 */
export function dateText(at: number, options: Intl.DateTimeFormatOptions, locale?: string): string {
  if (!Number.isFinite(at)) return new Date(at).toLocaleString(locale, options);
  const key = `${locale ?? ""}\u0001${JSON.stringify(options)}`;
  let f = formats.get(key);
  if (!f) {
    try { f = new Intl.DateTimeFormat(locale, options); } catch { return new Date(at).toLocaleString(locale, options); }
    formats.set(key, f);
  }
  return f.format(at);
}

/** The title a session gets when someone starts it in one click, without naming it: its kind and the short date, such
 *  as "Brainstorm · Dec 16". The date follows the person's locale (or `locale`), so the words stay translatable. */
export function defaultTitle(kind: Kind, now: number, locale?: string): string {
  const day = dateText(now, { month: "short", day: "numeric" }, locale);
  return `${KIND_LABEL[kind]} · ${day}`;
}

/** A lane; `hint` is the one quiet line an empty lane shows once the board has other cards (8 words at most). */
export interface Lane { id: string; title: string; add: string; hint: string; /** Its own colour (laneItems.ts); absent, it has the session's. */ color?: Color }

/** The lanes each kind of session starts with. A session's own are `lanesIn` (laneItems.ts), which people name, add and take off. */
export const LANES: Record<Kind, readonly Lane[]> = {
  meeting: [
    { id: "agenda", title: "Agenda", add: "Add a topic", hint: "Topics to talk about." },
    { id: "notes", title: "Notes", add: "Add a note", hint: "What people said and found out." },
    { id: "actions", title: "Actions", add: "Add an action", hint: "Who does what, by when." },
  ],
  brainstorm: [
    { id: "ideas", title: "Ideas", add: "Add an idea", hint: "Any idea, big or small." },
    { id: "shortlist", title: "Shortlist", add: "Add to the shortlist", hint: "The ideas worth keeping." },
    { id: "decided", title: "Decided", add: "Add a decision", hint: "What the group agreed on." },
  ],
  build: [
    { id: "todo", title: "To build", add: "Add something to build", hint: "What to build next." },
    { id: "doing", title: "Building", add: "Add what is being built", hint: "What is being built now." },
    { id: "done", title: "Done", add: "Add what is done", hint: "What is finished." },
  ],
  review: [
    { id: "good", title: "Works well", add: "Add what works", hint: "What works and should stay." },
    { id: "question", title: "Questions", add: "Add a question", hint: "Anything that is not clear yet." },
    { id: "change", title: "To change", add: "Add a change", hint: "What to change, and why." },
  ],
};

/** Each lane's own mark, before its name on the board and in the menus that move cards. Lane ids are not shared between kinds. */
export const LANE_ICON: Readonly<Record<string, string>> = {
  agenda: "list", notes: "doc", actions: "flag", ideas: "zap", shortlist: "star", decided: "check",
  todo: "list", doing: "code", done: "check", good: "check", question: "info", change: "edit",
};

/**
 * A few first cards for a new, empty session, keyed by the lane they go into. They are offered only while the board
 * has no cards at all; pressing one adds it as a real card that anyone can edit, vote on or delete.
 */
export const STARTERS: Record<Kind, Readonly<Record<string, readonly string[]>>> = {
  meeting: { agenda: ["Goals for today", "Updates since last time"], actions: ["Who does what, by when"] },
  brainstorm: { ideas: ["What if we…?", "What problem are we solving?"] },
  build: { todo: ["The smallest first version", "What is blocking us"] },
  review: { good: ["What worked?"], question: ["What is unclear?"], change: ["What would you change first?"] },
};

export const LIMITS = { title: 120, text: 500, name: 120, id: 256 } as const;

export interface Person { id: string; name: string }

/**
 * A session as the list knows it. `starts` and `ends` are there when it came from an event on the Schedule. `talk` is there when
 * the session was started by "Talk it over" on a board (Trail, Labs: "The talk travels with the board", talkAgain.ts): the talk's
 * opaque key alone, so any device that lists the session finds it by that key. Read strictly (`talkKeyOf`); a malformed one is read
 * as none and the session stands. A build that does not know it keeps it. `review` is there when the session was started about a
 * sketch sent for review from a board (Trail, Labs: "The review travels with the board", reviewFollows.ts): the sketch's opaque key
 * alone (`sketchKey`, 16 letters and digits), so any device that lists the session finds the review by that key. Read the same way
 * (`reviewSketchOf`). `made` is there once that review followed the sketch into a Builder app (Trail, Labs: "Every device knows where
 * the app came from", reviewFollows.ts): Builder's own way back to the app, exactly `{ project }` (its random project id), and
 * nothing else, so any device that lists the session knows which app it became the review of. Read strictly (`listedMadeOf`).
 */
export interface SessionInfo { title: string; kind: Kind; starts?: number; ends?: number; by: Starter; at: number; talk?: string; review?: string; made?: { project: string }; from?: RemixFrom }

/**
 * Remix (Labs; remix.ts): where a remixed session came from, kept so its makers stay credited. The source's id, title
 * and kind as they were when it was remixed, up to `REMIX_MAKERS` of the people who wrote its cards (most cards first),
 * how many people wrote cards in all, and how many cards came along. Nothing else of the source is copied here.
 */
export interface RemixFrom { session: string; title: string; kind: Kind; makers: Person[]; people: number; cards: number }
/**
 * Who a listing says started it. A remix keeps its credit line here too: versions before remixes write a listing afresh when the
 * session is opened with another title or time, from the fields they know, and pass only `by` on as they found it.
 */
export type Starter = Person & { from?: RemixFrom };
export const REMIX_MAKERS = 8;
/** The most cards a remix carries over. */
export const REMIX_CARDS = 400;

/**
 * The one optional label a card can carry: a small fixed set whose words suit every kind of session. A card written
 * before labels existed has none, and `null` is "no label" written on purpose (a field edit cannot remove a key).
 */
export const LABELS = ["idea", "question", "risk", "action"] as const;
export type Label = (typeof LABELS)[number];
export const LABEL_TEXT: Record<Label, string> = { idea: "Idea", question: "Question", risk: "Risk", action: "Action" };
/** Each label is also said with an icon and its word, never by its colour alone. */
export const LABEL_ICON: Record<Label, string> = { idea: "zap", question: "info", risk: "warn", action: "flag" };
export const isLabel = (x: unknown): x is Label => typeof x === "string" && (LABELS as readonly string[]).includes(x);

export interface Card {
  /** Who wrote it. Absent only on a card an app wrote (`fromApp`), which no person wrote. */
  t: "card"; text: string; lane: string; by?: Person; at: number; label?: Label | null;
  /** Closing the loop (Trail, Labs): marked "Changed in Builder"; absent or null when it is not. */
  changed?: ChangedMark | null;
  /**
   * Keeping the session in step (Trail, Labs; sessionInStep.ts): a card no person wrote, "What changed in <app>", written by
   * Creative when Builder said the app changed. Only which app and when; a card has either `by` or this, never both.
   */
  fromApp?: FromApp;
  /** A card about a part (Trail, Labs; aboutPart.ts): the part of the app's screen it is about, the app's own words only. */
  about?: CardAbout;
  /** Carry on from last time (lastTime.ts): brought in from an earlier session, and the day it was agreed there. */
  last?: { at: number };
  /** Where it was made from, in another app (cardSource.ts, which reads it: one that cannot be read is no source, and the card stands). */
  source?: CardSource;
  /** A record of an app the team made (cardRecord.ts, which reads it: one that cannot be read is no record, and the card stands). What it says is never kept here. */
  record?: CardRecord;
  /** An action of an earlier session: the session it was brought into; null once that was taken back. */
  taken?: { session: string } | null;
  /** Pictures, links and files on the board (Labs; media.ts): a small copy of a picture, a link, or what a file is. */
  media?: CardMedia;
  /**
   * Names off (Labs; namesOff.ts): written while the session's names were off, so saved with no `by` at all. Once its writer
   * puts their name on it, `by` is theirs and `named` says when.
   */
  anon?: true; named?: number;
}
/** Carry on from last time (lastTime.ts): the one entry that says a session's actions from `session`, held at `at`, were brought in here. */
export interface LastMark { t: "last"; session: string; at: number; cards: number }
/** The one place in a session that holds it, so two people pressing at once bring the actions in once. */
export const LAST_ID = "last";
/** The part of a Builder app's screen a card is about: its kind and its words, as the kept screen has them. Nothing else. */
export interface CardAbout { k: ScreenWords[number]["k"]; t: string }
/** The apps that may write a card of their own into a session. */
export const CARD_APPS = ["builder"] as const;
export type CardApp = (typeof CARD_APPS)[number];
export const CARD_APP_NAME: Record<CardApp, string> = { builder: "Builder" };
/**
 * Which app wrote a card and when. `ask: true` (Ask the session, Trail, Labs; askLink.ts) marks a question the app put to the
 * session, "Question from Builder"; absent on any other app card. Nothing else, and never a person.
 */
export interface FromApp { app: CardApp; at: number; ask?: true }
/** Who a card says wrote it, in words: a person's name, or the app's ("Builder"). */
export const writerOf = (c: Pick<Card, "by" | "fromApp" | "anon">): string => c.by?.name ?? (c.fromApp ? CARD_APP_NAME[c.fromApp.app] : c.anon ? ANON_NAME : "");
/** Who wrote a card in this very session: nobody, for one an app wrote or one brought in from last time. */
export const wroteHere = (c: Pick<Card, "by" | "last">): Person | undefined => (c.last ? undefined : c.by);
/** App origin shared on the card; no person or voter identity belongs in this label. */
export const appCardSource = (c: Pick<Card, "fromApp">): string | undefined =>
  c.fromApp ? `${c.fromApp.ask ? "Question from" : "From"} ${CARD_APP_NAME[c.fromApp.app]}` : undefined;
/** The day in "Last time, on 17 December" and "From 17 December", with its year only when that is not this one. */
export function lastDay(at: number, now = Date.now(), locale?: string): string {
  const year = new Date(at).getFullYear() !== new Date(now).getFullYear();
  return dateText(at, { day: "numeric", month: "long", ...(year ? { year: "numeric" as const } : {}) }, locale);
}
/** Where a card came from when it was not written in this session: "From Builder", "From 17 December". */
export const cardOrigin = (c: Pick<Card, "fromApp" | "last">): string | undefined => appCardSource(c) ?? (c.last ? `From ${lastDay(c.last.at)}` : undefined);
/**
 * Keeping the session in step (Trail, Labs): what a session was last told of a Builder app, kept in the session's own room under
 * `appOutlineId(app)`, text only: the app as Builder last described it (its name and its headings, buttons and fields),
 * `base` the outline the card `card` is measured from, and `said` the words Creative wrote on that card, so an edit by a
 * person is never taken for Creative's own. No person, ever. `screen` (the screen in the session, Labs): the app's parts in
 * page order as Builder last sent them, so the session can show a small sketch of the app (ScreenPeek.tsx).
 */
export interface AppOutline {
  t: "outline"; app: CardApp; outline: OutlineWords; at: number; base?: OutlineWords; card?: string; said?: string; screen?: ScreenWords;
}
export interface OutlineWords { title: string; groups: { title: string; items: string[] }[] }
/** The kinds of part a sketch of the app's screen knows (`work.feedback` 1.4, `WorkScreenPart`). */
export const SCREEN_KINDS = ["heading", "button", "field"] as const;
/** The app's parts in page order: each its kind and its words, nothing else. */
export type ScreenWords = { k: (typeof SCREEN_KINDS)[number]; t: string }[];
/** What a kept screen may hold: `work.feedback`'s limits for a screen. */
export const SCREEN_LIMITS = { parts: 40, text: 60 } as const;
/** The one place in a session that holds what an app last said of itself. */
export const appOutlineId = (app: CardApp): string => `o:${app}`;
/** What a kept outline may hold: the `work.feedback` outline's limits, and a whole entry well within a room's. */
export const OUTLINE_LIMITS = { title: 120, groups: 8, groupTitle: 80, items: 40, item: 120, chars: 4096, entryChars: 10_000 } as const;
/**
 * Closing the loop (Trail, Labs): a card that was dealt with in Builder. Only when and, if the hand-off kept one, the Builder
 * app's name; never who pressed Done. `null` is "taken back" (a field edit cannot remove a key).
 */
export interface ChangedMark { at: number; app?: string }
/** The longest app name a mark keeps. */
export const MAX_CHANGED_APP = 80;
/** One person's vote for one card. Each vote is an entry of its own, so two people voting at once never collide. */
export interface Vote { t: "vote"; card: string; by: Person; at: number; n?: number }
/**
 * Several votes on a card (Labs; coins.ts): the most votes one person can put on one card. A vote without `n` is one
 * vote, so a board counts the same whichever version wrote it.
 */
export const VOTE_STACK_MAX = 3;
/**
 * How the session votes, set by whoever runs it: how many votes each person has (0: as many as there are cards), and
 * whether the counts stay hidden until they are shown. One entry under `RULES_ID`; a room without it votes freely.
 */
export interface Rules { t: "rules"; votes: number; hidden: boolean; by: Person; at: number }
/**
 * Card reactions (Labs): a quick feeling about a card, apart from the votes. The same five marks as a live session's
 * reactions (the kit's LIVE_REACTION_MARKS), so Mini has one set of reactions, not two. One entry per person, card and
 * kind, so two people reacting at once never collide and pressing the same one again takes yours back.
 */
export const REACTIONS = ["agree", "applause", "love", "laugh", "unsure"] as const;
export type ReactionKind = (typeof REACTIONS)[number];
/** Each reaction's name, as the kit's live reactions name it. */
export const REACTION_NAME: Record<ReactionKind, string> = { agree: "Agree", applause: "Applause", love: "Love", laugh: "Laugh", unsure: "Not sure" };
export const isReaction = (x: unknown): x is ReactionKind => typeof x === "string" && (REACTIONS as readonly string[]).includes(x);
export interface CardReaction { t: "react"; card: string; kind: ReactionKind; by: Person; at: number }
export const reactId = (card: string, person: string, kind: ReactionKind): string => `r:${card}:${person}:${kind}`;

/**
 * Card stacks (Labs): `card` is tucked under `onto`, a card that says much the same thing. One entry per card, so stacking
 * it again only moves it to another stack, and taking it out is deleting the entry. The board decides what a link means
 * (see stacksOf in stacks.ts): only between two cards that are both still there, in the same lane.
 */
export interface Stack { t: "stack"; card: string; onto: string; by: Person; at: number }
export const stackId = (card: string): string => `s:${card}`;
/**
 * Card stacks (Labs): the name of the stack a card is on top of, a theme in a few words ("Onboarding"). Kept by the top
 * card, so a stack whose top card goes keeps no name, and its Undo brings the name back.
 */
export interface StackName { t: "stackname"; card: string; name: string; by: Person; at: number }
export const stackNameId = (card: string): string => `sn:${card}`;
/** The longest name a stack can have: a theme, not a sentence. */
export const STACK_NAME_MAX = 40;

/**
 * Idea maps (Labs; links.ts): a link from one card to another, maybe named in a few words ("leads to"). One entry per pair
 * of cards (linkId), so linking the same two cards again only renames or turns the link, and taking it off is deleting it.
 * It shows only while both cards are there; a card's delete takes its links with it, and its Undo brings them back.
 */
export interface CardLink { t: "link"; from: string; to: string; label?: string; by: Person; at: number }
export const linkId = (x: string, y: string): string => (x < y ? `ln:${x}:${y}` : `ln:${y}:${x}`);
/** The longest name a link can have: a few words on a line. */
export const LINK_LABEL_MAX = 40;
const LINK_KEYS = new Set(["t", "from", "to", "label", "by", "at"]);

/**
 * Review a sketch before it's built (Trail, Labs; sketchSession.ts): the screen a person drew on a board, kept in a review
 * session started from it under `SKETCH_ID`, words only: where it came from, the frame's name, its parts in page order, when.
 */
export interface SketchEntry {
  t: "sketch"; from: "canvas"; title: string; screen: ScreenWords; at: number;
  /** The review follows the sketch into the app (reviewFollows.ts): the random key Canvas sent the sketch with, nothing else. */
  sketchKey?: string;
}
/** The one place in a session that holds a sketch from a board. */
export const SKETCH_ID = "sketch";

export type Item = Card | LaneItem | Vote | Rules | CardReaction | Stack | StackName | AppOutline | SketchEntry | Round | HelperIn | HelperNote | TogetherItem | Answer | CardTask | PlanItem | LastMark | Plan | Lead | Floor | Kudos | Along | AlongMe | AlongShow | Shelf | Breakout | BreakoutJoin | ActionItem | Park | Call | Agree | Sealed | SessionLook | Ink | CalmItem | DecideItem | CardLink | NamesEntry | Guide | Game | GamePick | Build | Sticker | Show | Warmup | WarmAnswer | AskLook | DetailItem | When | SizeItem;

/** The entry id of a session's voting rules. */
export const RULES_ID = "rules";
/** The vote limits a session offers; 0 is no limit. */
export const VOTE_BUDGETS = [0, 3, 5] as const;
/** The highest limit a stored rule may hold: room for a later version to offer more choices than this one shows. */
export const MAX_BUDGET = 20;
export interface VoteRules { votes: number; hidden: boolean }
export const FREE_VOTES: VoteRules = { votes: 0, hidden: false };

/** `at`: when the portal last took it, where the room says. */
export interface Entry<T> { id: string; value: T; at?: number }

// ---------------------------------------------------------------- validation

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown, max: number): x is string => typeof x === "string" && x.trim() !== "" && x.length <= max;
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const isPerson = (x: unknown): x is Person => isRecord(x) && isText(x.id, LIMITS.id) && isText(x.name, LIMITS.name);
export const isKind = (x: unknown): x is Kind => typeof x === "string" && (KINDS as readonly string[]).includes(x);

/** Why a value cannot be listed as a session, in words for the person; null when it can. */
export function sessionProblem(x: unknown): string | null {
  if (!isRecord(x)) return "This is not a session.";
  if (typeof x.title !== "string" || x.title.trim() === "") return "Give the session a title.";
  if (x.title.length > LIMITS.title) return `Keep the title under ${LIMITS.title} characters.`;
  if (!isKind(x.kind)) return "Choose what kind of session this is.";
  if (!isPerson(x.by) || !isTime(x.at)) return "The session does not say who made it.";
  if ((x.starts === undefined) !== (x.ends === undefined)) return "A session has both a start and an end time, or neither.";
  if (x.starts !== undefined && (!isTime(x.starts) || !isTime(x.ends) || (x.ends as number) <= x.starts)) return "The session's times cannot be read.";
  if (x.from !== undefined && !isRemixFrom(x.from)) return "The session does not say clearly which session it was remixed from.";
  return null;
}

const isCount = (x: unknown, max: number): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0 && x <= max;
/** Whether a value is a remix's credit line, as `RemixFrom` describes it. */
export function isRemixFrom(x: unknown): x is RemixFrom {
  if (!isRecord(x) || typeof x.session !== "string" || !SESSION_ID.test(x.session)) return false;
  if (!isText(x.title, LIMITS.title) || !isKind(x.kind)) return false;
  if (!Array.isArray(x.makers) || x.makers.length > REMIX_MAKERS || !x.makers.every(isPerson)) return false;
  return isCount(x.people, 10_000) && x.people >= x.makers.length && isCount(x.cards, REMIX_CARDS);
}

/** Which session a listing was remixed from: its credit line, or the copy with who started it when an older version dropped the line. */
export const remixedFrom = (info: Pick<SessionInfo, "by" | "from"> | undefined): RemixFrom | undefined =>
  info?.from ?? (isRemixFrom(info?.by.from) ? info.by.from : undefined);

/** Why a value cannot be stored in a session's room; null when it can. */
export function itemProblem(x: unknown): string | null {
  if (!isRecord(x)) return "This is not a card.";
  if (x.t === "outline") return isAppOutline(x) ? null : "What the app said of itself cannot be read.";
  if (x.t === "sketch") return isSketchEntry(x) ? null : "The sketch from the board cannot be read.";
  if (x.t === "last") return isLastMark(x) ? null : "What was brought in from last time cannot be read.";
  // Undo together (Labs; history.ts): a removed card kept so anyone can put it back.
  if (x.t === "shelf") return shelfProblem(x);
  // A card's details (detailItems.ts): notes, cover and steps, which may name nobody.
  if (x.t === "detail") return detailProblem(x);
  // A card an app wrote names the app and no person; every other item names who wrote it.
  // Names off (Labs; namesOff.ts): a card written with names off names nobody, until its writer signs it.
  if (x.t === "card" && x.anon !== undefined) {
    const anon = anonCardProblem(x);
    if (anon !== null) return anon;
  } else if (x.t === "card" && x.by === undefined && x.fromApp !== undefined) {
    if (!isFromApp(x.fromApp) || !isTime(x.at)) return "The card does not say which app wrote it.";
  } else if (x.fromApp !== undefined) return "A card is written by a person or by an app, not both.";
  else if (!isPerson(x.by) || !isTime(x.at)) return "The card does not say who wrote it.";
  if (x.t === "vote") {
    if (!isText(x.card, LIMITS.id)) return "The vote does not say which card it is for.";
    return x.n === undefined || (typeof x.n === "number" && Number.isSafeInteger(x.n) && x.n >= 1 && x.n <= VOTE_STACK_MAX) ? null : `Put between 1 and ${VOTE_STACK_MAX} votes on a card.`;
  }
  if (x.t === "react") return isText(x.card, LIMITS.id) && isReaction(x.kind) ? null : "Choose one of the reactions for a card.";
  if (x.t === "stack") return isText(x.card, LIMITS.id) && isText(x.onto, LIMITS.id) && x.card !== x.onto ? null : "Choose another card to stack this one on.";
  if (x.t === "stackname") return isText(x.card, LIMITS.id) && isText(x.name, STACK_NAME_MAX) ? null : `Give the stack a name of up to ${STACK_NAME_MAX} characters.`;
  // A lane people named, coloured, moved, added or took off (laneItems.ts).
  if (x.t === "lane") return laneItemProblem(x);
  // An answer on a card (answers.ts).
  if (x.t === "answer") return x.changed === undefined || x.changed === null || isChangedMark(x.changed) ? answerProblem(x) : "The answer's Builder mark cannot be read.";
  // The task a card became (cardTasks.ts).
  if (x.t === "task") return cardTaskProblem(x);
  // An event on the Schedule that the session or a card led to (plans.ts).
  if (x.t === "planned") return plannedProblem(x);
  // When a card starts and ends, for one people put on the timeline (cardDays.ts).
  if (x.t === "when") return whenProblem(x);
  // Idea maps (Labs): two different cards, maybe a few words on one line, nothing else.
  if (x.t === "link") {
    if (!isText(x.from, LIMITS.id) || !isText(x.to, LIMITS.id) || x.from === x.to || Object.keys(x).some((k) => !LINK_KEYS.has(k))) return "Choose two different cards to connect.";
    return x.label === undefined || (isText(x.label, LINK_LABEL_MAX) && !/[\n\r]/.test(x.label)) ? null : `Name the link in up to ${LINK_LABEL_MAX} characters on one line.`;
  }
  // Someone asked to look at a card or the session (askLook.ts).
  if (x.t === "asklook") return askLookProblem(x);
  // Writing round (Labs; round.ts): when it starts and ends, and who started it.
  if (x.t === "round") return roundProblem(x);
  // Session plan (Labs; hostPlan.ts): the steps, the one on now, and who set it.
  if (x.t === "plan") return planProblem(x);
  // Follow the host (Labs; lead.ts): whether the room follows the host, and the latest call to a card.
  if (x.t === "lead") return leadProblem(x);
  // Give the floor (Labs; floor.ts): who has the floor, and whether the room is quiet.
  if (x.t === "floor") return floorProblem(x);
  // Game modes (Labs; games.ts): the game, a pick in one of its matches, and a build on the card in the hot seat.
  if (x.t === "game") return gameProblem(x);
  if (x.t === "pick") return pickProblem(x);
  if (x.t === "build") return buildProblem(x);
  // Present a board (Labs; present.ts): the show's path, the stop that is on, and who moved it last.
  if (x.t === "show") return showProblem(x);
  // Session helper (Labs; helperItems.ts): the helper being in the session, and its notes. Both name the person they came from.
  if (x.t === "helper") return helperProblem(x);
  if (x.t === "helpnote") return noteProblem(x);
  // Session templates (Labs; guide.ts): the steps a session from a template came with, and which one is on.
  if (x.t === "guide") return guideProblem(x);
  // Build an app together (Labs; together.ts): who builds, who steers, the ask, the stage and the built turns.
  if (isTogetherKind(x.t)) return togetherProblem(x);
  // Kudos (Labs; kudos.ts): a thank-you from one person to another, kept in the session.
  if (x.t === "kudos") return kudosProblem(x);
  // Build-alongs (Labs; along.ts): the host's steps, each person's place and the tries they show.
  if (isAlongKind(x.t)) return alongProblem(x);
  // Breakout groups (Labs; breakout.ts): the tables, and a person moving themselves to one.
  if (x.t === "breakout") return breakoutProblem(x);
  if (x.t === "bjoin") return joinProblem(x);
  // Action items (Labs; actionItems.ts): who does a card and by when, and where it went in Tasks.
  if (x.t === "todo") return actionProblem(x);
  // Parking lot (Labs; park.ts): which card is parked.
  if (x.t === "park") return parkProblem(x);
  // Agree together (Labs; agree.ts): the card on the table, who agrees, and what was decided.
  if (x.t === "call" || x.t === "agree" || x.t === "sealed") return agreeProblem(x);
  // Session looks (Labs; looks.ts): which look, who picked it and when.
  if (x.t === "look") return lookProblem(x);
  // Draw together (Labs; ink.ts): one person's strokes on one card.
  if (x.t === "ink") return inkProblem(x);
  // Keep the room calm (Labs; calm.ts): the board's locks, a person paused or asked to leave, a hidden card.
  if (isCalmKind(x.t)) return calmProblem(x);
  // Weigh up a choice (Labs; decide.ts): a question, a reason for or against a choice, or one person's place on the square.
  if (isDecideKind(x.t)) return decideProblem(x);
  if (isSizeKind(x.t)) return sizeProblem(x);
  // Names off (Labs; namesOff.ts): whether new cards go in without a name, and who last changed that.
  if (x.t === "names") return namesProblem(x);
  // Stickers and stamps (Labs; stickers.ts): one person's sticker on one card, where it sits.
  if (x.t === "sticker") return stickerProblem(x);
  // Warm-ups (Labs; warmup.ts): the warm-up itself, and each person's answer to it.
  if (x.t === "warmup") return warmupProblem(x);
  if (x.t === "warm") return warmAnswerProblem(x);
  if (x.t === "rules") {
    if (typeof x.votes !== "number" || !Number.isSafeInteger(x.votes) || x.votes < 0 || x.votes > MAX_BUDGET) return `Give each person between 0 and ${MAX_BUDGET} votes.`;
    return typeof x.hidden === "boolean" ? null : "Say whether the votes are hidden.";
  }
  if (x.t !== "card") return "This is not a card.";
  if (typeof x.text !== "string" || x.text.trim() === "") return "Write something on the card.";
  if (x.text.length > LIMITS.text) return `Keep a card under ${LIMITS.text} characters.`;
  if (!isText(x.lane, 64)) return "The card does not say where it belongs.";
  if (x.label !== undefined && x.label !== null && !isLabel(x.label)) return "Choose one of the card labels.";
  if (x.changed !== undefined && x.changed !== null && !isChangedMark(x.changed)) return "The card's Builder mark cannot be read.";
  // A card about a part is a person's card: an app's own card is about the whole app.
  if (x.about !== undefined && (x.fromApp !== undefined || !isCardAbout(x.about))) return "The part of the app this card is about cannot be read.";
  if (x.last !== undefined && !(isRecord(x.last) && Object.keys(x.last).length === 1 && isTime(x.last.at))) return "The day this card is from cannot be read.";
  if (x.taken !== undefined && x.taken !== null && !(isRecord(x.taken) && Object.keys(x.taken).length === 1 && isSessionId(x.taken.session))) return "The session this card was brought into cannot be read.";
  // A picture, link or file is a person's: an app's own card never carries one.
  if (x.media !== undefined && (x.fromApp !== undefined || !isCardMedia(x.media))) return "The picture, link or file on this card cannot be read.";
  return null;
}

const isSessionId = (s: unknown): s is string => typeof s === "string" && SESSION_ID.test(s);
/** What was brought in from last time, read strictly: its own keys only, and no person. */
const isLastMark = (x: Record<string, unknown>): boolean =>
  Object.keys(x).length === 4 && isSessionId(x.session) && isTime(x.at) && Number.isSafeInteger(x.cards) && (x.cards as number) > 0;

/** A part a card is about, read strictly: exactly `{ k, t }`, a known kind and words on one line of at most 60. */
export function isCardAbout(a: unknown): a is CardAbout {
  return isRecord(a) && Object.keys(a).length === 2 && (SCREEN_KINDS as readonly unknown[]).includes(a.k) && isText(a.t, SCREEN_LIMITS.text) && !/[\n\r]/.test(a.t);
}

/** Which app wrote a card and when, nothing else: no person can ride along in it. */
export function isFromApp(f: unknown): f is FromApp {
  if (!isRecord(f) || !(CARD_APPS as readonly unknown[]).includes(f.app) || !isTime(f.at)) return false;
  const keys = Object.keys(f);
  // `ask` is only ever true: a question from the app. No other key may ride along.
  return keys.length === 2 || (keys.length === 3 && f.ask === true);
}

const isOutlineWords = (o: unknown): o is OutlineWords => {
  if (!isRecord(o) || Object.keys(o).length !== 2 || !isText(o.title, OUTLINE_LIMITS.title) || !Array.isArray(o.groups)) return false;
  if (o.groups.length > OUTLINE_LIMITS.groups) return false;
  const named = new Set<string>();
  for (const g of o.groups) {
    if (!isRecord(g) || Object.keys(g).length !== 2 || !isText(g.title, OUTLINE_LIMITS.groupTitle) || named.has(g.title) || !Array.isArray(g.items)) return false;
    named.add(g.title);
    if (g.items.length > OUTLINE_LIMITS.items || !g.items.every((i) => isText(i, OUTLINE_LIMITS.item))) return false;
  }
  return jsonChars(o) <= OUTLINE_LIMITS.chars;
};
const jsonChars = (v: unknown): number => { try { return JSON.stringify(v).length; } catch { return Infinity; } };
const OUTLINE_KEYS = new Set(["t", "app", "outline", "at", "base", "card", "said", "screen"]);

/** A kept screen, read strictly: 1 to 40 parts, each exactly `{ k, t }` with a known kind and words on one line of at most 60. */
export function isScreenWords(s: unknown): s is ScreenWords {
  if (!Array.isArray(s) || s.length === 0 || s.length > SCREEN_LIMITS.parts) return false;
  return s.every((p) => isRecord(p) && Object.keys(p).length === 2 && (SCREEN_KINDS as readonly unknown[]).includes(p.k) && isText(p.t, SCREEN_LIMITS.text) && !/[\n\r]/.test(p.t));
}

/** What an app last said of itself in a session: its own keys only, text and times, no person. */
export function isAppOutline(x: unknown): x is AppOutline {
  if (!isRecord(x) || x.t !== "outline" || Object.keys(x).some((k) => !OUTLINE_KEYS.has(k))) return false;
  if (!(CARD_APPS as readonly unknown[]).includes(x.app) || !isTime(x.at) || !isOutlineWords(x.outline)) return false;
  if (x.base !== undefined && !isOutlineWords(x.base)) return false;
  if (x.card !== undefined && !isText(x.card, LIMITS.id)) return false;
  if (x.said !== undefined && !isText(x.said, LIMITS.text)) return false;
  if (x.screen !== undefined && !isScreenWords(x.screen)) return false;
  return jsonChars(x) <= OUTLINE_LIMITS.entryChars;
}

const SKETCH_KEYS = ["t", "from", "title", "screen", "at"];
/** A sketch's key, as Canvas makes it: 16 letters and digits (`@mini/sdk` WORK_SKETCH_KEY). */
const SKETCH_KEY = /^[A-Za-z0-9]{16}$/;
/**
 * A sketch from a board, read strictly: exactly its own keys, from Canvas, a name on one line, a kept screen, a time, and
 * optionally the sketch's key (16 letters and digits). Entries from before the key read as they did.
 */
export function isSketchEntry(x: unknown): x is SketchEntry {
  if (!isRecord(x) || x.t !== "sketch") return false;
  const keyed = "sketchKey" in x;
  if (Object.keys(x).length !== SKETCH_KEYS.length + (keyed ? 1 : 0) || !SKETCH_KEYS.every((k) => k in x)) return false;
  if (keyed && (typeof x.sketchKey !== "string" || !SKETCH_KEY.test(x.sketchKey))) return false;
  return x.from === "canvas" && isText(x.title, OUTLINE_LIMITS.title) && !/[\n\r]/.test(x.title) && isScreenWords(x.screen) && isTime(x.at);
}

/** A mark holds a time and maybe an app's name, nothing else: no person can ride along in it. */
export function isChangedMark(c: unknown): c is ChangedMark {
  if (!isRecord(c) || !isTime(c.at) || Object.keys(c).some((k) => k !== "at" && k !== "app")) return false;
  return c.app === undefined || isText(c.app, MAX_CHANGED_APP);
}

/** A value is the voting rules only under their own id: a rules value under any other id is refused. */
export const validEntry = (id: string, value: unknown): string | null => {
  const problem = itemProblem(value);
  if (problem !== null) return problem;
  // What an app said of itself lives under its own id, and that id holds nothing else.
  const outline = (value as { t?: unknown }).t === "outline";
  if (outline !== id.startsWith("o:")) return outline ? "What an app said of itself has its own place in a session." : "This place holds what an app said of itself.";
  if (outline && id !== appOutlineId((value as AppOutline).app)) return "What an app said of itself has its own place in a session.";
  // A sketch from a board lives under its own id, and that id holds nothing else.
  if (((value as { t?: unknown }).t === "sketch") !== (id === SKETCH_ID)) return id === SKETCH_ID ? "This place holds the sketch from the board." : "The sketch from the board has its own place in a session.";
  // What was brought in from last time lives under its own id, and that id holds nothing else.
  if (((value as { t?: unknown }).t === "last") !== (id === LAST_ID)) return id === LAST_ID ? "This place holds what was brought in from last time." : "What was brought in from last time has its own place in a session.";
  // A writing round lives under its own id, and that id holds nothing else.
  if (((value as { t?: unknown }).t === "round") !== (id === ROUND_ID)) return id === ROUND_ID ? "This place holds the writing round." : "The writing round has its own place in a session.";
  // A session plan lives under its own id, and that id holds nothing else.
  if (((value as { t?: unknown }).t === "plan") !== (id === PLAN_ID)) return id === PLAN_ID ? "This place holds the session plan." : "The session plan has its own place in a session.";
  // The host's lead lives under its own id, and that id holds nothing else.
  if (((value as { t?: unknown }).t === "lead") !== (id === LEAD_ID)) return id === LEAD_ID ? "This place holds the host's lead." : "The host's lead has its own place in a session.";
  // The floor lives under its own id, and that id holds nothing else.
  if (((value as { t?: unknown }).t === "floor") !== (id === FLOOR_ID)) return id === FLOOR_ID ? "This place holds the floor." : "The floor has its own place in a session.";
  // Game modes (Labs): the game, its picks and its builds each live under ids of their own.
  const game = gameEntryProblem(id, value);
  if (game !== null) return game;
  // The show lives under its own id, and that id holds nothing else.
  if (((value as { t?: unknown }).t === "show") !== (id === SHOW_ID)) return id === SHOW_ID ? "This place holds the show." : "The show has its own place in a session.";
  // The helper lives under its own id, and its notes under theirs.
  if (((value as { t?: unknown }).t === "helper") !== (id === HELPER_ID)) return id === HELPER_ID ? "This place holds the session helper." : "The session helper has its own place in a session.";
  if (((value as { t?: unknown }).t === "helpnote") !== id.startsWith(NOTE_PREFIX)) return id.startsWith(NOTE_PREFIX) ? "This place holds a note from the session helper." : "A note from the session helper has its own place in a session.";
  // A session's steps live under their own id, and that id holds nothing else.
  if (((value as { t?: unknown }).t === "guide") !== (id === GUIDE_ID)) return id === GUIDE_ID ? "This place holds the session's steps." : "The session's steps have their own place in a session.";
  // Build an app together: each item at the id of its kind, and those ids hold nothing else.
  const together = togetherIdProblem(id, value);
  if (together !== null) return together;
  // An answer lives at the one place its writer has on that card.
  if ((value as { t?: unknown }).t === "answer" && !answerInPlace(id, value as Answer)) return "An answer has its own place on its card.";
  // A card's task lives at the one place that card has for it, and that place holds nothing else.
  if (((value as { t?: unknown }).t === "task") !== id.startsWith(CARD_TASK_PREFIX)) return id.startsWith(CARD_TASK_PREFIX) ? "This place holds the task a card became." : "A card's task has its own place in a session.";
  if ((value as { t?: unknown }).t === "task" && id !== cardTaskId((value as CardTask).card)) return "A card's task has its own place in a session.";
  // So does an event it led to, at the place of that event.
  const planned = (value as { t?: unknown }).t === "planned";
  if (planned !== id.startsWith(PLAN_PREFIX)) return planned ? "A planned event has its own place in a session." : "This place holds a planned event.";
  if (planned && id !== planId((value as PlanItem).event)) return "A planned event has its own place in a session.";
  // A card's dates live at that card's own place, and that place holds nothing else.
  const when = whenEntryProblem(id, value);
  if (when !== null) return when;
  // Kudos live under ids of their own ("kd:…"), and those ids hold nothing else.
  if (((value as { t?: unknown }).t === "kudos") !== id.startsWith("kd:")) return id.startsWith("kd:") ? "This place holds kudos." : "Kudos have their own place in a session.";
  // Build-alongs: each kind has its own place, and those places hold nothing else.
  if (isAlongKind((value as { t?: unknown }).t) || id === "along" || id.startsWith("af:") || id.startsWith("as:")) {
    const along = alongPlaceProblem(id, value as { t?: unknown });
    if (along !== null) return along;
  }
  // A removed card kept to put back (Undo together, Labs) lives under its own ids, and they hold nothing else.
  if (((value as { t?: unknown }).t === "shelf") !== id.startsWith(SHELF_PREFIX)) return id.startsWith(SHELF_PREFIX) ? "This place holds a removed card." : "A removed card has its own place in a session.";
  if (id.startsWith(SHELF_PREFIX) && id !== `${SHELF_PREFIX}${(value as Shelf).card}`) return "A removed card has its own place in a session.";
  // Breakout groups: the breakout under its own id, a person's move under their own.
  const breakoutPlace = breakoutPlaceProblem(id, value as { t?: unknown; by?: unknown });
  if (breakoutPlace !== null) return breakoutPlace;
  // An action item lives under its card's own id, and that id holds nothing else.
  const action = actionEntryProblem(id, value);
  if (action !== null) return action;
  // A parked card's ticket lives under that card's own place in the lot.
  if ((value as { t?: unknown }).t === "park" && id !== parkId((value as Park).card)) return "A parked card has its own place in a session.";
  // The card on the table, each agreement and each decided card live at their own places.
  const agreePlace = agreePlaceProblem(id, value as { t?: unknown });
  if (agreePlace !== null) return agreePlace;
  // A session look lives under its own id, and that id holds nothing else.
  if (((value as { t?: unknown }).t === "look") !== (id === LOOK_ID)) return id === LOOK_ID ? "This place holds the session's look." : "The session's look has its own place in a session.";
  // A person's drawing on a card lives under its own id (ink:<card>:<who>), and that id holds nothing else.
  const ink = (value as { t?: unknown }).t === "ink";
  if (ink !== id.startsWith("ink:")) return ink ? "A drawing has its own place on its card." : "This place holds a drawing on a card.";
  if (ink) return inkIdProblem(id, value as Ink);
  // The board's locks, a person's pause and a hidden card each live under their own id (calm.ts).
  const calm = calmPlace(id, value as { t?: unknown });
  if (calm !== null) return calm;
  // Weigh up a choice (Labs): each kind under its own ids, and those ids hold nothing else.
  const weighed = decideIdProblem(id, value);
  if (weighed !== null) return weighed;
  // Idea maps (Labs): a link lives under its pair's id (either way round, one per pair), and that id holds nothing else.
  const link = (value as { t?: unknown }).t === "link";
  if (link !== id.startsWith("ln:")) return link ? "A link has its own place in a session." : "This place holds a link between two cards.";
  if (link && id !== linkId((value as CardLink).from, (value as CardLink).to)) return "A link has its own place in a session.";
  // Whether names are off lives under its own id, and that id holds nothing else.
  if (((value as { t?: unknown }).t === "names") !== (id === NAMES_ID)) return id === NAMES_ID ? "This place says whether names are off." : "Whether names are off has its own place in a session.";
  // A warm-up lives under its own id, and that id holds nothing else; an answer only under its warm-up's key and its person.
  if (((value as { t?: unknown }).t === "warmup") !== (id === WARMUP_ID)) return id === WARMUP_ID ? "This place holds the warm-up." : "The warm-up has its own place in a session.";
  if ((value as { t?: unknown }).t === "warm" && !answerAt(id, value as WarmAnswer)) return "An answer is kept under the person who gave it.";
  // An ask to look lives at the one place it has for that card and person, and those places hold nothing else.
  if (((value as { t?: unknown }).t === "asklook") !== id.startsWith(ASK_LOOK_PREFIX) || (id.startsWith(ASK_LOOK_PREFIX) && !lookInPlace(id, value as AskLook))) return "An ask to look has its own place in a session.";
  // A card's notes, its cover and each step of its checklist live under ids of their own, and those ids hold nothing else.
  const detail = detailPlaceProblem(id, value as { t?: unknown });
  if (detail !== null) return detail;
  const size = sizePlaceProblem(id, value as { t?: unknown });
  if (size !== null) return size;
  const lanePlace = lanePlaceProblem(id, value as { t?: unknown; gone?: unknown });
  if (lanePlace !== null) return lanePlace;
  const isRules = (value as { t?: unknown }).t === "rules";
  if (isRules !== (id === RULES_ID)) return isRules ? "Voting rules have their own place in a session." : "This place holds the voting rules.";
  return null;
};

/** The rooms' `validate` option: these refuse a local or remote value that is not one of ours. */
export const validSession = (_id: string, value: unknown): string | null => sessionProblem(value);
export const validItem = (id: string, value: unknown): string | null => validEntry(id, value);

// ---------------------------------------------------------------- opening a session

export interface Opening {
  session: string; title: string; kind: Kind; starts?: number; ends?: number;
  /** From Schedule: who hosts the event, and who it invited (the waiting room, lobby.ts). Never written to the list. */
  host?: Person; invited?: Person[];
}

/** What the session list keeps of an opening: everything but the session's id and the people Schedule named. */
export function listedFields(o: Opening): Omit<Opening, "session" | "host" | "invited"> {
  return { title: o.title, kind: o.kind, ...(o.starts !== undefined && o.ends !== undefined ? { starts: o.starts, ends: o.ends } : {}) };
}

/**
 * What another app asked Creative to open (Schedule's "Join in Mini"), or null when the request cannot be read.
 * A title that is too long is cut, an unknown kind becomes a meeting, and times that do not make sense are dropped:
 * the session still opens.
 */
export function parseParams(params: unknown): Opening | null {
  if (!isRecord(params) || typeof params.session !== "string" || !SESSION_ID.test(params.session)) return null;
  const title = typeof params.title === "string" ? cut(params.title.trim(), LIMITS.title) : "";
  const out: Opening = { session: params.session, title: title || "Untitled session", kind: isKind(params.kind) ? params.kind : "meeting" };
  if (isTime(params.starts) && isTime(params.ends) && params.ends > params.starts) { out.starts = params.starts; out.ends = params.ends; }
  const invite = inviteOf(params);
  if (invite.host) out.host = invite.host;
  if (invite.invited?.length) out.invited = invite.invited;
  return out;
}

/** The id of a session started here rather than from the Schedule. `random` is a number in [0, 1). */
export function newSessionId(now: number, random: number): string {
  return `c${now.toString(36)}${Math.floor(random * 36 ** 4).toString(36).padStart(4, "0")}`;
}

/** Whether the list already says this about the session, so that opening it writes nothing. */
export function sameSession(a: SessionInfo | undefined, o: Opening): boolean {
  return !!a && a.title === o.title && a.kind === o.kind && a.starts === o.starts && a.ends === o.ends;
}

/**
 * The earliest listed session `matches` picks, by when it was made, then its id, so every device that lists the same sessions picks
 * the same one. Only well-formed listings count. Null when none matches.
 */
export function earliestListed(sessions: Iterable<{ id: string; value: unknown }>, matches: (e: { id: string; value: unknown }) => boolean): string | null {
  let best: { id: string; at: number } | null = null;
  for (const e of sessions) {
    if (!SESSION_ID.test(e.id) || sessionProblem(e.value) !== null || !matches(e)) continue;
    const at = (e.value as SessionInfo).at;
    if (!best || at < best.at || (at === best.at && e.id < best.id)) best = { id: e.id, at };
  }
  return best?.id ?? null;
}

export interface Listed extends Opening { by: Person; at: number; from?: RemixFrom }
export interface SessionList { now: Listed[]; next: Listed[]; earlier: Listed[] }

/**
 * The sessions of a workspace in the order they are worth reading: the ones whose time is now, the ones still to
 * come (soonest first), then everything else, most recent first. A session without a time counts from when it was made.
 */
export function listSessions(entries: Iterable<Entry<SessionInfo>>, now: number): SessionList {
  const out: SessionList = { now: [], next: [], earlier: [] };
  for (const e of entries) {
    if (!SESSION_ID.test(e.id) || sessionProblem(e.value) !== null) continue;
    const { title, kind, starts, ends, at } = e.value, from = remixedFrom(e.value);
    // The copy of a remix's credit line stays in the list: everyone who reads a row gets the person alone.
    const by: Person = "from" in e.value.by ? { id: e.value.by.id, name: e.value.by.name } : e.value.by;
    const row: Listed = { session: e.id, title, kind, by, at, ...(starts !== undefined && ends !== undefined ? { starts, ends } : {}), ...(from ? { from } : {}) };
    if (starts !== undefined && ends !== undefined && starts <= now && now < ends) out.now.push(row);
    else if (starts !== undefined && starts > now) out.next.push(row);
    else out.earlier.push(row);
  }
  const when = (r: Listed) => r.starts ?? r.at;
  out.now.sort((a, b) => when(a) - when(b) || a.session.localeCompare(b.session));
  out.next.sort((a, b) => when(a) - when(b) || a.session.localeCompare(b.session));
  out.earlier.sort((a, b) => when(b) - when(a) || a.session.localeCompare(b.session));
  return out;
}

/** The list of sessions offers a search field only when it is longer than this. */
export const SEARCH_FROM = 8;

/** Text folded for matching: lower case, accents and extra spaces gone, so "Cafe" finds "Café". */
export function fold(text: string): string {
  let f = folded.get(text);
  if (f === undefined) {
    f = text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase().replace(/\s+/g, " ").trim();
    // Each key typed in the search folds every title again: they are kept, up to a bound, so a long list stays quick.
    if (folded.size >= FOLDED_MAX) folded.clear();
    folded.set(text, f);
  }
  return f;
}
const FOLDED_MAX = 2000;
const folded = new Map<string, string>();

/**
 * The sessions whose title holds every word of the query, in any order, kept in their sections and in the order
 * `listSessions` gave them. An empty query keeps the list as it is.
 */
export function filterSessions(list: SessionList, query: string): SessionList {
  const words = fold(query).split(" ").filter(Boolean);
  if (words.length === 0) return list;
  const keep = (r: Listed) => { const t = fold(r.title); return words.every((w) => t.includes(w)); };
  return { now: list.now.filter(keep), next: list.next.filter(keep), earlier: list.earlier.filter(keep) };
}

/** How many rows a list of sessions holds across its sections. */
export const sessionCount = (list: SessionList): number => list.now.length + list.next.length + list.earlier.length;

// ---------------------------------------------------------------- the board

export const voteId = (card: string, person: string): string => `v:${card}:${person}`;

/** `place`: where people put the card by hand among its lane's cards (places.ts); absent, it goes by when it was written. */
export interface CardView { id: string; card: Card; votes: number; mine: boolean; voters: string[]; place?: number; /** How many of this person's votes are on the card, when more than one (Labs; coins.ts). */ mineN?: number }
export interface LaneView { lane: Lane; cards: CardView[] }
export interface Board { lanes: LaneView[]; cards: number; votes: number }

const boardCache = new WeakMap<object, Map<string, Board>>();
const votesByCardCache = new WeakMap<object, Map<string, string[]>>();

/** The card an entry goes with when that card is deleted: a vote's, a reaction's, an answer's, its task's, an ask to look at it, its details', its size, its days on the timeline, its planned event's, its drawings' and stickers', its place in a stack's and its stack's name's. */
const goesWith = (v: Item): string | undefined =>
  v.t === "vote" || v.t === "react" || v.t === "stack" || v.t === "stackname" || v.t === "answer" || v.t === "task" || v.t === "planned" || v.t === "ink" || v.t === "sticker" || v.t === "asklook" || v.t === "detail" || v.t === "size" || v.t === "when" ? v.card : undefined;

/** Whether an entry goes with this card when the card is deleted. */
export const hangsOn = (v: Item, card: string): boolean => goesWith(v) === card || (v.t === "link" && (v.from === card || v.to === card));

/** What goes with each card when it is deleted, by entry id. */
function indexVotesByCard(entries: readonly Entry<Item>[]): Map<string, string[]> {
  let idx = votesByCardCache.get(entries);
  if (idx) return idx;
  idx = new Map();
  for (const e of entries) {
    const card = goesWith(e.value);
    if (card !== undefined) {
      let list = idx.get(card);
      if (!list) {
        list = [];
        idx.set(card, list);
      }
      list.push(e.id);
    }
    // Idea maps (Labs): a link goes with either of its cards.
    else if (e.value.t === "link") {
      for (const card of [e.value.from, e.value.to]) {
        const list = idx.get(card);
        if (list) list.push(e.id);
        else idx.set(card, [e.id]);
      }
    }
  }
  votesByCardCache.set(entries, idx);
  return idx;
}

/** A card as its room holds it, for one a board shows in another lane than its own (see `shownIn`). */
const stored = new WeakMap<Card, Card>();
const standIns = new WeakMap<Card, Card>();
/** `card` as the lane it shows in has it. The same object each time, so a card that did not change is not drawn again. */
function shownIn(card: Card, lane: string): Card {
  const was = standIns.get(card);
  if (was?.lane === lane) return was;
  const now = { ...card, lane };
  standIns.set(card, now);
  stored.set(now, card);
  return now;
}
/** The value a room's patch goes by: what the room holds, not the lane the card shows in. */
export const storedCard = (card: Card): Card => stored.get(card) ?? card;

/**
 * A room's entries as the board of a session of this kind. Cards keep the order they were written in, or go by
 * votes when asked. A card whose lane this kind does not have (the kind was changed, or another version wrote it)
 * is shown in the first lane rather than lost, and one whose lane was taken off in the lane that took its cards
 * (laneItems.ts): its view then says that lane. A person counts once per card, with as many votes as they put on it,
 * and a vote for a card that is gone counts for nothing.
 */
export function boardOf(entries: Iterable<Entry<Item>>, kind: Kind, me: string, byVotes = false): Board {
  const isArr = Array.isArray(entries);
  const cacheKey = isArr ? `${kind}\0${me}\0${byVotes ? 1 : 0}` : "";
  if (isArr) {
    const hit = boardCache.get(entries)?.get(cacheKey);
    if (hit) return hit;
  }
  const cards = new Map<string, CardView>();
  const votes: Vote[] = [], listed: Entry<Item>[] = [];
  for (const e of entries) {
    if (!isArr && e.value.t === "lane") listed.push(e);
    if (itemProblem(e.value) !== null) continue;
    if (e.value.t === "card") cards.set(e.id, { id: e.id, card: e.value, votes: 0, mine: false, voters: [] });
    else if (e.value.t === "vote") votes.push(e.value);
  }
  const seen = new Set<string>();
  let counted = 0;
  if (votes.length > 1) votes.sort((a, b) => a.at - b.at);
  for (const v of votes) {
    const view = cards.get(v.card);
    if (!view) continue;
    const key = voteId(v.card, v.by.id);
    if (seen.has(key)) continue;
    seen.add(key);
    const weight = v.n ?? 1;
    view.votes += weight; counted += weight;
    view.voters.push(v.by.name);
    if (v.by.id === me) { view.mine = true; if (weight > 1) view.mineN = weight; }
  }
  const layout = layoutOf(isArr ? entries : listed, kind);
  const lanes = layout.lanes.map((lane): LaneView => ({ lane, cards: [] }));
  const laneById = new Map<string, LaneView>();
  for (const l of lanes) laneById.set(l.lane.id, l);
  const firstLane = lanes[0];
  for (const view of cards.values()) {
    const own = laneById.get(view.card.lane);
    if (own) { own.cards.push(view); continue; }
    const at = laneById.get(shownLane(layout, view.card.lane)) ?? firstLane;
    view.card = shownIn(view.card, at.lane.id);
    at.cards.push(view);
  }
  const written = (a: CardView, b: CardView) => a.card.at - b.card.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const cmp = byVotes ? (a: CardView, b: CardView) => b.votes - a.votes || written(a, b) : written;
  for (const l of lanes) if (l.cards.length > 1) l.cards.sort(cmp);
  const result: Board = { lanes, cards: cards.size, votes: counted };
  if (isArr) {
    let map = boardCache.get(entries);
    if (!map) {
      map = new Map();
      boardCache.set(entries, map);
    }
    map.set(cacheKey, result);
  }
  return result;
}

/** A session offers to find a card only when its board holds more cards than this. */
export const FIND_FROM = 12;
/** What someone is looking for on a board: words, and one label or any. */
export interface CardFind { words: string; label: Label | null; /** The id of the person who wrote it. */ by?: string | null; /** Only questions nobody has answered yet. */ open?: boolean }
export const NO_FIND: CardFind = { words: "", label: null };
/** Whether the board is narrowed to a label, to a person's cards or to open questions. */
export const filtering = (f: CardFind): boolean => f.label !== null || !!f.by || !!f.open;
export const finding = (f: CardFind): boolean => filtering(f) || f.words.trim() !== "";

/** Whether a card has the label asked for, is by the person asked for, and has every word, in any order, in its text, its writer's name or `more` (its details).
 *  `waits`: it asks something and nobody has answered. */
export function cardMatches(card: Pick<Card, "text" | "by" | "fromApp" | "label">, f: CardFind, waits = false, more = ""): boolean {
  if (f.open && !waits) return false;
  if (f.label !== null && card.label !== f.label) return false;
  if (f.by && card.by?.id !== f.by) return false;
  const words = fold(f.words).split(" ").filter(Boolean);
  if (words.length === 0) return true;
  const text = fold(`${card.text} ${writerOf(card)} ${more}`);
  return words.every((w) => text.includes(w));
}

/** The ids of the cards that match, or null while nothing is being looked for. */
export function findCards(board: Board, f: CardFind, waits: (card: string) => boolean = () => false, more: (card: string, value: Card) => string = () => ""): ReadonlySet<string> | null {
  if (!finding(f)) return null;
  const out = new Set<string>();
  for (const l of board.lanes) for (const c of l.cards) if (cardMatches(c.card, f, waits(c.id), more(c.id, c.card))) out.add(c.id);
  return out;
}

/** How many cards on the board carry each label. */
export function labelCounts(board: Board): Record<Label, number> {
  const out: Record<Label, number> = { idea: 0, question: 0, risk: 0, action: 0 };
  for (const l of board.lanes) for (const c of l.cards) if (isLabel(c.card.label)) out[c.card.label]++;
  return out;
}

export interface Writer { id: string; name: string; cards: number }
/** Who wrote cards on the board and how many, the most first. A card with no name on it, or an app's, is nobody's here. */
export function writersOnBoard(board: Board): Writer[] {
  const out = new Map<string, Writer>();
  for (const l of board.lanes) for (const { card: { by } } of l.cards) {
    if (!by) continue;
    const was = out.get(by.id);
    if (was) was.cards++; else out.set(by.id, { id: by.id, name: by.name, cards: 1 });
  }
  return [...out.values()].sort((a, b) => b.cards - a.cards || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** What a card's view shows, read when the view is made: a card value changed in place still reads as changed. */
const viewSigs = new WeakMap<CardView, string>();
const sigOf = (c: CardView): string =>
  [c.card.text, c.card.lane, storedCard(c.card).lane, c.card.at, c.card.by?.id ?? "", writerOf(c.card), c.card.fromApp?.at ?? "", c.card.label ?? "", c.card.about ? `${c.card.about.k}:${c.card.about.t}` : "", c.card.last?.at ?? "", c.card.source ? JSON.stringify(c.card.source) : "", c.card.record ? JSON.stringify(c.card.record) : "", c.card.taken?.session ?? "", c.votes, c.mine ? (c.mineN ?? 1) : 0, c.place ?? "", ...c.voters].join("\u0001");
const signed = (c: CardView): string => {
  let s = viewSigs.get(c);
  if (s === undefined) { s = sigOf(c); viewSigs.set(c, s); }
  return s;
};

/**
 * `next` with every card and lane that reads the same as in `prev` kept as the very object it was there, so a change
 * to one card (a vote, an edit, a new card) re-renders that card and its lane only, not the whole board. The board
 * itself is new whenever anything in it changed; `prev` is returned when nothing did.
 */
export function keepViews(prev: Board | null, next: Board): Board {
  // Each view is read as it comes, so a card value later changed in place is not taken for the one shown.
  for (const l of next.lanes) for (const c of l.cards) signed(c);
  if (!prev || prev === next) return next;
  const old = new Map<string, CardView>();
  for (const l of prev.lanes) for (const c of l.cards) old.set(c.id, c);
  let same = prev.lanes.length === next.lanes.length && prev.cards === next.cards && prev.votes === next.votes;
  const lanes = next.lanes.map((l, i): LaneView => {
    const was = prev.lanes[i];
    let laneSame = was !== undefined && was.lane === l.lane && was.cards.length === l.cards.length;
    const cards = l.cards.map((c, j) => {
      const o = old.get(c.id);
      const kept = o !== undefined && signed(o) === signed(c) ? o : c;
      if (laneSame && was.cards[j] !== kept) laneSame = false;
      return kept;
    });
    if (laneSame) return was;
    same = false;
    return { lane: l.lane, cards };
  });
  return same ? prev : { lanes, cards: next.cards, votes: next.votes };
}

/** A lane needs this many cards before one of them is marked as its top card. */
export const TOP_MIN_CARDS = 3;

/**
 * The card a lane's votes clearly lead with: only once the lane has a few cards, and only when one card has more votes
 * than every other. A tie, or a lane with no votes, has no top card.
 */
export function topOf(cards: readonly CardView[]): string | null {
  if (cards.length < TOP_MIN_CARDS) return null;
  let best: CardView | null = null;
  let second = 0;
  for (const c of cards) {
    if (best === null || c.votes > best.votes) { second = best?.votes ?? 0; best = c; } else if (c.votes > second) second = c.votes;
  }
  return best !== null && best.votes > 0 && best.votes > second ? best.id : null;
}

/** A card's place by votes in its lane, said on the first three. */
export type Rank = 1 | 2 | 3;
export const RANK_WORDS: Record<Rank, string> = { 1: "Most votes in this lane", 2: "Second most votes in this lane", 3: "Third most votes in this lane" };
/**
 * The first three of a lane that goes by votes, in a lane big enough for a top card (see topOf). Cards with as many votes as
 * another have no place of their own, and what comes after them keeps its true place: 3, 3 and 2 votes give only a third.
 */
export function ranksOf(cards: readonly CardView[]): ReadonlyMap<string, Rank> {
  const out = new Map<string, Rank>();
  if (cards.length < TOP_MIN_CARDS) return out;
  const by = cards.filter((c) => c.votes > 0).sort((a, b) => b.votes - a.votes);
  by.slice(0, 3).forEach((c, i) => {
    if (c.votes !== by[i - 1]?.votes && c.votes !== by[i + 1]?.votes) out.set(c.id, (i + 1) as Rank);
  });
  return out;
}

/** The cards whose lane is not the one they had before: what moved between two looks at a board. */
export function movedCards(before: ReadonlyMap<string, string>, board: Board): string[] {
  const out: string[] = [];
  for (const l of board.lanes) for (const c of l.cards) {
    const was = before.get(c.id);
    if (was !== undefined && was !== l.lane.id) out.push(c.id);
  }
  return out;
}

/** Each card's lane on a board, to compare with the next one (see movedCards). */
export function lanesOf(board: Board): Map<string, string> {
  const out = new Map<string, string>();
  for (const l of board.lanes) for (const c of l.cards) out.set(c.id, l.lane.id);
  return out;
}

/** A board at a glance in plain words: "12 cards · 5 votes". Nothing for an empty board. */
export function tallyOf(board: Pick<Board, "cards" | "votes">): string {
  if (board.cards === 0) return "";
  const cards = board.cards === 1 ? "1 card" : `${board.cards} cards`;
  if (board.votes === 0) return cards;
  return `${cards} · ${board.votes === 1 ? "1 vote" : `${board.votes} votes`}`;
}

// ---------------------------------------------------------------- voting rules

/** A session's voting rules, read from its room: free voting with counts shown when none were set or they cannot be read. */
export function rulesOf(entries: Iterable<Entry<Item>>): VoteRules {
  for (const e of entries) {
    if (e.id !== RULES_ID || e.value.t !== "rules" || itemProblem(e.value) !== null) continue;
    return { votes: e.value.votes, hidden: e.value.hidden };
  }
  return FREE_VOTES;
}

/** How many of a person's votes are on the board's cards now: a vote for a deleted card is free again. */
export function votesUsed(board: Board): number {
  let n = 0;
  for (const l of board.lanes) for (const c of l.cards) if (c.mine) n += c.mineN ?? 1;
  return n;
}

/** How many votes this person has left, or null when the session has no limit. Never below 0: a limit lowered after
 *  votes were given leaves them where they are, and the person takes some back to vote again. */
export function votesLeft(board: Board, rules: VoteRules): number | null {
  return rules.votes > 0 ? Math.max(0, rules.votes - votesUsed(board)) : null;
}

/** How many votes each person has on the cards that are there now, by their id. */
export function votesGiven(entries: Iterable<Entry<Item>>): Map<string, number> {
  const cards = new Set<string>(), votes: Vote[] = [], seen = new Set<string>(), given = new Map<string, number>();
  for (const e of entries) {
    if (itemProblem(e.value) !== null) continue;
    if (e.value.t === "card") cards.add(e.id); else if (e.value.t === "vote") votes.push(e.value);
  }
  for (const v of votes.sort((a, b) => a.at - b.at)) {
    const key = voteId(v.card, v.by.id);
    if (!cards.has(v.card) || seen.has(key)) continue;
    seen.add(key);
    given.set(v.by.id, (given.get(v.by.id) ?? 0) + (v.n ?? 1));
  }
  return given;
}

/**
 * What an Undo may put back of what a step took away: everything but a vote its person has given to another card since, which would
 * leave them with more votes than the limit. `before` is what each had given when the step was made: someone who was over the
 * limit already, as after it was lowered, gets back what they had.
 */
export function votesThatFit<E extends { id: string; value: Item }>(back: readonly E[], entries: Iterable<Entry<Item>>, before: ReadonlyMap<string, number>, limit: number): E[] {
  if (limit === 0) return [...back];
  const given = votesGiven(entries);
  return back.filter(({ value: v }) => {
    if (v.t !== "vote") return true;
    const now = (given.get(v.by.id) ?? 0) + (v.n ?? 1);
    if (now > Math.max(limit, before.get(v.by.id) ?? 0)) return false;
    given.set(v.by.id, now);
    return true;
  });
}

/** "2 votes left", "1 vote left", "No votes left", in plain words for the line near the cards. */
export const votesLeftText = (n: number): string => n === 0 ? "No votes left" : n === 1 ? "1 vote left" : `${n} votes left`;

/** The line said when someone with no votes left presses a vote: why, and what they can do, never blaming. */
export const spentText = (budget: number, used = budget): string => used > budget
  ? `The limit is ${budget === 1 ? "1 vote" : `${budget} votes`} each and you have given ${used}. Take ${used - budget + 1} back to vote for another card.`
  : `You have used all ${budget === 1 ? "your vote" : `${budget} of your votes`}. Take one back to vote for another card.`;

/** The line near the cards for someone who has given more votes than the limit, as after it was lowered or votes given offline came in. */
export const overLimitText = (over: number): string => `${over === 1 ? "1 vote" : `${over} votes`} over the limit`;

/** The words of a vote limit, for the session's menu: "No vote limit", "3 votes each". */
export const budgetText = (n: number): string => n === 0 ? "No vote limit" : n === 1 ? "1 vote each" : `${n} votes each`;

/**
 * A board as it reads while the votes are hidden: each card keeps only whether this person voted for it, so nobody's
 * count, voters, top card or vote order shows until whoever runs the session shows them. Lanes and cards keep the
 * order they were written in.
 */
export function veil(board: Board): Board {
  const lanes = board.lanes.map((l): LaneView => ({
    lane: l.lane,
    cards: l.cards.map((c) => ({ id: c.id, card: c.card, votes: 0, mine: c.mine, voters: [], ...(c.place !== undefined ? { place: c.place } : {}), ...(c.mineN !== undefined ? { mineN: c.mineN } : {}) })),
  }));
  return { lanes, cards: board.cards, votes: 0 };
}

/** The label after this one, for the card key that steps through them; after the last, no label. */
export function nextLabel(label: Label | null | undefined): Label | null {
  const i = isLabel(label) ? LABELS.indexOf(label) : -1;
  return LABELS[i + 1] ?? null;
}

/** The lane a card is shown in, of the session's own `lanes`; without them, of the ones its kind starts with. */
export function laneOf(card: Pick<Card, "lane">, kind: Kind, lanes: readonly Lane[] = LANES[kind]): Lane {
  return lanes.find((l) => l.id === card.lane) ?? lanes[0] ?? LANES[kind][0];
}

/** The writes that take a card away together with every vote for it. */
export function removalOf(entries: Iterable<Entry<Item>>, card: string): { op: "del"; id: string }[] {
  const ops: { op: "del"; id: string }[] = [{ op: "del", id: card }];
  if (Array.isArray(entries)) {
    const votes = indexVotesByCard(entries).get(card);
    // Its votes, its notes, checklist and cover, its answers, the asks to look at it, the link to its task, its planned event, its reactions, its place in a stack, its links and its stickers (Labs) go with it, and come back with its Undo.
    if (votes) for (const id of votes) ops.push({ op: "del", id });
    return ops;
  }
  for (const e of entries) if (goesWith(e.value) === card) ops.push({ op: "del", id: e.id });
  for (const e of entries) if (e.value.t === "link" && (e.value.from === card || e.value.to === card)) ops.push({ op: "del", id: e.id });
  return ops;
}

/** A card's text as one short line, for a label or the name of what someone is looking at. */
export function oneLine(text: string, max = 60): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/** How many cards the recap names as the ones with the most votes. */
export const RECAP_TOP = 3;

/** `lane`: the lane to say beside it, empty where a heading says it. `answers`: what people answered on it, a line each (answers.ts). */
export interface RecapCard { id: string; text: string; lane: string; votes: number; label?: Label; origin?: string; answers?: string[]; /** Its notes and checklist, a line each (cardDetails.ts). */ details?: string[] }
/** What people answered on a card, a line each ("Ben: Yes, both sizes"): answers.ts `answerLines`. */
export type AnswersFor = (card: string) => readonly string[];
export const NO_ANSWERS: AnswersFor = () => [];
/** What the Board said of a card's task (taskOutcome.ts). A card with one is something to do, so an outline gives it a box. */
export interface TaskMark { done: boolean; holder?: string; /** The Board's column. */ column: string }
export type TasksFor = (card: string) => TaskMark | undefined;
export const NO_TASKS: TasksFor = () => undefined;
/** How many cards each lane of the recap names before it says how many more there are. */
export const RECAP_LANE_CARDS = 5;
export interface Recap {
  /** The cards with the most votes, most first (a tie goes to the card written first); only cards with a vote. */
  top: RecapCard[];
  cards: number;
  votes: number;
}

/** What a session came to, at a glance: the cards with the most votes, and the total. The recap itself is in recapOrder.ts. */
const byVotesThenPlace = (a: CardView, b: CardView) => b.votes - a.votes || byPlace(a, b);

export function recapOf(board: Board, max = RECAP_TOP): Recap {
  const all = board.lanes.flatMap(({ lane, cards }) => cards.filter((c) => c.votes > 0).map((c) => ({ c, lane: lane.title })));
  all.sort((a, b) => b.c.votes - a.c.votes || a.c.card.at - b.c.card.at || (a.c.id < b.c.id ? -1 : a.c.id > b.c.id ? 1 : 0));
  const top = all.slice(0, Math.max(0, max)).map(({ c, lane }): RecapCard => {
    const origin = cardOrigin(c.card);
    return { id: c.id, text: oneLine(c.card.text), lane, votes: c.votes, ...(isLabel(c.card.label) ? { label: c.card.label } : {}), ...(origin ? { origin } : {}) };
  });
  return { top, cards: board.cards, votes: board.votes };
}

/** A lane's share of the recap in plain words: "2 cards", "1 card", "No cards". */
export const cardCount = (n: number): string => n === 0 ? "No cards" : n === 1 ? "1 card" : `${n} cards`;
export const voteCount = (n: number): string => n === 1 ? "1 vote" : `${n} votes`;

/**
 * Who voted for a card, in a short line for the card menu and for screen readers: every name when there are five or
 * fewer ("Voted by Asha, Ben and Cy"), else the first two and a count ("Voted by Asha, Ben and 4 others"). Empty when
 * nobody voted, so nothing extra shows.
 */
export function votedBy(voters: readonly string[]): string {
  const n = voters.length;
  if (n === 0) return "";
  if (n === 1) return `Voted by ${voters[0]}`;
  if (n <= 5) return `Voted by ${voters.slice(0, -1).join(", ")} and ${voters[n - 1]}`;
  return `Voted by ${voters[0]}, ${voters[1]} and ${n - 2} others`;
}

/** The day a recap is for, in the person's own words for dates: "16 December 2026" or "December 16, 2026". */
export function recapDay(at: number, locale?: string): string {
  try { return new Date(at).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" }); } catch { return new Date(at).toDateString(); }
}

/** A card that says what someone will do: any card in a meeting's Actions, or one labelled Action in a lane that is not done with. */
export const isTask = (lane: Lane, card: Card): boolean => lane.id === "actions" || (card.label === "action" && lane.id !== "done");

export const mostVotesFirst = (cards: readonly CardView[]): CardView[] => [...cards].sort(byVotesThenPlace);
/** One card of an outline: its label, its words on one line, and its votes when it has any. `task`: with an empty box, which
 *  says what the Action label would. `mark`: its task on the Board, which gives it a box in any lane. */
export function cardLine(c: CardView, task = false, mark?: TaskMark): string {
  const box = task || !!mark, label = isLabel(c.card.label) && !(box && c.card.label === "action") ? `${LABEL_TEXT[c.card.label]}: ` : "";
  return `- ${box ? taskBox(mark) : ""}${label}${c.card.text.replace(/\s+/g, " ").trim()}${sourceMarkdown(c.card)}${c.votes > 0 ? ` (${voteCount(c.votes)})` : ""}${heldBy(mark)}`;
}
/** The box of an action, ticked once its task is done, and who has the task until then: " (Ben, Doing)". */
export const taskBox = (mark?: TaskMark): string => (mark?.done ? "[x] " : "[ ] ");
export const heldBy = (mark?: TaskMark): string => (mark?.holder && !mark.done ? ` (${[mark.holder, mark.column].filter(Boolean).map((x) => oneLine(x)).join(", ")})` : "");

/**
 * How long a running session has left, in plain words for its row on the list: "12 min left", "1 hr 5 min left".
 * The list ticks once a minute, so a part minute counts as a whole one; nothing when the session is over.
 */
export function timeLeft(ends: number, now: number): string {
  const ms = ends - now;
  if (!(ms > 0)) return "";
  const mins = Math.ceil(ms / 60_000);
  if (mins < 60) return `${mins} min left`;
  const h = Math.floor(mins / 60), m = mins % 60;
  return m === 0 ? `${h} hr left` : `${h} hr ${m} min left`;
}

/** Under this much time left, a running session says "Almost out of time" in words and takes the warning tone. */
export const ALMOST_OUT_MS = 2 * 60_000;

/**
 * The scheduled time left in a running session, for the slim line under its live bar: the words to show, how much of
 * the planned time is left (0 to 1, for the line's width) and its tone. Words come first; the line only echoes them.
 */
export interface EndsView { text: string; share: number; tone: "ok" | "low" | "up" }
export function endsView(starts: number, ends: number, now: number): EndsView {
  const ms = ends - now;
  if (!(ms > 0)) return { text: "Time is up", share: 0, tone: "up" };
  const share = Math.min(1, Math.max(0, ms / (ends - starts)));
  if (ms < ALMOST_OUT_MS) return { text: `Almost out of time · ${timeLeft(ends, now)}`, share, tone: "low" };
  return { text: timeLeft(ends, now), share, tone: "ok" };
}

/** The last stretch of the host's timer, which the live bar then marks; a timer no longer than this has none. */
export const TIMER_LAST_MS = 60_000;
export const TIMER_LAST_SAID = "1 minute left";
/** Whether a timer is in its last minute, and how long until that changes (null: not any more). */
export function timerLast(timer: { startedAt: number; endsAt: number } | null, now: number): { last: boolean; next: number | null } {
  if (!timer || timer.endsAt - timer.startedAt <= TIMER_LAST_MS || now >= timer.endsAt) return { last: false, next: null };
  const left = timer.endsAt - now;
  return left <= TIMER_LAST_MS ? { last: true, next: left } : { last: false, next: left - TIMER_LAST_MS };
}

/** How long until the words of endsView change: the next whole minute before the end, so the line ticks on time. */
export function nextEndsTick(ends: number, now: number): number | null {
  const ms = ends - now;
  if (!(ms > 0)) return null;
  return ms % 60_000 || 60_000;
}

/**
 * The cards on a board that were not there before and that someone else wrote: what just arrived from the room. `mine`:
 * the anonymous cards this person wrote (Names off, Labs), which name nobody but are still not news to them.
 */
export function newCards(before: ReadonlySet<string>, board: Board, me: string, mine?: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const l of board.lanes) for (const c of l.cards) if (!before.has(c.id) && c.card.by?.id !== me && !(c.card.anon && mine?.has(c.id))) out.push(c.id);
  return out;
}

/** Each card id on a board, to compare with the next one (see newCards). */
export function cardIdsOf(board: Board): Set<string> {
  const out = new Set<string>();
  for (const l of board.lanes) for (const c of l.cards) out.add(c.id);
  return out;
}

// ---------------------------------------------------------------- card reactions (Labs)

/** One reaction on one card: how many, whether one is this person's, and who (oldest first). */
export interface ReactionView { kind: ReactionKind; count: number; mine: boolean; people: Person[] }
const NO_REACTIONS: readonly ReactionView[] = [];

/**
 * Each card's reactions, in the order of REACTIONS, from the room's entries. The same person's same reaction counts
 * once, however many entries say it. A card whose reactions did not change keeps the same list, so its view can skip
 * a render.
 */
export function reactionsOf(entries: Iterable<Entry<Item>>, me: string, last?: ReadonlyMap<string, readonly ReactionView[]>): Map<string, readonly ReactionView[]> {
  const by = new Map<string, Map<ReactionKind, { at: number; id: string; name: string }[]>>();
  for (const e of entries) {
    const v = e.value;
    if (v.t !== "react") continue;
    let kinds = by.get(v.card);
    if (!kinds) { kinds = new Map(); by.set(v.card, kinds); }
    let list = kinds.get(v.kind);
    if (!list) { list = []; kinds.set(v.kind, list); }
    if (!list.some((p) => p.id === v.by.id)) list.push({ at: v.at, id: v.by.id, name: v.by.name });
  }
  const out = new Map<string, readonly ReactionView[]>();
  for (const [card, kinds] of by) {
    const views: ReactionView[] = [];
    for (const kind of REACTIONS) {
      const list = kinds.get(kind);
      if (!list || list.length === 0) continue;
      list.sort((a, b) => a.at - b.at);
      views.push({ kind, count: list.length, mine: list.some((p) => p.id === me), people: list.map((p) => ({ id: p.id, name: p.name })) });
    }
    const was = last?.get(card);
    out.set(card, was && sameReactions(was, views) ? was : views.length ? views : NO_REACTIONS);
  }
  return out;
}
function sameReactions(a: readonly ReactionView[], b: readonly ReactionView[]): boolean {
  return a.length === b.length && a.every((x, i) => { const y = b[i]; return y !== undefined && x.kind === y.kind && x.count === y.count && x.mine === y.mine && x.people.map((p) => p.id).join("\n") === y.people.map((p) => p.id).join("\n"); });
}

/** What a reaction pill says to a screen reader: "Agree: 3, from Asha, Ben and you. Press to take yours back." */
export function reactionLabel(r: ReactionView, me: string, veiled = false): string {
  if (veiled) return `${REACTION_NAME[r.kind]}: you reacted. Other reactions are hidden until the votes are shown. Press to take yours back.`;
  const who = r.people.filter((p) => p.id !== me).map((p) => p.name);
  if (r.mine) who.push("you");
  const list = who.length <= 3 ? joinNames(who) : `${who.slice(0, 2).join(", ")} and ${who.length - 2} others`;
  return `${REACTION_NAME[r.kind]}: ${r.count}, from ${list}. ${r.mine ? "Press to take yours back." : "Press to add yours."}`;
}
function joinNames(n: readonly string[]): string {
  return n.length <= 1 ? (n[0] ?? "") : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}
