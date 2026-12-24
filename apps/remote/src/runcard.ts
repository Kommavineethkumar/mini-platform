// The run on the phone (Labs, core setting `labs.runcard`; docs/design/mini-vision/mobile.html#live-run), the pure part the phone
// (ui/RunCards.tsx) and the Mac's shell (ui/shell/src/state/runCardStore.ts) share.
//
// While the lab is on, the Mac publishes a card for each running Agent run in its Remote state (`RUNCARD_STATUS`): the run's
// title, the pane or app it works in, its plan's step titles with the current one marked, and how far it is. Nothing from a page
// or a file. The phone pins the cards at the top of Remote and offers two things: Stop, which is two presses on purpose, and Steer,
// a small fixed set of chips. The phone only names the run and the chip; the Mac sends the chip's own fixed words through the
// Agent's existing steer action as the person, so rules and approvals still apply, and stops a run with the sidebar's own Stop.
// A steer that needs an approval is said on the phone; nothing on the card approves anything.
//
// This is the Companion's web version: the native Live Activity (iPhone) and ongoing notification (Android) need a native host.
//
// Wire: the existing Remote link only, as `focus_app {appId: "core", viewId: "runcard", openIfClosed: false, params}`; the host
// passes a core focus straight to the desktop shell as `remote.command` (marked `via: "paired"`) and opens nothing.

export const RUNCARD_STATUS = "core.runcard";
export const RUNCARD_VIEW = "runcard";
/** The most cards, and steps on one card, the phone reads. */
export const MAX_CARDS = 6;
export const MAX_STEPS = 12;
/** The longest title and pane name the phone shows. */
export const TITLE_MAX = 80;
export const WHERE_MAX = 40;

export type ChipId = "skip" | "ask" | "wrap";
export interface SteerChip { id: ChipId; label: string; text: string }
/**
 * The steer chips, and the exact words the Mac sends for each (as if the person typed them in the Agent's composer). None of
 * them lets the run do more: they skip, slow down or end. Anything else is steered on the Mac.
 */
export const STEER_CHIPS: readonly SteerChip[] = [
  { id: "skip", label: "Skip this step", text: "Skip the step you are on in the plan and go on with the next one." },
  { id: "ask", label: "Slower, ask me first", text: "Slow down: from now on, ask me before each edit or anything that changes something." },
  { id: "wrap", label: "Wrap up now", text: "Wrap up now: finish the step you are on, start no new steps, and write a short summary of what was done." },
];
export const chipById = (id: unknown): SteerChip | undefined => STEER_CHIPS.find((c) => c.id === id);
/** What the phone says instead of a free-text box. */
export const OWN_WORDS = "Open Mini to steer in your own words.";
/** The second line of Stop's question. */
export const STOP_BODY = "Edits so far stay on your computer.";

export type StepState = "done" | "now" | "next" | "blocked";
export interface RunCardStep { title: string; state: StepState }
/** `waiting`: the run waits for the person (an approval); `stopping`: Stop was taken and the run ends at its next step. */
export type CardState = "running" | "waiting" | "stopping";
export interface RunCard {
  /** The run's id (what the phone names in a Stop or Steer). */
  id: string;
  /** The run's title; "" when the run may not share or Mini hides it while locked. */
  title: string;
  /** The pane or app the run works in ("Notes pane", "Browser"); "" when unknown. */
  where: string;
  steps: RunCardStep[];
  /** Index of the current step in `steps`, or -1. */
  current: number;
  done: number;
  total: number;
  state: CardState;
  /** The run takes the steer chips (an Agent run). */
  steer: boolean;
  /** No words: the run may not share, or Mini hides them while locked. */
  private?: true;
}

export type Outcome = "steered" | "stopping" | "approval" | "denied" | "ended" | "failed";
/** What became of this phone's last Stop or Steer. */
export interface RunCardLast { cmd: string; run: string; state: Outcome; say: string }
export interface RunCardDigest { v: 1; runs: RunCard[]; last: RunCardLast | null }

export type RunCardKind = "stop" | "steer";
export interface RunCardWire {
  runcard: 1;
  kind: RunCardKind;
  run: string;
  /** For a steer: which chip. */
  chip?: ChipId;
  /** This press's own id, so a retried or doubled command acts once. */
  cmd: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
export const RUN_ID = /^[A-Za-z0-9._:-]{1,100}$/;
const CMD_ID = /^[A-Za-z0-9_-]{1,40}$/;
const STATES: readonly CardState[] = ["running", "waiting", "stopping"];
const STEP_STATES: readonly StepState[] = ["done", "now", "next", "blocked"];
const OUTCOMES: readonly Outcome[] = ["steered", "stopping", "approval", "denied", "ended", "failed"];
const count = (v: unknown): number => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 100_000 ? (v as number) : 0);

/** One line of plain words (control and direction characters out), cut to `max`. */
export function plain(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  let out = "";
  for (const ch of raw) {
    const c = ch.codePointAt(0) ?? 0;
    out += c < 0x20 || (c >= 0x7f && c <= 0x9f) || (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2060 && c <= 0x2069) || c === 0xfeff ? " " : ch;
  }
  const one = out.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
}
/** Words somebody wrote on the phone, for others to read: their lines, spaces and emoji stay, and only what hides or turns text around goes. */
export function written(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  const kept = [...raw.replace(/\r\n?/g, "\n").replaceAll("\t", " ")].filter((ch) => {
    const c = ch.codePointAt(0) ?? 0;
    return c === 0x0a || !(c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x200b || c === 0x200e || c === 0x200f || (c >= 0x202a && c <= 0x202e) || (c >= 0x2060 && c <= 0x2069) || c === 0xfeff);
  });
  return kept.slice(0, max).join("").trim();
}

// ---------------------------------------------------------------- what the card says

/** How far the run is, 0 to 100. */
export function percent(c: Pick<RunCard, "done" | "total">): number {
  return c.total > 0 ? Math.round((100 * Math.min(c.done, c.total)) / c.total) : 0;
}

/** The headline: the current step, else the run's title, else a plain name. */
export function headline(c: RunCard): string {
  const step = c.current >= 0 ? c.steps[c.current]?.title : "";
  return step || c.title || (c.private ? "A private run" : "An Agent run");
}

/** The line under the bar: which step of how many, and what the run waits on. */
export function statusLine(c: RunCard): string {
  const at = c.total > 0 ? `Step ${Math.min(c.done + 1, c.total)} of ${c.total}` : "Working";
  if (c.state === "stopping") return "Stopping. Edits so far stay on your computer.";
  if (c.state === "waiting") return `${at} · Waiting for your approval on your computer`;
  return at;
}

/** Stop's question: "Stop “Fix the rail contrast”?" */
export const stopQuestion = (c: RunCard) => (c.title ? `Stop “${c.title}”?` : "Stop this run?");

/** The words the phone shows for what became of its last Stop or Steer. */
export function lastLine(l: RunCardLast): string {
  if (l.say) return l.say;
  switch (l.state) {
    case "steered": return "Sent to the run. It takes it at its next step.";
    case "stopping": return "Stopping. Edits so far stay on your computer.";
    case "approval": return "That steer needs your approval first. Decide on your computer; nothing was approved here.";
    case "denied": return "That was not allowed on your computer.";
    case "ended": return "That run has already ended, so nothing was sent.";
    default: return "Your computer could not do that. Try again, or open Mini.";
  }
}

// ---------------------------------------------------------------- the wire (phone → Mac)

/** A new id for one press on this phone. */
export function newCmdId(rand: () => number = Math.random, now = Date.now()): string {
  return `c${now.toString(36)}${Math.floor(rand() * 36 ** 6).toString(36)}`.slice(0, 40);
}

/** The Remote command that carries a Stop or a Steer: a core focus the host forwards to the desktop shell, opening nothing. */
export const runCardCommand = (params: RunCardWire) => ({ op: "focus_app" as const, appId: "core", viewId: RUNCARD_VIEW, openIfClosed: false, target: "host" as const, params });

/** A Stop or Steer read back on the Mac. Only this shape (and only a chip from the fixed set); anything else is ignored. */
export function parseRunCardWire(raw: unknown): RunCardWire | null {
  if (!isObj(raw) || raw.runcard !== 1 || typeof raw.run !== "string" || !RUN_ID.test(raw.run) || typeof raw.cmd !== "string" || !CMD_ID.test(raw.cmd)) return null;
  if (raw.kind === "stop") return { runcard: 1, kind: "stop", run: raw.run, cmd: raw.cmd };
  if (raw.kind === "steer") {
    const chip = chipById(raw.chip);
    return chip ? { runcard: 1, kind: "steer", run: raw.run, chip: chip.id, cmd: raw.cmd } : null;
  }
  return null;
}

// ---------------------------------------------------------------- the digest (Mac → phone)

/** The status item that carries the cards in the Mac's Remote state; the phone's top bar never shows it. */
export const runCardItem = (d: RunCardDigest) => ({ appId: RUNCARD_STATUS, appName: "Runs on the phone", icon: "agent", runcard: d });

function parseCard(raw: unknown): RunCard | null {
  if (!isObj(raw) || typeof raw.id !== "string" || !RUN_ID.test(raw.id)) return null;
  const hidden = raw.private === true;
  const steps = (Array.isArray(raw.steps) ? raw.steps : []).slice(0, MAX_STEPS).flatMap((s): RunCardStep[] =>
    isObj(s) && STEP_STATES.includes(s.state as StepState) ? [{ title: hidden ? "" : plain(s.title, TITLE_MAX), state: s.state as StepState }] : []);
  const current = Number.isInteger(raw.current) && (raw.current as number) >= 0 && (raw.current as number) < steps.length ? (raw.current as number) : -1;
  const total = count(raw.total);
  return {
    id: raw.id,
    title: hidden ? "" : plain(raw.title, TITLE_MAX),
    where: plain(raw.where, WHERE_MAX),
    steps, current,
    done: Math.min(count(raw.done), total), total,
    state: STATES.includes(raw.state as CardState) ? (raw.state as CardState) : "running",
    steer: raw.steer === true,
    ...(hidden ? { private: true as const } : {}),
  };
}

/** A digest read back defensively (it crossed the host and the relay). Null when it is not one. */
export function parseRunCardDigest(raw: unknown): RunCardDigest | null {
  if (!isObj(raw) || raw.v !== 1) return null;
  const runs = (Array.isArray(raw.runs) ? raw.runs : []).slice(0, MAX_CARDS).flatMap((r) => { const c = parseCard(r); return c ? [c] : []; });
  const l = raw.last;
  const last = isObj(l) && typeof l.cmd === "string" && CMD_ID.test(l.cmd) && typeof l.run === "string" && RUN_ID.test(l.run) && OUTCOMES.includes(l.state as Outcome)
    ? { cmd: l.cmd, run: l.run, state: l.state as Outcome, say: plain(l.say, 160) }
    : null;
  return { v: 1, runs, last };
}

/** Split the Mac's status items into the run cards' digest (if the lab is on there) and the rest. */
export function takeRunCardDigest<T>(items: readonly T[]): { digest: RunCardDigest | null; rest: T[] } {
  let digest: RunCardDigest | null = null;
  const rest: T[] = [];
  for (const it of items) {
    if (isObj(it) && it.appId === RUNCARD_STATUS) { digest ??= parseRunCardDigest(it.runcard); continue; }
    rest.push(it);
  }
  return { digest, rest };
}

/** What changes a card: its steps, where it stands and its state. Only a change here pushes a new card to the phone. */
export function cardsSignature(cards: readonly RunCard[]): string {
  return JSON.stringify(cards.map((c) => [c.id, c.title, c.where, c.steps.map((s) => [s.title, s.state]), c.current, c.done, c.total, c.state, c.steer, !!c.private]));
}
