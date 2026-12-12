// Running a project playbook (Prompt 42): turn a prepared playbook run (core/playbooks.ts `preparePlaybookRun`) into a
// real agent-loop run, and enforce its review points in the loop rather than only in the prompt.
//
// The run starts in a fresh chat (so it inherits no chat rules or grants) with:
//  - the filled method as the person's message (inputs quoted as untrusted data),
//  - the published plan, already approved, as the plan the loop executes,
//  - the runner's own mode and rules, and only the pinned actions (`allowedActions`),
//  - `Run.playbook` set to the pinned revision, so the result shows which version made it,
//  - a `beforeToolCall` hook (see `playbookHooks`) that the gate applies to every call, including sub-agents' calls.
//
// Holds, enforced by the gate (core/gate.ts `prepareToolCall`): a hook may only tighten a call, so:
//  1. an app action that is not pinned and not read-only is denied;
//  2. a call whose side effect a review point holds (by default anything external or destructive) must be approved
//     by the person (`ask`), whatever the runner's mode, for the whole run;
//  3. once a review point's step is done, every later call with a side effect must be approved: the run cannot go on
//     past a review point without the person seeing what it wants to do next.
import type { AgentHooks, AgentPlatform, ActionInfo, RiskClass, RunOptions, SideEffect } from "./types";
import type { TurnInput, TurnResult } from "./loop";
import type { PlaybookReviewPoint, PreparedPlaybookRun } from "./playbooks";

/** The loop's own tools (plan updates, asking the person, todos) are named `agent.*`: they are not app actions. */
const isAgentTool = (action: string) => action.startsWith("agent.");

/** The side effect a call has: the app action's declared one, or for the loop's own tools, what its risk implies. */
function sideEffectOf(action: string, risk: RiskClass, byId: ReadonlyMap<string, ActionInfo>): SideEffect {
  const declared = byId.get(action)?.sideEffect;
  if (declared) return declared;
  if (risk === "read") return "none";
  if (risk === "write_local") return "local";
  if (risk === "destructive" || risk === "credential") return "destructive";
  return "external";
}

/** The review points whose step the plan has marked done. */
export function reachedReviewPoints(prepared: Pick<PreparedPlaybookRun, "reviewPoints">, plan: { steps: { id: string; status: string }[] } | undefined): PlaybookReviewPoint[] {
  const done = new Set((plan?.steps ?? []).filter((s) => s.status === "done").map((s) => s.id));
  return prepared.reviewPoints.filter((r) => done.has(r.afterStep));
}

/**
 * The hooks a playbook run adds. `catalog` is the runner's tool catalog (side effects of app actions); `existing` are
 * the caller's own hooks, which run first: a deny from them stands, and an `ask` from either side stands.
 */
export function playbookHooks(prepared: PreparedPlaybookRun, catalog: readonly ActionInfo[], existing?: AgentHooks): AgentHooks {
  const byId = new Map(catalog.map((a) => [a.id, a]));
  const pinned = new Set(prepared.allowedActions);
  const held = new Set(prepared.reviewPoints.flatMap((r) => r.holds));
  return {
    ...existing,
    beforeToolCall: async (ctx) => {
      const first = await existing?.beforeToolCall?.(ctx);
      if (first?.decision === "deny") return first;
      const effect = sideEffectOf(ctx.action, ctx.risk, byId);
      if (!isAgentTool(ctx.action) && (prepared.playbook.portalPublisherId !== undefined || effect !== "none") && !pinned.has(ctx.action)) {
        return { decision: "deny", hookId: "playbook", reason: `${ctx.action} is not part of the playbook "${prepared.playbook.title}" (revision ${prepared.playbook.revision}). Do not try another way; finish with what the playbook allows and say what is missing.` };
      }
      if (effect === "none") return first ?? undefined;
      const holdingPoint = prepared.reviewPoints.find((r) => r.holds.includes(effect));
      if (held.has(effect)) {
        return { ...first, decision: "ask", hookId: "playbook", reason: `Review point "${holdingPoint?.name ?? "review"}": a ${effect} action needs the person's approval in this playbook.` };
      }
      const reached = reachedReviewPoints(prepared, ctx.run.plan);
      if (reached.length) {
        return { ...first, decision: "ask", hookId: "playbook", reason: `Review point "${reached[reached.length - 1]!.name}" reached: the person approves each further action.` };
      }
      return first ?? undefined;
    },
  };
}

export interface PlaybookRunOptions {
  /** The runner's tool catalog, the same one `preparePlaybookRun` checked the pins against. */
  catalog: readonly ActionInfo[];
  /** The runner's own run settings (provider, model, steps...). Mode, allowed actions, rules, plan, hooks and
   *  playbook are set from the prepared run and cannot be overridden here. */
  base: Omit<RunOptions, "mode" | "allowedActions" | "activePlan" | "playbook">;
  signal?: AbortSignal;
  onRun?: TurnInput["onRun"];
  onSaved?: TurnInput["onSaved"];
}

/** The turn input a prepared playbook run starts with (exported for tests and for the UI's controller). */
export function playbookTurnInput(prepared: PreparedPlaybookRun, o: PlaybookRunOptions): TurnInput {
  // A fresh chat: never a plan or mode other than the prepared run's.
  const options = playbookRunOptions(prepared, { ...o.base, mode: undefined, activePlan: undefined }, o.catalog);
  return { text: prepared.prompt, options, signal: o.signal, onRun: o.onRun, onSaved: o.onSaved };
}

/**
 * The options every run in a playbook chat starts with, its first and any follow-up: the runner's own settings with the
 * playbook's mode (never looser than the runner's current one), only its pinned actions, the review-point holds, and its
 * revision. The chat's own plan wins once it has one (a follow-up keeps the executing plan's progress).
 */
export function playbookRunOptions(
  prepared: PreparedPlaybookRun,
  base: Omit<RunOptions, "mode" | "allowedActions" | "activePlan" | "playbook"> & Partial<Pick<RunOptions, "mode" | "activePlan">>,
  catalog: readonly ActionInfo[],
): RunOptions {
  return {
    ...base,
    ...(prepared.playbook.portalPublisherId ? { memory: false, research: false } : {}),
    mode: base.mode ? stricter(base.mode, prepared.mode) : prepared.mode,
    allowedActions: [...prepared.allowedActions],
    // The runner's own rules (and in a follow-up, the chat's); never the author's.
    permissionRules: base.permissionRules ?? [],
    activePlan: base.activePlan ?? { ...prepared.plan, steps: prepared.plan.steps.map((s) => ({ ...s })) },
    interactionMode: "act",
    playbook: { ...prepared.playbook },
    hooks: playbookHooks(prepared, catalog, base.hooks),
  };
}

const MODE_RANK: Record<RunOptions["mode"], number> = { read: 0, ask: 1, full: 2 };
const stricter = (a: RunOptions["mode"], b: RunOptions["mode"]): RunOptions["mode"] => (MODE_RANK[a] <= MODE_RANK[b] ? a : b);

/** Start a real loop run from a prepared playbook run, in a new chat. */
export async function startPlaybookRun(p: AgentPlatform, prepared: PreparedPlaybookRun, o: PlaybookRunOptions): Promise<TurnResult> {
  const { runTurn } = await import("./engine-entry");
  return runTurn(p, playbookTurnInput(prepared, o));
}
