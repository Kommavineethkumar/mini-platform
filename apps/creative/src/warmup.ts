// Warm-ups (Labs): a quick game for the whole session in its first minute, so a group is talking before it is working.
// Stream "Warm-ups and quick games" from Vinny's live-building prototype ("Apps made together": live rooms, waves, kudos,
// "Pick the day-two adventure"). Nothing of its screens is copied; what is Mini's own:
// - it takes two presses: More › Warm up › a game. A prompt that suits this kind of session is already dealt (a meeting
//   is asked "How much of this meeting do we need?", a build "Ship today or polish tomorrow?"); Shuffle deals another,
//   and every word of it can be changed before it starts for everyone;
// - everyone answers on the same live panel above the board, and sees the room answer as it happens: in This or that the
//   two sides pull a knot along a rope, in a Quick poll the bars grow, in One word the words gather into a cloud that
//   grows a word each time someone says it again;
// - after you answer it tells you who is with you ("You and Ben picked Coffee"), because a warm-up is about the people;
// - when the time is up, the result lands on the board as a card in the lane where it belongs, so the warm-up is part of
//   the session and not a game beside it.
// Two more games carry the room past the first minute:
// - Idea sprint: two minutes, as many ideas as the room can find, each one a real card on the board the moment it is
//   added. A goal sized to the people here ("Can we reach 20?") fills as the ideas come, each dot in its writer's colour,
//   and the room hears when it is reached;
// - Pass the pen: the people here in turn, each adding one line to a shared story or plan while the others watch the pen
//   move from face to face. A turn not taken in 20 seconds passes by itself, so nobody holds the room up.
// One entry under `WARMUP_ID` holds the warm-up; each person's answer is an entry of its own, under an id made of the
// warm-up's key and the person, so two people answering at once never collide and answering again changes your answer.
import type { Card, Entry, Kind, Person } from "./model";
import { inRoomTime, writtenAt } from "./roomTime";

/** Creative's own Labs switch, in its manifest (default off). */
export const WARMUP_SETTING = "labsWarmups";
/** The lab is on only when the setting is exactly `true`. */
export function warmupLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[WARMUP_SETTING] === true;
}

/** The one place in a session that holds its warm-up. */
export const WARMUP_ID = "warmup";

export const GAMES = ["pair", "poll", "word", "sprint", "pen"] as const;
export type Game = (typeof GAMES)[number];
export const isGame = (x: unknown): x is Game => typeof x === "string" && (GAMES as readonly string[]).includes(x);
export const GAME_NAME: Record<Game, string> = { pair: "This or that", poll: "Quick poll", word: "One word", sprint: "Idea sprint", pen: "Pass the pen" };
export const GAME_ICON: Record<Game, string> = { pair: "columns", poll: "chart", word: "zap", sprint: "clock", pen: "edit" };
/** What each game is, in a few words, under its name in the menu. */
export const GAME_HINT: Record<Game, string> = {
  pair: "Two choices, everyone picks a side", poll: "One question, a few answers", word: "Everyone says one word",
  sprint: "As many ideas as we can in 2 minutes", pen: "Each person adds a line, then passes it on",
};
/** How long each game runs, in seconds: long enough for everyone to answer, short enough to stay a warm-up. */
export const GAME_SECONDS: Record<Game, number> = { pair: 30, poll: 45, word: 60, sprint: 120, pen: 20 };
/** How many answers each game offers to pick from (One word has none). */
export const GAME_OPTIONS: Record<Game, { min: number; max: number }> = { pair: { min: 2, max: 2 }, poll: { min: 2, max: 4 }, word: { min: 0, max: 0 }, sprint: { min: 0, max: 0 }, pen: { min: 0, max: 0 } };

export const WARM_LIMITS = { ask: 120, option: 40, word: 24, line: 100 } as const;
/** How long each turn of Pass the pen lasts before the pen passes by itself. */
export const TURN_MS = GAME_SECONDS.pen * 1000;
/** Pass the pen goes round the people here: two to twelve turns, twice round when there are only two or three people. */
export const PEN_TURNS = { min: 2, max: 12 } as const;
/** An idea sprint's goal: five ideas for each person here, from 10 to 100, in steps of 5. */
export const SPRINT_GOAL = { min: 10, max: 100, each: 5 } as const;
/** The longest a stored warm-up may run: room for a later version to offer longer ones than this one shows. */
export const MAX_WARM_MS = 15 * 60_000;
/** A late answer still counts if it was written this soon after the end: clocks are never quite the same. */
export const LATE_MS = 3000;
/** How long the result stays above the board after the warm-up ends, unless it is closed sooner. */
export const RESULT_MS = 10 * 60_000;
/** What a warm-up's key looks like: letters and digits, made fresh for each warm-up. */
export const WARM_KEY = /^[a-z0-9]{6,16}$/;

/** A warm-up: which game, what it asks and offers, when it starts and ends, who started it. `landed` once its result is a
 *  card on the board. Finishing early writes it again with an earlier end. */
export interface Warmup {
  t: "warmup"; key: string; game: Game; ask: string; options?: string[]; starts: number; ends: number; by: Person; at: number; landed?: true;
  /** Idea sprint: how many ideas the room is aiming for. */
  goal?: number;
  /** Pass the pen: who holds the pen, turn by turn. */
  turns?: Person[];
}
/** One person's answer: the option they picked, the word they said, or (Pass the pen) their line for turn `n`. An idea
 *  sprint has no answers of its own: its ideas are the cards added while it runs, read back in this shape. */
export interface WarmAnswer { t: "warm"; key: string; pick?: number; word?: string; line?: string; n?: number; by: Person; at: number }
export const answerId = (key: string, person: string, n?: number): string => (n === undefined ? `w:${key}:${person}` : `w:${key}:${person}:${n}`);
/** The card a warm-up's result becomes. Made from its key, so two people landing it at once write one card. */
export const resultCardId = (key: string): string => `warm-${key}`;

// ---------------------------------------------------------------- reading and checking

const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const isLine = (x: unknown, max: number): x is string => typeof x === "string" && x.trim() !== "" && x.length <= max && !/[\n\r]/.test(x);
/** Text folded for comparing answers: "Coffee", " coffee " and "COFFEE" are the same answer. */
export const foldWord = (s: string): string => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
const onlyKeys = (x: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(x).every((k) => keys.includes(k));

const WARMUP_KEYS = ["t", "key", "game", "ask", "options", "starts", "ends", "by", "at", "landed", "goal", "turns"];
const isPerson = (x: unknown): x is Person => typeof x === "object" && x !== null && typeof (x as Person).id === "string" && (x as Person).id !== "" &&
  typeof (x as Person).name === "string" && (x as Person).id.length <= 256 && (x as Person).name.length <= 120;
/** Why a value cannot be stored as a warm-up; null when it can. Only its own keys: nothing else rides along. */
export function warmupProblem(x: Record<string, unknown>): string | null {
  if (!onlyKeys(x, WARMUP_KEYS) || typeof x.key !== "string" || !WARM_KEY.test(x.key) || !isGame(x.game)) return "The warm-up cannot be read.";
  if (!isLine(x.ask, WARM_LIMITS.ask)) return `Ask something in up to ${WARM_LIMITS.ask} characters.`;
  const { min, max } = GAME_OPTIONS[x.game];
  if (max === 0) { if (x.options !== undefined) return "This warm-up has no answers to pick from."; }
  else {
    if (!Array.isArray(x.options) || x.options.length < min || x.options.length > max) return min === max ? `Give ${min} answers to pick from.` : `Give ${min} to ${max} answers to pick from.`;
    if (!x.options.every((o) => isLine(o, WARM_LIMITS.option))) return `Keep each answer under ${WARM_LIMITS.option} characters.`;
    if (new Set(x.options.map((o: string) => foldWord(o))).size !== x.options.length) return "Give each answer different words.";
  }
  if (!isTime(x.starts) || !isTime(x.ends) || x.ends <= x.starts || x.ends - x.starts > MAX_WARM_MS) return "The warm-up's times cannot be read.";
  if (x.landed !== undefined && x.landed !== true) return "The warm-up cannot be read.";
  if ((x.goal !== undefined) !== (x.game === "sprint")) return "The warm-up cannot be read.";
  if (x.goal !== undefined && (typeof x.goal !== "number" || !Number.isSafeInteger(x.goal) || x.goal < 1 || x.goal > SPRINT_GOAL.max)) return "The sprint's goal cannot be read.";
  if ((x.turns !== undefined) !== (x.game === "pen")) return "The warm-up cannot be read.";
  if (x.turns !== undefined && (!Array.isArray(x.turns) || x.turns.length < PEN_TURNS.min || x.turns.length > PEN_TURNS.max || !x.turns.every(isPerson))) return "Pass the pen needs two to twelve turns.";
  return null;
}

/** Why a value cannot be stored as an answer; null when it can. A pick or a word, never both. */
export function answerProblem(x: Record<string, unknown>): string | null {
  if (!onlyKeys(x, ["t", "key", "pick", "word", "line", "n", "by", "at"]) || typeof x.key !== "string" || !WARM_KEY.test(x.key)) return "The answer cannot be read.";
  if ([x.pick, x.word, x.line].filter((v) => v !== undefined).length !== 1) return "Pick an answer or say a word.";
  if ((x.line === undefined) !== (x.n === undefined)) return "The answer cannot be read.";
  if (x.line !== undefined && !isLine(x.line, WARM_LIMITS.line)) return `Write your line in up to ${WARM_LIMITS.line} characters.`;
  if (x.n !== undefined && (typeof x.n !== "number" || !Number.isSafeInteger(x.n) || x.n < 0 || x.n >= PEN_TURNS.max)) return "The answer cannot be read.";
  if (x.pick !== undefined && (typeof x.pick !== "number" || !Number.isSafeInteger(x.pick) || x.pick < 0 || x.pick >= GAME_OPTIONS.poll.max)) return "Pick one of the answers.";
  if (x.word !== undefined && !isLine(x.word, WARM_LIMITS.word)) return `Say it in up to ${WARM_LIMITS.word} characters.`;
  return null;
}

/** Where an answer may be kept: only under its own warm-up's key and the person who gave it. */
export const answerAt = (id: string, a: { key: string; by: Person; n?: number }): boolean => id === answerId(a.key, a.by.id, a.n);

/** The session's warm-up, read from its room: null when there is none. */
export function warmupOf(entries: Iterable<Entry<{ t: string }>>): Warmup | null {
  for (const e of entries) if (e.id === WARMUP_ID && e.value.t === "warmup") return inRoomTime(e.value as Warmup, e.at);
  return null;
}

/** Whether the warm-up is on at `now`: started and not yet over. */
export const warmOn = (w: Warmup | null, now: number, end = w?.ends ?? 0): w is Warmup => w !== null && w.starts <= now && now < end;

/** The answers to this warm-up, one per person (the latest), in the order they were first given. Answers to an earlier
 *  warm-up, answers kept under someone else's name and picks this warm-up does not offer count for nothing. */
export function answersOf(entries: Iterable<Entry<{ t: string }>>, w: Warmup | null): WarmAnswer[] {
  if (w === null) return [];
  const out: WarmAnswer[] = [];
  for (const e of entries) {
    // An idea sprint's ideas are the cards written while it ran, by anyone, in any lane.
    if (w.game === "sprint") {
      const c = e.value as Card, at = writtenAt(c.at, e.at);
      if (c.t === "card" && e.id !== resultCardId(w.key) && c.by && typeof c.text === "string" && at >= w.starts && at <= w.ends + LATE_MS) out.push({ t: "warm", key: w.key, word: c.text, by: c.by, at });
      continue;
    }
    const v = e.value as WarmAnswer;
    if (v.t !== "warm" || v.key !== w.key || !answerAt(e.id, v)) continue;
    const at = writtenAt(v.at, e.at), a = at === v.at ? v : { ...v, at };
    if (a.at > w.ends + LATE_MS) continue;
    if (w.game === "pen") {
      // A line counts only from the person whose turn it was.
      if (a.line === undefined || a.n === undefined || w.turns?.[a.n]?.id !== a.by.id) continue;
    } else if (w.game === "word" ? a.word === undefined : a.pick === undefined || a.pick >= (w.options?.length ?? 0)) continue;
    out.push(a);
  }
  return out.sort((a, b) => a.at - b.at || (a.by.id < b.by.id ? -1 : a.by.id > b.by.id ? 1 : 0));
}

/** Where Pass the pen stands at `now`: whose turn it is and until when, the lines so far in turn order, the turns that
 *  passed by themselves, and when the last turn ended (null while turns remain). Each turn starts when the one before
 *  it ended: at its line, or at its 20 seconds if nobody wrote. */
export interface PenState { turn: number; holder: Person | null; until: number; lines: (WarmAnswer | null)[]; done: number | null }
export function penOf(w: Warmup, answers: readonly WarmAnswer[], now: number): PenState {
  const turns = w.turns ?? [];
  const lines: (WarmAnswer | null)[] = [];
  let t = w.starts;
  for (let n = 0; n < turns.length; n++) {
    const until = t + TURN_MS;
    const line = answers.find((a) => a.n === n && a.at >= t - LATE_MS && a.at <= until + LATE_MS && a.at <= now) ?? null;
    if (line) { lines.push(line); t = Math.max(t, line.at); continue; }
    if (now < until && now < w.ends) return { turn: n, holder: turns[n] ?? null, until, lines, done: null };
    lines.push(null);
    t = until;
  }
  return { turn: turns.length, holder: null, until: t, lines, done: Math.min(t, w.ends) };
}

/** When the warm-up ends: when its time is up, or for Pass the pen when the last turn is over if that is sooner. */
export function endOf(w: Warmup, answers: readonly WarmAnswer[]): number {
  if (w.game !== "pen") return w.ends;
  return penOf(w, answers, Number.POSITIVE_INFINITY).done ?? w.ends;
}

/** How an idea sprint stands: how many ideas, and how many from each person, the most first. */
export interface Sprint { total: number; goal: number; people: { person: Person; n: number }[] }
export function sprintOf(w: Warmup, answers: readonly WarmAnswer[]): Sprint {
  const by = new Map<string, { person: Person; n: number }>();
  for (const a of answers) {
    const p = by.get(a.by.id);
    if (p) p.n++; else by.set(a.by.id, { person: a.by, n: 1 });
  }
  return { total: answers.length, goal: w.goal ?? SPRINT_GOAL.min, people: [...by.values()].sort((a, b) => b.n - a.n) };
}

/** The goal for a sprint with `people` here. */
export const sprintGoal = (people: number): number =>
  Math.min(SPRINT_GOAL.max, Math.max(SPRINT_GOAL.min, Math.ceil((people * SPRINT_GOAL.each) / 5) * 5));

/** Who holds the pen, turn by turn: the starter first, then everyone else here by name, twice round for two or three. */
export function penTurns(starter: Person, others: readonly Person[]): Person[] {
  const seen = new Set([starter.id]);
  const rest = others.filter((p) => {
    if (seen.has(p.id)) return false;
    seen.add(p.id);
    return true;
  }).sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  const once = [starter, ...rest].slice(0, PEN_TURNS.max).map((p) => ({ id: p.id, name: p.name }));
  return once.length <= 3 ? [...once, ...once].slice(0, PEN_TURNS.max) : once;
}

/** One answer's key, for counting and matching: the pick, or the word folded. */
const sameAs = (a: WarmAnswer): string => (a.word !== undefined ? `w:${foldWord(a.word)}` : `p:${a.pick}`);

/** How a pick game stands: how many picked each answer and who, in the order they picked. */
export interface Tally { counts: number[]; who: string[][]; total: number }
export function tallyOf(w: Warmup, answers: readonly WarmAnswer[]): Tally {
  const n = w.options?.length ?? 0;
  const counts = Array.from({ length: n }, () => 0);
  const who = Array.from({ length: n }, (): string[] => []);
  for (const a of answers) {
    if (a.pick === undefined || a.pick >= n) continue;
    counts[a.pick] = (counts[a.pick] ?? 0) + 1;
    who[a.pick]?.push(a.by.name);
  }
  return { counts, who, total: counts.reduce((s, c) => s + c, 0) };
}

/** Where the knot on This or that's rope sits: 0 all the way to the first side, 1 to the second, ½ when nobody has picked
 *  or it is a tie. */
export function leanOf(t: Tally): number {
  const [a = 0, b = 0] = t.counts;
  return a + b === 0 ? 0.5 : b / (a + b);
}

/** One word in the cloud: as it was first said, how many said it, who, and when it was first said. */
export interface CloudWord { word: string; n: number; who: string[]; at: number }
/** The words said so far, the most said first, then in the order they were first said. */
export function cloudOf(answers: readonly WarmAnswer[]): CloudWord[] {
  const words = new Map<string, CloudWord>();
  for (const a of answers) {
    if (a.word === undefined) continue;
    const k = foldWord(a.word);
    const w = words.get(k);
    if (w) { w.n++; w.who.push(a.by.name); } else words.set(k, { word: a.word.trim(), n: 1, who: [a.by.name], at: a.at });
  }
  return [...words.values()].sort((a, b) => b.n - a.n || a.at - b.at);
}

/** The people who gave the same answer as `me`, by name, in the order they gave it. Empty when `me` has not answered. */
export function withMe(answers: readonly WarmAnswer[], me: string): string[] {
  const mine = answers.find((a) => a.by.id === me);
  if (!mine) return [];
  const k = sameAs(mine);
  return answers.filter((a) => a.by.id !== me && sameAs(a) === k).map((a) => a.by.name);
}

// ---------------------------------------------------------------- words

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
/** "Ben", "Ben and Asha", "Ben, Asha and 2 others". */
export function namesText(names: readonly string[], most = 2): string {
  if (names.length === 0) return "";
  if (names.length <= most) return names.length === 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${names.slice(0, most).join(", ")} and ${plural(names.length - most, "other", "others")}`;
}

/** What the panel says to you once you have answered: who answered the same. */
export function withMeText(w: Warmup, mine: WarmAnswer | undefined, others: readonly string[]): string {
  if (!mine) return "";
  const what = w.game === "word" ? `"${mine.word?.trim()}"` : (w.options?.[mine.pick ?? 0] ?? "");
  if (others.length === 0) return w.game === "word" ? `Nobody else has said ${what} yet.` : `Nobody else has picked ${what} yet.`;
  return w.game === "word" ? `You and ${namesText(others)} said ${what}.` : `You and ${namesText(others)} picked ${what}.`;
}

/** How many have answered: "3 people have answered", "Nobody has answered yet". */
export function answeredText(n: number): string {
  return n === 0 ? "Nobody has answered yet" : `${plural(n, "person has", "people have")} answered`;
}

/** The result in one line, for the card it becomes and for what the session hears. */
/** What a warm-up came to, in a few words, without its name or what it asked. */
export function resultBody(w: Warmup, answers: readonly WarmAnswer[]): string {
  let body: string;
  if (w.game === "sprint") {
    const s = sprintOf(w, answers);
    const ideas = plural(s.total, "idea", "ideas");
    body = s.total === 0 ? "No ideas this time." : `${ideas} from ${plural(s.people.length, "person", "people")}${s.total >= s.goal ? `, goal of ${s.goal} reached` : `, aiming for ${s.goal}`}.`;
  } else if (w.game === "pen") {
    const lines = penOf(w, answers, Number.POSITIVE_INFINITY).lines.filter((l): l is WarmAnswer => l !== null);
    body = lines.length === 0 ? "Nobody wrote a line." : lines.map((l) => l.line?.trim() ?? "").join(" / ");
  } else if (w.game === "word") {
    const cloud = cloudOf(answers);
    body = cloud.length === 0 ? "Nobody said a word." : cloud.map((c) => (c.n > 1 ? `${c.word} (${c.n})` : c.word)).join(", ");
  } else {
    const t = tallyOf(w, answers);
    if (t.total === 0) body = "Nobody picked an answer.";
    else {
      const order = (w.options ?? []).map((o, i) => ({ o, n: t.counts[i] ?? 0, i })).sort((a, b) => b.n - a.n || a.i - b.i);
      body = order.map((x) => `${x.o} ${x.n}`).join(", ");
    }
  }
  return body;
}

export function resultText(w: Warmup, answers: readonly WarmAnswer[]): string {
  const ask = w.ask.trim();
  const body = resultBody(w, answers);
  const name = w.game === "sprint" || w.game === "pen" ? GAME_NAME[w.game] : "Warm-up";
  const text = `${name} · ${ask}${/[?.!:]$/.test(ask) ? "" : ":"} ${body}`;
  return text.length <= 500 ? text : `${text.slice(0, 499)}…`;
}

/** What the session hears when the warm-up starts. */
export const startedText = (w: Warmup): string => `A warm-up has started: ${GAME_NAME[w.game]}. ${w.ask.trim()}`;
/** What the session hears when it ends. */
export const overText = (w: Warmup, answers: readonly WarmAnswer[]): string => `The warm-up is over. ${resultText(w, answers).replace(/^[^·]+ · /, "")}`;

// ---------------------------------------------------------------- making one

/** The lane a warm-up's result goes to: a meeting's notes, else the lane every new card starts in. */
export const RESULT_LANE: Record<Kind, string> = { meeting: "notes", brainstorm: "ideas", build: "todo", review: "good" };

/** The card the result becomes, written by whoever lands it. */
export function resultCard(w: Warmup, answers: readonly WarmAnswer[], kind: Kind, by: Person, now: number): Card {
  return { t: "card", text: resultText(w, answers), lane: RESULT_LANE[kind], by, at: now };
}

/** A fresh key for a warm-up. `random` is a number in [0, 1); two are joined so the key is long enough. */
export function warmKey(r1: number, r2: number): string {
  const part = (r: number) => Math.floor(r * 36 ** 5).toString(36).padStart(5, "0");
  return `${part(r1)}${part(r2)}`;
}

/** A new warm-up of `game`, starting now. Answers are trimmed; empty ones are left out. `here` is everyone else in the
 *  session now: it sizes a sprint's goal and sets who holds the pen. */
export function newWarmup(game: Game, ask: string, options: readonly string[], by: Person, now: number, key: string, here: readonly Person[] = []): Warmup {
  const w: Warmup = { t: "warmup", key, game, ask: ask.trim(), starts: now, ends: now + GAME_SECONDS[game] * 1000, by, at: now };
  if (GAME_OPTIONS[game].max > 0) w.options = options.map((o) => o.trim()).filter(Boolean);
  if (game === "sprint") w.goal = sprintGoal(1 + new Set(here.filter((p) => p.id !== by.id).map((p) => p.id)).size);
  if (game === "pen") {
    w.turns = penTurns(by, here);
    w.ends = now + w.turns.length * TURN_MS;
  }
  return w;
}

/** The same warm-up, finished now. One finished before it began still ends after it starts. */
export const finishedWarm = (w: Warmup, by: Person, now: number): Warmup => ({ ...w, ends: Math.max(w.starts + 1, now), by, at: now });
/** The same warm-up, its result on the board. */
export const landedWarm = (w: Warmup, now: number): Warmup => ({ ...w, landed: true, at: now });

// ---------------------------------------------------------------- prompts

/** A prompt the warm-up starts with: what it asks and, for a pick game, the answers. */
export interface Prompt { ask: string; options: string[] }

const COMMON: Record<Game, Prompt[]> = {
  pair: [
    { ask: "Coffee or tea?", options: ["Coffee", "Tea"] },
    { ask: "Mornings or late nights?", options: ["Mornings", "Late nights"] },
    { ask: "Mountains or the sea?", options: ["Mountains", "The sea"] },
    { ask: "Sketch first or write first?", options: ["Sketch first", "Write first"] },
    { ask: "Music while you work, or quiet?", options: ["Music", "Quiet"] },
  ],
  poll: [
    { ask: "How are you arriving today?", options: ["Full of energy", "Steady", "A bit tired", "Need a coffee"] },
    { ask: "Where are you working from today?", options: ["Home", "The office", "On the move", "Somewhere new"] },
  ],
  word: [
    { ask: "One word for how you are arriving", options: [] },
    { ask: "One word for your week so far", options: [] },
  ],
  sprint: [
    { ask: "Ways to make Mondays better", options: [] },
    { ask: "Names for this project", options: [] },
  ],
  pen: [
    { ask: "Plan a perfect team day, one line each", options: [] },
    { ask: "Tell the story of a rainy Tuesday, one line each", options: [] },
  ],
};

const FOR_KIND: Record<Kind, Record<Game, Prompt[]>> = {
  meeting: {
    pair: [{ ask: "Short and sharp, or take our time?", options: ["Short and sharp", "Take our time"] }],
    poll: [{ ask: "How much of this meeting do we need?", options: ["All of it", "Half of it", "Just the end", "It could be a message"] }],
    word: [{ ask: "One word for what you want from this meeting", options: [] }],
    sprint: [{ ask: "Things we could decide today", options: [] }],
    pen: [{ ask: "Write today's agenda, one line each", options: [] }],
  },
  brainstorm: {
    pair: [{ ask: "Safe bets or wild ideas today?", options: ["Safe bets", "Wild ideas"] }, { ask: "Many ideas or a few good ones?", options: ["Many ideas", "A few good ones"] }],
    poll: [{ ask: "How bold should today's ideas be?", options: ["Safe", "A bit bold", "Very bold", "Anything goes"] }],
    word: [{ ask: "One word for what we want to make", options: [] }],
    sprint: [{ ask: "Ideas for what we want to make", options: [] }],
    pen: [{ ask: "Tell the story of our first happy user, one line each", options: [] }],
  },
  build: {
    pair: [{ ask: "Ship today or polish tomorrow?", options: ["Ship today", "Polish tomorrow"] }, { ask: "Small steps or one big leap?", options: ["Small steps", "One big leap"] }],
    poll: [{ ask: "How sure are we about what to build?", options: ["Very sure", "Mostly sure", "Not yet", "No idea"] }],
    word: [{ ask: "One word for what we are building", options: [] }],
    sprint: [{ ask: "Small things that would make the app better", options: [] }],
    pen: [{ ask: "Describe the app we are building, one line each", options: [] }],
  },
  review: {
    pair: [{ ask: "Keep it simple or add more?", options: ["Keep it simple", "Add more"] }],
    poll: [{ ask: "Your first feeling about what we are reviewing?", options: ["I love it", "I like it", "Not sure", "Worried"] }],
    word: [{ ask: "One word for your first impression", options: [] }],
    sprint: [{ ask: "Things that already work well", options: [] }],
    pen: [{ ask: "Walk through what we are reviewing, one line each", options: [] }],
  },
};

/** The prompts a game offers in a session of this kind: the ones made for the kind first, then the ones for any session. */
export const promptsFor = (game: Game, kind: Kind): Prompt[] => [...FOR_KIND[kind][game], ...COMMON[game]];

/** The `n`th prompt dealt for a game in this kind of session; Shuffle deals the next. */
export function deal(game: Game, kind: Kind, n: number): Prompt {
  const list = promptsFor(game, kind);
  const p = list[((n % list.length) + list.length) % list.length];
  if (!p) return { ask: "", options: [] };
  return { ask: p.ask, options: [...p.options] };
}

/** Where to deal from for another round of `game`: the prompt after the one just played, so Play again asks something new. */
export function nextDeal(game: Game, kind: Kind, ask: string): number {
  const at = promptsFor(game, kind).findIndex((p) => p.ask === ask.trim());
  return at + 1;
}

/** Why a dealt warm-up cannot start yet, in words for the person; null when it can. */
export function dealProblem(game: Game, ask: string, options: readonly string[]): string | null {
  const probe: Record<string, unknown> = { t: "warmup", key: "aaaaaa", game, ask: ask.trim(), starts: 0, ends: 1 };
  if (GAME_OPTIONS[game].max > 0) probe.options = options.map((o) => o.trim()).filter(Boolean);
  // What the start itself fills in, whatever the person wrote: a sprint's goal, and who holds the pen.
  if (game === "sprint") probe.goal = SPRINT_GOAL.min;
  if (game === "pen") probe.turns = Array.from({ length: PEN_TURNS.min }, () => ({ id: "a", name: "A" }));
  return warmupProblem(probe);
}
