// "What it can touch", agents on an app's own page. Settings, Privacy and data already maps what agents may reach without
// asking (round twenty-seven), but there every yes that runs an app's actions lands on one tile, "Other apps' actions", and
// an app's Library page says only what each action asks by default ("Asks", "Asks in Ask mode"). A standing yes in the Trust
// ledger ("Let the agent do anything in Notes", "Let the agent delete (notes.delete)") means the Agent, a guest or anyone
// runs those actions without asking, so the page's "Asks" would not be the whole truth. This file reads which of this app's
// actions each yes reaches. Pure data over the ledger's lines: it only reads, and nothing here makes a line or widens one.
// AppAgentTouch.tsx draws it, with Revoke and Undo only where the host puts the very same line back.
import type { TrustLine } from "../../state/trustModel";
import { isHarnessLine } from "../settings/trustLogic";
import { andList } from "../common/touchMap";
import { agentHolds, type AgentHold } from "../common/touchAgents";

/** An action as the app's manifest exports it. */
export interface AppActionLike { id: string; title?: string; sideEffect?: string }

/** One agent yes that reaches this app: which of its actions it covers, and how widely. */
export interface AppAgentYes {
  hold: AgentHold;
  /** This app's actions the yes covers, in manifest order. */
  actions: AppActionLike[];
  /** The yes covers everything in this app (`notes.*`). */
  whole: boolean;
  /** The yes covers every app's actions (`*`), this one's included. */
  everyApp: boolean;
}

/** `notes.delete.v1` and `notes.delete` are the same action. */
const bare = (id: string): string => id.trim().replace(/\.v\d+$/, "");

/** The namespaces this app's actions live under (`notes` for `notes.create.v1`), and its id's last part. */
export function namespacesOf(appId: string, actions: readonly AppActionLike[]): Set<string> {
  const out = new Set<string>();
  for (const a of actions) {
    const head = bare(a.id).split(".")[0];
    if (head) out.add(head);
  }
  const last = appId.split(".").pop();
  if (last) out.add(last);
  return out;
}

/** Which of this app's actions one line's action reaches, or `undefined` when it reaches none of them. */
export function reachOf(action: string, appId: string, actions: readonly AppActionLike[]): Omit<AppAgentYes, "hold"> | undefined {
  const a = bare(action);
  if (!a || a.startsWith("cap:")) return undefined;
  if (a === "*") return { actions: [...actions], whole: true, everyApp: true };
  if (a.endsWith(".*")) {
    const p = a.slice(0, -2);
    if (!p) return undefined;
    const covered = actions.filter((x) => { const b = bare(x.id); return b === p || b.startsWith(`${p}.`); });
    const whole = namespacesOf(appId, actions).has(p);
    if (!covered.length && !whole) return undefined;
    return { actions: whole ? [...actions] : covered, whole, everyApp: false };
  }
  const exact = actions.filter((x) => bare(x.id) === a);
  return exact.length ? { actions: exact, whole: false, everyApp: false } : undefined;
}

/**
 * Every agent yes that applies now and reaches this app's actions, in the order the Settings map lists them. A harness's
 * own tools (`Bash`, `Edit`) are not Mini's actions and are left off; an app's own grant, a block and a struck line never
 * count (touchAgents.ts `isAgentYes`). Reads only.
 */
export function appAgentYeses(lines: readonly TrustLine[], appId: string, actions: readonly AppActionLike[]): AppAgentYes[] {
  const holds = agentHolds(lines.filter((l) => !isHarnessLine(l) && l.source !== "harness"));
  const out: AppAgentYes[] = [];
  for (const h of holds["actions.invoke"] ?? []) {
    const r = reachOf(h.line.action, appId, actions);
    if (r) out.push({ hold: h, ...r });
  }
  return out;
}

/** The names of the agents that may run one action without asking, once each: `["Agent", "Claude Code"]`. */
export function agentsFor(actionId: string, yeses: readonly AppAgentYes[]): string[] {
  const b = bare(actionId);
  return [...new Set(yeses.filter((y) => y.actions.some((x) => bare(x.id) === b)).map((y) => y.hold.name))];
}

/** "Notes'" and "Canvas'", "Mail's". */
export const possessive = (name: string): string => (/s$/i.test(name) ? `${name}'` : `${name}'s`);

/** An action's title, or its id when the manifest gives none. */
const titleOf = (a: AppActionLike): string => a.title?.trim() || a.id;

/** What the yes covers here, in words. */
export function reachText(y: AppAgentYes, appName: string): string {
  if (y.everyApp) return `Covers every app's actions, ${possessive(appName)} included.`;
  if (y.whole) return y.actions.length ? `Covers all ${y.actions.length === 1 ? "1 action" : `${y.actions.length} actions`} in ${appName}.` : `Covers everything in ${appName}.`;
  const names = y.actions.map(titleOf);
  const shown = names.length > 3 ? [...names.slice(0, 3), `${names.length - 3} more`] : names;
  return `Covers ${andList(shown)}.`;
}

/** The heaviest kind of step among the covered actions, said once, so a yes that deletes or sends is not read as harmless. */
export function weightText(y: AppAgentYes): string {
  const kinds = new Set(y.actions.map((a) => a.sideEffect ?? "none"));
  const destroys = [...kinds].some((k) => k !== "none" && k !== "local" && k !== "external");
  if (destroys && kinds.has("external")) return "Some of them delete or overwrite, and some send data out.";
  if (destroys) return "Some of them delete or overwrite.";
  if (kinds.has("external")) return "Some of them send data out.";
  return "";
}

/** The page's one line above the list: who may use this app without asking, or that nobody may. */
export function appAgentSummary(yeses: readonly AppAgentYes[], appName: string, actionCount: number): string {
  if (!yeses.length) return `You haven’t let any agent use ${appName} without asking. The rule for each action is under Technical details.`;
  const names = [...new Set(yeses.map((y) => y.hold.name))];
  const who = names.length === 1 ? names[0] : andList(names);
  const covered = new Set(yeses.flatMap((y) => y.actions.map((a) => bare(a.id))));
  const from = `from ${yeses.length === 1 ? "a permission" : `${yeses.length} permissions`} you gave`;
  if (!actionCount) return `${who} may use ${appName} without asking you first, ${from}.`;
  const what = covered.size < actionCount ? `${covered.size} of ${possessive(appName)} ${actionCount} actions` : `all of ${possessive(appName)} actions`;
  return `${who} may run ${what} without asking you first, ${from}.`;
}

/** What a revoke says, and what its Undo says once the line is back. */
export function appRevokedText(y: AppAgentYes, appName: string): string {
  const who = y.hold.name;
  if (y.everyApp) return `${who} will ask before it runs any app's actions again`;
  if (y.whole) return `${who} will ask before it uses ${appName} again`;
  return `${who} will ask before it runs ${andList(y.actions.map(titleOf))} again`;
}
export function appRestoredText(y: AppAgentYes, appName: string): string {
  const who = y.hold.name;
  if (y.everyApp) return `Put back. ${who} can run any app's actions without asking`;
  if (y.whole) return `Put back. ${who} can use ${appName} without asking`;
  return `Put back. ${who} can run ${andList(y.actions.map(titleOf))} without asking`;
}

/** The Revoke button's full name for screen readers, which says when it reaches past this app. */
export function revokeLabel(y: AppAgentYes, appName: string): string {
  if (y.everyApp) return `Revoke ${y.hold.name}'s permission for every app's actions, not only ${possessive(appName)}`;
  return `Revoke ${y.hold.name}'s permission for ${y.whole ? appName : andList(y.actions.map(titleOf))}`;
}
