// Pre-mended, second step: the staged fix (design hub settings.html#premended; LABS-BUILT.md "Pre-mended"). Given an error
// (where it came from, its code and its words) and what the page can see, a planner may return a fix Mini has already
// staged: one sentence, a diff of exactly what it will change (before → after), apply() and undo(). The planner decides
// whether a fix exists; ErrorState (ui.tsx) only draws it.
//
// A planner stages a fix only when it is local, reversible and safe, and only when it can see enough to be sure. Never staged:
// anything that sends, deletes something of the person's, signs in, spends, or changes the Agent's permissions or Trust.
// An organisation's rule or a missing sign-in wins over any fix: errors with those codes get no plan (`planFix`).
//
// The planners, each for a failure the shell really meets:
//  - models.routing: a route names a model no connected provider offers, or a provider that is gone (the host keeps routes
//    when a provider is removed, and a call routed there then fails with "no model provider named …"). Fix: send those
//    tasks back to "Provider default". Undo puts the routes back if nobody has set them since.
//  - mcp.server: an MCP server that is on but cannot start because its command is not installed or a vault item it names is
//    gone. Fix: turn that one server off (the host keeps its settings and the person's OK; turning it on needs no new OK).
//  - app.setting: an app's saved choice that is no longer one of its options (an update changed them), which blocks Save
//    for every setting. Fix: put that one choice back to the app's default in the form; nothing is saved until Save.
//  - models.key: a task routed to a provider with no API key (the host answers "provider `x` has no API key"), or whose key
//    the provider refused (the host's `upstream_error` with `detail.status` 401 or 403 and `detail.provider`). Fix: route
//    those tasks to another provider that is set up, when there is one. Undo routes them back. No key is asked for or shown.
//
// Fourth step: a fix that changes several things (two or more routes) lists them as `parts`, each with a tick on the card, and
// apply and undo take the ticked keys. Its `trial` tries the ticked changes on a copy: the routing as the host has it now,
// cloned in memory, with only those changes made, then the same check that found the failure, change by change. Nothing
// real changes until Fix it. Every fix says how long Undo stays (`undoFor`, the design's ladder: 10 minutes for a setting).
//
// Four of the design's states get no staged fix, only truthful words (`failureNote`, drawn by ErrorState):
//  - Rate limited (STA-18): a portal 429 (errors.ts `portalSlowDown` words, with the portal's Retry-After). Nothing to change:
//    ErrorState counts the wait down and tries the read once it is over, so "Mini will try again in 12 seconds" is true.
//  - Host unreachable or offline: nothing to change. ErrorState itself tries again (`reconnectDelay`, and at once when the
//    browser comes back online), so "Mini will try again when it reconnects" is true wherever it is said; a failed page load
//    on its own is not retried by the shell otherwise (only pages that follow the live ticks reload after a reconnect).
//  - Storage full: the host has no code for it; its disk errors arrive as `internal` with the system's words ("No space left
//    on device (os error 28)", "not enough space on the disk (os error 112)", SQLite's "database or disk is full"). Mini's
//    one cache-clearing call (`host.metrics` clearCache, crates/mini-host/src/metrics.rs) deletes only rebuildable engine
//    caches, but the shell cannot call it (only an app granted `manage` can, through the System Monitor app's destructive
//    `sysmon.cache.clear.v1`), and a cleared cache cannot be put back, so there is no Undo: not staged.
//  - A misconfigured proxy: Mini has no proxy setting and the host reports no proxy error, so there is nothing to flip back.
//
// Round thirteen:
//  - models.connect (STA-16, model not connected): nothing lets the agent think (no provider, no detected agent that is ready,
//    no usable key in the environment) while a local runtime on this computer (Ollama, LM Studio) answers with models. Fix:
//    connect that runtime as a provider (the host's own 1-click connect, which registers only a reachable local runtime and
//    never copies a key). Undo removes exactly the provider it added, and only while it is still that provider.
//  - Undo kept past leaving the page: a fix whose change is saved gives `keep(picked)`, plain data from which `reviveUndo`
//    rebuilds the same Undo later (fixKeep.ts keeps it on this device until the horizon). A form-only change (app.setting) has
//    none: leaving the page drops the form, and the change with it.
//  Offline, storage full and a proxy still get no plan: Mini has no setting for any of them, and nothing it could change is
//  reversible (see above), so their cards keep only true words.
// Pure: no preact, no api; the page passes what it sees and the calls a fix makes.
import type { SettingDef } from "@mini/types";
import { ROUTING_TASKS, kindLabel, type ProviderKind } from "../settings/modelsLogic";

export type FixSource = "models.routing" | "mcp.server" | "app.setting" | "models.key" | "models.connect";
/** The fixes whose change is saved, so their Undo can be kept past leaving the page (fixKeep.ts). */
export type KeptSource = Exclude<FixSource, "app.setting">;
export const KEPT_SOURCES: readonly KeptSource[] = ["models.routing", "mcp.server", "models.key", "models.connect"];

/** The error a planner looks at: where it came from, the host's code when there is one, and the words. */
export interface FixError {
  source: FixSource;
  code?: string;
  message: string;
  detail?: unknown;
}

/** One change of a fix that changes several things: "− label: from" then "+ label: to". Each has a tick on the card. */
export interface FixPart {
  key: string;
  label: string;
  from: string;
  to: string;
}

/** What trying the ticked changes on a copy showed: for each ticked change whether it would work, and one sentence. */
export interface TrialResult {
  /** Every ticked change would work, so Fix it may run them for real. */
  pass: boolean;
  parts: { key: string; pass: boolean; note: string }[];
  said: string;
}

/** How long Undo stays on the card after a fix ran, unless the planner says otherwise (the design's ladder: settings, 10 minutes). */
export const UNDO_HORIZON_MS = 10 * 60_000;

/** A fix Mini has staged. Nothing runs until apply(). */
export interface StagedFix {
  /** Stable for the same error and the same plan, so a card keeps its state across renders. */
  id: string;
  /** What the fix does, in one sentence. */
  summary: string;
  /** Exactly what changes: "− name: before" then "+ name: after", one pair per value. */
  diff: string[];
  /** The result, in one sentence, once it ran. */
  done: string;
  /** Given when the fix changes several things (two or more): each change gets a tick, and apply and undo take the ticked keys. */
  parts?: readonly FixPart[];
  /** The result for only some of the parts, once they ran. */
  doneFor?(picked: readonly string[]): string;
  /** Try the ticked changes on a copy (nothing real changes) and run the check that failed on it again. */
  trial?(picked: readonly string[]): Promise<TrialResult>;
  /** How long Undo stays available after apply, in milliseconds (default UNDO_HORIZON_MS); 0 when it cannot be undone. */
  undoFor?: number;
  /** Run the fix; with `picked`, only those parts. */
  apply(picked?: readonly string[]): Promise<void>;
  /** Put back what apply changed; with `picked`, only those parts (the ones that ran). */
  undo(picked?: readonly string[]): Promise<void>;
  /** After apply: plain, JSON-safe data from which `reviveUndo` rebuilds this Undo once the page was left (only for a change
   *  that is saved; undefined when there is nothing to keep). */
  keep?(picked?: readonly string[]): unknown;
}

/** "10 minutes", "30 seconds", "1 hour": a horizon in words. */
export function horizonWords(ms: number): string {
  const unit = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (ms >= 3_600_000 && ms % 3_600_000 === 0) return unit(ms / 3_600_000, "hour");
  if (ms >= 60_000) return unit(Math.round(ms / 60_000), "minute");
  return unit(Math.max(1, Math.round(ms / 1000)), "second");
}

const listWords = (t: readonly string[]) => (t.length === 1 ? t[0] : `${t.slice(0, -1).join(", ")} and ${t[t.length - 1]}`);

/** The parts named by `picked`, or all of them when none are named. */
const pickedOf = <T extends { key: string }>(all: readonly T[], picked?: readonly string[]) => (picked ? all.filter((x) => picked.includes(x.key)) : all);

/** The trial's sentence: how many ticked changes would work, and what is left out. */
function trialSaid(what: string, results: { pass: boolean }[], left: number): string {
  const bad = results.filter((r) => !r.pass).length;
  const head = bad === 0
    ? `Tried on a copy of your ${what}: ${results.length === 1 ? "the ticked change works" : `all ${results.length} ticked changes work`}.`
    : `Tried on a copy of your ${what}: ${bad === results.length ? (bad === 1 ? "the ticked change still fails" : "the ticked changes still fail") : `${bad} of ${results.length} ticked changes still fail`}.`;
  const tail = left ? ` ${left === 1 ? "The change you left out stays as it is and still fails" : `The ${left} changes you left out stay as they are and still fail`} when ${left === 1 ? "it runs" : "they run"}.` : "";
  return head + tail;
}

/** Codes where someone else decides (a rule, a policy, a sign-in, a grant): never staged over. */
const NOT_OURS = new Set(["denied_by_rule", "forbidden", "unauthenticated", "capability_not_granted", "capability_not_declared", "request_denied"]);

const DEFAULT_ROUTE = "Provider default";

// ---------------------------------------------------------------- models.routing

export interface RoutingFixContext {
  routing: Record<string, string>;
  providers: readonly { id: string; models: readonly string[] }[];
  /** Agent registrations (ACP); a route "<id>/<model>" to one of them is never judged here. */
  registrations: readonly { id: string }[];
  /** Inside an organisation, its gateway's models are valid routes the shell cannot list, so nothing is staged. */
  inOrg: boolean;
  /** Read the routing as it is now, change it, save it. */
  update(change: (current: Record<string, string>) => Record<string, string>): Promise<void>;
  /** Read the routing as it is now, for a try on a copy (defaults to `routing`). */
  read?(): Promise<Record<string, string>>;
}

/** Routes the host cannot honour: a bare model no provider offers, or "<provider>/<model>" whose provider is gone. */
export function staleRoutes(ctx: Pick<RoutingFixContext, "routing" | "providers" | "registrations">): { key: string; value: string }[] {
  const offered = new Set(ctx.providers.flatMap((p) => p.models));
  const ids = new Set([...ctx.providers.map((p) => p.id), ...ctx.registrations.map((r) => r.id)]);
  return Object.entries(ctx.routing).filter(([, v]) => {
    if (typeof v !== "string" || !v) return false;
    const slash = v.indexOf("/");
    if (slash > 0) return !ids.has(v.slice(0, slash)) && !offered.has(v);
    return !offered.has(v);
  }).map(([key, value]) => ({ key, value }));
}

/** The error the Models page shows when routes are stale, or undefined. */
export function routingError(ctx: Pick<RoutingFixContext, "routing" | "providers" | "registrations">): FixError | undefined {
  if (!ctx.providers.length) return undefined; // no provider at all is another failure, with no local fix
  const stale = staleRoutes(ctx);
  if (!stale.length) return undefined;
  const names = stale.map((s) => `“${s.value}”`);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return {
    source: "models.routing", code: "stale_route",
    message: `${stale.length === 1 ? "A task is" : `${stale.length} tasks are`} routed to ${list}, which no connected provider offers, so ${stale.length === 1 ? "it fails" : "they fail"} when they run.`,
    detail: { keys: stale.map((s) => s.key) },
  };
}

const routeTitle = (key: string) => ROUTING_TASKS.find((t) => t.key === key)?.title ?? key;

function planRouting(err: FixError, ctx: RoutingFixContext): StagedFix | undefined {
  if (ctx.inOrg || !ctx.providers.length) return undefined;
  let stale = staleRoutes(ctx);
  // The host's own words name the provider that is gone: only its routes, then.
  const named = /no model provider named `([^`]+)`/.exec(err.message)?.[1];
  if (named) stale = stale.filter((s) => s.value.startsWith(`${named}/`));
  if (!stale.length) return undefined;
  const before = Object.fromEntries(stale.map((s) => [s.key, s.value]));
  const pick = (picked?: readonly string[]) => Object.entries(before).filter(([k]) => !picked || picked.includes(k));
  const sendBack = (cur: Record<string, string>, picked?: readonly string[]) => {
    const next = { ...cur };
    for (const [k, v] of pick(picked)) if (next[k] === v) delete next[k];
    return next;
  };
  const parts: FixPart[] = stale.map((s) => ({ key: s.key, label: routeTitle(s.key), from: s.value, to: DEFAULT_ROUTE }));
  return {
    id: `models.routing:${stale.map((s) => `${s.key}=${s.value}`).join(",")}`,
    summary: stale.length === 1
      ? `Send ${routeTitle(stale[0].key)} back to the provider default. Your providers and keys are not touched.`
      : `Send these ${stale.length} tasks back to the provider default. Your providers and keys are not touched.`,
    diff: stale.flatMap((s) => [`− ${routeTitle(s.key)}: ${s.value}`, `+ ${routeTitle(s.key)}: ${DEFAULT_ROUTE}`]),
    done: stale.length === 1 ? `${routeTitle(stale[0].key)} now uses the provider default.` : "These tasks now use the provider default.",
    ...(parts.length > 1 ? {
      parts,
      doneFor: (picked: readonly string[]) => {
        const keys = pickedOf(parts, picked);
        return keys.length === parts.length ? "These tasks now use the provider default."
          : `Sent ${listWords(keys.map((p) => p.label))} back to the provider default. The others are as they were.`;
      },
      // The copy: the routing as the host has it now, with only the ticked routes sent back, then the page's own check again.
      trial: async (picked: readonly string[]) => {
        const copy = sendBack(ctx.read ? await ctx.read() : { ...ctx.routing }, picked);
        const still = new Set(staleRoutes({ routing: copy, providers: ctx.providers, registrations: ctx.registrations }).map((s) => s.key));
        const results = pickedOf(parts, picked).map((p) => still.has(p.key)
          ? { key: p.key, pass: false, note: `${p.label} is still routed to “${copy[p.key]}”, which no connected provider offers.` }
          : { key: p.key, pass: true, note: copy[p.key] ? `${p.label} was changed since to “${copy[p.key]}”, which a provider offers, so it is left as it is.` : `${p.label} would use the provider default, which a connected provider answers.` });
        return { pass: results.length > 0 && results.every((r) => r.pass), parts: results, said: trialSaid("routing", results, parts.length - results.length) };
      },
    } : {}),
    undoFor: UNDO_HORIZON_MS,
    apply: (picked) => ctx.update((cur) => sendBack(cur, picked)),
    undo: (picked) => routesBack(Object.fromEntries(pick(picked)), ctx.update),
    keep: (picked) => ({ before: Object.fromEntries(pick(picked)) }),
  };
}

/** Routing's Undo: put the routes back that were sent to the default, unless one was set since. */
const routesBack = (before: Record<string, string>, update: RoutingFixContext["update"]) => update((cur) => {
  const next = { ...cur };
  for (const [k, v] of Object.entries(before)) if (next[k] === undefined) next[k] = v; // a route set since stays
  return next;
});

// ---------------------------------------------------------------- mcp.server

export interface McpFixServer { name: string; enabled: boolean; status: string; error?: string }

export interface McpFixContext {
  server: McpFixServer;
  setEnabled(name: string, on: boolean): Promise<unknown>;
}

/** Start failures the shell can see and that turning the server off answers: a missing command, a vault item that is gone. */
const MCP_CANNOT_START = /is not installed on this machine|No such vault item/i;

/** The error of a server that is on but cannot start for a reason above, or undefined. */
export function mcpStartError(s: McpFixServer): FixError | undefined {
  if (!s.enabled || s.status !== "error" || !s.error || !MCP_CANNOT_START.test(s.error)) return undefined;
  return { source: "mcp.server", code: "cannot_start", message: s.error, detail: { server: s.name } };
}

function planMcpOff(err: FixError, ctx: McpFixContext): StagedFix | undefined {
  const s = ctx.server;
  if (!mcpStartError(s) || !MCP_CANNOT_START.test(err.message)) return undefined;
  return {
    id: `mcp.server:${s.name}:${s.error}`,
    summary: `Turn ${s.name} off, so the agent stops trying to start it. Its settings and your OK are kept.`,
    diff: [`− ${s.name}: On`, `+ ${s.name}: Off`],
    done: `${s.name} is off. Turn it on again once what it needs is in place.`,
    undoFor: UNDO_HORIZON_MS,
    apply: async () => { await ctx.setEnabled(s.name, false); },
    undo: async () => { await ctx.setEnabled(s.name, true); },
    keep: () => ({ name: s.name }),
  };
}

// ---------------------------------------------------------------- app.setting

export interface AppSettingFixContext {
  app: string;
  defs: readonly SettingDef[];
  values: Record<string, string | boolean>;
  /** Change one value in the form (not saved). */
  setValue(key: string, value: string | boolean): void;
}

/** Choices whose value is not one of the setting's options. */
export function staleChoices(defs: readonly SettingDef[], values: Record<string, string | boolean>): SettingDef[] {
  return defs.filter((d) => d.type === "enum" && !!d.options?.length && !d.options.includes(String(values[d.key] ?? "")));
}

/** The default a choice goes back to: the app's own when it is an option, else its first option. */
export function choiceDefault(d: SettingDef): string | undefined {
  const opts = d.options ?? [];
  return typeof d.default === "string" && opts.includes(d.default) ? d.default : opts[0];
}

/** The error the app's settings show when a saved choice is no longer an option, or undefined. */
export function appSettingError(defs: readonly SettingDef[], values: Record<string, string | boolean>): FixError | undefined {
  const d = staleChoices(defs, values)[0];
  if (!d) return undefined;
  const v = String(values[d.key] ?? "");
  return {
    source: "app.setting", code: "invalid_choice",
    message: `${d.title} is set to ${v ? `“${v}”` : "nothing"}, which is no longer one of its options, so Mini cannot save these settings.`,
    detail: { key: d.key },
  };
}

function planAppSetting(err: FixError, ctx: AppSettingFixContext): StagedFix | undefined {
  const key = (err.detail as { key?: unknown } | undefined)?.key;
  const d = staleChoices(ctx.defs, ctx.values).find((x) => x.key === key);
  if (!d || d.type !== "enum") return undefined;
  const to = choiceDefault(d);
  if (to === undefined) return undefined;
  const from = ctx.values[d.key] ?? "";
  const shown = (v: string | boolean) => (String(v) ? String(v) : "(empty)");
  return {
    id: `app.setting:${ctx.app}:${d.key}=${String(from)}`,
    summary: `Put ${d.title} back to “${to}”, its default. Your other settings stay as they are.`,
    diff: [`− ${d.title}: ${shown(from)}`, `+ ${d.title}: ${to}`],
    done: `${d.title} is “${to}” in the form. Nothing is saved until you press Save.`,
    undoFor: UNDO_HORIZON_MS,
    apply: async () => { ctx.setValue(d.key, to); },
    undo: async () => { ctx.setValue(d.key, from); },
  };
}

// ---------------------------------------------------------------- models.key

/** A provider as the Models page lists it. `apiKeyEnv`: the host reads the key from that environment variable. */
export interface KeyFixProvider { id: string; kind: string; models: readonly string[]; default?: string; apiKeyItem?: string; apiKeyEnv?: string }

export interface ModelKeyFixContext {
  routing: Record<string, string>;
  providers: readonly KeyFixProvider[];
  /** Inside an organisation its gateway may stand in for a provider of the same id, so nothing is staged. */
  inOrg: boolean;
  /** Read the routing as it is now, change it, save it. */
  update(change: (current: Record<string, string>) => Record<string, string>): Promise<void>;
  /** Read the routing as it is now, for a try on a copy (defaults to `routing`). */
  read?(): Promise<Record<string, string>>;
}

/** A provider the host refuses to call for want of a key: Anthropic or OpenAI with no vault item and no environment key. */
export const keyless = (p: KeyFixProvider) => (p.kind === "anthropic" || p.kind === "openai") && !p.apiKeyItem && !p.apiKeyEnv;

/** A provider a task can be sent to instead: it has models and a key, or needs none (a local or compatible server). */
const canServe = (p: KeyFixProvider) => p.models.length > 0 && (p.kind === "ollama" || p.kind === "openai_compatible" || !!p.apiKeyItem || !!p.apiKeyEnv);

/** The provider the host calls for a route, as `select` does: "<id>/<model>" names it, a bare model goes to the first that offers it. */
export function routeProvider<P extends KeyFixProvider>(value: string, providers: readonly P[]): P | undefined {
  const slash = value.indexOf("/");
  if (slash > 0) {
    const named = providers.find((p) => p.id === value.slice(0, slash));
    if (named) return named;
  }
  return providers.find((p) => p.models.includes(value));
}

/** Tasks routed to the provider `id`. */
function routesTo(ctx: Pick<ModelKeyFixContext, "routing" | "providers">, id: string): { key: string; value: string }[] {
  return Object.entries(ctx.routing)
    .filter(([, v]) => typeof v === "string" && !!v && routeProvider(v, ctx.providers)?.id === id)
    .map(([key, value]) => ({ key, value }));
}

const providerLabel = (p: KeyFixProvider, all: readonly KeyFixProvider[]) => {
  const name = kindLabel(p.kind as ProviderKind);
  return all.filter((q) => q.kind === p.kind).length > 1 ? `${name} (${p.id})` : name;
};

const taskList = (keys: string[]) => {
  const t = keys.map(routeTitle);
  return t.length === 1 ? t[0] : `${t.slice(0, -1).join(", ")} and ${t[t.length - 1]}`;
};

/** The error the Models page shows when a routed task goes to a provider with no key, or undefined. */
export function modelKeyError(ctx: Pick<ModelKeyFixContext, "routing" | "providers">): FixError | undefined {
  for (const p of ctx.providers) {
    if (!keyless(p)) continue;
    const routes = routesTo(ctx, p.id);
    if (!routes.length) continue;
    return {
      source: "models.key", code: "missing_key",
      message: `Routing sends ${taskList(routes.map((r) => r.key))} to ${providerLabel(p, ctx.providers)}, which has no API key, so they fail when they run.`,
      detail: { provider: p.id, keys: routes.map((r) => r.key) },
    };
  }
  return undefined;
}

/** The provider an error is about: the page's own error, the host's "has no API key", or a key the provider refused. */
function keyErrorProvider(err: FixError): string | undefined {
  const d = (err.detail && typeof err.detail === "object" ? err.detail : {}) as { provider?: unknown; status?: unknown };
  const provider = typeof d.provider === "string" && d.provider ? d.provider : undefined;
  if (err.code === "upstream_error") return d.status === 401 || d.status === 403 ? provider : undefined;
  return provider ?? /provider `([^`]+)` has no API key/.exec(err.message)?.[1];
}

function planModelKey(err: FixError, ctx: ModelKeyFixContext): StagedFix | undefined {
  if (ctx.inOrg) return undefined;
  const id = keyErrorProvider(err);
  const broken = id ? ctx.providers.find((p) => p.id === id) : undefined;
  if (!broken) return undefined;
  // A missing key must still be missing; a refused key is the provider's word, and the shell cannot see it.
  if (err.code !== "upstream_error" && !keyless(broken)) return undefined;
  const routes = routesTo(ctx, broken.id);
  const other = ctx.providers.find((p) => p.id !== broken.id && !keyless(p) && canServe(p));
  if (!routes.length || !other) return undefined;
  const model = other.default && other.models.includes(other.default) ? other.default : other.models[0];
  // A bare model is what the routing list offers; name the provider only when another one would answer to that name first.
  const to = routeProvider(model, ctx.providers)?.id === other.id ? model : `${other.id}/${model}`;
  const before = Object.fromEntries(routes.map((r) => [r.key, r.value]));
  const from = providerLabel(broken, ctx.providers), via = providerLabel(other, ctx.providers);
  const one = routes.length === 1;
  const pick = (picked?: readonly string[]) => Object.entries(before).filter(([k]) => !picked || picked.includes(k));
  const move = (cur: Record<string, string>, picked?: readonly string[]) => {
    const next = { ...cur };
    for (const [k, v] of pick(picked)) if (next[k] === v) next[k] = to; // a route changed since stays
    return next;
  };
  const parts: FixPart[] = routes.map((r) => ({ key: r.key, label: routeTitle(r.key), from: `${r.value} (${from})`, to: `${model} (${via})` }));
  return {
    id: `models.key:${broken.id}:${routes.map((r) => `${r.key}=${r.value}`).join(",")}>${to}`,
    summary: `Use ${via} for ${one ? routeTitle(routes[0].key) : `these ${routes.length} tasks`} until ${from} has a working key. Your keys are not touched.`,
    diff: routes.flatMap((r) => [`− ${routeTitle(r.key)}: ${r.value} (${from})`, `+ ${routeTitle(r.key)}: ${model} (${via})`]),
    done: one ? `${routeTitle(routes[0].key)} now uses ${model} on ${via}.` : `These tasks now use ${model} on ${via}.`,
    ...(parts.length > 1 ? {
      parts,
      doneFor: (picked: readonly string[]) => {
        const keys = pickedOf(parts, picked);
        return keys.length === parts.length ? `These tasks now use ${model} on ${via}.`
          : `Moved ${listWords(keys.map((p) => p.label))} to ${model} on ${via}. The others still go to ${from}.`;
      },
      // The copy: the routing as the host has it now with only the ticked tasks moved; each must then reach a provider with a key.
      trial: async (picked: readonly string[]) => {
        const copy = move(ctx.read ? await ctx.read() : { ...ctx.routing }, picked);
        const results = pickedOf(parts, picked).map((p) => {
          const v = copy[p.key];
          const at = v ? routeProvider(v, ctx.providers) : undefined;
          if (!at || keyless(at) || !canServe(at)) {
            return { key: p.key, pass: false, note: v ? `${p.label} would still go to ${at ? providerLabel(at, ctx.providers) : `“${v}”`}, which cannot answer it.` : `${p.label} has no route on the copy.` };
          }
          return { key: p.key, pass: true, note: v === to ? `${p.label} would go to ${model} on ${via}, which is set up.` : `${p.label} was changed since to “${v}”, which is set up, so it is left as it is.` };
        });
        return { pass: results.length > 0 && results.every((r) => r.pass), parts: results, said: trialSaid("routing", results, parts.length - results.length) };
      },
    } : {}),
    undoFor: UNDO_HORIZON_MS,
    apply: (picked) => ctx.update((cur) => move(cur, picked)),
    undo: (picked) => routesMovedBack(Object.fromEntries(pick(picked)), to, ctx.update),
    keep: (picked) => ({ before: Object.fromEntries(pick(picked)), to }),
  };
}

/** The key fix's Undo: route the moved tasks back, unless one was changed since. */
const routesMovedBack = (before: Record<string, string>, to: string, update: ModelKeyFixContext["update"]) => update((cur) => {
  const next = { ...cur };
  for (const [k, v] of Object.entries(before)) if (next[k] === to) next[k] = v;
  return next;
});

// ---------------------------------------------------------------- models.connect (STA-16)

/** A local runtime as the host's discovery reports it (`GET /models/providers/discover`). */
export interface ConnectRuntime { kind: string; label: string; baseUrl: string; reachable: boolean; models: readonly string[] }
/** A provider as the host lists it, as far as Undo needs to know it is still the one the fix added. */
export interface ConnectedProvider { id: string; kind: string; baseUrl?: string }

export interface ConnectFixContext {
  /** Something already lets the agent think: a provider, a detected agent that is ready, a usable key in the environment. */
  hasModel: boolean;
  runtimes: readonly ConnectRuntime[];
  /** Inside an organisation its gateway decides the models, so nothing is staged. */
  inOrg: boolean;
  /** The host's 1-click connect of a discovered local runtime; answers the provider it added. */
  connect(kind: string): Promise<ConnectedProvider>;
  /** The providers as the host has them now. */
  list(): Promise<readonly ConnectedProvider[]>;
  remove(id: string): Promise<unknown>;
}

/** An address on this computer: what lets the card say that nothing leaves it. */
export function onThisComputer(url: string): boolean {
  try {
    const h = new URL(url).hostname.replace(/^\[|\]$/g, "");
    return h === "localhost" || h === "::1" || /^127(?:\.\d{1,3}){3}$/.test(h);
  } catch { return false; }
}

/** The runtime a connect fix would use: the first reachable one on this computer that has models. */
const connectable = (runtimes: readonly ConnectRuntime[]) => runtimes.find((r) => r.reachable && r.models.length > 0 && onThisComputer(r.baseUrl));

/** The error the Models page shows when nothing lets the agent think and a local runtime could, or undefined. */
export function connectError(ctx: Pick<ConnectFixContext, "hasModel" | "runtimes">): FixError | undefined {
  if (ctx.hasModel) return undefined;
  const r = connectable(ctx.runtimes);
  if (!r) return undefined;
  return { source: "models.connect", code: "no_model", message: "No model is connected, so the agent has nothing to think with.", detail: { kind: r.kind } };
}

const hostOf = (url: string) => { try { return new URL(url).host; } catch { return url; } };

/** Undo of a connect: remove the provider it added, only while it is still that one (same id, kind and address). */
async function removeConnected(added: ConnectedProvider, ctx: Pick<ConnectFixContext, "list" | "remove">): Promise<void> {
  const now = (await ctx.list()).find((p) => p.id === added.id);
  if (!now) return; // removed already: nothing left to undo
  if (now.kind !== added.kind || (now.baseUrl ?? "") !== (added.baseUrl ?? "")) throw new Error("That provider was changed since, so Mini left it as it is.");
  await ctx.remove(added.id);
}

function planConnect(err: FixError, ctx: ConnectFixContext): StagedFix | undefined {
  if (ctx.inOrg || ctx.hasModel) return undefined;
  const kind = (err.detail as { kind?: unknown } | undefined)?.kind;
  const r = connectable(ctx.runtimes.filter((x) => x.kind === kind));
  if (!r) return undefined;
  const n = r.models.length;
  const shown = n <= 3 ? listWords(r.models) : `${r.models.slice(0, 3).join(", ")} and ${n - 3} more`;
  let added: ConnectedProvider | undefined;
  return {
    id: `models.connect:${r.kind}@${r.baseUrl}`,
    summary: `Connect ${r.label} on this computer, with its ${n === 1 ? "model" : `${n} models`}, so the agent can think. Nothing leaves this computer, and no key is stored.`,
    diff: ["− Providers: none", `+ Providers: ${r.label} at ${hostOf(r.baseUrl)} (${shown})`],
    done: `${r.label} is connected, so the agent can think. Its models stay on this computer.`,
    undoFor: UNDO_HORIZON_MS,
    apply: async () => { added = await ctx.connect(r.kind); },
    undo: async () => {
      if (!added) return;
      await removeConnected(added, ctx);
      added = undefined;
    },
    keep: () => (added ? { id: added.id, kind: added.kind, baseUrl: added.baseUrl ?? "" } : undefined),
  };
}

// ---------------------------------------------------------------- Undo after leaving the page

/** What each kept fix's Undo needs from the page when it is rebuilt. */
export interface UndoContexts {
  "models.routing": Pick<RoutingFixContext, "update">;
  "models.key": Pick<ModelKeyFixContext, "update">;
  "mcp.server": Pick<McpFixContext, "setEnabled">;
  "models.connect": Pick<ConnectFixContext, "list" | "remove">;
}

const MAX_KEPT_ROUTES = 32;
const okText = (v: unknown, max = 200): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
/** A plain map of task → route, as a routing fix keeps it, or undefined when it is anything else. */
function routeMap(v: unknown): Record<string, string> | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v) || Object.getPrototypeOf(v) !== Object.prototype) return undefined;
  const e = Object.entries(v as Record<string, unknown>);
  if (!e.length || e.length > MAX_KEPT_ROUTES || !e.every(([k, x]) => okText(k, 100) && okText(x))) return undefined;
  return Object.fromEntries(e) as Record<string, string>;
}

/** Rebuild a kept fix's Undo from the data its `keep` gave, after checking that data is exactly the shape that fix keeps.
 *  Undefined when it is not (the kept fix is then dropped). Each Undo is the same one the fix had on its card. */
export function reviveUndo<S extends KeptSource>(source: S, data: unknown, ctx: UndoContexts[S]): (() => Promise<void>) | undefined {
  const d = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  switch (source) {
    case "models.routing": {
      const before = routeMap(d.before);
      const c = ctx as UndoContexts["models.routing"];
      return before && (() => routesBack(before, c.update));
    }
    case "models.key": {
      const before = routeMap(d.before);
      const to = d.to;
      const c = ctx as UndoContexts["models.key"];
      return before && okText(to) ? () => routesMovedBack(before, to, c.update) : undefined;
    }
    case "mcp.server": {
      const name = d.name;
      const c = ctx as UndoContexts["mcp.server"];
      return okText(name) ? async () => { await c.setEnabled(name, true); } : undefined;
    }
    case "models.connect": {
      const { id, kind, baseUrl } = d;
      const c = ctx as UndoContexts["models.connect"];
      if (!okText(id, 100) || !okText(kind, 40) || typeof baseUrl !== "string" || baseUrl.length > 500) return undefined;
      return () => removeConnected({ id, kind, baseUrl }, c);
    }
    default: return undefined;
  }
}

// ---------------------------------------------------------------- no fix, only true words: the host link, a full disk

/** What a card can truthfully add when no fix can be staged. */
export interface FailureNote {
  kind: "link" | "storage" | "limit";
  /** ② What is safe, when the caller said nothing there. */
  safe?: string;
  /** Added after the caller's own ② when it gave one. */
  also?: string;
  /** ③ The one thing to do. */
  todo: string;
  /** ErrorState tries again by itself (and so may say so). */
  retries: boolean;
  /** "limit": how long the portal asked Mini to wait; ErrorState tries again once it has passed, not sooner by itself. */
  waitMs?: number;
}

/** The shell's own words for a host it cannot reach (errors.ts `humanError`, client.ts `explain`) and the host's for a portal it cannot reach. */
const HOST_DOWN = /\b(?:cannot|can't|could not) reach (?:its host|Mini\b)/i;
const NET_DOWN = /\b(?:cannot|can't|could not) reach the portal\b|\bfailed to fetch\b|\bnetwork ?error\b|\bnetwork connection was lost\b/i;
/** The system's words for a full disk, as the host passes them on (Linux and macOS, Windows, SQLite). */
const DISK_FULL = /no space left on device|os error 28\b|not enough space on the disk|os error 112\b|database or disk is full/i;

const RETRY_LINE = "Mini will try again when it reconnects.";

/** errors.ts `portalSlowDown`: a portal 429 with the wait it asked for ("Wait 12 seconds" / "Wait 2 minutes"). */
const SLOW_DOWN = /^The portal asked Mini to slow down\. Wait (\d+) (second|seconds|minute|minutes), then try again\.$/;

/** The wait in a portal 429's words, in milliseconds, or undefined when the words are not those. */
export function slowDownWait(message: string): number | undefined {
  const m = SLOW_DOWN.exec(message.trim());
  if (!m) return undefined;
  const n = Number(m[1]);
  return n > 0 ? n * (m[2].startsWith("minute") ? 60_000 : 1000) : undefined;
}

/** Which of the no-fix failures an error's words name: a portal 429 with its wait, a full disk, Mini's own host gone, or the
 *  network. Shared with Kind failures (kindFailures.ts), so both read a failure the same way. */
export function classifyMessage(message: string): "limit" | "storage" | "host" | "net" | undefined {
  if (slowDownWait(message) !== undefined) return "limit";
  if (DISK_FULL.test(message)) return "storage";
  if (HOST_DOWN.test(message)) return "host";
  if (NET_DOWN.test(message)) return "net";
  return undefined;
}

/**
 * Words for a failure no planner can fix, from the error's own words. `canRetry`: the card has a retry, which reloads what
 * failed to load (every ErrorState retry is a reload), so a failed read lost nothing and ErrorState will run it again.
 */
export function failureNote(message: string, o: { canRetry: boolean }): FailureNote | undefined {
  const k = classifyMessage(message);
  const wait = k === "limit" ? slowDownWait(message) : undefined;
  if (wait !== undefined) {
    // A read the portal turned away for now changed nothing; the host itself holds further calls until the wait is over.
    if (!o.canRetry) return { kind: "limit", todo: "Wait, then try again.", retries: false, waitMs: wait };
    return { kind: "limit", safe: "Nothing was lost.", todo: "Mini tries again by itself once the wait is over, or press Try again now.", retries: true, waitMs: wait };
  }
  if (k === "storage") {
    // A full disk can fail a write anywhere, so nothing is promised about what was kept.
    return { kind: "storage", todo: o.canRetry ? "Free some space on this computer, then try again." : "Free some space on this computer.", retries: false };
  }
  if (!k) return undefined;
  const host = k === "host";
  const check = host ? "Check that Mini is still running." : "Check your internet connection.";
  if (!o.canRetry) return { kind: "link", todo: check, retries: false };
  return { kind: "link", safe: `Nothing was lost. ${RETRY_LINE}`, also: RETRY_LINE, todo: `${check} This tries again by itself, or press Try again.`, retries: true };
}

/** How long ErrorState waits before trying again: 2 s, 4 s, 8 s, 16 s, then every 30 s. */
export function reconnectDelay(attempt: number): number {
  return Math.min(30_000, 2000 * 2 ** Math.max(0, Math.floor(attempt)));
}

// ---------------------------------------------------------------- registry

export interface FixContexts {
  "models.routing": RoutingFixContext;
  "mcp.server": McpFixContext;
  "app.setting": AppSettingFixContext;
  "models.key": ModelKeyFixContext;
  "models.connect": ConnectFixContext;
}

type Planner<S extends FixSource> = (err: FixError, ctx: FixContexts[S]) => StagedFix | undefined;

const PLANNERS: { [S in FixSource]: Planner<S> } = {
  "models.routing": planRouting,
  "mcp.server": planMcpOff,
  "app.setting": planAppSetting,
  "models.key": planModelKey,
  "models.connect": planConnect,
};

/** The staged fix for `err`, or undefined when no planner can be sure of one (the card then shows the plain sentences). */
export function planFix<S extends FixSource>(err: FixError & { source: S }, ctx: FixContexts[S]): StagedFix | undefined {
  if (err.code && NOT_OURS.has(err.code)) return undefined;
  const planner = PLANNERS[err.source] as Planner<S> | undefined;
  return planner?.(err, ctx);
}
