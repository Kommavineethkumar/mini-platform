// Connected agents (AGT-55): what the detail panel says about one external agent, from data already on this device: the
// agent list, your rules (its pane scopes), the action catalog and the local activity log. Pure, so it is unit tested.
import type { ActionInfo, ActivityEvent, Rule } from "@mini/types";
import type { ExternalAgent } from "../../api/client";
import { CORE_TOOLS, toolName } from "./mcp";

export const WEEK_MS = 7 * 86_400_000;
/** How many of the week's rows the panel reads; at this many it says "or more". */
export const WEEK_READ_LIMIT = 1000;

export function isActive(a: Pick<ExternalAgent, "status">): boolean {
  return a.status === "active" || a.status === "connected";
}

/** One pane scope ("Always for this…" given on this guest's card): a rule for this one agent. */
export interface PaneScope { id: string; pattern: string; app: string; where: string; endsAt?: number }

/** The app a pane pattern (`notes.*`) covers, named from the catalog when it knows an action under it. */
function appFor(pattern: string, actions: readonly ActionInfo[]): string {
  const prefix = pattern.replace(/\.\*$/, "");
  const hit = actions.find((a) => a.id === prefix || a.id.startsWith(`${prefix}.`));
  return hit?.appName ?? prefix;
}

/** The allow rules for this one agent (`constraints.agent`) that have not ended. */
export function paneScopes(rules: readonly Rule[], agentId: string, actions: readonly ActionInfo[], now = Date.now()): PaneScope[] {
  return rules
    .filter((r) => r.constraints?.agent === agentId && r.decision === "allow" && (r.expiresAt === undefined || r.expiresAt > now))
    .map((r) => ({ id: r.id, pattern: r.actionPattern, app: appFor(r.actionPattern, actions), where: r.where, ...(r.expiresAt !== undefined ? { endsAt: r.expiresAt } : {}) }));
}

/** The tools a connected agent is offered here: the core tools, then one tool per action you may call in this place. */
export interface AgentTools { core: string[]; actions: { tool: string; title: string; app: string }[] }
export function agentTools(actions: readonly ActionInfo[]): AgentTools {
  const seen = new Set<string>();
  const list: AgentTools["actions"] = [];
  for (const a of actions) {
    const tool = toolName(a.id);
    if (seen.has(tool)) continue;
    seen.add(tool);
    list.push({ tool, title: a.title ?? a.id, app: a.appName ?? a.appId });
  }
  list.sort((x, y) => x.app.localeCompare(y.app) || x.tool.localeCompare(y.tool));
  return { core: CORE_TOOLS.map((t) => t.name), actions: list };
}

/** This agent's rows in the log from the last seven days. */
export function weekCalls(events: readonly ActivityEvent[], agentId: string, now = Date.now()): ActivityEvent[] {
  const since = now - WEEK_MS;
  return events.filter((e) => e.at >= since && e.actor.kind === "external" && e.actor.agentId === agentId && Boolean(e.action));
}

/** "41", or "1,000 or more" when the read stopped at its limit, or undefined while unknown. */
export function callsWord(count: number | undefined, capped: boolean): string | undefined {
  if (count === undefined) return undefined;
  return capped ? `${count.toLocaleString()} or more` : count.toLocaleString();
}

/**
 * The token row. Mini keeps an active agent's token and never shows it here. The host does not record whether the token is
 * used over HTTP or by `mini mcp` (stdio), so the panel says only what it knows.
 */
export function tokenWords(a: Pick<ExternalAgent, "status">): string {
  if (isActive(a)) return "Has its own token, kept by Mini. It is never shown here.";
  if (a.status === "pending") return "No token yet: it is waiting for you in Requests.";
  return "None. Its token stopped working when it was disconnected.";
}
