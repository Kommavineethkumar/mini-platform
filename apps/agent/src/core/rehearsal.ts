// A dry run (the Test Bench, `mini agent --dry-run`, a trigger's dry run) promises that nothing real changes. Mini keeps that
// promise by only simulating its own tools. An outside agent (Claude Code, Codex: a provider of kind `local_agent`) brings
// tools Mini never sees, and the host has no way to hold them back, so it is never started in a dry run. Telling it "this is a
// test" would only be asking.
//
// The check sits on the model call itself, so it holds for every way a dry run can reach a model: the first one, the fallback,
// the model a triage run escalates to, and a sub-agent's. `refuseOutsideAgent` says it before anything starts.
import { parseModelKey } from "./tools";
import type { AgentPlatform, ModelInfo } from "./types";

export const REHEARSAL_WORDS = {
  refused: (name: string) => `${name} works with its own tools, and Mini can't hold those back in a test, so it was not started. Choose another model to test with.`,
  unknown: "Mini could not check whether this model is an outside agent that works with its own tools, so the test was not started. Try again.",
} as const;

/** The outside agent a model choice would start, or undefined. No model means the host's default, as the host reads it. */
export function outsideAgent(models: readonly ModelInfo[], provider: string | undefined, model: string | undefined): ModelInfo | undefined {
  const outside = (m: ModelInfo | undefined) => (m?.providerKind === "local_agent" ? m : undefined);
  if (!model) return outside(models.find((m) => m.default && (!provider || m.provider === provider)) ?? models.find((m) => !provider || m.provider === provider));
  if (provider) return outside(models.find((m) => m.provider === provider && m.id === model)) ?? models.find((m) => m.provider === provider && m.providerKind === "local_agent");
  // A bare id that more than one provider has: if any of them is an outside agent, it may be the one that answers.
  return models.find((m) => m.id === model && m.providerKind === "local_agent");
}

/** The same for a stored choice (`provider::id`). */
export const outsideAgentOf = (models: readonly ModelInfo[], key: string | undefined): ModelInfo | undefined => {
  const { provider, model } = parseModelKey(key);
  return outsideAgent(models, provider, model);
};

const refusal = (message: string) => Object.assign(new Error(message), { code: "invalid_input", detail: { reason: "outside_agent" } });

/** Throws when the choice would start an outside agent, or when Mini cannot tell. A platform with no model list has none to start. */
export async function refuseOutsideAgent(p: Pick<AgentPlatform, "listModels">, provider: string | undefined, model: string | undefined): Promise<void> {
  if (!p.listModels) return;
  let models: ModelInfo[];
  try { models = await p.listModels(); } catch { throw refusal(REHEARSAL_WORDS.unknown); }
  const agent = outsideAgent(models, provider, model);
  if (agent) throw refusal(REHEARSAL_WORDS.refused(agent.name ?? agent.id));
}

const guarded = new WeakSet<AgentPlatform>();

/** The platform a dry run uses: the same one, whose model calls never start an outside agent. */
export function rehearsalPlatform(p: AgentPlatform): AgentPlatform {
  const read = p.listModels?.bind(p);
  if (!read || guarded.has(p)) return p;
  const platform = Object.create(p) as AgentPlatform;
  let list: Promise<ModelInfo[]> | undefined;
  // One read for the whole run; a failed one is asked again by the next call.
  const listModels = () => (list ??= read().catch((e: unknown) => { list = undefined; throw e; }));
  const complete: AgentPlatform["complete"] = async function* (req, signal) {
    await refuseOutsideAgent({ listModels }, req.provider, req.model);
    yield* p.complete(req, signal);
  };
  // Defined, not assigned: a wrapped platform may have only a getter for either.
  Object.defineProperty(platform, "listModels", { value: listModels, configurable: true, writable: true });
  Object.defineProperty(platform, "complete", { value: complete, configurable: true, writable: true });
  guarded.add(platform);
  return platform;
}
