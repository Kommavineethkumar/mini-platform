// Tips while you learn Creative (Labs): someone new learns the board by doing it, one short tip at a time, at the moment
// it is useful, never as a tour. The rules are here (pure); SessionTips.tsx draws the tip beside the control it is about.
//
// What makes them gentle:
// - one tip at a time, each about one thing a person can do right now, pointing at the real control;
// - a tip goes for good once the person does what it says, whether or not it was ever shown, so nobody is taught what
//   they already know;
// - a tip shows once on this device, waits for a quiet moment (not while typing, in a menu, during a writing round or while
//   a card is on screen), and the next one waits a while after it;
// - every tip can turn tips off, and More › Show tips again brings them back.
// What is Mini's own, past a plain "coach mark":
// - each tip shows the move in a tiny looping picture, so the words can stay short;
// - in a live session, a tip can learn from the room: "Asha just voted" teaches voting with the thing happening around you;
// - doing the thing is the close: the tip turns into a tick and folds back into the control it pointed at.
import type { Board } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const TIPS_SETTING = "labsTips";
/** The lab is on only when the setting is exactly `true`. */
export function tipsLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[TIPS_SETTING] === true;
}

/** The tips, in the order they are offered when more than one would fit. */
export const TIP_IDS = ["live", "add", "move", "vote", "screen", "group"] as const;
export type TipId = (typeof TIP_IDS)[number];
const isTipId = (v: unknown): v is TipId => typeof v === "string" && (TIP_IDS as readonly string[]).includes(v);

/** Where this device keeps which tips are done or were shown, and whether tips are off. */
export const TIPS_KEY = "creative.tips.v1";

/** `seen`: shown once, not again. `done`: the person did the thing. `off`: Don't show tips. */
export interface TipMemory { seen: readonly TipId[]; done: readonly TipId[]; off: boolean }
export const EMPTY_TIPS: TipMemory = { seen: [], done: [], off: false };

/** Reads what was kept, keeping only what this version knows; anything else is a fresh start. */
export function parseTips(raw: string | null | undefined): TipMemory {
  if (!raw) return EMPTY_TIPS;
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== "object") return EMPTY_TIPS;
    const o = v as Record<string, unknown>;
    const ids = (x: unknown): TipId[] => (Array.isArray(x) ? [...new Set(x.filter(isTipId))] : []);
    return { seen: ids(o.seen), done: ids(o.done), off: o.off === true };
  } catch {
    return EMPTY_TIPS;
  }
}
export const serializeTips = (m: TipMemory): string => JSON.stringify({ seen: m.seen, done: m.done, off: m.off });

export const markTipSeen = (m: TipMemory, id: TipId): TipMemory => (m.seen.includes(id) ? m : { ...m, seen: [...m.seen, id] });
export const markTipDone = (m: TipMemory, id: TipId): TipMemory => (m.done.includes(id) ? m : { ...m, done: [...m.done, id] });
/** Turning tips off keeps what was learned; turning them on again offers the tips that were shown but not yet done. */
export const setTipsOff = (m: TipMemory, off: boolean): TipMemory => (off ? (m.off ? m : { ...m, off: true }) : { seen: [], done: m.done, off: false });

/** What the session knows right now, as far as the tips care. */
export interface TipFacts {
  /** The board has loaded and can be written on by this person. */
  ready: boolean;
  readonly: boolean;
  /** Cards this person wrote. */
  mine: number;
  /** Cards on the board. */
  cards: number;
  /** One of this person's cards moved to another lane while they were here. */
  moved: boolean;
  /** This person has a vote on a card. */
  voted: boolean;
  /** Someone else's name who voted, in a live session, while this person has not. */
  voterFirst?: string;
  /** Votes left under the session's limit, or null with no limit. */
  votesLeft: number | null;
  /** The live session is running. */
  live: boolean;
  /** This person raised a hand or reacted in the live session. */
  liveDone: boolean;
  /** This person runs the live session and can put a card on screen. */
  host: boolean;
  /** A card is on screen for everyone. */
  onScreen: boolean;
  /** Card stacks are on, and a lane is crowded enough to group. */
  stacksOn: boolean;
  crowded: boolean;
  /** This person stacked a card. */
  stacked: boolean;
}

/** Whether the person has already done what a tip teaches. */
export function tipDone(id: TipId, f: TipFacts): boolean {
  switch (id) {
    case "add": return f.mine > 0;
    case "move": return f.moved;
    case "vote": return f.voted;
    case "live": return f.liveDone;
    case "screen": return f.host && f.onScreen;
    case "group": return f.stacked;
  }
}

/** Whether a tip would be useful now (before memory and done are counted). */
export function tipFits(id: TipId, f: TipFacts): boolean {
  if (!f.ready || f.readonly) return false;
  switch (id) {
    case "add": return f.mine === 0;
    case "move": return f.mine > 0;
    case "vote": return f.cards >= 3 && f.votesLeft !== 0;
    case "live": return f.live;
    case "screen": return f.live && f.host && f.cards >= 2 && !f.onScreen;
    case "group": return f.stacksOn && f.crowded;
  }
}

/** The tip to show next, or null. A vote someone else just made in the room goes ahead of moving a card. */
export function nextTip(m: TipMemory, f: TipFacts): TipId | null {
  if (m.off) return null;
  const open = (id: TipId) => !m.seen.includes(id) && !m.done.includes(id) && !tipDone(id, f) && tipFits(id, f);
  if (f.voterFirst && open("vote")) return "vote";
  for (const id of TIP_IDS) if (open(id)) return id;
  return null;
}

/** The tips whose thing the person has done, not yet kept as done. */
export function newlyDone(m: TipMemory, f: TipFacts): TipId[] {
  return TIP_IDS.filter((id) => !m.done.includes(id) && tipDone(id, f));
}

const votesText = (n: number) => (n === 1 ? "You have 1 vote." : `You have ${n} votes.`);

export function tipText(id: TipId, f: Pick<TipFacts, "voterFirst" | "votesLeft">): string {
  switch (id) {
    case "add": return "Write an idea here and press Enter. Everyone sees it as you add it.";
    case "move": return "Drag your card to another lane, or move it from its menu.";
    case "vote": {
      const first = f.voterFirst ? `${f.voterFirst} just voted. Press the arrow on a card you like to vote too.` : "Press the arrow on a card to vote for it.";
      return f.votesLeft !== null && f.votesLeft > 0 ? `${first} ${votesText(f.votesLeft)}` : first;
    }
    case "live": return "The session is live. Raise your hand or react here, and everyone sees it.";
    case "screen": return "You run this session. Put a card on everyone's screen from its menu.";
    case "group": return "Drop a card onto a similar one to pile them into a theme.";
  }
}

/** The tick's words when the person does what the tip said. */
export const TIP_DONE_TEXT = "That's it";
/** The button on every tip that turns them all off, and what is said after. */
export const TIPS_OFF_LABEL = "Don't show tips";
export const TIPS_OFF_SAID = "Tips are off. More › Show tips again brings them back.";
/** The More menu row that brings tips back after they were turned off. */
export const TIPS_AGAIN_LABEL = "Show tips again";

/** Timing. A tip waits for the board to settle, stays a while unless held, and the next one waits after it. */
export const TIP_FIRST_MS = 3000;
export const TIP_GAP_MS = 20_000;
export const TIP_SHOW_MS = 12_000;
export const TIP_AFTER_HOLD_MS = 3000;
/** How long a tip must have been in view to count as shown. */
export const TIP_SEEN_MS = 1200;
/** The tick before the tip folds away. */
export const TIP_DONE_MS = 1100;

/** The fullest lane needs this many cards before grouping is worth a tip. */
export const CROWDED_LANE = 6;

/** Facts the board alone tells: how many cards are mine, whether I voted, the first other voter, a crowded lane. */
export function boardFacts(board: Board, me: string): { mine: number; voted: boolean; otherVoter?: string; crowdedLane?: string } {
  let mine = 0;
  let voted = false;
  let otherVoter: string | undefined;
  let crowdedLane: string | undefined;
  for (const l of board.lanes) {
    if (crowdedLane === undefined && l.cards.length >= CROWDED_LANE) crowdedLane = l.lane.id;
    for (const c of l.cards) {
      if (c.card.by?.id === me) mine++;
      if (c.mine) voted = true;
      // `voters` holds names; a card I voted on lists mine too, so a name only counts as someone else's on a card I did not vote on.
      if (otherVoter === undefined && !c.mine && c.voters.length > 0) otherVoter = c.voters[0];
    }
  }
  return { mine, voted, ...(otherVoter !== undefined ? { otherVoter } : {}), ...(crowdedLane !== undefined ? { crowdedLane } : {}) };
}

/** Where a tip's bubble goes beside its control: below when there is room, else above; kept inside the window. */
export interface Box { left: number; top: number; width: number; height: number }
export interface Placed { left: number; top: number; side: "below" | "above"; notch: number }
export function placeTip(anchor: Box, bubble: { width: number; height: number }, view: { width: number; height: number }, gap = 10, margin = 12): Placed {
  const below = anchor.top + anchor.height + gap;
  const room = view.height - below - margin;
  const side: Placed["side"] = room >= bubble.height || anchor.top - gap - bubble.height < margin ? "below" : "above";
  const top = side === "below" ? below : anchor.top - gap - bubble.height;
  const centre = anchor.left + anchor.width / 2;
  const maxLeft = Math.max(margin, view.width - margin - bubble.width);
  const left = Math.min(maxLeft, Math.max(margin, centre - bubble.width / 2));
  // The notch points at the control's centre, kept off the bubble's rounded corners.
  const notch = Math.min(bubble.width - 18, Math.max(18, centre - left));
  return { left: Math.round(left), top: Math.round(top), side, notch: Math.round(notch) };
}
