// How the person's setups and the work by them stand, all together: what the Agent answers its own Tasks page and Canvas
// (`agent.setups.overview.v1`; docs/design/agent-harnesses.md, "All of them together"). Words ready to show, never what was said in a
// chat. Read strictly on the other side, because the two apps are updated apart. Pure: no SDK, no DOM.
import { isRecord, line, type Tone } from "./agentSetup";

export const AGENT_OVERVIEW = "agent.setups.overview.v1";

/** `asks`: it waits on the person. `idle`: a chat with no task in it yet. */
export type WorkStands = "asks" | "working" | "paused" | "done" | "stopped" | "idle";
const STANDS: readonly WorkStands[] = ["asks", "working", "paused", "done", "stopped", "idle"];

/** An open question. The answer goes through Mini, which checks it against the request; a label here decides nothing. */
export interface WorkAsk { request: string; prompt: string; choices: { id: string; label: string }[]; /** It takes a typed answer. */ words?: true; /** Only the chat can show it: in parts, or a sign-in. */ elsewhere?: true; /** A helper asks. */ by?: string }
export interface WorkTarget { text: string; word: string; tone: Tone; /** How far from the first reading to the goal, 0 to 1. */ way?: number; line?: string; /** The newest reading with its unit, and the first when there is a later one. */ reads?: string; from?: string }
export interface WorkSign { label: string; value: string; tone: Tone }
/** A part of the way of its work (a setup's stations), and how that part stands. */
export type PartStands = "next" | "now" | "asks" | "held" | "done";
export interface WorkStage { label: string; state: PartStands }
const PARTS: readonly PartStands[] = ["next", "now", "asks", "held", "done"];
/** Something it chose, with what it could have chosen: the person can turn it round. */
export interface WorkWay { id: string; about?: string; text: string; others: string[] }
export interface WorkRow {
  chat: string; title: string; at: number;
  /** Its last or running task. */
  run?: string;
  setup?: { id: string; name: string };
  stands: WorkStands;
  /** The step it is on. */
  doing?: string;
  /** What to look at first, in a few words. */
  line?: string;
  ask?: WorkAsk;
  /** Something only the person may allow, by its title: Mini's own card decides it. */
  review?: { request: string; title: string };
  /** How much more waits on the person. */
  also?: number;
  fill: { id: string; label: string; text: string }[];
  targets: WorkTarget[];
  signs: WorkSign[];
  /** The parts of its way in order. Empty: it works without a setup. */
  track: WorkStage[];
  ways: WorkWay[];
  guesses: string[];
  found: string[];
  /** Minutes the person gives; null: as long as it takes. */
  minutes?: number | null;
  time?: string;
  result?: { text: string; met: number; of: number; left: string[] };
  /** The task used something private: what it found stays in the Agent. */
  hidden?: true;
}
export interface SetupRow {
  id: string; name: string;
  /** Mini's own, the person's, or the app that brought it. */
  from: "mini" | "you" | { app: string };
  /** What it is for, in a sentence. */
  about: string;
  used: number;
  /** What it asks to be filled in, and what it watches, by name. */
  fill: string[]; watches: string[];
  /** The parts of the way it works. */
  stages: string[];
  learned: string[];
  /** Changes it proposes that wait for a yes. */
  proposes: number;
}
export interface AgentOverview { setups: SetupRow[]; work: WorkRow[]; /** Of the chats asked for, the ones that are gone. */ gone: string[] }

export const OVERVIEW_LIMITS = { work: 40, asked: 100, setups: 32, list: 12, text: 300, prompt: 600, choices: 8 } as const;
const L = OVERVIEW_LIMITS, TONES: readonly Tone[] = ["ok", "warn", "bad", "none"];
const list = <T>(v: unknown, read: (x: unknown) => T | undefined, max: number = L.list): T[] => (Array.isArray(v) ? v.slice(0, max * 2).flatMap((x) => { const r = read(x); return r === undefined ? [] : [r]; }).slice(0, max) : []);
const text = (v: unknown, max: number = L.text): string | undefined => line(v, max) || undefined;
const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const tone = (v: unknown): Tone => TONES.find((t) => t === v) ?? "none";
const opt = <K extends string, T>(k: K, v: T | undefined): { [P in K]?: T } => (v === undefined ? {} : { [k]: v }) as { [P in K]?: T };

function readAsk(v: unknown): WorkAsk | undefined {
  if (!isRecord(v)) return undefined;
  const request = text(v.request, 200), prompt = text(v.prompt, L.prompt);
  if (!request || !prompt) return undefined;
  const choices = list(v.choices, (c) => { const id = isRecord(c) ? text(c.id, 200) : undefined, label = isRecord(c) ? text(c.label, 100) : undefined; return id && label ? { id, label } : undefined; }, L.choices);
  return { request, prompt, choices, ...(v.words === true ? { words: true as const } : {}), ...(v.elsewhere === true ? { elsewhere: true as const } : {}), ...opt("by", text(v.by, 80)) };
}
export function readWorkRow(v: unknown): WorkRow | undefined {
  if (!isRecord(v)) return undefined;
  const chat = text(v.chat, 200), title = text(v.title, 200), stands = STANDS.find((s) => s === v.stands);
  if (!chat || !title || !stands) return undefined;
  const setup = isRecord(v.setup) ? { id: text(v.setup.id, 200), name: text(v.setup.name, 80) } : undefined;
  const review = isRecord(v.review) ? { request: text(v.review.request, 200), title: text(v.review.title, 200) } : undefined, r = isRecord(v.result) ? v.result : undefined, said = text(r?.text);
  return {
    chat, title, stands, at: count(v.at), ...opt("run", text(v.run, 200)), ...(setup?.id && setup.name ? { setup: { id: setup.id, name: setup.name } } : {}),
    ...opt("doing", text(v.doing, 200)), ...opt("line", text(v.line)), ...opt("ask", readAsk(v.ask)), ...(review?.request && review.title ? { review: { request: review.request, title: review.title } } : {}), ...(count(v.also) ? { also: count(v.also) } : {}),
    fill: list(v.fill, (x) => { const id = isRecord(x) ? text(x.id, 80) : undefined, label = isRecord(x) ? text(x.label, 80) : undefined; return id && label ? { id, label, text: line((x as Record<string, unknown>).text, L.text) } : undefined; }),
    targets: list(v.targets, (x) => {
      const t = isRecord(x) ? text(x.text) : undefined, word = isRecord(x) ? text(x.word, 40) : undefined, way = isRecord(x) ? x.way : undefined;
      return t && word ? { text: t, word, tone: tone((x as Record<string, unknown>).tone), ...(typeof way === "number" && way >= 0 && way <= 1 ? { way } : {}), ...opt("line", text((x as Record<string, unknown>).line)), ...opt("reads", text((x as Record<string, unknown>).reads, 40)), ...opt("from", text((x as Record<string, unknown>).from, 40)) } : undefined;
    }),
    signs: list(v.signs, (x) => { const label = isRecord(x) ? text(x.label, 80) : undefined, value = isRecord(x) ? text(x.value, 80) : undefined; return label && value ? { label, value, tone: tone((x as Record<string, unknown>).tone) } : undefined; }),
    track: list(v.track, (x) => { const label = isRecord(x) ? text(x.label, 80) : undefined, state = isRecord(x) ? PARTS.find((p) => p === x.state) : undefined; return label && state ? { label, state } : undefined; }),
    ways: list(v.ways, (x) => { const id = isRecord(x) ? text(x.id, 80) : undefined, t = isRecord(x) ? text(x.text) : undefined; return id && t ? { id, text: t, ...opt("about", text((x as Record<string, unknown>).about)), others: list((x as Record<string, unknown>).others, (o) => text(o), 6) } : undefined; }),
    guesses: list(v.guesses, (x) => text(x)), found: list(v.found, (x) => text(x)),
    ...(v.minutes === null ? { minutes: null } : typeof v.minutes === "number" && v.minutes >= 0 ? { minutes: v.minutes } : {}), ...opt("time", text(v.time, 80)),
    ...(said ? { result: { text: said, met: count(r?.met), of: count(r?.of), left: list(r?.left, (x) => text(x)) } } : {}), ...(v.hidden === true ? { hidden: true as const } : {}),
  };
}
export function readSetupRow(v: unknown): SetupRow | undefined {
  if (!isRecord(v)) return undefined;
  const id = text(v.id, 200), name = text(v.name, 80), app = isRecord(v.from) ? text(v.from.app, 80) : undefined;
  if (!id || !name) return undefined;
  return { id, name, from: app ? { app } : v.from === "mini" ? "mini" : "you", about: line(v.about, L.text), used: count(v.used), fill: list(v.fill, (x) => text(x, 80)), watches: list(v.watches, (x) => text(x, 80)), stages: list(v.stages, (x) => text(x, 80)), learned: list(v.learned, (x) => text(x)), proposes: count(v.proposes) };
}
/** The answer as it came, or null when it is none. */
export function readOverview(v: unknown): AgentOverview | null {
  if (!isRecord(v) || !Array.isArray(v.work) || !Array.isArray(v.setups)) return null;
  return { setups: list(v.setups, readSetupRow, L.setups), work: list(v.work, readWorkRow, L.work + L.asked), gone: list(v.gone, (x) => text(x, 200), L.asked) };
}

export const standWords = (w: Pick<WorkRow, "stands">): string => ({ asks: "Needs you", working: "Working", paused: "Paused", done: "Done", stopped: "Stopped", idle: "Not started" })[w.stands];
/** It can be paused, stopped or told something. */
export const isGoing = (w: Pick<WorkRow, "stands">): boolean => w.stands === "asks" || w.stands === "working" || w.stands === "paused";
