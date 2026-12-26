// The run on the phone (Labs: labs.runcard; docs/design/mini-vision/mobile.html#live-run), the Mac's pure part. The store is
// state/runCardStore.ts; the wire and the phone's card are apps/remote/src/runcard.ts and ui/RunCards.tsx.
//
// A card is made from what the shell already has (the Agent's live run rows in the sidebar, the apps' names) and what the Agent
// says of one run through `agent.run.get.v1 {card: true}`: its title, its plan's step titles with the current one, its counts, and
// the action id of its newest tool step. Nothing from a page or a file goes on a card.
import type { InvokeResponse } from "@mini/types";
import { MAX_STEPS, TITLE_MAX, plain, type Outcome, type RunCard, type RunCardStep, type StepState } from "../../../../apps/remote/src/runcard";
import type { TailRun } from "./pointerTail";

/** What the Agent says of one run for its card (apps/agent/src/core/run-card.ts), read defensively. */
export interface AgentCard {
  title: string;
  steps: RunCardStep[];
  current: number;
  done: number;
  total: number;
  waiting: boolean;
  lastAction?: string;
  private?: true;
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const STEP_STATES: readonly StepState[] = ["done", "now", "next", "blocked"];
const count = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 100_000 ? (v as number) : 0);
const ACTION = /^[A-Za-z0-9._-]{1,120}$/;

/** The `card` of an `agent.run.get.v1` answer, or null. */
export function parseAgentCard(output: unknown): AgentCard | null {
  const c = isObj(output) ? output.card : undefined;
  if (!isObj(c)) return null;
  const hidden = c.private === true;
  const steps = (Array.isArray(c.steps) ? c.steps : []).slice(0, MAX_STEPS).flatMap((s): RunCardStep[] =>
    isObj(s) && STEP_STATES.includes(s.state as StepState) ? [{ title: hidden ? "" : plain(s.title, TITLE_MAX), state: s.state as StepState }] : []);
  const current = Number.isInteger(c.current) && (c.current as number) >= 0 && (c.current as number) < steps.length ? (c.current as number) : -1;
  const total = count(c.total);
  return {
    title: hidden ? "" : plain(c.title, TITLE_MAX),
    steps, current,
    done: Math.min(count(c.done), total), total,
    waiting: c.waiting === true,
    ...(typeof c.lastAction === "string" && ACTION.test(c.lastAction) ? { lastAction: c.lastAction } : {}),
    ...(hidden ? { private: true as const } : {}),
  };
}

export interface AppNames { id: string; name: string; actions: readonly string[] }

/**
 * The pane or app a run works in: the app whose action the run used last, called "<App> pane" when that app is open in a pane
 * on the desk. "" when the run has used no tool yet, or the action is not one of an installed app's.
 */
export function whereOf(lastAction: string | undefined, apps: readonly AppNames[], openApps: ReadonlySet<string>): string {
  if (!lastAction) return "";
  const app = apps.find((a) => a.actions.includes(lastAction));
  if (!app) return "";
  const name = plain(app.name, 32);
  return openApps.has(app.id) ? `${name} pane` : name;
}

export interface CardOpts {
  /** No words on the card: Mini is locked and hides what it shows while locked. */
  hide: boolean;
  /** Stop was taken from the phone; the run ends at its next step. */
  stopping: boolean;
}

/** One run's card. Before the Agent has answered, the card carries the run row's title and no steps. */
export function cardOf(run: TailRun, info: AgentCard | null, where: string, o: CardOpts): RunCard {
  const hidden = o.hide || run.entry.private === true || !!info?.private;
  const title = hidden ? "" : plain(info?.title || run.title, TITLE_MAX);
  const steps = (info?.steps ?? []).map((s) => (hidden ? { ...s, title: "" } : s));
  return {
    id: run.runId,
    title,
    where: hidden ? "" : where,
    steps,
    current: info?.current ?? -1,
    done: info?.done ?? 0,
    total: info?.total ?? 0,
    state: o.stopping ? "stopping" : info?.waiting || run.waiting ? "waiting" : "running",
    steer: !o.stopping,
    ...(hidden ? { private: true as const } : {}),
  };
}

/** What the phone is told of a steer, from the Agent's answer. A steer that needs an approval approves nothing here. */
export function steerOutcome(res: InvokeResponse): { state: Outcome; say: string } {
  if (res.status === "pending") return { state: "approval", say: "That steer needs your approval first. Decide on your computer; nothing was approved here." };
  if (res.status === "denied") return { state: "denied", say: plain(res.error?.message, 160) || "That was not allowed on your computer." };
  if (isObj(res.output) && res.output.steered === false) return { state: "ended", say: "That run has already ended, so nothing was sent." };
  return { state: "steered", say: "Sent to the run. It takes it at its next step." };
}
