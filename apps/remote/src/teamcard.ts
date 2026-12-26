// "From your team" on the paired phone (docs/design/collaboration-framework.md, "On the phone"): what a teammate handed to the person,
// who asks them to come and look at something, what in the inbox can be answered, and what a teammate is done with. The pure part that the phone (ui/TeamCards.tsx) and the computer's shell
// (ui/shell/src/state/phoneTeam.ts) share.
//
// The computer publishes it in its Remote state as one more status item (`TEAM_STATUS`), so it reaches paired phones and nothing
// else. The phone sends back which of an entry's own buttons was pressed, as `focus_app {appId: "core", viewId: "team",
// openIfClosed: false, params}`: the host marks it as from a paired phone and refuses it from one that may only read. The only
// words a phone sends are a reply the person wrote there (`answer`).
import { plain, written } from "./runcard";

export const TEAM_STATUS = "core.team";
export const TEAM_VIEW = "team";
/** The most entries the phone gets; the computer's home page has them all. */
export const TEAM_MAX = 5;

/** The longest reply a phone sends, and the most of what a teammate wrote that it gets. */
export const TEAM_REPLY_MAX = 2000;
export const TEAM_WORDS_MAX = 600;

/** `handed`: a teammate handed the item over. `join`: one asks the person to come and look at it with them now. `said`: a row of the inbox that can be answered. `done`: a teammate is done with what the person handed them. */
export type TeamKind = "handed" | "join" | "said" | "done";
/** The most answers a question has, and the longest one (sdk/types/itemQuestion.ts). */
export const TEAM_ANSWERS_MAX = 5;
const ANSWER_MAX = 60;
/** `open`: bring it up on the computer. `reply`: "On it" in the item's discussion. `later`: put it away, or mark it read. For `said`: `take` is "I have this", `look` asks who would read a reply, `answer` sends one, `pick` picks from the answers of a question, `good` is "Looks good", `nod` leaves a thumbs up, `back` gives a task back. */
export type TeamPress = "open" | "reply" | "later" | "take" | "look" | "answer" | "pick" | "good" | "nod" | "back";
export type TeamNod = "Thanks" | "Got it";
export interface TeamEntry {
  /** Made up on the computer, so a press can only name what is on the phone now. */
  id: string;
  kind: TeamKind;
  /** The teammate, or "Priya via Claude". */
  who: string;
  title: string;
  app: string;
  at: number;
  /** "On it" can be sent, or a reply to what was `said`: the person may write there. */
  reply?: true;
  /** For `said`: what they did ("mentioned you in"), and what they wrote. */
  did?: string;
  words?: string;
  /** "I have this" can be said. */
  take?: true;
  /** They asked for a look: "Looks good" can be said. */
  good?: true;
  /** A thumbs up can be left on what they wrote, in this word. */
  nod?: TeamNod;
  /** They want the task back: it can be given to them. */
  back?: true;
  /** It can be marked read here. What is given to the person can not. */
  read?: true;
  /** The answers of their question, to pick from: one, or several at once. `sees` is the team that sees who picked what. */
  pick?: { answers: string[]; several?: true; sees: string };
  /** The question closed before an answer was picked here: what came of it. */
  over?: string;
  /** Who would read a reply, once the phone asked (`look`), or why there can be none. */
  reads?: string;
  closed?: string;
}
/** What became of the phone's last press. */
export interface TeamLast { cmd: string; ok: boolean; say: string }
export interface TeamDigest {
  v: 1;
  items: TeamEntry[];
  /** How many wait in all. While Mini is locked `items` is empty and only this is said. */
  count: number;
  locked?: true;
  last: TeamLast | null;
}
export interface TeamWire { team: 1; item: string; press: TeamPress; /** The reply, for `answer`. */ text?: string; /** For `pick`: which answers, by their place. */ picks?: number[]; /** This press's own id, so a retried or doubled command acts once. */ cmd: string }

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const id = (v: unknown): v is string => typeof v === "string" && ID.test(v);
const PRESSES: readonly unknown[] = ["open", "reply", "later", "take", "look", "answer", "pick", "good", "nod", "back"];
const KINDS: readonly unknown[] = ["handed", "join", "said", "done"];

export const teamCommand = (params: TeamWire) => ({ op: "focus_app" as const, appId: "core", viewId: TEAM_VIEW, openIfClosed: false, target: "host" as const, params });

/** A press read back on the computer. Only this shape; anything else is ignored. */
export function parseTeamWire(raw: unknown): TeamWire | null {
  if (!isObj(raw) || raw.team !== 1 || !id(raw.item) || !id(raw.cmd) || !PRESSES.includes(raw.press)) return null;
  const wire: TeamWire = { team: 1, item: raw.item, press: raw.press as TeamPress, cmd: raw.cmd };
  if (raw.press === "pick") {
    const picks = Array.isArray(raw.picks) ? raw.picks : [];
    return picks.length && picks.length <= TEAM_ANSWERS_MAX && new Set(picks).size === picks.length && picks.every((i) => Number.isInteger(i) && i >= 0 && i < TEAM_ANSWERS_MAX) ? { ...wire, picks } : null;
  }
  if (raw.press !== "answer") return wire;
  const text = written(raw.text, TEAM_REPLY_MAX);
  return text ? { ...wire, text } : null;
}

export const teamItem = (d: TeamDigest) => ({ appId: TEAM_STATUS, appName: "From your team", icon: "users", team: d });

function parsePick(raw: unknown): TeamEntry["pick"] | null {
  if (!isObj(raw) || !Array.isArray(raw.answers)) return null;
  const answers = raw.answers.map((a) => plain(a, ANSWER_MAX)), sees = plain(raw.sees, 80);
  // A press names an answer by its place, so one that can't be read takes them all with it.
  return sees && answers.length > 1 && answers.length <= TEAM_ANSWERS_MAX && answers.every(Boolean) ? { answers, ...(raw.several === true ? { several: true as const } : {}), sees } : null;
}
function parseEntry(raw: unknown): TeamEntry | null {
  if (!isObj(raw) || !id(raw.id) || !KINDS.includes(raw.kind)) return null;
  const who = plain(raw.who, 80), title = plain(raw.title, 120);
  if (!who || !title) return null;
  const said = raw.kind === "said" ? { did: plain(raw.did, 40), words: plain(raw.words, TEAM_WORDS_MAX), reads: plain(raw.reads, 300), closed: plain(raw.closed, 200), over: plain(raw.over, 300), pick: parsePick(raw.pick) } : {};
  return {
    id: raw.id, kind: raw.kind as TeamKind, who, title, app: plain(raw.app, 80), at: typeof raw.at === "number" && Number.isFinite(raw.at) ? raw.at : 0,
    ...(raw.reply === true ? { reply: true as const } : {}), ...(raw.take === true ? { take: true as const } : {}), ...(raw.read === true ? { read: true as const } : {}),
    ...(raw.good === true ? { good: true as const } : {}), ...(raw.back === true ? { back: true as const } : {}), ...(raw.nod === "Thanks" || raw.nod === "Got it" ? { nod: raw.nod } : {}),
    ...Object.fromEntries(Object.entries(said).filter(([, v]) => v)),
  };
}
/** Read back defensively (it crossed the host and the relay). Null when it is not one. */
export function parseTeamDigest(raw: unknown): TeamDigest | null {
  if (!isObj(raw) || raw.v !== 1) return null;
  const locked = raw.locked === true;
  const items = locked || !Array.isArray(raw.items) ? [] : raw.items.slice(0, TEAM_MAX).map(parseEntry).filter((e): e is TeamEntry => !!e);
  const count = Number.isInteger(raw.count) ? Math.min(999, Math.max(items.length, raw.count as number)) : items.length;
  const l = raw.last, last = isObj(l) && id(l.cmd) ? { cmd: l.cmd, ok: l.ok === true, say: plain(l.say, 200) } : null;
  return { v: 1, items, count, ...(locked ? { locked: true as const } : {}), last };
}

/** Split the computer's status items into this and the rest. */
export function takeTeamDigest<T>(items: readonly T[]): { digest: TeamDigest | null; rest: T[] } {
  let digest: TeamDigest | null = null;
  const rest: T[] = [];
  for (const it of items) {
    if (isObj(it) && it.appId === TEAM_STATUS) { digest ??= parseTeamDigest(it.team); continue; }
    rest.push(it);
  }
  return { digest, rest };
}

// ---------------------------------------------------------------- what the phone says

export const entrySays = (e: Pick<TeamEntry, "who" | "kind" | "did">): string => (e.kind === "said" ? `${e.who} ${e.did ?? "wrote about"}` : e.kind === "join" ? `${e.who} asks you to join them` : e.kind === "done" ? `${e.who} is done with this` : `${e.who} handed this to you`);
/** What was said is in a place, and the rest in an app. */
export const entryWhere = (e: Pick<TeamEntry, "title" | "app" | "kind">): string => (e.app && e.kind !== "said" ? `${e.title} in ${e.app}` : e.title);
/** While Mini is locked on the computer: that something waits, and nothing of what it is. */
export const lockedSays = (count: number): string => `${count === 1 ? "One thing waits" : `${count} things wait`} from your team. Unlock Mini on your computer to see ${count === 1 ? "it" : "them"}.`;
