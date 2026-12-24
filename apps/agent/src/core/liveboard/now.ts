// Live board: how the run stands right now, for a chat's own board (`doc.now`). Canvas shows it on the agent's face, puts an open
// question on the board, and marks the notes that the run has taken. Read from the run alone, so a drawing and `agent.run.get.v1`
// say the same.
import { numbersMasked } from "../stain-number";
import type { Conversation, HeldOnPerson, Run, Step } from "../types";
import { MAX_GATES } from "./gates";
import { askedBelow, helpersOf, MARK, type AskedBy, type NowHelper } from "./tune";

type Asking = Pick<RunNow, "ask" | "review" | "by">;
export interface RunNow {
  /** `waiting`: for something the board does not show, such as a budget to agree to or a card in the chat. */
  state: "working" | "paused" | "asking" | "approval" | "waiting" | "done" | "stopped";
  /** The open question. The answer goes through Mini, which checks it against the request; a label here decides nothing. */
  ask?: { request: string; prompt: string; choices: { id: string; label: string }[]; /** It takes a typed answer. */ words?: true; /** Questions in parts, or a sign-in: answered in the chat. */ elsewhere?: true };
  /** Something only the person may allow. The board links to Mini's own card and never decides it. */
  review?: { request: string; title: string };
  /** Who asks, when it is one of the run's helpers and not the run itself. */
  by?: AskedBy;
  /** What else waits on the person at the same time, so that each can be answered in any order. */
  also?: Asking[];
  /** This model cannot look at pictures, so none can be given to a card. */
  noPictures?: true;
  /** Ids of the messages whose picture it did not get to see. */
  unseen?: string[];
  /** Ids of the newest messages from outside the chat that the run has taken. */
  taken?: string[];
  /** Percent of its memory in use, and the mark at which it compacts. Absent when the model's window is not known. */
  memory?: { full: number; mark: number; /** Mini's own mark: the person set none. */ usual?: true };
  /** What the last compaction kept, one line each. `of` names that compaction in a change to them. */
  kept?: { of: string; lines: string[] };
  /** How many helpers work at once. Absent: this run can have none. */
  atOnce?: number;
  helpers?: NowHelper[];
  /** The stop points, by the cable they stand on. Absent: this run cannot hold at one. */
  gates?: { from: string; to: string; title: string; state: "shut" | "asking" | "open" }[];
  /** What it has cost, in USD, and at which amount it asks. `about`: from an estimated price. */
  spend?: { usd: number; at?: number; about?: true };
  /** Ids of the newest asks from the board (`agent.run.tune.v1`) it has acted on, and of those that came too late or could not be done. */
  heard?: string[];
  late?: string[];
  failed?: string[];
}
export const NOW_MAX = { prompt: 600, choices: 8, label: 100, title: 200, taken: 20, also: 6 } as const;
/** One line, with a card number masked as the chat's own card masks it (AskCard.tsx). */
const cut = (s: string, max: number): string => { const t = numbersMasked(s.replace(/\s+/g, " ").trim()); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };

const over: Partial<Record<Run["status"], RunNow["state"]>> = { done: "done", stopped: "stopped", error: "stopped", interrupted: "stopped" };

function question(s: { ask: NonNullable<Step["ask"]>; request: string }): NonNullable<RunNow["ask"]> {
  const { ask, request } = s, elsewhere = !!ask.questions?.length || !!ask.waitFor;
  const choices = elsewhere ? [] : (ask.choices ?? []).slice(0, NOW_MAX.choices).map((c) => ({ id: c.id, label: cut(c.label, NOW_MAX.label) }));
  return { request, prompt: cut(ask.prompt, NOW_MAX.prompt), choices, ...(ask.allowText && !elsewhere ? { words: true as const } : {}), ...(elsewhere ? { elsewhere: true as const } : {}) };
}

function tuned(run: Run): Pick<RunNow, "memory" | "kept" | "atOnce" | "helpers" | "gates" | "spend" | "heard" | "late" | "failed" | "noPictures" | "unseen"> {
  const t = run.tune, helpers = helpersOf(run), heard = t?.heard.filter((id) => !t.doing?.includes(id));
  return {
    ...(t?.full !== undefined ? { memory: { full: t.full, mark: t.mark ?? MARK.usual, ...(t.mark === undefined ? { usual: true as const } : {}) } } : {}),
    ...(t?.noPictures ? { noPictures: true as const } : {}), ...(t?.unseen?.length ? { unseen: t.unseen } : {}),
    ...(t?.kept ? { kept: t.kept } : {}), ...(t?.atOnce !== undefined ? { atOnce: t.atOnce } : {}), ...(helpers.length ? { helpers } : {}),
    ...(t?.gates ? { gates: t.gates.slice(-MAX_GATES).map(({ from, to, title, open, asking }) => ({ from, to, title: cut(title, NOW_MAX.title), state: open ? "open" as const : asking ? "asking" as const : "shut" as const })) } : {}),
    ...(t?.spend ? { spend: { ...t.spend, ...(t.spendNext !== undefined ? { at: t.spendNext } : {}) } } : {}),
    ...(heard?.length ? { heard: heard.slice(-NOW_MAX.taken) } : {}), ...(t?.failed?.length ? { failed: t.failed.slice(-NOW_MAX.taken) } : {}), ...(t?.late?.length ? { late: t.late.slice(-NOW_MAX.taken) } : {}),
  };
}

export const nowOf = (run: Run): RunNow => ({ ...standing(run), ...tuned(run) });
/** A run that has ended, as its board shows it: the stop points and the limit are the chat's by now, for its next task. */
export function nowAfter(run: Run, chat: Conversation["tune"]): RunNow {
  const { gates, spend, ...rest } = nowOf(run);
  return { ...rest, ...(gates ? { gates: (chat?.gates ?? []).map((g) => ({ ...g, title: cut(g.title, NOW_MAX.title), state: "shut" as const })) } : {}), ...(spend ? { spend: { usd: spend.usd, ...(spend.about ? { about: true as const } : {}), ...(chat?.spendAt !== undefined ? { at: chat.spendAt } : {}) } } : {}) };
}
/** What a run itself holds on the person: a question before an approval. */
function heldHere(run: Pick<Run, "steps">): HeldOnPerson | undefined {
  const waiting = run.steps.filter((s) => s.status === "waiting" && s.request), s = waiting.find((x) => x.ask) ?? waiting[0];
  return s?.request ? { request: s.request, title: s.title, ...(s.ask ? { ask: s.ask } : {}) } : undefined;
}
/** What a sub-agent's run holds on the person, itself or through one of its own, for the run that started it. */
export const heldOn = (run: Run): HeldOnPerson | undefined => (over[run.status] ? undefined : heldHere(run) ?? askedBelow(run)[0]?.held);
const asking = (held: HeldOnPerson, by?: AskedBy): Asking => ({ ...(held.ask ? { ask: question({ ask: held.ask, request: held.request }) } : { review: { request: held.request, title: cut(held.title, NOW_MAX.title) } }), ...(by ? { by } : {}) });
function standing(run: Run): RunNow {
  const ids = run.segments.flatMap((s) => (s.type === "steer" && s.id ? [s.id] : [])).slice(-NOW_MAX.taken), taken = ids.length ? { taken: ids } : {};
  const ended = over[run.status];
  if (ended) return { state: ended, ...taken };
  if (run.paused) return { state: "paused", ...taken };
  const own = heldHere(run), [first, ...also] = [...(own ? [asking(own)] : []), ...askedBelow(run).map((x) => asking(x.held, x.by))];
  if (first) return { state: first.ask ? "asking" : "approval", ...first, ...(also.length ? { also: also.slice(0, NOW_MAX.also) } : {}), ...taken };
  if (run.status === "waiting" && !run.steps.some((s) => s.status === "waiting")) return { state: "waiting", ...taken };
  return { state: "working", ...taken };
}
