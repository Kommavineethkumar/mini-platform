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
// Pure: no preact, no api; the page passes what it sees and the calls a fix makes.
import type { SettingDef } from "@mini/types";
import { ROUTING_TASKS, kindLabel, type ProviderKind } from "../settings/modelsLogic";

export type FixSource = "models.routing" | "mcp.server" | "app.setting" | "models.key";

/** The error a planner looks at: where it came from, the host's code when there is one, and the words. */
export interface FixError {
  source: FixSource;
  code?: string;
  message: string;
  detail?: unknown;
}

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
  apply(): Promise<void>;
  undo(): Promise<void>;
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
  return {
    id: `models.routing:${stale.map((s) => `${s.key}=${s.value}`).join(",")}`,
    summary: stale.length === 1
      ? `Send ${routeTitle(stale[0].key)} back to the provider default. Your providers and keys are not touched.`
      : `Send these ${stale.length} tasks back to the provider default. Your providers and keys are not touched.`,
    diff: stale.flatMap((s) => [`− ${routeTitle(s.key)}: ${s.value}`, `+ ${routeTitle(s.key)}: ${DEFAULT_ROUTE}`]),
    done: stale.length === 1 ? `${routeTitle(stale[0].key)} now uses the provider default.` : "These tasks now use the provider default.",
    apply: () => ctx.update((cur) => {
      const next = { ...cur };
      for (const [k, v] of Object.entries(before)) if (next[k] === v) delete next[k];
      return next;
    }),
    undo: () => ctx.update((cur) => {
      const next = { ...cur };
      for (const [k, v] of Object.entries(before)) if (next[k] === undefined) next[k] = v; // a route set since stays
      return next;
    }),
  };
}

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
    apply: async () => { await ctx.setEnabled(s.name, false); },
    undo: async () => { await ctx.setEnabled(s.name, true); },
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
  return {
    id: `models.key:${broken.id}:${routes.map((r) => `${r.key}=${r.value}`).join(",")}>${to}`,
    summary: `Use ${via} for ${one ? routeTitle(routes[0].key) : `these ${routes.length} tasks`} until ${from} has a working key. Your keys are not touched.`,
    diff: routes.flatMap((r) => [`− ${routeTitle(r.key)}: ${r.value} (${from})`, `+ ${routeTitle(r.key)}: ${model} (${via})`]),
    done: one ? `${routeTitle(routes[0].key)} now uses ${model} on ${via}.` : `These tasks now use ${model} on ${via}.`,
    apply: () => ctx.update((cur) => {
      const next = { ...cur };
      for (const [k, v] of Object.entries(before)) if (next[k] === v) next[k] = to; // a route changed since stays
      return next;
    }),
    undo: () => ctx.update((cur) => {
      const next = { ...cur };
      for (const [k, v] of Object.entries(before)) if (next[k] === to) next[k] = v;
      return next;
    }),
  };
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
}

type Planner<S extends FixSource> = (err: FixError, ctx: FixContexts[S]) => StagedFix | undefined;

const PLANNERS: { [S in FixSource]: Planner<S> } = {
  "models.routing": planRouting,
  "mcp.server": planMcpOff,
  "app.setting": planAppSetting,
  "models.key": planModelKey,
};

/** The staged fix for `err`, or undefined when no planner can be sure of one (the card then shows the plain sentences). */
export function planFix<S extends FixSource>(err: FixError & { source: S }, ctx: FixContexts[S]): StagedFix | undefined {
  if (err.code && NOT_OURS.has(err.code)) return undefined;
  const planner = PLANNERS[err.source] as Planner<S> | undefined;
  return planner?.(err, ctx);
}
