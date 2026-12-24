// Fifteen seconds (labs.fifteen; docs/design/mini-vision/start.html#fifteen): first run asks one fill-in-the-blanks
// sentence, "I mostly use Mini for ___, I'd like the agent to ___ before acting, and my day starts at ___", and turns it
// into four plain choices: a first room, the start page, quiet hours and a starting leash. Each choice is a sentence the
// person can take back before anything is kept; only the ones still kept are applied (state/fifteenStore.ts).
//
// The leash rule: a starting leash may only be as strict as Mini's defaults or stricter. Agent mode never becomes `full`,
// never becomes wider than it is now, and the Agent's composer never starts in a wider mode than it does now.
//
// Pure: no DOM, no signals, no host. Unit tested in fifteen.test.ts.
import type { SavedLayout, SavedPane } from "./savedLayouts";
import type { Mode } from "./layout";
import { DAY_MIN, makeSeason, type Season } from "./seasons";
import { DASHBOARD_START } from "./startPage";
import type { Room } from "./rooms";

export const FIFTEEN_KEY = "mini.fifteen.v1";
export const AGENT_APP_ID = "dev.mini.agent";
/** The Agent's own setting for what its composer starts in (act, plan or review). */
export const INTERACTION_KEY = "defaultInteractionMode";
/** How long a day is taken to be: quiet hours run from this long after the day starts until it starts again. */
export const DAY_LENGTH_MIN = 13 * 60;
/** Day-start times offered in the sentence: 5:00 to 11:00 in half hours. */
export const DAY_STARTS: readonly number[] = Array.from({ length: 13 }, (_, i) => 5 * 60 + i * 30);
export const DEFAULT_DAY_START = 9 * 60;
export const QUIET_SEASON_NAME = "Quiet hours";

// ------------------------------------------------------------------ the sentence

export type Purpose = "ship" | "team" | "write" | "look";
export type LeashAnswer = "ask" | "plan" | "read";

export interface FifteenAnswers { purpose: Purpose; leash: LeashAnswer; dayStart: number }
export const DEFAULT_ANSWERS: FifteenAnswers = { purpose: "look", leash: "ask", dayStart: DEFAULT_DAY_START };

/** The first blank: what Mini is mostly for. "just looking around" stays for anyone the others do not cover. */
export const PURPOSES: readonly { value: Purpose; label: string }[] = [
  { value: "ship", label: "shipping software" },
  { value: "team", label: "running a team" },
  { value: "write", label: "writing and research" },
  { value: "look", label: "just looking around" },
];
/** The second blank: what the agent does before acting. None of them gives it more room than Mini's default (Ask). */
export const LEASHES: readonly { value: LeashAnswer; label: string }[] = [
  { value: "ask", label: "ask me" },
  { value: "plan", label: "show me a plan" },
  { value: "read", label: "just read, never act" },
];

const PURPOSE_SET = new Set<string>(PURPOSES.map((p) => p.value));
const LEASH_SET = new Set<string>(LEASHES.map((l) => l.value));

/** Answers as stored or typed; anything malformed reads as the default for that blank. */
export function cleanAnswers(raw: unknown): FifteenAnswers {
  const o = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof FifteenAnswers, unknown>>;
  return {
    purpose: typeof o.purpose === "string" && PURPOSE_SET.has(o.purpose) ? (o.purpose as Purpose) : DEFAULT_ANSWERS.purpose,
    leash: typeof o.leash === "string" && LEASH_SET.has(o.leash) ? (o.leash as LeashAnswer) : DEFAULT_ANSWERS.leash,
    dayStart: typeof o.dayStart === "number" && DAY_STARTS.includes(o.dayStart) ? o.dayStart : DEFAULT_DAY_START,
  };
}

// ------------------------------------------------------------------ the leash: only ever stricter

export type AgentModeValue = "ask" | "full" | "read";
export type InteractionValue = "act" | "plan" | "review";

const MODE_RANK: Record<AgentModeValue, number> = { full: 0, ask: 1, read: 2 };
const INTERACTION_RANK: Record<InteractionValue, number> = { act: 0, plan: 1, review: 2 };
export const asAgentMode = (v: unknown): AgentModeValue => (v === "full" || v === "read" ? v : "ask");
export const asInteraction = (v: unknown): InteractionValue => (v === "plan" || v === "review" ? v : "act");

/** The stricter of two agent modes (read is the strictest, full the widest). */
export const stricterMode = (a: AgentModeValue, b: AgentModeValue): AgentModeValue => (MODE_RANK[a] >= MODE_RANK[b] ? a : b);
/** The stricter of two composer modes (review changes nothing, plan asks for approval first, act does the task). */
export const stricterInteraction = (a: InteractionValue, b: InteractionValue): InteractionValue => (INTERACTION_RANK[a] >= INTERACTION_RANK[b] ? a : b);

export interface LeashPlan {
  /** The agent mode to keep: never `full`, never wider than `current.mode`. */
  mode: AgentModeValue;
  /** The Agent composer's start mode to keep, or null to leave it as it is. */
  interaction: InteractionValue | null;
}

/**
 * The starting leash for an answer, given what is set now. The answer asks for a mode no wider than Ask (and, for "show me
 * a plan", a composer that starts in Plan); the result is the stricter of that and what is set now, so it can only tighten.
 */
export function leashFor(answer: LeashAnswer, current: { mode: AgentModeValue; interaction: InteractionValue }): LeashPlan {
  const wanted: AgentModeValue = answer === "read" ? "read" : "ask";
  const mode = stricterMode(wanted, current.mode);
  const interaction = answer === "plan" ? stricterInteraction("plan", current.interaction) : null;
  return { mode, interaction: interaction && interaction !== current.interaction ? interaction : null };
}

/** Is `next` at least as strict as `cur` on both counts? (The guard applyFifteen checks before it writes anything.) */
export function neverWider(next: LeashPlan, cur: { mode: AgentModeValue; interaction: InteractionValue }): boolean {
  if (next.mode === "full") return false;
  if (MODE_RANK[next.mode] < MODE_RANK[cur.mode]) return false;
  if (next.interaction && INTERACTION_RANK[next.interaction] < INTERACTION_RANK[cur.interaction]) return false;
  return true;
}

function leashSentence(answer: LeashAnswer, p: LeashPlan, cur: AgentModeValue): string {
  if (p.mode === "read") {
    return answer === "read" || cur !== "read"
      ? "The agent only reads and answers. It never clicks, types or runs until you give it more room in Settings › Agent."
      : "The agent stays read-only, as it is now: stricter than what you picked, so Mini leaves it.";
  }
  const plan = answer === "plan" ? " It writes a plan for you to approve before it acts." : "";
  const same = cur === "ask" ? " That is Mini's default; nothing gets more room." : " That is stricter than now.";
  return `The agent asks before anything that changes data or leaves Mini.${plan}${same}`;
}

// ------------------------------------------------------------------ the first room

export interface RoomPane { appId: string; weight: number }
interface RoomRecipe { name: string; panes: RoomPane[]; start: "restore" | "dashboard" }

const app = (id: string) => `dev.mini.${id}`;
/** What each purpose opens first. Widths are relative; the first pane is the one with focus. */
export const ROOM_RECIPES: Record<Purpose, RoomRecipe> = {
  ship: { name: "Shipping", panes: [{ appId: app("editor"), weight: 2 }, { appId: app("terminal"), weight: 1 }], start: "restore" },
  team: { name: "Team", panes: [{ appId: app("teamboard"), weight: 2 }, { appId: app("notes"), weight: 1 }], start: "dashboard" },
  write: { name: "Writing", panes: [{ appId: app("notes"), weight: 1 }, { appId: app("browser"), weight: 1 }], start: "restore" },
  look: { name: "Looking around", panes: [{ appId: app("browser"), weight: 1 }], start: "dashboard" },
};

/** The panes of a purpose's room that can open here (installed or about to be), in order. */
export function roomPanes(purpose: Purpose, available: (appId: string) => boolean): RoomPane[] {
  return ROOM_RECIPES[purpose].panes.filter((p) => available(p.appId));
}

/** "Editor and Terminal side by side, Editor wider", "Notes and Browser at equal width", "Browser alone". */
export function panesText(panes: readonly RoomPane[], name: (appId: string) => string): string {
  if (!panes.length) return "";
  if (panes.length === 1) return `${name(panes[0]!.appId)} alone`;
  const names = panes.map((p) => name(p.appId));
  const list = `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const max = Math.max(...panes.map((p) => p.weight));
  const wide = panes.filter((p) => p.weight === max);
  return wide.length === panes.length ? `${list} side by side at equal width` : `${list} side by side, ${name(wide[0]!.appId)} wider`;
}

/** The room's arrangement as a saved bundle (`kind: "bundle"`), weights normalised to add up to the column count. */
export function roomSavedLayout(id: string, name: string, panes: readonly RoomPane[], now: number): SavedLayout {
  const mode = Math.max(1, Math.min(3, panes.length)) as Mode;
  const used = panes.slice(0, mode);
  const sum = used.reduce((s, p) => s + p.weight, 0) || 1;
  const saved: SavedPane[] = used.map((p, col) => ({ col, appId: p.appId, viewId: "main" }));
  return { id, name, kind: "bundle", pinned: false, mode, weights: used.map((p) => (p.weight * mode) / sum), panes: saved, createdAt: now, updatedAt: now };
}

/** A new room for the purpose, placed at the top of the Rooms list. Null when none of its apps can open here. */
export function makeFirstRoom(purpose: Purpose, available: (appId: string) => boolean, o: { id: string; now: number }): Room | null {
  const panes = roomPanes(purpose, available);
  if (!panes.length) return null;
  const name = ROOM_RECIPES[purpose].name;
  return {
    id: o.id, name, layout: roomSavedLayout(o.id, name, panes, o.now), tabs: {}, members: [], focus: "c0", zoom: null,
    origin: "save", pinned: true, order: 0, visitedAt: o.now, visits: [o.now], createdAt: o.now, updatedAt: o.now,
  };
}

// ------------------------------------------------------------------ quiet hours

/** Quiet from DAY_LENGTH_MIN after the day starts until it starts again, every day (past midnight). */
export function quietSlot(dayStart: number): { days: number[]; from: number; to: number } {
  const start = ((dayStart % DAY_MIN) + DAY_MIN) % DAY_MIN;
  const from = (start + DAY_LENGTH_MIN) % DAY_MIN;
  return { days: [0, 1, 2, 3, 4, 5, 6], from, to: start === 0 ? DAY_MIN : start };
}

/** The Seasons entry that carries quiet hours: Do Not Disturb on its schedule, nothing else (no room, no pins, no start page). */
export function quietSeason(dayStart: number, o: { id: string; workspace: string; name?: string }): Season {
  return makeSeason({ id: o.id, name: o.name ?? QUIET_SEASON_NAME, workspace: o.workspace, quiet: true, slots: [quietSlot(dayStart)] });
}

// ------------------------------------------------------------------ the plan

export type ChoiceId = "room" | "start" | "quiet" | "leash";
export const CHOICE_ORDER: readonly ChoiceId[] = ["room", "start", "quiet", "leash"];
/** What each choice is called, for its Undo button ("Undo the first room"). */
export const CHOICE_NAME: Record<ChoiceId, string> = { room: "the first room", start: "the start page", quiet: "quiet hours", leash: "what the Agent may do" };

export type FifteenChoice =
  | { id: "room"; sentence: string; purpose: Purpose; name: string; panes: RoomPane[] }
  | { id: "start"; sentence: string; value: string }
  | { id: "quiet"; sentence: string; dayStart: number; from: number; to: number; turnsOnSeasons: boolean }
  | { id: "leash"; sentence: string; answer: LeashAnswer; leash: LeashPlan };

export interface PlanContext {
  /** The app can open here once setup finishes (installed, or in the starter pack it installs). */
  available: (appId: string) => boolean;
  appName: (appId: string) => string;
  /** A minute of the day in the person's clock: "22:00" or "10:00 PM". */
  clock: (min: number) => string;
  current: { mode: AgentModeValue; interaction: InteractionValue; startPage: string | null; startLocked: boolean; seasonsOn: boolean };
}

/** The sentence's answers as plain choices, in order. A choice that cannot apply here (no app for the room, a start page the organisation fixed) is left out. */
export function planFifteen(a: FifteenAnswers, ctx: PlanContext): FifteenChoice[] {
  const out: FifteenChoice[] = [];
  const recipe = ROOM_RECIPES[a.purpose];
  const panes = roomPanes(a.purpose, ctx.available);
  if (panes.length) out.push({ id: "room", purpose: a.purpose, name: recipe.name, panes, sentence: `Your first room, ${recipe.name}: ${panesText(panes, ctx.appName)}. It sits at the top of Rooms.` });
  if (!ctx.current.startLocked) {
    const dash = ctx.available(DASHBOARD_START.slice(4));
    const value = recipe.start === "restore" && panes.length ? "restore" : dash ? DASHBOARD_START : panes.length ? "restore" : null;
    if (value) {
      const sentence = value === "restore"
        ? `Mini opens where you left off, so ${recipe.name} is there each time it starts.`
        : `Mini opens your ${ctx.appName(DASHBOARD_START.slice(4))} when it starts${ctx.current.startPage === value ? ", as it does now" : ""}.`;
      out.push({ id: "start", value, sentence });
    }
  }
  const slot = quietSlot(a.dayStart);
  const seasons = ctx.current.seasonsOn ? "" : " This turns on Seasons in Labs.";
  out.push({
    id: "quiet", dayStart: a.dayStart, from: slot.from, to: slot.to, turnsOnSeasons: !ctx.current.seasonsOn,
    sentence: `Quiet hours: Do Not Disturb from ${ctx.clock(slot.from)} until your day starts at ${ctx.clock(a.dayStart)}, every day. Mini asks before it turns it on.${seasons}`,
  });
  const leash = leashFor(a.leash, ctx.current);
  out.push({ id: "leash", answer: a.leash, leash, sentence: leashSentence(a.leash, leash, ctx.current.mode) });
  return out;
}

/** The choices still kept (an Undo in the review takes one out). */
export const keptChoices = (plan: readonly FifteenChoice[], undone: ReadonlySet<ChoiceId>): FifteenChoice[] => plan.filter((c) => !undone.has(c.id));

// ------------------------------------------------------------------ the plan waiting for setup's last step

/** What That's it saved: applied when setup finishes (the room needs its apps installed first). */
export interface PendingFifteen { v: 1; answers: FifteenAnswers; undone: ChoiceId[]; startedAt: number; savedAt: number }

const CHOICE_SET = new Set<string>(CHOICE_ORDER);
export function parsePending(raw: unknown): PendingFifteen | null {
  let v = raw;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return null; } }
  if (!v || typeof v !== "object") return null;
  const o = v as Partial<Record<keyof PendingFifteen, unknown>>;
  if (o.v !== 1 || typeof o.savedAt !== "number" || !Number.isFinite(o.savedAt)) return null;
  const undone = Array.isArray(o.undone) ? [...new Set(o.undone.filter((x): x is ChoiceId => typeof x === "string" && CHOICE_SET.has(x)))] : [];
  const startedAt = typeof o.startedAt === "number" && Number.isFinite(o.startedAt) && o.startedAt <= o.savedAt ? o.startedAt : o.savedAt;
  return { v: 1, answers: cleanAnswers(o.answers), undone, startedAt, savedAt: o.savedAt };
}

/** "about 12 seconds" for the time from the first look at the sentence to That's it. */
export function secondsText(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  return s === 1 ? "1 second" : `${s} seconds`;
}
