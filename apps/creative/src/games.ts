// Game modes (Labs, `labsGames`, off by default): playful ways to run a whole session over its cards, started by whoever
// runs it. Three modes, each a different way for a room to decide together:
// - Idea battle: two cards face off at a time and everyone picks the one they would keep. Each card meets a few others,
//   and the cards that win most rise to the top of a ladder. Good for ranking a pile without anyone reading it all at once.
// - Bracket: cards knock each other out, two at a time, round by round, until one is left. Seeded from the votes when
//   they are not hidden, so a favourite has to earn it; a lower seed that wins is an upset, and the room is told so.
// - Hot seat: one card at a time takes the seat for a minute while everyone else fires quick builds at it ("and what
//   if..."). The builds land around the card as they are written, in each person's colour, and stay with the card.
// Nothing here is a vote: a pick is its own entry, read only by the game, so a game never changes a card's count.
// Only the person who started a game moves it on by itself (when time is up, or everyone here has picked); anyone who
// runs the session can press Next or end it.
import type { Board, CardView, Entry, Item, Person } from "./model";
import { inRoomTime } from "./roomTime";

/** Creative's own Labs switch, in its manifest (default off). */
export const GAMES_SETTING = "labsGames";
/** The lab is on only when the setting is exactly `true`. */
export function gamesLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[GAMES_SETTING] === true;
}

/** The one place in a session that holds its game. */
export const GAME_ID = "game";
/** Picks and builds live under ids of their own, which say which game they belong to. */
export const PICK_PREFIX = "gp:";
export const BUILD_PREFIX = "gb:";

export const GAME_MODES = ["battle", "bracket", "hotseat"] as const;
export type GameMode = (typeof GAME_MODES)[number];

/** How many cards a game takes at most, and needs at least. */
export const MAX_CARDS: Readonly<Record<GameMode, number>> = { battle: 12, bracket: 16, hotseat: 8 };
export const MIN_CARDS: Readonly<Record<GameMode, number>> = { battle: 3, bracket: 3, hotseat: 1 };
/** How long a match or a seat lasts before the game moves on by itself. */
export const STEP_MS: Readonly<Record<GameMode, number>> = { battle: 20_000, bracket: 25_000, hotseat: 60_000 };
/** How long a match's result holds the stage before the next pair comes in. */
export const SETTLE_MS = 1500;
/** How long everyone having picked waits before the match closes, so the last pick is seen landing. */
export const ALL_IN_MS = 1200;
/** The longest build: a quick line, not a card. */
export const BUILD_MAX = 140;
/** The longest a card id or a person's id may be in a game (as the model's). */
const ID_MAX = 256;
const NAME_MAX = 120;

/**
 * A game: its mode, the cards in it (in seed order: the first card is the top seed), when it started, which match or
 * seat it is on and when that began, who won each match so far ("" is a draw in an idea battle), and whether whoever ran
 * it has put it away. Written whole, by whoever runs the session.
 */
export interface Game {
  t: "game"; mode: GameMode; cards: string[]; starts: number; step: number; stepAt: number; won: string[]; over: boolean; by: Person; at: number;
}
/** One person's pick in one match. Its id says the game, the match and the person, so a change of mind writes over it. */
export interface Pick { t: "pick"; game: number; step: number; card: string; by: Person; at: number }
/** A quick build on the card in the hot seat. */
export interface Build { t: "build"; game: number; card: string; text: string; by: Person; at: number }

// ---------------------------------------------------------------- reading strictly

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const isCount = (x: unknown, max: number): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0 && x <= max;
const isId = (x: unknown): x is string => typeof x === "string" && x.trim() !== "" && x.length <= ID_MAX;
const isPerson = (x: unknown): x is Person => isRecord(x) && isId(x.id) && typeof x.name === "string" && x.name.trim() !== "" && x.name.length <= NAME_MAX;
const only = (x: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(x).length === keys.length && keys.every((k) => k in x);
export const isMode = (x: unknown): x is GameMode => typeof x === "string" && (GAME_MODES as readonly string[]).includes(x);

const GAME_KEYS = ["t", "mode", "cards", "starts", "step", "stepAt", "won", "over", "by", "at"] as const;
const PICK_KEYS = ["t", "game", "step", "card", "by", "at"] as const;
const BUILD_KEYS = ["t", "game", "card", "text", "by", "at"] as const;

/** Why a value cannot be stored as a game; null when it can. Only its own keys: nothing else rides along. */
export function gameProblem(x: Record<string, unknown>): string | null {
  if (!only(x, GAME_KEYS) || x.t !== "game" || !isMode(x.mode)) return "The game cannot be read.";
  const mode = x.mode;
  const cards = x.cards;
  if (!Array.isArray(cards) || cards.length < 1 || cards.length > MAX_CARDS.bracket || !cards.every(isId) || new Set(cards).size !== cards.length) return "The game's cards cannot be read.";
  if (!isTime(x.starts) || !isTime(x.stepAt) || !isTime(x.at) || typeof x.over !== "boolean" || !isPerson(x.by)) return "The game cannot be read.";
  const total = stepsOf(mode, cards as string[], x.starts);
  if (!isCount(x.step, total)) return "The game's place cannot be read.";
  const won = x.won;
  if (!Array.isArray(won) || !won.every((w) => w === "" || (cards as unknown[]).includes(w))) return "The game's results cannot be read.";
  if (mode === "hotseat" ? won.length !== 0 : won.length !== x.step) return "The game's results cannot be read.";
  if (mode === "bracket" && won.includes("")) return "A bracket match always has a winner.";
  return null;
}

/** Why a value cannot be stored as a pick; null when it can. */
export function pickProblem(x: Record<string, unknown>): string | null {
  if (!only(x, PICK_KEYS) || x.t !== "pick" || !isTime(x.game) || !isCount(x.step, 1000) || !isId(x.card) || !isPerson(x.by) || !isTime(x.at)) return "The pick cannot be read.";
  return null;
}

/** Why a value cannot be stored as a build; null when it can. */
export function buildProblem(x: Record<string, unknown>): string | null {
  if (!only(x, BUILD_KEYS) || x.t !== "build" || !isTime(x.game) || !isId(x.card) || !isPerson(x.by) || !isTime(x.at)) return "The build cannot be read.";
  if (typeof x.text !== "string" || x.text.trim() === "") return "Write something to build on the card.";
  if (x.text.length > BUILD_MAX) return `Keep a build under ${BUILD_MAX} characters.`;
  return null;
}

/** The id one person's pick in one match lives under. */
export const pickId = (game: number, step: number, person: string): string => `${PICK_PREFIX}${game}:${step}:${person}`;

/** Where a game's entries may live: the game under its own id, picks under their own ids, builds under theirs. Null
 *  when `id` and `value` belong together. */
export function gameEntryProblem(id: string, value: unknown): string | null {
  const t = isRecord(value) ? value.t : undefined;
  if ((t === "game") !== (id === GAME_ID)) return id === GAME_ID ? "This place holds the game." : "The game has its own place in a session.";
  if ((t === "pick") !== id.startsWith(PICK_PREFIX)) return t === "pick" ? "A pick has its own place in a session." : "This place holds a pick.";
  if (t === "pick") {
    const p = value as unknown as Pick;
    if (id !== pickId(p.game, p.step, p.by.id)) return "A pick has its own place in a session.";
  }
  if ((t === "build") !== id.startsWith(BUILD_PREFIX)) return t === "build" ? "A build has its own place in a session." : "This place holds a build.";
  return null;
}

// ---------------------------------------------------------------- the shape of a game

/** A small seeded random, so every screen deals the same pairs from the same game. */
function seeded(seed: number): () => number {
  let s = (seed >>> 0) ^ 0x9e3779b9;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * An idea battle's matches: each card meets up to three others (every other card when there are four or fewer), dealt
 * round by round so nobody plays twice before everyone has played once. The order inside a round and which side a card
 * stands on are shuffled from the game's start, the same on every screen.
 */
export function battleMatches(cards: readonly string[], seed: number): [string, string][] {
  const n = cards.length;
  if (n < 2) return [];
  const ring: string[] = [...cards];
  if (n % 2 === 1) ring.push("");
  const m = ring.length;
  const rounds = n <= 4 ? m - 1 : Math.min(3, m - 1);
  const rand = seeded(seed);
  const out: [string, string][] = [];
  let arr = ring;
  for (let r = 0; r < rounds; r++) {
    const round: [string, string][] = [];
    for (let i = 0; i < m / 2; i++) {
      const a = arr[i] as string;
      const b = arr[m - 1 - i] as string;
      if (a !== "" && b !== "") round.push(rand() < 0.5 ? [a, b] : [b, a]);
    }
    for (let i = round.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [round[i], round[j]] = [round[j] as [string, string], round[i] as [string, string]];
    }
    out.push(...round);
    arr = [arr[0] as string, arr[m - 1] as string, ...arr.slice(1, m - 1)];
  }
  return out;
}

/** The standard order of seeds down a bracket of `size` (a power of two): 1 meets the last, 2 meets the second last, and
 *  the top two can only meet in the final. */
export function seedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const n = order.length * 2;
    order = order.flatMap((s) => [s, n + 1 - s]);
  }
  return order;
}

/** One place in a bracket: its two cards (undefined while still to be decided, null for a bye), and its winner. `match`
 *  is the match's number in the order they are played; -1 for a bye, which is not played. */
export interface Slot { a: string | null | undefined; b: string | null | undefined; winner: string | null | undefined; match: number }
export interface BracketView { rounds: Slot[][]; champion: string | null }

/** A bracket as it stands: round by round, the matches played and to be played, and the champion once there is one. */
export function bracketOf(cards: readonly string[], won: readonly string[]): BracketView {
  const n = cards.length;
  if (n < 2) return { rounds: [], champion: cards[0] ?? null };
  let size = 2;
  while (size < n) size *= 2;
  let slots: (string | null | undefined)[] = seedOrder(size).map((s) => (s <= n ? (cards[s - 1] as string) : null));
  const rounds: Slot[][] = [];
  let mi = 0;
  while (slots.length > 1) {
    const round: Slot[] = [];
    const next: (string | null | undefined)[] = [];
    for (let k = 0; k < slots.length; k += 2) {
      const a = slots[k];
      const b = slots[k + 1];
      if (a === null || b === null) {
        const through = a === null ? b : a;
        round.push({ a, b, winner: through, match: -1 });
        next.push(through);
      } else {
        const match = mi++;
        const w = match < won.length ? won[match] : undefined;
        round.push({ a, b, winner: w, match });
        next.push(w);
      }
    }
    rounds.push(round);
    slots = next;
  }
  const last = slots[0];
  return { rounds, champion: typeof last === "string" ? last : null };
}

/** How many matches or seats a game has. */
export function stepsOf(mode: GameMode, cards: readonly string[], seed: number): number {
  if (mode === "battle") return battleMatches(cards, seed).length;
  if (mode === "bracket") return Math.max(0, cards.length - 1);
  return cards.length;
}
export const totalOf = (g: Game): number => stepsOf(g.mode, g.cards, g.starts);

/** The two cards of a game's match `step` (first card on the left), or null when there is no such match. */
export function matchOf(g: Game, step: number = g.step): [string, string] | null {
  if (g.mode === "battle") return battleMatches(g.cards, g.starts)[step] ?? null;
  if (g.mode === "bracket") {
    const won = g.won.slice(0, step);
    for (const round of bracketOf(g.cards, won).rounds) {
      for (const s of round) if (s.match === step && typeof s.a === "string" && typeof s.b === "string") return [s.a, s.b];
    }
  }
  return null;
}

/** Which round of a bracket a match is in, counted from the final: 0 the final, 1 the semi-finals, and so on. */
export function roundFromEnd(g: Game, step: number): number {
  const { rounds } = bracketOf(g.cards, g.won);
  for (let r = 0; r < rounds.length; r++) if ((rounds[r] as Slot[]).some((s) => s.match === step)) return rounds.length - 1 - r;
  return 0;
}

/** Whether a game is on the stage: not put away. */
export const gameShown = (g: Game | null): g is Game => g !== null && !g.over;
/** Whether every match or seat has been played: the results are showing. */
export const gameDone = (g: Game): boolean => g.step >= totalOf(g);

/** The session's game, read from its room: null when there is none or it cannot be read. */
export function gameOf(entries: Iterable<Entry<Item>>): Game | null {
  for (const e of entries) if (e.id === GAME_ID && (e.value as { t?: unknown }).t === "game") return inRoomTime(e.value as unknown as Game, e.at);
  return null;
}

/** The picks of a game, match by match: who picked which card (each person once, their latest pick). */
export function picksOf(entries: Iterable<Entry<Item>>, g: Game | null): Map<number, Map<string, Pick>> {
  const out = new Map<number, Map<string, Pick>>();
  if (!g) return out;
  for (const e of entries) {
    const v = e.value as unknown as Pick;
    if (v.t !== "pick" || v.game !== g.starts) continue;
    let m = out.get(v.step);
    if (!m) { m = new Map(); out.set(v.step, m); }
    const had = m.get(v.by.id);
    if (!had || had.at <= v.at) m.set(v.by.id, v);
  }
  return out;
}

/** The builds of a game, card by card, in the order they were written. */
export function buildsOf(entries: Iterable<Entry<Item>>, g: Game | null): Map<string, (Build & { id: string })[]> {
  const out = new Map<string, (Build & { id: string })[]>();
  if (!g) return out;
  for (const e of entries) {
    const v = e.value as unknown as Build;
    if (v.t !== "build" || v.game !== g.starts) continue;
    const list = out.get(v.card) ?? [];
    list.push({ ...v, id: e.id });
    out.set(v.card, list);
  }
  for (const list of out.values()) list.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return out;
}

/** The entries an older game left behind: its picks and builds, cleared when a new game starts. */
export function leftoversOf(entries: Iterable<Entry<Item>>): string[] {
  const out: string[] = [];
  for (const e of entries) if (e.id.startsWith(PICK_PREFIX) || e.id.startsWith(BUILD_PREFIX)) out.push(e.id);
  return out;
}

// ---------------------------------------------------------------- playing

/** How a match's picks fall: how many for each side and who. */
export interface Tally { a: number; b: number; aBy: Pick[]; bBy: Pick[] }
export function tallyOf(picks: ReadonlyMap<string, Pick> | undefined, pair: readonly [string, string]): Tally {
  const t: Tally = { a: 0, b: 0, aBy: [], bBy: [] };
  if (!picks) return t;
  const list = [...picks.values()].sort((x, y) => x.at - y.at);
  for (const p of list) {
    if (p.card === pair[0]) { t.a++; t.aBy.push(p); } else if (p.card === pair[1]) { t.b++; t.bBy.push(p); }
  }
  return t;
}

/** Who wins a match from its picks. A bracket always has a winner: a tie, or no picks at all, sends the higher seed
 *  through. An idea battle can end level: "" is a draw. */
export function winnerOf(g: Game, pair: readonly [string, string], t: Tally): string {
  if (t.a !== t.b) return t.a > t.b ? pair[0] : pair[1];
  if (g.mode === "battle") return "";
  return g.cards.indexOf(pair[0]) <= g.cards.indexOf(pair[1]) ? pair[0] : pair[1];
}

/** A new game of `mode` with `cards`, starting now. */
export const newGame = (mode: GameMode, cards: readonly string[], by: Person, now: number): Game => ({
  t: "game", mode, cards: [...cards], starts: now, step: 0, stepAt: now, won: [], over: false, by, at: now,
});

/** The game after its current match or seat closes: the winner kept (for a match) and the next one begun. */
export function closeStep(g: Game, winner: string | null, by: Person, now: number): Game {
  if (gameDone(g)) return g;
  const won = g.mode === "hotseat" ? g.won : [...g.won, winner ?? ""];
  return { ...g, step: g.step + 1, stepAt: now, won, by, at: now };
}

/** The game put away: the stage closes for everyone, and the board is back. */
export const putAway = (g: Game, by: Person, now: number): Game => ({ ...g, over: true, by, at: now });

/** Whether the person who started the game should move it on now: time is up, or everyone here has picked. Returns the
 *  time to wait first (0 to move now), or null when nothing is due. */
export function dueIn(g: Game, picks: ReadonlyMap<string, Pick> | undefined, here: readonly string[], now: number): number | null {
  if (gameDone(g) || g.over) return null;
  const timeUp = g.stepAt + STEP_MS[g.mode] - now;
  if (timeUp <= 0) return 0;
  if (g.mode !== "hotseat" && here.length > 0 && picks) {
    const all = here.every((id) => picks.has(id));
    if (all) {
      const last = Math.max(...[...picks.values()].map((p) => p.at));
      return Math.max(0, Math.min(timeUp, last + ALL_IN_MS - now));
    }
  }
  return timeUp;
}

// ---------------------------------------------------------------- choosing the cards

/** The cards a game would take from `cards` (one lane's or the whole board's): the most voted first when the votes can
 *  be seen, then the oldest, up to the mode's limit. A hot seat takes one card per person who wrote (their most voted,
 *  else their newest), so everyone gets a turn in the seat, topped up from the rest when only one person wrote. */
export function gameCards(mode: GameMode, cards: readonly CardView[], veiled: boolean): string[] {
  const ranked = [...cards].sort((x, y) => (veiled ? 0 : y.votes - x.votes) || x.card.at - y.card.at || (x.id < y.id ? -1 : 1));
  if (mode !== "hotseat") return ranked.slice(0, MAX_CARDS[mode]).map((c) => c.id);
  const byWriter = new Map<string, CardView>();
  for (const c of [...cards].sort((x, y) => (veiled ? 0 : y.votes - x.votes) || y.card.at - x.card.at)) {
    const who = c.card.by?.id ?? `card:${c.id}`;
    if (!byWriter.has(who)) byWriter.set(who, c);
  }
  const seats = [...byWriter.values()].map((c) => c.id);
  if (seats.length < 2) for (const c of ranked) if (seats.length < 5 && !seats.includes(c.id)) seats.push(c.id);
  return seats.slice(0, MAX_CARDS.hotseat);
}

/** Every card on the board, lane after lane. */
export const allCards = (board: Board): CardView[] => board.lanes.flatMap((l) => l.cards);

/** The standings of an idea battle: each card's wins, draws and losses, best first (more points, then more wins, then
 *  the higher seed). A win is a point and a draw half of one. */
export interface Standing { card: string; wins: number; draws: number; losses: number; points: number }
export function standingsOf(g: Game): Standing[] {
  const s = new Map<string, Standing>(g.cards.map((c) => [c, { card: c, wins: 0, draws: 0, losses: 0, points: 0 }]));
  const matches = battleMatches(g.cards, g.starts);
  g.won.forEach((w, i) => {
    const pair = matches[i];
    if (!pair) return;
    const [a, b] = pair.map((c) => s.get(c) as Standing) as [Standing, Standing];
    if (w === "") { a.draws++; b.draws++; a.points += 0.5; b.points += 0.5; } else if (w === pair[0]) { a.wins++; a.points++; b.losses++; } else { b.wins++; b.points++; a.losses++; }
  });
  return [...s.values()].sort((x, y) => y.points - x.points || y.wins - x.wins || g.cards.indexOf(x.card) - g.cards.indexOf(y.card));
}

// ---------------------------------------------------------------- words

export const MODE_NAME: Readonly<Record<GameMode, string>> = { battle: "Idea battle", bracket: "Bracket", hotseat: "Hot seat" };
export const MODE_ICON: Readonly<Record<GameMode, string>> = { battle: "zap", bracket: "branch", hotseat: "star" };
export const MODE_LINE: Readonly<Record<GameMode, string>> = {
  battle: "Two cards at a time. Everyone picks the one they'd keep, and the cards that win most rise to the top.",
  bracket: "Cards knock each other out, two at a time, until one is left.",
  hotseat: "One card at a time takes the seat for a minute while everyone builds on it.",
};

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
export const cardsText = (n: number): string => plural(n, "card", "cards");

/** Why a mode cannot start with this many cards, or null when it can. */
export function cannotStart(mode: GameMode, n: number): string | null {
  if (n >= MIN_CARDS[mode]) return null;
  return mode === "hotseat" ? "Add a card first." : `Needs at least ${MIN_CARDS[mode]} cards.`;
}

/** A bracket round's name, from the final back: "Final", "Semi-final", "Quarter-final", then "Round 1"... */
export function roundName(fromEnd: number, rounds: number): string {
  if (fromEnd === 0) return "Final";
  if (fromEnd === 1) return "Semi-final";
  if (fromEnd === 2) return "Quarter-final";
  return `Round ${rounds - fromEnd}`;
}

/** Where the game is, in a few words: "Match 3 of 6", "Semi-final", "Seat 2 of 4". */
export function stepText(g: Game): string {
  const total = totalOf(g);
  if (gameDone(g)) return g.mode === "hotseat" ? "Every seat done" : "Results";
  if (g.mode === "battle") return `Match ${g.step + 1} of ${total}`;
  if (g.mode === "hotseat") return `Seat ${g.step + 1} of ${total}`;
  return roundName(roundFromEnd(g, g.step), bracketOf(g.cards, g.won).rounds.length);
}

/** The time left, as a clock: "0:17". */
export function clockText(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** What the room hears when a game starts. */
export function startedText(g: Game): string {
  return `${MODE_NAME[g.mode]} has started with ${cardsText(g.cards.length)}. ${MODE_LINE[g.mode]}`;
}

/** How a closed match went, in words: "Landslide", "Upset", "Draw" or nothing special. */
export type Flavour = "landslide" | "upset" | "draw" | "close" | null;
export function flavourOf(g: Game, pair: readonly [string, string], t: Tally, winner: string): Flavour {
  if (winner === "") return "draw";
  const total = t.a + t.b;
  const loser = winner === pair[0] ? pair[1] : pair[0];
  if (g.mode === "bracket" && total > 0 && g.cards.indexOf(winner) > g.cards.indexOf(loser) && Math.abs(t.a - t.b) > 0) return "upset";
  if (total >= 3 && (t.a === 0 || t.b === 0)) return "landslide";
  if (total >= 2 && Math.abs(t.a - t.b) === 1) return "close";
  return null;
}
export const FLAVOUR_TEXT: Readonly<Record<Exclude<Flavour, null>, string>> = { landslide: "Landslide", upset: "Upset", draw: "Draw", close: "Close one" };

/** What the room hears when a match closes: "Hiring sprint wins, 3 to 1. Upset." */
export function closedText(winnerText: string | null, t: Tally, flavour: Flavour): string {
  const score = `${Math.max(t.a, t.b)} to ${Math.min(t.a, t.b)}`;
  if (flavour === "draw" || winnerText === null) return t.a + t.b === 0 ? "Nobody picked, so it's a draw." : `A draw, ${score}.`;
  const tail = flavour && flavour !== "close" ? ` ${FLAVOUR_TEXT[flavour]}.` : "";
  return t.a + t.b === 0 ? `Nobody picked, so “${winnerText}” goes through as the higher seed.` : `“${winnerText}” wins, ${score}.${tail}`;
}

/** "7 builds from 4 people", "No builds yet". */
export function buildsText(builds: readonly Build[]): string {
  if (builds.length === 0) return "No builds yet";
  const people = new Set(builds.map((b) => b.by.id)).size;
  return `${plural(builds.length, "build", "builds")} from ${plural(people, "person", "people")}`;
}

/** What a pick count says under a card: "3 picks", "No picks yet". */
export const picksText = (n: number): string => (n === 0 ? "No picks yet" : plural(n, "pick", "picks"));
