// Settings › Models: which kinds of task a provider answers, and where they go when it, or a model of it, is taken away. The host does
// not touch the routing by itself, and a task sent to a model nobody offers fails, so those routes are given back to the default here.
import { api, type ModelProvider } from "../../api/client";
import { routeProvider } from "../common/fixPlanners";
import { ROUTING_TASKS, kindLabel } from "./modelsLogic";

type Routing = Readonly<Record<string, string>>;

/** The provider that answers a task with no model of its own, as the host picks it. */
export const defaultProvider = (providers: readonly ModelProvider[]): ModelProvider | undefined => providers.find((p) => !!p.default) ?? providers[0];

/** The tasks sent to a model that some provider in `before` offered and none in `after` does. A route to an assistant is not one. */
export const routesLost = (routing: Routing, before: readonly ModelProvider[], after: readonly ModelProvider[]): string[] =>
  Object.keys(routing).filter((key) => { const v = routing[key]; return !!v && !!routeProvider(v, before) && !routeProvider(v, after); });

export interface TaskMove { key: string; title: string; /** Who answers it afterwards; undefined when nobody is left, or when only the organisation knows. */ to?: string }

/** Every kind of task the provider `id` answers now, with who answers it once it is removed. In an organisation the default may be its own. */
export function movesOnRemoval(id: string, providers: readonly ModelProvider[], routing: Routing, inOrg = false): TaskMove[] {
  const after = providers.filter((p) => p.id !== id);
  return ROUTING_TASKS.flatMap((t) => {
    const v = routing[t.key] || routing.default || "";
    if (!v && inOrg) return [];
    if ((v ? routeProvider(v, providers) : defaultProvider(providers))?.id !== id) return [];
    const next = (v && routeProvider(v, after)) || (inOrg ? undefined : defaultProvider(after));
    return [{ key: t.key, title: t.title, ...(next ? { to: kindLabel(next.kind) } : {}) }];
  });
}

/** Gives the routes in `keys` back to the default, over the routing as the host has it now. */
export async function clearRoutes(keys: readonly string[]): Promise<void> {
  if (!keys.length) return;
  const now = { ...(await api.routing()) };
  for (const k of keys) delete now[k];
  await api.saveRouting(now);
}

/** Saves a provider's models, the first being its default. The rest of it stays: `default` is named, since left out it would be given up. */
export async function saveModels(p: ModelProvider, models: readonly string[]): Promise<void> {
  const { apiKeyItem: _kept, default: d, ...rest } = p;
  await api.addProvider({ ...rest, models: [...models], default: d === undefined ? false : d } as unknown as Parameters<typeof api.addProvider>[0]);
}

/** What Voice was told to use provider `id` for; empty when it picks by itself. `raw`: the Voice app's saved settings. */
export function voiceUse(id: string, raw: Readonly<Record<string, unknown>> | undefined): string | undefined {
  const hears = raw?.provider === id, speaks = raw?.speakProvider === id;
  return hears && speaks ? "understand what you say and to speak" : hears ? "understand what you say" : speaks ? "speak" : undefined;
}

/** A provider with no key in the vault can come back whole, so its removal has an Undo. */
export const canRestore = (p: ModelProvider): boolean => !p.apiKeyItem;

/** Puts a removed provider back under its own id, and the kinds of task that went to it, unless one was sent elsewhere since. */
export async function restoreProvider(p: ModelProvider, before: readonly ModelProvider[], routes: Routing): Promise<void> {
  // Named as the default when it was the one used, even if only by being first: it comes back last.
  await api.addProvider({ ...p, default: defaultProvider(before)?.id === p.id } as unknown as Parameters<typeof api.addProvider>[0]);
  if (!Object.keys(routes).length) return;
  await api.saveRouting({ ...routes, ...(await api.routing()) });
}
