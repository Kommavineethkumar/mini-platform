// Catch me up (Labs): a short, friendly story of a live session for someone who walks in late or looks away for a few
// minutes, so they can join in within seconds. The idea comes from Vinny's "Apps made together" prototype, whose home
// says "Your team's been busy … while you were away. Catch up". What is Mini's own:
// - it tells a story, not a log: who got it going, what came in and where, what the group decided, who came and went,
//   and one line on where everyone is right now (the card being shown, the countdown, the writing round, the lane most
//   people are looking at);
// - a thin ribbon draws the minutes you missed, one dot for each thing that happened, in the colour of whoever did it;
// - Replay plays those minutes back in a few seconds: a playhead runs along the ribbon and each card you missed lifts on
//   the board as its dot lights, then the board settles at now ("You're caught up");
// - Take me there brings the group's place into view, so the next thing you do is join in.
// It is worked out from the room on this device and writes nothing back: nobody else sees that you were away.
// The "Catch up on a session" lab (catchUp.ts) keeps return visits; this one covers arriving late and looking away
// inside one visit. Once the live activity stream's log lands it can feed the same story.
import { namesText } from "./catchUp";
import { wroteHere, type Board, type Entry, type Item } from "./model";
import type { Round } from "./round";

/** Creative's own Labs switch, in its manifest (default off). */
export const CATCH_ME_UP_SETTING = "labsCatchMeUp";
/** The lab is on only when the setting is exactly `true`. */
export function catchMeUpLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[CATCH_ME_UP_SETTING] === true;
}

/** The panel's name, for screen readers. */
export const CATCH_ME_UP_LABEL = "Catch me up";

/** Arriving this long after a session got going counts as late. */
export const LATE_MS = 2 * 60_000;
/** The page hidden this long counts as looking away. */
export const AWAY_MS = 2 * 60_000;
/** No pointer, key or scroll this long, with the page in sight, counts as looking away too (a call, a coffee). */
export const IDLE_MS = 4 * 60_000;
/** For a session nobody started live, a gap this long between things happening ends a stretch of work. */
export const STRETCH_GAP_MS = 15 * 60_000;
/** The most beats in a story: more is a log, not a catch-up. */
export const MAX_BEATS = 4;
/** The longest Replay runs, however much was missed. */
export const REPLAY_MAX_MS = 3600;
/** Each thing in Replay takes about this long, until REPLAY_MAX_MS is reached. */
export const REPLAY_STEP_MS = 420;

/** Lanes whose new cards are decisions, with how a decision there is said. */
const DECISION_LANES: Readonly<Record<string, string>> = { decided: "Decided", actions: "New action", done: "Done" };
/** The names those lanes start with (model.ts LANES), which the words above say well. */
const OWN_NAMES: ReadonlySet<string> = new Set(["Decided", "Actions", "Done"]);

export type Mode = "late" | "away";

/** What the live session says about itself, when one is running. */
export interface LiveFacts {
  host: string;
  hostIsMe: boolean;
  startedAt: number;
  timer: { label: string; endsAt: number } | null;
  /** The card being shown to everyone, or null. */
  spotlight: string | null;
  /** The card each other person is looking at, where they share it. */
  focus: readonly string[];
}

/** Someone who came or went while this person was here (or away). */
export interface Coming { name: string; at: number; joined: boolean }

export interface StoryInput {
  mode: Mode;
  since: number;
  now: number;
  /** The room's entries as this person may see them (face-down cards left out). */
  entries: readonly Entry<Item>[];
  board: Board;
  me: string;
  /** Votes are hidden: their counts and who gave them stay out of the story. */
  veiled: boolean;
  live: LiveFacts | null;
  round: Round | null;
  comings: readonly Coming[];
}

export type BeatIcon = "play" | "plus" | "check" | "star" | "users" | "clock" | "layers" | "image";
export interface Beat { icon: BeatIcon; text: string; at: number }

/** A thing that happened, for the ribbon and Replay: a card (when it is still on the board) or a moment without one. */
export interface Moment { at: number; by: string; card: string | null }

export interface Story {
  mode: Mode;
  since: number;
  now: number;
  lead: string;
  beats: Beat[];
  /** Where the group is now, in words, or null when nothing says. */
  nowText: string | null;
  /** The card Take me there brings into view, or the lane, or neither. */
  nowCard: string | null;
  nowLane: string | null;
  /** Every thing that happened, oldest first. */
  moments: Moment[];
  /** Who did things, most recent first, each once. */
  people: string[];
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "a minute", "14 minutes", "an hour", "2 hours". Never "0 minutes". */
export function minutesText(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60_000));
  if (m === 1) return "a minute";
  if (m < 60) return `${m} minutes`;
  const h = Math.round(m / 60);
  return h === 1 ? "an hour" : `${h} hours`;
}

/** Card words on one line, cut at `max` with an ellipsis, in curly quotes. */
export function quote(text: string, max = 48): string {
  const one = text.replace(/\s+/g, " ").trim();
  return `“${one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one}”`;
}

/**
 * When the stretch of work going on now began, for a session nobody started live: walk back from the newest thing other
 * people did while each gap stays under STRETCH_GAP_MS. Null when nothing happened recently (the board is resting, so
 * arriving now is not arriving late).
 */
export function stretchStart(times: readonly number[], now: number, gap = STRETCH_GAP_MS): number | null {
  const sorted = [...times].filter((t) => t <= now).sort((a, b) => b - a);
  const newest = sorted[0];
  if (newest === undefined || now - newest > gap) return null;
  let start = newest;
  for (const t of sorted.slice(1)) {
    if (start - t > gap) break;
    start = t;
  }
  return start;
}

/**
 * When the session this person just walked into got going, or null when it is not under way (or only just started). Whoever
 * runs it, or has a card or a vote in it already, was here before, from another device or before this one remembered it.
 */
export function lateSince(entries: readonly Entry<Item>[], me: string, live: LiveFacts | null, now: number): number | null {
  if (live?.hostIsMe || entries.some(({ value: v }) => (v.t === "card" || v.t === "vote" || v.t === "react") && v.by?.id === me)) return null;
  if (live) return now - live.startedAt >= LATE_MS ? live.startedAt : null;
  const times: number[] = [];
  for (const e of entries) {
    const v = e.value;
    if (v.t === "card" && v.by && v.by.id !== me) times.push(v.at);
    else if ((v.t === "vote" || v.t === "react" || v.t === "stack") && v.by.id !== me) times.push(v.at);
  }
  const start = stretchStart(times, now);
  return start !== null && now - start >= LATE_MS && times.filter((t) => t >= start).length >= 2 ? start : null;
}

const laneTitle = (board: Board, lane: string): string => board.lanes.find((l) => l.lane.id === lane)?.lane.title ?? lane;

/** The story of what happened after `since`, or null when nothing worth telling did. */
export function storyOf(input: StoryInput): Story | null {
  const { mode, since, now, entries, board, me, veiled, live, round, comings } = input;
  const onBoard = new Map<string, { text: string; lane: string }>();
  for (const l of board.lanes) for (const c of l.cards) onBoard.set(c.id, { text: c.card.text, lane: l.lane.id });
  const moments: Moment[] = [];
  const who: { name: string; at: number }[] = [];
  const newCards: { id: string; at: number; lane: string; by: string }[] = [];
  const votes = new Map<string, number>();
  let voteCount = 0;
  let stacked = 0;
  let stackName: string | null = null;
  let sketch: number | null = null;
  let outline: number | null = null;
  for (const e of entries) {
    const v = e.value;
    if (v.t === "card") {
      if (v.at > since && v.at <= now && v.by?.id !== me && onBoard.has(e.id)) {
        const by = wroteHere(v)?.name.trim() ?? "";
        newCards.push({ id: e.id, at: v.at, lane: onBoard.get(e.id)?.lane ?? v.lane, by });
        moments.push({ at: v.at, by, card: e.id });
        if (by) who.push({ name: by, at: v.at });
      }
    } else if (v.t === "vote") {
      if (!veiled && v.at > since && v.at <= now && v.by.id !== me && onBoard.has(v.card)) {
        votes.set(v.card, (votes.get(v.card) ?? 0) + 1);
        voteCount += 1;
        moments.push({ at: v.at, by: v.by.name, card: null });
        who.push({ name: v.by.name, at: v.at });
      }
    } else if (v.t === "stack") {
      if (v.at > since && v.at <= now && v.by.id !== me) { stacked += 1; moments.push({ at: v.at, by: v.by.name, card: null }); who.push({ name: v.by.name, at: v.at }); }
    } else if (v.t === "stackname") {
      if (v.at > since && v.at <= now && v.by.id !== me && v.name.trim()) stackName = v.name.trim();
    } else if (v.t === "sketch") {
      if (v.at > since && v.at <= now) { sketch = v.at; moments.push({ at: v.at, by: "", card: null }); }
    } else if (v.t === "outline") {
      if (v.at > since && v.at <= now) { outline = v.at; moments.push({ at: v.at, by: "", card: null }); }
    }
  }
  const beats: (Beat & { weight: number })[] = [];

  // Who got it going: only for someone who walked in late, while it runs live.
  if (mode === "late" && live) {
    beats.push({ icon: "play", at: live.startedAt, weight: 5, text: live.hostIsMe ? `You started it ${minutesText(now - live.startedAt)} ago.` : `${live.host} started it ${minutesText(now - live.startedAt)} ago and is hosting.` });
  }

  // What came in, and where most of it went.
  const plain = newCards.filter((c) => !DECISION_LANES[c.lane]);
  if (plain.length > 0) {
    const byLane = new Map<string, number>();
    for (const c of plain) byLane.set(c.lane, (byLane.get(c.lane) ?? 0) + 1);
    const [topLane, topCount] = [...byLane].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
    const names = [...new Set(plain.map((c) => c.by).filter(Boolean))];
    const where = byLane.size === 1 ? `, all in ${laneTitle(board, topLane)}` : topCount * 2 > plain.length ? `, most in ${laneTitle(board, topLane)}` : "";
    const from = names.length > 0 ? `${namesText(names)} added` : "People added";
    beats.push({ icon: "plus", at: plain[0]?.at ?? since, weight: 4, text: `${from} ${count(plain.length, "card", "cards")}${where}.` });
  }

  // What the group settled on: the cards that landed in a lane of decisions.
  const decided = newCards.filter((c) => DECISION_LANES[c.lane]).sort((a, b) => b.at - a.at);
  const first = decided[0];
  if (first) {
    // A lane people gave another name is called by it.
    const lane = board.lanes.find((l) => l.lane.id === first.lane)?.lane, word = lane && !OWN_NAMES.has(lane.title) ? lane.title : DECISION_LANES[first.lane] ?? "Decided";
    const text = onBoard.get(first.id)?.text ?? "";
    const more = decided.length > 1 ? `, and ${count(decided.length - 1, "more", "more")}` : "";
    beats.push({ icon: "check", at: first.at, weight: 6, text: `${word}: ${quote(text)}${more}.` });
  }

  // The votes, unless they are hidden.
  if (voteCount > 0) {
    let lead: string | null = null;
    let leadVotes = 0;
    for (const l of board.lanes) for (const c of l.cards) if (c.votes > leadVotes) { lead = c.id; leadVotes = c.votes; }
    const leader = lead ? onBoard.get(lead)?.text : undefined;
    const atVote = moments.find((m) => m.card === null)?.at ?? since;
    beats.push({ icon: "star", at: atVote, weight: 3, text: `${count(voteCount, "vote", "votes")} came in${leader ? `. ${quote(leader, 36)} leads with ${leadVotes}` : ""}.` });
  }

  // Cards gathered into piles.
  if (stacked > 0) {
    beats.push({ icon: "layers", at: now, weight: 2, text: stackName ? `Cards were gathered under ${quote(stackName, 30)}.` : `${count(stacked, "card was", "cards were")} gathered into piles.` });
  }

  // A writing round that started or ended while this person was not looking.
  if (round && round.starts > since && round.starts <= now) {
    const over = round.ends <= now;
    beats.push({ icon: "clock", at: round.starts, weight: 5, text: over ? "A quiet writing round came and went, and its cards turned over." : "A quiet writing round started." });
  } else if (round && round.ends > since && round.ends <= now) {
    beats.push({ icon: "clock", at: round.ends, weight: 5, text: "The writing round ended, and its cards turned over." });
  }

  // Work that came in from other apps.
  if (sketch !== null) beats.push({ icon: "image", at: sketch, weight: 2, text: "A sketch came in from Canvas." });
  else if (outline !== null) beats.push({ icon: "image", at: outline, weight: 2, text: "Builder sent the app's outline." });

  // Who came and went: the latest word on each person, so someone who left and came back is just here.
  const last = new Map<string, Coming>();
  for (const c of comings) if (c.at > since && c.at <= now && c.name.trim()) last.set(c.name.trim(), c);
  const joined = [...last.values()].filter((c) => c.joined).map((c) => c.name);
  const left = [...last.values()].filter((c) => !c.joined).map((c) => c.name);
  if (joined.length > 0 || left.length > 0) {
    const parts = [joined.length ? `${namesText(joined)} joined` : "", left.length ? `${namesText(left)} left` : ""].filter(Boolean);
    const at = Math.min(...[...last.values()].map((c) => c.at));
    beats.push({ icon: "users", at, weight: 3, text: `${parts.join(", and ")}.` });
    for (const c of last.values()) moments.push({ at: c.at, by: c.name, card: null });
  }

  // Where everyone is now.
  const now_ = whereNow({ live, round, board, now, newCards });
  const told = beats.filter((b) => b.icon !== "play");
  if (told.length === 0 && !(mode === "late" && live)) return null;
  // The beats that matter most, told in the order they happened.
  const kept = [...beats].sort((a, b) => b.weight - a.weight).slice(0, MAX_BEATS).sort((a, b) => a.at - b.at).map(({ weight: _w, ...b }) => b);
  const people: string[] = [];
  for (const w of who.sort((a, b) => b.at - a.at)) if (w.name && !people.includes(w.name)) people.push(w.name);
  if (people.length === 0 && live && !live.hostIsMe) people.push(live.host);
  const lead = mode === "late" ? `You're joining ${minutesText(now - since)} in. Here's the story so far.` : `You were away for ${minutesText(now - since)}. Here's what happened.`;
  return { mode, since, now, lead, beats: kept, nowText: now_.text, nowCard: now_.card, nowLane: now_.lane, moments: moments.sort((a, b) => a.at - b.at), people };
}

/** The one line on where the group is now, and the card or lane Take me there goes to. */
function whereNow({ live, round, board, now, newCards }: { live: LiveFacts | null; round: Round | null; board: Board; now: number; newCards: readonly { id: string; at: number; lane: string }[] }): { text: string | null; card: string | null; lane: string | null } {
  const text = (id: string) => {
    for (const l of board.lanes) for (const c of l.cards) if (c.id === id) return c.card.text;
    return null;
  };
  if (live?.spotlight) {
    const words = text(live.spotlight);
    if (words !== null) return { text: `${live.hostIsMe ? "You're" : `${live.host} is`} showing ${quote(words, 40)} to everyone.`, card: live.spotlight, lane: null };
  }
  if (round && round.starts <= now && now < round.ends) {
    return { text: `A quiet writing round, ${minutesText(round.ends - now)} left. Write your own cards; all of them turn over together at the end.`, card: null, lane: null };
  }
  if (live?.timer && live.timer.endsAt > now) {
    const label = live.timer.label.trim();
    return { text: `${label ? `${label}, ` : "A countdown, "}${minutesText(live.timer.endsAt - now)} left.`, card: null, lane: null };
  }
  const lanes = new Map<string, number>();
  for (const id of live?.focus ?? []) {
    for (const l of board.lanes) if (l.cards.some((c) => c.id === id)) lanes.set(l.lane.id, (lanes.get(l.lane.id) ?? 0) + 1);
  }
  const [busy, n] = [...lanes].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  if (busy && n >= 2) return { text: `Most people are looking at ${laneTitle(board, busy)}.`, card: null, lane: busy };
  const recent = [...newCards].sort((a, b) => b.at - a.at)[0];
  if (recent && now - recent.at < 2 * 60_000) return { text: `Cards are coming in to ${laneTitle(board, recent.lane)}.`, card: recent.id, lane: recent.lane };
  return { text: null, card: null, lane: null };
}

/** Where a moment sits on the ribbon, from 0 (when this person stopped seeing) to 1 (now). */
export function ribbonAt(at: number, since: number, now: number): number {
  if (now <= since) return 1;
  return Math.min(1, Math.max(0, (at - since) / (now - since)));
}

/** How long Replay runs for this many moments with a card, and the delay before each lifts. */
export function replayPlan(n: number): { total: number; step: number } {
  if (n <= 0) return { total: 0, step: 0 };
  const total = Math.min(REPLAY_MAX_MS, 600 + n * REPLAY_STEP_MS);
  return { total, step: n > 1 ? (total - 600) / (n - 1) : 0 };
}

/** The playhead's words during Replay: "12 minutes ago", "a minute ago", then "Now". */
export function playheadText(at: number, now: number): string {
  return now - at < 30_000 ? "Now" : `${minutesText(now - at)} ago`;
}
