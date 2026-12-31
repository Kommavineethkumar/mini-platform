// Wrap-up (Labs, Creative setting `labsWrapUp`, off by default). When whoever runs a live
// session ends it, everyone still in the room gets one short moment over the board: what the session came to (how long,
// how many people, cards and votes), the three cards that won the most votes revealed one after another, a credit for
// every person who took part and what they brought, what happens next (the decisions and actions, ready to send on to
// Builder or Canvas or to copy as a checklist), and "How it filled up", a small time-lapse of the board that can be
// played or scrubbed. Everything here is pure and reads the room's entries only: nothing is written, nothing is sent.
//
// Taken from the "Apps made together" prototype's publish flow (credit every co-builder, a launch card for the feed) and
// its profile page (a kudos wall, how a thing travelled), and pushed toward a live event: the end of a session is a
// moment the whole room shares, so the reveal plays at the same time on every screen, and the credits read like the end
// of a film rather than a list of authors.
//
// Hidden votes stay hidden: while they are, no count, no order from them and no "top card" leaves this file, and the
// wrap-up asks whoever runs the session to show them, which is the reveal.
import { peerHue, peerInitials } from "@mini/kit";
import { LEAD } from "./handoff";
import { kudosCount } from "./kudos";
import { hashOf } from "./lightUp";
import {
  CARD_APP_NAME, isLabel, LABEL_TEXT, LIMITS, oneLine, veil, voteCount,
  type Board, type CardApp, type CardView, type Entry, type Item, type Kind, type Label,
} from "./model";
import { recapParts, type RecapPart, type StillOpen } from "./recapOrder";
import type { ActionView } from "./actionItems";
import { ME } from "./rooms";
import { dayMonth } from "./whoWhen";

/** Creative's own Labs switch, in its manifest (default off). */
export const WRAP_UP_SETTING = "labsWrapUp";
/** The lab is on only when the setting is exactly `true`. */
export function wrapUpLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[WRAP_UP_SETTING] === true;
}

/** Where the wrap-up remembers, per session and per tab, that it already opened itself at the end. */
export const wrapUpShownKey = (session: string): string => `creative.wrapup.shown.${session}`;

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const byWritten = (a: CardView, b: CardView): number => a.card.at - b.card.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const byVotes = (a: CardView, b: CardView): number => b.votes - a.votes || byWritten(a, b);

// ------------------------------------------------------------------ the numbers

/** "47 min", "1 hr 5 min", "Under a minute"; nothing for a time that cannot be read. */
export function durationText(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  const mins = Math.round(ms / 60_000);
  if (mins < 1) return "Under a minute";
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60), m = mins % 60;
  return m === 0 ? `${h} hr` : `${h} hr ${m} min`;
}

// ------------------------------------------------------------------ the reveal

/** One card on the podium: its place (1 is the most votes), its words, lane, votes and who wrote it. */
export interface Place { place: 1 | 2 | 3; id: string; text: string; lane: string; votes: number; by: string; label?: Label }

/**
 * The three cards with the most votes, most first; a tie goes to the card written first, as everywhere in Creative. Only
 * cards with a vote. Empty while the votes are hidden: the order itself would tell what the board hides.
 */
export function podiumOf(board: Board, veiled: boolean): Place[] {
  if (veiled) return [];
  const all: { c: CardView; lane: string }[] = [];
  for (const l of board.lanes) for (const c of l.cards) if (c.votes > 0) all.push({ c, lane: l.lane.title });
  all.sort((a, b) => byVotes(a.c, b.c));
  return all.slice(0, 3).map(({ c, lane }, i) => ({
    place: (i + 1) as 1 | 2 | 3, id: c.id, text: oneLine(c.card.text, 140), lane, votes: c.votes,
    by: c.card.by?.name ?? (c.card.fromApp ? CARD_APP_NAME[c.card.fromApp.app] : ""),
    ...(isLabel(c.card.label) ? { label: c.card.label } : {}),
  }));
}

/** The order the places come in on screen: third, then second, then the winner. */
export const REVEAL_ORDER: readonly (1 | 2 | 3)[] = [3, 2, 1];

// ------------------------------------------------------------------ the credits

/** One person (or app) in the credits, with what they brought to the session. */
export interface Credit {
  /** A person's id, or `app:<app>` for an app that wrote cards. */
  id: string;
  name: string;
  initials: string;
  hue: number;
  app?: CardApp;
  cards: number;
  votes: number;
  reactions: number;
  /** Cards this person tucked into stacks or named stacks for (Card stacks, Labs). */
  tidied: number;
  /** How many times someone here thanked this person (Kudos, Labs). */
  kudos: number;
  /** Plain words for what stands out: "Wrote the first card", "Hosted the session". */
  roles: string[];
  /** The numbers in words: "3 cards · 5 votes". */
  line: string;
}

export const ROLE = {
  host: "Hosted the session",
  first: "Wrote the first card",
  top: "Wrote the card with the most votes",
  most: "Wrote the most cards",
  last: "Wrote the last card",
  tidy: "Gathered cards into themes",
  app: "Cards sent from the app",
} as const;

/**
 * Everyone who left something on the board, most cards first (then most votes and reactions, then who came first). Only
 * what is still on the board counts: a card taken away, or a vote for it, is not credited. While the votes are hidden,
 * nobody's vote or reaction count is said (only that they voted), and nobody is named as the writer of the top card.
 */
export function creditsOf(
  entries: readonly Entry<Item>[], board: Board,
  opts: { veiled: boolean; host?: { id: string; name: string } | null; hues?: ReadonlyMap<string, number> },
): Credit[] {
  const onBoard = new Map<string, CardView>();
  for (const l of board.lanes) for (const c of l.cards) onBoard.set(c.id, c);
  const people = new Map<string, Credit & { firstAt: number }>();
  const hueOf = (name: string) => opts.hues?.get(name) ?? peerHue(hashOf(name));
  const get = (id: string, name: string, at: number, app?: CardApp) => {
    let p = people.get(id);
    if (!p) {
      const shown = name.trim() || "Someone";
      p = { id, name: shown, initials: app ? shown.slice(0, 1).toUpperCase() : peerInitials(shown), hue: hueOf(shown), ...(app ? { app } : {}), cards: 0, votes: 0, reactions: 0, tidied: 0, kudos: 0, roles: [], line: "", firstAt: at };
      people.set(id, p);
    }
    if (at < p.firstAt) p.firstAt = at;
    return p;
  };
  for (const e of entries) {
    const v = e.value;
    if (v.t === "card") {
      if (!onBoard.has(e.id)) continue;
      if (v.by) get(v.by.id, v.by.name, v.at).cards += 1;
      else if (v.fromApp) get(`app:${v.fromApp.app}`, CARD_APP_NAME[v.fromApp.app], v.at, v.fromApp.app).cards += 1;
    } else if (v.t === "vote") {
      if (onBoard.has(v.card)) get(v.by.id, v.by.name, v.at).votes += 1;
    } else if (v.t === "react") {
      if (onBoard.has(v.card)) get(v.by.id, v.by.name, v.at).reactions += 1;
    } else if (v.t === "stack" || v.t === "stackname") {
      if (onBoard.has(v.card)) get(v.by.id, v.by.name, v.at).tidied += 1;
    } else if (v.t === "kudos") {
      // A thank-you is for a question or a save as much as for a card, so it alone is worth a place here.
      get(v.to.id, v.to.name, v.at).kudos += 1;
    }
  }
  // Who stands out, each said of one person only: a role two people share is nobody's.
  const cards = [...onBoard.values()].sort(byWritten);
  const writer = (c: CardView | undefined) => (c ? (c.card.by?.id ?? (c.card.fromApp ? `app:${c.card.fromApp.app}` : undefined)) : undefined);
  const roles = new Map<string, string[]>();
  const give = (id: string | undefined, role: string) => { if (id && people.has(id)) roles.set(id, [...(roles.get(id) ?? []), role]); };
  // In a personal space the session's host has the SDK's own id and no name, and the cards are by `ME`: one and the same person.
  const host = opts.host?.id === "local" ? ME : opts.host;
  if (host && !people.has(host.id)) get(host.id, host.name, Number.MAX_SAFE_INTEGER);
  give(host?.id, ROLE.host);
  give(writer(cards[0]), ROLE.first);
  if (!opts.veiled) {
    const top = [...cards].sort(byVotes);
    if (top[0] && top[0].votes > 0 && (top[1]?.votes ?? 0) < top[0].votes) give(writer(top[0]), ROLE.top);
  }
  const ranked = [...people.values()].filter((p) => !p.app).sort((a, b) => b.cards - a.cards);
  if (ranked[0] && ranked[0].cards >= 2 && (ranked[1]?.cards ?? 0) < ranked[0].cards) give(ranked[0].id, ROLE.most);
  if (cards.length >= 3) { const lastBy = writer(cards[cards.length - 1]); if (lastBy !== writer(cards[0])) give(lastBy, ROLE.last); }
  const tidiest = [...people.values()].sort((a, b) => b.tidied - a.tidied);
  if (tidiest[0] && tidiest[0].tidied >= 2 && (tidiest[1]?.tidied ?? 0) < tidiest[0].tidied) give(tidiest[0].id, ROLE.tidy);
  const out: Credit[] = [];
  for (const p of people.values()) {
    const parts = [p.cards > 0 ? count(p.cards, "card", "cards") : ""];
    if (opts.veiled) parts.push(p.votes > 0 ? "Voted" : "");
    else parts.push(p.votes > 0 ? voteCount(p.votes) : "", p.reactions > 0 ? count(p.reactions, "reaction", "reactions") : "");
    if (p.kudos > 0) parts.push(kudosCount(p.kudos));
    const { firstAt: _f, ...credit } = p;
    out.push({ ...credit, roles: p.app ? [ROLE.app] : (roles.get(p.id) ?? []), line: parts.filter(Boolean).join(" · ") });
  }
  const weight = (c: Credit) => c.cards * 3 + c.votes + c.reactions + c.tidied + c.kudos;
  const first = new Map([...people.values()].map((p) => [p.id, p.firstAt]));
  return out.sort((a, b) => Number(!!a.app) - Number(!!b.app) || weight(b) - weight(a) || (first.get(a.id) ?? 0) - (first.get(b.id) ?? 0) || (a.name < b.name ? -1 : 1));
}

/** Whether a card here has no name to it (Names off, Labs). */
export const unnamedIn = (board: Board): boolean => board.lanes.some((l) => l.cards.some((c) => c.card.anon === true && !c.card.by));

/**
 * The credits of a board with cards nobody put a name to. Who has no card to their name would say who wrote the ones without, so
 * only the names are told, in the order of the alphabet, as in the report (report.ts); the host is still named as the host.
 */
export const namesOnly = (credits: readonly Credit[]): Credit[] => credits
  .map((c) => (c.app ? c : { ...c, line: "", roles: c.roles.filter((r) => r === ROLE.host) }))
  .sort((a, b) => Number(!!a.app) - Number(!!b.app) || a.name.localeCompare(b.name));

export const MADE_TOGETHER = "Made together";
/** "Made by 6 people" or "Made by Asha and Ben": the credits' heading. */
export function madeByText(credits: readonly Credit[]): string {
  const people = credits.filter((c) => !c.app && (c.cards + c.votes + c.reactions + c.tidied + c.kudos > 0 || c.roles.length > 0));
  if (people.length === 0) return MADE_TOGETHER;
  const [a, b] = people;
  if (people.length === 1 && a) return `Made by ${a.name}`;
  if (people.length === 2 && a && b) return `Made by ${a.name} and ${b.name}`;
  return `Made by ${people.length} people`;
}

// ------------------------------------------------------------------ what happens next

/** How many next steps, and how many open questions, the wrap-up names before it says how many more there are. */
export const NEXT_MAX = 6;

export interface NextStep { id: string; text: string; lane: string; votes: number; label?: Label; /** An action item (actionItems.ts): who has it, or null for nobody yet, and by when. */ action?: { owner: string | null; due: string | null } }
export interface Steps { steps: NextStep[]; more: number }

/** The session's action items (Labs, actionItems.ts), as much of each as a next step says. */
export type ActionSteps = readonly Pick<ActionView, "card" | "text" | "owner" | "due">[];

/** The recap's own parts of one stage (recapOrder.ts), as one short list: what someone has agreed to do comes first. */
function stepsOf(board: Board, kind: Kind, veiled: boolean, stage: RecapPart["stage"], open?: StillOpen, actions: ActionSteps = []): Steps {
  const shown = veiled ? veil(board) : board;
  const pick = recapParts(kind, shown, { open, told: new Set(actions.map((a) => a.card)) }).filter((p) => p.stage === stage).flatMap((p) => p.cards);
  const all = [
    ...(stage === "agreed" ? actions : []).map((a): NextStep => ({ id: a.card, text: oneLine(a.text, 160) || "A card", lane: "", votes: 0, action: { owner: a.owner?.name ?? null, due: a.due } })),
    ...pick.map(({ c, lane }): NextStep => ({
      id: c.id, text: oneLine(c.card.text, 160), lane: lane.title, votes: c.votes, ...(isLabel(c.card.label) ? { label: c.card.label } : {}),
    })),
  ];
  return { steps: all.slice(0, NEXT_MAX), more: Math.max(0, all.length - NEXT_MAX) };
}

/** Who has an action item and by when, as a next step says it: "Ben, by Jan 3", "No one yet"; "" for any other step. */
export const whoText = (s: NextStep): string => (s.action ? [s.action.owner ?? "No one yet", s.action.due ? `by ${dayMonth(s.action.due)}` : ""].filter(Boolean).join(", ") : "");

/** What the session decided and what to do next, as the recap opens. `lane`: the lane that would hold it. */
export function nextStepsOf(board: Board, kind: Kind, veiled: boolean, open?: StillOpen, actions?: ActionSteps): Steps & { lane: string } {
  return { ...stepsOf(board, kind, veiled, "agreed", open, actions), lane: board.lanes.find((l) => l.lane.id === LEAD[kind][0])?.lane.title ?? "" };
}

/** The questions nobody has answered yet. */
export const openQuestionsOf = (board: Board, kind: Kind, veiled: boolean, open: StillOpen, actions?: ActionSteps): Steps => stepsOf(board, kind, veiled, "open", open, actions);

/** The next steps as a Markdown checklist, to paste into a note, a task list or a message. */
export function checklistText(title: string, steps: readonly NextStep[]): string {
  const out = [`## Next steps from ${oneLine(title, LIMITS.title)}`, ""];
  for (const s of steps) out.push(`- [ ] ${isLabel(s.label) && s.label !== "action" ? `${LABEL_TEXT[s.label]}: ` : ""}${s.text}${s.action ? ` (${whoText(s)})` : ""}`);
  return `${out.join("\n")}\n`;
}

/** The credits as plain lines for the summary: "- Asha: 4 cards · 6 votes (Wrote the first card)". */
export function creditsText(credits: readonly Credit[]): string {
  if (credits.length === 0) return "";
  const out = ["## Made by", ""];
  for (const c of credits) out.push(`- ${c.name}${c.line ? `: ${c.line}` : ""}${c.roles.length ? ` (${c.roles.join(", ")})` : ""}`);
  return `${out.join("\n")}\n`;
}

// ------------------------------------------------------------------ how it filled up

/** One thing that happened on the board, for the time-lapse. */
export interface FillEvent { at: number; kind: "card" | "vote"; card: string; who: string; hue: number }
/** A card's place in the time-lapse: its lane, its row in the lane (by when it was written) and when it came. */
export interface FillTile { id: string; lane: number; row: number; at: number; hue: number; text: string; by: string }
/** A moment worth jumping to. */
export interface FillMoment { key: "first" | "firstVote" | "busiest" | "lead" | "last"; at: number; text: string }

export interface Fill {
  start: number;
  end: number;
  lanes: string[];
  tiles: FillTile[];
  events: FillEvent[];
  /** How busy each slice of the session was (cards and votes), for the strip under the time-lapse; 0 to 1. */
  rhythm: number[];
  moments: FillMoment[];
}

/** How many slices the rhythm strip has. */
export const RHYTHM_SLICES = 32;

/**
 * The board's story in time: when each card came and where it ended up, when each vote came, how busy each stretch was,
 * and a few moments to jump to. Votes are left out entirely while they are hidden (when and for which card would tell).
 * `end` is when the session ended, if it is known; otherwise the last thing that happened.
 */
export function fillOf(entries: readonly Entry<Item>[], board: Board, opts: { veiled: boolean; start?: number; end?: number; hues?: ReadonlyMap<string, number> }): Fill | null {
  const hueOf = (name: string) => opts.hues?.get(name) ?? peerHue(hashOf(name));
  const laneIx = new Map<string, number>();
  const tiles: FillTile[] = [];
  board.lanes.forEach((l, i) => {
    [...l.cards].sort(byWritten).forEach((c, row) => {
      laneIx.set(c.id, i);
      const by = c.card.by?.name ?? (c.card.fromApp ? CARD_APP_NAME[c.card.fromApp.app] : "");
      tiles.push({ id: c.id, lane: i, row, at: c.card.at, hue: hueOf(by), text: oneLine(c.card.text, 80), by });
    });
  });
  if (tiles.length === 0) return null;
  const events: FillEvent[] = tiles.map((t) => ({ at: t.at, kind: "card", card: t.id, who: t.by, hue: t.hue }));
  if (!opts.veiled) {
    for (const e of entries) {
      const v = e.value;
      if (v.t === "vote" && laneIx.has(v.card)) events.push({ at: v.at, kind: "vote", card: v.card, who: v.by.name, hue: hueOf(v.by.name) });
    }
  }
  events.sort((a, b) => a.at - b.at || (a.kind === b.kind ? 0 : a.kind === "card" ? -1 : 1));
  const first = events[0]?.at ?? 0, last = events[events.length - 1]?.at ?? first;
  // The session's own start counts only when it came before the first card (cards written before a start are part of it).
  const start = Math.min(first, opts.start ?? first);
  const end = Math.max(last, opts.end ?? last);
  const span = Math.max(1, end - start);
  const slices = new Array<number>(RHYTHM_SLICES).fill(0);
  for (const e of events) {
    const i = Math.min(RHYTHM_SLICES - 1, Math.floor(((e.at - start) / span) * RHYTHM_SLICES));
    slices[i] = (slices[i] ?? 0) + 1;
  }
  const peak = Math.max(...slices);
  const rhythm = slices.map((n) => (peak > 0 ? n / peak : 0));

  const moments: FillMoment[] = [];
  const byTime = [...tiles].sort((a, b) => a.at - b.at);
  const firstCard = byTime[0] ?? tiles[0];
  if (firstCard) moments.push({ key: "first", at: firstCard.at, text: firstCard.by ? `First card, from ${firstCard.by}` : "First card" });
  const votes = events.filter((e) => e.kind === "vote");
  if (votes[0]) moments.push({ key: "firstVote", at: votes[0].at, text: `First vote, from ${votes[0].who}` });
  // The busiest minute: the most cards and votes in any one minute, when it stands out (three things or more).
  if (events.length >= 6) {
    let best = { at: 0, n: 0 };
    const at = events.map((e) => e.at);
    for (let i = 0, j = 0; i < at.length; i++) {
      while ((at[i] ?? 0) - (at[j] ?? 0) >= 60_000) j++;
      const n = i - j + 1;
      if (n > best.n) best = { at: at[j] ?? 0, n };
    }
    if (best.n >= 3) moments.push({ key: "busiest", at: best.at, text: `Busiest minute: ${best.n} cards and votes` });
  }
  // When the winner took the lead for good: the last time the card with the most votes went ahead on its own.
  if (votes.length > 0) {
    const tally = new Map<string, number>();
    let leader: string | null = null, since = 0;
    for (const v of votes) {
      tally.set(v.card, (tally.get(v.card) ?? 0) + 1);
      const ranked = [...tally.entries()].sort((a, b) => b[1] - a[1]);
      const alone = ranked[0] && (ranked[1]?.[1] ?? 0) < ranked[0][1] ? ranked[0][0] : null;
      if (alone !== leader) { leader = alone; since = v.at; }
    }
    const top = [...tally.entries()].sort((a, b) => b[1] - a[1]);
    if (leader && top[0]?.[0] === leader && (top[1]?.[1] ?? 0) < top[0][1]) {
      const t = tiles.find((x) => x.id === leader);
      if (t) moments.push({ key: "lead", at: since, text: `“${oneLine(t.text, 40)}” took the lead` });
    }
  }
  if (tiles.length >= 3) {
    const lastCard = byTime[byTime.length - 1];
    if (lastCard) moments.push({ key: "last", at: lastCard.at, text: lastCard.by ? `Last card, from ${lastCard.by}` : "Last card" });
  }
  moments.sort((a, b) => a.at - b.at);
  return { start, end, lanes: board.lanes.map((l) => l.lane.title), tiles, events, rhythm, moments };
}

/** What the board held at a moment: which cards were there and how many votes each had. */
export function fillAt(fill: Fill, at: number): { cards: Set<string>; votes: Map<string, number>; cardCount: number; voteCount: number; latest: FillEvent | null } {
  const cards = new Set<string>();
  const votes = new Map<string, number>();
  let latest: FillEvent | null = null, vc = 0;
  for (const e of fill.events) {
    if (e.at > at) break;
    latest = e;
    if (e.kind === "card") cards.add(e.card);
    else { votes.set(e.card, (votes.get(e.card) ?? 0) + 1); vc += 1; }
  }
  return { cards, votes, cardCount: cards.size, voteCount: vc, latest };
}

/** The line under the time-lapse: what had happened by then, in words. */
export function fillLine(fill: Fill, at: number, clock: (at: number) => string): string {
  const s = fillAt(fill, at);
  const so = [count(s.cardCount, "card", "cards"), s.voteCount > 0 ? count(s.voteCount, "vote", "votes") : ""].filter(Boolean).join(" and ");
  if (!s.latest) return `${clock(fill.start)} · Nothing on the board yet`;
  const latest = s.latest;
  const what = latest.kind === "card"
    ? `${latest.who || "Someone"} wrote “${oneLine(fill.tiles.find((t) => t.id === latest.card)?.text ?? "", 40)}”`
    : `${latest.who} voted`;
  return `${clock(s.latest.at)} · ${what} · ${so} so far`;
}

/** How long the time-lapse takes to play from start to end, whatever the session's length. */
export const FILL_PLAY_MS = 7000;
