// A setup: the choices for one kind of work (the model or outside agent, how hard it thinks, what it does and asks, its limits
// and the apps it may change things in), saved under a name and picked in one press. It holds nothing new. Each field is a
// choice the composer, the settings or a bot already has, and a setup only fills them in.
//
// What it may do to a run is narrow (`withSetup`, `scopeAllowed` in loop.ts): the step and cost limits it names replace the
// settings' for that chat, and its apps are an allowlist on top of whatever else holds. It never adds a permission. A bot keeps
// its own settings, so a setup is never applied to a bot's chat. Pure; the UI is controllerSetups.ts and Setups.tsx.
import { BOT_LIMITS, isBotScope } from "./bot-limits";
import { readSetupWork } from "./harness/spec";
import type { SetupWork } from "./harness/types";
import { stricterMode } from "./guard";
import type { Conversation, InteractionMode, Mode, RunOptions } from "./types";

export type SetupEffort = "low" | "medium" | "high" | "max";

export interface Setup {
  id: string;
  name: string;
  /** `provider::id`, as the picker keeps it; an outside agent (Claude Code, Codex) is a model here too. Absent: the chat's. */
  model?: string;
  effort?: SetupEffort;
  interactionMode?: InteractionMode;
  mode?: Mode;
  research?: boolean;
  /** Most steps in one run. Absent: the setting. */
  maxSteps?: number;
  /** The most one run may cost, in US dollars. Absent: the setting. */
  costBudgetUsd?: number;
  /** Apps and actions it may change things with (`notes.*`). Reading stays open. Absent: any. */
  apps?: string[];
  /** How to work on this kind of task, with what to fill in and watch (core/harness/). Absent: a setup only of choices. */
  work?: SetupWork;
}

export const SETUPS_KEY = "ui:setups";
export const SETUP_LIMITS = { count: 24, name: 40, steps: 200, cost: 1_000 } as const;

const EFFORTS: readonly SetupEffort[] = ["low", "medium", "high", "max"];
const INTERACTIONS: readonly InteractionMode[] = ["act", "plan", "review"];
const MODES: readonly Mode[] = ["ask", "full", "read"];
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined => list.find((x) => x === v);

/** A name on one line, or "" when nothing is left of it. */
export const setupName = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, SETUP_LIMITS.name).trim() : "");

/** A stored setup, read without trusting its shape: a field that is not one it could have been saved with is dropped. */
export function readSetup(v: unknown): Setup | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const r = v as Record<string, unknown>;
  const name = setupName(r.name);
  if (typeof r.id !== "string" || !r.id || r.id.length > 80 || !name) return undefined;
  const effort = oneOf(EFFORTS, r.effort), interactionMode = oneOf(INTERACTIONS, r.interactionMode), mode = oneOf(MODES, r.mode);
  const apps = Array.isArray(r.apps) ? [...new Set(r.apps.filter(isBotScope))].slice(0, BOT_LIMITS.scopes) : undefined;
  // An allowlist that lost every entry must not read as "any app": the setup is dropped instead.
  if (Array.isArray(r.apps) && r.apps.length && !apps?.length) return undefined;
  const work = readSetupWork(r.work);
  return {
    id: r.id, name,
    ...(typeof r.model === "string" && r.model && r.model.length <= BOT_LIMITS.model ? { model: r.model } : {}),
    ...(effort ? { effort } : {}), ...(interactionMode ? { interactionMode } : {}), ...(mode ? { mode } : {}),
    ...(typeof r.research === "boolean" ? { research: r.research } : {}),
    ...(typeof r.maxSteps === "number" && Number.isInteger(r.maxSteps) && r.maxSteps >= 1 && r.maxSteps <= SETUP_LIMITS.steps ? { maxSteps: r.maxSteps } : {}),
    ...(typeof r.costBudgetUsd === "number" && r.costBudgetUsd > 0 && r.costBudgetUsd <= SETUP_LIMITS.cost ? { costBudgetUsd: r.costBudgetUsd } : {}),
    ...(apps?.length ? { apps } : {}), ...(work ? { work } : {}),
  };
}

export function readSetups(v: unknown): Setup[] {
  const out = new Map<string, Setup>();
  for (const raw of Array.isArray(v) ? v : []) {
    const s = readSetup(raw);
    if (s && !out.has(s.id) && out.size < SETUP_LIMITS.count) out.set(s.id, s);
  }
  return [...out.values()];
}

/** What was typed in a limit's box: empty is "the setting"; anything else has to be a number in range. */
export function readLimit(kind: "steps" | "cost", text: string): { ok: true; value?: number } | { ok: false; message: string } {
  const t = text.trim().replace(/^\$/, "");
  if (!t) return { ok: true };
  const n = Number(t);
  if (kind === "steps") return Number.isInteger(n) && n >= 1 && n <= SETUP_LIMITS.steps ? { ok: true, value: n } : { ok: false, message: `Most steps is a whole number from 1 to ${SETUP_LIMITS.steps}.` };
  return Number.isFinite(n) && n > 0 && n <= SETUP_LIMITS.cost ? { ok: true, value: n } : { ok: false, message: `The most to spend is an amount up to $${SETUP_LIMITS.cost}, like 2.50.` };
}

/** The setup a chat runs with: its own; a chat that does not exist yet starts with the one its first message was sent with. */
export function setupOf(conv: Pick<Conversation, "bot" | "setup"> | undefined, opts: Pick<RunOptions, "setup" | "parent">): Setup | undefined {
  if (conv?.bot || opts.parent) return undefined;
  return conv ? conv.setup : opts.setup;
}

/**
 * The setup whose way of working holds in a run (core/harness/). As `setupOf`, and also in the chat of a task that a bot was given:
 * there the owner's setup says how to work and nothing else, so the bot keeps its own mode, limits and apps.
 */
export function workingSetupOf(conv: Pick<Conversation, "bot" | "workOf" | "setup"> | undefined, opts: Pick<RunOptions, "setup" | "parent">): Setup | undefined {
  const s = conv?.bot && conv.workOf && !opts.parent ? conv.setup : setupOf(conv, opts);
  return s?.work ? s : undefined;
}

/**
 * A run's options with the setup's limits in them. Its apps are applied where the chat's allowlist is (`scopeAllowed`).
 * A run whose mode the person did not pick for this chat (a schedule, Remote) never asks less than the setup does, and a bot that answers in the chat keeps its own step limit when that is lower.
 */
export function withSetup<T extends RunOptions>(opts: T, setup: Setup | undefined): T {
  if (!setup) return opts;
  const mode = setup.mode && !opts.modePicked ? stricterMode(opts.mode, setup.mode) : opts.mode;
  if (setup.maxSteps === undefined && setup.costBudgetUsd === undefined && mode === opts.mode) return opts;
  return { ...opts, mode, ...(setup.maxSteps !== undefined ? { goOn: undefined, maxSteps: Math.min(setup.maxSteps, opts.roleSpec?.maxSteps || setup.maxSteps) } : {}), ...(setup.costBudgetUsd !== undefined ? { costBudgetUsd: setup.costBudgetUsd } : {}) };
}
