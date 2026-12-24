// One session: its board of cards, with the live-session bar and the people list of the kit on top.
//
// With Doorway on (Labs), people arriving and leaving move in both the stack and the people list (kit doorway.tsx).
// With Light up on (Labs), cards glow with their votes and carry their voters' faces on the edge (lightUp.ts).
//
// The board is always usable. Starting the session adds what a room of people needs while they are together: a host,
// a countdown, raised hands, reactions, and one card put on screen for everyone. All of that is the SDK's live layer.
import type { JSX } from "preact";
import { memo } from "preact/compat";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CollabConflictError, CollabError, liveSession, mini, MiniApiError, type LiveSession } from "@mini/sdk";
import {
  ariaKeyShortcuts, AutoChunkSentinel, Banner, Button, CollabStatusPill, Dialog, DoorwayStack, doorwayLab, ErrorNote, Icon, IconButton, LIVE_REACTION_MARKS, LiveBar, LivePeople, liveRefusalText, MenuItem, MenuSep, modPressed, motionLevel, frameHidden, Popover, Spinner,
  Trail, TRAIL_APP_ICON, TRAIL_APP_NAME, TRAIL_HERE_WHERE, useAutoChunk, useCollabRoom, useDoorway, useLiveSession, withTrail, type CollabPeerLike, type TrailStop,
} from "@mini/kit";
import {
  appCardSource, boardOf, cardOrigin, LAST_ID, budgetText, cardIdsOf, cardMatches, endsView, FIND_FROM, findCards, finding, isKind, isLabel, keepViews, KIND_ICON, KIND_LABEL, labelCounts, LABEL_ICON, LABEL_TEXT, LABELS, laneOf, LANE_ICON, LANES, lanesOf, laneText, LIMITS, movedCards, newCards, nextEndsTick, nextLabel, NO_FIND, TIMER_LAST_SAID, timerLast, oneLine, recapDay, recapOf, recapText, RECAP_LANE_CARDS, RECAP_TOP, removalOf, roomOf, RULES_ID, rulesOf,
  spentText, STARTERS, tallyOf, topOf, validItem, veil, VOTE_BUDGETS, voteId, votesLeft, votesLeftText, votesUsed, writerOf,
  cardCount, voteCount, votedBy, reactId, stackId, stackNameId, STACK_NAME_MAX, reactionLabel, reactionsOf, REACTION_NAME, REACTIONS, type ReactionKind, type ReactionView, type Board, type Card, type CardAbout, type CardFind, type CardView, type Item, type Kind, type Label, type Lane, type LaneView, type Opening, type Recap, type RecapCard, type SessionInfo, type VoteRules,
} from "./model";
import { COPY_KEYS, DELETE_KEYS, keyLabel, KEYS, laneOfKey, PICK_ALL_KEYS, SESSION_SHORTCUTS } from "./shortcuts";
import { AWARD_TITLE, awardsOf, awardsText, peopleCount, reactionsLab, reactWho, REACT_WIDTH, REACT_LABEL, type Award } from "./reactions";
import { KeyboardSheet, SHORTCUTS_TITLE, useHelpKey } from "./KeyboardSheet";
import { recapFileName, saveText } from "./saveFile";
import { copyText, explain, ME, sessionPeople, SessionScope, useRoom, type Room } from "./rooms";
import { LivePhone } from "./livePhone";
import { ReactionFloat } from "./liveSignals";
import { PlayAir, PlayTray, sendWave, usePlayLab } from "./PlayLayer";
import { openSay, PlayMoments, PlaySayBox, PlaySays } from "./PlayMore";
import { OccasionLights, useOccasion, useOccasionsLab } from "./OccasionLights";
import { deviceZone, localDay, occasionMomentsOf } from "./occasions";
import type { Moment } from "./play";
import { onSoundChange, setSoundOn, soundOn } from "./playSound";
import { PeopleHere } from "./PeopleHere";
import { Reconnecting } from "./Reconnecting";
import { CardField, PASTE_CARDS, pastedCards, pasteGroup, pasteOffer } from "./CardField";
import { SessionTitle, useSaveState } from "./SessionTitle";
import { LaneSwitch, laneStep, useNarrow, useSwipe, useTouchOnly } from "./LaneSwitch";
import { LastTimeLine, useLastTime } from "./LastTimeLine";
import { addedText, broughtCards, broughtText, lastMarkOf, markTaken, type BroughtCard } from "./lastTime";
import { broughtOps } from "./lastTimeTasks";
import { HoldMoveSaid, useHoldMove, useHoldMoveLab } from "./HoldCarry";
import { useLaneLife, useLaneLifeLab } from "./LaneLifeWatch";
import { ThumbDock, useThumbReachLab } from "./ThumbDock";
import { copiesOf, copyTargets, inSession, type CopyTarget } from "./copyCards";
import { useHoldPick } from "./holdPick";
import { NEXT_FAILED, OPEN_NEXT, START_NEXT } from "./nextSession";
import { NoticeSlot, RENAMED, RENAME_PASSED, RENAME_UNDO_FAILED, UndoNotice, useUndo } from "./undo";
import { arranged, byPlace, gapAt, NO_PLACES, placeAt, placesAt, placeKey, placesOf, type Places } from "./places";
import { cardsText, NO_PICKS, pickedCards, pickedSaid, pickedStay, pickedText, pickLane, pickNext, pickRange, togglePick, tooFewVotes, type Picks } from "./picked";
import { PickedBar } from "./PickedBar";
import { unsentKey, type CardDraft } from "./unfinished";
import { onDevice } from "./kept";
import { keepOrder, keptOrder, type Order } from "./cardOrder";
export { orderKey } from "./cardOrder";
import { appCardTimes, onSessionTold, refreshedAppCards } from "./sessionInStep";
import { sessionDid } from "./sharedSession";
import { focusLost, useKeepFocus } from "./keepFocus";
import { useFlipSettled } from "./flipSettled";
import { RecapSent } from "./RecapSent";
import { appOfHandler, keepCame, readCame, type Came } from "./cameOf";
import { ADD_TO_TASK, TASK_ICON, toTask } from "./addToTask";
import { APP_ID, APP_NAME, cardPrefill, handoffId, sendTo, sessionPrefill, toBuilder, toCanvas, type AppKey, type Back, type SendApp, type SendHost } from "./handoff";
import { recapNote, toNotes } from "./recapNote";
import { useCardLeave } from "./cardLeave";
import { laneWithStacks, moreLikeThis, namedText, NO_STACKS, spreadText, stackChoices, stackedText, stackFacts, stackNamesOf, stacksLab, stacksOf, themesOf, themesText, unnamedText, unstackedText, type Stacks, type Theme } from "./stacks";
import { markWhen, onNow, rememberCards } from "./marks";
import { SessionMark, useMarksLab } from "./SessionMark";
import { InviteButton, InviteSheet, useInviteLab } from "./InviteSheet";
import { downOf, finished, minutesText, newRound, overText, pilesOf, ROUND_ID, ROUND_MINUTES, roundCount, roundOf, withoutDown, type Down, type Pile, type Round } from "./round";
import { FacePile, RoundBar, useRoundLab, useRoundLive } from "./RoundBar";
import { SessionHelper, useHelperLab } from "./SessionHelper";
import { helperInvite, helperOf, HELPER_ID } from "./helper";
import { BuildTogether, TogetherMenuRow, useTogetherLab } from "./BuildTogether";

import { DIM_LABEL, DIM_OFF_SAID, DIM_ON_SAID, heatOf, huesByName, lightUpLab, mostVotes, stickersOf } from "./lightUp";
import { CatchMeUp } from "./CatchMeUpPanel";
import { CATCH_UP_LABEL, catchUpLab, catchUpOf, catchUpText, facesOf, lastSeen, markSeen, markText, stepLabel, type CatchUp } from "./catchUp";
import { BUILDING, FAN_OUT_INTENT, fanOutLab, fanOutLabel, handOffOf, sentText, toBuildOf } from "./fanOut";
import { SessionPour, usePourSwitch } from "./SessionPour";
import { keepOpenRoom, trailLab, useStopsHere } from "./trail";
import { togetherLab } from "./together";
import { cardIdOf } from "./cardsLink";
import { calmPresence, keepOffBoard, rawRoom, sameMapOr } from "./calmPresence";
import { PLAY_KEY, SAY_KEY } from "./play";
import { ChangedMark } from "./ChangedMark";
import { ScreenPeek } from "./ScreenPeek";
import { useSessionWhere } from "./SessionWhereChip";
import { OnTasksChip, useOnTasks, type OnBoard } from "./OnTasks";
import { answerLines } from "./answers";
import { AnswersProvider, CardAnswers, CardTop, LaneOpen, startAnswer, useAnswers } from "./CardAnswers";
import { CardTaskChip, CardTasksProvider, useCardTasks, type CardTasks, type CardTaskStep } from "./CardTask";
import { doneOnBoard, doneOnBoardText, moveDoneLabel } from "./doneOnBoard";
import { CARD_GONE, takeLanding } from "./landing";
import { useLanding, useLooked } from "./WaitingLine";
import { AboutChip, AboutDraftChip, AboutLab } from "./AboutChip";
import { LanePicture } from "./EmptyPicture";
import { FindCards } from "./FindCards";
import { aboutFieldLabel, aboutLane, type AboutAsk } from "./aboutPart";
import { seededNotice, type SeedCard } from "./talkOver";
import { openSource as openSentWay, sourceLabel, type SentSource } from "./sentIn";
import { cardShare, followUpShare, pickedTaskCards, recapShare, taskCards, tasksShare, weekOn, type NextCard, type Share } from "./nextJobs";
import { WhatNext, type NextJobs } from "./WhatNext";
import { useMakeTasks } from "./MakeTasks";
import { marksOf, outcomeLine, outcomesOf, type Outcomes, type TaskOutcome } from "./taskOutcome";
import { unseenSeeds } from "./talkAgain";
import { SessionPins } from "./PinBoard";
import { DoorKnocks, DoorScreen, useDoor } from "./KnockDoor";
import { playHop, takeHop } from "./hop";
import { useFirstField } from "./firstField";
import { isGuest } from "./door";

/** No moments: what Occasions adds while its lab is off. */
const NO_OCCASION_MOMENTS: readonly Moment[] = [];

// Waves and notes being typed change many times a minute in a crowd; only the play layer shows them (calmPresence.ts).
keepOffBoard(PLAY_KEY, SAY_KEY);

/** The line in the notice slot when starting the live session did not go through. */
export const START_FAILED = "Could not start the session. Try again.";
const VOTE_FAILED = "Your vote was not counted";
const UNVOTE_FAILED = "Your vote could not be taken back";
const VOTES_FAILED = "Your votes were not counted";
const UNVOTES_FAILED = "Your votes could not be taken back";
const REACT_FAILED = "Your reaction did not go through";
const STACK_FAILED = "The stack did not change";
const NO_THEMES: readonly Theme[] = [];
const DELETE_FAILED = "The card was not deleted";
const COPY_CARD_FAILED = "The card could not be copied";
/** Undo of a move, when someone has moved or deleted the card meanwhile: their change stays. */
export const MOVE_PASSED = "Someone changed this card after you moved it, so it stays where it is.";
/** Undo of a pasted list, when cards of it have been changed or answered since: those stay. */
export const listKept = (kept: number): string =>
  kept === 1 ? "1 card was changed or voted on since you added it, so it stays." : `${kept} cards were changed or voted on since you added them, so they stay.`;
const UNDO_FAILED = "The card was not moved back";
const MOVE_FAILED = "The card was not moved";
const LAST_FAILED = "The actions were not brought in";
/** Undo of a card put in another place of its lane, when someone has moved it since: their place stays. */
export const PLACE_PASSED = "Someone moved this card after you did, so it stays where it is.";
/** Alt with an arrow key while the cards go by votes, an order nobody sets by hand. */
export const BY_VOTES_SAID = "The cards go by their votes now. Choose Oldest first in More to put them in your own order.";
const LIST_UNDO_FAILED = "The cards were not taken off the board";
const EDIT_FAILED = "The card was not changed";
const EDIT_UNDO_FAILED = "The card was not put back as it was";
/** Undo of an edit, when someone has changed the words or deleted the card meanwhile: their change stays. */
export const EDIT_PASSED = "Someone changed this card after your edit, so it stays as it is.";
const PUT_BACK_FAILED = "The cards could not be put back";
const LABEL_FAILED = "The label was not changed";
const LABEL_UNDO_FAILED = "The label was not put back";
/** Undo of a label, when someone has changed the card's label or deleted the card meanwhile: their change stays. */
export const LABEL_PASSED = "Someone changed this card after you labelled it, so it stays as it is.";
const RULES_FAILED = "The voting rules were not changed";
const ROUND_FAILED = "The writing round was not changed";
/** Writing round (Labs): no card turning over. */
const NO_TURN: ReadonlyMap<string, number> = new Map();
/** The line near the cards while the votes are hidden; whoever runs the session also gets Show votes beside it. */
export const VOTES_HIDDEN = "Votes are hidden until they are shown.";
/** What the session menu and the line near the cards call showing hidden votes, and how long the counts take to come in. */
export const SHOW_VOTES = "Show votes";
export const HIDE_VOTES = "Hide votes until I show them";
export const REVEAL_MS = 900;
/** The line over the draft of a card that someone deleted while it was being edited here. */
export const EDIT_GONE = "This card was deleted while you were editing it. Copy your draft if you still need it.";
/** Said in a card's edit on a phone when someone else moved the card to a lane not shown; the lane's name follows. */
export const EDIT_MOVED = "This card moved to";
/** The lines over the words of a card edit made offline that did not survive reconnecting: someone else's change, or a delete, came first. */
export const EDIT_OVERTAKEN = "Someone changed this card while you were offline, so your edit was not saved. Copy your words if you still need them.";
export const EDIT_GONE_OFFLINE = "This card was deleted while you were offline, so your edit was not saved. Copy your words if you still need them.";
const ORDERS: { value: Order; label: string }[] = [{ value: "written", label: "Oldest first" }, { value: "votes", label: "Most votes first" }];

/** Where a ⋯ menu opens: under its button, right edges lined up. */
const MENU_WIDTH = 220;
type MenuAt = { x: number; y: number };
const menuAt = (e: MouseEvent): MenuAt => {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return { x: r.right - MENU_WIDTH, y: r.bottom + 4 };
};

/** Card reactions: the row of reactions opens under the React button, its right edge lined up. */
const reactMenuAt = (e: MouseEvent): MenuAt => {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return { x: r.right - REACT_WIDTH, y: r.bottom + 4 };
};
/** The reactions sit in one row, so Left and Right move along it too (the menu itself answers Up, Down, Home and End). */
const rowKeys = (e: KeyboardEvent) => {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  const here = e.currentTarget as HTMLElement;
  const row = [...(here.parentElement?.querySelectorAll<HTMLElement>("button") ?? [])];
  const i = row.indexOf(here);
  if (i < 0) return;
  e.preventDefault();
  const rtl = getComputedStyle(here).direction === "rtl";
  const step = (e.key === "ArrowRight") !== rtl ? 1 : -1;
  row[(i + step + row.length) % row.length]?.focus();
};

/** For a failed change to a card, the change (`what`) and the card (`of`): doing it again to that card puts the line away. */
interface Notice { text: string; tone: "ok" | "error"; what?: string; of?: string }

/** How long a card that moved to another lane stays marked, so the eye can find where it went. */
export const LANDED_MS = 1600;
/** How long the card taken off screen takes to leave; the CSS exit is a little shorter. */
export const STAGE_EXIT_MS = 200;
/** How long the old card's text stays on the stage while the new one fades in over it (CSS: --dur-enter). */
export const STAGE_SWAP_MS = 200;
/** The quiet line read out to people who are not the host when the host puts another card on screen. */
export const ON_SCREEN_SAID = "The host put a card on screen.";
/** The lines read out to everyone when the live session starts and when it ends. */
export const SESSION_STARTED_SAID = "The session has started.";
export const SESSION_ENDED_SAID = "The session has ended.";
/** How long a card someone else just added stays marked as new. */
export const ARRIVED_MS = 3000;
/** How long the quiet "Saved" tick stays on a card after its new text is saved (its CSS fade is --dur-loop-fast). */
export const SAVED_MS = 1200;
const NONE: ReadonlySet<string> = new Set();
const NO_ORDER: readonly string[] = [];
/** Writing round (Labs): no card face down. */
const NO_DOWN: readonly Down[] = [];
/** How long the cards of a round that ended keep turning over, the last of them included. */
const TURN_MS = 2400;

interface CardActions {
  /** `said`: pressed from the keyboard on the card, so the result is read out once it lands. */
  vote(c: CardView, said?: boolean): void;
  /** Gives the card one label, or takes it off (null). */
  label(c: CardView, label: Label | null): void;
  /** Card reactions (Labs): adds this person's reaction of that kind, or takes it back when it is already theirs. */
  react(c: CardView, kind: ReactionKind): void;
  move(c: CardView, lane: string): void;
  /** Puts the card one place up (-1) or down (1) in its lane. */
  step(c: CardView, by: -1 | 1): void;
  /** Settles true once the new text is stored, false when it was not (the board says why). */
  rewrite(c: CardView, text: string): Promise<boolean>;
  /** Copies the card's words. Settles true once they are on the clipboard; the board says why when they are not. */
  copy(c: CardView): Promise<boolean>;
  remove(c: CardView): void;
  /** Selects the card, or lets it go; `range`: with every card between it and the last one pressed in its lane. */
  pick(c: CardView, range: boolean): void;
  /** Selects every card of the card's lane. */
  pickLane(c: CardView): void;
  /** Takes the selection on from this card to the one the keyboard goes to, or begins it. */
  pickNext(c: CardView, to: string): void;
  /** Whether any card is selected, so a plain press on another one selects it too. */
  picking(): boolean;
  /** The cards that go when this one is dragged: every selected card when it is one of them, else it alone. */
  going(c: CardView): readonly CardView[];
  /** The same steps for every selected card, each as one step that Undo takes back. `only`: for these cards and no others. */
  moveMany(lane: string, only?: readonly CardView[]): void;
  labelMany(label: Label | null): void;
  removeMany(): void;
  /** One vote on each selected card without one of this person's, if there are enough left; with a vote on all, takes them back. */
  voteMany(): void;
  copyMany(): Promise<boolean>;
  /** What the card can do about its task now (CardTask.tsx): open it on the Board, or make one. Null for neither. */
  task(c: CardView): CardTaskStep | null;
  /** Make an app from this card: its words go to Builder's prompt box (handoff.ts). */
  app(c: CardView): void;
  /** Send to… (nextJobs.ts): this card's words to an app the person picks. */
  send(c: CardView): void;
  /** Card stacks (Labs): puts the card (and any stack under it) into the stack `onto` is in, or under `onto`. */
  stack(c: CardView, onto: CardView): void;
  /** Card stacks: takes the card out of its stack; `spread` takes every card out of the stack this card is on top of. */
  unstack(c: CardView): void;
  spread(top: CardView): void;
  /** Card stacks: names the stack this card is on top of; null or blank takes the name off. */
  nameStack(top: CardView, name: string | null): void;
  show(id: string | null): void;
  look(id: string): void;
  /** A card's open edit, kept by the session so it outlives the card's place on screen: a card moved to another lane
   *  while it is being edited opens there with the same draft, and one deleted meanwhile leaves its draft to copy. */
  kept(id: string): CardDraft | null;
  keep(id: string, draft: CardDraft | null): void;
}

type LaneOption = { value: string; label: string };

/** The plain words for the card keys: on the card's own tooltip, and in the line under the board. */
export const CARD_KEYS = "Arrow keys move between cards. V votes, E edits, L labels, X selects, 1 to 3 pick the lane";
const READ_KEYS = "Arrow keys move between cards";
const cardTitle = (readonly: boolean) => readonly ? READ_KEYS : CARD_KEYS;

/** Whether a menu or a dialog has the keyboard, so card keys leave it alone. */
const overlayOpen = () => document.querySelector('[role="menu"], [role="dialog"]') !== null;

const cardsIn = (parent: Element | null | undefined): HTMLElement[] =>
  parent ? [...parent.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.classList.contains("card")) : [];

/**
 * Where an arrow key goes from a card: up and down within its lane, left and right to the nearest card of the next lane
 * that has cards (nearest by height on screen, then by place in the list). `null`: nowhere further; `undefined`: not an
 * arrow key.
 */
export function cardStep(from: HTMLElement, key: string): HTMLElement | null | undefined {
  if (key === "ArrowUp" || key === "ArrowDown") {
    const list = cardsIn(from.parentElement);
    return list[list.indexOf(from) + (key === "ArrowUp" ? -1 : 1)] ?? null;
  }
  if (key !== "ArrowLeft" && key !== "ArrowRight") return undefined;
  const lanes = [...(from.closest(".lanes")?.querySelectorAll<HTMLElement>("section.lane:not([hidden])") ?? [])];
  const here = from.closest<HTMLElement>("section.lane");
  if (!here) return null;
  const rtl = getComputedStyle(here).direction === "rtl";
  const step = (key === "ArrowRight") !== rtl ? 1 : -1;
  const index = cardsIn(from.parentElement).indexOf(from);
  const r = from.getBoundingClientRect();
  const mid = r.top + r.height / 2;
  for (let i = lanes.indexOf(here) + step; i >= 0 && i < lanes.length; i += step) {
    const list = cardsIn(lanes[i]?.querySelector("ul"));
    const first = list[0];
    if (!first) continue;
    let best = first, bestDistance = Infinity, bestOffset = Infinity;
    list.forEach((c, j) => {
      const b = c.getBoundingClientRect();
      const distance = Math.abs(b.top + b.height / 2 - mid), offset = Math.abs(j - index);
      if (distance < bestDistance || (distance === bestDistance && offset < bestOffset)) {
        best = c; bestDistance = distance; bestOffset = offset;
      }
    });
    return best;
  }
  return null;
}

/** A card being dragged to another lane: which card, the lane it is leaving, and every card that goes when it is one of several
 *  selected ones. */
export interface Dragging { id: string; from: string; all?: ReadonlySet<string> }

/** Whether a lane takes the card being dragged: a writable board, and a lane other than the one it is in. */
export const dropsOn = (drag: Dragging | null, lane: string, readonly: boolean): boolean =>
  drag !== null && !readonly && drag.from !== lane;

/**
 * Where a card dropped on another lane will stand among its cards: how many come before it in the board's order (by when
 * they were written or where they were put by hand, or by votes). The drop line is drawn there, so it shows where the card really goes.
 */
export function dropIndex(cards: readonly CardView[], c: CardView, byVotes: boolean): number {
  let n = 0;
  for (const o of cards) {
    if (o.id === c.id) continue;
    const first = byVotes && o.votes !== c.votes ? o.votes > c.votes : byPlace(o, c) < 0;
    if (first) n++;
  }
  return n;
}

/** Where, from the top of a lane's list, the drop line goes for a card that will stand at `index`: in the gap above
 *  the card now there, or under the last one. */
function dropLineY(ul: HTMLElement, index: number): number {
  const cards = [...ul.children].filter((n): n is HTMLElement => n instanceof HTMLElement && n.classList.contains("card"));
  const half = (parseFloat(getComputedStyle(ul).rowGap) || 0) / 2;
  const at = cards[Math.min(index, cards.length)];
  const last = cards[cards.length - 1];
  const y = at ? at.offsetTop - half : last ? last.offsetTop + last.offsetHeight + half : 0;
  return Math.max(0, Math.round(y - 1));
}

/** How near an edge the pointer has to be, while dragging, for a lane's list to scroll, and the most it scrolls a frame. */
const EDGE_ZONE = 48;
const EDGE_MAX = 14;
/**
 * How far to scroll a list this frame while a card is dragged near one of its edges: towards that edge, faster the
 * closer the pointer is, never more than `max`; nothing away from the edges.
 */
export function edgeStep(pos: number, start: number, end: number, zone = EDGE_ZONE, max = EDGE_MAX): number {
  const z = Math.min(zone, (end - start) / 4);
  if (z <= 0 || pos < start - z || pos > end + z) return 0;
  const intoTop = start + z - pos;
  if (intoTop > 0) return -Math.min(max, Math.ceil((max * intoTop) / z));
  const intoBottom = pos - (end - z);
  if (intoBottom > 0) return Math.min(max, Math.ceil((max * intoBottom) / z));
  return 0;
}

/**
 * Whether pressing here may start dragging the card: a mouse or a pen (touch keeps the card's menu), and never from
 * its buttons, its edit field or anything else in it a person presses or types in.
 */
export function grabbable(target: EventTarget | null, card: Element, pointerType: string): boolean {
  if (pointerType === "touch") return false;
  if (!(target instanceof Element) || !card.contains(target)) return false;
  const control = target.closest("button, a, input, textarea, select, form, [contenteditable], [role=menu]");
  return control === null || !card.contains(control);
}

interface CardProps {
  view: CardView; laneOptions: LaneOption[]; lane: Lane; readonly: boolean; onScreen: boolean; canShow: boolean; act: CardActions;
  /** Dragging this card starts (a view) or ends (null); not given where cards cannot be dragged. */
  onDrag?: (c: CardView | null) => void;
  /** Selected, with others or alone (picked.ts). */
  picked?: boolean;
  /** This card is the one being dragged. */
  dragged?: boolean;
  /** The lane's clear leader by votes (see topOf). */
  top?: boolean;
  /** The card has just arrived in this lane from another one. */
  landed?: boolean;
  /** This person moved it here: the lane scrolls so it is in sight. */
  follow?: boolean;
  /** Someone else has just added it: marked as new for a moment, without moving focus or scrolling. */
  arrived?: boolean;
  /** The lane's one card that Tab stops on; the arrow keys reach the others. */
  current?: boolean;
  /** Someone else moved the card to this lane, not shown, while it is being edited here (one lane at a time). */
  away?: string;
  /** The votes are hidden: the card says only whether this person voted for it. */
  veiled?: boolean;
  /** This person has no votes left: why, said on a vote they have not given (it stays pressable and says so again). */
  spent?: string;
  /** Hidden votes are being shown: the card's place in its lane, so the counts come in one after another. */
  reveal?: number;
  /** Light up (Labs): the most votes any card on the board has; left out while the lab is off. */
  most?: number;
  /** Light up: each person here by name, to draw a voter's face in the colour they have in the header. */
  hues?: ReadonlyMap<string, number>;
  /** Catch up (Labs): what came in on this card since this person was last here ("New", "2 new votes"). */
  mark?: string;
  /** Catch up: the walk has just reached this card (a new number each time, so the card glows again). */
  pulse?: number;
  /** Card reactions (Labs): the card's reactions; left out while the lab is off, so no React button shows. */
  reactions?: readonly ReactionView[];
  /** Card reactions: this person, to say "you" in a reaction's names. */
  meId?: string;
  /** Card stacks (Labs): how many cards are under this one, and the votes of the whole stack; left out otherwise. */
  stackMore?: number;
  stackVotes?: number;
  /** The stack is open: the cards under this one are shown below it. */
  stackOpen?: boolean;
  /** This card is in a stack, shown while the stack is open. */
  tucked?: boolean;
  /** The cards the menu's "Stack onto" offers; left out while the lab is off. */
  stackChoices?: (id: string) => readonly CardView[];
  /** A card being dragged may be dropped on this one, to go into a stack with it. */
  stackable?: boolean;
  onStackToggle?: (id: string) => void;
  onStackDrop?: (onto: CardView) => void;
  /** The name of the stack this card is on top of, if it has one. */
  stackName?: string;
  /** Writing round (Labs): the round has just ended and this card was face down; its place in the order written, so the
   *  cards turn over one after another. */
  turn?: number;
}
const NO_HUES: ReadonlyMap<string, number> = new Map();
const NO_REACTS: readonly ReactionView[] = [];
const ON_BOARD = () => true;
const NO_CHOICES: readonly CardView[] = [];
/** Drag events a card took as a drop into a stack: the lane under it then leaves them alone. */
const stackClaims = new WeakSet<Event>();
/** Light up: a flick or a sticker that has played is marked, so a move in the page (votes reordering the lane) does not
    play it again (the browser restarts a moved element's animations). */
const settled = (e: AnimationEvent) => { (e.target as HTMLElement).dataset.in = ""; };

const CardItem = memo(function CardItem({ view, laneOptions, lane, readonly, onScreen, canShow, act, onDrag, picked = false, dragged = false, top = false, landed = false, follow = false, arrived = false, current = false, away, veiled = false, spent, reveal, most, hues = NO_HUES, mark, pulse, reactions, meId = "", stackMore = 0, stackVotes = 0, stackOpen = false, tucked = false, stackChoices: choicesFor, stackable = false, onStackToggle, onStackDrop, stackName, turn }: CardProps) {
  const [draft, setDraftNow] = useState<CardDraft | null>(() => act.kept(view.id));
  const setDraft = (d: CardDraft | null) => { act.keep(view.id, d); setDraftNow(d); };
  const el = useRef<HTMLLIElement>(null);
  // Set on each press: whether a drag that follows may pick the card up (see grabbable).
  const grab = useRef(true);
  // Editing puts the pointer in the field, and Save, Cancel or Escape hands the keyboard back to the card.
  const keyEdit = useRef(false);
  const editing = draft !== null;
  // The card keeps the height it had while reading, so the field takes its place without the card jumping; any growth
  // then follows the field as it fades in.
  const [hold, setHold] = useState<number | null>(null);
  // The quiet "Saved" or "Copied" tick: a new key each time, so a second save plays it again.
  const [done, setDone] = useState<{ word: "Saved" | "Copied"; n: number } | null>(null);
  const tell = (word: "Saved" | "Copied") => { if (alive.current) setDone((d) => ({ word, n: (d?.n ?? 0) + 1 })); };
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(null), SAVED_MS);
    return () => clearTimeout(t);
  }, [done]);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  // A card that moved lane while being edited opens in its new place with the draft; the keyboard follows if it was lost.
  // An edit found again on coming back to the session waits quietly: opening a session never starts in a field.
  useLayoutEffect(() => {
    const a = document.activeElement;
    if (draft !== null && !draft.back && (a === null || a === document.body)) el.current?.querySelector<HTMLTextAreaElement>(".card-edit textarea")?.focus();
  }, []);
  // Before the first paint, so the field's foot line shows with it and the card grows once, not twice.
  useLayoutEffect(() => {
    if (!keyEdit.current) return;
    if (editing) el.current?.querySelector<HTMLTextAreaElement>(".card-edit textarea")?.focus();
    else { keyEdit.current = false; el.current?.focus(); }
  }, [editing]);
  // The count rolls the way it changed, once per change; a card drawn for the first time does not roll.
  const seenVotes = useRef(view.votes);
  const tick = useRef<"up" | "down" | null>(null);
  // Light up: each vote that lands flicks the card once, like a bulb coming on (a new key each time, see .card-flick).
  const flick = useRef(0);
  if (view.votes !== seenVotes.current) {
    tick.current = view.votes > seenVotes.current ? "up" : "down";
    if (tick.current === "up") flick.current += 1;
    seenVotes.current = view.votes;
  }
  const lit = most !== undefined;
  const heat = lit ? heatOf(view.votes, most) : 0;
  const stickers = useMemo(() => (lit && view.voters.length > 0 ? stickersOf(view.id, view.voters, hues) : null), [lit, view.id, view.voters, hues]);
  useEffect(() => {
    if (!landed || !follow) return;
    el.current?.scrollIntoView?.({ block: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
  }, [landed, follow]);
  // Kept here, not in the session, so opening one card's menu re-renders only that card.
  const [menu, setMenu] = useState<MenuAt | null>(null);
  // The "On screen" tag fades out for a moment when the card is taken off screen (or another card replaces it).
  const tagLeaving = useLeaving(onScreen);
  const { card } = view;
  // Keeping the session in step (Trail, Labs): what Builder wrote fades in gently, also when its words were written again.
  // Reduced motion (Settings, else the system) or a hidden frame: it simply appears.
  const told = arrived && !!card.fromApp && motionLevel() === "full" && !frameHidden();
  const short = oneLine(card.text, 40);
  // A long card shows its first few lines; "Show more" opens the rest in place, and "Show less" folds it again.
  const textEl = useRef<HTMLParagraphElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const p = textEl.current;
    if (!p || open) return;
    const measure = () => setLong(p.scrollHeight > p.clientHeight + 1);
    measure();
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(measure);
    ro.observe(p);
    return () => ro.disconnect();
  }, [card.text, open, draft === null]);
  const textId = `card-text-${view.id}`;
  // A room refresh must not turn a peer's newer text into the base of our older draft.
  const changed = draft !== null && draft.base.text !== card.text;
  const startEdit = () => {
    const h = el.current?.getBoundingClientRect().height;
    setHold(h ? Math.round(h) : null);
    keyEdit.current = true;
    setDraft({ base: card, text: card.text });
  };
  const stopEdit = () => { keyEdit.current = true; setHold(null); setDraft(null); };
  const save = () => {
    if (!draft || changed || readonly) return;
    const text = draft.text.trim();
    if (text !== "" && text !== card.text) {
      const kept = { base: draft.base, text };
      void act.rewrite({ ...view, card: draft.base }, text).then((ok) => {
        if (!alive.current) return;
        if (ok) tell("Saved");
        // Not stored: the edit opens again with what was written, so Save tries again and nothing has to be retyped.
        else setDraftNow((d) => { if (d !== null) return d; act.keep(view.id, kept); return kept; });
      });
    }
    stopEdit();
  };
  const copyWords = () => { void (picked ? act.copyMany() : act.copy(view)).then((ok) => { if (ok) tell("Copied"); }); };
  const votes = veiled ? "votes hidden" : view.votes === 1 ? "1 vote" : `${view.votes} votes`;
  // A vote this person has not given, with no votes left: still pressable, so it can say why, but not offered as a press.
  const held = spent !== undefined && !view.mine && !readonly;
  const label = isLabel(card.label) ? card.label : null;
  // Selected and On screen say more than the marks after them, which wait.
  const calm = picked || onScreen;
  // The menu of a card that is selected with others acts on all of them, as the keys and the bar do.
  const several = menu && picked ? act.going(view).length : 1;
  // Each row closes the menu first, then acts.
  const pick = (run: () => void) => () => { setMenu(null); run(); };
  // Card reactions (Labs): the row of reactions to pick from, under the card's React button.
  const [reactAt, setReactAt] = useState<MenuAt | null>(null);
  const reactPick = (k: ReactionKind) => () => { setReactAt(null); act.react(view, k); };
  // Replace rows in place; Back returns to the opener in this card's menu.
  const [menuView, setMenuView] = useState<"main" | "label" | "stack" | "more">("main");
  const labelRow = useRef<HTMLSpanElement>(null), stackRow = useRef<HTMLSpanElement>(null), moreRow = useRef<HTMLSpanElement>(null), backRow = useRef<HTMLSpanElement>(null);
  const switched = useRef<typeof menuView | null>(null);
  const openMenu = (at: MenuAt | null) => { switched.current = null; setMenuView("main"); setMenu(at); };
  useLayoutEffect(() => {
    const from = switched.current;
    if (!from || !menu) return;
    switched.current = null;
    const enabled = 'button[role="menuitem"]:not(:disabled)';
    const row = menuView !== "main" ? backRow.current : from === "label" ? labelRow.current : from === "more" ? moreRow.current : stackRow.current;
    // A peer can remove the last stack target while those choices are open.
    (row?.closest<HTMLElement>(enabled) ?? labelRow.current?.closest('[role="menu"]')?.querySelector<HTMLElement>(enabled))?.focus();
  }, [menuView, menu]);
  const showMenu = (v: typeof menuView) => () => { switched.current = menuView; setMenuView(v); };
  // Its task on the Board (CardTask.tsx): open it or make one, read only while its menu is open.
  const taskStep = menu ? act.task(view) : null;
  // What one card leads on to: its task on the Board, an app, or any other app.
  const leadsOn = (
    <>
      {taskStep && <MenuItem icon={TASK_ICON} shortcut={KEYS.task.toUpperCase()} onClick={pick(taskStep.run)}>{taskStep.label}</MenuItem>}
      <MenuItem icon="puzzle" onClick={pick(() => act.app(view))}>Make an app from this</MenuItem>
      <MenuItem icon="send" onClick={pick(() => act.send(view))}>Send to…</MenuItem>
    </>
  );
  // Card stacks (Labs): the cards this one could go into a stack with, read only while its menu is open.
  const choices = menu && choicesFor && !tucked ? choicesFor(view.id) : NO_CHOICES;
  // A card dragged over the middle of this one goes into a stack with it; over its top or bottom edge, the lane takes it.
  const [stackOver, setStackOver] = useState(false);
  // Naming the stack this card is on top of: a short field in place of the name, opened from the menu.
  const [naming, setNaming] = useState<string | null>(null);
  const nameField = useRef<HTMLInputElement>(null);
  useEffect(() => { if (naming !== null) nameField.current?.focus(); }, [naming !== null]);
  useEffect(() => { if (stackMore === 0 || readonly) setNaming(null); }, [stackMore, readonly]);
  const saveName = () => {
    if (naming === null) return;
    const name = naming.trim();
    setNaming(null);
    if (name !== (stackName ?? "")) act.nameStack(view, name === "" ? null : name);
    el.current?.focus();
  };
  const onNameKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.repeat) return;
    e.preventDefault();
    e.stopPropagation();
    setNaming(null);
    el.current?.focus();
  };
  useEffect(() => { if (!stackable) setStackOver(false); }, [stackable]);
  const onStackOver = (e: DragEvent) => {
    if (!stackable) return;
    const r = el.current?.getBoundingClientRect();
    const y = r ? e.clientY - r.top : 0;
    // A card with no size on screen (a page being tested) takes the drop anywhere on it.
    const middle = !r || r.height === 0 || (y > r.height / 4 && y < (r.height * 3) / 4);
    if (!middle) { if (stackOver) setStackOver(false); return; }
    e.preventDefault();
    stackClaims.add(e);
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    if (!stackOver) setStackOver(true);
  };
  const onStackLeave = (e: DragEvent) => {
    const to = e.relatedTarget;
    if (to instanceof Node && el.current?.contains(to)) return;
    setStackOver(false);
  };
  const onStackDropHere = (e: DragEvent) => {
    if (!stackable || !stackOver) return;
    e.preventDefault();
    stackClaims.add(e);
    setStackOver(false);
    onStackDrop?.(view);
  };
  // Card keys work only on the card itself: never in its field or buttons, with a menu open, or with a modifier held.
  const onKeyDown = (e: KeyboardEvent) => {
    const self = el.current;
    if (!self || e.target !== self || e.defaultPrevented || e.isComposing || menu || draft !== null || overlayOpen()) return;
    if (modPressed(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "c") {
      // Words someone has selected are what they mean to copy: the browser does that.
      if (e.repeat || (getSelection()?.toString() ?? "") !== "") return;
      e.preventDefault();
      copyWords();
      return;
    }
    if (modPressed(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      if (!e.repeat) act.pickLane(view);
      return;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && !readonly) {
      e.preventDefault();
      if (!e.repeat) act.step(view, e.key === "ArrowUp" ? -1 : 1);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      const to = cardStep(self, e.key);
      act.pickNext(view, to?.dataset.card ?? view.id);
      to?.focus();
      return;
    }
    const next = cardStep(self, e.key);
    if (next !== undefined) { e.preventDefault(); next?.focus(); return; }
    const k = e.key.toLowerCase();
    if (k === KEYS.pick && !e.repeat) { e.preventDefault(); act.pick(view, e.shiftKey); return; }
    if (k === KEYS.task && !e.repeat && !e.shiftKey) { const step = act.task(view); if (step) { e.preventDefault(); step.run(); } return; }
    if (readonly || e.repeat) return;
    if (k === KEYS.vote) { e.preventDefault(); if (picked && act.going(view).length > 1) act.voteMany(); else act.vote(view, true); }
    else if (k === KEYS.edit) { e.preventDefault(); startEdit(); }
    else if (k === KEYS.label) { e.preventDefault(); const next = nextLabel(card.label); if (picked) act.labelMany(next); else act.label(view, next); }
    else if (k === KEYS.answer) { if (startAnswer(self)) e.preventDefault(); }
    else if (DELETE_KEYS.includes(e.key)) { e.preventDefault(); if (picked) act.removeMany(); else act.remove(view); }
    else {
      const to = laneOptions[laneOfKey(e.key, laneOptions.length) ?? -1];
      if (to) { e.preventDefault(); if (picked) act.moveMany(to.value); else act.move(view, to.value); }
    }
  };
  // Shift, Ctrl or Command and a press select the card; once any is selected, a plain press does too, for a finger. Never from
  // its buttons or a field, and never in place of words someone has just selected in it.
  const picks = (e: MouseEvent) => draft === null && naming === null && grabbable(e.target, e.currentTarget as HTMLElement, "mouse");
  const onPress = (e: MouseEvent) => {
    if (e.defaultPrevented || !picks(e)) return;
    const asked = e.shiftKey || modPressed(e);
    if (!asked && (!act.picking() || (getSelection()?.toString() ?? "") !== "")) return;
    e.preventDefault();
    act.pick(view, e.shiftKey);
    el.current?.focus();
  };
  // A second way to move a card, beside its menu: pick it up with a mouse or pen and drop it on another lane.
  const canDrag = onDrag !== undefined && !readonly && draft === null && menu === null && naming === null;
  // Picked up, the card is drawn lifted for the picture under the pointer (the browser takes it just after dragstart);
  // a frame later the place it left turns into a faint dashed outline, so the lane does not jump. If the drag is called
  // off (Escape, or let go away from a lane), the card settles back into that place.
  const [lift, setLift] = useState(0);
  const [back, setBack] = useState(false);
  const wasDragged = useRef(dragged);
  useEffect(() => {
    if (wasDragged.current === dragged) return;
    wasDragged.current = dragged;
    if (!dragged) setLift(0);
    setBack(!dragged && motionLevel() === "full");
  }, [dragged]);
  const onDragStart = (e: DragEvent) => {
    const self = el.current;
    if (!canDrag || !grab.current || !self || e.target !== self) { e.preventDefault(); return; }
    // How many go: with several selected, the picture under the pointer says so.
    const going = act.going(view);
    setLift(going.length);
    requestAnimationFrame(() => { if (alive.current) setLift(0); });
    const dt = e.dataTransfer;
    if (dt) {
      dt.effectAllowed = "move";
      dt.setData("text/plain", going.length > 1 ? pickedText(going) : card.text);
      // The picture under the pointer is the card itself, held where it was pressed.
      const r = self.getBoundingClientRect();
      dt.setDragImage?.(self, Math.max(0, e.clientX - r.left), Math.max(0, e.clientY - r.top));
    }
    onDrag(view);
  };
  // Once its entrance has played, the card is marked (styles.css, `.card[data-in]`) so a move in the page, as when votes
  // reorder the lane, does not play it again: the browser restarts a moved element's animations.
  const onAnimationEnd = (e: AnimationEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.animationName === "creative-card-in") (e.currentTarget as HTMLElement).dataset.in = "";
    else if (back && e.animationName === "creative-back") setBack(false);
  };
  const onEditKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
    e.preventDefault();
    stopEdit();
  };

  return (
    <li
      ref={el} style={hold !== null || reveal !== undefined || turn !== undefined ? { ...(hold !== null ? { minHeight: `${hold}px` } : {}), ...(reveal !== undefined ? { "--ri": Math.min(reveal, 12) } : {}), ...(turn !== undefined ? { "--ti": Math.min(turn, 16) } : {}) } as JSX.CSSProperties : undefined} class={`card${onScreen ? " on" : ""}${landed ? " landed" : ""}${arrived ? " arrived" : ""}${told ? " told" : ""}${menu ? " menu-open" : ""}${dragged ? " dragging" : ""}${dragged && lift ? " lifting" : ""}${back ? " back" : ""}${stackMore > 0 ? " stack-top" : ""}${stackMore > 0 && stackOpen ? " stack-open" : ""}${tucked ? " tucked" : ""}${stackOver ? " stack-over" : ""}${turn !== undefined ? " turning" : ""}${picked ? " picked" : ""}`} data-card={view.id} data-flip-key={view.id} data-heat={lit ? heat : undefined}
      onAnimationEnd={onAnimationEnd}
      tabIndex={current ? 0 : -1} title={cardTitle(readonly)} aria-keyshortcuts={`ArrowUp ArrowDown ArrowLeft ArrowRight Shift+ArrowUp Shift+ArrowDown ${ariaKeyShortcuts(COPY_KEYS) ?? ""} ${ariaKeyShortcuts(PICK_ALL_KEYS) ?? ""}${readonly ? " X T" : " X T V E L 1 2 3 Delete Alt+ArrowUp Alt+ArrowDown"}`}
      draggable={canDrag} onDragStart={onDragStart} onDragEnd={() => onDrag?.(null)}
      onDragEnter={stackable ? onStackOver : undefined} onDragOver={stackable ? onStackOver : undefined} onDragLeave={stackable ? onStackLeave : undefined} onDrop={stackable ? onStackDropHere : undefined}
      onMouseDown={(e) => { if ((e.shiftKey || modPressed(e)) && picks(e)) e.preventDefault(); /* no words selected on the way */ }} onClick={onPress}
      onPointerDown={(e) => { grab.current = grabbable(e.target, e.currentTarget, e.pointerType); act.look(view.id); }} onFocusIn={() => act.look(view.id)} onKeyDown={onKeyDown}
    >
      {lift > 1 && <span class="drag-count" aria-hidden="true">{cardsText(lift)}</span>}
      {/* What the card is, on one line at its top: its label, and Answered beside it once somebody has answered. */}
      <CardTop id={view.id}>{label && <span class="label-chip" data-label={label}><Icon name={LABEL_ICON[label]} size={12} />{LABEL_TEXT[label]}</span>}</CardTop>
      {/* A card about a part (Trail, Labs; AboutChip.tsx): which part of the app's screen it is about. */}
      <AboutChip about={card.about} />
      {mark && <span class="catch-mark">{mark}</span>}
      {pulse !== undefined && <span key={pulse} class="catch-pulse" aria-hidden="true" onAnimationEnd={settled} />}
      {lit && flick.current > 0 && heat > 0 && <span key={flick.current} class="card-flick" aria-hidden="true" onAnimationEnd={settled} />}
      {stickers && (
        // The names are already said by the vote button and the card's menu; these are only pictures of them.
        <span class="vote-stickers" aria-hidden="true" onAnimationEnd={settled}>
          {stickers.shown.map((s) => (
            <span key={s.name} class="vote-sticker" data-peer-hue={s.hue} style={{ "--tilt": `${s.tilt}deg` } as JSX.CSSProperties}>{s.initials}</span>
          ))}
          {stickers.more > 0 && <span key="+" class="vote-sticker more">+{stickers.more}</span>}
        </span>
      )}
      {stackMore > 0 && naming !== null ? (
        <form class="stack-name-edit" onSubmit={(e) => { e.preventDefault(); saveName(); }} onKeyDown={onNameKey}>
          <input
            ref={nameField} class="inp stack-name-field" type="text" aria-label="Name of the stack" placeholder="A theme, in a few words"
            value={naming} maxLength={STACK_NAME_MAX} onInput={(e) => setNaming(e.currentTarget.value)}
          />
          <Button size="sm" kind="primary" type="submit">Save</Button>
          <Button size="sm" onClick={() => { setNaming(null); el.current?.focus(); }}>Cancel</Button>
        </form>
      ) : stackMore > 0 && stackName && (
        <p class="stack-name"><span class="stack-name-mark" aria-hidden="true"><Icon name="layers" size={12} /></span><span>{stackName}</span></p>
      )}
      {draft === null ? (
        <>
          <p ref={textEl} id={textId} class={`card-text${open ? "" : " clamped"}`}>{card.text}</p>
          {(long || open) && (
            <button type="button" class="card-text-toggle" aria-expanded={open} aria-controls={textId} onClick={() => setOpen(!open)}>
              {open ? "Show less" : "Show more"}
            </button>
          )}
        </>
      ) : (
        <form class="card-edit" onSubmit={(e) => { e.preventDefault(); save(); }} onKeyDown={onEditKey}>
          <CardField ariaLabel="Card text" value={draft.text} onInput={(v) => setDraft({ base: draft.base, text: v.slice(0, LIMITS.text) })} onEnter={save} />
          {away !== undefined && <p class="card-text card-away" role="status">{EDIT_MOVED} {away}.</p>}
          {changed && <p class="card-text" role="alert">This card changed. Copy your draft before cancelling to review the new text: {card.text}</p>}
          <Button size="sm" kind="primary" type="submit" disabled={readonly || changed || draft.text.trim() === ""}>Save</Button>
          <Button size="sm" onClick={stopEdit}>Cancel</Button>
        </form>
      )}
      {/* Answers (CardAnswers.tsx): what people answered on a card that asks something, and Answer. */}
      <CardAnswers id={view.id} text={card.text} />
      {/* The task this card became (CardTask.tsx), and where it stands on the Board. */}
      <CardTaskChip id={view.id} />
      {reactions && reactions.length > 0 && (
        <ul class="card-reacts" aria-label={`Reactions to ${short}`}>
          {reactions.map((r) => (
            <li key={r.kind}>
              <button
                type="button" class="react-pill" aria-pressed={r.mine} disabled={readonly}
                aria-label={reactionLabel(r, meId, veiled)} title={reactWho(r, meId, veiled)}
                onClick={() => act.react(view, r.kind)} onAnimationEnd={settled}
              >
                <span class="react-glyph" aria-hidden="true">{LIVE_REACTION_MARKS[r.kind].glyph}</span>
                {!veiled && <span key={r.count} class="react-n">{r.count}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {stackMore > 0 && (
        <button
          type="button" class="stack-more" aria-expanded={stackOpen} onClick={() => onStackToggle?.(view.id)}
          aria-description={veiled ? undefined : `${stackVotes === 1 ? "1 vote" : `${stackVotes} votes`} in this stack`}
        >
          <Icon name="layers" size={12} /><span key={stackMore} class="stack-n">{moreLikeThis(stackMore)}</span>
        </button>
      )}
      {stackMore > 0 && !stackOpen && <>
        {/* Only a picture of the cards under this one: their edges, below its own. */}
        <span class="stack-edge" aria-hidden="true" />
        {stackMore > 1 && <span class="stack-edge second" aria-hidden="true" />}
      </>}
      <div class="card-foot">
        {/* Keeping the session in step (Trail, Labs): Builder's own card names its app the way a Trail chip does. */}
        {card.fromApp
          ? <span class="by from-app"><Icon name={TRAIL_APP_ICON.builder} size={12} /><span class="ell">{appCardSource(card)}</span></span>
          : <span class="by">{card.by ? card.by.name : `From ${writerOf(card)}`}</span>}
        {/* Carry on from last time (lastTime.ts): the day this action was agreed, beside the name of who wrote it then. */}
        {card.last && <span class="from-last" title="Brought in from an earlier session"><Icon name="history" size={12} /><span class="ell">{cardOrigin(card)}</span></span>}
        {/* One mark at a time, the one that matters most now: in a narrow lane two of them push the name and the vote out. */}
        {picked && <span class="picked-mark"><Icon name="check" size={12} />Selected</span>}
        {stackOver && <span class="stack-here"><Icon name="layers" size={12} />Stack here</span>}
        {picked ? null : onScreen ? <span class="on-screen"><Icon name="eye" size={12} />On screen</span>
          : tagLeaving && <span class="on-screen leaving" aria-hidden="true"><Icon name="eye" size={12} />On screen</span>}
        {arrived && !calm && <span class="new-mark" title={card.last ? "Just brought in" : `Just added by ${writerOf(card)}`}><span class="new-dot" aria-hidden="true" />New</span>}
        {landed && !arrived && !calm && <span class="landed-mark"><Icon name="move" size={12} />Moved here</span>}
        {top && !arrived && !landed && !calm && <span class="top-mark" title="Most votes in this lane"><Icon name="star" size={12} />Top</span>}
        {/* Closing the loop (Trail, Labs): dealt with in Builder. */}
        <ChangedMark mark={card.changed} />
        {/* Last before the gap, so coming and going it moves none of the marks beside it. */}
        {done && <span key={done.n} class="saved-mark"><Icon name="check" size={12} />{done.word}</span>}
        <span class="grow" />
        {/* The vote and the menu stay together: in a narrow lane on touch they move to their own line as one. */}
        <span class="card-acts">
          {reactions && !readonly && draft === null && (
            <span class="card-react">
              <IconButton icon="plus" label={`${REACT_LABEL} ${short}`} haspopup="menu" expanded={reactAt !== null} onClick={(e) => setReactAt(reactAt ? null : reactMenuAt(e))} />
            </span>
          )}
          <button
            type="button" class={`vote${held ? " spent" : ""}${veiled ? " veiled" : ""}`} aria-pressed={view.mine} disabled={readonly} aria-disabled={held ? "true" : undefined}
            aria-label={`${view.mine ? "Take back your vote for" : "Vote for"} ${short}, ${votes}`}
            title={held ? spent : veiled ? (view.mine ? "You voted for this card. Votes are hidden until they are shown." : "Votes are hidden until they are shown") : view.voters.length ? `Voted by ${view.voters.join(", ")}` : readonly ? "No votes yet" : "Vote for this card"}
            aria-description={held ? spent : votedBy(view.voters) || undefined}
            onClick={() => act.vote(view)}
          >
            <Icon name="up" size={12} />
            {veiled ? <span class="vote-n vote-veil">{view.mine ? "Voted" : <span class="sr-only">Hidden</span>}</span>
              : <span class="vote-n"><span key={view.votes} class={tick.current ? `tick-${tick.current}` : undefined}>{view.votes}</span></span>}
          </button>
          {!readonly && draft === null && (
            <span class="card-more">
              <IconButton icon="more" label={`More for ${short}`} haspopup="menu" expanded={menu !== null} onClick={(e) => openMenu(menu ? null : menuAt(e))} />
            </span>
          )}
        </span>
      </div>
      {reactAt && reactions && (
        <Popover x={reactAt.x} y={reactAt.y} width={REACT_WIDTH} label={`${REACT_LABEL} ${short}`} onClose={() => setReactAt(null)}>
          <div class="react-pick">
            {REACTIONS.map((k) => (
              <button
                key={k} type="button" role="menuitemcheckbox" class="react-choice" aria-checked={reactions.some((r) => r.kind === k && r.mine)}
                aria-label={REACTION_NAME[k]} title={REACTION_NAME[k]} onClick={reactPick(k)} onKeyDown={rowKeys}
              >
                <span aria-hidden="true">{LIVE_REACTION_MARKS[k].glyph}</span>
              </button>
            ))}
          </div>
        </Popover>
      )}
      {menu && menuView === "label" && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="Card options" onClose={() => setMenu(null)}>
          <MenuItem icon="left" onClick={showMenu("main")}><span ref={backRow}>Back</span></MenuItem>
          <MenuSep />
          {LABELS.map((l) => (
            <MenuItem key={l} icon={LABEL_ICON[l]} check={several > 1 ? act.going(view).every((c) => c.card.label === l) : label === l} onClick={pick(() => (several > 1 ? act.labelMany(l) : act.label(view, l)))}>{LABEL_TEXT[l]}</MenuItem>
          ))}
          <MenuSep />
          <MenuItem icon="x" check={several > 1 ? act.going(view).every((c) => !c.card.label) : label === null} onClick={pick(() => (several > 1 ? act.labelMany(null) : act.label(view, null)))}>No label</MenuItem>
        </Popover>
      )}
      {menu && menuView === "stack" && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="Card options" onClose={() => setMenu(null)}>
          <MenuItem icon="left" onClick={showMenu("main")}><span ref={backRow}>Back</span></MenuItem>
          <MenuSep />
          {choices.map((c) => (
            <MenuItem key={c.id} icon="layers" onClick={pick(() => act.stack(view, c))}>{oneLine(c.card.text, 36)}</MenuItem>
          ))}
        </Popover>
      )}
      {menu && menuView === "more" && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="Card options" onClose={() => setMenu(null)}>
          <MenuItem icon="left" onClick={showMenu("main")}><span ref={backRow}>Back</span></MenuItem>
          <MenuSep />
          {leadsOn}
        </Popover>
      )}
      {menu && menuView === "main" && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="Card options" onClose={() => setMenu(null)}>
          {several > 1 && <>
            <div role="menuitem" aria-disabled="true" tabIndex={-1} class="voted-by"><span class="voted-by-ic" aria-hidden="true"><Icon name="check" size={14} /></span>{pickedSaid(several)}</div>
            <MenuSep />
          </>}
          {several === 1 && view.voters.length > 0 && <>
            {/* Who voted, for people who cannot hover the vote button: read out in the menu, but no stop and no action. */}
            <div role="menuitem" aria-disabled="true" tabIndex={-1} class="voted-by"><span class="voted-by-ic" aria-hidden="true"><Icon name="up" size={14} /></span>{votedBy(view.voters)}</div>
            <MenuSep />
          </>}
          {several === 1 && canShow && (
            <MenuItem icon={onScreen ? "eyeoff" : "eye"} onClick={pick(() => act.show(onScreen ? null : view.id))}>{onScreen ? "Take off screen" : "Put on screen"}</MenuItem>
          )}
          {several === 1 && <MenuItem icon="edit" onClick={pick(startEdit)}>Edit</MenuItem>}
          {/* With Card stacks (Labs) on, the menu is at its ten rows already: the keys still copy and select. */}
          {!choicesFor && <MenuItem icon="copy" shortcut={keyLabel(COPY_KEYS)} onClick={pick(copyWords)}>Copy</MenuItem>}
          {!choicesFor && <MenuItem icon="check" shortcut={KEYS.pick.toUpperCase()} onClick={pick(() => act.pick(view, false))}>{picked ? "Unselect" : "Select"}</MenuItem>}
          <MenuItem icon="tag" sub={several === 1 && label ? LABEL_TEXT[label] : undefined} onClick={showMenu("label")}><span ref={labelRow}>Label</span></MenuItem>
          {laneOptions.filter((o) => (several > 1 ? act.going(view).some((c) => c.card.lane !== o.value) : o.value !== lane.id)).map((o) => (
            <MenuItem key={o.value} icon={LANE_ICON[o.value] ?? "move"} onClick={pick(() => (several > 1 ? act.moveMany(o.value) : act.move(view, o.value)))}>{`Move to ${o.label}`}</MenuItem>
          ))}
          {several === 1 && <>
          {choices.length > 0 && <MenuItem icon="layers" onClick={showMenu("stack")}><span ref={stackRow}>Stack onto</span></MenuItem>}
          {tucked && <MenuItem icon="layers" onClick={pick(() => act.unstack(view))}>Take out of the stack</MenuItem>}
          {stackMore > 0 && <MenuItem icon="edit" onClick={pick(() => setNaming(stackName ?? ""))}>{stackName ? "Rename the stack" : "Name the stack"}</MenuItem>}
          {stackMore > 0 && <MenuItem icon="layers" onClick={pick(() => act.spread(view))}>Spread out the stack</MenuItem>}
          {/* With Card stacks (Labs) on, the menu is at its rows already: where the card can go waits behind one of them. */}
          {choicesFor ? <MenuItem icon="send" onClick={showMenu("more")}><span ref={moreRow}>Use this card</span></MenuItem> : <><MenuSep />{leadsOn}</>}
          </>}
          <MenuSep />
          <MenuItem icon="trash" danger onClick={pick(() => (several > 1 ? act.removeMany() : act.remove(view)))}>{several > 1 ? `Delete ${cardsText(several)}` : "Delete"}</MenuItem>
        </Popover>
      )}
    </li>
  );
});

interface LaneProps {
  /** Writing round (Labs): the lane's face-down pile while a round is on, and the cards turning over once it ends. */
  pile?: Pile;
  turning?: ReadonlyMap<string, number>;
  view: LaneView; laneOptions: LaneOption[]; readonly: boolean; spot: string | null; canShow: boolean; act: CardActions;
  onAdd: (lane: string, text: string, about?: CardAbout) => void;
  /** A pasted list, as one step that Undo takes back; `undone` runs when it took back every card of it. */
  onAddList: (lane: string, texts: readonly string[], about: CardAbout | undefined, undone: () => void) => void;
  /** The words typed here and not added yet, kept while the person is away from the session (SessionProps.unsent). */
  unsent?: Map<string, string>;
  session: string;
  /** A card about a part (Trail, Labs): the part the next card written here is about; `n` changes on each press of a part. */
  about?: AboutAsk;
  onAboutClear?: () => void;
  /** First cards to offer while the whole board is empty; pressing one adds it here. */
  starters?: readonly string[];
  /** The lane that "/" jumps to: its add field says so with a small key hint. */
  shortcut?: boolean;
  /** Cards that have just moved from another lane, and the one this person moved (kept in sight). */
  landed?: ReadonlySet<string>;
  follow?: string | null;
  /** Cards someone else has just added. */
  arrived?: ReadonlySet<string>;
  /** The card being dragged, if any; dropped here, it moves the way the menu's "Move to" does. `after`: the card it was let go
   *  after, or null for first; left out where the lane's own order says where it goes. */
  drag?: Dragging | null;
  onDrag?: (c: CardView | null) => void;
  onDrop?: (lane: string, after?: string | null) => void;
  /** A card of this lane was let go in another place in it: after the card `after`, or first (null). Left out where the lane is
   *  not in an order people can change (by votes, or while a card is being looked for). */
  onSort?: (id: string, after: string | null) => void;
  /** A card carried by a finger is over this lane (Move cards by holding them, Labs): it shows as a pointer drop would. */
  holdOver?: boolean;
  /** Where the dragged card would stand among this lane's cards (see dropIndex): the drop line is drawn there. */
  dropAt?: number;
  /** The lane's id in the page, for the lane switch that names it; set while lanes show one at a time. */
  panel?: string;
  /** Another lane is the one shown (one lane at a time). */
  hidden?: boolean;
  /** The board has cards in other lanes: an empty lane then says, in one quiet line, what belongs in it. */
  others?: boolean;
  /** Cards kept here while they are edited, though someone moved them on: the title of the lane each went to. */
  away?: ReadonlyMap<string, string>;
  /** The votes are hidden (see CardProps.veiled). */
  veiled?: boolean;
  /** This person has no votes left, and why (see CardProps.spent). */
  spent?: string;
  /** Hidden votes are being shown: each card's count comes in after the one above it. */
  revealing?: boolean;
  /** Light up (Labs): the most votes any card on the board has, and the colour of each person here by name. */
  most?: number;
  hues?: ReadonlyMap<string, number>;
  /** Catch up (Labs): each marked card's words, and the card the walk has just reached. */
  marks?: ReadonlyMap<string, string>;
  /** The cards selected on this screen; left out while there is none. */
  picked?: ReadonlySet<string>;
  /** Card reactions (Labs): each card's reactions, by card id; left out while the lab is off. */
  reacts?: ReadonlyMap<string, readonly ReactionView[]>;
  meId?: string;
  /** Whether a card is still somewhere on the board: one that left this lane for another does not fold away here. */
  onTheBoard?: (id: string) => boolean;
  /** Card stacks (Labs): the board's stacks and the ones open; left out while the lab is off. */
  stacks?: Stacks;
  /** Each stack's name, by its top card. */
  stackNames?: ReadonlyMap<string, string>;
  openStacks?: ReadonlySet<string>;
  onStackToggle?: (id: string) => void;
  onStackDrop?: (onto: CardView) => void;
  pulse?: { id: string; n: number } | null;
  /** Someone is looking for a card (FindCards.tsx), so `view` holds only the cards that match: every card of the lane. */
  every?: readonly CardView[];
}
const NO_AWAY: ReadonlyMap<string, string> = new Map();

/** The longest a lane out of sight waits for an idle moment before it draws its cards. */
const COLD_LANE_MS = 1500;
const NO_CARDS: CardView[] = [];
const NO_KEYS: string[] = [];

/** How long folded-away suggestions may stay if their fade never reports its end (a hidden tab, a test page). */
const FOLD_MAX_MS = 1000;
type Folding = { list: readonly string[]; top: number; left: number; width: number; height: number };

const LaneColumn = memo(function LaneColumn({ view, laneOptions, readonly, spot, canShow, act, onAdd, onAddList, starters, shortcut, landed = NONE, follow = null, arrived = NONE, drag = null, onDrag, onDrop, onSort, dropAt, holdOver = false, panel, hidden = false, others = false, away = NO_AWAY, veiled = false, spent, revealing = false, most, hues, marks, pulse, reacts, meId, onTheBoard = ON_BOARD, stacks, stackNames, openStacks = NONE, onStackToggle, onStackDrop, about, onAboutClear, pile, turning, unsent, session, every, picked }: LaneProps) {
  const keptAt = unsentKey(session, view.lane.id);
  const [text, setText] = useState(() => unsent?.get(keptAt) ?? "");
  useLayoutEffect(() => {
    if (text.trim() === "") unsent?.delete(keptAt); else unsent?.set(keptAt, text);
  }, [text, unsent, keptAt]);
  const form = useRef<HTMLFormElement>(null);
  // A card about a part: a press on a part in the sketch brings the person here, to write the card.
  useEffect(() => {
    if (!about) return;
    const input = field();
    input?.focus();
    input?.scrollIntoView?.({ block: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
  }, [about?.n]);
  const { lane, cards } = view;
  // A lane that can take the dragged card shows it softly; the one under the pointer says "Drop here" in a dashed edge.
  const takes = dropsOn(drag, lane.id, readonly);
  const [overByPointer, setOver] = useState(false);
  const over = overByPointer || holdOver;
  useEffect(() => { if (!takes) setOver(false); }, [takes]);
  // A card of this lane, dragged within it: the gap the pointer is over, unless that is where the card already is.
  const sorts = !!onSort && !readonly && drag?.from === lane.id && !stacks?.under.has(drag.id);
  // A card of another lane goes in at the gap under the pointer too, while the lane is in an order people can change.
  const exact = takes && !!onSort;
  const [gap, setGap] = useState<number | null>(null);
  useEffect(() => { if (!sorts && !exact) setGap(null); }, [sorts, exact]);
  const gapUnder = (e: DragEvent): number | null => {
    const ul = list.current;
    if (!ul || !drag || stackClaims.has(e)) return null;
    const n = gapAt(ul, e.clientY);
    if (exact || drag.all) return n;
    const at = visibleCards.findIndex((c) => c.id === drag.id);
    return n === at || n === at + 1 ? null : n;
  };
  /** The card before a gap, or null for first; one under a stack's top card stands for its stack. */
  const cardBefore = (n: number): string | null => {
    const id = visibleCards[n - 1]?.id;
    return id === undefined ? null : stacks?.under.get(id) ?? id;
  };
  const onDragOver = (e: DragEvent) => {
    if (sorts) {
      const n = gapUnder(e);
      if (n !== gap) setGap(n);
      if (n === null) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      return;
    }
    if (!takes) return;
    // Over the middle of a card, the drop goes into a stack with that card (Card stacks), not into the lane.
    if (stackClaims.has(e)) { if (overByPointer) setOver(false); return; }
    if (exact) { const n = gapUnder(e); if (n !== gap) setGap(n); }
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    if (!overByPointer) setOver(true);
  };
  const onDragLeave = (e: DragEvent) => {
    const to = e.relatedTarget;
    if (to instanceof Node && (e.currentTarget as HTMLElement).contains(to)) return;
    setOver(false);
    setGap(null);
  };
  const onLaneDrop = (e: DragEvent) => {
    setOver(false);
    if (sorts && drag) {
      const n = gapUnder(e);
      setGap(null);
      if (n === null) return;
      e.preventDefault();
      onSort?.(drag.id, cardBefore(n));
      return;
    }
    const n = exact ? gapUnder(e) : null;
    setGap(null);
    if (!takes || stackClaims.has(e)) return;
    e.preventDefault();
    // Let go where the lane's own order would put it anyway, the card needs no place of its own.
    if (n === null || (n === dropAt && !drag?.all)) onDrop?.(lane.id); else onDrop?.(lane.id, cardBefore(n));
  };
  // Card stacks (Labs): a stack shows its top card, and the cards under it only while it is open.
  const shown = useMemo(() => (stacks ? laneWithStacks(cards, stacks, openStacks) : cards), [cards, stacks, openStacks]);
  const chunk = useAutoChunk(shown.length, { initial: 40, step: 40, resetKey: lane.id });
  // A lane out of sight (one lane at a time, on a phone) draws its cards once the screen is idle, not in the same moment
  // as the lane that is shown: opening a big session on a slow phone then draws a third of the cards before its first
  // frame. Shown, a lane draws its cards at once, and keeps them when it is hidden again.
  const [warm, setWarm] = useState(!hidden);
  useEffect(() => {
    if (warm) return;
    if (!hidden) { setWarm(true); return; }
    const idle = typeof requestIdleCallback === "function" ? requestIdleCallback : null;
    if (idle) {
      const h = idle(() => setWarm(true), { timeout: COLD_LANE_MS });
      return () => cancelIdleCallback(h);
    }
    const t = setTimeout(() => setWarm(true), 0);
    return () => clearTimeout(t);
  }, [warm, hidden]);
  const cold = hidden && !warm;
  const visibleCards = cold ? NO_CARDS : chunk.hasMore ? shown.slice(0, chunk.shown) : shown;
  // Looking for a card changes what shows, not what is so: the lane's leader, its count and what is new go by every card.
  const inLane = every ?? cards;
  const still = hidden || every !== undefined;
  const top = useMemo(() => topOf(inLane), [inLane]);
  // The card Tab stops on in this lane: the last one focused while it is still here, else the first.
  const [focused, setFocused] = useState<string | null>(null);
  const current = focused !== null && visibleCards.some((c) => c.id === focused) ? focused : visibleCards[0]?.id ?? null;
  const onCardFocus = (e: FocusEvent) => {
    const id = (e.target as HTMLElement | null)?.dataset?.card;
    if (id && (e.target as HTMLElement).classList.contains("card")) setFocused(id);
  };
  const field = () => form.current?.querySelector<HTMLTextAreaElement>("textarea") ?? null;
  useEffect(() => {
    const input = field();
    if (!input) return;
    if (shortcut) input.setAttribute("aria-keyshortcuts", "/");
    else input.removeAttribute("aria-keyshortcuts");
  }, [shortcut, readonly]);
  // A paste of several lines offers to add them as separate cards, a group at a time when the list is long; typing after
  // it, or sending, puts the offer away. `cut`: the field could not hold the whole list, so sending adds the cards too
  // rather than one card that stops mid-list. `more`: a group of this list is on the board already.
  const [offer, setOffer] = useState<{ lines: string[]; cut: boolean; more?: boolean } | null>(null);
  const pasting = useRef(false);
  // What the field holds now, for an Undo pressed later; nothing once the lane has gone.
  const textNow = useRef<{ text: string } | null>(null);
  useLayoutEffect(() => { textNow.current = { text }; return () => { textNow.current = null; }; }, [text]);
  const onPaste = (e: ClipboardEvent) => {
    const input = field();
    const replacesDraft = input !== null && input.selectionStart === 0 && input.selectionEnd === input.value.length;
    const pasted = replacesDraft && !e.defaultPrevented ? e.clipboardData?.getData("text/plain") ?? "" : "";
    const lines = pastedCards(pasted);
    const list = lines.length >= PASTE_CARDS.min;
    pasting.current = list;
    setOffer(list ? { lines, cut: pasted.length > LIMITS.text } : null);
  };
  const onType = (v: string) => {
    if (pasting.current) pasting.current = false;
    else if (offer) setOffer(null);
    setText(v.slice(0, LIMITS.text));
  };
  const addAll = () => {
    if (!offer) return;
    wrote.current = true;
    const n = pasteGroup(offer.lines.length), rest = offer.lines.slice(n);
    // What is left of a long list stays in the field, and the offer goes on to its next group.
    const all = rest.join("\n"), left = all.slice(0, LIMITS.text);
    // Undo puts the list back in the field too, offered again, unless something else has been typed there since.
    const back = () => {
      if (!textNow.current || textNow.current.text !== left) return;
      setOffer(offer);
      setText(text);
      field()?.focus();
    };
    onAddList(lane.id, offer.lines.slice(0, n), about?.about, back);
    if (about) onAboutClear?.();
    setOffer(rest.length > 0 ? { lines: rest, cut: all.length > LIMITS.text, more: true } : null);
    setText(left);
    field()?.focus();
  };
  const add = () => {
    const t = text.trim();
    if (t === "") return;
    if (offer?.cut) { addAll(); return; }
    wrote.current = true;
    onAdd(lane.id, t, about?.about);
    if (about) onAboutClear?.();
    setOffer(null);
    setText("");
    // The + button goes away with the text it sent: the field keeps focus so the next card can follow straight away.
    field()?.focus();
  };
  // Escape clears what is typed; pressed again on an empty field, it lets go of the field.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.target !== field()) return;
    e.preventDefault();
    setOffer(null);
    if (text !== "") setText("");
    else if (about) onAboutClear?.();
    else field()?.blur();
  };
  const offered = !readonly && cards.length === 0 && starters !== undefined && starters.length > 0;
  // A card written here is brought into sight in its lane (smoothly, or at once under reduced motion); the field
  // keeps the keyboard so the next card can follow.
  const wrote = useRef(false);
  const seen = useRef<ReadonlySet<string>>(new Set(inLane.map((c) => c.id)));
  const list = useRef<HTMLUListElement>(null);
  // When votes reorder the lane, or a card comes or goes, the cards slide to their new places instead of jumping
  // (transform only; under reduced motion they are simply there).
  // A hidden lane (one lane at a time) is not measured: its cards have no place on screen, and places taken there made
  // the first reorder after it was shown fly every card in from the top. Shown again, it measures afresh.
  // Nor is a lane while a card is being looked for: typing just shows the cards that match, with nothing moving.
  const flipKeys = useMemo(() => (still ? NO_KEYS : visibleCards.map((c) => c.id)), [visibleCards, still]);
  const unseen = useRef<HTMLUListElement>(null);
  useFlipSettled(flipKeys, still ? unseen : list, { selector: ".card[data-flip-key]" });
  // A card that leaves the board folds away where it stood while the others close up (cardLeave.ts).
  const stacksNow = useRef(stacks);
  stacksNow.current = stacks;
  const cardsHere = useRef(cards);
  cardsHere.current = cards;
  // A card that goes into a stack, or is folded back into one, slides under its top card (cardLeave.ts).
  const tuckedUnder = useCallback((id: string) => stacksNow.current?.under.get(id), []);
  useCardLeave(list, flipKeys, onTheBoard, still, tuckedUnder);
  const choicesOf = useCallback((id: string) => (stacksNow.current ? stackChoices(cardsHere.current, id, stacksNow.current) : NO_CHOICES), []);
  const views = useMemo(() => new Map(cards.map((c) => [c.id, c] as const)), [cards]);
  // Where the dragged card's stack is: a card can't be dropped into the stack it is already in.
  const dragTop = drag && stacks ? stacks.under.get(drag.id) ?? drag.id : null;
  // The lane under a dragged card draws a line where the card will go; it glides (transform only) if that place moves.
  const lineAt = sorts ? gap : takes && over && visibleCards.length > 0 ? gap ?? dropAt ?? null : null;
  const [lineY, setLineY] = useState<number | null>(null);
  useLayoutEffect(() => {
    const ul = list.current;
    setLineY(lineAt === null || !ul ? null : dropLineY(ul, lineAt));
  }, [lineAt, visibleCards]);
  useEffect(() => {
    const before = seen.current;
    seen.current = new Set(inLane.map((c) => c.id));
    if (!wrote.current) return;
    const added = inLane.find((c) => !before.has(c.id));
    if (!added) return;
    wrote.current = false;
    const node = [...(list.current?.children ?? [])].find((n) => (n as HTMLElement).dataset.card === added.id);
    node?.scrollIntoView?.({ block: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
  }, [inLane]);
  // When the first card lands, the suggestions fold away where they stood instead of vanishing (not under reduced
  // motion); they come back with their own entrance if the board is ever empty again.
  const offerList = useRef<HTMLUListElement>(null);
  const lastOffer = useRef<Folding | null>(null);
  const [folding, setFolding] = useState<Folding | null>(null);
  useLayoutEffect(() => {
    if (offered) {
      const el = offerList.current;
      lastOffer.current = el ? { list: starters, top: el.offsetTop, left: el.offsetLeft, width: el.offsetWidth, height: el.offsetHeight } : null;
      if (folding) setFolding(null);
      return;
    }
    const was = lastOffer.current;
    lastOffer.current = null;
    if (was && !readonly && motionLevel() === "full") setFolding(was);
  });
  useEffect(() => {
    if (!folding) return;
    const t = setTimeout(() => setFolding(null), FOLD_MAX_MS);
    return () => clearTimeout(t);
  }, [folding]);
  return (
    <section
      class={`lane${takes ? " can-drop" : ""}${takes && over ? " drop-over" : ""}`} aria-label={lane.title} id={panel} hidden={hidden} data-lane={lane.id}
      role={panel ? "tabpanel" : undefined}
      onDragEnter={onDragOver} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onLaneDrop}
    >
      <h2><span class="lane-ic" aria-hidden="true"><Icon name={LANE_ICON[lane.id] ?? "list"} size={14} /></span>{lane.title}{inLane.length > 0 && <span class="count">{every ? `${cards.length} of ${every.length}` : cards.length}</span>}{takes && over && <span class="drop-here">Drop here</span>}</h2>
      <LaneOpen cards={inLane} lane={lane.id} />
      {/* Once the board has cards elsewhere, an empty lane says what belongs in it; a brand-new board stays quiet. */}
      {!readonly && inLane.length === 0 && others && !offered && <p class="lane-hint muted">{lane.hint}</p>}
      {folding && (
        <div
          class="lane-starters-fold" aria-hidden="true" inert onAnimationEnd={() => setFolding(null)}
          style={{ top: `${folding.top}px`, left: `${folding.left}px`, width: `${folding.width}px`, height: `${folding.height}px` }}
        >
          {folding.list.map((s) => <span key={s} class="starter"><Icon name="plus" size={12} /><span>{s}</span></span>)}
        </div>
      )}
      {/* An empty lane you can write to shows no button: its add field is the way in, kept at the foot where it stays.
          The dashed space above it is only a picture of where cards go (a small pile of blank cards, EmptyPicture.tsx);
          pressing it puts the pointer in that field.
          On a new board, a lane with suggested first cards shows them there instead, one press each. */}
      {cards.length === 0 ? inLane.length > 0 ? <p class="lane-empty no-find muted">No matches in this lane</p> : (readonly ? <p class="lane-empty muted"><LanePicture lane={lane.id} readonly />Nothing here yet. {lane.hint}</p> : offered ? (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
        <ul ref={offerList} class="lane-starters" role="list" aria-label={`Suggested cards for ${lane.title}`}>
          {starters.map((s) => (
            <li key={s}>
              {/* The suggestions go once the board has a card: the pointer moves on to this lane's add field. */}
              <button type="button" class="starter" title="Add this card" onClick={() => { onAdd(lane.id, s); field()?.focus(); }}>
                <Icon name="plus" size={12} /><span>{s}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div class="lane-well" aria-hidden="true" onClick={() => field()?.focus()}><LanePicture lane={lane.id} typed={text.trim().length} /></div>
      )) : (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
        <ul ref={list} role="list" aria-label={`Cards in ${lane.title}`} onFocusIn={onCardFocus}>
          {visibleCards.map((c, i) => (
            <CardItem
              key={c.id} view={c} laneOptions={laneOptions} lane={lane} readonly={readonly} onScreen={spot === c.id} canShow={canShow} act={act}
              top={top === c.id} landed={landed.has(c.id) && !away.has(c.id)} follow={follow === c.id} arrived={arrived.has(c.id)} current={current === c.id}
              onDrag={readonly ? undefined : onDrag} picked={picked?.has(c.id)} dragged={drag?.id === c.id || drag?.all?.has(c.id) === true} away={away.get(c.id)}
              veiled={veiled} spent={spent} reveal={revealing ? i : undefined} most={most} hues={hues}
              mark={marks?.get(c.id)} pulse={pulse?.id === c.id ? pulse.n : undefined}
              reactions={reacts ? reacts.get(c.id) ?? NO_REACTS : undefined} meId={meId}
              {...(stacks ? stackProps(c, stacks, views, openStacks, dragTop, readonly) : null)} stackName={stackNames?.get(c.id)}
              stackChoices={stacks && !readonly ? choicesOf : undefined} onStackToggle={onStackToggle} onStackDrop={onStackDrop}
              turn={turning?.get(c.id)}
            />
          ))}
          {lineY !== null && <li class="drop-line" aria-hidden="true" style={{ transform: `translateY(${lineY}px)` }} />}
          {chunk.hasMore && <li aria-hidden="true" style={{ listStyle: "none", padding: 0, margin: 0 }}><AutoChunkSentinel enabled={chunk.hasMore} onReach={chunk.loadMore} /></li>}
        </ul>
      )}
      {pile && <FacePile pile={pile} />}
      {!readonly && about && <AboutDraftChip about={about.about} onRemove={() => { onAboutClear?.(); field()?.focus(); }} />}
      {!readonly && (
        <form ref={form} class="lane-add" onSubmit={(e) => { e.preventDefault(); add(); }} onKeyDown={onKeyDown}>
          <CardField
            ariaLabel={about ? aboutFieldLabel(lane.add, about.about) : lane.add} placeholder={lane.add} rests value={text} onInput={onType} onEnter={add} onPaste={onPaste}
            offer={offer && <Button size="sm" onClick={addAll}>{pasteOffer(offer.lines.length, !!offer.more)}</Button>}
            trailing={shortcut && text === "" ? <span class="kbd key-hint" aria-hidden="true" title="Press / to add a card here">/</span> : undefined}
          />
          {text.trim() !== "" && <IconButton icon="plus" label={lane.add} onClick={add} />}
        </form>
      )}
    </section>
  );
});

/** Card stacks (Labs): what a card in a lane shows about its stack, all plain values so an unchanged card stays as it was. */
function stackProps(c: CardView, stacks: Stacks, views: ReadonlyMap<string, CardView>, open: ReadonlySet<string>, dragTop: string | null, readonly: boolean) {
  const facts = stackFacts(c, stacks.piles.get(c.id), views);
  const top = stacks.under.get(c.id) ?? c.id;
  return {
    stackMore: facts?.more ?? 0, stackVotes: facts?.votes ?? 0, stackOpen: open.has(c.id), tucked: stacks.under.has(c.id),
    stackable: dragTop !== null && !readonly && top !== dragTop,
  };
}

let laneSeq = 0;

/** Whether a key press belongs to something the person is typing in, so a shortcut must leave it alone. */
function typingIn(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/** Whether the person is part way through writing something: the page must not scroll that field out of sight. */
function writing(): boolean {
  const at = document.activeElement;
  if (!typingIn(at)) return false;
  return (at as HTMLElement).isContentEditable || ((at as HTMLInputElement | HTMLTextAreaElement).value ?? "") !== "";
}

interface LiveBoardState {
  running: boolean;
  liveKind: string | undefined;
  spot: string | null;
  canShow: boolean;
}

function readLiveBoardState(live: LiveSession | null): LiveBoardState {
  const snap = live?.snapshot() ?? null;
  const running = snap?.phase === "live";
  return {
    running,
    liveKind: running ? snap?.state?.kind : undefined,
    spot: running ? snap?.state?.spotlight ?? null : null,
    canShow: running && !!snap?.canControl,
  };
}

/** Subscribes only to the board-relevant slice of a live session so reactions, hands and focus changes do not re-render card lanes. */
function useLiveBoardState(live: LiveSession | null): LiveBoardState {
  const [state, setState] = useState<LiveBoardState>(() => readLiveBoardState(live));
  useEffect(() => {
    const sync = () => {
      const next = readLiveBoardState(live);
      setState((prev) =>
        prev.running === next.running && prev.liveKind === next.liveKind && prev.spot === next.spot && prev.canShow === next.canShow
          ? prev
          : next,
      );
    };
    sync();
    if (!live) return;
    return live.subscribe(sync);
  }, [live]);
  return state;
}

/** The time now, moved on each time the words of `endsView` change: each whole minute before `ends`, then once at it. */
function useEndsNow(ends: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const step = () => {
      const at = Date.now();
      setNow(at);
      const wait = nextEndsTick(ends, at);
      if (wait !== null) t = setTimeout(step, wait);
    };
    step();
    return () => clearTimeout(t);
  }, [ends]);
  return now;
}

/**
 * How much of a scheduled session's time is left, under the live bar: "12 min left" in words, with a slim line that
 * shrinks as the time goes. Under two minutes it says "Almost out of time"; at the end, one calm "Time is up" line.
 * Only a session with an end time (one from the Schedule) has it. A screen reader hears the two changes, not each minute.
 */
function SessionTime({ starts, ends }: { starts: number; ends: number }) {
  const now = useEndsNow(ends);
  const v = endsView(starts, ends, now);
  const at = new Date(ends).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  // Only a change is said: a session joined with little time left shows it, and the status line stays quiet.
  const firstTone = useRef<string | null>(v.tone);
  if (firstTone.current !== null && firstTone.current !== v.tone) firstTone.current = null;
  const say = firstTone.current === null;
  // The minutes cross-fade quietly when they change (once a minute at most), never on the first render.
  const firstText = useRef<string | null>(v.text);
  if (firstText.current !== null && firstText.current !== v.text) firstText.current = null;
  const ticked = firstText.current === null;
  return (
    <div class="session-time" data-tone={v.tone} title={`Planned to end at ${at}`}>
      <span class="session-time-text">{v.tone !== "ok" && <span class="session-time-clock" aria-hidden="true"><Icon name="clock" size={12} /></span>}<span key={v.text} class={ticked ? "session-time-tick" : undefined}>{v.text}</span></span>
      {v.tone !== "up" && (
        <span class="session-time-line" aria-hidden="true"><span style={{ transform: `scaleX(${v.share})` }} /></span>
      )}
      <span class="sr-only" role="status">{!say ? "" : v.tone === "low" ? "Almost out of time" : v.tone === "up" ? "Time is up" : ""}</span>
    </div>
  );
}

/** Beside the live bar while its timer runs: says the last minute once, and marks it so the timer shows it (styles.css). */
function TimerLast({ timer, onSaid }: { timer: { startedAt: number; endsAt: number } | null; onSaid: (text: string) => void }) {
  const [now, setNow] = useState(() => Date.now());
  const { last, next } = timerLast(timer, now);
  // A timer joined in its last minute shows that, and is not read out.
  const was = useRef(last);
  useEffect(() => {
    if (last && !was.current) onSaid(TIMER_LAST_SAID);
    was.current = last;
  }, [last]);
  useEffect(() => {
    if (next === null) return;
    const t = setTimeout(() => setNow(Date.now()), next);
    return () => clearTimeout(t);
  }, [next, now]);
  useEffect(() => { setNow(Date.now()); }, [timer?.startedAt, timer?.endsAt]);
  return <span hidden class="timer-last" data-last={last ? "" : undefined} />;
}

const START_ADDS = "Starting adds a timer, raised hands and reactions.";

// Memo: it follows the live session on its own, so a vote or a lane change on the board does not draw it again.
const LiveHeader = memo(function LiveHeader({ live, opening, onPeople, onStart, onSaid, next, readonly = false, cards = false }: { live: LiveSession; opening: Opening; /** Said in the screen's one status line. */ onSaid: (text: string) => void; /** The board holds cards. */ cards?: boolean; onPeople: () => void; onStart: () => Promise<unknown> | void; /** What the session leads on to, once it has ended. */ next?: NextJobs; readonly?: boolean }) {
  const snap = useLiveSession(live);
  // While a start is in flight the button says "Starting…" with the kit spinner and takes no second press. The two
  // labels share one slot (the unseen one is ::after), so the button keeps its width, and the new one fades in.
  const [starting, setStarting] = useState(false);
  const swapped = useRef(false);
  // Before the start, a board with cards is in use already: the section becomes one slim line. Not while words are being typed, so
  // the field someone is adding the first cards from does not move under them.
  const [slim, setSlim] = useState(cards);
  useLayoutEffect(() => {
    if (!cards) { setSlim(false); return; }
    const settle = () => { if (!typingIn(document.activeElement)) setSlim(true); };
    settle();
    let t: ReturnType<typeof setTimeout> | undefined;
    const left = () => { clearTimeout(t); t = setTimeout(settle, 0); };
    document.addEventListener("focusout", left);
    return () => { clearTimeout(t); document.removeEventListener("focusout", left); };
  }, [cards]);
  // The start section eases in when a running session ends here, not when the page opens on an ended one.
  const lastPhase = useRef<string | null>(null);
  const eased = useRef(false);
  const begin = () => {
    if (starting) return;
    swapped.current = true;
    setStarting(true);
    void Promise.resolve(onStart()).finally(() => setStarting(false));
  };
  if (!snap) return null;
  if (snap.phase === "live") eased.current = false;
  else if (lastPhase.current === "live" && snap.phase === "ended") eased.current = true;
  lastPhase.current = snap.phase;
  const running = snap.phase === "live" && snap.state !== null, line = slim && snap.phase === "idle";
  return (
    <>
      <LiveBar session={live} kindLabels={KIND_LABEL} showEnded onPeople={onPeople} />
      {running && <TimerLast timer={snap.state?.timer ?? null} onSaid={onSaid} />}
      {running && opening.starts !== undefined && opening.ends !== undefined && (
        <SessionTime starts={opening.starts} ends={opening.ends} />
      )}
      {/* After the end, someone who cannot start again already reads that in the bar's ended row. */}
      {snap.phase !== "live" && (snap.phase === "idle" || snap.canStart) && (
        <section class={`start${eased.current ? " start-in" : ""}${line ? " slim" : ""}`} aria-label="Start the session">
          <div>
            <strong>{snap.phase === "ended" ? "This session has ended." : "This session has not started."}</strong>
            {(!line || !snap.canStart) && <span class="muted">
              {/* Someone sent a link before the start learns who starts it, and what they can do meanwhile. */}
              {!snap.canStart ? (readonly || line ? "The host starts it." : "The host starts it. You can add cards while you wait.")
                : snap.phase === "ended" ? "The cards and the recap stay here."
                : START_ADDS}
            </span>}
          </div>
          {/* Once it has ended, What next leads on; starting again is there, and quieter. */}
          {snap.canStart && (() => {
            const idleLabel = snap.phase === "ended" ? "Start again" : "Start session";
            const label = starting ? "Starting…" : idleLabel;
            return (
              <Button size={line ? "sm" : undefined} title={line ? START_ADDS : undefined} kind={line || (snap.phase === "ended" && next) ? undefined : "primary"} class="start-now" busy={starting} disabled={starting} onClick={begin}>
                <span class="start-go-icon" aria-hidden="true">{starting ? <Spinner size={14} color="currentColor" /> : <Icon name="play" size={14} />}</span>
                <span class="start-go-words" data-alt={starting ? idleLabel : "Starting…"}>
                  <span key={label} class={swapped.current ? "swap" : undefined}>{label}</span>
                </span>
              </Button>
            );
          })()}
          {snap.phase === "ended" && next && <WhatNext jobs={next} />}
        </section>
      )}
    </>
  );
});

interface StageView { id: string; text: string; lane: string; by: string }

/** The label over the card on screen, on the stage and in Full view; the card menu says "Put on screen" and "Take off screen". */
export const STAGE_LABEL = "On screen for everyone";
/** The Full view button's hint: what it does and its key. */
export const FULL_VIEW_TITLE = "Show the card on screen big (F)";
/** The line shown when a card leaves Full view while the session is still running, and how long it stays. */
export const OFF_SCREEN_TEXT = "This card is no longer on screen.";
export const OFF_SCREEN_MS = 3000;
const PENDING_TEXT = "This edit is waiting for confirmation. Teammates may still see the previous version.";

/** How big Full view draws a card's text: the shorter the text, the larger the type (styles.css, `.focus-text`). */
export const focusSize = (text: string): "short" | "medium" | "long" => text.length <= 60 ? "short" : text.length <= 200 ? "medium" : "long";

/**
 * True for a moment after `on` turns false, so a mark can fade out instead of vanishing; never under reduced motion,
 * and never for something that was not on to begin with.
 */
function useLeaving(on: boolean): boolean {
  const was = useRef(on);
  const [leaving, setLeaving] = useState(false);
  useLayoutEffect(() => {
    const before = was.current;
    was.current = on;
    if (on) { setLeaving(false); return; }
    if (!before || motionLevel() !== "full") return;
    setLeaving(true);
    const t = setTimeout(() => setLeaving(false), STAGE_EXIT_MS);
    return () => clearTimeout(t);
  }, [on]);
  return leaving && !on;
}

interface StageSwap { id: string; text: string; pending: boolean }

/**
 * The old text fading out under the new one on the stage: only a picture. It goes by itself when the fade is over and
 * then tells the stage. The stage itself never renders for a swap: each render of its own left a copy of its elements
 * behind that kept the card that had been on screen in memory after it left (about 6 DOM nodes a swap, measured).
 */
function StageGhost({ text, pending, onDone }: { text: string; pending: boolean; onDone: () => void }) {
  const [on, setOn] = useState(true);
  const done = useRef(onDone);
  done.current = onDone;
  useLayoutEffect(() => {
    const t = setTimeout(() => setOn(false), STAGE_SWAP_MS);
    return () => clearTimeout(t);
  }, []);
  useLayoutEffect(() => { if (!on) done.current(); }, [on]);
  return on ? <p class={`stage-text from${pending ? " pending" : ""}`} aria-hidden="true">{text}</p> : null;
}

/**
 * The card on screen for everyone: the moment the room looks at together. The stage settles in when a card is first
 * put on screen; when the host puts another card there, the old text fades out under the new one in the same box, and
 * the box eases to the new height: a longer card opens it at once, under the cross-fade; a shorter one keeps it until
 * the old text has gone (`.stage[data-settling]`, an attribute, which a render never wipes). Under reduced motion the
 * new card is simply there.
 */
function Stage({ view, pending, canShow, onTakeOff, onFull, box }: {
  view: StageView; pending: boolean; canShow: boolean; onTakeOff: () => void; onFull: () => void; box?: { current: HTMLElement | null };
}) {
  const own = useRef<HTMLElement | null>(null);
  const last = useRef({ view, pending, height: null as number | null });
  // The card that was there, chosen as the new one is drawn (StageGhost draws it; `.swapping` is set on the element).
  const swap = useRef<StageSwap | null>(null);
  if (last.current.view.id !== view.id) {
    const was = last.current;
    swap.current = motionLevel() === "full" ? { id: view.id, text: was.pending ? PENDING_TEXT : was.view.text, pending: was.pending } : null;
  }
  // The box's height is held and eased here, on the element itself, never through a render: `held` is set while this
  // manages it (a swap playing or its ease), and `settle` is the timer that lets go once the ease is over.
  const held = useRef<number | null>(null);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const letGo = () => {
    const el = own.current;
    if (settle.current !== null) { clearTimeout(settle.current); settle.current = null; }
    held.current = null;
    if (!el) return;
    el.style.height = "";
    delete el.dataset.settling;
    last.current = { ...last.current, height: Math.round(el.offsetHeight) || null };
  };
  useEffect(() => letGo, []);
  // The box also changes height without a render of its own (the window or the board beside it resizes, a font loads),
  // so its resting height is followed as it changes; a swap reads it before this hears of the new card's height.
  useEffect(() => {
    const el = own.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(() => { if (held.current === null) last.current = { ...last.current, height: Math.round(el.offsetHeight) || null }; });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const before = last.current;
    if (before.view.id === view.id) return;
    const el = own.current;
    if (motionLevel() !== "full" || !el) { el?.classList.remove("swapping"); letGo(); return; }
    // Mid-swap or mid-ease, the box is as tall as it looks now; at rest, as tall as it was before this card came.
    const hold = held.current !== null ? el.offsetHeight : before.height;
    if (settle.current !== null) { clearTimeout(settle.current); settle.current = null; }
    delete el.dataset.settling;
    el.style.height = "";
    const next = el.offsetHeight;
    held.current = hold ?? next;
    if (hold) {
      el.style.height = `${hold}px`;
      // A longer card eases the box open at once, under the cross-fade; a shorter one keeps the box until it is over.
      if (next > hold) { void el.offsetHeight; el.dataset.settling = ""; el.style.height = `${next}px`; }
    }
    el.classList.add("swapping");
  }, [view.id]);
  // The swap is over: from the height it has now, the box eases to the new text's own height, then lets go of it.
  const swapOver = () => {
    const el = own.current;
    el?.classList.remove("swapping");
    if (held.current === null || !el) return;
    const from = el.offsetHeight;
    delete el.dataset.settling;
    el.style.height = "";
    const to = el.offsetHeight;
    if (Math.abs(to - from) < 1) { letGo(); return; }
    el.style.height = `${from}px`;
    void el.offsetHeight;
    el.dataset.settling = "";
    el.style.height = `${to}px`;
    settle.current = setTimeout(letGo, STAGE_SWAP_MS);
  };
  // Remembered after every paint at rest, so a swap knows how tall the box was just before it (offsetHeight leaves out
  // the entrance's scale).
  useLayoutEffect(() => {
    const h = held.current === null ? own.current?.offsetHeight : undefined;
    last.current = { view, pending, height: h ? Math.round(h) : held.current === null ? null : last.current.height };
  });
  const ref = (el: HTMLElement | null) => { own.current = el; if (box) box.current = el; };
  return (
    <section
      ref={ref} class="stage"
      aria-label={pending ? `${STAGE_LABEL}, edit waiting for confirmation` : STAGE_LABEL}
    >
      <span class="stage-label"><Icon name="eye" size={12} />{STAGE_LABEL}</span>
      <div class="stage-swap">
        {/* Keyed by the card, so the new text fades in over the old one, which fades out and is only a picture. */}
        <p key={view.id} class={`stage-text${pending ? " pending" : ""}`}>{pending ? PENDING_TEXT : view.text}</p>
        {swap.current?.id === view.id && <StageGhost key={`from-${view.id}`} text={swap.current.text} pending={swap.current.pending} onDone={swapOver} />}
      </div>
      {!pending && <span key={view.id} class="muted stage-meta">{view.lane} · {view.by}</span>}
      <span class="stage-actions">
        <Button size="sm" icon="window" class="stage-full" title={FULL_VIEW_TITLE} haspopup="dialog" onClick={onFull}>Full view</Button>
        {canShow && <Button size="sm" icon="eyeoff" onClick={onTakeOff}>Take off screen</Button>}
      </span>
    </section>
  );
}

/** What Full view shows of a card on screen: the label, its text sized to its length, and its lane and author. */
function FocusFace({ view, pending }: { view: StageView; pending: boolean }) {
  return <>
    <span class="stage-label"><Icon name="eye" size={14} />{STAGE_LABEL}</span>
    {pending ? <p class="focus-text pending">{PENDING_TEXT}</p> : <p class={`focus-text ${focusSize(view.text)}`}>{view.text}</p>}
    <span class="muted focus-meta">{view.lane} · {view.by}</span>
  </>;
}

/** A picture of the card that was in Full view, fading out under the next one; it goes by itself (see StageGhost). */
function FocusGhost({ view, pending }: { view: StageView; pending: boolean }) {
  const [on, setOn] = useState(true);
  useLayoutEffect(() => {
    const t = setTimeout(() => setOn(false), STAGE_SWAP_MS);
    return () => clearTimeout(t);
  }, []);
  return on ? <div class="focus-swap from" aria-hidden="true"><FocusFace view={view} pending={pending} /></div> : null;
}

/**
 * Full view: the card on screen, drawn big over the whole window for people who want to read it from afar. It follows
 * the host: another card put on screen settles in here the way it does on the stage, and Session closes it when the
 * card goes off screen. Voting works as on the card itself, and only where the board can be written to.
 */
function FocusView({ view, card, pending, readonly, onVote, onClose, veiled = false, spent }: {
  view: StageView; card: CardView | undefined; pending: boolean; readonly: boolean; onVote: (c: CardView) => void; onClose: () => void; veiled?: boolean; spent?: string;
}) {
  const votes = veiled ? "votes hidden" : voteCount(card?.votes ?? 0);
  const held = spent !== undefined && card !== undefined && !card.mine && !readonly;
  const short = oneLine(view.text, 40);
  // Another card put on screen cross-fades in over the last one, as on the stage, so the big text never blinks out.
  // As on the stage, the picture of the last one goes by itself (FocusGhost): Full view never renders for a swap.
  const last = useRef({ view, pending });
  const from = useRef<{ id: string; view: StageView; pending: boolean } | null>(null);
  if (last.current.view.id !== view.id) from.current = motionLevel() === "full" ? { id: view.id, ...last.current } : null;
  useLayoutEffect(() => { last.current = { view, pending }; });
  const swapping = from.current?.id === view.id ? from.current : null;
  // A different card has a different vote control. If the old one had the keyboard right
  // before removal, keep it in this dialog without arming the replacement vote.
  const voteButton = useRef<HTMLButtonElement | null>(null);
  const votePanel = useRef<HTMLElement | null>(null);
  const bindVote = useCallback((button: HTMLButtonElement | null) => {
    const previous = voteButton.current;
    if (!button && previous && previous.ownerDocument.hasFocus() && previous.ownerDocument.activeElement === previous) {
      votePanel.current = previous.closest<HTMLElement>('[role="dialog"]');
    }
    voteButton.current = button;
  }, []);
  useLayoutEffect(() => {
    const panel = votePanel.current;
    votePanel.current = null;
    if (panel?.isConnected && panel.ownerDocument.hasFocus() && panel.ownerDocument.activeElement === panel.ownerDocument.body) {
      panel.focus({ preventScroll: true });
    }
  });
  return (
    <Dialog
      label="Full view of the card on screen" class="creative-focus" onClose={onClose}
      footer={<>
        {card && (
          <button
            key={view.id} ref={bindVote} type="button" class={`vote focus-vote${held ? " spent" : ""}`} aria-pressed={card.mine} disabled={readonly} aria-disabled={held ? "true" : undefined}
            aria-label={`${card.mine ? "Take back your vote for" : "Vote for"} ${short}, ${votes}`}
            title={held ? spent : veiled ? (card.mine ? "You voted for this card. Votes are hidden until they are shown." : "Votes are hidden until they are shown") : card.voters.length ? `Voted by ${card.voters.join(", ")}` : readonly ? "No votes yet" : "Vote for this card"}
            aria-description={held ? spent : votedBy(card.voters) || undefined}
            onClick={() => onVote(card)}
          >
            <Icon name="up" size={14} />{veiled ? <span class="vote-n vote-veil">{card.mine ? "Voted" : <span class="sr-only">Hidden</span>}</span> : <span class="vote-n">{card.votes}</span>}
          </button>
        )}
        <span class="grow" />
        <Button onClick={onClose} title="Close Full view (Esc or F)">Close</Button>
      </>}
    >
      <div class="focus-body" aria-live="polite">
        {/* Keyed by the card, so another card put on screen fades in afresh over a picture of the last one. */}
        <div key={view.id} class={`focus-swap${swapping ? " in" : ""}`}><FocusFace view={view} pending={pending} /></div>
        {swapping && <FocusGhost key={`from-${view.id}`} view={swapping.view} pending={swapping.pending} />}
      </div>
    </Dialog>
  );
}

/** How long a board may take to load before placeholder lanes show: a fast load never flashes them. */
export const SKELETON_DELAY_MS = 250;
export const OFFLINE_TEXT = "You are offline. Changes are kept on this device and sent when you are back online.";
const OFFLINE_VIEW_TEXT = "You are offline. This view may not include teammates’ latest changes.";

/** True once `on` has held for `ms` without a break; false again as soon as it stops. */
function useLate(on: boolean, ms: number): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    setLate(false);
    if (!on) return;
    const t = setTimeout(() => setLate(true), ms);
    return () => clearTimeout(t);
  }, [on, ms]);
  return on && late;
}

/** Three quiet lane shapes while the board loads. Only a picture: the status line beside it says what is happening. */
function BoardSkeleton() {
  return (
    <>
      {[0, 1, 2].map((i) => (
        <div key={i} class="lane-skel" aria-hidden="true">
          <span class="skel-bar head" />
          <span class="skel-bar" />
          <span class="skel-bar" />
          <span class="skel-bar short" />
        </div>
      ))}
    </>
  );
}

/**
 * The card that was just taken off screen, drawn once more while it leaves. It is only a picture: hidden from assistive
 * technology, with nothing to press, and only when motion is on in full.
 */
function useStageExit(view: StageView | null): StageView | null {
  const last = useRef<StageView | null>(null);
  const [leaving, setLeaving] = useState<StageView | null>(null);
  const id = view?.id ?? null;
  useLayoutEffect(() => {
    const was = last.current;
    if (id !== null) { setLeaving(null); return; }
    last.current = null;
    if (was === null || motionLevel() !== "full") return;
    setLeaving(was);
    const t = setTimeout(() => setLeaving(null), STAGE_EXIT_MS);
    return () => clearTimeout(t);
  }, [id]);
  if (view) last.current = view;
  return leaving;
}

/** For the away summary, read what is still fresh on return and apply the same person-level projection as the visible stack. */
function SessionDoorway({ room, peers, onOverflow }: { room: Room<Item>; peers: CollabPeerLike[]; onOverflow: () => void }) {
  const returnSource = useMemo(() => ({
    freshPresence: () => sessionPeople(room.freshPresence?.() ?? room.presence()),
  }), [room]);
  const door = useDoorway(peers, { returnSource });
  return <DoorwayStack door={door} onOverflow={onOverflow} />;
}

/** How long a "Could not copy" line stays by the recap's Copy as text before it goes quiet again. */
export const RECAP_SAID_MS = 4000;
/** How long the Copy as text button reads "Copied" after a copy. */
export const RECAP_COPIED_MS = 1500;
/** How many recap rows come in one after the other; the rest come in with the last of them. */
export const RECAP_STAGGER_ROWS = 6;
/** Where the recap remembers, for each session on this device, that it already opened itself at the end. */
export const recapShownKey = (session: string): string => `creative.recap.shown.${session}`;
const recapShown = new Set<string>();

/** Whether the live session has ended: "again" when this person could start it again, and so sees that section, else "over". */
function useLiveEnded(live: LiveSession | null): "over" | "again" | null {
  const read = (): "over" | "again" | null => { const s = live?.snapshot(); return s?.phase !== "ended" ? null : s.canStart ? "again" : "over"; };
  const [ended, setEnded] = useState(read);
  useEffect(() => {
    const sync = () => setEnded(read());
    sync();
    if (!live) return;
    return live.subscribe(sync);
  }, [live]);
  return ended;
}

/** Opens the recap once per session for this person when it ends; false while it should not, or already did. */
function firstEnd(session: string): boolean {
  const key = recapShownKey(session);
  if (recapShown.has(key)) return false;
  recapShown.add(key);
  if (onDevice.getItem(key)) return false;
  onDevice.setItem(key, "1");
  return true;
}

/** A recap number: the number itself is the text; styles.css counts it up from 0 on screen only (`.recap-n`). */
const RecapN = ({ n }: { n: number }) => <span class="recap-n" style={{ "--recap-to": n } as JSX.CSSProperties}><span>{n}</span></span>;
const rowIn = (i: number) => ({ "--i": Math.min(i, RECAP_STAGGER_ROWS - 1) } as JSX.CSSProperties);

/**
 * What the session came to, folded under the board: cards per lane, the cards with the most votes and the total, with
 * one action that copies it as text. It reads the board only, so it works the same for someone who can only look.
 * When the session ends it opens itself once, without taking the keyboard from someone who is busy elsewhere.
 */
/** `arrive`: the board was empty on this screen, so the recap row eases in under the board with its first card instead of
 *  pushing the lanes up at once; a board that opens with cards shows it as it is. */
/** One card in the recap: words, app source where applicable, where its task stands, label, lane (when asked) and votes. */
function RecapLine({ c, lane = false, veiled = false, taken, task }: { c: RecapCard; lane?: boolean; veiled?: boolean; taken?: string; task?: TaskOutcome }) {
  return <>
    <span class="recap-text">{c.text}</span>
    {(c.origin || taken || task || c.label || lane || (!veiled && c.votes > 0)) && <span class="recap-meta muted">
      {c.origin && <span class="recap-origin">{c.origin}</span>}
      {taken && <span class="recap-origin">Taken up in {taken}</span>}
      {task && <span class="recap-task" data-done={task.done ? "" : undefined}><Icon name={task.done ? "check" : TASK_ICON} size={12} />{task.words}</span>}
      {c.label && <span class="label-chip" data-label={c.label}><Icon name={LABEL_ICON[c.label]} size={12} />{LABEL_TEXT[c.label]}</span>}
      {lane && <span>{c.lane}{!veiled && c.votes > 0 ? " · " : ""}</span>}
      {!veiled && c.votes > 0 && <span class="recap-votes"><RecapN n={c.votes} />{c.votes === 1 ? " vote" : " votes"}</span>}
    </span>}
    {c.answers && <ul class="recap-answers">{c.answers.map((a, i) => <li key={i}>{a}</li>)}</ul>}
  </>;
}

/** What Save as file says for a moment: the file is handed to the downloads, or this frame refused it. */
export const SAVED_FILE = "Sent to your downloads";
export const SAVE_FAILED = "Could not save a file here. Copy the summary instead.";

const NO_AWARDS: readonly Award[] = [];
const NO_SENT: readonly Came[] = [];
const NO_OUTCOMES: Outcomes = new Map();

const RecapPanel = memo(function RecapPanel({ recap, canCopy, onCopy, onCopyLane, onSave, next, ended = false, session, arrive = false, offline = false, veiled = false, awards = NO_AWARDS, themes = NO_THEMES, taken = NO_AWAY, tasks = NO_OUTCOMES, onTasks = null, sentOn = NO_SENT, onSentOpen, canVote = false }: {
  recap: Recap; canCopy: boolean; onCopy: () => Promise<boolean | null>;
  /** Copies one lane alone, answering as `onCopy` does. */
  onCopyLane?: (lane: string) => Promise<boolean | null>; onSave?: () => boolean; ended?: boolean; session: string; arrive?: boolean; offline?: boolean; veiled?: boolean;
  /** What the session leads on to (WhatNext.tsx); absent while that is offered beside Start again. */
  next?: NextJobs;
  /** The Board tasks this session is on (OnTasks.tsx); null shows nothing. */
  onTasks?: OnBoard | null;
  /** What this person sent on from here (RecapSent.tsx), and opening the app it went to. */
  sentOn?: readonly Came[]; onSentOpen?: (app: string) => void;
  /** Card reactions (Labs): each reaction's clear favourite, as small awards under the votes. None while votes are hidden. */
  awards?: readonly Award[];
  /** Card stacks (Labs): the board's stacks as themes, the ones with the most votes first. */
  themes?: readonly Theme[];
  /** Carry on from last time: the title of the later session that took an action up, by card. */
  taken?: ReadonlyMap<string, string>;
  /** Where the tasks these cards became stand on the Board (taskOutcome.ts), by card. */
  tasks?: Outcomes;
  /** The person can still vote here: with no votes yet, the recap says how in one line. */
  canVote?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [arriving, setArriving] = useState(() => arrive && motionLevel() === "full");
  const [said, setSaid] = useState<{ ok: boolean; text: string; copy: boolean; lane?: string } | null>(null);
  const [copiedWidth, setCopiedWidth] = useState<number | null>(null);
  /** Lanes whose cards are all shown, past the first RECAP_LANE_CARDS. */
  const [whole, setWhole] = useState<ReadonlySet<string>>(NONE);
  const toggleWhole = (lane: string) => setWhole((was) => {
    const next = new Set(was);
    if (!next.delete(lane)) next.add(lane);
    return next;
  });
  const toggleRef = useRef<HTMLButtonElement>(null);
  const colsRef = useRef<HTMLDivElement>(null);
  const copyRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => { setSaid(null); setCopiedWidth(null); }, said.ok ? RECAP_COPIED_MS : RECAP_SAID_MS);
    return () => clearTimeout(t);
  }, [said]);
  // Opened for the end below the fold (a phone, where it sits under the board and People), the recap is brought into
  // sight once it has opened, so the end shows what the session came to; never past a card being written.
  const reveal = useRef(false);
  const showRecap = () => {
    if (!reveal.current) return;
    reveal.current = false;
    const box = toggleRef.current?.closest<HTMLElement>("section.recap");
    if (!box || writing()) return;
    const r = box.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) box.scrollIntoView?.({ block: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
  };
  useEffect(() => {
    if (!ended || !firstEnd(session)) return;
    reveal.current = true;
    setOpen(true);
    // Only a keyboard that is nowhere in particular comes to the recap; a field being typed in keeps it.
    const at = document.activeElement;
    if (!at || at === document.body) toggleRef.current?.focus({ preventScroll: true });
  }, [ended, session]);
  // Under reduced motion the recap opens at once; otherwise it is brought into sight when its opening is over.
  useEffect(() => { if (open && motionLevel() !== "full") showRecap(); }, [open]);
  const copy = async () => {
    setSaid(null);
    setCopiedWidth(null);
    const cols = colsRef.current;
    if (!cols) return;
    const doc = cols.ownerDocument;
    const focus = doc.activeElement;
    const selectHere = focus === doc.body || copyRef.current?.contains(focus);
    const width = copyRef.current?.querySelector("button")?.offsetWidth ?? 0;
    const ok = await onCopy();
    if (ok === null || colsRef.current !== cols) return;
    if (ok) setCopiedWidth(width > 0 ? width : null);
    else if (selectHere && doc.hasFocus() && !frameHidden(doc) && doc.activeElement === focus) {
      // Help the person copy the recap, without replacing a newer selection or editor's keyboard.
      const selection = doc.getSelection();
      try { if (selection?.isCollapsed) selection.selectAllChildren(cols); } catch { /* no selection here */ }
    }
    setSaid({ ok, text: ok ? "Copied" : "Could not copy. Select the text instead.", copy: true });
  };
  const copyLane = async (lane: string, title: string) => {
    if (!onCopyLane) return;
    const cols = colsRef.current;
    setSaid(null);
    setCopiedWidth(null);
    const ok = await onCopyLane(lane);
    if (ok === null || !cols || colsRef.current !== cols) return;
    setSaid({ ok, text: ok ? `Copied ${title}` : "Could not copy. Select the text instead.", copy: false, lane });
  };
  const save = () => {
    if (!onSave) return;
    const ok = onSave();
    setCopiedWidth(null);
    setSaid({ ok, text: ok ? SAVED_FILE : SAVE_FAILED, copy: false });
  };
  const copied = !!said?.ok && said.copy, came = outcomeLine(tasks);
  // Rows come in one after another: the top cards first, then each lane's.
  let row = 0;
  return (
    <section class={`recap${open ? " open" : ""}${arriving ? " arrive" : ""}`} aria-label="Recap"
      onAnimationEnd={(e) => { if (e.target === e.currentTarget && e.animationName === "creative-recap-in") setArriving(false); }}>
      <button ref={toggleRef} type="button" class="recap-toggle" aria-expanded={open} aria-controls="creative-recap" title={open ? "Hide the recap" : "Show the recap"} onClick={() => { reveal.current = false; setOpen(!open); }}>
        <Icon name="right" size={12} />
        <span class="recap-name">Recap</span>
        <span class="muted">{tallyOf(recap)}</span>
      </button>
      {open && (
        <div class="recap-body" id="creative-recap" onAnimationEnd={(e) => { if (e.target === e.currentTarget) showRecap(); }}>
          <div class="recap-inner">
            {offline && <p class="muted" role="note">Offline. This recap may not include teammates’ latest changes.</p>}
            {came && <p class="muted recap-came">{came}</p>}
            {onSentOpen && <RecapSent came={sentOn} onOpen={onSentOpen} />}
            <div class="recap-cols" ref={colsRef}>
              <div class="recap-picks">
                <h3>Most votes</h3>
                {veiled ? <p class="muted">{VOTES_HIDDEN}</p> : recap.top.length === 0 ? <>
                  <p class="muted">No votes yet.</p>
                  {canVote && <p class="muted recap-nudge">Press <span class="recap-nudge-vote" aria-hidden="true"><Icon name="up" size={12} /></span><span class="sr-only">Vote</span> on the cards you like most.</p>}
                </> : (
                  <ol class="recap-top">
                    {recap.top.map((c) => <li key={c.id} style={rowIn(row++)}><RecapLine c={c} lane taken={taken.get(c.id)} task={tasks.get(c.id)} /></li>)}
                  </ol>
                )}
                {!veiled && awards.length > 0 && <>
                  <h3 class="recap-awards-head">Reactions</h3>
                  <ul class="recap-awards">
                    {awards.map((a) => (
                      <li key={a.kind} class="recap-award" style={rowIn(row++)}>
                        <span class="recap-award-mark" aria-hidden="true">{LIVE_REACTION_MARKS[a.kind].glyph}</span>
                        <span class="recap-award-body">
                          <span class="recap-award-title">{AWARD_TITLE[a.kind]}</span>
                          <span class="recap-text">{a.text}</span>
                          <span class="recap-award-n muted">{peopleCount(a.count)}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </>}
                {themes.length > 0 && <>
                  <h3 class="recap-awards-head">Themes</h3>
                  <ul class="recap-themes">
                    {themes.map((t) => (
                      <li key={t.top} class="recap-theme" style={rowIn(row++)}>
                        <span class="recap-theme-mark" aria-hidden="true"><Icon name="layers" size={14} /></span>
                        <span class="recap-award-body">
                          <span class="recap-text">{t.name}</span>
                          <span class="recap-award-n muted">{`${t.lane}, ${cardCount(t.cards)}${veiled ? "" : `, ${voteCount(t.votes)}`}`}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </>}
              </div>
              <div class="recap-lanes-wrap">
                <h3>By lane</h3>
                <div class="recap-lanes">
                  {recap.groups.map((g) => {
                    const rest = g.cards.length - RECAP_LANE_CARDS, all = whole.has(g.id);
                    return (
                    <section key={g.id} class="recap-group" aria-label={g.title} style={rowIn(row++)}>
                      <div class="recap-group-head">
                        <h4><span>{g.title}</span><span class="muted recap-group-n">{cardCount(recap.lanes.find((l) => l.id === g.id)?.cards ?? 0)}</span></h4>
                        {/* One lane alone: a meeting's actions for a message, without the rest of the summary. */}
                        {canCopy && onCopyLane && g.cards.length > 0 && (
                          <IconButton icon={said?.ok && said.lane === g.id ? "check" : "copy"} size={14} label={`Copy ${g.title}`} onClick={() => { void copyLane(g.id, g.title); }} />
                        )}
                      </div>
                      {g.cards.length > 0 && (
                        <ol class="recap-items">{(all ? g.cards : g.cards.slice(0, RECAP_LANE_CARDS)).map((c) => <li key={c.id} class="recap-item"><RecapLine c={c} veiled={veiled} taken={taken.get(c.id)} task={tasks.get(c.id)} /></li>)}</ol>
                      )}
                      {/* The rest of a long lane opens in place; the button stays put, so the keyboard stays with it. */}
                      {rest > 0 && (
                        <button type="button" class="card-text-toggle recap-more" aria-expanded={all} aria-label={all ? `Show fewer cards in ${g.title}` : `Show ${rest} more in ${g.title}`} onClick={() => toggleWhole(g.id)}>
                          {all ? "Show fewer" : `Show ${rest} more`}
                        </button>
                      )}
                    </section>
                    );
                  })}
                </div>
              </div>
            </div>
            <div class="recap-foot">
              <span class="muted">{veiled ? "Votes hidden" : <><RecapN n={recap.votes} />{recap.votes === 1 ? " vote in all" : " votes in all"}</>}</span>
              {onTasks && <OnTasksChip on={onTasks} up />}
              <span class="grow" />
              <span class={`recap-said${said && !said.ok ? " bad" : ""}${copied ? " sr-only" : ""}`} role="status">
                {said ? said.text : ""}
              </span>
              {canCopy && (
                <span class="recap-copy" ref={copyRef}>
                  <Button size="sm" icon={copied ? "check" : "copy"} style={copied && copiedWidth ? { minWidth: `${copiedWidth}px` } : undefined} onClick={() => { void copy(); }}>
                    {copied ? "Copied" : "Copy summary"}
                  </Button>
                </span>
              )}
              {canCopy && next && <WhatNext foot jobs={{ ...next, save: onSave && save }} />}
            </div>
          </div>
        </div>
      )}
    </section>
  );
});

// The parts around the board that follow their own data (the people here, reactions, the title, the
// people list), drawn again only when what they are given changes: the board re-renders on every vote and lane change.
const SessionTitleM = memo(SessionTitle);
const PeopleHereM = memo(PeopleHere);
const ReactionFloatM = memo(ReactionFloat);
const ReconnectingM = memo(Reconnecting);
const StatusPill = memo(CollabStatusPill);
const PeopleList = memo(LivePeople);

/** What the session's Voting row says beside its name: the limit and whether votes are hidden, nothing when voting is free. */
export function rulesSummary(rules: VoteRules): string | undefined {
  const parts = [rules.votes > 0 ? budgetText(rules.votes) : "", rules.hidden ? "hidden" : ""].filter(Boolean);
  return parts.length ? parts.join(", ") : undefined;
}

/**
 * Catch up (Labs): one quiet line over the board with the faces of who added things, what came in since this person
 * was last here, and a button that walks through those cards one at a time ("Show me", "Next (2 of 3)", "Done").
 */
function CatchUpLine({ caught, steps, walked, hues, onStep, onClose }: { caught: CatchUp; steps: number; walked: number; hues: ReadonlyMap<string, number>; onStep: () => void; onClose: () => void }) {
  const faces = facesOf(caught.people, hues);
  return (
    <section class="catch-up" aria-label={CATCH_UP_LABEL}>
      {faces.length > 0 && (
        // The names are in the sentence beside them; these are only pictures of them.
        <span class="catch-faces" aria-hidden="true">
          {faces.map((f) => <span key={f.name} class="catch-face" data-peer-hue={f.hue}>{f.initials}</span>)}
        </span>
      )}
      <span class="catch-text">{catchUpText(caught)}</span>
      <span class="catch-actions">
        <Button size="sm" icon={walked >= steps ? "check" : "right"} onClick={onStep}>{stepLabel(walked, steps)}</Button>
        <IconButton icon="x" label="Dismiss" size={14} onClick={onClose} />
      </span>
    </section>
  );
}

/**
 * The voting line near the cards, while the session has a limit or hides its votes: a dot for each vote this person
 * has (filled once given) with "2 votes left" in words, and "Votes are hidden until they are shown." with Show votes
 * for whoever runs it. A vote pressed with none left makes the line say why for a moment.
 */
function VoteMeter({ rules, left, used, canRun, onShow, nudged }: { rules: VoteRules; left: number | null; used: number; canRun: boolean; onShow: () => void; nudged: boolean }) {
  const budget = rules.votes;
  return (
    <div class={`vote-meter${nudged ? " nudged" : ""}`}>
      {left !== null && budget > 0 && (
        <span class="vote-budget">
          <span class="vote-dots" aria-hidden="true">
            {Array.from({ length: budget }, (_, i) => <span key={i} class={i < Math.min(used, budget) ? "vote-dot on" : "vote-dot"} />)}
          </span>
          <span key={nudged ? "why" : "left"} class="vote-left">{nudged ? spentText(budget) : votesLeftText(left)}</span>
        </span>
      )}
      {rules.hidden && (
        <span class="vote-hidden muted"><Icon name="eyeoff" size={12} />{VOTES_HIDDEN}</span>
      )}
      {rules.hidden && canRun && <Button size="sm" icon="eye" onClick={onShow}>{SHOW_VOTES}</Button>}
    </div>
  );
}

/** Device-local personal work has no signed-in actor; a shared scope must say whose visit this is. */
function sourceActorIn(scope: ReturnType<typeof mini.collab.scope>, key: string | null): string | undefined {
  if (scope.key !== key) return undefined;
  const id = scope.self?.id;
  return id ? `user:${id}` : scope.kind === "personal" ? "device" : undefined;
}

interface SessionProps {
  opening: Opening;
  onBack: () => void;
  /** Renames the session in the list; absent where the person cannot write. `base` is the title the edit started from. */
  rename?: (title: string, base: string) => Promise<unknown>;
  /** Opened from the list: the screen slides in from the side. */
  enter?: boolean;
  /**
   * Started from another app (Start a session about this, Get feedback in a session; handoff.ts): where it came from, said
   * beside the kind with the way back when there is one, and the starting cards the person kept, added once when the board
   * can take them (then `onSeeded`).
   */
  origin?: { from: string; text: string; cards: readonly string[]; back?: Back; /** Words or a page from any app (sentIn.ts), with its own way back. */ sent?: SentSource; seeds?: readonly SeedCard[] };
  onSeeded?: () => void;
  /** Words or a page sent to Creative while this session was open, which the person put in it: added to that lane in one step, once
   *  the board can take them (then `onBrought`). */
  bring?: { id: string; from: string; lane: string; cards: readonly string[] };
  onBrought?: () => void;
  /**
   * Trail (Labs, trail.ts): the path the work came by, kept with the session on this device. Shown under the title in place of
   * the origin's words, and carried on by Put on a board and Make an app from this.
   */
  trail?: readonly TrailStop[];
  /** What is typed in each lane's add field and not added yet, by `unsentKey`, kept by the app so that leaving the session and
   *  coming back finds the words where they were. Without it, each field starts empty. */
  unsent?: Map<string, string>;
  /** The same for a card being edited: each edit whose words differ from the card's, by `unsentKey` with the card's id. */
  unsaved?: Map<string, CardDraft>;
  /** The sessions listed here, to carry on from the last one of this kind (lastTime.ts). */
  sessions?: readonly { id: string; value: SessionInfo }[];
  /** Said once as the session opens. */
  note?: string;
  /** Once it has ended, the way on to the session after it (nextSession.ts): one to start, or one that is listed to open. */
  onward?: "start" | "open";
  onNext?: () => Promise<void>;
  /** Opens another session of the list, by its id: the one cards were just copied to. */
  onOpenSession?: (session: string) => void;
  /** A link to one card opened the session (landing.ts): that card is shown once, also when this session was open already. */
  land?: { card: string };
  onLanded?: () => void;
}
const NO_SESSIONS: NonNullable<SessionProps["sessions"]> = [];

/** The cards of one step (a pasted list, last time's actions) that nobody has changed or answered since, as writes that take them off. */
function untouched(r: Pick<Room<Item>, "entries" | "get">, made: readonly BroughtCard[], me: string): { ops: { op: "del"; id: string }[]; ids: string[]; kept: number } {
  const entries = r.entries(), ops: { op: "del"; id: string }[] = [], ids: string[] = [];
  let kept = 0;
  for (const { id, card, task } of made) {
    // The link to its task that came with a card is no answer to it; one made here since is.
    const answers = (v: Item | undefined) => v !== undefined && (v.t === "task" ? v.state !== "made" || v.task !== task?.task : v.t !== "card" && "by" in v && v.by?.id !== me);
    const now = r.get(id)?.value;
    if (now?.t !== "card") continue;
    const gone = removalOf(entries, id);
    const answered = gone.some((o) => answers(r.get(o.id)?.value));
    if (answered || now.text !== card.text || now.lane !== card.lane || (now.label ?? null) !== (card.label ?? null)) kept++;
    else { ops.push(...gone); ids.push(id); }
  }
  return { ops, ids, kept };
}

export function Session({ opening, onBack, rename, enter = false, origin, onSeeded, trail, unsent, unsaved, sessions = NO_SESSIONS, note, onward, onNext, onOpenSession, land, onLanded, bring, onBrought }: SessionProps) {
  const { room: openRoom, error } = useRoom<Item>(roomOf(opening.session), validItem);
  // The board follows who is here, not where every pointer is: with a crowd, pointer moves would redraw it all the time.
  // The live session and the play layer take `signalRoom`, which also hands on hands, reactions, waves and notes.
  const room = useMemo(() => (openRoom ? calmPresence(openRoom, "people") : null), [openRoom]);
  const signalRoom = useMemo(() => (openRoom ? calmPresence(openRoom, "signals") : null), [openRoom]);
  const rs = useCollabRoom<Item, unknown>(room);
  // Trail (Labs, trail.ts): this session's room is one Creative can say who is in; the trail asks who is at its earlier stops.
  useEffect(() => (room ? keepOpenRoom(opening.session, room) : undefined), [room, opening.session]);
  const trailHere = useStopsHere(trail, !!trail?.length);
  // The word beside the title follows this person's writes, and the room's own status while offline.
  const waiting = rs.status === "offline" && rs.entries.some((e) => (e as { pending?: boolean }).pending === true);
  const { state: saveState, track } = useSaveState(rs.status === "offline", waiting);
  // A slow save already says "Saving…" and then "Saved" beside the title; a card's own saved line would say it twice.
  const saveWord = useRef(saveState);
  saveWord.current = saveState;
  const peers = useMemo(() => sessionPeople(rs.peers), [rs.peers]);
  const [live, setLive] = useState<LiveSession | null>(null);
  const [, repaintSpotlight] = useState(0);
  const [order, setOrder] = useState<Order>(() => keptOrder(opening.session));
  // The person's own choice; until they make one, people show while the session runs or someone else is here.
  const [people, setPeople] = useState<boolean | null>(null);
  // "+N" and the raised-hands count show the list and take the keyboard to it (it can be below the board on a phone);
  // Escape in the list hands the keyboard back to what opened it.
  const peopleList = useRef<HTMLElement>(null);
  const peopleFrom = useRef<HTMLElement | null>(null);
  const [peopleAsked, setPeopleAsked] = useState(0);
  const showPeopleList = useCallback(() => {
    peopleFrom.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPeople(true);
    setPeopleAsked((n) => n + 1);
  }, []);
  useEffect(() => {
    const list = peopleList.current;
    if (!peopleAsked || !list) return;
    list.scrollIntoView({ block: "nearest" });
    list.focus({ preventScroll: true });
  }, [peopleAsked]);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [notice, setNotice] = useState<Notice | null>(() => (note ? { text: note, tone: "ok" } : null));
  // Doorway (Labs): Creative's own `labsDoorway` setting, followed live; off, people come and go as before.
  const [doorway, setDoorway] = useState(() => { try { return doorwayLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  // Pour (Labs): Creative's own `labsPour` setting; on, the hovering Add menu sits at the top of the board (SessionPour.tsx).
  const pourOn = usePourSwitch();
  useEffect(() => { try { return mini.on("settings", (s) => setDoorway(doorwayLab(s))); } catch { return undefined; } }, []);
  // Light up (Labs): Creative's own `labsLightUp` setting, followed live. Dimming the cards without votes is this
  // screen's view only; nobody else's board changes.
  const [lightUp, setLightUp] = useState(() => { try { return lightUpLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setLightUp(lightUpLab(s))); } catch { return undefined; } }, []);
  const [dim, setDim] = useState(false);
  // Fan out from Creative (Labs): Creative's own `labsFanOut` setting, followed live.
  const [fanOut, setFanOut] = useState(() => { try { return fanOutLab(mini.settings); } catch { return false; } });
  useEffect(() => { try { return mini.on("settings", (s) => setFanOut(fanOutLab(s))); } catch { return undefined; } }, []);

  useEffect(() => {
    if (!signalRoom) { setLive(null); return; }
    const s = liveSession(signalRoom);
    setLive(s);
    return () => s.close();
  }, [signalRoom]);
  const { running, liveKind, spot, canShow } = useLiveBoardState(live);
  const over = useLiveEnded(live), ended = over !== null;

  useEffect(() => {
    try { mini.ui.setTitle("Creative", opening.title); } catch { /* a host without titles */ }
  }, [opening.title]);

  const me = room?.scope.self ?? ME;
  // Writing round (Labs, round.ts): Creative's own `labsRound` setting, followed live. While a round is on, the cards other
  // people write in it are left out of this person's board and gather face down at the foot of their lane; off, or once
  // the round is over, every card shows as before.
  const roundLabOn = useRoundLab();
  // Playful sessions (Labs, PlayLayer.tsx): reactions from where people are, combos, a chorus, and waves.
  const playOn = usePlayLab();
  // Play sounds (playSound.ts): off unless turned on in More, kept on this device.
  const [soundsOn, setSoundsOn] = useState(soundOn);
  useEffect(() => onSoundChange(() => setSoundsOn(soundOn())), []);
  // Who is here for the board's group moments (PlayMore.tsx): everyone's id, me included, and their colours (mine null).
  const hereIds = useMemo(() => [...new Set([me.id, ...peers.map((p) => p.id)])], [peers, me.id]);
  const hereHues = useMemo(() => hereIds.map((id) => (id === me.id ? null : peers.find((p) => p.id === id)?.hue ?? null)), [hereIds, peers, me.id]);
  const round = useMemo(() => (roundLabOn ? roundOf(rs.entries) : null), [roundLabOn, rs.entries]);
  const roundLive = useRoundLive(round);
  const down = useMemo(() => (roundLive ? downOf(rs.entries, round, me.id, Date.now()) : NO_DOWN), [roundLive, rs.entries, round, me.id]);
  const entries = useMemo(() => withoutDown(rs.entries, down), [rs.entries, down]);
  const piles = useMemo(() => pilesOf(down), [down]);
  const roundTally = useMemo(() => roundCount(rs.entries, round), [rs.entries, round]);
  // While a session runs, everyone sees the lanes of the kind it was started as.
  const kind: Kind = running && isKind(liveKind) ? liveKind : opening.kind;
  const laneOptions = useMemo<LaneOption[]>(() => LANES[kind].map((l) => ({ value: l.id, label: l.title })), [kind]);
  // Cards and lanes that did not change keep their objects, so a vote or a new card re-renders only what it touched.
  // How the session votes (a limit each, counts hidden until shown), set by whoever runs it.
  const rules = useMemo(() => rulesOf(rs.entries), [rs.entries]);
  const veiled = rules.hidden;
  // While the votes are hidden, the cards keep the order they were written in: an order by votes would give the counts away.
  const byVotes = order === "votes" && !veiled;
  // Occasions (Labs, OccasionLights.tsx): today's occasion on this device, and the group moments it adds to the moment line.
  const occasionsOn = useOccasionsLab();
  const occasion = useOccasion(occasionsOn && room !== null, hereIds.length);
  const laneIds = useMemo(() => LANES[kind].map((l) => l.id), [kind]);
  const occasionMoments = useMemo(() => (occasionsOn
    ? occasionMomentsOf({ entries: rs.entries, lanes: laneIds, here: hereIds, veiled, occasion, yearOf: (at) => localDay(new Date(at), deviceZone()).year })
    : NO_OCCASION_MOMENTS), [occasionsOn, rs.entries, laneIds, hereIds, veiled, occasion]);
  // The order people gave a lane's cards by hand (places.ts), kept in the room's arrangement.
  const lastPlaces = useRef<Places>(NO_PLACES);
  const places = useMemo(() => placesOf(rs.arrangement, lastPlaces.current), [rs.arrangement]);
  lastPlaces.current = places;
  const readBoard = () => arranged(boardOf(entries, kind, me.id), places);
  const lastBoard = useRef<Board | null>(null);
  const board = useMemo(() => {
    const read = arranged(boardOf(entries, kind, me.id, byVotes), places, byVotes);
    return keepViews(lastBoard.current, veiled ? veil(read) : read);
  }, [entries, kind, me.id, byVotes, veiled, places]);
  lastBoard.current = board;
  // Find a card (FindCards.tsx): the lanes show only the cards that match, on this screen alone. The board, the recap and
  // what is copied stay whole.
  const [find, setFind] = useState<CardFind>(NO_FIND);
  const found = useMemo(() => findCards(board, find), [board, find]);
  const counts = useMemo(() => labelCounts(board), [board]);
  const findable = board.cards > FIND_FROM || finding(find);
  const cards = useMemo(() => new Map(board.lanes.flatMap((l) => l.cards.map((c) => [c.id, c] as const))), [board]);
  // One function for every lane, so a change on the board does not draw lanes it did not touch; it reads the board of
  // the commit under way.
  const cardsNow = useRef(cards);
  cardsNow.current = cards;
  const onTheBoard = useCallback((id: string) => cardsNow.current.has(id), []);
  // Card stacks (Labs): Creative's own `labsStacks` setting, followed live. Off, every card stands on its own as before,
  // and stacks made while it was on come back when it is turned on again.
  const [stacksOn, setStacksOn] = useState(() => { try { return stacksLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setStacksOn(stacksLab(s))); } catch { return undefined; } }, []);
  const stacks = useMemo(() => (stacksOn ? stacksOf(entries, board) : undefined), [stacksOn, entries, board]);
  // Session marks (Labs, marks.ts): the header's mark lights a glyph for each card, and this device keeps the count so the
  // list shows the session as full as it was when this person last looked.
  const marksOn = useMarksLab();
  // Invite people (Labs, invite.ts): a button beside the people here, for a shared session only.
  const inviteOn = useInviteLab();
  // Knock first (door.ts): with the lab on I can close my door from the invite sheet; a door someone else closed is
  // honoured either way, so their ask to knock reaches everyone.
  const door = useDoor(live, signalRoom, me.id, inviteOn && !!room && room.scope.kind !== "personal");
  const [inviting, setInviting] = useState(false);
  const loaded = rs.status !== "loading";
  useEffect(() => { if (marksOn && loaded) rememberCards(opening.session, board.cards, Date.now()); }, [marksOn, loaded, opening.session, board.cards]);
  const stacksNow = useRef<Stacks>(NO_STACKS);
  stacksNow.current = stacks ?? NO_STACKS;
  const stackNames = useMemo(() => (stacks ? stackNamesOf(entries, stacks) : undefined), [stacks, entries]);
  // The recap's themes: each stack by its name, with how many cards it holds and their votes.
  const themes = useMemo(() => (stacks ? themesOf(board, stacks, stackNames ?? new Map()) : NO_THEMES), [stacks, stackNames, board]);
  const themesNow = useRef<readonly Theme[]>(NO_THEMES);
  themesNow.current = themes;
  // Which stacks are open, for this person only: opening one shows its cards to you, not to the room.
  const [openStacks, setOpenStacks] = useState<ReadonlySet<string>>(NONE);
  const onStackToggle = useCallback((id: string) => setOpenStacks((was) => {
    const next = new Set(was);
    if (!next.delete(id)) next.add(id);
    return next;
  }), []);
  // The lane can optimistically show my edit, but that view is not what teammates have on their stage.
  const shown = spot !== null && cards.has(spot) ? room?.get(spot) : undefined;
  const shownCard = shown?.value.t === "card" ? shown.value : undefined;
  const shownPending = shown?.pending === true;
  const stageView = useMemo<StageView | null>(
    () => shownCard && spot !== null ? { id: spot, text: shownCard.text, lane: laneOf(shownCard, kind).title, by: writerOf(shownCard) } : null,
    [shownCard, spot, kind],
  );
  const stageLeaving = useStageExit(stageView);
  // Full view of the card on screen. It closes itself when the card goes off screen, with one plain line saying why.
  const [full, setFull] = useState(false);
  const stageId = stageView?.id ?? null;
  const fullOpen = full && stageView !== null;
  /** The cards the host goes through from their phone (livePhone.ts): the board from its first lane on, a pile by its top card. */
  const phoneOrder = useMemo(() => (canShow ? board.lanes.flatMap((l) => (stacks ? laneWithStacks(l.cards, stacks, NONE) : l.cards).map((c) => c.id)) : NO_ORDER), [canShow, board, stacks]);
  const showPeople = people ?? (running || peers.length > 0);
  // The order only matters once a vote could change it; copying needs a card; the people list needs the live layer.
  const sortable = !veiled && (board.votes > 0 || order === "votes");
  const canCopy = () => room !== null && (room.status === "live" || room.status === "offline") && room.capabilities.canRead;
  const copyable = board.cards > 0 && canCopy();
  // The keyboard shortcuts are always there to open, so the session always has its More.
  const hasMenu = room !== null;
  // Whoever runs the session sets how it votes: the host while it runs, else anyone who can write on the board.
  const canRun = room !== null && !rs.readOnly && (!running || canShow);
  const left = rs.readOnly ? null : votesLeft(board, rules);
  const used = votesUsed(board);
  const spent = left === 0 ? spentText(rules.votes) : undefined;
  const onStage = stageId === null ? undefined : cards.get(stageId);
  // Light up: the brightest card sets the scale, and faces take the colour their person has in the header. While the
  // votes are hidden the lights stay off too, since a glow or a face would tell what the counts hide.
  const most = useMemo(() => (lightUp && !veiled ? mostVotes(board.lanes) : undefined), [lightUp, veiled, board]);
  // The same map while nobody's colour changed. Cards only take it while they are lit (their faces wear these colours),
  // so with Light up off, someone coming or going does not draw every card again.
  const huesHeld = useRef<ReadonlyMap<string, number> | null>(null);
  const hues = useMemo(() => (huesHeld.current = sameMapOr(huesHeld.current, huesByName(peers))), [peers]);
  const dimmable = most !== undefined && board.votes > 0;
  const dimmed = dimmable && dim;
  // Fan out (Labs): a build session's To build cards, sent to Builder to be made one app each.
  const toBuild = useMemo(() => (fanOut ? toBuildOf(board, kind) : []), [fanOut, board, kind]);
  // A board with nothing on it yet, once the room has loaded: it offers a few first cards.
  const fresh = board.cards === 0 && rs.status !== "loading" && rs.room === room;
  // The board has been empty on this screen: its first card brings the recap row in (RecapPanel `arrive`).
  const wasEmpty = useRef(false);
  if (fresh) wasEmpty.current = true;
  // Opening the room and reading its cards are one wait for the person: placeholder lanes, only if it takes a while.
  const loading = !error && rs.status === "loading";
  const slowLoad = useLate(loading, SKELETON_DELAY_MS);

  // A card that changes lane, by this person or anyone else, is marked in its new lane for a moment.
  const seenLanes = useRef<{ kind: Kind; board: Board; lanes: Map<string, string> } | null>(null);
  const movedByMe = useRef<string | null>(null);
  const [landed, setLanded] = useState<{ ids: ReadonlySet<string>; follow: string | null }>({ ids: NONE, follow: null });
  useEffect(() => {
    const before = seenLanes.current;
    if (before?.board === board) return;
    seenLanes.current = { kind, board, lanes: lanesOf(board) };
    // A different kind of session lays the cards out again: that is not anyone moving a card.
    if (!before || before.kind !== kind) return;
    const moved = movedCards(before.lanes, board);
    if (moved.length === 0) return;
    const mine = movedByMe.current !== null && moved.includes(movedByMe.current) ? movedByMe.current : null;
    if (mine) movedByMe.current = null;
    setLanded({ ids: new Set(moved), follow: mine });
  }, [board, kind]);
  useEffect(() => {
    if (landed.ids.size === 0) return;
    const t = setTimeout(() => setLanded({ ids: NONE, follow: null }), LANDED_MS);
    return () => clearTimeout(t);
  }, [landed]);

  // A card someone else adds while the person is here is marked "New" for a few seconds. What the room held when it
  // loaded is not new, and neither is a card this person wrote.
  const ready = rs.status !== "loading" && rs.room === room && room !== null;
  // The starting cards a new session from another app came with go into the first lane, once, as the person's own cards.
  const seeded = useRef(false);
  useEffect(() => {
    const cards = origin?.cards ?? [], offered = origin?.seeds ?? [];
    if (seeded.current || (!cards.length && !offered.length) || !ready || !room || rs.readOnly || (rs.status !== "live" && rs.status !== "offline")) return;
    seeded.current = true;
    // Pick the talk up again (Labs, talkAgain.ts): a card whose words the session already has is not added again.
    const seeds = unseenSeeds(offered, rs.entries);
    if (!cards.length && !seeds.length) { onSeeded?.(); return; }
    const [first] = LANES[opening.kind];
    if (first) for (const text of cards) add(first.id, text);
    // Talk over the differences (Labs, talkOver.ts): each card about a part, in the lane such a card starts in.
    const about = LANES[opening.kind].find((l) => l.id === aboutLane(opening.kind));
    if (about) for (const c of seeds) add(about.id, c.text, c.about);
    onSeeded?.();
    setNotice({ tone: "ok", text: seededNotice(cards.length + seeds.length, origin?.from ?? "another app", [...(cards.length && first ? [first.title] : []), ...(seeds.length && about ? [about.title] : [])]) });
  });
  const seenCards = useRef<Set<string> | null>(null);
  const appCardsSeen = useRef(new Map<string, number>());
  const [arrived, setArrived] = useState<ReadonlySet<string>>(NONE);
  const arrivedTimers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => () => { for (const t of arrivedTimers.current) clearTimeout(t); }, []);
  useEffect(() => {
    if (!ready) { seenCards.current = null; return; }
    const before = seenCards.current;
    const ids = cardIdsOf(board);
    if (!before) { seenCards.current = ids; appCardsSeen.current = appCardTimes(board.lanes.flatMap((l) => l.cards)); return; }
    // Every card seen on this screen stays seen: one that comes back (Undo, or a delete that did not go through) is not new.
    // A card Builder's update wrote again (sessionInStep.ts) arrives again.
    const added = [...newCards(before, board, me.id), ...refreshedAppCards(appCardsSeen.current, board.lanes.flatMap((l) => l.cards))];
    for (const id of ids) before.add(id);
    if (added.length === 0) return;
    setArrived((prev) => new Set([...prev, ...added]));
    // Each batch fades on its own clock: later changes to the board must not keep it marked.
    const t = setTimeout(() => {
      arrivedTimers.current.delete(t);
      setArrived((prev) => {
        const next = new Set(prev);
        for (const id of added) next.delete(id);
        return next.size === 0 ? NONE : next;
      });
    }, ARRIVED_MS);
    arrivedTimers.current.add(t);
  }, [board, ready, me.id]);

  useEffect(() => {
    if (!full || stageId !== null) return;
    setFull(false);
    // When the whole session ends, the ended row and the recap say so: the host did not take the card away.
    if (running) setNotice({ text: OFF_SCREEN_TEXT, tone: "ok" });
  }, [full, stageId, running]);
  useEffect(() => {
    if (notice?.text !== OFF_SCREEN_TEXT) return;
    const t = setTimeout(() => setNotice((n) => (n === notice ? null : n)), OFF_SCREEN_MS);
    return () => clearTimeout(t);
  }, [notice]);
  // F opens or closes Full view from anywhere on the session screen: never while typing, with a modifier held, or
  // while another dialog or a menu has the keyboard.
  const hasStage = stageId !== null;
  useEffect(() => {
    if (!hasStage) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== KEYS.full || e.defaultPrevented || e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || typingIn(e.target)) return;
      if (document.querySelector('[role="menu"], [role="dialog"]:not(.creative-focus), [role="alertdialog"]')) return;
      e.preventDefault();
      setFull((f) => !f);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [hasStage]);

  // Cards being edited here, by id (see CardActions.kept).
  const edits = useRef(new Map<string, CardDraft>());
  // Those whose words differ from the card's are kept by the app too (SessionProps.unsaved), so they outlive this screen.
  const keepUnsaved = useCallback((id: string, d: CardDraft | null) => {
    const at = unsentKey(opening.session, id);
    if (d && d.text !== d.base.text) unsaved?.set(at, { base: d.base, text: d.text }); else unsaved?.delete(at);
  }, [unsaved, opening.session]);
  // The edits left unfinished here on an earlier visit, by card.
  const leftHere = useCallback((): [string, CardDraft][] => {
    const here = unsentKey(opening.session, "");
    return [...(unsaved ?? [])].flatMap(([at, d]): [string, CardDraft][] => (at.startsWith(here) ? [[at.slice(here.length), d]] : []));
  }, [unsaved, opening.session]);
  // Cards kept in the lane shown while they are edited, though someone moved them to a lane not shown: id to the lane
  // they are kept in. Closing such an edit draws the board again, so the card goes to its lane.
  const held = useRef(new Map<string, string>());
  const [, letGo] = useState(0);
  // Such a card whose edit was just closed: the keyboard stays in the lane shown rather than waiting for the card's.
  const letGone = useRef(new Set<string>());
  // A change that could not reach the room says so and that it can simply be done again; the board already shows
  // what is really there.
  const failed = useCallback((what: string, of?: string) => (e: unknown) => setNotice({
    text: `${what}: ${explain(e)}${e instanceof CollabError && e.collabCode === "collab_offline" ? " Try again." : ""}`, tone: "error", what, of,
  }), []);
  // The same change made again to the same card (for a vote, either way) puts away the line about its earlier failure.
  const retried = useCallback((of: string, ...what: string[]) => setNotice((n) => (n?.of === of && n.what !== undefined && what.includes(n.what) ? null : n)), []);
  // A deleted card can be put back for a few seconds, votes and all.
  const { offer: undoOffer, offerUndo, undo, drop: dropUndo, hold: holdUndo } = useUndo<Item>(room);
  // Keeping the session in step (Trail, Labs; sessionInStep.ts): what Builder just told this session, offered back as one step.
  useEffect(() => (room ? onSessionTold((t) => {
    if (t.session === opening.session && rawRoom(t.room as object) === rawRoom(room)) offerUndo(room, { text: t.said, items: [], restore: t.undo });
  }) : undefined), [room, opening.session, offerUndo]);
  const renameNow = useRef(rename);
  renameNow.current = rename;
  const renameTo = useMemo(() => rename && ((title: string, base: string) => track(rename(title, base)).then((done) => {
    // Taken back in the same notice as a card. The new title is on the screen already, and is not read out again.
    if (room) offerUndo(room, { text: RENAMED, items: [], failed: RENAME_UNDO_FAILED, restore: async () => {
      if (!renameNow.current) return false;
      screen.current?.querySelector<HTMLElement>(".title-button")?.focus();
      try { await renameNow.current(base, title); return true; }
      catch (e) { if (!(e instanceof CollabConflictError)) throw e; setNotice({ text: RENAME_PASSED, tone: "ok" }); return false; }
    } });
    return done;
  })), [rename, track, room, offerUndo]);
  const renameFailed = useCallback((e: unknown) => failed("The title was not changed")(e), [failed]);
  // `failure`, when given, is the plain line for a call that threw or was refused for no named reason; the call's
  // settlement is returned so a button can show it is busy until then.
  const host = useCallback((p: Promise<{ ok: true } | { ok: false; reason: string }> | undefined, failure?: string) => {
    const shown = (text: string) => setNotice({ text, tone: "error" });
    return p?.then((r) => {
      if (r.ok) return;
      const said = liveRefusalText(r.reason);
      shown(failure && said === liveRefusalText("") ? failure : said);
    }, failure ? () => shown(failure) : undefined);
  }, []);

  // Build an app together (Labs; BuildTogether.tsx): in a build session its stage starts cards about a part, as Trail's sketch does.
  const togetherOn = useTogetherLab() && kind === "build";
  const togetherHere = useRef(togetherOn);
  togetherHere.current = togetherOn;
  const ctxRef = useRef({ room, entries: rs.entries, me, spot, canShow, live, session: opening.session, left, rules, kind });
  ctxRef.current = { room, entries: rs.entries, me, spot, canShow, live, session: opening.session, left, rules, kind };
  const copyRequest = useRef(0);
  useLayoutEffect(() => {
    // A room can lose and regain access without being replaced. An old copy must stay retired.
    const off = room?.subscribe("status", ({ status }) => {
      if (status === "access-removed" || status === "closed") copyRequest.current++;
    });
    return () => { off?.(); copyRequest.current++; };
  }, [room]);

  // Card words written offline that the room only queued: if someone else's change or a delete reaches the portal first,
  // the room reports a conflict after reconnecting, and the words come back as a draft to copy instead of vanishing.
  const heldEdits = useRef(new Map<string, string>());
  const patchCard = useCallback((c: CardView, change: Partial<Pick<Card, "lane" | "text" | "label">>, failure: string) => {
    const r = ctxRef.current.room;
    if (!r) return Promise.resolve(false);
    heldEdits.current.delete(c.id);
    return track(r.patch(c.id, change, c.card)).then(() => {
      if (change.text !== undefined && ctxRef.current.room === r && r.get(c.id)?.pending) heldEdits.current.set(c.id, change.text);
      if (ctxRef.current.room === r) sessionDid(change.lane !== undefined ? "moved cards" : "edited cards");
      retried(c.id, failure); return true;
    }, (e: unknown) => { failed(failure, c.id)(e); return false; }).finally(() => {
      // An unchanged merge receipt clears pending without emitting a card change.
      if (ctxRef.current.room === r && ctxRef.current.spot === c.id) repaintSpotlight(n => n + 1);
    });
  }, [failed, retried, track]);

  // A vote pressed with V is read out once the board shows it: the card keeps focus, so its button's label is not.
  const sayVote = useRef<{ id: string; mine: boolean } | null>(null);
  const [said, setSaid] = useState("");
  useEffect(() => {
    const w = sayVote.current;
    if (!w) return;
    const c = cards.get(w.id);
    if (!c) { sayVote.current = null; return; }
    if (c.mine === w.mine) return;
    sayVote.current = null;
    const votes = c.votes === 1 ? "1 vote" : `${c.votes} votes`;
    setSaid(`${c.mine ? "Voted for" : "Took back your vote for"} ${oneLine(c.card.text, 40)}, ${votes}`);
  }, [cards]);

  // Fan out (Labs): Builder gets the To build cards as lines; once it has them, they move to Building (when this person can
  // change the board). Builder not installed, or the person cancelling the chooser, leaves the board as it was and says why.
  const fanOutToBuilder = async () => {
    const sending = toBuild;
    if (sending.length === 0) return;
    setSaid("");
    let r: { ok: boolean; status?: string } | null = null;
    try { r = await mini.intents.send({ intent: FAN_OUT_INTENT, data: handOffOf(sending, opening.title) }); } catch { r = null; }
    if (!r?.ok) {
      if (r?.status !== "cancelled") setNotice({ text: r?.status === "none" ? "Builder isn't installed, so the cards stayed in To build." : "Builder didn't take the cards, so they stayed in To build.", tone: "error" });
      return;
    }
    const writable = ctxRef.current.room !== null && !ctxRef.current.room.readOnly;
    const moving = writable ? sending.map((l) => cards.get(l.id)).filter((c): c is CardView => c !== undefined && c.card.lane !== BUILDING) : [];
    const moved = moving.length > 0 && (await Promise.all(moving.map((c) => patchCard(c, { lane: BUILDING }, MOVE_FAILED)))).every(Boolean);
    setSaid(sentText(sending.length, moved));
  };

  /** A card the keyboard goes with once its lane is on screen: one just moved, if nothing else has taken the keyboard, or
   *  one moved back by Undo (`sure`), which takes it from wherever the notice left it. */
  const followFocus = useRef<{ id: string; sure?: boolean } | null>(null);
  /** The labels being stepped through on one card, while their Undo is offered: the label it had before the first. */
  const labelRun = useRef<{ id: string; from: Label | null; to: Label | null; offered: () => boolean } | null>(null);
  const laneTitles = useRef(laneOptions);
  laneTitles.current = laneOptions;
  // A vote pressed with none left says why near the cards, and once to a screen reader; the line goes quiet again.
  const [nudge, setNudge] = useState(0);
  useEffect(() => {
    if (!nudge) return;
    const t = setTimeout(() => setNudge(0), RECAP_SAID_MS);
    return () => clearTimeout(t);
  }, [nudge]);
  // Several cards at once (picked.ts, PickedBar.tsx): the ones selected here, and those of them on the board as it is shown.
  const [picks, setPicks] = useState<Picks>(NO_PICKS);
  const pickedNow = useRef<readonly CardView[]>([]);
  const lanesOnScreen = useRef<() => readonly LaneView[]>(() => []);
  /** One change made to several cards, said and taken back as one step. A card someone has changed in the same way since stays. */
  const changeMany = useCallback(<K extends "lane" | "label">(going: readonly CardView[], field: K, to: Card[K], words: { done: string; undone: string; failure: string; undoFailure: string }, outOf: readonly { id: string; value: Item }[] = [],
    placed?: { put: Record<string, number>; was: Record<string, number | null>; first?: CardView }, from?: CardView) => {
    const r = ctxRef.current.room, first = placed?.first ?? from ?? pickedNow.current[0];
    if (!r || r.readOnly || !first || (going.length === 0 && !placed)) return;
    labelRun.current = null;
    setSaid("");
    const offered = offerUndo(r, {
      text: words.done, items: [], said: true,
      restore: async () => {
        let stayed = 0;
        const stays = new Set<string>();
        const back = going.flatMap((c) => {
          const now = r.get(c.id)?.value;
          if (now?.t !== "card" || (now[field] ?? null) !== (to ?? null)) { stayed++; stays.add(c.id); return []; }
          return [patchCard({ ...c, card: now }, { [field]: c.card[field] ?? null }, words.undoFailure)];
        });
        // The places they had, of those still where this step put them.
        if (placed) {
          const now = placesOf(r.arrangement());
          const places = Object.entries(placed.was).filter(([id]) => !stays.has(id) && r.get(id) !== undefined && now.get(id) === placed.put[id]);
          if (places.length > 0) back.push(r.arrange(Object.fromEntries(places.map(([id, v]) => [placeKey(id), v]))).then(() => true));
          else if (going.length === 0) setNotice({ text: PLACE_PASSED, tone: "ok" });
        }
        if (stayed > 0) setNotice({ text: pickedStay(stayed), tone: "ok" });
        if (back.length === 0) return false;
        followFocus.current = { id: first.id, sure: true };
        setSaid("");
        const ok = (await Promise.all(back)).includes(true);
        const loose = outOf.filter((e) => r.get(e.id) === undefined);
        if (loose.length > 0) await r.batch(loose.map((e) => ({ op: "set" as const, id: e.id, value: e.value })));
        if (ok) setSaid(words.undone);
        return ok;
      },
    });
    setNotice((n) => (n?.tone === "ok" || n?.what === words.failure ? null : n));
    const places = placed && Object.keys(placed.put).length > 0 ? [track(r.arrange(Object.fromEntries(Object.entries(placed.put).map(([id, v]) => [placeKey(id), v]))))
      .then(() => true, (e: unknown) => { failed(words.failure)(e); return false; })] : [];
    void Promise.all([...places, ...going.map((c) => patchCard(c, { [field]: to }, words.failure))]).then((ok) => {
      if (ok.includes(true)) setSaid(words.done); else if (offered()) dropUndo();
    });
    if (outOf.length > 0) track(r.batch(outOf.map((e) => ({ op: "del" as const, id: e.id })))).catch(failed(STACK_FAILED));
  }, [offerUndo, dropUndo, patchCard, track, failed]);
  /** Whether cards can be put in order by hand now: not while they go by votes or only some of them show. */
  const canSort = room !== null && !rs.readOnly && room.capabilities?.canArrange === true && !byVotes && !found;
  const sortNow = useRef(false);
  sortNow.current = canSort;
  const votesOrder = useRef(false);
  votesOrder.current = byVotes;
  /** The steps of one card up or down its lane while their Undo is offered: the places as they were before the first. */
  const sortRun = useRef<{ id: string; was: Record<string, number | null>; put: number; offered: () => boolean } | null>(null);
  // A lane's cards as they are put in order: one under a stack's top card (Card stacks, Labs) goes with that card.
  const sortedIn = useCallback((id: string) => {
    const lane = lastBoard.current?.lanes.find((l) => l.cards.some((c) => c.id === id));
    return lane && { title: lane.lane.title, cards: lane.cards.filter((c) => !stacksNow.current.under.has(c.id)) };
  }, []);
  /** Puts a card after another one of its lane, or first (null), for everyone. */
  const putAfter = useCallback((id: string, after: string | null) => {
    const r = ctxRef.current.room, lane = sortedIn(id);
    if (!r || r.readOnly || !sortNow.current || !lane) return;
    const others = lane.cards.filter((c) => c.id !== id), at = after === null ? 0 : others.findIndex((c) => c.id === after) + 1;
    if (others.length === lane.cards.length || (after !== null && at === 0)) return;
    const put = placeAt(others, id, at), mine = put[id], had = lastPlaces.current;
    if (mine === undefined) return;
    const last = sortRun.current?.id === id && sortRun.current.put === had.get(id) && sortRun.current.offered() ? sortRun.current.was : {};
    const was: Record<string, number | null> = { ...Object.fromEntries(Object.keys(put).map((k) => [k, had.get(k) ?? null])), ...last };
    const keyed = (of: Record<string, number | null>) => Object.fromEntries(Object.entries(of).map(([k, v]) => [placeKey(k), v]));
    setSaid("");
    const offered = offerUndo(r, {
      text: `Card moved in ${lane.title}`, items: [], said: true, failed: UNDO_FAILED,
      restore: async () => {
        if (r.get(id) === undefined || placesOf(r.arrangement()).get(id) !== mine) { setNotice({ text: PLACE_PASSED, tone: "ok" }); return false; }
        setSaid("");
        await r.arrange(keyed(was));
        followFocus.current = { id, sure: true };
        setSaid(`Put back in its place in ${lane.title}`);
        return true;
      },
    });
    sortRun.current = { id, was, put: mine, offered };
    setNotice((n) => (n?.tone === "ok" || (n?.what === MOVE_FAILED && n.of === id) ? null : n));
    // The places of cards that have left the board go too.
    const gone = Object.fromEntries([...had.keys()].filter((k) => r.get(k) === undefined).slice(0, 20).map((k) => [k, null]));
    track(r.arrange(keyed({ ...gone, ...put }))).then(() => setSaid(`Moved to ${at + 1} of ${lane.cards.length} in ${lane.title}`),
      (e: unknown) => { if (offered()) dropUndo(); failed(MOVE_FAILED, id)(e); });
  }, [offerUndo, dropUndo, track, failed, sortedIn]);
  /** Puts cards, dragged from any lane, into one after a card of it, or first (null), in the order they have on the board. */
  const putIn = useCallback((cards: readonly CardView[], lane: string, after: string | null) => {
    const r = ctxRef.current.room, to = lastBoard.current?.lanes.find((l) => l.lane.id === lane), [only] = cards;
    if (!r || r.readOnly || !sortNow.current || !to || !only) return;
    // Card stacks (Labs): a stack goes with its top card, and a card dragged without its top card leaves the stack.
    const st = stacksNow.current;
    const all = new Map([...cards, ...cards.flatMap((c) => (st.piles.get(c.id) ?? []).flatMap((id) => cardsNow.current.get(id) ?? []))].map((c) => [c.id, c] as const));
    const outOf = cards.flatMap((c) => { const top = st.under.get(c.id), row = top !== undefined && !all.has(top) ? r.get(stackId(c.id)) : undefined; return row ? [{ id: row.id, value: row.value }] : []; });
    const inLane = to.cards.filter((c) => !st.under.has(c.id)), found = after === null ? -1 : inLane.findIndex((c) => c.id === after);
    if (after !== null && found < 0) return;
    const others = inLane.filter((c) => !all.has(c.id)), index = inLane.slice(0, found + 1).filter((c) => !all.has(c.id)).length;
    const put = placesAt(others, cards.map((c) => c.id), index), had = lastPlaces.current;
    const moving = [...all.values()].filter((c) => c.card.lane !== lane), n = cards.length;
    // Let go where they already are.
    if (moving.length === 0 && [...others.slice(0, index), ...cards, ...others.slice(index)].every((c, i) => c.id === inLane[i]?.id)) return;
    if (n === 1) movedByMe.current = only.id;
    const what = n === 1 ? "Card" : cardsText(n);
    changeMany(moving, "lane", lane, {
      done: moving.length === 0 ? `${what} moved in ${to.lane.title}` : `${what} moved to ${to.lane.title}`, undone: `${what} moved back`, failure: MOVE_FAILED, undoFailure: UNDO_FAILED,
    }, outOf, { put, was: Object.fromEntries(Object.keys(put).map((id) => [id, had.get(id) ?? null])), first: only });
  }, [changeMany]);
  const onSort = useCallback((id: string, after: string | null) => {
    const several = draggingRef.current?.all ? pickedNow.current : [], lane = several.find((c) => c.id === id)?.card;
    setDragging(null);
    if (lane) putIn(several, laneOf(lane, ctxRef.current.kind).id, after); else putAfter(id, after);
  }, [putAfter, putIn]);
  const act = useMemo<CardActions>(() => ({
    vote(c, say) {
      const { room: r, entries, me: self, left: before, rules: now } = ctxRef.current;
      if (!r) return;
      if (!c.mine && before === 0) {
        setNudge((n) => n + 1);
        setSaid("");
        setTimeout(() => setSaid(spentText(now.votes)), 0);
        return;
      }
      // Counted at once, so two quick presses cannot spend more votes than there are before the board catches up.
      if (!c.mine && before !== null) ctxRef.current.left = before - 1;
      sayVote.current = say ? { id: c.id, mine: c.mine } : null;
      const voted = () => retried(c.id, VOTE_FAILED, UNVOTE_FAILED);
      if (!c.mine) { track(r.update(voteId(c.id, self.id), { t: "vote", card: c.id, by: self, at: Date.now() })).then(voted, failed(VOTE_FAILED, c.id)); return; }
      // Every vote of mine for the card, in case another client stored one under a different id.
      const mine = entries.filter((e) => e.value.t === "vote" && e.value.card === c.id && e.value.by.id === self.id);
      track(r.batch(mine.map((e) => ({ op: "del" as const, id: e.id })))).then(voted, failed(UNVOTE_FAILED, c.id));
    },
    label(c, label) {
      if ((c.card.label ?? null) === label) return;
      const short = oneLine(c.card.text, 40);
      setSaid("");
      const r = ctxRef.current.room;
      // Labels stepped through on one card (L pressed again) are one step to take back: to the label before the first.
      const last = labelRun.current, had = c.card.label ?? null;
      const run = last?.id === c.id && last.to === had && last.offered() ? last : null;
      const from = run ? run.from : had;
      labelRun.current = null;
      let offered: (() => boolean) | null = null;
      if (from === label) dropUndo();
      else if (r && !r.readOnly) {
        offered = offerUndo(r, {
          text: label ? `Labelled as ${LABEL_TEXT[label]}` : "Label taken off", items: [], said: true,
          restore: async () => {
            const now = r.get(c.id)?.value;
            if (now?.t !== "card" || (now.label ?? null) !== label) { setNotice({ text: LABEL_PASSED, tone: "ok" }); return false; }
            followFocus.current = { id: c.id, sure: true };
            setSaid("");
            const ok = await patchCard({ ...c, card: now }, { label: from }, LABEL_UNDO_FAILED);
            if (ok) setSaid(from ? `Labelled ${short} as ${LABEL_TEXT[from]} again` : `Took the label off ${short} again`);
            return ok;
          },
        });
        labelRun.current = { id: c.id, from, to: label, offered };
        setNotice((n) => (n?.tone === "ok" || (n?.what === LABEL_FAILED && n.of === c.id) ? null : n));
      }
      void patchCard(c, { label }, LABEL_FAILED).then((ok) => {
        if (ok) setSaid(label ? `Labelled ${short} as ${LABEL_TEXT[label]}` : `Took the label off ${short}`);
        else if (offered?.()) dropUndo();
      });
    },
    react(c, kind) {
      const { room: r, entries, me: self } = ctxRef.current;
      if (!r || r.readOnly) return;
      const short = oneLine(c.card.text, 40);
      // Every one of mine of this kind on the card, in case another client stored one under a different id.
      const mine = entries.filter((e) => e.value.t === "react" && e.value.card === c.id && e.value.kind === kind && e.value.by.id === self.id);
      setSaid("");
      if (mine.length === 0) {
        track(r.update(reactId(c.id, self.id, kind), { t: "react", card: c.id, kind, by: self, at: Date.now() }))
          .then(() => { retried(c.id, REACT_FAILED); setSaid(`Reacted ${REACTION_NAME[kind]} to ${short}`); }, failed(REACT_FAILED, c.id));
        return;
      }
      track(r.batch(mine.map((e) => ({ op: "del" as const, id: e.id }))))
        .then(() => { retried(c.id, REACT_FAILED); setSaid(`Took back your ${REACTION_NAME[kind]} on ${short}`); }, failed(REACT_FAILED, c.id));
    },
    move(c, lane) {
      if (lane === c.card.lane) return;
      movedByMe.current = c.id;
      // Dropped or picked from the menu, the move is said once in the status line.
      const to = laneTitles.current.find((o) => o.value === lane)?.label;
      setSaid("");
      const r = ctxRef.current.room;
      // Card stacks (Labs): a stack goes with its top card; a card moved out of a stack leaves it.
      const st = stacksNow.current;
      const pile = (st.piles.get(c.id) ?? []).flatMap((id) => cardsNow.current.get(id) ?? []);
      const stackRow = r && !r.readOnly && st.under.has(c.id) ? r.get(stackId(c.id)) : undefined;
      // Undo puts each card back in the lane it came from, and back in its stack. A card someone has moved on since stays there.
      const offered = r && !r.readOnly && to ? offerUndo(r, {
        text: `Card moved to ${to}`, items: [], said: true,
        restore: async () => {
          const back = (v: CardView) => {
            const now = r.get(v.id)?.value;
            return now?.t === "card" && now.lane === lane ? patchCard({ ...v, card: now }, { lane: v.card.lane }, UNDO_FAILED) : null;
          };
          const first = back(c);
          if (!first) { setNotice({ text: MOVE_PASSED, tone: "ok" }); return false; }
          movedByMe.current = c.id;
          followFocus.current = { id: c.id, sure: true };
          setSaid("");
          const done = await Promise.all([first, ...pile.map(back)]);
          if (stackRow && r.get(stackRow.id) === undefined) await r.batch([{ op: "set" as const, id: stackRow.id, value: stackRow.value }]);
          if (done[0]) setSaid(`Moved back to ${laneTitles.current.find((o) => o.value === laneOf(c.card, ctxRef.current.kind).id)?.label ?? "its lane"}.`);
          return done[0] === true;
        },
      }) : null;
      if (offered) setNotice((n) => (n?.tone === "ok" || (n?.what === MOVE_FAILED && n.of === c.id) ? null : n));
      void patchCard(c, { lane }, MOVE_FAILED).then((ok) => {
        if (ok && to) setSaid(`Moved to ${to}.`);
        else if (!ok && offered?.()) dropUndo();
      });
      for (const v of pile) void patchCard(v, { lane }, MOVE_FAILED);
      if (stackRow) track(r?.batch([{ op: "del" as const, id: stackRow.id }]) ?? Promise.resolve()).catch(failed(STACK_FAILED, c.id));
    },
    step(c, by) {
      if (!sortNow.current) { if (votesOrder.current) setNotice({ text: BY_VOTES_SAID, tone: "ok" }); return; }
      const lane = sortedIn(c.id), cards = lane?.cards ?? [], i = cards.findIndex((o) => o.id === c.id);
      if (!lane || i < 0) return;
      if (!cards[i + by]) { setSaid(""); setTimeout(() => setSaid(by < 0 ? `Already first in ${lane.title}` : `Already last in ${lane.title}`), 0); return; }
      followFocus.current = { id: c.id, sure: true };
      putAfter(c.id, (by < 0 ? cards[i - 2] : cards[i + 1])?.id ?? null);
    },
    rewrite(c, text) {
      const r = ctxRef.current.room, was = c.card.text;
      return patchCard(c, { text }, EDIT_FAILED).then((ok) => {
        if (ok && r && !r.readOnly && ctxRef.current.room === r) {
          offerUndo(r, {
            text: "Card changed", items: [], said: true,
            restore: async () => {
              const now = r.get(c.id)?.value;
              if (now?.t !== "card" || now.text !== text) { setNotice({ text: EDIT_PASSED, tone: "ok" }); return false; }
              followFocus.current = { id: c.id, sure: true };
              setSaid("");
              const back = await patchCard({ ...c, card: now }, { text: was }, EDIT_UNDO_FAILED);
              if (back) setSaid(`Put back ${oneLine(was, 40)}`);
              return back;
            },
          });
          setNotice((n) => (n?.tone === "ok" ? null : n));
        }
        // One polite line for everyone using a screen reader; the card shows the tick.
        if (ok && saveWord.current !== "saving" && saveWord.current !== "saved") setSaid(`Saved ${oneLine(text, 40)}`);
        return ok;
      });
    },
    copy: (c) => copyCardNow.current(c),
    pick(c, range) { setPicks((p) => (range ? pickRange(p, c.id, lanesOnScreen.current()) : togglePick(p, c.id))); },
    pickLane(c) { setPicks((p) => pickLane(p, c.id, lanesOnScreen.current())); },
    pickNext(c, to) { setPicks((p) => pickNext(p, c.id, to, lanesOnScreen.current())); },
    picking: () => pickedNow.current.length > 0,
    going: (c) => (pickedNow.current.some((p) => p.id === c.id) ? pickedNow.current : [c]),
    copyMany: () => copyPickedNow.current(),
    moveMany(lane, only) {
      const r = ctxRef.current.room, to = laneTitles.current.find((o) => o.value === lane)?.label;
      const moving = (only ?? pickedNow.current).filter((c) => laneOf(c.card, ctxRef.current.kind).id !== lane);
      if (!r || !to || moving.length === 0) return;
      // Card stacks (Labs): a stack goes with its top card, and a card moved without its top card leaves the stack.
      const st = stacksNow.current;
      const going = new Map([...moving, ...moving.flatMap((c) => (only ? [] : st.piles.get(c.id) ?? []).flatMap((id) => cardsNow.current.get(id) ?? []))].map((c) => [c.id, c] as const));
      const outOf = moving.flatMap((c) => { const top = st.under.get(c.id), row = top !== undefined && !going.has(top) ? r.get(stackId(c.id)) : undefined; return row ? [{ id: row.id, value: row.value }] : []; });
      changeMany([...going.values()].filter((c) => c.card.lane !== lane), "lane", lane, {
        done: `${cardsText(moving.length)} moved to ${to}`, undone: `${cardsText(moving.length)} moved back`, failure: MOVE_FAILED, undoFailure: UNDO_FAILED,
      }, outOf, undefined, only?.[0]);
    },
    labelMany(label) {
      const going = pickedNow.current.filter((c) => (c.card.label ?? null) !== label);
      const of = cardsText(going.length);
      changeMany(going, "label", label, {
        done: label ? `${of} labelled as ${LABEL_TEXT[label]}` : `Label taken off ${of}`, undone: `Labels put back on ${of}`, failure: LABEL_FAILED, undoFailure: LABEL_UNDO_FAILED,
      });
    },
    voteMany() {
      const { room: r, entries, me: self, left: before } = ctxRef.current, chosen = pickedNow.current, first = chosen[0];
      if (!r || r.readOnly || !first) return;
      const without = chosen.filter((c) => !c.mine), giving = without.length > 0, going = giving ? without : chosen;
      if (giving && before !== null && before < without.length) {
        setSaid("");
        setNotice({ text: tooFewVotes(before, without.length), tone: "ok" });
        return;
      }
      const ids = new Set(going.map((c) => c.id)), at = Date.now();
      const given = going.map((c) => ({ id: voteId(c.id, self.id), value: { t: "vote" as const, card: c.id, by: self, at } }));
      const mine = () => (ctxRef.current.room === r ? ctxRef.current.entries : entries).filter((e) => e.value.t === "vote" && ids.has(e.value.card) && e.value.by.id === self.id);
      const had = mine().map((e) => ({ id: e.id, value: e.value }));
      if (before !== null) ctxRef.current.left = before + (giving ? -without.length : chosen.length);
      setSaid("");
      const of = cardsText(going.length), failure = giving ? VOTES_FAILED : UNVOTES_FAILED;
      const offered = offerUndo(r, {
        text: giving ? `Voted for ${of}` : `Votes taken back from ${of}`, items: [], said: true, failed: giving ? UNVOTES_FAILED : VOTES_FAILED,
        restore: async () => {
          // Only what is still as this step left it: a card deleted, or voted on again, since is left alone.
          const ops = giving ? mine().map((e) => ({ op: "del" as const, id: e.id })) : had.filter((e) => r.get(e.id) === undefined && e.value.t === "vote" && r.get(e.value.card) !== undefined).map((e) => ({ op: "set" as const, id: e.id, value: e.value }));
          if (ops.length === 0) return false;
          setSaid("");
          await r.batch(ops);
          followFocus.current = { id: first.id, sure: true };
          setSaid(giving ? `Votes taken back from ${of}` : `Voted for ${of} again`);
          return true;
        },
      });
      setNotice((n) => (n?.tone === "ok" || n?.what === failure ? null : n));
      track(r.batch(giving ? given.map((e) => ({ op: "set" as const, ...e })) : had.map((e) => ({ op: "del" as const, id: e.id }))))
        .then(() => setSaid(giving ? `Voted for ${of}` : `Votes taken back from ${of}`), (e: unknown) => { if (offered()) dropUndo(); failed(failure)(e); });
    },
    removeMany() {
      const { room: r, entries, spot: sp, canShow: cs, live: lv } = ctxRef.current, picked = pickedNow.current, first = picked[0];
      if (!r || r.readOnly || !first) return;
      if (cs && picked.some((c) => c.id === sp)) host(lv?.spotlight(null));
      const ids = new Set(picked.flatMap((c) => removalOf(entries, c.id).map((o) => o.id)));
      const gone = entries.filter((e) => ids.has(e.id)).map((e) => ({ id: e.id, value: e.value }));
      const offered = offerUndo(r, {
        text: `${cardsText(picked.length)} deleted`, items: [], failed: PUT_BACK_FAILED,
        restore: async () => {
          const missing = gone.filter((e) => r.get(e.id) === undefined);
          if (missing.length === 0) return false;
          setSaid("");
          await r.batch(missing.map((e) => ({ op: "set" as const, id: e.id, value: e.value })));
          followFocus.current = { id: first.id, sure: true };
          setSaid(`${cardsText(picked.length)} put back`);
          return true;
        },
      });
      setPicks(NO_PICKS);
      setNotice((n) => (n?.tone === "ok" || n?.what === DELETE_FAILED ? null : n));
      track(r.batch([...ids].map((id) => ({ op: "del" as const, id })))).catch((e: unknown) => { if (offered()) dropUndo(); failed(DELETE_FAILED)(e); });
    },
    app(c) { void handoffNow.current.makeApp(c); },
    send(c) { void handoffNow.current.sendCard(c); },
    stack(c, onto) {
      const { room: r, me: self } = ctxRef.current;
      if (!r || r.readOnly) return;
      const st = stacksNow.current;
      const topId = st.under.get(onto.id) ?? onto.id;
      if (topId === c.id || st.under.get(c.id) === topId) return;
      const top = cardsNow.current.get(topId) ?? onto;
      // The card goes under the stack's top card, and so does any stack it was on top of: one level, never a chain.
      const going = [c.id, ...(st.piles.get(c.id) ?? [])];
      const at = Date.now();
      setSaid("");
      track(r.batch(going.map((id) => ({ op: "set" as const, id: stackId(id), value: { t: "stack" as const, card: id, onto: topId, by: self, at } }))))
        .then(() => { retried(c.id, STACK_FAILED); setSaid(stackedText(c.card.text, top.card.text)); }, failed(STACK_FAILED, c.id));
      // Into a stack in another lane: the cards move there too, the way "Move to" moves one.
      if (top.card.lane !== c.card.lane) {
        for (const id of going) {
          const v = cardsNow.current.get(id);
          if (v && v.card.lane !== top.card.lane) void patchCard(v, { lane: top.card.lane }, MOVE_FAILED);
        }
      }
    },
    unstack(c) {
      const r = ctxRef.current.room;
      if (!r || r.readOnly) return;
      setSaid("");
      track(r.batch([{ op: "del" as const, id: stackId(c.id) }]))
        .then(() => { retried(c.id, STACK_FAILED); setSaid(unstackedText(c.card.text)); }, failed(STACK_FAILED, c.id));
    },
    spread(top) {
      const r = ctxRef.current.room;
      const pile = stacksNow.current.piles.get(top.id) ?? [];
      if (!r || r.readOnly || pile.length === 0) return;
      setSaid("");
      track(r.batch(pile.map((id) => ({ op: "del" as const, id: stackId(id) }))))
        .then(() => { retried(top.id, STACK_FAILED); setSaid(spreadText(pile.length)); }, failed(STACK_FAILED, top.id));
    },
    nameStack(top, name) {
      const { room: r, entries, me: self } = ctxRef.current;
      if (!r || r.readOnly) return;
      const clean = name?.replace(/\s+/g, " ").trim().slice(0, STACK_NAME_MAX) ?? "";
      setSaid("");
      if (clean === "") {
        // Every name kept for this card, in case another client stored one under a different id.
        const ids = entries.filter((e) => e.value.t === "stackname" && e.value.card === top.id).map((e) => ({ op: "del" as const, id: e.id }));
        if (ids.length === 0) return;
        track(r.batch(ids)).then(() => { retried(top.id, STACK_FAILED); setSaid(unnamedText); }, failed(STACK_FAILED, top.id));
        return;
      }
      track(r.update(stackNameId(top.id), { t: "stackname", card: top.id, name: clean, by: self, at: Date.now() }))
        .then(() => { retried(top.id, STACK_FAILED); setSaid(namedText(clean)); }, failed(STACK_FAILED, top.id));
    },
    task: (c) => cardTaskNow.current?.act(c.id) ?? null,
    remove(c) {
      const { room: r, entries, spot: sp, canShow: cs, live: lv } = ctxRef.current;
      if (!r) return;
      if (sp === c.id && cs) host(lv?.spotlight(null));
      const ops = removalOf(entries, c.id);
      const ids = new Set(ops.map((o) => o.id));
      const gone = entries.filter((e) => ids.has(e.id)).map((e) => ({ id: e.id, value: e.value }));
      gone.sort((a, b) => (a.id === c.id ? -1 : b.id === c.id ? 1 : 0));
      const offered = !r.readOnly && gone[0]?.id === c.id ? offerUndo(r, { text: "Card deleted", items: gone }) : null;
      // Deleting a card again after its delete did not go through puts that line away, so the Undo of this one shows.
      if (offered) setNotice((n) => (n?.tone === "ok" || (n?.what === DELETE_FAILED && n.of === c.id) ? null : n));
      track(r.batch(ops)).catch((e: unknown) => { if (offered?.()) dropUndo(); failed(DELETE_FAILED, c.id)(e); });
    },
    show(id) { host(ctxRef.current.live?.spotlight(id)); },
    look(id) {
      // The live session deduplicates focus and clears it on stop; an idle gesture does not publish.
      ctxRef.current.live?.lookAt(id);
    },
    kept(id) {
      const open = edits.current.get(id);
      if (open) return open;
      const left = ctxRef.current.room?.readOnly ? undefined : unsaved?.get(unsentKey(opening.session, id));
      if (!left) return null;
      const again = { ...left, back: true };
      edits.current.set(id, again);
      return again;
    },
    keep(id, d) {
      keepUnsaved(id, d);
      if (d) { edits.current.set(id, d); return; }
      edits.current.delete(id);
      if (held.current.has(id)) { letGone.current.add(id); letGo((n) => n + 1); }
    },
  }), [failed, retried, host, patchCard, changeMany, putAfter, sortedIn, track, offerUndo, dropUndo, keepUnsaved, unsaved, opening.session]);

  // Dragging a card to another lane: the drop goes through act.move, as the menu's "Move to" does. Escape puts it back.
  const [dragging, setDragging] = useState<Dragging | null>(null);
  const draggingRef = useRef<Dragging | null>(null);
  draggingRef.current = dragging;
  const cardsRef = useRef(cards);
  cardsRef.current = cards;
  const onDrag = useCallback((c: CardView | null) => {
    const going = c ? act.going(c) : [];
    setDragging(c ? { id: c.id, from: c.card.lane, ...(going.length > 1 ? { all: new Set(going.map((g) => g.id)) } : {}) } : null);
  }, [act]);
  const onDrop = useCallback((lane: string, after?: string | null) => {
    const d = draggingRef.current;
    setDragging(null);
    const c = d ? cardsRef.current.get(d.id) : undefined;
    if (!c || !dropsOn(d, lane, ctxRef.current.room?.readOnly ?? true)) return;
    // One of several selected cards: they all go.
    const going = act.going(c);
    if (after !== undefined && sortNow.current) putIn(going, lane, after); else if (going.length > 1) act.moveMany(lane); else act.move(c, lane);
  }, [act, putIn]);
  // Card stacks (Labs): a card dropped on the middle of another goes into a stack with it.
  const onStackDrop = useCallback((onto: CardView) => {
    const d = draggingRef.current;
    setDragging(null);
    const c = d ? cardsRef.current.get(d.id) : undefined;
    if (c && c.id !== onto.id) act.stack(c, onto);
  }, [act]);
  useEffect(() => {
    if (!dragging) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { draggingRef.current = null; setDragging(null); } };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [dragging]);
  // A card that leaves the board, or a board that turns read-only, ends the drag.
  useEffect(() => { if (dragging && (rs.readOnly || !cards.has(dragging.id))) setDragging(null); }, [dragging, cards, rs.readOnly]);
  // Where the dragged card would stand in each lane, for the drop line.
  const dropAt = useMemo(() => {
    const c = dragging ? cards.get(dragging.id) : undefined;
    // A card in a closed stack is not shown, so it does not count for where the line goes (Card stacks).
    const shownIn = (l: LaneView) => (found ? l.cards.filter((o) => found.has(o.id)) : stacks && stacks.under.size > 0 ? laneWithStacks(l.cards, stacks, openStacks) : l.cards);
    return c ? new Map(board.lanes.map((l) => [l.lane.id, dropIndex(shownIn(l), c, order === "votes")] as const)) : null;
  }, [dragging, cards, board, order, stacks, openStacks, found]);

  // Keep failed adds apart from both the next draft and ordinary notices. The room can
  // regain access, or be replaced in place, before an earlier write settles.
  const addEpoch = useRef(0);
  const [drafts, setDrafts] = useState<{ id: string; text: string; reason: string }[]>([]);
  useLayoutEffect(() => {
    const retire = () => { addEpoch.current++; setDrafts([]); edits.current.clear(); heldEdits.current.clear(); };
    // The room says these edits can no longer be saved: the app lets go of them too. Only leaving the session keeps them.
    const forget = () => { for (const [id] of leftHere()) keepUnsaved(id, null); retire(); };
    const held = heldEdits.current;
    const off = [
      room?.subscribe("change", () => {
        // Words the portal took as written are settled; anything else waits for the conflict report.
        for (const [id, text] of held) {
          const e = room.get(id);
          if (e && !e.pending && e.value.t === "card" && e.value.text === text) held.delete(id);
        }
      }),
      room?.subscribe("conflict", ({ id, mine, theirs }) => {
        const text = held.get(id);
        if (text === undefined) return;
        held.delete(id);
        if (mine?.t !== "card" || text.trim() === "") return;
        const now = theirs.value;
        if (now?.t === "card" && now.text === text) return;
        setDrafts((previous) => [...previous.filter((d) => d.id !== `offline-${id}`),
          { id: `offline-${id}`, text, reason: now === undefined ? EDIT_GONE_OFFLINE : EDIT_OVERTAKEN }]);
      }),
      room?.subscribe("replaced", forget),
      room?.subscribe("access", ({ readOnly }) => { if (readOnly) forget(); }),
      room?.subscribe("status", ({ status }) => { if (status === "access-removed") forget(); else if (status === "closed") retire(); }),
    ];
    return () => { for (const remove of off) remove?.(); retire(); };
  }, [room, opening.session, me.id]);

  // Cards added in the same moment (a pasted list) keep the order they were given in: each is written a little later.
  const lastAdd = useRef(0);
  // `quiet`: one of a list, whose notice says it. Gives the card as written, and whether it got to the board.
  const add = useCallback((lane: string, text: string, about?: CardAbout, quiet = false): { id: string; card: Card; done: Promise<boolean> } | undefined => {
    const { room: r, me: self, session } = ctxRef.current;
    if (!r) return undefined;
    const epoch = addEpoch.current, scope = r.scope.key, id = crypto.randomUUID();
    // A card about a part keeps it only while a lab that offers it is on (the chip that offered it is gone otherwise): Trail's,
    // or in a build session Build an app together's, whose stage points at parts too.
    const keep = about && (() => { try { return trailLab(mini.settings) || (togetherHere.current && togetherLab(mini.settings)); } catch { return false; } })();
    const at = Math.max(Date.now(), lastAdd.current + 1);
    lastAdd.current = at;
    const card: Card = { t: "card", text, lane, by: self, at, ...(keep ? { about } : {}) };
    // The field empties and keeps the focus, so nothing else tells a screen reader that the card is on the board.
    const done = track(r.update(id, card)).then(() => { if (ctxRef.current.room === r) sessionDid("added cards"); if (!quiet && addEpoch.current === epoch && ctxRef.current.room === r) setSaid(`Added ${oneLine(text, 40)}`); return true; }, (e: unknown) => {
      if (addEpoch.current !== epoch || ctxRef.current.room !== r || ctxRef.current.session !== session ||
        ctxRef.current.me.id !== self.id || r.readOnly || !r.capabilities.canRead ||
        (r.status !== "live" && r.status !== "offline") || mini.collab.scope().key !== scope) return false;
      if ((e instanceof MiniApiError && [403, 404, 410].includes(e.status)) ||
        r.unsent?.().some(w => w.id === id && (w.code === "room_changed" || w.code === "room_replaced"))) {
        setNotice({ tone: "error", text: "The card could not be confirmed. Check your access to this session." });
        return false;
      }
      const reason = e instanceof CollabError && e.collabCode === "collab_too_large"
        ? "This card was too large to add. Copy the draft before dismissing it."
        : "Could not confirm this card was added. Check the board before adding it again.";
      setDrafts(previous => [...previous, { id, text, reason }]);
      return false;
    });
    return { id, card, done };
  }, [track]);
  // A card written while another is being looked for always shows: if it does not match, the search lets go.
  const addHere = useCallback((lane: string, text: string, about?: CardAbout) => {
    setFind((f) => (finding(f) && !cardMatches({ text, by: ctxRef.current.me }, f) ? NO_FIND : f));
    add(lane, text, about);
  }, [add]);
  // A pasted list is one step to take back. A card of it that was changed since, or that someone else voted on or answered, stays.
  const addList = useCallback((lane: string, texts: readonly string[], about: CardAbout | undefined, undone: () => void, saying?: (cards: string) => string) => {
    const r = ctxRef.current.room;
    if (!r) return;
    setFind((f) => (finding(f) && !texts.every((text) => cardMatches({ text, by: ctxRef.current.me }, f)) ? NO_FIND : f));
    setSaid("");
    const made = texts.flatMap((text) => add(lane, text, about, true) ?? []);
    if (made.length === 0) return;
    const offered = r.readOnly ? null : offerUndo(r, {
      text: saying ? saying(cardsText(made.length)) : `${cardsText(made.length)} added`, items: [], failed: LIST_UNDO_FAILED,
      restore: async () => {
        const { ops, kept } = untouched(r, made, ctxRef.current.me.id);
        if (ops.length > 0) await r.batch(ops);
        if (kept > 0) setNotice({ text: listKept(kept), tone: "ok" });
        else { setSaid(made.length === 1 ? "The card was taken off the board" : "The cards were taken off the board"); undone(); }
        return ops.length > 0;
      },
    });
    if (offered) setNotice((n) => (n?.tone === "ok" ? null : n));
    void Promise.all(made.map((m) => m.done)).then((ok) => { if (!ok.includes(true) && offered?.()) dropUndo(); });
  }, [add, offerUndo, dropUndo]);
  // Words or a page from any app that the person put in this session (App.tsx, StartOffer.tsx): one step, which Undo takes back.
  const broughtIn = useRef<string>();
  useEffect(() => {
    if (!bring || broughtIn.current === bring.id || !ready || !room || rs.room !== room || (rs.status !== "live" && rs.status !== "offline")) return;
    broughtIn.current = bring.id;
    onBrought?.();
    const lanes = LANES[kind], at = Math.max(0, lanes.findIndex((l) => l.id === bring.lane)), lane = lanes[at];
    if (rs.readOnly || !lane) { setNotice({ tone: "error", text: "You can only view this session, so nothing was added to it." }); return; }
    if (narrow) showLane(at);
    addList(lane.id, bring.cards, undefined, () => {}, (cards) => `${cards} from ${bring.from} added to ${lane.title}`);
  });
  // A card deleted by someone else while it was being edited here, or since it was left unfinished: what was written is kept
  // to copy, as a failed add is.
  useEffect(() => {
    if (!ready || rs.room !== room) return;
    for (const [id, d] of new Map([...(rs.readOnly ? [] : leftHere()), ...edits.current])) {
      if (cards.has(id)) continue;
      edits.current.delete(id);
      keepUnsaved(id, null);
      const text = d.text.trim();
      if (text !== "" && text !== d.base.text) setDrafts((previous) => [...previous, { id: `edit-${id}`, text, reason: EDIT_GONE }]);
    }
  }, [cards, ready, rs.room, room]);
  // Answers on a card (answers.ts): given down to the cards and lanes, and read by the recap.
  const answers = useAnswers({
    room, entries, all: rs.entries, ready, kind, me, readonly: rs.readOnly, unsent, keyOf: (card) => unsentKey(opening.session, `a:${card}`),
    track, failed, offerUndo, dropUndo, said: setSaid, lost: (id, text, reason) => setDrafts((previous) => [...previous, { id, text, reason }]),
    focus: (card) => lanesRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(card)}"]`)?.focus(),
  });
  // The tasks cards became (cardTasks.ts): given down to the cards, and the dialog that makes one.
  const cardTasks = useCardTasks({
    room, entries: rs.entries, ready: ready && rs.room === room, back: { session: opening.session, title: opening.title, kind }, me, readonly: rs.readOnly,
    said: setSaid, tell: (text) => setNotice({ tone: "ok", text }), failed: (text) => setNotice({ tone: "error", text }),
    focus: (card) => lanesRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(card)}"]`)?.focus(),
  });
  const cardTaskNow = useRef<CardTasks | null>(null);
  cardTaskNow.current = cardTasks.value;
  // What came of them (taskOutcome.ts), for the recap and its copies.
  const outcomes = useMemo(() => outcomesOf(cardTasks.value.shown), [cardTasks.value]);
  const draft = drafts[0];
  const showDraft = !!draft && !rs.readOnly && canCopy();
  // Being offline is one calm line at the top, yielding to anything that needs the person's attention more.
  const offline = !error && rs.status === "offline" && rs.room === room;
  const offlineLine = offline && !showDraft && notice?.tone !== "error";
  // The pill at the top of the board waits the same short moment as the skeleton, so a blip shows nothing.
  const reconnecting = useLate(offline, SKELETON_DELAY_MS);

  // The menu's Copy summary and the recap's Copy as text copy the same outline. Says whether it got to the clipboard,
  // or null when the copy was overtaken (another copy, another room) and should say nothing.
  const copyOutline = async (outline: () => string | null): Promise<boolean | null> => {
    if (!room || !canCopy()) return null;
    const text = outline();
    if (text === null) return null;
    const scope = room.scope.key, who = me.id, session = opening.session, attempt = ++copyRequest.current;
    const current = () => copyRequest.current === attempt && ctxRef.current.room === room &&
      ctxRef.current.session === session && ctxRef.current.me.id === who &&
      canCopy() && mini.collab.scope().key === scope;
    const ok = await copyText(text, current);
    return current() ? ok : null;
  };
  const copyRecap = () => copyOutline(summaryText);
  // One lane alone, from the recap: hidden votes stay hidden in it, as in the summary.
  const copyLane = (lane: string) => copyOutline(() => {
    const read = readBoard();
    return laneText(veiled ? veil(read) : read, lane, answerLines(answers.q.answers), marksOf(outcomes));
  });
  // One card's words, from its key or its menu, for people who can only look too.
  const copyCardNow = useRef<(c: CardView) => Promise<boolean>>(async () => false);
  copyCardNow.current = async (c) => {
    setSaid("");
    const ok = await copyOutline(() => c.card.text);
    if (ok) { setNotice((n) => (n?.what === COPY_CARD_FAILED ? null : n)); setSaid(`Copied ${oneLine(c.card.text, 40)}`); }
    else if (ok === false) setNotice({ tone: "error", what: COPY_CARD_FAILED, text: `${COPY_CARD_FAILED}: Mini was not allowed to use the clipboard. Open Recap below and select the text instead.` });
    return ok === true;
  };
  // The selected cards as a list, one line each.
  const copyPickedNow = useRef<() => Promise<boolean>>(async () => false);
  copyPickedNow.current = async () => {
    const picked = pickedNow.current, [only] = picked;
    if (!only) return false;
    if (picked.length === 1) return copyCardNow.current(only);
    setSaid("");
    const ok = await copyOutline(() => pickedText(picked));
    if (ok) { setNotice((n) => (n?.what === COPY_CARD_FAILED ? null : n)); setSaid(`Copied ${cardsText(picked.length)}`); }
    else if (ok === false) setNotice({ tone: "error", what: COPY_CARD_FAILED, text: `${COPY_CARD_FAILED}: Mini was not allowed to use the clipboard. Open Recap below and select the text instead.` });
    return ok === true;
  };
  // The summary, as Copy summary and Save as file give it: hidden votes stay hidden in it too.
  const summaryText = () => {
    const read = readBoard();
    // Card reactions (Labs) add their awards after the lanes; never while the votes are hidden.
    // Card stacks (Labs) add the themes after that, with their votes only once the votes can be seen.
    return recapText(opening.title, kind, veiled ? veil(read) : read, recapDay(opening.starts ?? Date.now()), answerLines(answers.q.answers), marksOf(outcomes)) + extras();
  };
  const awardsNow = useRef<readonly Award[] | undefined>(undefined);
  const saveRecapNow = useRef<() => boolean>(() => false);
  saveRecapNow.current = () => room !== null && canCopy() && saveText(recapFileName(opening.title), summaryText());
  const onRecapSave = useCallback(() => saveRecapNow.current(), []);
  const copy = async () => {
    const ok = await copyRecap();
    if (ok === null) return;
    dropUndo();
    setNotice(ok ? { text: "Summary copied. Paste it into a note or a message.", tone: "ok" } : { text: "The summary could not be copied: Mini was not allowed to use the clipboard. Open Recap below and select the text instead.", tone: "error" });
  };
  // Put on a board, Make an app from this (handoff.ts): the session's cards, or one card, open in Canvas or in Builder's prompt
  // box, which adds or makes nothing until the person says so there. The board as shown here is what goes: while the votes are
  // hidden it is the veiled one, so no count and no order made from votes leaves. Who voted is never sent.
  const handoffHost: SendHost = { request: (m, path) => mini.request(m, path), openView: (o) => mini.ui.openView(o as Parameters<typeof mini.ui.openView>[0]) };
  const sessionBack = () => ({ session: opening.session, title: opening.title, kind });
  const handedOff = (sent: { ok: true } | { ok: false; message: string }) => { if (!sent.ok) { setNotice({ tone: "error", text: sent.message }); } };
  const sendFromSession = async (to: Exclude<SendApp, "creative">, params: () => unknown): Promise<boolean> => {
    if (!room || !canCopy()) return false;
    const epoch = addEpoch.current, scope = room.scope.key, session = opening.session, author = me.id;
    const current = () => addEpoch.current === epoch && ctxRef.current.room === room && ctxRef.current.session === session &&
      ctxRef.current.me.id === author && canCopy() && mini.collab.scope().key === scope;
    const sent = await sendTo(to, params(), {
      ...handoffHost,
      // The catalogue may finish after Creative has left this session. Ignore the abandoned open and its result.
      openView: options => { if (current()) handoffHost.openView(options); },
    });
    if (!current()) return false;
    handedOff(sent);
    return sent.ok;
  };
  // What this person sent on from here (cameOf.ts), for the recap, kept on this device.
  const [sentOn, setSentOn] = useState(() => readCame(opening.session));
  const cameOf = (what: Omit<Came, "at" | "app">, app: string | null) => { if (app) setSentOn(keepCame(opening.session, { ...what, app, at: Date.now() })); };
  const onSentOpen = useCallback((app: string) => {
    try { mini.ui.openView({ app, view: "main", params: {} }); } catch (e) { setNotice({ tone: "error", text: `It could not be opened: ${explain(e)}` }); }
  }, []);
  // A return is readable even in a view-only session. Its delayed catalogue response belongs to this visit alone.
  const sourceScope = useContext(SessionScope);
  const sourceActor = useMemo(() => sourceScope === null ? undefined : sourceActorIn(mini.collab.scope(), sourceScope), [sourceScope]);
  const sourceReturn = useRef(0);
  useLayoutEffect(() => {
    if (sourceActor === undefined) return;
    const retire = () => { sourceReturn.current++; };
    const off = mini.collab.onScope(scope => { if (sourceActorIn(scope, sourceScope) !== sourceActor) retire(); });
    return () => { off(); retire(); };
  }, [opening.session, sourceActor, sourceScope]);
  const originBack = origin?.back;
  const sentBack = origin?.sent ? sourceLabel(origin.sent) : null;
  const openSentSource = async () => {
    if (!origin?.sent || sourceActor === undefined || sourceActorIn(mini.collab.scope(), sourceScope) !== sourceActor) return;
    const attempt = ++sourceReturn.current;
    const message = await openSentWay(origin.sent, { openView: handoffHost.openView, send: (r) => mini.intents.send(r) });
    if (message && sourceReturn.current === attempt) setNotice({ tone: "error", text: message });
  };
  const openSource = async (to: AppKey, params: unknown) => {
    const sameActor = () => sourceActor !== undefined && sourceActorIn(mini.collab.scope(), sourceScope) === sourceActor;
    if (!sameActor()) return;
    const attempt = ++sourceReturn.current;
    const current = () => sourceReturn.current === attempt && sameActor();
    const sent = await sendTo(to, params, {
      ...handoffHost,
      openView: options => { if (current()) handoffHost.openView(options); },
    });
    if (current()) handedOff(sent);
  };
  // Where this session is (Trail, Labs; SessionWhereChip.tsx): the session's own chip opens where it connects, once one is known.
  const where = useSessionWhere({ session: opening.session, title: opening.title, kind, trail, entries: rs.entries, onOpen: (to, p) => { void openSource(to, p); } });
  const putOnBoard = async () => { if (await sendFromSession("canvas", boardParams)) cameOf({ what: "board" }, APP_ID.canvas); };
  const boardParams = () => {
    const read = readBoard();
    // New cards from the session (Trail, Labs; cardsLink.ts): with the lab on, each note's card id goes too, so the board knows
    // later which of the session's cards it already has.
    const ids = (() => { try { return trailLab(mini.settings); } catch { return false; } })() ? (entry: string) => cardIdOf(opening.session, entry) : undefined;
    return withTrail(toCanvas(sessionBack(), veiled ? veil(read) : read, veiled, handoffId(), Date.now(), ids), trail);
  };
  const makeApp = (card: CardView | null) => sendFromSession("builder", () => {
    const read = readBoard();
    const shown = veiled ? veil(read) : read;
    const prefill = card ? cardPrefill(sessionBack(), card) : sessionPrefill(sessionBack(), shown, veiled);
    return withTrail(toBuilder(sessionBack(), prefill, handoffId(), Date.now()), trail);
  });
  // What next (nextJobs.ts): the recap, the picked cards or a follow-up to an app the person picks in the shell's chooser. The board
  // as shown here is what goes, as above. The shell says where it went, so only a send that failed is said here.
  const sendNext = async (share: Share | null, choose = true, what?: Omit<Came, "at" | "app">): Promise<boolean> => {
    if (!share || !room || !canCopy()) return false;
    const epoch = addEpoch.current;
    try {
      const r = await mini.intents.send({ ...share, ...(choose ? { choose: true } : {}) });
      if (r.ok && what && ctxRef.current.room === room) cameOf(what, appOfHandler(r.handler));
      return r.ok;
    } catch (e) {
      if (addEpoch.current === epoch && ctxRef.current.room === room) setNotice({ tone: "error", text: `It could not be sent: ${e instanceof Error ? e.message : String(e)}` });
      return false;
    }
  };
  const extras = () => (awardsNow.current ? awardsText(awardsNow.current) : "") + themesText(themesNow.current, veiled);
  const sendRecap = () => sendNext(recapShare(sessionBack(), readBoard(), veiled, recapDay(opening.starts ?? Date.now()), extras(), answerLines(answers.q.answers)), true, { what: "sent" });
  const sendTasks = (picked: readonly NextCard[]) => sendNext(tasksShare(sessionBack(), picked), true, { what: "tasks", n: picked.length });
  // Not a "Send to…": an app the person always uses for events is used without asking.
  const planFollowUp = () => { const start = weekOn(opening.starts ?? Date.now(), Date.now()); return sendNext(followUpShare(sessionBack(), readBoard(), veiled, start), false, { what: "followUp", start }); };
  /** One card (its own menu): as it is on the board now, which a teammate may have changed since the menu opened. */
  const sendCard = (card: CardView) => {
    const lane = readBoard().lanes.find((l) => l.cards.some((c) => c.id === card.id)), now = lane?.cards.find((c) => c.id === card.id);
    if (!lane || !now) return Promise.resolve(false);
    return sendNext(cardShare(sessionBack(), lane.lane.title, now));
  };
  const nextTasks = useMemo(() => taskCards(kind, board, veiled), [kind, board, veiled]);
  // Make a note (recapNote.ts): Notes' "Save to Notes" sheet opens with the recap in it, and saves nothing until the person says
  // so there. What Copy summary leaves out (hidden votes, their awards) is left out here too.
  const makeNote = () => sendFromSession("notes", () => {
    const read = readBoard();
    return toNotes(sessionBack(), recapNote(kind, veiled ? veil(read) : read, veiled, recapDay(opening.starts ?? Date.now()), extras(), answerLines(answers.q.answers), marksOf(outcomes)));
  });
  // Add to a task… (addToTask.ts): Board opens and asks which task keeps a link to this session. Only its title and the way
  // back go, so a session with no cards yet, or with its votes hidden, can be linked too.
  const addToTask = () => sendFromSession("board", () => toTask(sessionBack(), Date.now()));
  // The tasks it is on already (OnTasks.tsx), asked for with the way back exactly as that link holds it.
  const onTasks = useOnTasks(room && canCopy() ? toTask(sessionBack(), 0, "").addWork.back : null, room?.scope.key ?? "");
  const handoffNow = useRef({ putOnBoard, makeApp, makeNote, addToTask, sendRecap, planFollowUp, sendCard });
  handoffNow.current = { putOnBoard, makeApp, makeNote, addToTask, sendRecap, planFollowUp, sendCard };
  const onRecapSend = useCallback(() => { void handoffNow.current.sendRecap(); }, []);
  // Make tasks… (MakeTasks.tsx): on the session's own Board where there is one, or sent as words to any app.
  const makeTasks = useMakeTasks({
    room, making: cardTasks.many, all: nextTasks, pick: (ids) => pickedTaskCards(board, ids, veiled), send: sendTasks,
    said: setSaid, failed: (text) => setNotice({ tone: "error", text }),
  });
  const onRecapTasks = useCallback(() => makeTasks.open(), []);
  const onPickedTasks = useCallback(() => makeTasks.open(new Set(pickedNow.current.map((c) => c.id))), []);
  const onRecapFollowUp = useCallback(() => { void handoffNow.current.planFollowUp(); }, []);
  const onRecapBoard = useCallback(() => { void handoffNow.current.putOnBoard(); }, []);
  const onRecapNote = useCallback(() => { void handoffNow.current.makeNote(); }, []);
  const onRecapTask = useCallback(() => { void handoffNow.current.addToTask(); }, []);
  const onRecapApp = useCallback(() => { void handoffNow.current.makeApp(null); }, []);
  const hasTasks = nextTasks.length > 0;
  // Once it has ended, a team that meets again goes on from here (nextSession.ts); it is there without a card too.
  const nextNow = useRef({ onNext, failed, busy: false });
  nextNow.current.onNext = onNext;
  nextNow.current.failed = failed;
  const nextOne = useMemo<Pick<NextJobs, "nextOne"> | undefined>(() => (onward && ended ? { nextOne: { label: onward === "open" ? OPEN_NEXT : START_NEXT, run: () => {
    const go = nextNow.current;
    if (go.busy || !go.onNext) return;
    go.busy = true;
    void go.onNext().catch(go.failed(NEXT_FAILED)).finally(() => { go.busy = false; });
  } } } : undefined), [onward, ended]);
  const next = useMemo<NextJobs>(() => ({
    ...nextOne,
    ...(hasTasks ? { tasks: onRecapTasks } : {}), followUp: onRecapFollowUp, note: onRecapNote, board: onRecapBoard, app: onRecapApp, link: onRecapTask, send: onRecapSend,
    // The recap says this beside its own button; from the top of the session it is said where a copy is.
    save: () => { const ok = onRecapSave(); setNotice({ text: ok ? SAVED_FILE : SAVE_FAILED, tone: ok ? "ok" : "error" }); },
  }), [hasTasks, nextOne]);
  // Every card, lane by lane: the recap itself shows the first few of each and opens the rest in place.
  const recap = useMemo(() => recapOf(board, RECAP_TOP, Infinity, answerLines(answers.q.answers)), [board, answers.q]);
  const copyRecapNow = useRef(copyRecap);
  copyRecapNow.current = copyRecap;
  const onRecapCopy = useCallback(() => copyRecapNow.current(), []);
  const copyLaneNow = useRef(copyLane);
  copyLaneNow.current = copyLane;
  const onRecapCopyLane = useCallback((lane: string) => copyLaneNow.current(lane), []);

  // The undo notice yields to an error. A card draft to review stays below it: the draft can wait for as long as the
  // person likes, and must not quietly take Undo away from every card deleted meanwhile.
  const undoShown = !!undoOffer && !rs.readOnly && notice?.tone !== "error";
  const undoRemoval = () => {
    const back = undoOffer?.items[0]?.id, why = undoOffer?.failed ?? "The card could not be put back";
    void track(undo()).then((ok) => {
      // The card comes back where it was, and the keyboard goes with it.
      if (ok && back) setTimeout(() => lanesRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(back)}"]`)?.focus(), 0);
    }, failed(why));
  };

  // "/" anywhere outside a field puts the pointer in the first lane's add field, as search does elsewhere in Mini.
  const lanesRef = useRef<HTMLDivElement>(null);
  // Dragging a card near the top or bottom of a lane's list scrolls it that way, a little faster nearer the edge, and
  // stops with the drop. Under reduced motion lists do not scroll on their own.
  useEffect(() => {
    if (!dragging || motionLevel() !== "full") return;
    let at: { x: number; y: number } | null = null;
    let raf = 0;
    const step = () => {
      raf = 0;
      const box = lanesRef.current;
      if (!at || !box) return;
      for (const ul of box.querySelectorAll<HTMLElement>(".lane > ul")) {
        const r = ul.getBoundingClientRect();
        if (at.x < r.left || at.x > r.right || ul.scrollHeight <= ul.clientHeight) continue;
        const dy = edgeStep(at.y, r.top, r.bottom);
        if (dy === 0) continue;
        ul.scrollTop += dy;
        raf = requestAnimationFrame(step);
        return;
      }
    };
    const onOver = (e: DragEvent) => { at = { x: e.clientX, y: e.clientY }; if (!raf) raf = requestAnimationFrame(step); };
    const onLeave = (e: DragEvent) => { if (e.relatedTarget === null) at = null; };
    document.addEventListener("dragover", onOver);
    document.addEventListener("dragleave", onLeave);
    return () => {
      document.removeEventListener("dragover", onOver);
      document.removeEventListener("dragleave", onLeave);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [dragging]);
  const writable = room !== null && !rs.readOnly;
  // Opened from the list with nothing on it yet: the first card can be written at once.
  useFirstField({ on: enter, writable, cards: rs.status !== "loading" && rs.room === room ? board.cards : null, lanes: lanesRef });
  useEffect(() => {
    if (!writable) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== KEYS.find || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || typingIn(e.target)) return;
      // An open menu or dialog keeps the keyboard.
      if (document.querySelector('[role="menu"], [role="dialog"]')) return;
      const input = lanesRef.current?.querySelector<HTMLTextAreaElement>("section.lane:not([hidden]) .lane-add textarea");
      if (!input) return;
      e.preventDefault();
      input.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [writable]);

  // The card keys are told once someone reaches a card from the keyboard; using the pointer puts the line away.
  const keyed = useRef(false);
  const [keysLine, setKeysLine] = useState(false);
  useEffect(() => {
    const onKey = () => { keyed.current = true; };
    const onPointer = () => { keyed.current = false; setKeysLine(false); };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPointer, true);
    return () => { document.removeEventListener("keydown", onKey, true); document.removeEventListener("pointerdown", onPointer, true); };
  }, []);
  const onLanesFocus = (e: FocusEvent) => {
    if (keyed.current && (e.target as HTMLElement | null)?.classList?.contains("card")) setKeysLine(true);
  };

  // A narrow window shows one lane at a time, picked from the lane switch or by swiping the lanes sideways. The lane
  // that comes in slides from the side the finger moved towards (styles.css; no slide under reduced motion).
  const narrow = useNarrow();
  // A phone or tablet with no mouse or pen moves cards with their menu only: no card there is draggable (useTouchOnly).
  const touchOnly = useTouchOnly();
  const [laneAt, setLaneAt] = useState(0);
  const [enterFrom, setEnterFrom] = useState<"next" | "prev" | null>(null);
  const laneCount = board.lanes.length;
  const at = Math.min(laneAt, Math.max(0, laneCount - 1));
  const showLane = useCallback((i: number) => {
    const to = laneStep(i, laneCount, 0);
    if (to === at) return;
    setEnterFrom(to > at ? "next" : "prev");
    setLaneAt(to);
  }, [at, laneCount]);
  // Carry on from last time (lastTime.ts): on a session's empty board, one line offers the actions the last one of this kind left.
  const brought = useMemo(() => lastMarkOf(rs.entries), [rs.entries]);
  const last = useLastTime({
    team: room && room.scope.kind !== "personal" ? room.scope : null, opening, kind, sessions,
    open: ready && live !== null && !ended && !rs.readOnly && rs.status === "live" && wasEmpty.current && !roundLive && !brought,
    onFound: (text) => setSaid(text),
  });
  const bringLast = () => {
    const r = room, from = last.offer;
    if (!r || r.readOnly || !from || from.cards.length === 0 || r.get(LAST_ID)) return;
    const at = Math.max(Date.now(), lastAdd.current + 1), scope = r.scope.key, into = opening.session;
    const made = broughtCards(from, me, at), old = new Map(made.map((m, i) => [m.id, from.cards[i]?.id ?? ""]));
    lastAdd.current = at + made.length;
    // On a phone the lane they go to is brought into sight.
    const lane = board.lanes.findIndex((l) => l.lane.id === made[0]?.card.lane);
    if (narrow && lane >= 0) showLane(lane);
    setFind(NO_FIND);
    setSaid("");
    // Only where nothing is yet: pressed by two people at once, the second write is refused and the first one's cards are there.
    const mark: Item = { t: "last", session: from.session, at: from.at, cards: made.length };
    const ops = [{ op: "set" as const, id: LAST_ID, value: mark, ifSeq: 0 }, ...broughtOps(made)], stored = new Map<string, number>();
    track(r.batch(ops, { onApplied: (i, seq) => { const id = ops[i]?.id; if (id) stored.set(id, seq); } }).catch(async (e: unknown) => {
      if (!r.get(LAST_ID)) throw e;
      // The other press knew less of the Board, or more, and brought other cards: theirs stand, and what only mine had goes again.
      if (!stored.has(LAST_ID)) await Promise.allSettled([...stored].map(([id, ifSeq]) => r.remove(id, { ifSeq })));
      return true;
    })).then((late) => {
      if (late || ctxRef.current.room !== r) return;
      setNotice((n) => (n?.tone === "ok" || n?.what === LAST_FAILED ? null : n));
      const marked = markTaken(mini.collab, scope, from.session, [...old.values()], into, true);
      offerUndo(r, {
        text: addedText(made.length), items: [], said: true, failed: LIST_UNDO_FAILED,
        restore: async () => {
          const { ops, ids, kept } = untouched(r, made, ctxRef.current.me.id);
          // All of them taken back, the line may offer them again; with one kept, the rest wait in the session they came from.
          const writes = kept > 0 ? ops : [...ops, { op: "del" as const, id: LAST_ID }], back = kept > 0 ? ids : [...old.keys()];
          if (writes.length > 0) await r.batch(writes);
          if (kept > 0) setNotice({ text: listKept(kept), tone: "ok" });
          else setSaid("The actions were taken off the board");
          void marked.then(() => markTaken(mini.collab, scope, from.session, back.map((id) => old.get(id) ?? ""), into, false));
          return writes.length > 0;
        },
      });
    }, failed(LAST_FAILED));
  };
  // A task done on the Board whose card still stands in another lane (doneOnBoard.ts): one line offers to move those cards, until
  // the person puts it away for this visit. It waits for everything else that has something to say over the board.
  const [doneAway, setDoneAway] = useState(false);
  const doneCards = useMemo(() => doneOnBoard(board, kind, cardTasks.value.shown), [board, kind, cardTasks.value]);
  // Everyone in the session hears it, once the room has it. What was brought in before the board loaded is not news.
  const heardLast = useRef<boolean | null>(null);
  useEffect(() => {
    if (!ready) { heardLast.current = null; return; }
    const before = heardLast.current, there = brought !== null && !brought.pending;
    heardLast.current = there;
    if (before === false && there) setSaid(broughtText(brought));
  }, [ready, brought]);
  // In the recap of the session they came from, those actions say which session took them up, by the title it has now.
  const taken = useMemo(() => {
    const titles = new Map(sessions.map((s) => [s.id, s.value.title])), out = new Map<string, string>();
    for (const [id, c] of cards) { const t = c.card.taken && titles.get(c.card.taken.session); if (t) out.set(id, t); }
    return out.size > 0 ? out : NO_AWAY;
  }, [cards, sessions]);
  // A card about a part (Trail, Labs; aboutPart.ts): a press on a part in the sketch starts a card about it in the lane where
  // such cards go (a review's "To change"), with a chip the person can take off before posting. Nothing is written until they
  // write and post the card as any other. Only where they can write, and not once the session has ended.
  const [aboutAsk, setAboutAsk] = useState<AboutAsk | null>(null);
  const aboutOpen = writable && !ended;
  const aboutTo = aboutLane(kind);
  useEffect(() => { setAboutAsk(null); }, [opening.session, kind]);
  useEffect(() => { if (!aboutOpen) setAboutAsk(null); }, [aboutOpen]);
  const clearAbout = useCallback(() => setAboutAsk(null), []);
  const startAbout = useCallback((about: CardAbout) => {
    setAboutAsk((was) => ({ about, n: (was?.n ?? 0) + 1 }));
    const i = board.lanes.findIndex((l) => l.lane.id === aboutTo);
    if (narrow && i >= 0) showLane(i);
  }, [board.lanes, aboutTo, narrow, showLane]);
  useSwipe(lanesRef, narrow && room !== null, (step) => showLane(laneStep(at, laneCount, step)));
  // Move cards by holding them (Labs; HoldCarry.tsx): a finger that rests on a card picks it up and carries it, through the
  // same drag state a mouse uses, so the lanes, the drop line and Card stacks answer it the same way.
  const holdLab = useHoldMoveLab();
  const holdLanes = useMemo(() => board.lanes.map((l) => l.lane.id), [board.lanes]);
  const holdTitle = useCallback((id: string) => board.lanes.find((l) => l.lane.id === id)?.lane.title ?? "", [board.lanes]);
  const holdCard = useCallback((id: string) => cardsRef.current.get(id), []);
  const holdCancel = useCallback(() => onDrag(null), [onDrag]);
  const hold = useHoldMove({
    on: holdLab && writable && !loading, lanesRef, narrow, at, showLane, stacks: stacks !== undefined && !found,
    laneIds: holdLanes, laneTitle: holdTitle, cardOf: holdCard,
    sameStack: stacks ? (a, b) => (stacks.under.get(a) ?? a) === (stacks.under.get(b) ?? b) : undefined,
    onLift: onDrag, onDrop, onStack: stacks ? onStackDrop : undefined, onCancel: holdCancel,
  });
  // Without that lab, a finger that rests on a card selects it.
  useHoldPick(lanesRef, !(holdLab && writable) && room !== null && !loading, (id) => { const c = cardsRef.current.get(id); if (c) act.pick(c, false); });
  // Life on the lane tabs (Labs; LaneLifeWatch.tsx): with one lane at a time, each hidden lane's tab shows who is on a card
  // there and how many cards others added there since you last had it open.
  const lifeLab = useLaneLifeLab();
  const life = useLaneLife({ on: lifeLab && narrow && !loading, board, shown: board.lanes[at]?.lane.id, title: holdTitle, live, me: me.id });
  // Within thumb reach (Labs, thumbReach.ts): a dock at the foot of a narrow session with the lane before and after,
  // "Add a card" for the lane shown, and Raise hand once live.
  const thumbLab = useThumbReachLab();
  const toAddField = () => {
    const input = lanesRef.current?.querySelector<HTMLTextAreaElement>("section.lane:not([hidden]) .lane-add textarea");
    input?.focus();
  };

  // Card reactions (Labs): each card's reactions, kept card by card so a reaction re-renders only its own card. While
  // the votes are hidden, each person sees only their own reactions: other people's would give a favourite away.
  const [reactOn, setReactOn] = useState(() => { try { return reactionsLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setReactOn(reactionsLab(s))); } catch { return undefined; } }, []);
  const lastReacts = useRef<ReadonlyMap<string, readonly ReactionView[]> | undefined>(undefined);
  const reacts = useMemo(() => {
    if (!reactOn) { lastReacts.current = undefined; return undefined; }
    const from = veiled ? entries.filter((e) => e.value.t !== "react" || e.value.by.id === me.id) : entries;
    const out = reactionsOf(from, me.id, lastReacts.current);
    lastReacts.current = out;
    return out;
  }, [reactOn, entries, me.id, veiled]);
  // The recap's small awards: the card with the most of each reaction, once the votes can be seen.
  const awards = useMemo(() => (reacts && !veiled ? awardsOf(reacts, (id) => cards.get(id)?.card.text) : undefined), [reacts, veiled, cards]);
  awardsNow.current = awards;

  // Catch up (Labs): the first time the board has loaded on this visit, what came in from other people since this
  // person was last here (on this device) is read once and kept for the visit; things that come in while the session
  // is open are seen as they land. When they were last here is kept on this device only, and moved on as they leave.
  const [catchUpOn, setCatchUpOn] = useState(() => { try { return catchUpLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setCatchUpOn(catchUpLab(s))); } catch { return undefined; } }, []);
  const seenRead = useRef(false);
  const [caught, setCaught] = useState<CatchUp | null>(null);
  // Remember which cards were actually reviewed, even if a teammate removes one during the walk.
  const [walked, setWalked] = useState<ReadonlySet<string>>(() => new Set());
  const [pulse, setPulse] = useState<{ id: string; n: number } | null>(null);
  useEffect(() => {
    if (!catchUpOn || !ready || !room || seenRead.current) return;
    seenRead.current = true;
    const since = lastSeen(room.scope.key, opening.session);
    if (since !== null) setCaught(catchUpOf(entries, board, me.id, since, veiled));
    markSeen(room.scope.key, opening.session);
  }, [catchUpOn, ready, room]);
  useEffect(() => {
    if (!catchUpOn || !room) return;
    const scope = room.scope.key, whose = onDevice.turn;
    // Out of sight (the window hidden, or another app in front of Creative) is away already: what comes in then was not seen,
    // so leaving from there does not move the time on.
    let shown = true, inFront = true;
    const inSight = () => inFront && document.visibilityState !== "hidden";
    const save = () => { if (shown && onDevice.turn === whose) markSeen(scope, opening.session); };
    const look = () => { const now = inSight(); if (!now) save(); shown = now; };
    try { inFront = mini.visible !== false; } catch { /* not hosted yet */ }
    shown = inSight();
    addEventListener("pagehide", save);
    document.addEventListener("visibilitychange", look);
    let off: (() => void) | undefined;
    try { off = mini.on("visibility", (v: boolean) => { inFront = v !== false; look(); }); } catch { /* the window alone tells */ }
    return () => { removeEventListener("pagehide", save); document.removeEventListener("visibilitychange", look); off?.(); save(); };
  }, [catchUpOn, room, opening.session]);
  // Cards that left the board since are skipped; the votes, once hidden, are no longer marked.
  const steps = useMemo(() => {
    if (!caught) return [];
    const here = new Set<string>();
    for (const l of board.lanes) for (const c of l.cards) here.add(c.id);
    return caught.steps.filter((id) => here.has(id) && (caught.cards.has(id) || !veiled));
  }, [caught, board, veiled]);
  const remaining = useMemo(() => steps.filter((id) => !walked.has(id)), [steps, walked]);
  const total = walked.size + remaining.length;
  const marks = useMemo(() => {
    if (!caught || !catchUpOn) return undefined;
    return new Map(remaining.map((id) => [id, markText(caught.cards.has(id), caught.votes.get(id) ?? 0)]));
  }, [caught, catchUpOn, remaining]);
  const closeCatchUp = useCallback(() => { setCaught(null); setWalked(new Set()); setPulse(null); }, []);
  // Each press brings the next card into sight (its lane first, on a narrow window), lights it for a moment and says
  // it in the status line; the keyboard stays on the button, so the next press is one key away.
  const stepCatchUp = () => {
    const id = remaining[0];
    if (!id) { closeCatchUp(); setSaid(""); return; }
    const lane = board.lanes.findIndex((l) => l.cards.some((c) => c.id === id));
    if (narrow && lane >= 0) showLane(lane);
    setFind(NO_FIND);
    setWalked((previous) => new Set(previous).add(id));
    setPulse((p) => ({ id, n: (p?.n ?? 0) + 1 }));
    const text = cards.get(id)?.card.text;
    setSaid(`${walked.size + 1} of ${total}: ${text ? oneLine(text, 60) : ""}`.trim());
    setTimeout(() => {
      const el = lanesRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`);
      el?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
    }, 0);
  };
  // Waiting for you (waitingFor.ts): when this person last had the session open, for the list; and, opened from a row there that
  // says something waits, that card or comment is shown first (landing.ts).
  useLooked(ready ? room.scope.key : undefined, opening.session);
  const [landing] = useState(() => takeLanding(opening.session));
  const light = (id: string) => setPulse((p) => ({ id, n: (p?.n ?? 0) + 1 }));
  useLanding({ to: landing, ready, board, narrow, showLane, lanesRef, light });
  // A link to one card, from another app: found again behind a search or in a closed stack, or said to be gone.
  useLanding({
    to: land ?? null, ready, board, narrow, showLane, lanesRef, light,
    before: () => { const top = land && stacks?.under.get(land.card); setFind(NO_FIND); if (top) setOpenStacks((was) => new Set(was).add(top)); },
    onDone: () => { if (land && room?.get(land.card)?.value.t !== "card") setNotice({ text: CARD_GONE, tone: "ok" }); onLanded?.(); },
  });
  const catchUpShown = catchUpOn && caught !== null && steps.length > 0;
  // A card this person moves to another lane is followed there, so it does not vanish from sight.
  useEffect(() => {
    if (!narrow || !landed.follow) return;
    const c = cards.get(landed.follow);
    const i = c ? board.lanes.findIndex((l) => l.lane.id === c.card.lane) : -1;
    if (i >= 0) showLane(i);
    // Only when a new card is followed, not on every board change.
  }, [landed.follow, narrow]);
  const [laneUid] = useState(() => `creative-lanes-${++laneSeq}`);
  // On a phone, a card being edited here that someone else moves to a lane not shown stays in the lane shown, so the
  // person keeps the draft, the keyboard and their place; one quiet line in the edit says where the card went. Closing
  // the edit lets it go there. Following it would switch the lane under someone typing; a wide screen shows every lane.
  const shownLane = narrow ? board.lanes[at]?.lane.id : undefined;
  const prevLanes = useRef<Map<string, string>>(new Map());
  const keptHere = held.current;
  for (const [id, lane] of keptHere) {
    const c = cards.get(id);
    if (!edits.current.has(id) || !c || c.card.lane === lane || lane !== shownLane) keptHere.delete(id);
  }
  if (shownLane !== undefined) {
    for (const id of edits.current.keys()) {
      const c = cards.get(id);
      if (c && !keptHere.has(id) && c.card.lane !== shownLane && prevLanes.current.get(id) === shownLane) keptHere.set(id, shownLane);
    }
  }
  prevLanes.current = new Map([...cards].map(([id, c]) => [id, c.card.lane] as const));
  const heldKey = [...keptHere].map(([id, lane]) => `${id}:${lane}`).join(",");
  const lanesShown = useMemo(() => {
    if (keptHere.size === 0) return { lanes: board.lanes, away: NO_AWAY };
    const away = new Map<string, string>();
    const lanes = board.lanes.map((l) => {
      const gone = l.cards.filter((c) => keptHere.has(c.id));
      let list = gone.length > 0 ? l.cards.filter((c) => !keptHere.has(c.id)) : l.cards;
      for (const [id, lane] of keptHere) {
        if (lane !== l.lane.id) continue;
        const c = cards.get(id)!;
        away.set(id, laneOptions.find((o) => o.value === c.card.lane)?.label ?? c.card.lane);
        const i = dropIndex(list, c, order === "votes");
        list = [...list.slice(0, i), c, ...list.slice(i)];
      }
      return list === l.cards ? l : { ...l, cards: list };
    });
    return { lanes, away };
  }, [board, heldKey, laneOptions, order]);
  // While someone looks for a card, each lane holds the ones that match, and any being edited here, so a draft stays open.
  const lanesFound = useMemo(() => !found ? lanesShown.lanes
    : lanesShown.lanes.map((l): LaneView => ({ lane: l.lane, cards: l.cards.filter((c) => found.has(c.id) || edits.current.has(c.id)) })), [lanesShown, found]);
  // The cards selected here, of those on screen: one a search hides or a closed stack covers is not acted on.
  lanesOnScreen.current = () => (found || !stacks ? lanesFound : lanesFound.map((l) => ({ lane: l.lane, cards: [...laneWithStacks(l.cards, stacks, openStacks)] })));
  const picked = useMemo(() => (loading ? [] : pickedCards(picks, lanesOnScreen.current())), [picks, lanesFound, stacks, openStacks, found, loading]);
  pickedNow.current = picked;
  const pickedIds = useMemo(() => (picked.length > 0 ? new Set(picked.map((c) => c.id)) : undefined), [picked]);
  useEffect(() => { if (picks.ids.size > 0) setSaid(pickedSaid(pickedNow.current.length)); }, [picks]);
  const unpick = useCallback(() => { setPicks(NO_PICKS); setSaid("Nothing is selected"); }, []);
  const picking = picked.length > 0;
  // Where they can go: not a lane that all of them are in already.
  const lanesToGo = useMemo(() => laneOptions.filter((o) => picked.some((c) => laneOf(c.card, kind).id !== o.value)), [laneOptions, picked, kind]);
  // Copy to another session (copyCards.ts): the selected cards, in the order they have here, as one step with one Undo.
  const copyTo = useMemo(() => (picking ? copyTargets(sessions, opening.session) : []), [picking, sessions, opening.session]);
  const copying = useRef(false);
  const copyToSession = (to: CopyTarget) => {
    const r = room, going = pickedNow.current;
    if (!r || going.length === 0 || copying.current) return;
    copying.current = true;
    setSaid("");
    const scope = r.scope.key, words = cardsText(going.length), made = copiesOf(going, to.kind, me, Date.now()), what = `${words} could not be copied to ${to.title}`;
    void track(inSession(mini.collab, scope, to.session, (o) => o.batch(made.map((m) => ({ op: "set" as const, id: m.id, value: m.card }))))).then(() => {
      if (ctxRef.current.room !== r) return;
      setNotice((n) => (n?.tone === "ok" || n?.what === what ? null : n));
      offerUndo(r, {
        text: `${words} copied to ${to.title}`, items: [], failed: `The cards were not taken off ${to.title}`,
        ...(onOpenSession ? { open: { label: `Open ${to.title}`, run: () => onOpenSession(to.session) } } : {}),
        restore: () => inSession(mini.collab, scope, to.session, async (o) => {
          const { ops, kept } = untouched(o, made, me.id);
          if (ops.length > 0) await o.batch(ops);
          if (kept > 0) setNotice({ text: listKept(kept), tone: "ok" });
          else setSaid(`${words} taken off ${to.title}`);
          return ops.length > 0;
        }),
      });
    }, failed(what)).finally(() => { copying.current = false; });
  };
  useEffect(() => {
    if (!picking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || typingIn(e.target) || draggingRef.current || overlayOpen()) return;
      e.preventDefault();
      unpick();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [picking, unpick]);
  // Enter in the search goes to the first card found; with one lane at a time, to the first lane that has one if this has none.
  const goToFound = () => {
    const first = lanesFound.findIndex((l) => l.cards.length > 0);
    if (first < 0) return;
    if (narrow && !lanesFound[at]?.cards.length) showLane(first);
    setTimeout(() => lanesRef.current?.querySelector<HTMLElement>("section.lane:not([hidden]) .card[data-card]")?.focus(), 0);
  };

  // For people who are not the host: when the host puts another card on screen, say so once in the status line, and
  // on a narrow screen bring the stage into sight if it has scrolled away. Focus stays where it was (the add field);
  // someone part way through writing a card keeps it in sight, and the card's "On screen" tag says it instead.
  const stageBox = useRef<HTMLElement | null>(null);
  const heardSpot = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!ready || !running) { heardSpot.current = undefined; return; }
    const before = heardSpot.current;
    heardSpot.current = stageId;
    // What was already on screen when the board loaded is not news, nor is the stage going quiet.
    if (before === undefined || stageId === null || stageId === before || canShow) return;
    // Full view reads the new card out itself; the stage has no live region, so this line is the one that says it.
    const text = full ? "" : shownCard ? `${ON_SCREEN_SAID} ${oneLine(shownCard.text, 60)}` : ON_SCREEN_SAID;
    setSaid("");
    const t = setTimeout(() => setSaid(text), 0);
    const el = stageBox.current;
    if (narrow && el && !writing()) {
      const r = el.getBoundingClientRect();
      if (r.top < 0 || r.bottom > window.innerHeight) el.scrollIntoView?.({ block: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
    }
    return () => clearTimeout(t);
  }, [stageId, ready, running]);

  // The session starting or ending is said once in the status line, to everyone: the bar and the start section change
  // without a word otherwise. Opening the board on a session that is already running or over is not news.
  // The phase is read from the live session itself: the board's copy of it can lag a render behind a new live session.
  // The line is set a moment after the status is emptied, so the same words said again are heard again; a later render
  // must not cancel that, so the timer is only dropped by the next announcement or when the screen goes.
  const heardPhase = useRef<{ live: LiveSession; phase: string } | undefined>(undefined);
  const phaseSay = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(phaseSay.current), []);
  useEffect(() => {
    const phase = ready && live ? live.snapshot()?.phase ?? "idle" : undefined;
    if (!live || phase === undefined) { heardPhase.current = undefined; return; }
    const before = heardPhase.current?.live === live ? heardPhase.current.phase : undefined;
    heardPhase.current = { live, phase };
    if (before === undefined || before === phase || phase === "idle") return;
    clearTimeout(phaseSay.current);
    setSaid("");
    phaseSay.current = setTimeout(() => setSaid(phase === "live" ? SESSION_STARTED_SAID : SESSION_ENDED_SAID), 0);
  }, [running, ended, ready, live]);

  const start = useCallback(() => host(ctxRef.current.live?.start({ title: opening.title, kind: opening.kind }), START_FAILED), [host, opening.title, opening.kind]);

  // The voting rules are one entry of the room, written whole: the last person to set them wins.
  const setRules = useCallback((next: VoteRules) => {
    const { room: r, me: self } = ctxRef.current;
    if (!r) return;
    track(r.update(RULES_ID, { t: "rules", votes: next.votes, hidden: next.hidden, by: self, at: Date.now() }))
      .then(() => retried(RULES_ID, RULES_FAILED), failed(RULES_FAILED, RULES_ID));
  }, [failed, retried, track]);
  const showVotes = useCallback(() => setRules({ ...ctxRef.current.rules, hidden: false }), [setRules]);
  // Writing round (Labs): one entry of the room, written whole. Whoever runs the session starts it for everyone, and
  // finishing it early writes it again with an end of now.
  const setRound = useCallback((next: Round) => {
    const { room: r } = ctxRef.current;
    if (!r) return;
    track(r.update(ROUND_ID, next)).then(() => retried(ROUND_ID, ROUND_FAILED), failed(ROUND_FAILED, ROUND_ID));
  }, [failed, retried, track]);
  const startRound = (minutes: number) => setRound(newRound(minutes, ctxRef.current.me, Date.now()));
  // Session helper (Labs, helper.ts): invited from More, it then keeps its own line above the board.
  const helperOn = useHelperLab();
  const helper = useMemo(() => (helperOn ? helperOf(rs.entries) : null), [helperOn, rs.entries]);
  const inviteHelper = () => {
    const { room: r, me: self } = ctxRef.current;
    if (r) track(r.update(HELPER_ID, helperInvite(self, Date.now()))).catch(failed("The helper was not invited"));
  };
  const here = useMemo(() => peers.map((p) => p.id), [peers]);
  const finishRound = useCallback(() => { if (round) setRound(finished(round, ctxRef.current.me, Date.now())); }, [round, setRound]);
  // A round starting or ending is said once to everyone. When it ends, the cards that were face down turn over into their
  // lanes one after another, in the order they were written (not under reduced motion). A round already on or over when
  // the board loaded is not news.
  const [turning, setTurning] = useState<ReadonlyMap<string, number>>(NO_TURN);
  const heardRound = useRef<{ live: boolean; down: readonly Down[] } | null>(null);
  useEffect(() => {
    // This is one pane's display setting, not a start or finish by the shared round's organizer.
    if (!ready || !roundLabOn) { heardRound.current = null; return; }
    const before = heardRound.current;
    heardRound.current = { live: roundLive, down };
    if (!before || before.live === roundLive) return;
    let text: string;
    if (roundLive && round) {
      const mins = Math.max(1, Math.round((round.ends - round.starts) / 60_000));
      text = `A writing round has started: ${minutesText(mins)}. Other people's cards stay face down until it ends.`;
    } else {
      text = overText(roundTally);
      if (before.down.length > 0 && motionLevel() === "full") setTurning(new Map(before.down.map((d, i) => [d.id, i])));
    }
    setSaid("");
    const t = setTimeout(() => setSaid(text), 0);
    return () => clearTimeout(t);
  }, [roundLive, ready, roundLabOn]);
  useEffect(() => {
    if (turning.size === 0) return;
    const t = setTimeout(() => setTurning(NO_TURN), TURN_MS);
    return () => clearTimeout(t);
  }, [turning]);
  // Hidden votes shown: the counts come in one card after another (not under reduced motion), and everyone hears it once.
  // Rules that were already set when the board loaded are not news.
  const [revealing, setRevealing] = useState(false);
  const heardRules = useRef<VoteRules | null>(null);
  useEffect(() => {
    if (!ready) { heardRules.current = null; return; }
    const before = heardRules.current;
    heardRules.current = rules;
    if (!before || before.hidden === rules.hidden) return;
    setSaid("");
    const t = setTimeout(() => setSaid(rules.hidden ? "Votes are hidden until they are shown." : "Votes are shown."), 0);
    if (!rules.hidden && motionLevel() === "full") setRevealing(true);
    return () => clearTimeout(t);
  }, [rules, ready]);
  useEffect(() => {
    if (!revealing) return;
    const t = setTimeout(() => setRevealing(false), REVEAL_MS);
    return () => clearTimeout(t);
  }, [revealing]);
  // The voting choices replace the menu rows. Returning from them keeps the keyboard on the Voting row.
  const [menuView, setMenuView] = useState<"main" | "voting" | "round">("main");
  const votingRow = useRef<HTMLSpanElement>(null);
  const roundRow = useRef<HTMLSpanElement>(null);
  const menuSwitched = useRef(false);
  useLayoutEffect(() => {
    if (!menuSwitched.current || !menu) return;
    menuSwitched.current = false;
    const returned = menuView === "main" ? (roundRow.current ?? votingRow.current)?.closest<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)') : null;
    (returned ?? document.querySelector<HTMLElement>('[role="menu"][aria-label="Session options"] button[role="menuitem"]:not(:disabled)'))?.focus();
  }, [menuView, menu]);
  const showMenuView = (v: "main" | "voting" | "round") => () => { menuSwitched.current = true; setMenuView(v); };
  // The keyboard shortcuts: `?` anywhere outside a field, or More. From the menu the sheet opens once the menu has handed
  // the keyboard back to More, so closing the sheet returns it there.
  const [keysOpen, setKeysOpen] = useState(false);
  const openKeys = useCallback(() => setKeysOpen(true), []);
  useHelpKey(openKeys);
  // The keyboard is never left on nothing: when what had it goes (the stage or Full view as the card leaves the screen,
  // a notice put away, a card deleted), it goes to the card that was on screen, else the lane's card, else its add field.
  const screen = useRef<HTMLElement | null>(null);
  // Hop in (hop.ts): opened from a row, a ticket or the starting-now bar, the screen grows out of what was pressed; when
  // it can't, the session slides in as before.
  const [hop] = useState(() => takeHop());
  const hopped = enter && hop !== null;
  useLayoutEffect(() => { if (hopped && !playHop(screen.current, hop)) screen.current?.classList.add("slide-in"); }, []);
  const lastStage = useRef<string | null>(null);
  if (stageId !== null) lastStage.current = stageId;
  // A card moved from its menu goes with the keyboard to its new lane; on a phone that lane is shown a render later,
  // so the card is remembered (followFocus) until it can take the keyboard.
  useEffect(() => {
    const follow = followFocus.current;
    if (follow === null) return;
    const { id } = follow;
    if (!follow.sure && !focusLost()) { followFocus.current = null; return; }
    const el = lanesRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`);
    if (!el) { followFocus.current = null; return; }
    if (el.closest("[hidden]")) return;
    followFocus.current = null;
    el.focus();
  });
  // Opened from the list: the row or button pressed there went with the list, so the keyboard starts at this session's title.
  useEffect(() => {
    if (enter && focusLost()) screen.current?.querySelector<HTMLElement>(".heading h1")?.focus({ preventScroll: true });
  }, []);
  useKeepFocus(screen, (lost) => {
    const lanes = lanesRef.current;
    const open = (el: HTMLElement | null | undefined) => (el && !el.closest("[hidden]") ? el : null);
    // Ending the session from the live bar, or the host ending it under the stage or Full view: the keyboard goes to the
    // recap, which opens for the end.
    if (lost.closest(".live-bar, .live-bar-group, .stage, .creative-focus") && ctxRef.current.live?.snapshot()?.phase === "ended") {
      const recap = screen.current?.querySelector<HTMLElement>(".recap-toggle");
      if (recap) { recap.focus({ preventScroll: true }); return; }
    }
    const moved = (lost.closest(".card[data-card]") as HTMLElement | null)?.dataset.card;
    const home = moved ? lanes?.querySelector<HTMLElement>(`[data-card="${CSS.escape(moved)}"]`) : null;
    const stays = moved !== undefined && letGone.current.delete(moved);
    if (home?.closest("[hidden]") && !stays) { followFocus.current = moved ? { id: moved } : null; return; }
    const was = lost.closest(".stage, .creative-focus") && lastStage.current;
    const to = open(home)
      ?? (was ? open(lanes?.querySelector<HTMLElement>(`[data-card="${CSS.escape(was)}"]`)) : null)
      ?? open(lanes?.querySelector<HTMLElement>('section.lane:not([hidden]) .card[tabindex="0"]'))
      ?? open(lanes?.querySelector<HTMLElement>("section.lane:not([hidden]) .lane-add textarea"));
    to?.focus();
  });
  const focusLabel = useCallback((id: string): string | null => {
    const c = cards.get(id);
    return c ? oneLine(c.card.text, 40) : null;
  }, [cards]);

  return (
    // Cards about a part show their chips in a build session with Build an app together on, whose stage starts them.
    <AboutLab.Provider value={togetherOn}>
    <AnswersProvider value={answers}>
    <CardTasksProvider value={cardTasks.value}>
    <main ref={screen} class={`creative-app session ${kind}${enter && !hopped ? " slide-in" : ""}${roundLive ? " round-on" : ""}`}>
      <header class="bar">
        <IconButton icon="left" label="All sessions" onClick={onBack} />
        {marksOn && <SessionMark session={opening.session} kind={kind} cards={rs.status === "loading" ? 0 : board.cards} when={markWhen(opening, Date.now(), onNow(opening, Date.now()))} size="head" />}
        <div class="heading">
          <SessionTitleM title={opening.title} rename={rs.readOnly ? undefined : renameTo} onError={renameFailed} save={room ? saveState : null} />
          <p class="muted"><span class="kind-item"><Icon name={KIND_ICON[kind]} size={12} />{KIND_LABEL[kind]}</span>{board.cards > 0 && <span class="tally"> · {tallyOf(board)}</span>}{/* Someone who can only look is told so in words, where the board says what it is. */}{room && rs.readOnly && rs.status !== "loading" && <span class="view-only"> · View only</span>}{origin && !trail && <span class="origin"> · {origin.text}</span>}{originBack && !trail && <Button kind="ghost" size="sm" class="origin-back" onClick={() => { void openSource(originBack.app, originBack.params); }}>{`Open in ${APP_NAME[originBack.app]}`}</Button>}{origin?.sent && sentBack && !trail && <Button kind="ghost" size="sm" class="origin-back" onClick={() => { void openSentSource(); }}>{sentBack}</Button>}{onTasks && <OnTasksChip on={onTasks} />}</p>
          {(!!trail?.length || !!where.chip) && (
            <div class="session-trail">
              <Trail stops={(trail ?? []).map((s, i) => ({ app: TRAIL_APP_NAME[s.from], icon: TRAIL_APP_ICON[s.from], title: s.title, where: TRAIL_HERE_WHERE[s.from], ...(trailHere[i] ? { here: trailHere[i] } : {}), ...(s.back ? { onOpen: () => { const b = s.back; if (b) void openSource(s.from, b); } } : {}) }))}
                here={{ app: "Creative", icon: TRAIL_APP_ICON.creative, title: opening.title, ...(where.chip ? { open: where.chip } : {}) }} />
              {where.sheet}
            </div>
          )}
          {/* The screen in the session (Labs, ScreenPeek.tsx): a small sketch of the Builder app a review session is about. */}
          <ScreenPeek session={opening.session} kind={kind} entries={rs.entries} onPart={aboutOpen ? startAbout : undefined} />
        </div>
        <span class="grow" />
        {room && (doorway ? <SessionDoorway room={room} peers={rs.room === room ? peers : []} onOverflow={showPeopleList} /> : <PeopleHereM peers={peers} onOverflow={showPeopleList} />)}
        {room && inviteOn && room.scope.kind !== "personal" && <InviteButton open={inviting} onOpen={() => setInviting(true)} />}
        {room && <StatusPill scope={room.scope} peers={peers} status={rs.status} compact />}
        {room && hasMenu && <IconButton icon="more" label="More" haspopup="menu" expanded={menu !== null} onClick={(e) => { setMenuView("main"); setMenu(menu ? null : menuAt(e)); }} />}
      </header>
      {menu && menuView === "voting" && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="Session options" onClose={() => setMenu(null)}>
          <MenuItem icon="left" onClick={showMenuView("main")}>Back</MenuItem>
          <MenuSep />
          {VOTE_BUDGETS.map((n) => (
            <MenuItem key={n} check={rules.votes === n} onClick={() => { setMenu(null); setRules({ ...rules, votes: n }); }}>{budgetText(n)}</MenuItem>
          ))}
          <MenuSep />
          <MenuItem icon={rules.hidden ? "eyeoff" : "eye"} check={rules.hidden} onClick={() => { setMenu(null); setRules({ ...rules, hidden: !rules.hidden }); }}>{HIDE_VOTES}</MenuItem>
        </Popover>
      )}
      {menu && menuView === "round" && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="Session options" onClose={() => setMenu(null)}>
          <MenuItem icon="left" onClick={showMenuView("main")}>Back</MenuItem>
          <MenuSep />
          {ROUND_MINUTES.map((n) => (
            <MenuItem key={n} icon="clock" onClick={() => { setMenu(null); startRound(n); }}>{`Write for ${minutesText(n)}`}</MenuItem>
          ))}
        </Popover>
      )}
      {menu && menuView === "main" && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="Session options" onClose={() => setMenu(null)}>
          {/* The actions people reach for most come first, then the order of the cards as one checked pair. A row
              that does not apply here is left out, not greyed. */}
          {copyable && <MenuItem icon="copy" onClick={() => { setMenu(null); void copy(); }}>Copy summary</MenuItem>}
          {copyable && <MenuItem icon="note" onClick={() => { setMenu(null); void putOnBoard(); }}>Put on a board</MenuItem>}
          {copyable && <MenuItem icon="puzzle" onClick={() => { setMenu(null); void makeApp(null); }}>Make an app from this</MenuItem>}
          {canCopy() && <MenuItem icon={TASK_ICON} onClick={() => { setMenu(null); void addToTask(); }}>{ADD_TO_TASK}</MenuItem>}
          {canRun && veiled && <MenuItem icon="eye" onClick={() => { setMenu(null); showVotes(); }}>{SHOW_VOTES}</MenuItem>}
          {toBuild.length > 0 && <MenuItem icon="wand" onClick={() => { setMenu(null); void fanOutToBuilder(); }}>{fanOutLabel(toBuild.length)}</MenuItem>}
          {live && playOn && peers.some((p) => p.id !== me.id) && (
            <MenuItem icon="hand" onClick={() => { setMenu(null); sendWave(live, null); }}>Wave at everyone</MenuItem>
          )}
          {live && playOn && peers.some((p) => p.id !== me.id) && (
            <MenuItem icon="send" onClick={() => { setMenu(null); setTimeout(() => openSay(live), 0); }}>Say something</MenuItem>
          )}
          {live && playOn && (
            <MenuItem icon="speaker" check={soundsOn} onClick={() => { setMenu(null); setSoundOn(!soundsOn); setSaid(soundsOn ? "Sounds off" : "Sounds on"); }}>Play sounds</MenuItem>
          )}
          {live && (
            <MenuItem icon="users" onClick={() => { setMenu(null); setPeople(!showPeople); }}>{showPeople ? "Hide people" : "Show people"}</MenuItem>
          )}
          {canRun && <MenuItem icon="sliders" sub={rulesSummary(rules)} onClick={showMenuView("voting")}><span ref={votingRow}>Voting</span></MenuItem>}
          {canRun && roundLabOn && (roundLive
            ? <MenuItem icon="check" onClick={() => { setMenu(null); finishRound(); }}>Finish the writing round</MenuItem>
            : <MenuItem icon="edit" onClick={showMenuView("round")}><span ref={roundRow}>Writing round</span></MenuItem>)}
          {helperOn && !rs.readOnly && !helper && <MenuItem icon="wand" agent onClick={() => { setMenu(null); inviteHelper(); }}>Invite the helper</MenuItem>}
          <TogetherMenuRow kind={kind} onPick={() => setMenu(null)} />
          <MenuItem icon="keyboard" shortcut="?" onClick={() => { setMenu(null); setTimeout(openKeys, 0); }}>{SHORTCUTS_TITLE}</MenuItem>
          {sortable && <MenuSep />}
          {sortable && ORDERS.map((o) => (
            <MenuItem key={o.value} check={order === o.value} onClick={() => { setMenu(null); setOrder(o.value); keepOrder(opening.session, o.value); }}>{o.label}</MenuItem>
          ))}
          {dimmable && <MenuSep />}
          {dimmable && (
            <MenuItem check={dim} onClick={() => { setMenu(null); setDim(!dim); setSaid(dim ? DIM_OFF_SAID : DIM_ON_SAID); }}>{DIM_LABEL}</MenuItem>
          )}
        </Popover>
      )}
      {inviting && inviteOn && room && <InviteSheet session={opening.session} title={opening.title} kind={kind} scope={room.scope} here={peers.length}
        door={live ? { closed: !!door.mine, onChange: door.setClosed } : undefined} onClose={() => setInviting(false)} />}
      {copyable && makeTasks.sheet}
      <DoorKnocks door={door} onSaid={setSaid} />
      <DoorScreen door={door} guest={!!room && isGuest(room.scope)} onBack={onBack} />
      {keysOpen && <KeyboardSheet groups={SESSION_SHORTCUTS} readonly={rs.readOnly} onClose={() => setKeysOpen(false)} />}

      {/* One message at a time: a room that failed to open says so before anything else, then a failed action or a
          card draft to review, then being offline, then a quiet confirmation. The room offers no retry, so no Try again.
          A failure comes a moment after the change was shown: its slot opens, so the board eases down rather than jumps.
          Cards whose tasks are done on the Board come last: they can wait. */}
      {error ? <ErrorNote error={error} /> : undoShown && undoOffer ? (
        <UndoNotice text={undoOffer.text} said={undoOffer.said} open={undoOffer.open} onUndo={undoRemoval} onDismiss={dropUndo} hold={holdUndo} />
      ) : notice?.tone === "error" || (notice && !offlineLine) ? (
        <NoticeSlot class="creative-error-slot"><Banner class="creative-notice" tone={notice.tone === "error" ? "danger" : "ok"} role={notice.tone === "error" ? "alert" : "status"} onDismiss={() => setNotice(null)}>{notice.text}</Banner></NoticeSlot>
      ) : offlineLine ? (
        <NoticeSlot class="creative-offline-slot"><Banner class="creative-notice creative-offline" tone="info" icon="cloudoff" toneLabel="" role="status">{rs.readOnly ? OFFLINE_VIEW_TEXT : OFFLINE_TEXT}</Banner></NoticeSlot>
      ) : doneCards && !doneAway && !showDraft && !catchUpShown && !last.offer && (
        <NoticeSlot class="creative-error-slot"><Banner class="creative-notice" tone="info" toneLabel="" role="status" onDismiss={() => setDoneAway(true)}
          action={rs.readOnly ? undefined : <Button size="sm" onClick={() => act.moveMany(doneCards.lane.id, doneCards.cards)}>{moveDoneLabel(doneCards)}</Button>}>{doneOnBoardText(doneCards.cards.length)}</Banner></NoticeSlot>
      )}
      {showDraft && (
        <NoticeSlot class="creative-error-slot">
          <Banner key={draft.id} class="creative-notice" tone="danger" role="alert" title={draft.reason}
            dismissLabel="Dismiss card draft" onDismiss={() => setDrafts(previous => previous.filter(d => d.id !== draft.id))}>
            <input class="inp" aria-label="Card draft" readOnly value={draft.text} />
            {drafts.length > 1 && <span>{drafts.length - 1} more to review</span>}
          </Banner>
        </NoticeSlot>
      )}

      {live && (
        <>
          <LiveHeader live={live} opening={opening} onPeople={showPeopleList} onStart={start} onSaid={setSaid} next={copyable ? next : nextOne} readonly={rs.readOnly} cards={!loading && board.cards > 0} />
          <LivePhone live={live} title={opening.title} card={stageView} order={phoneOrder} voted={rs.readOnly || !onStage || (spent !== undefined && !onStage.mine) ? undefined : onStage.mine}
            onVote={() => { if (onStage) act.vote(onStage); }} onShow={(id) => act.show(id)} />
          {/* One stage for as long as a card is on screen: another card cross-fades into it (see Stage). */}
          {/* The slot opens to the stage's height as it arrives, and closes under the picture of it as it leaves, so the
              board below glides rather than jumps. */}
          {stageView && <div class="stage-slot"><Stage view={stageView} pending={shownPending} canShow={canShow} onTakeOff={() => act.show(null)} onFull={() => setFull(true)} box={stageBox} /></div>}
          {fullOpen && stageView && (
            <FocusView view={stageView} card={cards.get(stageView.id)} pending={shownPending} readonly={rs.readOnly} onVote={act.vote} onClose={() => setFull(false)} veiled={veiled} spent={spent} />
          )}
          {!stageView && stageLeaving && (
            <div class="stage-slot closing" aria-hidden="true">
              {/* Drawn as the stage was, its buttons included (as pictures), so it leaves at the height it had. */}
              <section class="stage leaving" aria-hidden="true">
                <span class="stage-label"><Icon name="eye" size={12} />{STAGE_LABEL}</span>
                <div class="stage-swap"><p class="stage-text">{stageLeaving.text}</p></div>
                <span class="muted stage-meta">{stageLeaving.lane} · {stageLeaving.by}</span>
                <span class="stage-actions">
                  <span class="btn sm"><Icon name="window" size={14} />Full view</span>
                  {canShow && <span class="btn sm"><Icon name="eyeoff" size={14} />Take off screen</span>}
                </span>
              </section>
            </div>
          )}
        </>
      )}

      {room && !loading && roundLive && round && (
        <RoundBar round={round} count={roundTally} canRun={canRun} onFinish={finishRound} />
      )}
      {room && !loading && kind === "build" && (
        <BuildTogether room={room} entries={rs.entries} board={board} kind={kind} me={me} peers={peers} session={opening.session} title={opening.title} readOnly={rs.readOnly}
          onPart={aboutOpen ? startAbout : undefined} pointing={aboutOpen ? aboutAsk?.about : undefined} />
      )}
      {room && !loading && (rules.votes > 0 || veiled) && (
        <VoteMeter rules={rules} left={left} used={used} canRun={canRun} onShow={showVotes} nudged={nudge > 0} />
      )}
      {room && !loading && catchUpShown && caught && (
        <CatchUpLine caught={caught} steps={total} walked={walked.size} hues={hues} onStep={stepCatchUp} onClose={() => { closeCatchUp(); setSaid(""); }} />
      )}
      {last.offer && !catchUpShown && <LastTimeLine last={last.offer} title={opening.title} onBring={bringLast} onClose={() => { last.close(); setSaid(""); }} />}
      {/* Catch me up (Labs, catchMeUp.ts): the story so far for someone who walks in late or looks away. */}
      {room && !loading && (
        <CatchMeUp live={live} scope={room.scope.key} session={opening.session} ready={ready} entries={entries} board={board} me={me.id} veiled={veiled} round={round} peers={peers} hues={hues} lanesRef={lanesRef} narrow={narrow} showLane={showLane} onJump={() => setFind(NO_FIND)} />
      )}
      {room && !loading && helper && (
        <SessionHelper room={room} helper={helper} entries={rs.entries} board={board} kind={kind} veiled={veiled} roundOn={roundLive} roundStarts={round?.starts ?? null}
          ended={ended} me={me} readOnly={rs.readOnly} here={here} stacks={stacks} spot={spot} track={track} failed={failed} said={setSaid} />
      )}
      {room && !loading && findable && (
        <FindCards find={find} onFind={setFind} counts={counts} found={found?.size ?? board.cards} total={board.cards} onGo={goToFound} />
      )}
      {(room || loading) && (
        <div class={`work${showPeople && live ? " with-people" : ""}`}>
          {room && <ReconnectingM reconnecting={reconnecting} />}
          {pourOn && room && !loading && !rs.readOnly && (
            <SessionPour lanes={board.lanes} peers={peers} lanesRef={lanesRef} showLane={showLane} add={addHere}
              dragged={() => { const d = draggingRef.current; return d ? cards.get(d.id) ?? null : null; }} />
          )}
          {narrow && !loading && (
            <LaneSwitch
              lanes={board.lanes.map((l) => ({ id: l.lane.id, title: l.lane.title, count: found ? l.cards.filter((c) => found.has(c.id)).length : l.cards.length, panel: `${laneUid}-${l.lane.id}`, life: life.lives.get(l.lane.id) }))}
              active={at} onPick={showLane}
            />
          )}
          {/* Once the lane that came in has slid into place, its cards play their own arrivals again (styles.css). */}
          <div class={`lanes${narrow ? " one" : ""}${most !== undefined ? " lit" : ""}${dimmed ? " dim-cold" : ""}`} ref={lanesRef} onFocusIn={onLanesFocus} data-enter={narrow && enterFrom ? enterFrom : undefined}
            onAnimationEnd={(e) => { if (e.animationName === "creative-lane-in" && (e.target as Element).parentElement === e.currentTarget) setEnterFrom(null); }}
            aria-busy={loading ? "true" : undefined}>
            {loading ? slowLoad && <BoardSkeleton /> : lanesFound.map((l, i) => (
              <LaneColumn
                key={l.lane.id} view={l} laneOptions={laneOptions} readonly={rs.readOnly} spot={spot} canShow={canShow} act={act} onAdd={addHere} onAddList={addList} unsent={unsent} session={opening.session}
                starters={fresh ? STARTERS[kind][l.lane.id] : undefined} shortcut={i === 0} others={board.cards > 0} landed={landed.ids} follow={landed.follow} arrived={arrived}
                drag={dragging} onDrag={touchOnly ? undefined : onDrag} onDrop={onDrop} onSort={canSort ? onSort : undefined} dropAt={dropAt?.get(l.lane.id)} holdOver={hold.over === l.lane.id}
                panel={narrow ? `${laneUid}-${l.lane.id}` : undefined} hidden={narrow && i !== at} away={lanesShown.away} most={most} hues={most !== undefined ? hues : undefined}
                marks={marks} pulse={pulse} picked={pickedIds} reacts={reacts} meId={me.id} onTheBoard={onTheBoard}
                every={found ? lanesShown.lanes[i]?.cards : undefined}
                stacks={found ? undefined : stacks} stackNames={stackNames} openStacks={openStacks} onStackToggle={onStackToggle} onStackDrop={stacks && !touchOnly ? onStackDrop : undefined}
                veiled={veiled} spent={spent} revealing={revealing}
                pile={piles.get(l.lane.id)} turning={turning.size > 0 ? turning : undefined}
                about={aboutAsk && aboutOpen && l.lane.id === aboutTo ? aboutAsk : undefined} onAboutClear={clearAbout}
              />
            ))}
            {live && <ReactionFloatM live={live} floats={!playOn} />}
            {!loading && <SessionPins session={opening.session} lanesRef={lanesRef} me={me} peers={peers} readonly={rs.readOnly} open={landing && "pin" in landing ? landing.pin : undefined} />}
            {live && playOn && <PlayAir live={live} host={lanesRef} />}
            {room && !loading && occasion && <OccasionLights occasion={occasion} here={hereIds} hues={hereHues} />}
            {signalRoom && live && playOn && <PlaySays live={live} room={signalRoom} me={me.id} host={lanesRef} />}
          </div>
          {picking && (
            <PickedBar count={picked.length} lanes={lanesToGo} readonly={rs.readOnly} sessions={copyTo} onCopyTo={copyToSession} onMove={act.moveMany} onLabel={act.labelMany} onTasks={copyable ? onPickedTasks : undefined} voted={picked.every((c) => c.mine)} left={left} onVote={act.voteMany} onCopy={act.copyMany} onDelete={act.removeMany} onClear={unpick} />
          )}
          {holdLab && writable && <HoldMoveSaid said={hold.said} />}
          {lifeLab && narrow && <span class="sr-only lane-life-said" role="status" aria-live="polite">{life.said}</span>}
          {thumbLab && narrow && !loading && room && (
            <ThumbDock lanes={board.lanes.map((l) => l.lane)} at={at} onStep={showLane} onAdd={toAddField} readonly={rs.readOnly} live={live ?? null}
              fresh={(id) => (life.lives.get(id)?.fresh ?? 0) > 0} />
          )}
          {showPeople && live && (
            <aside ref={peopleList} class="people" aria-label="People" tabIndex={-1}
              onKeyDown={e => {
                const from = peopleFrom.current, session = screen.current, panel = e.currentTarget;
                if (!from || !session || e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.repeat ||
                    !panel.contains(panel.ownerDocument.activeElement)) return;
                // The overflow button may have vanished when somebody left. Keep a way back to this session’s controls.
                const to = from.isConnected && session.contains(from) ? from : session.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]');
                if (!to?.isConnected) return;
                e.preventDefault();
                peopleFrom.current = null;
                to.focus();
              }}>
              <h2>People</h2>
              <PeopleList session={live} focusLabel={focusLabel} doorway={doorway} />
            </aside>
          )}
        </div>
      )}
      {room && board.cards > 0 && <RecapPanel recap={recap} canCopy={copyable} onCopy={onRecapCopy} onCopyLane={onRecapCopyLane} onSave={onRecapSave} next={over === "again" ? undefined : next} ended={ended} session={opening.session} arrive={wasEmpty.current} offline={offline} veiled={veiled} awards={awards} themes={themes} taken={taken} tasks={outcomes} onTasks={onTasks} sentOn={sentOn} onSentOpen={onSentOpen} canVote={!rs.readOnly && !ended} />}
      {room && keysLine && <p class="keys-line muted">{rs.readOnly ? READ_KEYS : CARD_KEYS}</p>}
      {signalRoom && live && playOn && <PlayTray live={live} room={signalRoom} me={me.id} />}
      {room && live && playOn && <PlaySayBox live={live} />}
      {room && (playOn || occasionsOn) && <PlayMoments entries={rs.entries} cards={board.cards} here={hereIds} hues={hereHues} veiled={veiled} ready={loaded && rs.room === room}
        base={playOn} extra={occasionMoments} />}
      {/* The screen's one hidden status line: what a key press did, or that the board is still loading. */}
      <span class="sr-only" role="status">{slowLoad ? "Loading the board" : said}</span>
    </main>
    {cardTasks.dialog}
    </CardTasksProvider>
    </AnswersProvider>
    </AboutLab.Provider>
  );
}
