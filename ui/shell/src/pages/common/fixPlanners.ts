// Pre-mended, second step: the staged fix (design hub settings.html#premended; LABS-BUILT.md "Pre-mended"). Given an error
// (where it came from, its code and its words) and what the page can see, a planner may return a fix Mini has already
// staged: one sentence, a diff of exactly what it will change (before → after), apply() and undo(). The planner decides
// whether a fix exists; ErrorState (ui.tsx) only draws it.
//
// A planner stages a fix only when it is local, reversible and safe, and only when it can see enough to be sure. Never staged:
// anything that sends, deletes something of the person's, signs in, spends, or changes the Agent's permissions or Trust.
// An organisation's rule or a missing sign-in wins over any fix: errors with those codes get no plan (`planFix`).
//
// The three planners, each for a failure the shell really meets:
//  - models.routing: a route names a model no connected provider offers, or a provider that is gone (the host keeps routes
//    when a provider is removed, and a call routed there then fails with "no model provider named …"). Fix: send those
//    tasks back to "Provider default". Undo puts the routes back if nobody has set them since.
//  - mcp.server: an MCP server that is on but cannot start because its command is not installed or a vault item it names is
//    gone. Fix: turn that one server off (the host keeps its settings and the person's OK; turning it on needs no new OK).
//  - app.setting: an app's saved choice that is no longer one of its options (an update changed them), which blocks Save
//    for every setting. Fix: put that one choice back to the app's default in the form; nothing is saved until Save.
// Pure: no preact, no api; the page passes what it sees and the calls a fix makes.
import type { SettingDef } from "@mini/types";
import { ROUTING_TASKS } from "../settings/modelsLogic";

export type FixSource = "models.routing" | "mcp.server" | "app.setting";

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

// ---------------------------------------------------------------- registry

export interface FixContexts {
  "models.routing": RoutingFixContext;
  "mcp.server": McpFixContext;
  "app.setting": AppSettingFixContext;
}

type Planner<S extends FixSource> = (err: FixError, ctx: FixContexts[S]) => StagedFix | undefined;

const PLANNERS: { [S in FixSource]: Planner<S> } = {
  "models.routing": planRouting,
  "mcp.server": planMcpOff,
  "app.setting": planAppSetting,
};

/** The staged fix for `err`, or undefined when no planner can be sure of one (the card then shows the plain sentences). */
export function planFix<S extends FixSource>(err: FixError & { source: S }, ctx: FixContexts[S]): StagedFix | undefined {
  if (err.code && NOT_OURS.has(err.code)) return undefined;
  const planner = PLANNERS[err.source] as Planner<S> | undefined;
  return planner?.(err, ctx);
}
